import { useEffect, useMemo, useRef, useState } from 'react';
import type { Beat, Block, Project, ProjectCard, Scene, Strength, Turn } from '../shared/types.js';
import type { PipelinePayload, ReferenceMeta, ScenePayload, TreeChapter } from './api.js';
import type { LoreEntry } from '../shared/lore.js';
import { LorePanel } from './lore.js';
import type { MemoryPayload } from './api.js';
import { MemoryPanel } from './memory.js';
import { ModsPanel, type ModsPanelProps } from './mods.js';
import logoUrl from './assets/icon-mark.png';

export const STRENGTH_LABEL: Record<Strength, string> = {
  strict: '严格',
  balanced: '平衡',
  free: '自由',
};

export const LANDED_LABEL: Record<string, string> = {
  ok: '已落地',
  suspect: '疑似',
  unknown: '缺失',
};

/* ------------------------------- 顶栏 ------------------------------- */

export function TopBar(props: {
  project: Project | null;
  view: 'bubble' | 'prose';
  onView: (v: 'bubble' | 'prose') => void;
  budget: PipelinePayload | null;
  onExport: () => void;
  onSettings: () => void;
  onShelf: () => void;
  hasKey: boolean;
  /** 1 级问题数：0 时按钮上不挂红点 */
  issueCount: number;
  onHealth: () => void;
  onPlan: () => void;
  /** 编排：正在跑或排队的任务数，0 时不挂角标 */
  agentRunning: number;
  onAgent: () => void;
  onCast: () => void;
  onArchive: () => void;
  onReview: () => void;
}) {
  const {
    project,
    view,
    onView,
    budget,
    onExport,
    onSettings,
    onShelf,
    hasKey,
    issueCount,
    onHealth,
    onPlan,
    agentRunning,
    onAgent,
    onCast,
    onArchive,
    onReview,
  } = props;
  return (
    <div className="topbar">
      <button className="brand" onClick={onShelf} title="回书架">
        <img className="brand-mark" src={logoUrl} alt="" />
        轻文AI
      </button>
      <span className="crumb">书架 /</span>
      <span className="title">{project?.title ?? '未选择作品'}</span>
      <div className="spacer" />
      {budget && (
        <span className="budget" title={`降级 ${budget.degradeLevel} 级`}>
          上下文 {budget.inputTokens.toLocaleString()} / {budget.contextWindow.toLocaleString()}
          {budget.inputTokens + budget.outputReserve > budget.contextWindow ? ' · 超窗' : ''}
        </span>
      )}
      <div className="seg">
        <button className={view === 'bubble' ? 'on' : ''} onClick={() => onView('bubble')}>
          气泡
        </button>
        <button className={view === 'prose' ? 'on' : ''} onClick={() => onView('prose')}>
          正文
        </button>
      </div>
      <button className="plan-entry" onClick={onPlan} title="写一章：拆成几场逐场写">
        写一章
      </button>
      <button onClick={onAgent} title="编排：把这一章交给它写，写完你只做终审">
        编排
        {agentRunning > 0 && <span className="issue-dot agent-dot">{agentRunning}</span>}
      </button>
      <button onClick={onCast} title="多角色同台：同一场让几个写法各写一版，并排挑">
        同台
      </button>
      <button onClick={onHealth} title="体检：查设定、状态、线索、摘要里会在几十章后才炸的问题">
        体检
        {issueCount > 0 && <span className="issue-dot">{issueCount}</span>}
      </button>
      <button onClick={onReview} title="审稿：把这一章过一遍，指出会在几十章后变成问题的地方">
        审稿
      </button>
      <button onClick={onArchive} title="存档：把现在的正文存一份，改坏了能回">
        存档
      </button>
      <button onClick={onExport} title="导出：电子书 / 纯文本 / Markdown，可选排版">
        导出
      </button>
      <button onClick={onSettings} title={hasKey ? '已配置 Key' : '还没有配置 Key'}>
        设置
      </button>
    </div>
  );
}

/* ------------------------------- 左栏 ------------------------------- */

/**
 * 资料行的显示名。
 *
 * 角标已经写了「大纲」，名字开头再来一遍就成了「大纲 大纲 · 12-14 夜航」——
 * 自动生成的大纲默认就叫「大纲 · 日期」，所以这不是个例。显示时把重复的那截去掉，
 * 原名留着给悬停提示和弹窗标题用。
 */
function refDisplayName(name: string, label: string): string {
  const trimmed = name.trim();
  const dup = new RegExp(`^${label}\\s*[·・:：\\-—]\\s*`).exec(trimmed);
  if (!dup) return trimmed;
  return trimmed.slice(dup[0].length).trim() || trimmed;
}

export function LeftRail(props: {
  tree: { project: Project; chapters: TreeChapter[] } | null;
  currentSceneId: string | null;
  onShelf: () => void;
  onAddChapter: () => void;
  onOpenScene: (id: string) => void;
  /** 导入资料：跟着作品走，给模型当大纲/前文读 */
  references: ReferenceMeta[];
  onImportReference: () => void;
  onOpenReference: (id: string) => void;
  onDeleteReference: (id: string) => void;
  onInjectReference: (id: string) => void;
  /** 打开「生成大纲」：一句思路让 AI 扩成分章大纲 */
  onOutline: () => void;
  /** 打开世界书：上传 / 手写设定文档，管理世界书条目 */
  onCodex: () => void;
}) {
  const { tree, currentSceneId } = props;
  const refKindLabel: Record<ReferenceMeta['kind'], string> = {
    outline: '大纲',
    previous: '前文',
    setting: '设定',
    reference: '资料',
  };
  return (
    <aside className="rail">
      <button className="rail-shelf" onClick={props.onShelf}>
        ← 书架
      </button>

      {tree && (
        <>
          <h3>章节</h3>
          {tree.chapters.map((c) => (
            <div key={c.id}>
              <div className="chapter">{c.title || `第 ${c.idx + 1} 章`}</div>
              {c.scenes.map((s, i) => (
                <div
                  key={s.id}
                  className={`item scene ${s.id === currentSceneId ? 'active' : ''}`}
                  onClick={() => props.onOpenScene(s.id)}
                >
                  <span>{s.title || `场景 ${i + 1}`}</span>
                  <span className="count">{s.chars ? `${s.chars} 字` : '空'}</span>
                </div>
              ))}
            </div>
          ))}
          <div className="item" onClick={props.onAddChapter} style={{ color: 'var(--accent)' }}>
            ＋ 新章
          </div>
        </>
      )}

      <h3>
        资料
        <span className="rail-count" title={`${props.references.length} 份资料`}>
          {props.references.length}
        </span>
      </h3>
      <div className="rail-actions">
        <button className="ghost rail-action" onClick={props.onOutline} title="写一句思路，让 AI 扩成分章大纲">
          ＋ 大纲
        </button>
        <button className="ghost rail-action" onClick={props.onCodex} title="上传或手写设定文档，管理世界书条目">
          世界书
        </button>
      </div>
      {props.references.map((r) => (
        <div
          key={r.id}
          className="item ref-item"
          data-kind={r.kind}
          onClick={() => props.onOpenReference(r.id)}
          title={`${r.name}（${r.chars} 字）`}
        >
          <span className="ref-kind">{refKindLabel[r.kind]}</span>
          <span className="ref-name">{refDisplayName(r.name, refKindLabel[r.kind])}</span>
          <span className="ref-count">{r.chars ? `${r.chars} 字` : '空'}</span>
          {/* 操作只在悬停时顶替字数出现：平时一行只读，鼠标上去才露出"注入 / 删除" */}
          <span className="ref-tools">
            <button
              className="ref-inject"
              title="注入正文，作为上文接着写"
              onClick={(e) => {
                e.stopPropagation();
                props.onInjectReference(r.id);
              }}
            >
              ↳ 正文
            </button>
            <button
              className="ref-del"
              title="删除这份资料"
              onClick={(e) => {
                e.stopPropagation();
                props.onDeleteReference(r.id);
              }}
            >
              ✕
            </button>
          </span>
        </div>
      ))}
      <div className="item ref-import" onClick={props.onImportReference}>
        ＋ 导入 docx / txt
      </div>
    </aside>
  );
}

/* ------------------------------- 气泡卡片 ------------------------------- */

function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}|\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/* --------------------------- 正文里的折叠卡片 --------------------------- */

/**
 * 一段正文 = 若干「普通段落」或「卡片」。
 *
 * 卡片支持两种写法，都来自写作 MOD 的输出约定：
 *   <details><summary>标题</summary>正文</details>   ← 外部平台的原生格式
 *   :::card 标题 … :::                              ← 纯文本环境下的简写
 *
 * 为什么要解析而不是直接显示：状态卡、记忆表这类内容有几屏长，
 * 摊在正文里会把故事切成两半。折叠成一行标题，点开才看。
 */
type ProsePart =
  | { kind: 'text'; text: string }
  | { kind: 'card'; title: string; body: string };

const DETAILS_RE = /<details[^>]*>\s*<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/i;

/** 去掉标签但保留文字：<font color="blue">「…」</font> → 「…」 */
function stripTags(s: string): string {
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

export function parseProse(text: string): ProsePart[] {
  const parts: ProsePart[] = [];
  let buffer = '';
  const flush = () => {
    const t = buffer.trim();
    if (t) parts.push({ kind: 'text', text: t });
    buffer = '';
  };

  let rest = String(text ?? '');
  // 先吃掉所有 <details> 块（可能不止一个）
  for (;;) {
    const m = DETAILS_RE.exec(rest);
    if (!m) break;
    buffer += rest.slice(0, m.index);
    flush();
    parts.push({ kind: 'card', title: stripTags(m[1]) || '卡片', body: stripTags(m[2]) });
    rest = rest.slice(m.index + m[0].length);
  }

  // 剩下的按行扫 :::card … :::
  let inCard = false;
  let title = '';
  let body = '';
  for (const line of rest.split('\n')) {
    const start = /^:::card\s*(.*)$/.exec(line.trim());
    if (start) {
      flush();
      inCard = true;
      title = start[1].trim();
      body = '';
      continue;
    }
    if (inCard && line.trim() === ':::') {
      parts.push({ kind: 'card', title: title || '卡片', body: body.trim() });
      inCard = false;
      continue;
    }
    if (inCard) body += `${line}\n`;
    else buffer += `${line}\n`;
  }
  if (inCard) parts.push({ kind: 'card', title: title || '卡片', body: body.trim() });
  flush();

  // 最后一道兜底：模型很可能不按 <details> 写，而是用 ◆ 打头的纯文本。
  // 这里把「◆ 标题 + 内容」和「◆ 字段：值」两种写法都折成卡片。
  const out: ProsePart[] = [];
  for (const part of parts) {
    if (part.kind === 'card') { out.push(part); continue }
    out.push(...foldDiamondBlocks(part.text));
  }
  return out;
}

/**
 * 把纯文本里的 ◆ 区块折成卡片。
 *
 *   ◆ 选项            ← 标题式：下一行起是内容，空行结束
 *   A: …
 *
 *   ◆ 地点：…         ← 字段式：连续的 ◆ 字段合成一张「信息区」卡
 *   ◆ 环境：…
 */
function foldDiamondBlocks(text: string): ProsePart[] {
  const parts: ProsePart[] = [];
  const lines = String(text ?? '').split('\n');
  let buf = '';
  let card: { title: string; body: string[]; mode: 'fields' | 'body' } | null = null;
  let pendingBreak = false;

  const flushText = () => {
    const t = buf.trim();
    if (t) parts.push({ kind: 'text', text: t });
    buf = '';
  };
  const flushCard = () => {
    if (!card) return;
    const bodyText = card.body.join('\n').trim();
    if (card.title || bodyText) parts.push({ kind: 'card', title: card.title || '信息', body: bodyText });
    card = null;
    pendingBreak = false;
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const diamond = /^\s*[◆◇■□●○]\s*(.+)$/.exec(line);
    if (diamond) {
      const content = diamond[1].trim();
      const isField = /[：:]/.test(content);
      if (isField) {
        if (!card || card.mode !== 'fields') { flushText(); flushCard(); card = { title: '信息区', body: [], mode: 'fields' } }
        card.body.push(`- ${content}`);
      } else {
        flushText();
        flushCard();
        card = { title: content, body: [], mode: 'body' };
      }
      pendingBreak = false;
      continue;
    }
    if (!line.trim()) {
      if (card) pendingBreak = true;
      else flushText();
      continue;
    }
    if (card) {
      // 字段卡遇到空行后又出现普通文本 = 信息区结束
      if (pendingBreak && card.mode === 'fields') { flushCard(); buf += `${line}\n` }
      else card.body.push(line);
      pendingBreak = false;
      continue;
    }
    buf += `${line}\n`;
  }
  flushCard();
  flushText();
  return parts;
}

/** 按标题猜卡片类别，只用来上色和配图标 */
function cardKind(title: string): 'choice' | 'state' | 'memory' | 'info' | 'plain' {
  if (/选项|分支|选择|续写/.test(title)) return 'choice';
  if (/状态|数值|心理|人设|服装/.test(title)) return 'state';
  if (/记忆|回廊|日记|摘要|时间线/.test(title)) return 'memory';
  if (/信息|时间|地点|环境|天气|登场|场景/.test(title)) return 'info';
  return 'plain';
}

const KIND_ICON: Record<string, string> = {
  choice: '🎯',
  state: '💠',
  memory: '🗂',
  info: '📍',
  plain: '📄',
};

/** 折叠卡片：原生 details，标题一行，点开看内容 */
function ProseCard({ title, body }: { title: string; body: string }) {
  const kind = cardKind(title);
  return (
    <details className={`prose-card kind-${kind}`}>
      <summary className="prose-card-head">
        <span className="prose-card-chev" aria-hidden>
          ▸
        </span>
        <span className="prose-card-icon" aria-hidden>
          {KIND_ICON[kind]}
        </span>
        <span className="prose-card-title">{title}</span>
      </summary>
      <div className="prose-card-body">{body}</div>
    </details>
  );
}

export function BubbleCard(props: {
  turn: Turn & { beats: Beat[] };
  prose: Block[];
  brief: string;
  /** 这一场的出场角色：对话框的头像与名字牌。没角色就不画头像 */
  speaker?: string | null;
  /** 正在生成：这时的编辑与重跑都该禁掉 */
  busy?: boolean;
  onEditProse: (blockId: string) => void;
  /** 改这一版正文（直接改字，不经过模型） */
  onEditBubble: (blockId: string) => void;
  /** 重跑这一轮 */
  onRerun: () => void;
  /** 真删这一轮（正文、要点一起没） */
  onDelete: () => void;
}) {
  const { turn, prose, brief } = props;
  const accepted = turn.accepted;
  const time = new Date(turn.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  const speaker = props.speaker?.trim() || null;
  /** 删除是两下：第一下变成"确认删除？"，3 秒没点就退回去 */
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);

  return (
    <div className={`turn ${accepted ? 'accepted' : 'pending'}`}>
      {/* 你写的那句话：单独一个气泡，发出就能看见 */}
      {brief && (
        <div className="user-bubble" title={brief}>
          <span className="user-tag">你写的</span>
          <div className="user-text">{brief}</div>
        </div>
      )}

      {/* 要点：只在"先列要点"开着的时候才有；标签改成「要点」，和上面的输入区分开 */}
      {turn.beats.length > 0 && (
        <div className="narration">
          <span className="tag">要点</span>
          <div className="chips">
            {turn.beats.map((b) => (
              <span key={b.id} className={`chip ${b.landed ?? 'unknown'} ${b.must ? 'must' : ''}`} title={LANDED_LABEL[b.landed ?? 'unknown']}>
                {b.text}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* 已接受 = 对话框；待接受 = 思考泡泡。同一段内容，状态不同、框不同 */}
      <div className={accepted ? 'dialogue' : 'thought'}>
        {speaker && (
          <div className="who">
            <div className="face">{Array.from(speaker)[0]}</div>
            <div className="name">{speaker}</div>
          </div>
        )}
        <div className="turn-head">
          <span>{accepted ? '已接受' : '待接受'}</span>
          <span>·</span>
          <span>{time}</span>
          <span>·</span>
          <span>{STRENGTH_LABEL[turn.strength]}</span>
          {turn.segments > 1 && <span>· 节拍 {turn.segments}</span>}
          {turn.targetWords > 0 && <span>· 目标 {turn.targetWords.toLocaleString()} 字</span>}
        </div>

        <div className="turn-body prose">
          {/*
            一块一个容器，并带上 data-block-id：划词改写要知道选区落在哪一块，
            双击改段落也要改对那一块（早先无论双击哪一段都改的是第一块）。
          */}
          {prose.map((blk) => (
            <div key={blk.id} className="prose-block" data-block-id={blk.id}>
              {parseProse(blk.text).map((part, pi) =>
                part.kind === 'card' ? (
                  <ProseCard key={`c${pi}`} title={part.title} body={part.body} />
                ) : (
                  paragraphs(part.text).map((p, i) => (
                    <p key={`t${pi}-${i}`} onDoubleClick={() => props.onEditProse(blk.id)}>
                      {p}
                    </p>
                  ))
                ),
              )}
            </div>
          ))}
        </div>

        {/*
          收尾检测：三种结局都要说清楚，不能只在出问题时才出声——
          正常写完也留一行，人才知道刚才那一下是真完了，不是刚好停在句号上。
          撞到输出上限是确定截断；老数据没有 finishReason，就看结尾标点。
        */}
        {(() => {
          const text = prose.map((b) => b.text).join('').trim();
          if (!text) return null;
          const cutByLimit = turn.finishReason === 'length';
          if (cutByLimit) {
            return (
              <div className="cut-hint hard">
                <b>这一段没写完</b>
                <span>模型撞到了单次输出上限。点「重跑」换一次收尾，或者把目标字数调小再写。</span>
              </div>
            );
          }
          const looksCut = !/[。！？…”」』）)\]\.!?…—~～]$/.test(text);
          if (looksCut) {
            return (
              <div className="cut-hint">
                <b>结尾停在半句上</b>
                <span>可能是被截断了，也可能只是这一段落在这里。读着不顺就点「重跑」。</span>
              </div>
            );
          }
          // 字数只数正文，不把 <details>/:::card 的标记算进去
          const chars = prose.reduce(
            (n, blk) =>
              n +
              parseProse(blk.text).reduce(
                (m, part) => m + (part.kind === 'text' ? part.text.replace(/\s+/g, '').length : 0),
                0,
              ),
            0,
          );
          return (
            <div className="done-hint">
              <b>{turn.finishReason ? '正常写完' : '结尾完整'}</b>
              <span>
                {turn.finishReason
                  ? '模型自己收了尾，没有被截断'
                  : '这版没有结束标记，按结尾标点看是完整的'}
                {' · 共 '}
                {chars.toLocaleString()} 字
              </span>
            </div>
          );
        })()}

        <div className="turn-actions">
          <button
            className="ghost"
            disabled={props.busy || !prose.length}
            onClick={() => prose[0] && props.onEditBubble(prose[0].id)}
            title="直接改这一版的字，不经过模型"
          >
            编辑
          </button>
          <button className="ghost" disabled={props.busy} onClick={props.onRerun} title="用同一个概要重写一版">
            重跑
          </button>
          <button
            className={`ghost del-turn ${armed ? 'armed' : ''}`}
            disabled={props.busy}
            onClick={() => {
              if (!armed) {
                setArmed(true);
                return;
              }
              props.onDelete();
            }}
            title="删掉这一轮：气泡、要点、正文、版本一起没（不能撤销）"
          >
            {armed ? '确认删除？' : '删除'}
          </button>
          <span className="usage">
            入 {(turn.promptTokens ?? 0).toLocaleString()} · 出 {(turn.completionTokens ?? 0).toLocaleString()} · ¥
            {(turn.cost ?? 0).toFixed(4)}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * 从资料注入的上文：整份是一篇连贯正文，不是被切成的一堆碎片卡。
 *
 * 正文放在**一个文本节点**里（white-space: pre-wrap 保留换行），
 * 这样划词得到的 DOM 偏移能直接当 block.text 的下标用——框选局部改/删全靠它。
 * 卡片头只出现一次，标出"框选可改可删"这一个提示，不再每段刷屏。
 */
export function InjectedProse(props: {
  block: Block;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  return (
    <div className="turn accepted injected-prose">
      <div className="turn-head">
        <span>资料上文</span>
        <span>·</span>
        <span>框选一句就能改或删，模型接着它往下写</span>
      </div>
      <div className="turn-body prose">
        <div className="prose-block injected-text" data-block-id={props.block.id}>
          {props.block.text}
        </div>
      </div>
      <div className="turn-actions">
        {/* 整段改：框选适合改一句，改整篇还是得有个正经的输入框 */}
        <button className="primary" onClick={() => props.onEdit(props.block.id)} title="直接改这段资料，不经过模型">
          编辑这段
        </button>
        <button className="ghost" onClick={() => props.onDelete(props.block.id)}>
          整段移出正文
        </button>
      </div>
    </div>
  );
}

/* ------------------------------- 生成中 ------------------------------- */

export function StreamingCard(props: {
  text: string;
  chars: number;
  target: number;
  seg: number;
  total: number;
  demo: boolean;
  onStop: () => void;
}) {
  const pct = Math.min(100, Math.round((props.chars / Math.max(1, props.target)) * 100));
  return (
    <div className="streaming thought">
      <div className="turn-head">
        <span>生成中 · 第 {Math.min(props.seg + 1, props.total)} 段 / 共 {props.total} 段</span>
        <span>·</span>
        <span>
          {props.chars.toLocaleString()} / {props.target.toLocaleString()} 字
        </span>
        {props.demo && <span className="badge demo">演示文本（未接模型）</span>}
        <button className="ghost" style={{ marginLeft: 'auto' }} onClick={props.onStop}>
          就到这里
        </button>
      </div>
      <div className="bar">
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="prose">
        {paragraphs(props.text).map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------- 底部输入 ------------------------------- */

export function Composer(props: {
  mode: 'brief' | 'prose';
  onMode: (m: 'brief' | 'prose') => void;
  strength: Strength;
  onStrength: (s: Strength) => void;
  segments: 1 | 2 | 3;
  onSegments: (s: 1 | 2 | 3) => void;
  targetWords: number;
  onTargetWords: (n: number) => void;
  pendingBeats: number | null;
  busy: boolean;
  onSubmit: (text: string) => void;
  onGenerate: () => void;
  placeholder: string;
  /** 首页示例卡带进来的预填概要；消费掉之后要 onSeedUsed 清空，否则会一直重填 */
  seed?: string;
  onSeedUsed?: () => void;
  /** 当前使用的模型：输入框旁就能换，不用钻进设置面板 */
  model?: string;
  /** 所有已导入的模型（跨提供商）。value 形如 `providerId\u0000model` */
  models?: { value: string; label: string }[];
  onModel?: (m: string) => void;
  /** 笔调预设：跟着这本书走。不给就不显示这个下拉 */
  tone?: string;
  tones?: string[];
  onTone?: (t: string) => void;
  /** 先列要点：开着要确认要点再写，关掉就是发出即写 */
  beats?: boolean;
  onBeats?: (v: boolean) => void;
  /** 流式输出：关掉就整段写好再显示 */
  streamMode?: boolean;
  onStreamMode?: (v: boolean) => void;
  /**
   * 草稿的归属（这一场）。传了就按场景把没发出去的输入存到 localStorage：
   * 程序被关掉、崩溃、断电，下次打开这一场草稿还在。
   */
  draftKey?: string | null;
}) {
  const [text, setText] = useState('');
  /** 展开输入栏：长概要/长段落一屏看全，不用在一个小框里滚 */
  const [expanded, setExpanded] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const draftStore = props.draftKey ? `inkdesk.composer.${props.draftKey}` : '';
  const restoredFor = useRef<string | null>(null);

  const saveDraft = (v: string) => {
    if (!draftStore) return;
    try {
      if (v) localStorage.setItem(draftStore, v);
      else localStorage.removeItem(draftStore);
    } catch {
      /* 隐私模式 / 存储满了：草稿保不住，但绝不能挡住写字 */
    }
  };
  const clearDraft = () => {
    if (!draftStore) return;
    try {
      localStorage.removeItem(draftStore);
    } catch {
      /* 同上 */
    }
  };

  // 换场景时先把草稿取回来；同一个场景重复渲染不覆盖用户正在敲的字
  useEffect(() => {
    if (!draftStore || restoredFor.current === draftStore) return;
    restoredFor.current = draftStore;
    try {
      setText(localStorage.getItem(draftStore) ?? '');
    } catch {
      setText('');
    }
  }, [draftStore]);

  useEffect(() => {
    if (!props.seed) return;
    setText(props.seed);
    saveDraft(props.seed);
    props.onSeedUsed?.();
    requestAnimationFrame(() => ref.current?.focus());
  }, [props.seed, props]);

  const submit = () => {
    const v = text.trim();
    if (!v || props.busy) return;
    props.onSubmit(v);
    setText('');
    clearDraft();
    requestAnimationFrame(() => ref.current?.focus());
  };

  return (
    <div className={`composer ${expanded ? 'expanded' : ''}`}>
      <div className="row">
        <div className="composer-input">
          <textarea
            ref={ref}
            value={text}
            placeholder={props.placeholder}
            onChange={(e) => {
              setText(e.target.value);
              saveDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <button
            className="composer-expand"
            onClick={() => {
              setExpanded((v) => !v);
              requestAnimationFrame(() => ref.current?.focus());
            }}
            title={expanded ? '收起输入框' : '展开输入框，一屏多看到几行'}
          >
            {expanded ? '收起' : '展开'}
          </button>
        </div>
        {props.pendingBeats !== null ? (
          <button className="primary" onClick={props.onGenerate} disabled={props.busy}>
            {props.busy ? '写作中…' : `开始写（${props.pendingBeats} 条要点）`}
          </button>
        ) : (
          <button className="primary" onClick={submit} disabled={props.busy || !text.trim()}>
            写
          </button>
        )}
      </div>
      <div className="meta">
        {props.onModel && props.models && props.models.length > 0 && (
          <label className="model-pick" title="所有已导入的模型：选谁就切到那家提供商，不用先去设置里点「设为当前」">
            当前使用
            <select value={props.model} onChange={(e) => props.onModel?.(e.target.value)}>
              {/* 目录外的 ID（手填过但没进目录）也给它一条，别让当前值空着 */}
              {props.model && !props.models.some((m) => m.value === props.model) && (
                <option value={props.model}>{props.model.split('\u0000')[1] ?? props.model}</option>
              )}
              {props.models.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {props.tone !== undefined && props.onTone && (
          <label
            className="model-pick tone-pick"
            title="笔调预设：跟着这本书走，只影响生成，不改模型本身的安全策略"
          >
            笔调
            <select value={props.tone} onChange={(e) => props.onTone?.(e.target.value)}>
              {(props.tones ?? ['普通', '放开笔调']).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
        )}
        {props.beats !== undefined && props.onBeats && (
          <label className="model-pick beats-pick" title="先列要点：开着先生成要点、确认后再写；关掉就直接输出正文">
            <input
              type="checkbox"
              checked={props.beats}
              onChange={(e) => props.onBeats?.(e.target.checked)}
            />
            先列要点
          </label>
        )}
        {props.streamMode !== undefined && props.onStreamMode && (
          <label
            className="model-pick beats-pick"
            title="流式输出：开着边写边出字；关掉整段写好再一次性显示（有的端点流式不稳）"
          >
            <input
              type="checkbox"
              checked={props.streamMode}
              onChange={(e) => props.onStreamMode?.(e.target.checked)}
            />
            流式
          </label>
        )}
        <div className="seg">
          <button className={props.mode === 'brief' ? 'on' : ''} onClick={() => props.onMode('brief')}>
            概要
          </button>
          <button className={props.mode === 'prose' ? 'on' : ''} onClick={() => props.onMode('prose')}>
            正文
          </button>
        </div>
        <label>
          强度
          <select value={props.strength} onChange={(e) => props.onStrength(e.target.value as Strength)}>
            <option value="strict">严格</option>
            <option value="balanced">平衡</option>
            <option value="free">自由</option>
          </select>
        </label>
        <label>
          节拍
          <select value={props.segments} onChange={(e) => props.onSegments(Number(e.target.value) as 1 | 2 | 3)}>
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
          </select>
        </label>
        <label>
          目标字数
          <input
            type="number"
            style={{ width: 72 }}
            value={props.targetWords}
            min={500}
            max={30000}
            step={500}
            onChange={(e) => props.onTargetWords(Number(e.target.value) || 5000)}
          />
        </label>
        <span style={{ marginLeft: 'auto' }}>Ctrl+Enter 发送 · 概要不会进成稿</span>
      </div>
    </div>
  );
}

/* ------------------------------- 分页 ------------------------------- */

export function PageFooter(props: {
  page: number;
  total: number;
  size: number;
  onPage: (p: number) => void;
  onSize: (s: 20 | 50 | 100) => void;
  chars: number;
}) {
  const pages = Math.max(1, Math.ceil(props.total / props.size));
  return (
    <div className="footer">
      <button className="ghost" disabled={props.page <= 1} onClick={() => props.onPage(props.page - 1)}>
        ‹
      </button>
      <span>
        {props.page} / {pages} 页 · 共 {props.total} 个气泡 · 本章 {props.chars.toLocaleString()} 字
      </span>
      <button className="ghost" disabled={props.page >= pages} onClick={() => props.onPage(props.page + 1)}>
        ›
      </button>
      <div className="spacer" />
      <span>每页</span>
      <div className="seg">
        {[20, 50, 100].map((n) => (
          <button
            key={n}
            className={props.size === n ? 'on' : ''}
            onClick={() => props.onSize(n as 20 | 50 | 100)}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------- 右栏 ------------------------------- */

export function RightPanel(props: {
  tab: 'beats' | 'pipeline' | 'lore' | 'memory' | 'mods';
  onTab: (t: 'beats' | 'pipeline' | 'lore' | 'memory' | 'mods') => void;
  beatsTurn: (Turn & { beats: Beat[] }) | null;
  onSaveBeats: (beats: { id: string; text: string; must?: boolean }[]) => void;
  pipeline: PipelinePayload | null;
  lore: LoreEntry[];
  loreMatchText: string;
  loreBusy: boolean;
  memory: MemoryPayload | null;
  sceneId: string | null;
  onAddState: (v: { name: string; state: string; alive: boolean }) => void;
  onDelState: (id: string) => void;
  onAddThread: (v: { title: string; detail: string; dueAt: number | null }) => void;
  onThreadStatus: (t: { id: string; status: string }, status: 'open' | 'resolved' | 'dropped') => void;
  onRecomputeSummary: () => void;
  onOpenScene: (sceneId: string) => void;
  onNewLore: () => void;
  onEditLore: (e: LoreEntry) => void;
  onToggleLore: (e: LoreEntry) => void;
  /** 导入角色卡：解析在外面做，这里只把文件交出去 */
  onImportCard: (file: File) => void;
  cardErr: string;
  /** MOD 栈：整块传进来，面板自己只管画 */
  mods: ModsPanelProps;
  /** 设置已经是一个独立面板了，这里只留一个入口，不再放第二套半截表单 */
  onSettings: () => void;
}) {
  const hitCount = props.lore.length;
  const modCount = props.mods.payload?.mods.filter((m) => m.active).length ?? 0;
  return (
    <aside className="panel">
      <div className="tabs">
        <button className={props.tab === 'beats' ? 'on' : ''} onClick={() => props.onTab('beats')}>
          要点
        </button>
        <button className={props.tab === 'lore' ? 'on' : ''} onClick={() => props.onTab('lore')}>
          世界书
          {hitCount > 0 && <span className="tab-badge">{hitCount}</span>}
        </button>
        <button className={props.tab === 'memory' ? 'on' : ''} onClick={() => props.onTab('memory')} title="角色状态 · 线索 · 摘要">
          记忆
        </button>
        <button className={props.tab === 'mods' ? 'on' : ''} onClick={() => props.onTab('mods')} title="写作模块：可开关、可调参、带作用域">
          MOD
          {modCount > 0 && <span className="tab-badge">{modCount}</span>}
        </button>
        <button className={props.tab === 'pipeline' ? 'on' : ''} onClick={() => props.onTab('pipeline')}>
          管线
        </button>
        <button className="tab-gear" onClick={props.onSettings} title="设置（模型、Key、生成参数）" aria-label="设置">
          ⚙
        </button>
      </div>
      <div className="panel-body">
        {props.tab === 'beats' && <BeatsPanel {...props} />}
        {props.tab === 'lore' && (
          <LorePanel
            entries={props.lore}
            matchText={props.loreMatchText}
            busy={props.loreBusy}
            onNew={props.onNewLore}
            onEdit={props.onEditLore}
            onToggle={props.onToggleLore}
            onImportCard={props.onImportCard}
            importErr={props.cardErr}
          />
        )}
        {props.tab === 'memory' &&
          (props.memory ? (
            <MemoryPanel
              chapterIdx={props.memory.chapterIdx}
              states={props.memory.states}
              threads={props.memory.threads}
              summaries={props.memory.summaries}
              current={props.memory.current}
              busy={props.loreBusy}
              sceneId={props.sceneId}
              onAddState={props.onAddState}
              onDelState={props.onDelState}
              onAddThread={props.onAddThread}
              onThreadStatus={(t, status) =>
                props.onThreadStatus(t as { id: string; status: string }, status)
              }
              onRecompute={props.onRecomputeSummary}
              onOpenScene={props.onOpenScene}
            />
          ) : (
            <div className="hint" style={{ color: 'var(--ink-3)' }}>
              还没有记忆。打开一本书之后这里会有角色状态、线索与摘要。
            </div>
          ))}
        {props.tab === 'pipeline' && <PipelinePanel pipeline={props.pipeline} />}
        {props.tab === 'mods' && <ModsPanel {...props.mods} />}
      </div>
    </aside>
  );
}

/**
 * 划词入库。
 *
 * 写作时最常冒出来的一句话是"这人刚才写的设定挺好，存一下"——
 * 要人去右边开面板、打一遍标题、再把句子贴一遍，就不会有人用。
 * 所以选完直接在选区旁边给一个按钮。
 *
 * 用 mouseup 而不是 selectionchange：后者在拖选过程中一直触发，
 * 浮标会跟着手指抖；而且点击浮标本身会先清掉选区。
 */
export function SelectionGrab(props: {
  onGrab: (
    pos: {
      x: number;
      y: number;
      text: string;
      blockId: string | null;
      /** 选区在块文本里的起止下标（UTF-16），仅当选区完整落在一个块内时给出 */
      start: number | null;
      end: number | null;
      /** 落在资料注入块上：可以本地直接改/删，不必走模型改写 */
      injected: boolean;
    } | null,
  ) => void;
  enabled: boolean;
}) {
  useEffect(() => {
    if (!props.enabled) return;
    const onUp = (e: MouseEvent) => {
      // 点工具条本身不算新选区
      if (e.target instanceof Element && e.target.closest('.sel-toolbar')) return;
      // 等浏览器把选区定下来
      setTimeout(() => {
        const sel = window.getSelection();
        const text = sel?.toString().trim() ?? '';
        /**
         * 上限 8000 字，不是 400。
         *
         * 400 是当初为「存为设定」定的：一条设定不该有那么长。但现在工具条还管
         * 「框选局部改 / 删」和「润色 / 扩写」——**拖选一段资料本来就常常超过 400 字**，
         * 于是选区被静默丢弃，表现就是"只有双击（只选一个词）才好使"。
         *
         * 8000 足够覆盖"拖选一整段资料"，又不至于让全选整本书时弹出一个工具条。
         */
        const MAX_SELECT = 8000;
        if (!sel || sel.rangeCount === 0 || text.length < 2 || text.length > MAX_SELECT) {
          props.onGrab(null);
          return;
        }
        // 只认正文区里的选区：菜单、设置里的选中不该弹这个
        const node = sel.anchorNode;
        const host = node && (node.nodeType === 1 ? (node as HTMLElement) : node.parentElement);
        if (!host?.closest('.canvas')) {
          props.onGrab(null);
          return;
        }
        const range = sel.getRangeAt(0);
        const r = range.getBoundingClientRect();
        const blockEl = host.closest('[data-block-id]');
        const blockId = blockEl?.getAttribute('data-block-id') ?? null;

        // 选区必须完整落在同一个块里，才算得出块内下标。
        // 注入块是一个文本节点，DOM 偏移 == block.text 的 UTF-16 下标，可直接喂给 splice。
        let start: number | null = null;
        let end: number | null = null;
        if (blockEl && blockEl.contains(range.startContainer) && blockEl.contains(range.endContainer)) {
          const pre = document.createRange();
          pre.selectNodeContents(blockEl);
          pre.setEnd(range.startContainer, range.startOffset);
          start = pre.toString().length;
          end = start + range.toString().length;
        }
        props.onGrab({
          x: r.left + r.width / 2,
          y: r.top - 10,
          text,
          blockId,
          start,
          end,
          injected: Boolean(blockEl?.classList.contains('injected-text')),
        });
      }, 10);
    };
    document.addEventListener('mouseup', onUp);
    return () => document.removeEventListener('mouseup', onUp);
  }, [props]);
  return null;
}

function BeatsPanel(props: {
  beatsTurn: (Turn & { beats: Beat[] }) | null;
  onSaveBeats: (beats: { id: string; text: string; must?: boolean }[]) => void;
}) {
  const turn = props.beatsTurn;
  const [draft, setDraft] = useState<{ id: string; text: string; must?: boolean }[]>([]);

  useEffect(() => {
    setDraft((turn?.beats ?? []).map((b) => ({ id: b.id, text: b.text, must: b.must })));
  }, [turn?.id, turn?.beats]);

  if (!turn) return <div className="hint" style={{ color: 'var(--ink-3)' }}>还没有轮次。在下面写一句概要，要点会出现在这里。</div>;

  return (
    <>
      <div className="notice">
        改一条要点再重跑，比改三百字正文快十倍。要点是每次生成的不变量——换一版不会重新解析它们。
      </div>
      {draft.map((b, i) => (
        <div className="beat-edit" key={b.id}>
          <span style={{ color: 'var(--ink-3)', fontSize: 11, width: 14 }}>{i + 1}</span>
          <input value={b.text} onChange={(e) => setDraft(draft.map((x) => (x.id === b.id ? { ...x, text: e.target.value } : x)))} />
          <button className="ghost" onClick={() => setDraft(draft.filter((x) => x.id !== b.id))}>
            ×
          </button>
        </div>
      ))}
      <button onClick={() => setDraft([...draft, { id: crypto.randomUUID(), text: '' }])}>＋ 补一条</button>
      <div style={{ marginTop: 10 }}>
        <button
          className="primary"
          onClick={() => props.onSaveBeats(draft.filter((x) => x.text.trim()))}
          disabled={!draft.length}
        >
          保存要点
        </button>
      </div>
    </>
  );
}

function PipelinePanel({ pipeline }: { pipeline: PipelinePayload | null }) {
  if (!pipeline) return <div style={{ color: 'var(--ink-3)' }}>先在下面写一句概要，这里会显示这一轮到底送了什么。</div>;
  const max = Math.max(...pipeline.segments.map((s) => s.tokens), 1);
  return (
    <>
      <div className="kv">
        <span>输入</span>
        <b>{pipeline.inputTokens.toLocaleString()}</b>
      </div>
      <div className="kv">
        <span>输出预留</span>
        <b>{pipeline.outputReserve.toLocaleString()}</b>
      </div>
      <div className="kv">
        <span>窗口</span>
        <b>{pipeline.contextWindow.toLocaleString()}</b>
      </div>
      <div className="kv">
        <span>降级</span>
        <b>{pipeline.degradeLevel} 级</b>
      </div>
      {pipeline.warnings.map((w, i) => (
        <div className="notice err" key={i}>
          {w}
        </div>
      ))}
      <h3 style={{ marginTop: 14 }}>13 段（可关）</h3>
      {pipeline.segments.map((s) => (
        <div className={`tokrow ${s.enabled ? '' : 'empty'} ${s.locked ? 'locked' : ''}`} key={s.key}>
          <span style={{ width: 62 }}>{s.label}</span>
          <span className="bar">
            <i style={{ width: `${(s.tokens / max) * 100}%` }} />
          </span>
          <span className="n">{s.tokens}</span>
        </div>
      ))}
      <h3 style={{ marginTop: 14 }}>这一轮实际发送的内容</h3>
      <pre
        style={{
          whiteSpace: 'pre-wrap',
          fontSize: 11,
          lineHeight: 1.6,
          color: 'var(--ink-2)',
          background: '#fffdf9',
          border: '1px solid var(--line)',
          borderRadius: 8,
          padding: 8,
          maxHeight: 320,
          overflow: 'auto',
        }}
      >
        {pipeline.system}
        {'\n\n--- user ---\n\n'}
        {pipeline.user}
      </pre>
    </>
  );
}

