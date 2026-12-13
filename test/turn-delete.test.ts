import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type App } from '../src/server/app.js';

/**
 * 真删一轮。
 *
 * 界面上的「删除」不能只是把正文标成撤回——那样气泡还占着一个空位。
 * 这里锁住：轮次没了、它名下的块（含概要块）也没了、别的一轮不受影响。
 */

let app: App;
let base: string;
let projectId: string;
let sceneId: string;

const j = async (p: string, init?: RequestInit) => {
  const r = await fetch(base + p, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const t = await r.text();
  return { status: r.status, body: t ? (JSON.parse(t) as Record<string, unknown>) : null };
};

beforeAll(async () => {
  app = await startApp({ dataDir: mkdtempSync(join(tmpdir(), 'inkdesk-turndel-')), port: 0 });
  base = `http://127.0.0.1:${app.port}`;
  const made = await j('/api/projects', { method: 'POST', body: JSON.stringify({ title: '删轮次' }) });
  projectId = (made.body!.project as { id: string }).id;
  sceneId = (made.body!.scene as { id: string }).id;
  await j('/api/settings', {
    method: 'POST',
    body: JSON.stringify({ scope: 'project', projectId, patch: { 'generate.beats': false } }),
  });
});
afterAll(() => app.close());

const newTurn = async (brief: string) =>
  ((await j(`/api/scenes/${sceneId}/turn`, { method: 'POST', body: JSON.stringify({ brief, projectId }) })).body!
    .turn as { id: string }).id;

const sceneState = async () => {
  const s = await j(`/api/scenes/${sceneId}`);
  return {
    turns: (s.body!.turns as { id: string }[]).map((t) => t.id),
    blocks: (s.body!.blocks as { id: string; turnId?: string | null }[]) ?? [],
  };
};

describe('删除一轮', () => {
  it('轮次和它名下的块一起没了，别的轮次还在', async () => {
    const keep = await newTurn('留着的这一轮。');
    const drop = await newTurn('要删掉的那一轮。');

    const before = await sceneState();
    expect(before.turns).toEqual([keep, drop]);

    const r = await j(`/api/turns/${drop}`, { method: 'DELETE' });
    expect(r.status).toBe(200);

    const after = await sceneState();
    expect(after.turns).toEqual([keep]);
    // 被删轮次的概要块也没了
    expect(after.blocks.some((b) => b.turnId === drop)).toBe(false);
    // 留着那轮的块还在
    expect(after.blocks.some((b) => b.turnId === keep)).toBe(true);
  });

  it('删不存在的轮次是 404', async () => {
    const r = await j('/api/turns/nope', { method: 'DELETE' });
    expect(r.status).toBe(404);
  });
});