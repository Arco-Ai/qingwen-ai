/**
 * 自动世界书：把一轮正文交给模型提炼成 1–3 条世界上条目。
 *
 * 为什么不在这里落库：调用方（生成路由）要顺手记账、要吞掉错误、还要拿
 * 已有的标题去重；把"调模型 + 解析"收在这里，落库留在路由里，边界更清楚。
 */
import { chatOnce, type Usage } from './providers.js';
import { buildWorldbookPrompt, parseWorldbookEntries, type WorldbookDraft } from '../../core/worldbook/auto.js';

export async function extractWorldbook(opts: {
  text: string;
  existingTitles: string[];
  baseUrl: string;
  apiKey: string;
  model: string;
  signal: AbortSignal;
}): Promise<{ drafts: WorldbookDraft[]; usage: Usage }> {
  const p = buildWorldbookPrompt(opts.text, opts.existingTitles);
  const r = await chatOnce({
    baseUrl: opts.baseUrl,
    apiKey: opts.apiKey,
    model: opts.model,
    messages: [
      { role: 'system', content: p.system },
      { role: 'user', content: p.user },
    ],
    temperature: 0.2,
    maxTokens: 800,
    signal: opts.signal,
  });
  return { drafts: parseWorldbookEntries(r.text, opts.existingTitles), usage: r.usage };
}