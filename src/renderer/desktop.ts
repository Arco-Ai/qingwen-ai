/**
 * 桌面版才有的那一点能力。
 *
 * 渲染层在浏览器和 Electron 里是同一份代码，绝大多数事都走本地 HTTP；
 * 只有"选一个目录"必须穿过边界（系统对话框在主进程那边）。
 * 桥不存在就是浏览器形态——那就让人把路径粘进来，而不是假装能选。
 */
export interface UpdateCheck {
  ok: boolean;
  /** 当前客户端版本 */
  current: string;
  /** 远端最新版本；没有发布过就是 null */
  latest?: string | null;
  newer?: boolean;
  /** 发布页地址（在系统浏览器里打开） */
  url?: string;
  notes?: string;
  publishedAt?: string | null;
  error?: string;
}

export interface DesktopBridge {
  isDesktop: boolean;
  pickDir(): Promise<string | null>;
  /** 桌面版才有：去 GitHub 查最新发布。浏览器形态没有这个能力 */
  checkUpdate?(): Promise<UpdateCheck>;
}

declare global {
  interface Window {
    inkdesk?: DesktopBridge;
  }
}

export function isDesktop(): boolean {
  return Boolean(typeof window !== 'undefined' && window.inkdesk?.isDesktop);
}

export async function pickDir(): Promise<string | null> {
  if (!window.inkdesk?.pickDir) return null;
  try {
    return await window.inkdesk.pickDir();
  } catch {
    return null;
  }
}

export function canCheckUpdate(): boolean {
  return Boolean(typeof window !== 'undefined' && window.inkdesk?.checkUpdate);
}

export async function checkUpdate(): Promise<UpdateCheck | null> {
  if (!window.inkdesk?.checkUpdate) return null;
  try {
    return await window.inkdesk.checkUpdate();
  } catch (e) {
    return { ok: false, current: '', error: (e as Error).message || '检查更新失败' };
  }
}

export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}
