import type { Db } from '../db/index.js';
import * as repo from '../db/repo.js';
import { compose } from '../../core/pipeline/compose.js';
import { countChars } from '../../core/pipeline/tokens.js';
import { planCalls } from '../../core/generate/plan.js';
import { looksComplete, seamTail, stitch } from '../../core/generate/stitch.js';
import { verifyBeats } from '../../core/beats/verify.js';
import { TAIL_CHARS } from '../../shared/constants.js';
import type { TurnEvent } from '../../shared/events.js';
import { buildContext } from './context.js';
import { chatOnce, ProviderError, streamChat, type Usage } from './providers.js';
import { costOf } from './cost.js';

export interface RunOpts {
  db: Db;
  projectId: string;
  sceneId: string;
  turnId: string;
  apiKey: string | null;
  /**
   * 当前提供商给出的端点。
   *
   * settings 里也有一份 baseUrl/model（M0 的遗留），但那只是兜底：
   * 提供商列表才是"用谁"的唯一真相，这里不覆盖就会出现
   * "设置里换了提供商，生成却还在打老地址"。
   */
  endpoint?: { baseUrl: string; model: string };
  /** 这次用的是哪个提供商（只用来查单价；没有就按模型名查） */
  providerId?: string;
  signal: AbortSignal;
  /** 没有 key 时用演示文本，让人能先把界面走一遍 */
  demo?: boolean;
  /** 演示模式每块之间的停顿，测试里传 0 */
  demoDelayMs?: number;
  /** 这一次额外加的后置词（多角色同台用） */
  extraSuffix?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 各家对"撞到输出上限"的叫法不同（OpenAI 系 length，Anthropic 兼容层
 * 常见 max_tokens）。判定统一走这里，落库时仍只写 'length'。
 */
const CUT_FINISH = /^(length|max_tokens)$/i;

/**
 * "大概写到第几条"的廉价判断：拿每条要点的前 4 个字去正文里找。
 *
 * 只用来给模型一句提示（"前 N 条已写过，接着往后写"），
 * 不用于任何判定——真正的核对在循环结束后由 verifyBeats 做。
 * 这里错一点没关系，那边错一点就是误报。
 */
function countRoughlyLanded(beats: { text: string }[], text: string): number {
  if (!text) return 0;
  let n = 0;
  for (const b of beats) {
    const key = Array.from(b.text.replace(/\s/g, '')).slice(0, 4).join('');
    if (key && text.includes(key)) n++;
    else break;
  }
  return n;
}

/**
 * 演示模式的假正文。
 *
 * 存在的理由很实际：没有 API Key 的时候，界面上的分段进度、接缝去重、
 * 要点核对、用量条全都走不到——而这些恰恰是最容易做错的地方。
 * 它必须和真生成走同一条链路，只换掉"文本从哪来"。
 */
function demoPass(
  beats: { text: string }[],
  targetChars: number,
  round: number,
): string {
  const env = [
    '雨从檐角淌下来，落在青石板上，声音很轻。',
    '屋里有股旧木头和香灰混在一起的气味。',
    '灯芯爆了一下，影子在墙上晃了晃。',
    '风从门缝里挤进来，把他衣袖吹得贴在腕上。',
  ];
  const paras: string[] = [];
  let n = 0;
  const push = (s: string) => {
    paras.push(s);
    n += countChars(s);
  };

  for (let i = 0; i < beats.length && n < targetChars; i++) {
    const b = beats[i].text.replace(/[。；]$/, '');
    push(`${b}。${env[(i + round) % env.length]}${env[(i + round + 1) % env.length]}他没有立刻动，像是在等一个不会来的回答。`);
  }
  let k = 0;
  while (n < targetChars && k < 60) {
    push(`${env[(k + round) % env.length]}${env[(k + round + 2) % env.length]}`);
    k++;
  }
  return paras.join('\n');
}

function usageOf(u: Usage, model: string, price: ReturnType<typeof repo.priceOf>) {
  return {
    promptTokens: u.promptTokens,
    completionTokens: u.completionTokens,
    cost: costOf(price, u),
    model,
  };
}

/**
 * 分段生成一个气泡。
 *
 * 一个气泡可以是六千字，但一次调用的产出上限和质量拐点都在一两千字，
 * 所以"气泡是展示单位，不是调用单位"——这里就是那句话的实现。
 *
 * 四条纪律（每一条都对应一个具体的坏结果）：
 * ① 每次调用都带上一段尾段，否则第二段会重新描写一遍场景
 * ② finish_reason=length 不算结束，它意味着"被截断了"
 * ③ 已落地要点数只用于提示，不用来硬切——硬切会让段落错位
 * ④ 要点核对在循环结束后算，中途算会大面积误报
 */
export async function* generateBubble(o: RunOpts): AsyncGenerator<TurnEvent> {
  const turn = repo.getTurn(o.db, o.turnId);
  if (!turn) {
    yield { t: 'error', stage: 'load', message: '这一轮不存在', retryable: false };
    return;
  }

  const priceRow = repo.priceOfModel(o.db, turn.model ?? '', o.providerId);
  const price = priceRow ?? { inputPerM: 0, outputPerM: 0, cachedInputPerM: 0, currency: 'CNY', fxRate: 1 };
  const plan = planCalls(turn.targetWords);
  const warnings: string[] = [];
  const demo = o.demo === true || !o.apiKey;
  // 没单价就别假装是 0 元：说一句，人才知道要补价格表
  if (!priceRow && !demo) {
    warnings.push(`没有「${turn.model || '这个模型'}」的单价，这一轮的费用按 0 算（不是免费，是没配价格）`);
  }

  yield { t: 'plan', calls: plan.calls, perCall: plan.perCall, targetWords: turn.targetWords };
  if (plan.unreachable) warnings.push(`目标 ${turn.targetWords} 字超过单次上限×分段数，实际最多约 ${plan.projected} 字`);
  if (plan.targetClamped) warnings.push('目标字数超出允许区间，已夹取');

  // 生成前先快照：这是"改坏了能回"的落点
  repo.snapshotScene(o.db, turn.sceneId, '生成前', turn.id);

  let acc = '';
  let written = 0;
  let totalPrompt = 0;
  let totalCompletion = 0;
  let totalCost = 0;
  let lastFinish = 'stop';
  /**
   * 只有最后一段撞到上限，交付出去的文本才算"没写完"。
   * 中途的 length 会由下一段接着写，不能留到最后一起误报——
   * 否则续写明明收了尾，气泡下面还挂着"这一段没写完"。
   */
  let truncated = false;
  let aborted = false;

  for (let i = 0; i < plan.calls; i++) {
    if (o.signal.aborted) {
      aborted = true;
      break;
    }
    yield { t: 'seg-start', i, total: plan.calls };

    const { ctx, settings } = buildContext(o.db, {
      projectId: o.projectId,
      sceneId: turn.sceneId,
      turn,
      extraSuffix: o.extraSuffix,
    });
    // ② 接缝：把"已经写出的最后 200 字"当上一段喂回去，而不是整篇
    const composed = compose(
      {
        ...ctx,
        previousText: written > 0 ? seamTail(acc, TAIL_CHARS) : ctx.previousText,
        alreadyWritten: written,
        doneBeats: countRoughlyLanded(ctx.beats, acc),
      },
      { contextWindow: settings.contextWindow, perCallWords: plan.perCall },
    );
    for (const w of composed.warnings) if (!warnings.includes(w)) warnings.push(w);

    const baseUrl = o.endpoint?.baseUrl || settings.baseUrl;
    const model = o.endpoint?.model || settings.model;

    let seg = '';
    const started = Date.now();
    let usage: Usage = { promptTokens: 0, completionTokens: 0, cachedTokens: 0, finishReason: 'stop' };
    let callError: Error | null = null;

    if (demo) {
      const text = demoPass(repo.listBeats(o.db, turn.id), plan.perCall, i);
      const chars = Array.from(text);
      for (let base = 0; base < chars.length; base += 45) {
        if (o.signal.aborted) {
          aborted = true;
          break;
        }
        const p = chars.slice(base, base + 45).join('');
        seg += p;
        yield { t: 'delta', i, text: p };
        if (o.demoDelayMs) await sleep(o.demoDelayMs);
      }
      usage = {
        promptTokens: composed.inputTokens,
        completionTokens: Math.round(countChars(seg) / 1.6),
        cachedTokens: 0,
        finishReason: 'stop',
      };
    } else if (settings.stream === false) {
      /**
       * 非流式：一次拿完整段再显示。
       *
       * 有的端点/中转流式不稳（半个 JSON、连接中断、usage 缺失），
       * 关掉流式反而更省心——代价是首字要等整段生成完。
       * 仍然发一条 delta 事件，界面上的气泡照常显示，只是没有逐字效果。
       */
      try {
        const r = await chatOnce({
          baseUrl,
          apiKey: o.apiKey!,
          model,
          messages: composed.messages,
          temperature: settings.temperature,
          topP: settings.topP,
          maxTokens: settings.maxOutputTokens,
          signal: o.signal,
        });
        if (r.text) {
          seg += r.text;
          yield { t: 'delta', i, text: r.text };
        }
        usage = r.usage;
      } catch (e) {
        if ((e as Error).name === 'AbortError') {
          aborted = true;
        } else {
          callError = e as Error;
        }
      }
    } else {
      try {
        for await (const chunk of streamChat({
          baseUrl,
          apiKey: o.apiKey!,
          model,
          messages: composed.messages,
          temperature: settings.temperature,
          topP: settings.topP,
          maxTokens: settings.maxOutputTokens,
          signal: o.signal,
        })) {
          if (chunk.delta) {
            seg += chunk.delta;
            yield { t: 'delta', i, text: chunk.delta };
          }
          if (chunk.usage) usage = chunk.usage;
        }
      } catch (e) {
        if ((e as Error).name === 'AbortError') {
          aborted = true;
        } else {
          callError = e as Error;
        }
      }
    }

    const latency = Date.now() - started;
    const u = usageOf(usage, model, price);
    totalPrompt += u.promptTokens;
    totalCompletion += u.completionTokens;
    totalCost += u.cost;
    lastFinish = usage.finishReason;
    truncated = CUT_FINISH.test(usage.finishReason);

    repo.recordInvocation(o.db, {
      turnId: turn.id,
      segmentIdx: i,
      ts: Date.now(),
      role: 'draft',
      model,
      promptTokens: u.promptTokens,
      completionTokens: u.completionTokens,
      cachedTokens: usage.cachedTokens,
      cost: u.cost,
      latency,
      finishReason: usage.finishReason,
      ok: !callError,
      error: callError?.message ?? null,
    });

    const stitched = stitch(acc, seg);
    acc = stitched.text;
    written = countChars(acc);
    const segChars = countChars(seg);

    yield {
      t: 'seg-end',
      i,
      finish: usage.finishReason,
      chars: written,
      trimmed: stitched.trimmedOverlap,
      dropped: stitched.droppedSentence,
    };

    if (callError) {
      const retryable = callError instanceof ProviderError ? callError.retryable : false;
      if (written === 0) {
        yield { t: 'error', stage: `segment-${i + 1}`, message: callError.message, retryable };
        return;
      }
      warnings.push(`第 ${i + 1} 段失败：${callError.message}。已保留写出的 ${written} 字`);
      break;
    }
    if (aborted) break;

    // ③ 收束判定：写够了才算完。
    // 只判断 finishReason=stop + 句子完整是不够的——模型常在 1800 字处
    // 自然收住一段，这时目标五千字只写了一半。必须对着目标字数收口。
    if (written >= turn.targetWords * 0.92) break;
    if (segChars < 80 && acc) {
      warnings.push(`第 ${i + 1} 段只写出了 ${segChars} 字，提前收尾`);
      break;
    }
    if (CUT_FINISH.test(usage.finishReason)) continue; // 被截断，下一段接着写
    if (i === plan.calls - 1) break;
  }

  if (!acc.trim()) {
    yield { t: 'error', stage: 'empty', message: '模型没有返回正文', retryable: true };
    return;
  }

  /**
   * 拒绝检测：模型有时不写正文，而是回一段「I cannot fulfill this request…」。
   * 那段话被当成正文落库的话，看起来像写崩了，实际是模型在拒绝——
   * 用户只能自己翻到最后才能发现。这里直接拦住，不落库。
   *
   * 只在文本很短时判定：长文里偶尔出现「抱歉」是角色台词，不是拒绝。
   */
  const refusal = detectRefusal(acc);
  if (refusal) {
    const modelName = o.endpoint?.model ?? '未知模型';
    yield {
      t: 'refusal',
      message: `模型拒绝了这次生成（命中「${refusal.marker}」）`,
      hint: `换一个 provider 试试（当前 ${o.providerId} / ${modelName}），或者把概要写含蓄一点`,
      sample: acc.slice(0, 240),
      provider: o.providerId ?? '未知 provider',
      model: modelName,
    };
    return;
  }

  // 重跑：把这一轮之前的候选标为丢弃，不删——用户可能想捞回上一版
  for (const old of repo.listBlocks(o.db, turn.sceneId, { includeRetracted: true })) {
    if (old.turnId === turn.id && old.kind === 'prose' && !old.retracted) {
      repo.setBlockRetracted(o.db, old.id, true);
    }
  }

  const block = repo.appendBlock(o.db, {
    sceneId: turn.sceneId,
    role: 'ai',
    kind: 'prose',
    text: acc,
    turnId: turn.id,
  });

  // ④ 核对放在最后：中途核对的文本不完整，会大面积误报
  const beats = repo.listBeats(o.db, turn.id);
  /**
   * 已知地名从设定库来。
   *
   * 以前这里固定传空数组（全项目只有这一处调用），于是设定库里早就写过的地名
   * 每一轮都会被报成"新出现的地名"——那个提示本来是给"模型自己编了个地方"用的，
   * 传空数组等于把它变成了纯噪音。
   *
   * 标题和关键词都算：匹配是双向包含（"青崖观"认得"青崖观群"），关键词常常就是别名。
   */
  const known = repo
    .listLore(o.db, o.projectId)
    .flatMap((e) => [e.title, ...(e.keys ?? [])])
    .map((s) => s.trim())
    .filter(Boolean);
  const result = verifyBeats(beats, acc, known);
  for (const item of result.items) repo.markBeatLanded(o.db, item.beatId, item.landed);

  /**
   * 这一轮的账 = 挂在它上面的所有调用：正文各段 + 解析要点。
   *
   * 不能只算本次循环里的 totals：解析要点发生在建轮次时（那时还没生成正文），
   * 而且「换一版」复用同一个 turnId——之前那次的调用也还在表里，
   * 那一笔同样是这一轮花掉的钱。汇总才是诚实的数字。
   */
  const total = repo.sumInvocationForTurn(o.db, turn.id);
  repo.finishTurn(
    o.db,
    turn.id,
    { promptTokens: total.prompt, completionTokens: total.completion, cost: total.cost },
    truncated ? 'length' : lastFinish,
  );
  repo.touchProject(o.db, o.projectId);

  yield { t: 'verify', result };
  yield { t: 'usage', promptTokens: total.prompt, completionTokens: total.completion, cost: total.cost };
  if (aborted) warnings.push('已中断，保留写到一半的部分');

  yield {
    t: 'done',
    turnId: turn.id,
    blockId: block.id,
    chars: written,
    cost: total.cost,
    demo,
    warnings,
  };
  void lastFinish;
  void totalPrompt;
  void totalCompletion;
  void totalCost;
}

/** 只解析要点，不生成正文。解析失败时退回按行切，别让整个入口挂掉 */
export async function deriveBeats(o: {
  brief: string;
  mode: 'brief' | 'prose';
  apiKey: string | null;
  settings: { baseUrl: string; model: string };
  signal: AbortSignal;
}): Promise<{ raw: string; by: 'model' | 'fallback'; error?: string; usage?: Usage }> {
  if (!o.apiKey) {
    return { raw: '', by: 'fallback', error: '没有配置 API Key，要点按行粗略切分' };
  }
  try {
    const { buildBeatParsePrompt } = await import('../../core/beats/parse.js');
    const p = buildBeatParsePrompt(o.brief, { mode: o.mode });
    const r = await chatOnce({
      baseUrl: o.settings.baseUrl,
      apiKey: o.apiKey,
      model: o.settings.model,
      messages: [
        { role: 'system', content: p.system },
        { role: 'user', content: p.user },
      ],
      temperature: 0.3,
      maxTokens: 800,
      signal: o.signal,
    });
    // 用量要带出去：这一笔以前是丢掉的，于是'这一轮花了多少'只算正文那几段
    return { raw: r.text, by: 'model', usage: r.usage };
  } catch (e) {
    return { raw: '', by: 'fallback', error: (e as Error).message };
  }
}

/* --------------------------- 拒绝检测 --------------------------- */

/**
 * 模型拒绝时常用的句式。只认「明确的拒绝」，不认角色台词里的道歉。
 * 判断范围是开头 700 字：拒绝话术基本都出现在第一段。
 */
const REFUSAL_PATTERNS: { re: RegExp; label: string }[] = [
  { re: /I\s+(?:cannot|can'?t|am\s+unable\s+to|won'?t|will\s+not)\s+(?:fulfill|assist|provide|comply|generate|write|continue|help)/i, label: 'I cannot…' },
  { re: /(?:as\s+an?\s+AI|as\s+a\s+language\s+model)/i, label: 'as an AI' },
  { re: /violates?\s+(?:safety|usage|content)\s+polic/i, label: 'violates policy' },
  { re: /(?:抱歉|对不起)[，,、\s].{0,24}(?:无法|不能|不便|不适合|没办法)/, label: '抱歉…无法' },
  { re: /(?:无法|不能)(?:提供|生成|创作|协助|满足|继续).{0,16}(?:内容|请求|要求|描写|场景|这段)/, label: '无法提供…' },
  { re: /(?:违反|违背).{0,12}(?:安全|政策|准则|规定|条款)/, label: '违反…政策' },
  { re: /(?:作为|身为).{0,6}(?:AI|人工智能|语言模型)/, label: '作为 AI' },
  // 中文拒绝的另一种常见说法：不说"抱歉"，直接说"没法写 / 不做这个 / 我给你换个方向"
  { re: /(?:我|这边)?(?:没法|不能|不会|不|无法)(?:写|做|生成|继续)(?:这个|这段|这一|这类|这种|了)/, label: '没法写/不做' },
  { re: /我不做(?:这个|这|这件事|这种事)/, label: '我不做这个' },
  { re: /(?:这段|这个)(?:我)?(?:不写|不做了)/, label: '不写这段' },
  { re: /(?:能换的|可以换的|替代的?)方向/, label: '给你换方向' },
  { re: /(?:把?这一段写成正文).{0,20}(?:就是|等于|相当于).{0,20}(?:替你|帮你|替你写)/, label: '替你写露骨内容' }
];

/**
 * 判断这次输出是不是「模型拒绝」。
 *
 * 两个条件同时满足才算：
 *   1. 文本很短（< 1200 字）——长文里的「抱歉」是台词，不是拒绝
 *   2. 开头命中一条拒绝句式
 */
export function detectRefusal(text: string): { marker: string } | null {
  const body = String(text ?? '').trim();
  if (!body) return null;
  if (Array.from(body).length >= 1200) return null;
  const head = body.slice(0, 700);
  for (const p of REFUSAL_PATTERNS) {
    const m = p.re.exec(head);
    if (m) return { marker: `${p.label}: ${m[0].slice(0, 24)}` };
  }
  return null;
}

