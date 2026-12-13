/**
 * 检查更新用的纯逻辑：版本比较 + 解析 GitHub Release 的返回。
 *
 * 这里不做网络请求——主进程负责拿数据，这一层只把"新不新、去哪下"算清楚，
 * 所以它能脱离 Electron 单测。
 */

export interface ReleaseAsset {
  name: string;
  size: number;
  url: string;
}

export interface ReleaseInfo {
  /** 去掉 v 前缀的版本，如 0.1.2 */
  version: string;
  /** 发布页（在浏览器里打开的地址） */
  page: string;
  /** 发布说明，截断到几百字，够放在提示里看个大概 */
  notes: string;
  publishedAt: string | null;
  /** 发布里附带的 exe（现在只用来显示大小；自动下载替换是下一步的事） */
  exe: ReleaseAsset | null;
}

/** v1.2.3 / 1.2.3 / 1.2.3-beta.1 都认，其他一律 null */
export function parseVersion(raw: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(raw ?? '').trim());
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** a 比 b 新返回 1，相同 0，旧 -1；认不出的版本按"一样"处理，不误报更新 */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/** GitHub /releases/latest 的返回 → 我们需要的几项；缺少关键字段就 null */
export function parseLatestRelease(raw: unknown): ReleaseInfo | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const tag = typeof r.tag_name === 'string' ? r.tag_name : '';
  if (!parseVersion(tag)) return null;
  const page = typeof r.html_url === 'string' ? r.html_url : '';
  // 只认 github.com 的发布页：别让配置或接口把"去下载"带去别处
  if (!/^https:\/\/github\.com\//.test(page)) return null;
  const body = typeof r.body === 'string' ? r.body.trim() : '';
  const assets = Array.isArray(r.assets) ? r.assets : [];
  let exe: ReleaseAsset | null = null;
  for (const a of assets) {
    if (!a || typeof a !== 'object') continue;
    const o = a as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name : '';
    if (!/\.exe$/i.test(name)) continue;
    exe = {
      name,
      size: typeof o.size === 'number' ? o.size : 0,
      url: typeof o.browser_download_url === 'string' ? o.browser_download_url : '',
    };
    break;
  }
  return {
    version: tag.replace(/^v/, ''),
    page,
    notes: body.slice(0, 400),
    publishedAt: typeof r.published_at === 'string' ? r.published_at : null,
    exe,
  };
}