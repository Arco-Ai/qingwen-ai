import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type App } from '../src/server/app.js';

/**
 * 自动世界书全链路：写一轮 → 生成 → 自动提炼 → 世界书里多一条「自动」条目。
 *
 * 假端点要分得清两种请求：生成正文（SSE）和世界书提炼（普通 JSON）。
 * 用 system 里有没有「资料管理员」来区分。
 */

let app: App;
let base: string;
let fake: Server;
let fakeBase: string;
let projectId: string;
let sceneId: string;

const j = async (p: string, init?: RequestInit) => {
  const r = await fetch(base + p, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const t = await r.text();
  return { status: r.status, body: t ? (JSON.parse(t) as Record<string, unknown>) : null };
};

beforeAll(async () => {
  fake = createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      let body: { messages?: { role: string; content: string }[]; stream?: boolean } = {};
      try {
        body = JSON.parse(raw);
      } catch {
        /* 当生成请求 */
      }
      const system = (body.messages ?? []).find((m) => m.role === 'system')?.content ?? '';
      if (system.includes('资料管理员')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    '[{"kind":"character","title":"沈更","keys":["沈更","更夫"],"body":"更楼的守夜人，话少。"}]',
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 20 },
          }),
        );
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '沈更把灯点上。' } }] })}\n\n`);
      res.write(
        `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 20 } })}\n\n`,
      );
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', () => ok()));
  fakeBase = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;

  app = await startApp({ dataDir: mkdtempSync(join(tmpdir(), 'inkdesk-wb-')), port: 0 });
  base = `http://127.0.0.1:${app.port}`;

  await j('/api/providers', {
    method: 'POST',
    body: JSON.stringify({ id: 'fake', name: '假端点', baseUrl: fakeBase, models: ['m1'], apiKey: 'k' }),
  });
  await j('/api/providers/fake/activate', { method: 'POST', body: JSON.stringify({ model: 'm1' }) });

  const made = await j('/api/projects', { method: 'POST', body: JSON.stringify({ title: '世界书测试' }) });
  projectId = (made.body!.project as { id: string }).id;
  sceneId = (made.body!.scene as { id: string }).id;
  await j('/api/settings', {
    method: 'POST',
    body: JSON.stringify({
      scope: 'project',
      projectId,
      patch: { 'generate.beats': false, 'worldbook.auto': true },
    }),
  });
});
afterAll(() => {
  app.close();
  fake.close();
});

describe('自动世界书', () => {
  it('写完一轮自动记入世界书，条目按关键词注入', async () => {
    const turn = await j(`/api/scenes/${sceneId}/turn`, {
      method: 'POST',
      body: JSON.stringify({ brief: '他点亮更楼的灯。', projectId, targetWords: 80 }),
    });
    const turnId = (turn.body!.turn as { id: string }).id;
    await fetch(`${base}/api/turns/${turnId}/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId }),
    }).then((r) => r.text());

    const lore = await j(`/api/projects/${projectId}/lore`);
    const entries = lore.body!.entries as {
      title: string;
      source?: string;
      trigger: string;
      keys: string[];
      enabled: boolean;
    }[];
    const wb = entries.find((e) => e.title === '沈更');
    expect(wb).toBeTruthy();
    expect(wb!.source).toBe('auto');
    expect(wb!.trigger).toBe('key');
    expect(wb!.keys).toContain('更夫');
    expect(wb!.enabled).toBe(true);
  });

  it('开关关掉就不再记', async () => {
    await j('/api/settings', {
      method: 'POST',
      body: JSON.stringify({ scope: 'project', projectId, patch: { 'worldbook.auto': false } }),
    });
    const turn = await j(`/api/scenes/${sceneId}/turn`, {
      method: 'POST',
      body: JSON.stringify({ brief: '他吹灭了灯。', projectId, targetWords: 80 }),
    });
    const turnId = (turn.body!.turn as { id: string }).id;
    await fetch(`${base}/api/turns/${turnId}/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId }),
    }).then((r) => r.text());
    const lore = await j(`/api/projects/${projectId}/lore`);
    const entries = lore.body!.entries as { title: string }[];
    expect(entries.filter((e) => e.title === '沈更')).toHaveLength(1);
  });
});