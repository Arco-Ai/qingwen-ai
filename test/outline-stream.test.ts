import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type App } from '../src/server/app.js';

/**
 * 流式大纲：十二三章的大纲是长输出，一次性接口的 120 秒总时限会把慢一点的上游砍掉。
 *
 * 这里验三件事：
 *   ① 上游一直出字 → 事件里能拼出整段，最后是 done；
 *   ② 上游报错 → 回骨架 + 原因（不是 500，也不是空框）；
 *   ③ 没配模型 → 同样回骨架 + 「还没有配置模型」。
 */

let app: App;
let base: string;
let fake: Server;
let fakeBase: string;
let projectId: string;

const j = async (p: string, init?: RequestInit) => {
  const r = await fetch(base + p, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const t = await r.text();
  return { status: r.status, body: t ? (JSON.parse(t) as Record<string, unknown>) : null };
};

/** 读 SSE：把每个 data: 解析成对象，[DONE] 丢掉 */
const readEvents = async (res: Response): Promise<Record<string, unknown>[]> => {
  const text = await res.text();
  return text
    .split('\n\n')
    .map((block) => block.split('\n').find((l) => l.startsWith('data:')))
    .filter((l): l is string => Boolean(l))
    .map((l) => l.slice(5).trim())
    .filter((d) => d !== '[DONE]')
    .map((d) => JSON.parse(d) as Record<string, unknown>);
};

const stream = (pid: string, idea: string, chapters: number) =>
  fetch(`${base}/api/projects/${pid}/outline/stream`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idea, chapters, structure: 'three-act' }),
  });

beforeAll(async () => {
  fake = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      if (raw.includes('FAILTRIGGER')) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: '上游炸了' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      const pieces = ['## 一句话卖点\n', '雾里的堡垒，每启动一次就要献祭一段记忆。\n', '## 分章大纲\n', '| 1 | 待定 | 待填 | 待填 |'];
      for (const piece of pieces) {
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
      }
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 9 } })}\n\n`,
      );
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', () => ok()));
  fakeBase = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;

  app = await startApp({ dataDir: mkdtempSync(join(tmpdir(), 'inkdesk-outline-')), port: 0 });
  base = `http://127.0.0.1:${app.port}`;

  await j('/api/providers', {
    method: 'POST',
    body: JSON.stringify({ id: 'fake', name: '假端点', baseUrl: fakeBase, models: ['m1'], apiKey: 'k' }),
  });
  await j('/api/providers/fake/activate', { method: 'POST', body: JSON.stringify({ model: 'm1' }) });

  const made = await j('/api/projects', { method: 'POST', body: JSON.stringify({ title: '大纲流测试' }) });
  projectId = (made.body!.project as { id: string }).id;
});

afterAll(() => {
  app.close();
  fake.close();
});

describe('流式大纲', () => {
  it('上游一直出字：事件能拼出整段，最后是 done', async () => {
    const res = await stream(projectId, '末世里，一座会移动的堡垒靠献祭记忆启动', 3);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');

    const evs = await readEvents(res);
    const text = evs
      .filter((e) => e.t === 'delta')
      .map((e) => String(e.delta))
      .join('');
    expect(text).toContain('雾里的堡垒');
    expect(text).toContain('| 1 | 待定 |');
    expect(evs[evs.length - 1]).toMatchObject({ t: 'done', model: 'm1' });
  });

  it('上游报错：回骨架和原因，不发 delta', async () => {
    const res = await stream(projectId, 'FAILTRIGGER 随便写点什么', 4);
    expect(res.status).toBe(200);

    const evs = await readEvents(res);
    const fb = evs.find((e) => e.t === 'fallback') as { text: string; warning: string } | undefined;
    expect(fb).toBeTruthy();
    expect(fb!.text).toContain('## 分章大纲');
    expect(fb!.text).toContain('| 4 | 待定 | 待填 | 待填 |');
    expect(fb!.warning).toMatch(/模型调用失败/);
    expect(evs.some((e) => e.t === 'delta')).toBe(false);
  });

  it('没配模型：回骨架，提示还没配置', async () => {
    const bare = await startApp({ dataDir: mkdtempSync(join(tmpdir(), 'inkdesk-outline-bare-')), port: 0 });
    try {
      const bareBase = `http://127.0.0.1:${bare.port}`;
      const made = await fetch(`${bareBase}/api/projects`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: '没模型的书' }),
      }).then((r) => r.json() as Promise<{ project: { id: string } }>);
      const res = await fetch(`${bareBase}/api/projects/${made.project.id}/outline/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ idea: '一个没有模型的故事', chapters: 6, structure: 'free' }),
      });
      const evs = await readEvents(res);
      const fb = evs.find((e) => e.t === 'fallback') as { text: string; warning: string } | undefined;
      expect(fb).toBeTruthy();
      expect(fb!.text).toContain('| 6 | 待定 | 待填 | 待填 |');
      expect(fb!.warning).toContain('还没有配置模型');
    } finally {
      bare.close();
    }
  });
});