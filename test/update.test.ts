import { describe, expect, it } from 'vitest';
import { compareVersions, parseLatestRelease, parseVersion } from '../src/shared/update.js';

/**
 * 检查更新的纯逻辑：版本比较与 Release 返回的解析。
 * 网络那一层不测——这里只保证"新不新、去哪下"算得对。
 */

describe('版本比较', () => {
  it('能认 v 前缀与三段式', () => {
    expect(parseVersion('v0.1.2')).toEqual([0, 1, 2]);
    expect(parseVersion('1.10.0')).toEqual([1, 10, 0]);
    expect(parseVersion('0.1')).toBeNull();
    expect(parseVersion('abc')).toBeNull();
  });

  it('按数字比，不按字符串比', () => {
    expect(compareVersions('0.1.10', '0.1.9')).toBe(1);
    expect(compareVersions('0.2.0', 'v0.1.99')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('0.9.0', '1.0.0')).toBe(-1);
  });

  it('认不出的版本当成一样，不误报更新', () => {
    expect(compareVersions('nightly', '0.1.0')).toBe(0);
    expect(compareVersions('0.1.0', '')).toBe(0);
  });
});

describe('解析 GitHub Release', () => {
  const payload = {
    tag_name: 'v0.2.0',
    html_url: 'https://github.com/Arco-Ai/qingwen-ai/releases/tag/v0.2.0',
    body: '修了三个问题。\n\n- 背景图\n- 草稿自动保存',
    published_at: '2026-12-14T00:00:00Z',
    assets: [
      { name: 'latest.json', size: 120, browser_download_url: 'https://example.com/latest.json' },
      { name: '轻文AI-0.2.0.exe', size: 111000000, browser_download_url: 'https://example.com/a.exe' },
    ],
  };

  it('取版本、发布页、说明和 exe', () => {
    const info = parseLatestRelease(payload)!;
    expect(info.version).toBe('0.2.0');
    expect(info.page).toContain('github.com/Arco-Ai/qingwen-ai/releases/tag/v0.2.0');
    expect(info.notes).toContain('修了三个问题');
    expect(info.exe?.name).toBe('轻文AI-0.2.0.exe');
    expect(info.exe?.size).toBe(111000000);
  });

  it('没有 exe 附件也能用（只提示）', () => {
    const info = parseLatestRelease({ ...payload, assets: [] })!;
    expect(info.exe).toBeNull();
  });

  it('标签不是版本号、发布页不是 github.com 的一律不认', () => {
    expect(parseLatestRelease({ ...payload, tag_name: 'latest' })).toBeNull();
    expect(parseLatestRelease({ ...payload, html_url: 'https://evil.example.com/x' })).toBeNull();
    expect(parseLatestRelease(null)).toBeNull();
    expect(parseLatestRelease('nope')).toBeNull();
  });

  it('说明太长会截断，别把整个 release 塞进提示里', () => {
    const info = parseLatestRelease({ ...payload, body: 'x'.repeat(2000) })!;
    expect(info.notes.length).toBeLessThanOrEqual(400);
  });
});