import { useEffect, useRef, useState } from 'react';
import { api, type ReferenceDoc, type ReferenceMeta } from './api.js';
import { LORE_KIND_LABEL, LORE_TRIGGER_LABEL, type LoreEntry } from '../shared/lore.js';
import { docName } from './encode.js';

/**
 * 世界书：两块东西放在一起。
 *
 *   文档：世界观、年表、人物小传这类长文，上传 docx / txt / md 或直接手写；
 *         它们和资料一样，生成正文时会被整份注入（每份最多 8000 字）。
 *   条目：右栏「设定」里那些按关键词命中的结构化条目，这里只做目录与入口，
 *         编辑仍走原来那套弹窗——两处显示的是同一份数据。
 *
 * 为什么文档不给"上传即拆分"：设定文档的价值在上下文和语气，硬拆成条目会丢。
 * 要条目就手写一条，要走关键词就用条目；两套各司其职。
 */

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function CodexDialog(props: {
  open: boolean;
  projectId: string;
  /** 已过滤：只有 kind==='setting' 的文档 */
  docs: ReferenceMeta[];
  lore: LoreEntry[];
  onClose: () => void;
  /** 文档增删改之后让外层重挂资料列表 */
  onChanged: () => void;
  onOpenDoc: (id: string) => void;
  onNewLore: () => void;
  onEditLore: (e: LoreEntry) => void;
}) {
  const [tab, setTab] = useState<'docs' | 'entries'>('docs');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  if (!props.open) return null;

  const upload = async (file: File) => {
    setBusy(true);
    setErr(null);
    try {
      const b64 = await fileToBase64(file);
      await api.importReference(props.projectId, { name: file.name, kind: 'setting', b64 });
      props.onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api.deleteReference(id);
      setArmed(null);
      props.onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && !busy && props.onClose()}>
      <div className="dialog codex-view" role="dialog" aria-modal="true">
        <div className="dialog-title">世界书</div>

        <div className="codex-tabs">
          <button className={tab === 'docs' ? 'on' : ''} onClick={() => setTab('docs')}>
            文档 <span className="codex-count">{props.docs.length}</span>
          </button>
          <button className={tab === 'entries' ? 'on' : ''} onClick={() => setTab('entries')}>
            条目 <span className="codex-count">{props.lore.length}</span>
          </button>
          <div className="spacer" />
          {tab === 'docs' ? (
            <>
              <button className="ghost" disabled={busy} onClick={() => fileRef.current?.click()}>
                ＋ 上传文档
              </button>
              <button className="ghost" disabled={busy} onClick={() => setNewOpen(true)}>
                ＋ 手写一份
              </button>
            </>
          ) : (
            <button className="ghost" onClick={props.onNewLore}>
              ＋ 新建条目
            </button>
          )}
        </div>

        <input
          ref={fileRef}
          type="file"
          accept=".docx,.txt,.md,.markdown"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void upload(f);
          }}
        />

        {err && <div className="dialog-error">{err}</div>}

        {tab === 'docs' ? (
          <div className="codex-list">
            {props.docs.length === 0 && (
              <div className="codex-empty">
                还没有设定文档。上传一份世界观 / 年表 / 人物小传，或者手写一份——它们会和资料一起进入上下文。这一块是可选的。
              </div>
            )}
            {props.docs.map((d) => (
              <div key={d.id} className="codex-row">
                <button className="codex-main" onClick={() => props.onOpenDoc(d.id)} title="打开并编辑">
                  <span className="codex-name">{d.name}</span>
                  <span className="codex-meta">{d.chars.toLocaleString()} 字</span>
                </button>
                <button
                  className={`codex-del ${armed === d.id ? 'armed' : ''}`}
                  disabled={busy}
                  onClick={() => (armed === d.id ? void remove(d.id) : setArmed(d.id))}
                  title="删除这份文档（不能撤销）"
                >
                  {armed === d.id ? '确认？' : '✕'}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div className="codex-list">
            {props.lore.length === 0 && (
              <div className="codex-empty">还没有设定条目。条目按关键词命中进入上下文，适合人物、地点、禁例这类短条目。</div>
            )}
            {props.lore.map((e) => (
              <div key={e.id} className="codex-row">
                <button className="codex-main" onClick={() => props.onEditLore(e)} title="编辑这条设定">
                  <span className="codex-name">
                    <span className="codex-kind">{LORE_KIND_LABEL[e.kind] ?? e.kind}</span>
                    {e.title}
                    {e.source === 'auto' && <span className="codex-auto">自动</span>}
                    {!e.enabled && <span className="codex-off">关</span>}
                  </span>
                  <span className="codex-meta">
                    {LORE_TRIGGER_LABEL[e.trigger] ?? e.trigger}
                    {e.keys.length > 0 ? ` · ${e.keys.slice(0, 3).join(' / ')}` : ''}
                  </span>
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="dialog-hint">
          世界书是可选的：不建也能正常写。文档整份进入上下文（每份最多 8000 字）；条目按关键词命中。
          在「设置 → 记忆 → 自动记入世界书」打开后，每轮写完会多出标记「自动」的条目，可以直接改或删。
        </div>

        <div className="dialog-actions">
          <button className="ghost" onClick={props.onClose} disabled={busy}>
            关闭
          </button>
        </div>
      </div>

      {newOpen && (
        <NewDocDialog
          projectId={props.projectId}
          onClose={() => setNewOpen(false)}
          onSaved={() => {
            setNewOpen(false);
            props.onChanged();
          }}
        />
      )}
    </div>
  );
}

/**
 * 手写一份设定文档：标题 + 正文。
 * 和输入框一样带草稿：写一半被关掉，下次打开还在（按这本书存）。
 */
function NewDocDialog(props: { projectId: string; onClose: () => void; onSaved: () => void }) {
  const storeKey = `inkdesk.newdoc.${props.projectId}`;
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storeKey);
      if (raw) {
        const saved = JSON.parse(raw) as { title?: string; text?: string };
        if (saved.title) setTitle(saved.title);
        if (saved.text) setText(saved.text);
      }
    } catch {
      /* 草稿坏了就当没有 */
    }
  }, [storeKey]);

  const persist = (t: string, body: string) => {
    try {
      if (t || body) localStorage.setItem(storeKey, JSON.stringify({ title: t, text: body }));
      else localStorage.removeItem(storeKey);
    } catch {
      /* 存不下不影响写 */
    }
  };

  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await api.importReference(props.projectId, {
        name: title.trim() || `设定 · ${docName('').replace(/^ · /, '')}`,
        kind: 'setting',
        text,
      });
      try {
        localStorage.removeItem(storeKey);
      } catch {
        /* 忽略 */
      }
      props.onSaved();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && !busy && props.onClose()}>
      <div className="dialog doc-editor" role="dialog" aria-modal="true">
        <div className="dialog-title">手写设定文档</div>
        <input
          className="dialog-input"
          placeholder="标题，如：北境地理与气候"
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
            persist(e.target.value, text);
          }}
        />
        <textarea
          className="dialog-area doc-editor-body"
          placeholder="想写什么写什么：地理、势力、年表、习俗、禁忌……"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            persist(title, e.target.value);
          }}
        />
        {err && <div className="dialog-error">{err}</div>}
        <div className="dialog-actions">
          <button className="ghost" onClick={props.onClose} disabled={busy}>
            取消
          </button>
          <button className="primary" onClick={() => void save()} disabled={busy || !text.trim()}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 资料 / 设定文档的查看与编辑：标题和正文都能改，保存走 PATCH */
export function DocViewDialog(props: {
  doc: ReferenceDoc;
  onClose: () => void;
  onSaved: (doc: ReferenceDoc) => void;
}) {
  const storeKey = `inkdesk.doc.${props.doc.id}`;
  const [name, setName] = useState(props.doc.name);
  const [text, setText] = useState(() => {
    try {
      const saved = localStorage.getItem(storeKey);
      if (saved !== null) return saved;
    } catch {
      /* 忽略 */
    }
    return props.doc.text;
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const dropDraft = () => {
    try {
      localStorage.removeItem(storeKey);
    } catch {
      /* 忽略 */
    }
  };

  const close = () => {
    dropDraft();
    props.onClose();
  };

  const save = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.updateReference(props.doc.id, { name: name.trim() || props.doc.name, text });
      dropDraft();
      props.onSaved(r.doc);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && !busy && close()}>
      <div className="dialog ref-view" role="dialog" aria-modal="true">
        <div className="dialog-title">
          {props.doc.kind === 'outline' ? '大纲' : props.doc.kind === 'setting' ? '设定文档' : '资料'}
        </div>
        <input
          className="dialog-input"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            try {
              localStorage.setItem(storeKey, text);
            } catch {
              /* 忽略 */
            }
          }}
        />
        <textarea
          className="dialog-area ref-edit-body"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            try {
              localStorage.setItem(storeKey, e.target.value);
            } catch {
              /* 忽略 */
            }
          }}
        />
        {err && <div className="dialog-error">{err}</div>}
        <div className="dialog-actions">
          <button className="ghost" onClick={close} disabled={busy}>
            关闭
          </button>
          <button className="primary" onClick={() => void save()} disabled={busy}>
            {busy ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}