import { describe, expect, it, beforeEach } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, migrate, type Db } from '../src/server/db/index.js';
import { SCHEMA_VERSION } from '../src/server/db/schema.js';
import * as repo from '../src/server/db/repo.js';
import { generateBubble } from '../src/server/services/generate.js';

/**
 * 费用记账：钱花了就得记。
 *
 * 两条曾经漏掉的路径：
 * - 解析要点那一笔（建轮次时发生，那时还没生成正文）——以前拿到 usage 就丢；
 * - 「换一版」复用同一个 turnId——以前轮次上只留最后一次的金额。
 *
 * 所以"这一轮花了多少"必须是**挂在这一轮上的所有调用之和**，不是本次循环的局部合计。
 */

let db: Db;
let projectId: string;
let sceneId: string;

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'inkdesk-cost-'));
  db = openDb(join(dir, 'test.db'));
  migrate(db);
  const made = repo.createProject(db, { title: '记账测试' }, SCHEMA_VERSION);
  projectId = made.project.id;
  sceneId = made.scene.id;
});

function makeTurn(model = 'deepseek-chat') {
  return repo.createTurn(db, {
    sceneId,
    mode: 'brief',
    input: '他推门进去，问起那把剑。',
    strength: 'balanced',
    segments: 1,
    targetWords: 200,
    briefBlockId: null,
    model,
    params: null,
  });
}

const runDemo = async (turnId: string) => {
  const events = [];
  for await (const ev of generateBubble({
    db,
    projectId,
    sceneId,
    turnId,
    apiKey: null,
    demo: true,
    signal: new AbortController().signal,
    demoDelayMs: 0,
  })) {
    events.push(ev);
  }
  return events;
};

describe('记账本身', () => {
  it('recordUsage 落库并返回这一笔的钱', () => {
    const cost = repo.recordUsage(db, {
      role: 'review',
      model: 'deepseek-chat',
      usage: { promptTokens: 1_000_000, completionTokens: 1_000_000 },
    });
    // 定价表里 deepseek-chat 是 2 / 8 每百万
    expect(cost).toBeCloseTo(10, 4);
    const rows = db.all<{ role: string; cost: number }>('SELECT role, cost FROM invocations');
    expect(rows).toHaveLength(1);
    expect(rows[0].role).toBe('review');
  });

  it('没有单价时按 0 算，但记录照样在', () => {
    const cost = repo.recordUsage(db, {
      role: 'rewrite',
      model: '没配过价的模型',
      usage: { promptTokens: 500, completionTokens: 500 },
    });
    expect(cost).toBe(0);
    expect(db.all('SELECT id FROM invocations')).toHaveLength(1);
  });

  it('独立调用（不挂轮次）也记，turnId 为空', () => {
    repo.recordUsage(db, { role: 'plan', model: 'deepseek-chat', usage: { promptTokens: 10, completionTokens: 10 } });
    const row = db.get<{ turnId: string | null }>('SELECT turnId FROM invocations LIMIT 1');
    expect(row?.turnId).toBeNull();
  });
});

describe('这一轮的金额是汇总出来的', () => {
  it('解析要点那一笔要算进轮次', async () => {
    const turn = makeTurn();
    // 建轮次时解析要点花的钱：以前这一笔被整个丢掉
    const beatsCost = repo.recordUsage(db, {
      role: 'beats',
      model: 'deepseek-chat',
      usage: { promptTokens: 1_000_000, completionTokens: 1_000_000 },
      turnId: turn.id,
    });
    expect(beatsCost).toBeGreaterThan(0);

    await runDemo(turn.id);

    const after = repo.getTurn(db, turn.id)!;
    const sum = repo.sumInvocationForTurn(db, turn.id);
    expect(sum.cost).toBeGreaterThanOrEqual(beatsCost);
    expect(after.cost).toBeCloseTo(sum.cost, 6);
    expect(after.cost).toBeGreaterThanOrEqual(beatsCost);
  });

  it('换一版不抹掉之前那次花的钱', async () => {
    const turn = makeTurn();
    repo.recordUsage(db, {
      role: 'beats',
      model: 'deepseek-chat',
      usage: { promptTokens: 1_000_000, completionTokens: 1_000_000 },
      turnId: turn.id,
    });
    const first = repo.sumInvocationForTurn(db, turn.id).cost;

    // 同一个 turn 再生成一次（「换一版」复用 turnId）
    await runDemo(turn.id);
    repo.recordUsage(db, {
      role: 'draft',
      model: 'deepseek-chat',
      usage: { promptTokens: 1_000_000, completionTokens: 1_000_000 },
      turnId: turn.id,
    });
    await runDemo(turn.id);

    const after = repo.getTurn(db, turn.id)!;
    const sum = repo.sumInvocationForTurn(db, turn.id);
    expect(sum.cost).toBeGreaterThan(first);
    expect(after.cost).toBeCloseTo(sum.cost, 6);
  });

  it('生成事件里报的金额与落库一致', async () => {
    const turn = makeTurn();
    repo.recordUsage(db, {
      role: 'beats',
      model: 'deepseek-chat',
      usage: { promptTokens: 1_000_000, completionTokens: 1_000_000 },
      turnId: turn.id,
    });
    const events = await runDemo(turn.id);
    const done = events.find((e) => e.t === 'done') as { cost: number } | undefined;
    const after = repo.getTurn(db, turn.id)!;
    expect(done).toBeTruthy();
    expect(done!.cost).toBeCloseTo(after.cost ?? 0, 6);
  });
});
