import { useEffect, useRef, useState } from 'react';
import { api, streamOutline } from './api.js';
import { docName } from './encode.js';
import { OUTLINE_STRUCTURES, type OutlineStructure } from '../core/plan/outline.js';

/**
 * 生成大纲：写一句思路，AI 扩成「卖点 / 人物 / 分章表 / 伏笔」。
 *
 * 生成走流式：十二三章的大纲要写一两分钟，边出边显示比转圈等两分钟好得多
 * （一次性接口还有 120 秒总时限，慢一点的上游会被砍）。
 * 生成结果直接落在一个可编辑的文本框里——模型给的是草稿，作者改完再保存。
 * 保存走现有资料接口（kind='outline'），生成正文时会被注入；没配模型时
 * 服务端回一份空骨架，照样能填、能存。
 */
export function OutlineDialog(props: {
  open: boolean;
  projectId: string;
  onClose: () => void;
  onSaved: (doc: { id: string; name: string }) => void;
}) {
  const [idea, setIdea] = useState('');
  const [chapters, setChapters] = useState(12);
  const [structure, setStructure] = useState<OutlineStructure>('three-act');
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLTextAreaElement | null>(null);

  // 流式输出时让结果框跟着走：不然字在下面长，人看到的还是开头
  useEffect(() => {
    if (!busy) return;
    const el = resultRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [text, busy]);

  // 弹窗被卸掉（切书、退出）时别让流继续跑
  useEffect(() => () => abortRef.current?.abort(), []);

  if (!props.open) return null;

  const generate = async () => {
    if (!idea.trim() || busy) return;
    setBusy(true);
    setErr(null);
    setWarn(null);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      // 不从空串开始写，而是等第一段回来再整体替换：
      // 万一请求直接失败，框里上一次的草稿还在
      let acc = '';
      await streamOutline(
        props.projectId,
        { idea: idea.trim(), chapters, structure },
        (e) => {
          if (e.t === 'delta') {
            acc += e.delta;
            setText(acc);
          } else if (e.t === 'fallback') {
            // 没配模型 / 模型失败 / 模型什么都没回：骨架照给，原因写在提示里
            acc = e.text;
            setText(e.text);
            setWarn(e.warning);
          }
        },
        ctrl.signal,
      );
      if (!name.trim()) setName(docName('大纲'));
    } catch (e) {
      // 自己按的「停止」不算失败，接了前面已经出的那半段
      if (!ctrl.signal.aborted) setErr((e as Error).message);
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  const save = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    setErr(null);
    try {
      const r = await api.importReference(props.projectId, {
        name: name.trim() || docName('大纲'),
        kind: 'outline',
        text,
      });
      props.onSaved({ id: r.doc.id, name: r.doc.name });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && !busy && !saving && props.onClose()}>
      <div className="dialog outline-view" role="dialog" aria-modal="true">
        <div className="dialog-title">生成大纲</div>
        <div className="dialog-hint">可选的辅助功能：不建大纲也能直接写正文。</div>
        <label className="dir-field">
          <span>一句思路</span>
          <textarea
            className="dialog-area outline-idea"
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            placeholder="例如：末世里，主角靠一座会移动的堡垒收留幸存者，但堡垒每次启动都要献祭一段记忆。"
          />
        </label>
        <div className="outline-opts">
          <label>
            章节数
            <input
              type="number"
              min={3}
              max={40}
              value={chapters}
              disabled={busy}
              onChange={(e) => setChapters(Math.min(40, Math.max(3, Number(e.target.value) || 12)))}
            />
          </label>
          <label>
            结构
            <select value={structure} disabled={busy} onChange={(e) => setStructure(e.target.value as OutlineStructure)}>
              {OUTLINE_STRUCTURES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <button className="primary" onClick={() => void generate()} disabled={busy || !idea.trim()}>
            {busy ? '生成中…' : '让 AI 生成'}
          </button>
          {busy && (
            <button className="ghost" onClick={() => abortRef.current?.abort()} title="停下，已经生成的部分会留在框里">
              停止
            </button>
          )}
        </div>
        {busy && !text && <div className="dialog-hint">正在请求模型…开始出字后会边写边显示。</div>}

        {err && <div className="dialog-error">{err}</div>}
        {warn && <div className="notice">{warn}</div>}

        {text && (
          <>
            <div className="outline-result-head">
              <span>{busy ? '大纲（正在生成，可以随时停止）' : '大纲（可以直接改）'}</span>
              <input
                className="dialog-input outline-name"
                value={name}
                placeholder="保存的名字"
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <textarea
              ref={resultRef}
              className="dialog-area outline-result"
              value={text}
              readOnly={busy}
              onChange={(e) => setText(e.target.value)}
            />
          </>
        )}

        <div className="dialog-actions">
          <button className="ghost" onClick={props.onClose} disabled={busy || saving}>
            关闭
          </button>
          {text && (
            <button className="primary" onClick={() => void save()} disabled={saving}>
              {saving ? '保存中…' : '保存为大纲'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}