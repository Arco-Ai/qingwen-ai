/**
 * 自动世界书：每轮写完后，从这段正文里提炼 1–3 条值得长期记住的设定。
 *
 * 为什么只提炼"明确写出的事实"：这条链路上模型最容易干的事是替作者编设定、
 * 或者把情节复述一遍。世界书要的是可复用的事实（谁、在哪、什么规则），
 * 所以提示词和解析都往这个方向收：宁缺毋滥，空数组是合法答案。
 *
 * 这一层不碰网络，方便单测。
 */
import { isLoreKind, type LoreKind } from '../../shared/lore.js';

export interface WorldbookDraft {
  kind: LoreKind;
  title: string;
  keys: string[];
  body: string;
}

/** 一轮最多记三条：再多就不是"要点"了，是把正文重抄一遍 */
export const WORLDBOOK_MAX_ENTRIES = 3;

export function buildWorldbookPrompt(
  text: string,
  existingTitles: readonly string[] = [],
): { system: string; user: string } {
  const existing = existingTitles
    .filter(Boolean)
    .slice(0, 40)
    .map((t) => `- ${t}`)
    .join('\n');
  const system =
    '你是长篇小说的资料管理员。你的任务是从刚写完的正文里，提炼值得长期记住的设定，写进世界书。' +
    '只输出 JSON，不要解释，不要客套。';
  const user = [
    '下面是一段刚写完的正文。',
    '',
    text,
    '',
    '请提炼 1–3 条设定条目：',
    '- 只写正文里明确出现的事实，不推测、不复述情节、不替作者发明设定；',
    '- kind 只能是 setting（世界观/时代/规则）、character（人物）、place（地点）、item（物件）、rule（禁例）；',
    '- 每条给：kind、title（不超过 16 字）、keys（2–6 个正文里会出现的关键词或别名）、body（不超过 120 字）；',
    '- 如果这段没有值得记的新设定，就输出 []。',
    '',
    `世界书里已有的标题（不要重复）：`,
    existing || '（还没有）',
    '',
    '只输出 JSON 数组，例如：',
    '[{"kind":"character","title":"沈更","keys":["沈更","更夫"],"body":"更楼的守夜人，话少，认得城里的每一个人。"}]',
  ].join('\n');
  return { system, user };
}

const norm = (s: string): string => s.trim().toLowerCase();

/**
 * 解析模型输出。
 * 允许 ```json 围栏、前后废话；只要数组本身合法。逐条校验，坏的直接丢，
 * 不因为一条脏数据把整轮结果作废。
 */
export function parseWorldbookEntries(raw: string, existingTitles: readonly string[] = []): WorldbookDraft[] {
  const text = String(raw ?? '').trim();
  if (!text) return [];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('[');
  const end = body.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let arr: unknown;
  try {
    arr = JSON.parse(body.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];

  const seen = new Set(existingTitles.map(norm));
  const out: WorldbookDraft[] = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const title = typeof o.title === 'string' ? o.title.trim().slice(0, 20) : '';
    const bodyText = typeof o.body === 'string' ? o.body.trim().slice(0, 300) : '';
    if (!title || !bodyText) continue;
    if (seen.has(norm(title))) continue;

    const rawKeys = Array.isArray(o.keys) ? o.keys : [];
    const keys = [
      ...new Set(
        rawKeys
          .filter((k): k is string => typeof k === 'string')
          .map((k) => k.trim())
          .filter(Boolean),
      ),
    ].slice(0, 6);
    const kind = isLoreKind(String(o.kind)) ? (o.kind as LoreKind) : 'setting';

    seen.add(norm(title));
    out.push({ kind, title, keys: keys.length ? keys : [title], body: bodyText });
    if (out.length >= WORLDBOOK_MAX_ENTRIES) break;
  }
  return out;
}