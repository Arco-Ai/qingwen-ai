import { describe, expect, it } from 'vitest';
import {
  buildOutlinePrompt,
  clampOutlineChapters,
  outlineStructureLabel,
  outlineTemplate,
  OUTLINE_STRUCTURES,
} from '../src/core/plan/outline.js';

/**
 * 大纲的纯逻辑：章节数夹取、提示词内容、没模型时的空骨架。
 * 生成结果长什么样是模型的事，这里只保证"给模型的指令是完整的"。
 */

describe('生成大纲', () => {
  it('章节数夹在 3–40', () => {
    expect(clampOutlineChapters(1)).toBe(3);
    expect(clampOutlineChapters(99)).toBe(40);
    expect(clampOutlineChapters(12.4)).toBe(12);
    expect(clampOutlineChapters('abc')).toBe(12);
    expect(clampOutlineChapters(undefined)).toBe(12);
  });

  it('提示词里带上思路、章数、结构，并明确"只写大纲"', () => {
    const p = buildOutlinePrompt({ idea: '末世堡垒收留幸存者', chapters: 8, structure: 'three-act', title: '堡垒', genre: '末世' });
    expect(p.system).toContain('只输出大纲');
    expect(p.user).toContain('末世堡垒收留幸存者');
    expect(p.user).toContain('8 章');
    expect(p.user).toContain('三幕');
    expect(p.user).toContain('| 章 | 章名 | 这一章发生什么 | 结尾钩子 |');
    expect(p.user).toContain('伏笔');
    // 提示词里不能鼓励写成正文
    expect(p.user).toContain('不要写正文段落');
  });

  it('三种结构都有标签和写法说明', () => {
    expect(OUTLINE_STRUCTURES.map((s) => s.value)).toEqual(['three-act', 'kishotenketsu', 'free']);
    expect(outlineStructureLabel('kishotenketsu').how).toContain('起');
    expect(outlineStructureLabel('three-act').label).toBe('三幕');
  });

  it('空骨架：表格按章数出行，思路保留在里面', () => {
    const t = outlineTemplate({ idea: '一个会移动的堡垒', chapters: 5, structure: 'free' });
    expect(t).toContain('## 一句话卖点');
    expect(t).toContain('一个会移动的堡垒');
    expect(t).toContain('| 章 | 章名 | 这一章发生什么 | 结尾钩子 |');
    expect((t.match(/^\| \d+ /gm) ?? []).length).toBe(5);
    expect(t).toContain('自由');
  });
});