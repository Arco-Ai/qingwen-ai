import { describe, expect, it } from 'vitest';
import { buildWorldbookPrompt, parseWorldbookEntries, WORLDBOOK_MAX_ENTRIES } from '../src/core/worldbook/auto.js';

/**
 * 自动世界书：提示词要盯住"只写事实"，解析要扛得住模型的各种包装。
 */

describe('自动世界书', () => {
  it('提示词带上正文、已有标题，并明确只要事实', () => {
    const p = buildWorldbookPrompt('沈更把灯点上。', ['更楼']);
    expect(p.system).toContain('资料管理员');
    expect(p.user).toContain('沈更把灯点上。');
    expect(p.user).toContain('不要重复');
    expect(p.user).toContain('- 更楼');
    expect(p.user).toContain('JSON');
    expect(p.user).toContain('[]');
  });

  it('从围栏 JSON 的包装里解析出条目', () => {
    const raw =
      '好的，结果如下：\n```json\n[{"kind":"character","title":"沈更","keys":["沈更","更夫"],"body":"更楼的守夜人。"}]\n```\n';
    const out = parseWorldbookEntries(raw);
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({ kind: 'character', title: '沈更', keys: ['沈更', '更夫'], body: '更楼的守夜人。' });
  });

  it('最多三条；已有标题与重复标题都丢掉', () => {
    const raw = JSON.stringify([
      { kind: 'character', title: '沈更', keys: ['沈更'], body: 'a' },
      { kind: 'place', title: '更楼', keys: ['更楼'], body: 'b' },
      { kind: 'item', title: '铜灯', keys: ['灯'], body: 'c' },
      { kind: 'rule', title: '宵禁', keys: ['宵禁'], body: 'd' },
    ]);
    const out = parseWorldbookEntries(raw, ['更楼']);
    expect(out.map((x) => x.title)).toEqual(['沈更', '铜灯', '宵禁']);
    expect(out.length).toBeLessThanOrEqual(WORLDBOOK_MAX_ENTRIES);
  });

  it('kind 认不出就退回 setting；keys 空就用标题；正文空的整条丢', () => {
    const raw = JSON.stringify([
      { kind: 'weird', title: '雨', keys: [], body: '一直在下。' },
      { title: '空的', keys: ['空'], body: '' },
    ]);
    const out = parseWorldbookEntries(raw);
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('setting');
    expect(out[0].keys).toEqual(['雨']);
  });

  it('不是 JSON、空数组、空字符串都安全返回空', () => {
    expect(parseWorldbookEntries('我觉得这段没有新设定')).toEqual([]);
    expect(parseWorldbookEntries('[]')).toEqual([]);
    expect(parseWorldbookEntries('')).toEqual([]);
    expect(parseWorldbookEntries('null')).toEqual([]);
  });
});