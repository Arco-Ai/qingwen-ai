import { useEffect, useState } from 'react';
import { canCheckUpdate, checkUpdate } from './desktop.js';

/**
 * 更新提示（C 方案：只查、只提示，不自动下载替换）。
 *
 * 为什么不在启动时阻塞：检查更新是"顺手看一眼"，网络慢的地方不能让它拖住开窗。
 * 所以界先出来，查到了再在右下角浮一张小卡片；同一个版本点过"以后再说"就不再烦人。
 */

const DISMISS_KEY = 'inkdesk.update.dismissed';

export interface UpdateInfo {
  version: string;
  url: string;
  notes: string;
}

export function useUpdateCheck() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);

  useEffect(() => {
    if (!canCheckUpdate()) return;
    let alive = true;
    void checkUpdate()
      .then((r) => {
        if (!alive || !r?.ok || !r.newer || !r.latest || !r.url) return;
        try {
          if (localStorage.getItem(DISMISS_KEY) === r.latest) return;
        } catch {
          /* 本地存储不可用也照常提示 */
        }
        setInfo({ version: r.latest, url: r.url, notes: r.notes ?? '' });
      })
      .catch(() => {
        /* 查不到就不提，别拿网络问题烦人 */
      });
    return () => {
      alive = false;
    };
  }, []);

  const dismiss = () => {
    if (info) {
      try {
        localStorage.setItem(DISMISS_KEY, info.version);
      } catch {
        /* 记不住就下次再提一次 */
      }
    }
    setInfo(null);
  };

  return { info, dismiss };
}

export function UpdateNotice(props: UpdateInfo & { onClose: () => void }) {
  const note = props.notes.replace(/\s+/g, ' ').slice(0, 90);
  return (
    <div className="update-notice" role="status">
      <div className="update-head">
        <b>发现新版本 v{props.version}</b>
        <button className="update-x" onClick={props.onClose} title="以后再说" aria-label="关闭">
          ✕
        </button>
      </div>
      {note && <div className="update-notes">{note}</div>}
      <div className="update-actions">
        <button className="primary" onClick={() => window.open(props.url, '_blank')}>
          去下载
        </button>
        <span className="update-tip">替换掉现在的 exe 即可，作品库不受影响</span>
      </div>
    </div>
  );
}