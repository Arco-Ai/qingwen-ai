import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, migrate, type Db } from '../src/server/db/index.js';
import { SCHEMA_VERSION } from '../src/server/db/schema.js';
import * as repo from '../src/server/db/repo.js';
import { generateBubble } from '../src/server/services/generate.js';
import type { VerifyResult } from '../src/core/beats/verify.js';

/**
 * "新出现的地名"必须认设定库。
 *
 * 这个提示是给"模型自己编了个地方"用的。以前调用处固定传空数组，
 * 于是设定库里早就写过的地名每一轮都被报成新地名——纯噪音。
 *
 * 演示文本里没有地名后缀（观/山/城…），所以这里起一个假的服务端，
 * 让它吐出带地名的正文——测的是真实链路，不是 core 函数本身。
 */

let db: Db;
let projectId: string;
let sceneId: string;
let server: Server;
let baseUrl: string;

/** 假的服务端：不管被调几次，都流式回同一段带地名的正文 */
const TEXT = '他往青崖观走去，山门紧闭。';

beforeAll(async () => {
  server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: TEXT } }] })}\n\n`);
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 20 } })}\n\n`);
    res.write('data: [DONE]\n\n');
    res.end();
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'inkdesk-entities-'));
  db = openDb(join(dir, 'test.db'));
  migrate(db);
  const made = repo.createProject(db, { title: '地名测试' }, SCHEMA_VERSION);
  projectId = made.project.id;
  sceneId = made.scene.id;
});

async function runAndVerify(): Promise<VerifyResult> {
  const turn = repo.createTurn(db, {
    sceneId,
    mode: 'brief',
    input: '他推门进去，问起那把剑。',
    strength: 'balanced',
    segments: 1,
    targetWords: 120,
    briefBlockId: null,
    model: 'fake',
    params: null,
  });
  let verify: VerifyResult | null = null;
  for await (const ev of generateBubble({
    db,
    projectId,
    sceneId,
    turnId: turn.id,
    apiKey: 'k',
    endpoint: { baseUrl, model: 'fake' },
    signal: new AbortController().signal,
  })) {
    if (ev.t === 'verify') verify = ev.result;
  }
  if (!verify) throw new Error('没有 verify 事件');
  return verify;
}

describe('新地名要认设定库', () => {
  it('设定库为空时照旧会报（这个提示没有失效）', async () => {
    const r = await runAndVerify();
    expect(r.newEntities.map((e) => e.name)).toContain('青崖观');
  });

  it('设定库里写过这个地名，就不再报', async () => {
    repo.createLore(db, projectId, { kind: 'place', title: '青崖观', trigger: 'always', body: '山里的道观' });
    const r = await runAndVerify();
    expect(r.newEntities.map((e) => e.name)).not.toContain('青崖观');
  });

  it('写在关键词里（别名）也认', async () => {
    repo.createLore(db, projectId, {
      kind: 'place',
      title: '那座道观',
      trigger: 'key',
      keys: ['青崖观'],
      body: '别名在关键词里',
    });
    const r = await runAndVerify();
    expect(r.newEntities.map((e) => e.name)).not.toContain('青崖观');
  });

  it('别的地名照旧会报', async () => {
    repo.createLore(db, projectId, { kind: 'place', title: '雨巷', trigger: 'always', body: '另一个地方' });
    const r = await runAndVerify();
    expect(r.newEntities.map((e) => e.name)).toContain('青崖观');
  });
});
