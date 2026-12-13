import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type App } from '../src/server/app.js';

/**
 * 流式 / 非流式开关。
 *
 * 假端点按请求体里的 `stream` 分别回 SSE 或整段 JSON，
 * 这样能证明"关掉流式"真的走的是另一条调用，而不是界面上看起来一样。
 */

const TEXT = '雨停之后，他沿着城墙一直走到北门。';

let app: App;
let base: string;
let fake: Server;
let fakeBase: string;
let projectId: string;
let sceneId: string;
let lastStream: boolean | null = null;
let streamCalls = 0;
let plainCalls = 0;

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
      let stream = false;
      try {
        stream = JSON.parse(body).stream === true;
      } catch {
        /* 不是 JSON 就当非流式 */
      }
      lastStream = stream;
      if (stream) {
        streamCalls += 1;
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
        for (const piece of ['雨停之后，', '他沿着城墙', '一直走到北门。']) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
        }
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 9 } })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      plainCalls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: TEXT }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 9 } }));
    });
  });
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', () => ok()));
  fakeBase = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;

  app = await startApp({ dataDir: mkdtempSync(join(tmpdir(), 'inkdesk-stream-')), port: 0 });
  base = `http://127.0.0.1:${app.port}`;

  await j('/api/providers', {
    method: 'POST',
    body: JSON.stringify({ id: 'fake', name: '假端点', baseUrl: fakeBase, models: ['m1'], apiKey: 'k' }),
  });
  await j('/api/providers/fake/activate', { method: 'POST', body: JSON.stringify({ model: 'm1' }) });

  const made = await j('/api/projects', { method: 'POST', body: JSON.stringify({ title: '流式测试' }) });
  projectId = (made.body!.project as { id: string }).id;
  sceneId = (made.body!.scene as { id: string }).id;

  // 关掉要点，只测生成这一段
  await j('/api/settings', {
    method: 'POST',
    body: JSON.stringify({ scope: 'project', projectId, patch: { 'generate.beats': false } }),
  });
});
afterAll(() => {
  app.close();
  fake.close();
});

/** 建一轮、跑一次生成、返回这一场可见正文 */
async function runOnce(brief: string): Promise<string> {
  const turn = await j(`/api/scenes/${sceneId}/turn`, {
    method: 'POST',
    body: JSON.stringify({ brief, projectId, targetWords: 60 }),
  });
  const turnId = (turn.body!.turn as { id: string }).id;
  // 读完 SSE
  await fetch(`${base}/api/turns/${turnId}/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId }),
  }).then((r) => r.text());

  const scene = await j(`/api/scenes/${sceneId}`);
  const blocks = (scene.body!.blocks as { kind: string; text: string; retracted?: number }[]) ?? [];
  return blocks
    .filter((b) => b.kind === 'prose' && !b.retracted)
    .map((b) => b.text)
    .join('');
}

describe('流式 / 非流式', () => {
  it('默认走流式', async () => {
    const text = await runOnce('他往北门走。');
    expect(lastStream).toBe(true);
    expect(streamCalls).toBeGreaterThan(0);
    expect(text).toContain('北门');
  });

  it('关掉之后走非流式：请求里 stream=false，整段一次回来', async () => {
    await j('/api/settings', {
      method: 'POST',
      body: JSON.stringify({ scope: 'project', projectId, patch: { 'generate.stream': false } }),
    });
    const before = plainCalls;
    const text = await runOnce('雨停之后他继续走。');
    expect(lastStream).toBe(false);
    expect(plainCalls).toBeGreaterThan(before);
    expect(text).toContain('北门');
  });

  it('再打开又回到流式', async () => {
    await j('/api/settings', {
      method: 'POST',
      body: JSON.stringify({ scope: 'project', projectId, patch: { 'generate.stream': true } }),
    });
    const before = streamCalls;
    await runOnce('再走一段。');
    expect(lastStream).toBe(true);
    expect(streamCalls).toBeGreaterThan(before);
  });
});