import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type App } from '../src/server/app.js';

/**
 * 用提示词生成封面。
 *
 * 起一个假的 /images/generations：既验"请求确实按 OpenAI 兼容的形状发出去了"，
 * 也验返回值两种形态（b64_json / url）里最常见的那种能落成封面。
 */

const PNG_1PX =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let app: App;
let base: string;
let fake: Server;
let fakeBase: string;
let projectId: string;
let seen: { url?: string; auth?: string; body?: string } = {};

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
      seen = { url: req.url, auth: req.headers.authorization, body };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ b64_json: PNG_1PX }] }));
    });
  });
  await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', () => ok()));
  fakeBase = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;

  const dir = mkdtempSync(join(tmpdir(), 'inkdesk-coverai-'));
  app = await startApp({ dataDir: dir, port: 0 });
  base = `http://127.0.0.1:${app.port}`;

  await j('/api/providers', {
    method: 'POST',
    body: JSON.stringify({
      id: 'imgs',
      name: '图片端点',
      baseUrl: fakeBase,
      models: ['fake-image-1'],
      apiKey: 'sk-img',
    }),
  });
  const made = await j('/api/projects', { method: 'POST', body: JSON.stringify({ title: '封面测试' }) });
  projectId = (made.body!.project as { id: string }).id;
});
afterAll(() => {
  app.close();
  fake.close();
});

describe('生成封面', () => {
  it('按 OpenAI 兼容的形状发请求，并把图落成封面', async () => {
    const r = await j(`/api/projects/${projectId}/cover/ai`, {
      method: 'POST',
      body: JSON.stringify({ prompt: '雨夜旧城，霓虹，竖构图，不要文字', providerId: 'imgs', model: 'fake-image-1' }),
    });
    expect(r.status).toBe(200);
    expect(r.body!.model).toBe('fake-image-1');

    // 请求形状
    expect(seen.url).toBe('/images/generations');
    expect(seen.auth).toBe('Bearer sk-img');
    const sent = JSON.parse(seen.body ?? '{}') as { model?: string; prompt?: string; n?: number; response_format?: string };
    expect(sent.model).toBe('fake-image-1');
    expect(sent.prompt).toContain('雨夜');
    expect(sent.n).toBe(1);
    expect(sent.response_format).toBe('b64_json');

    // 封面真的换了，而且能取回来
    const img = await fetch(`${base}/api/projects/${projectId}/cover`);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toContain('image/');
  });

  it('空描述 / 错提供商 / 没 Key 各有明确的 4xx', async () => {
    const empty = await j(`/api/projects/${projectId}/cover/ai`, {
      method: 'POST',
      body: JSON.stringify({ prompt: '  ', providerId: 'imgs' }),
    });
    expect(empty.status).toBe(400);

    const nope = await j(`/api/projects/${projectId}/cover/ai`, {
      method: 'POST',
      body: JSON.stringify({ prompt: 'x', providerId: 'nope' }),
    });
    expect(nope.status).toBe(404);

    // 内置那家没配 Key
    const noKey = await j(`/api/projects/${projectId}/cover/ai`, {
      method: 'POST',
      body: JSON.stringify({ prompt: 'x', providerId: 'deepseek' }),
    });
    expect(noKey.status).toBe(400);
    expect(String(noKey.body!.error)).toContain('Key');
  });

  it('端点报错时把它的原话带回来，不要 500', async () => {
    // 指向一个必然连不上的地址：注册成另一家
    await j('/api/providers', {
      method: 'POST',
      body: JSON.stringify({ id: 'dead', name: '连不上', baseUrl: 'http://127.0.0.1:9/v1', models: ['m'], apiKey: 'k' }),
    });
    const r = await j(`/api/projects/${projectId}/cover/ai`, {
      method: 'POST',
      body: JSON.stringify({ prompt: 'x', providerId: 'dead', model: 'm' }),
    });
    expect(r.status).toBe(502);
    expect(String(r.body!.error)).toContain('生成失败');
  });
});