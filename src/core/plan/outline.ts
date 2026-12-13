/**
 * 大纲：把一句粗糙的思路，交给模型扩成可执行的分章大纲。
 *
 * 为什么写成 Markdown 表格：作者下一步往往就是照着这张表拆章、写概要。
 * 表格一行一章，章名 / 这一章发生什么 / 结尾钩子三列，扫一眼就知道哪章薄。
 *
 * 这一层只有提示词和"没模型时的骨架"，不碰网络，方便单测。
 */

export type OutlineStructure = 'three-act' | 'kishotenketsu' | 'free';

export const OUTLINE_STRUCTURES: { value: OutlineStructure; label: string; how: string }[] = [
  { value: 'three-act', label: '三幕', how: '第一幕约 1/4 铺陈与打破平衡；第二幕约 1/2 升级、中点反转；第三幕约 1/4 收束。' },
  { value: 'kishotenketsu', label: '起承转合', how: '起：人物与日常；承：展开与加深；转：意外转折；合：收束与余味。' },
  { value: 'free', label: '自由', how: '不套结构，按最合适的节奏分章，但要有因果推进。' },
];

export interface OutlineInput {
  idea: string;
  chapters: number;
  structure: OutlineStructure;
  title?: string;
  genre?: string | null;
}

/** 章节数夹在 3–40：少于三章不像大纲，多于四十章模型会开始敷衍 */
export function clampOutlineChapters(n: unknown): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 12;
  return Math.min(40, Math.max(3, Math.round(v)));
}

export function outlineStructureLabel(s: OutlineStructure): { label: string; how: string } {
  return OUTLINE_STRUCTURES.find((x) => x.value === s) ?? OUTLINE_STRUCTURES[0];
}

export function buildOutlinePrompt(input: OutlineInput): { system: string; user: string } {
  const chapters = clampOutlineChapters(input.chapters);
  const st = outlineStructureLabel(input.structure);
  const system =
    '你是资深的长篇小说策划编辑，擅长把一句粗糙的想法发展成可执行的大纲。' +
    '只输出大纲，不写正文；不要解释你做了什么，不要客套。';
  const user = [
    `作品：${input.title?.trim() || '未命名'}`,
    `题材：${input.genre?.trim() || '不限'}`,
    `一句话思路：${input.idea.trim()}`,
    `计划篇幅：${chapters} 章`,
    `叙事结构：${st.label}——${st.how}`,
    '',
    '请严格按下面的 Markdown 格式输出：',
    '',
    '## 一句话卖点',
    '（一句话，不超过 40 字）',
    '',
    '## 主要人物',
    '- 名字：想要什么；怕什么 / 弱点是什么（3–6 人）',
    '',
    '## 分章大纲',
    '| 章 | 章名 | 这一章发生什么 | 结尾钩子 |',
    '| --- | --- | --- | --- |',
    `（共 ${chapters} 行，每格一两句话，别写成正文）`,
    '',
    '## 伏笔',
    '- （三条，后面可以回收的东西）',
    '',
    `注意：不要写正文段落；总长控制在 ${chapters * 45} 字以内；章与章之间要有因果推进，不要每章都从零开始。`,
  ].join('\n');
  return { system, user };
}

/** 没配模型时的空骨架：结构先摆好，作者可以直接填 */
export function outlineTemplate(input: OutlineInput): string {
  const chapters = clampOutlineChapters(input.chapters);
  const st = outlineStructureLabel(input.structure);
  const rows = Array.from({ length: chapters }, (_, i) => `| ${i + 1} | 待定 | 待填 | 待填 |`).join('\n');
  return [
    '## 一句话卖点',
    `（待填：把「${input.idea.trim().slice(0, 40)}」浓缩成一句钩子）`,
    '',
    '## 主要人物',
    '- 主角：想要什么；弱点是什么',
    '- 对手：想要什么；弱点是什么',
    '- 同伴：想要什么；弱点是什么',
    '',
    '## 分章大纲',
    `<!-- ${st.label}：${st.how} -->`,
    '| 章 | 章名 | 这一章发生什么 | 结尾钩子 |',
    '| --- | --- | --- | --- |',
    rows,
    '',
    '## 伏笔',
    '- 待填',
  ].join('\n');
}