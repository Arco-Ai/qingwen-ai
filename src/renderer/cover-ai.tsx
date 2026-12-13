import { useEffect, useState } from 'react';
import type { ProjectCard } from '../shared/types.js';
import { api } from './api.js';

/**
 * 用提示词生成封面。
 *
 * 端点从"提供商"里选：图片接口和聊天接口常常不是同一个地址，但它们在库里
 * 都是同一种东西（baseUrl + Key），所以直接复用那张表，不另造一套配置。
 *
 * 生成是同步等待的（端点通常 10–60 秒），所以按钮上要明确说"正在画"，
 * 别让人以为没点上又点一次——每点一次都是真花钱。
 */
export function CoverAiDialog(props: {
  card: ProjectCard;
  onClose: () => void;
  /** 生成成功、封面已落库 */
  onDone: () => void;
}) {
  const [providers, setProviders] = useState<{ id: string; name: string; models: string[]; hasKey: boolean }[]>([]);
  const [providerId, setProviderId] = useState('');
  const [model, setModel] = useState('');
  const [size, setSize] = useState('1024x1536');
  const [prompt, setPrompt] = useState(
    `${props.card.title}${props.card.genre ? `（${props.card.genre}）` : ''}的小说封面。竖构图，主体居中，画面留出标题的位置，不要出现任何文字。`,
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    void api
      .providers()
      .then((p) => {
        const list = p.providers.map((x) => ({ id: x.id, name: x.name, models: x.models ?? [], hasKey: x.hasKey }));
        setProviders(list);
        const first = list.find((x) => x.hasKey) ?? list[0];
        if (first) {
          setProviderId((cur) => cur || first.id);
          setModel((cur) => cur || first.models[0] || '');
        }
      })
      .catch(() => setErr('读不到提供商列表'));
  }, []);

  const current = providers.find((p) => p.id === providerId);

  const gen = async () => {
    if (busy) return;
    setBusy(true);
    setErr('');
    try {
      await api.generateCover(props.card.id, { prompt: prompt.trim(), providerId, model: model.trim(), size });
      props.onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && !busy && props.onClose()}>
      <div className="dialog cover-ai" role="dialog" aria-modal="true" aria-label="用提示词生成封面">
        <div className="dialog-title">用提示词生成封面</div>
        <div className="dialog-hint">
          调的是 <code>{'{baseUrl}'}/images/generations</code>（OpenAI 兼容）。封面会立刻替换掉现在这张，
          不满意可以再生成一次；旧的那张会被删掉。
        </div>

        {providers.length === 0 ? (
          <div className="notice">还没有配过提供商。先到「设置 → 模型服务」里加一个图片端点。</div>
        ) : (
          <>
            <div className="cover-ai-row">
              <label>
                端点
                <select
                  value={providerId}
                  onChange={(e) => {
                    setProviderId(e.target.value);
                    const p = providers.find((x) => x.id === e.target.value);
                    setModel(p?.models[0] ?? '');
                  }}
                  disabled={busy}
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.hasKey ? '' : '（没配 Key）'}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                模型
                <input
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder={current?.models[0] ?? 'dall-e-3 / flux-schnell'}
                  disabled={busy}
                />
              </label>
              <label>
                尺寸
                <select value={size} onChange={(e) => setSize(e.target.value)} disabled={busy}>
                  <option value="1024x1536">竖 1024×1536</option>
                  <option value="1024x1024">方 1024×1024</option>
                  <option value="1536x1024">横 1536×1024</option>
                  <option value="512x768">小 512×768</option>
                </select>
              </label>
            </div>

            <label className="cover-ai-prompt">
              画面描述
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={5}
                disabled={busy}
                placeholder="例：雨夜的旧城巷口，一盏灯，赛博朋克，冷色调，电影感，不要文字"
              />
            </label>

            {err && <div className="notice bad">{err}</div>}

            <div className="dialog-actions">
              <button className="ghost" onClick={props.onClose} disabled={busy}>
                取消
              </button>
              <button className="primary" onClick={() => void gen()} disabled={busy || !providerId || !prompt.trim()}>
                {busy ? '正在画…（可能要几十秒）' : '生成并替换封面'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}