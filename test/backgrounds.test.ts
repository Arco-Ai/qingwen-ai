import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type App } from '../src/server/app.js';
import { BACKGROUND_KEY, BACKGROUND_OPACITY_KEY, clampOpacity, parseBackground } from '../src/shared/backgrounds.js';

/**
 * 背景图：上传、列出、取回、删除，以及"设置里的值怎么解析成一张图"。
 *
 * 图片本身不校验能不能解码（那是浏览器的事），但文件头必须对得上声明的类型——
 * 否则一个把 .exe 改名叫 .png 的请求就能把任意字节存进数据目录，再被整屏铺开。
 */

let app: App;
let base: string;
let dataDir: string;

const j = async (p: string, init?: RequestInit) => {
  const r = await fetch(base + p, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const t = await r.text();
  return { status: r.status, body: t ? (JSON.parse(t) as Record<string, unknown>) : null };
};

/** 只带文件头的"图片"：够过魔数校验，也够长（服务端拒绝短于 64 字节的） */
const fakePng = (): Buffer => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(120, 7)]);

beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'inkdesk-bg-'));
  app = await startApp({ dataDir, port: 0 });
  base = `http://127.0.0.1:${app.port}`;
});
afterAll(() => {
  app.close();
});

describe('背景值解析', () => {
  it('空、none、认不出来的东西都是"没有背景"', () => {
    expect(parseBackground(undefined)).toEqual({ kind: 'none' });
    expect(parseBackground('')).toEqual({ kind: 'none' });
    expect(parseBackground('none')).toEqual({ kind: 'none' });
    expect(parseBackground('带空格 的东西')).toEqual({ kind: 'none' });
    expect(parseBackground(42)).toEqual({ kind: 'none' });
  });

  it('内置款式', () => {
    expect(parseBackground('tone')).toEqual({ kind: 'preset', id: 'tone' });
  });

  it('上传的图：id 合法才认，路径穿越一律不认', () => {
    expect(parseBackground('custom:bg-m1-2a3b4c5d')).toEqual({
      kind: 'custom',
      id: 'bg-m1-2a3b4c5d',
      url: '/api/backgrounds/bg-m1-2a3b4c5d',
    });
    expect(parseBackground('custom:../../etc/passwd')).toEqual({ kind: 'none' });
    expect(parseBackground('custom:ab')).toEqual({ kind: 'none' });
  });

  it('浓度夹在 10–100', () => {
    expect(clampOpacity(70)).toBe(70);
    expect(clampOpacity(3)).toBe(10);
    expect(clampOpacity(400)).toBe(100);
    expect(clampOpacity('55')).toBe(55);
    expect(clampOpacity('abc')).toBe(70);
  });
});

describe('背景图接口', () => {
  let id = '';

  it('上传 → 列表 → 取回', async () => {
    const png = fakePng();
    const up = await fetch(`${base}/api/backgrounds`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-file-name': encodeURIComponent('夜航.png') },
      body: new Uint8Array(png),
    });
    expect(up.status).toBe(200);
    const item = (await up.json()) as { id: string; name: string; url: string; bytes: number };
    expect(item.id).toMatch(/^bg-[a-z0-9]+-[a-f0-9]{8}$/);
    expect(item.name).toBe('夜航.png');
    expect(item.url).toBe(`/api/backgrounds/${item.id}`);
    expect(item.bytes).toBe(png.length);
    id = item.id;

    const list = await j('/api/backgrounds');
    expect(list.status).toBe(200);
    const items = list.body!.items as { id: string; name: string }[];
    expect(items.map((x) => x.id)).toContain(id);
    expect(items.find((x) => x.id === id)!.name).toBe('夜航.png');

    const got = await fetch(`${base}/api/backgrounds/${id}`);
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(Buffer.from(await got.arrayBuffer()).equals(png)).toBe(true);

    // 落盘的是图片 + 一份记着文件名的索引
    expect(readdirSync(join(dataDir, 'backgrounds')).sort()).toEqual([`${id}.json`, `${id}.png`].sort());
  });

  it('设置里能存下它、读回来还是它', async () => {
    const saved = await j('/api/settings', {
      method: 'POST',
      body: JSON.stringify({ scope: 'app', patch: { [BACKGROUND_KEY]: `custom:${id}`, [BACKGROUND_OPACITY_KEY]: 40 } }),
    });
    expect(saved.status).toBe(200);
    const back = await j('/api/settings');
    const values = back.body!.values as Record<string, unknown>;
    expect(values[BACKGROUND_KEY]).toBe(`custom:${id}`);
    expect(values[BACKGROUND_OPACITY_KEY]).toBe(40);
  });

  it('声明成图片、其实不是图片的请求会被挡下', async () => {
    const bad = await fetch(`${base}/api/backgrounds`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: new Uint8Array(Buffer.alloc(200, 0x41)),
    });
    expect(bad.status).toBe(415);
  });

  it('不是图片的类型直接拒收', async () => {
    const bad = await fetch(`${base}/api/backgrounds`, {
      method: 'POST',
      headers: { 'content-type': 'image/svg+xml' },
      body: '<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>',
    });
    expect(bad.status).toBe(415);
  });

  it('太短的"图片"也算空', async () => {
    const bad = await fetch(`${base}/api/backgrounds`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    expect(bad.status).toBe(400);
  });

  it('路径穿越的 id 取不到东西', async () => {
    for (const p of ['/api/backgrounds/..%2F..%2Finkdesk.db', '/api/backgrounds/short', '/api/backgrounds/bg-m1-2a3b4c5d-../../x']) {
      const r = await fetch(base + p);
      expect(r.status).toBe(404);
    }
  });

  it('删除之后：取不到、列不出、再删是 404', async () => {
    const del = await fetch(`${base}/api/backgrounds/${id}`, { method: 'DELETE' });
    expect(del.status).toBe(200);
    expect((await fetch(`${base}/api/backgrounds/${id}`)).status).toBe(404);
    const list = await j('/api/backgrounds');
    expect((list.body!.items as { id: string }[]).map((x) => x.id)).not.toContain(id);
    expect((await fetch(`${base}/api/backgrounds/${id}`, { method: 'DELETE' })).status).toBe(404);
    expect(readdirSync(join(dataDir, 'backgrounds'))).toEqual([]);
  });
});
