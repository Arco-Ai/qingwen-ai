import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type App } from '../src/server/app.js';

/**
 * 审稿可以临时换模型：只影响这一次请求，不改设置。
 *
 * 没有 Key 时走本地检查，但"用了哪个模型 / 哪家提供商"仍然要如实回传——
 * 界面靠它显示"这次用的是 X"，也是这条链路唯一能离线验证的部分。
 */

let app: App;
let base: string;
let chapterId: string;

const j = async (p: string, init?: RequestInit) =>
  (await fetch(base + p, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } })).json();

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'inkdesk-review-'));
  app = await startApp({ dataDir: dir, port: 0 });
  base = `http://127.0.0.1:${app.port}`;

  // 两家提供商：默认那家 + 一家"推理强"的
  await j('/api/providers', {
    method: 'POST',
    body: JSON.stringify({ id: 'cheap', name: '便宜那家', baseUrl: 'https://a.example.com/v1', models: ['cheap-1'] }),
  });
  await j('/api/providers', {
    method: 'POST',
    body: JSON.stringify({ id: 'smart', name: '推理强', baseUrl: 'https://b.example.com/v1', models: ['think-1', 'think-2'] }),
  });
  // 明确把"便宜那家"设为当前，别依赖新建即激活的副作用
  await j('/api/providers/cheap/activate', { method: 'POST', body: '{}' });

  const made = (await j('/api/projects', { method: 'POST', body: JSON.stringify({ title: '审稿换模型' }) })) as {
    project: { id: string };
    chapter: { id: string };
    scene: { id: string };
  };
  chapterId = made.chapter.id;
  // 审稿要读"成稿"：建一轮、用演示文本生成（没有 Key 时走 demo）、再接受
  const turn = (await j(`/api/scenes/${made.scene.id}/turn`, {
    method: 'POST',
    body: JSON.stringify({ brief: '他推门进去，问起那把剑。', projectId: made.project.id }),
  })) as { turn: { id: string } };
  await fetch(`${base}/api/turns/${turn.turn.id}/generate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ projectId: made.project.id }),
  }).then((r) => r.text());
  await j(`/api/turns/${turn.turn.id}/accept`, { method: 'POST', body: '{}' });
});
afterAll(() => app.close());

const review = async (body: unknown) => {
  const r = await fetch(`${base}/api/chapters/${chapterId}/review`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: await r.json() };
};

describe('审稿按请求选模型', () => {
  it('不传就用当前那家', async () => {
    const r = await review({});
    expect(r.status).toBe(200);
    expect(r.body.providerId).toBe('cheap');
    expect(r.body.model).toBe('cheap-1');
  });

  it('指定提供商 + 模型：这一次改用它的', async () => {
    const r = await review({ providerId: 'smart', model: 'think-2' });
    expect(r.status).toBe(200);
    expect(r.body.providerId).toBe('smart');
    expect(r.body.model).toBe('think-2');
  });

  it('只给提供商，用它的第一个模型', async () => {
    const r = await review({ providerId: 'smart' });
    expect(r.status).toBe(200);
    expect(r.body.model).toBe('think-1');
  });

  it('提供商不存在就 404，不要静默回落到当前那家', async () => {
    const r = await review({ providerId: 'nope' });
    expect(r.status).toBe(404);
  });

  it('换模型不影响设置：下一次不传还是当前那家', async () => {
    await review({ providerId: 'smart', model: 'think-2' });
    const r = await review({});
    expect(r.body.providerId).toBe('cheap');
  });
});