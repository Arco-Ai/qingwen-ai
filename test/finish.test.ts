import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type App } from '../src/server/app.js';

/**
 * 收尾检测：把"这一轮是怎么结束的"存到轮次上。
 *
 * stop = 模型自己收尾；length = 撞到 max_tokens。界面上那句"可能没写完"
 * 就靠它——否则只能对着半句话猜。
 */

let app: App;
let base: string;
let fake: Server;
let fakeBase: string;
let projectId: string;
let sceneId: string;
/** 下一次生成让假端点回什么 finish_reason */
let nextFinish = 'stop';
/** 按调用依次回不同的 finish_reason（用完后回落到 nextFinish） */
let nextFinishes: string[] = [];
/** 假端点回的正文字（长文用来验证"中途截断后接着写"） */
let nextText = '写了一半的句子';

const j = async (p: string, init?: RequestInit) => {
  const r = await fetch(base + p, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const t = await r.text();
  return { status: r.status, body: t ? (JSON.parse(t) as Record<string, unknown>) : null };
};

beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      let stream = true;
      try {
        stream = JSON.parse(body).stream !== false;
      } catch {
        /* 当流式 */
      }
      const finish = nextFinishes.length ? nextFinishes.shift()! : nextFinish;
      if (!stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: nextText }, finish_reason: finish }], usage: { prompt_tokens: 5, completion_tokens: 8 } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: nextText } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }], usage: { prompt_tokens: 5, completion_tokens: 8 } })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', () => ok()));
  fakeBase = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;

  app = await startApp({ dataDir: mkdtempSync(join(tmpdir(), 'inkdesk-finish-')), port: 0 });
  base = `http://127.0.0.1:${app.port}`;

  await j('/api/providers', {
    method: 'POST',
    body: JSON.stringify({ id: 'fake', name: '假端点', baseUrl: fakeBase, models: ['m1'], apiKey: 'k' }),
  });
  await j('/api/providers/fake/activate', { method: 'POST', body: JSON.stringify({ model: 'm1' }) });

  const made = await j('/api/projects', { method: 'POST', body: JSON.stringify({ title: '收尾检测' }) });
  projectId = (made.body!.project as { id: string }).id;
  sceneId = (made.body!.scene as { id: string }).id;
  await j('/api/settings', {
    method: 'POST',
    body: JSON.stringify({ scope: 'project', projectId, patch: { 'generate.beats': false } }),
  });
});
afterAll(() => {
  app.close();
  fake.close();
});

async function runOnce(targetWords = 60): Promise<{ finishReason: string | null; text: string }> {
  const turn = await j(`/api/scenes/${sceneId}/turn`, {
    method: 'POST',
    body: JSON.stringify({ brief: '他往北门走。', projectId, targetWords }),
  });
  const turnId = (turn.body!.turn as { id: string }).id;
  await fetch(`${base}/api/turns/${turnId}/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId }),
  }).then((r) => r.text());
  const scene = await j(`/api/scenes/${sceneId}`);
  const t = (scene.body!.turns as { id: string; finishReason: string | null }[]).find((x) => x.id === turnId)!;
  const blocks = (scene.body!.blocks as { turnId?: string | null; kind: string; text: string }[]) ?? [];
  return {
    finishReason: t.finishReason,
    text: blocks.filter((b) => b.turnId === turnId && b.kind === 'prose').map((b) => b.text).join(''),
  };
}

describe('收尾检测', () => {
  it('模型正常收尾：finishReason=stop', async () => {
    nextFinish = 'stop';
    nextFinishes = [];
    nextText = '写了一半的句子';
    const r = await runOnce();
    expect(r.finishReason).toBe('stop');
    expect(r.text).toContain('写了一半');
  });

  it('撞到输出上限：finishReason=length', async () => {
    nextFinish = 'length';
    nextFinishes = [];
    nextText = '写了一半的句子';
    const r = await runOnce();
    expect(r.finishReason).toBe('length');
  });

  it('中途撞到上限、下一段接着写完：最终按最后一段算正常', async () => {
    nextFinish = 'stop';
    nextText = '雨停之后，他沿着城墙一直走到北门。门洞里没有人，只有一盏被风吹得摇晃的灯。'.repeat(4);
    nextFinishes = ['length', 'length', 'stop'];
    const r = await runOnce(4000);
    expect(r.finishReason).toBe('stop');
  });
});
