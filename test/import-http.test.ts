import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startApp, type App } from '../src/server/app.js';

/**
 * 导入作品包的两件事：封面不能共用、坏包要说人话。
 *
 * 封面是二进制，不进 JSON 包（塞进去包会大好几倍），所以包里只有文件名。
 * 导入时必须**复制一份**——沿用原文件名的话，同一座库里两本书指向同一个文件，
 * 删掉一本的封面另一本跟着 404；导入到另一座库时文件根本不存在。
 */

let app: App;
let dir: string;
let base: string;

const j = async (p: string, init?: RequestInit) =>
  (await fetch(base + p, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } })).json();

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'inkdesk-import-'));
  app = await startApp({ dataDir: dir, port: 0 });
  base = `http://127.0.0.1:${app.port}`;
});
afterAll(() => app.close());

/** 服务端只认 content-type 和大小，不校验图片字节——所以造个够大的假 PNG 就行 */
const fakePng = () => new Uint8Array(128).fill(0x89);

async function makeBookWithCover(title: string): Promise<string> {
  const made = (await j('/api/projects', { method: 'POST', body: JSON.stringify({ title }) })) as { project: { id: string } };
  const id = made.project.id;
  const r = await fetch(`${base}/api/projects/${id}/cover`, {
    method: 'POST',
    headers: { 'content-type': 'image/png' },
    body: fakePng(),
  });
  expect(r.status).toBe(200);
  return id;
}

describe('导入时封面要复制', () => {
  it('两本书不能指向同一个封面文件', async () => {
    const original = await makeBookWithCover('原来的书');
    const pkg = (await j(`/api/projects/${original}/package`)) as { package: { project: { cover: string | null } } };
    expect(pkg.package.project.cover).toBeTruthy();

    const res = await fetch(`${base}/api/projects/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ package: pkg.package }),
    });
    expect(res.status).toBe(201);
    const imported = ((await res.json()) as { project: { id: string; cover: string | null } }).project;

    expect(imported.cover).toBeTruthy();
    expect(imported.cover).not.toBe(pkg.package.project.cover);
    // 两个文件都真的在
    const files = readdirSync(join(dir, 'covers'));
    expect(files).toContain(imported.cover!);
    expect(files).toContain(pkg.package.project.cover!);
  });

  it('删掉导入那本的封面，原来那本不能跟着坏', async () => {
    const original = await makeBookWithCover('第二本');
    const pkg = (await j(`/api/projects/${original}/package`)) as { package: unknown };
    const imported = (
      (await (
        await fetch(`${base}/api/projects/import`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ package: pkg.package }),
        })
      ).json()) as { project: { id: string } }
    ).project;

    const del = await fetch(`${base}/api/projects/${imported.id}/cover`, { method: 'DELETE' });
    expect(del.status).toBe(200);

    const still = await fetch(`${base}/api/projects/${original}/cover`);
    expect(still.status).toBe(200);
  });

  it('封面文件不存在时（导入到另一座库）清空引用，而不是留一个 404', async () => {
    const original = await makeBookWithCover('第三本');
    const pkg = (await j(`/api/projects/${original}/package`)) as { package: { project: { cover: string | null } } };
    const coverName = pkg.package.project.cover!;

    // 模拟"另一座库"：包里的文件名在这座库里不存在
    const pkg2 = JSON.parse(JSON.stringify(pkg.package)) as { project: { cover: string | null } };
    pkg2.project.cover = `不存在的-${coverName}`;
    expect(existsSync(join(dir, 'covers', pkg2.project.cover))).toBe(false);

    const imported = (
      (await (
        await fetch(`${base}/api/projects/import`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ package: pkg2 }),
        })
      ).json()) as { project: { id: string; cover: string | null } }
    ).project;

    expect(imported.cover).toBeNull();
    const r = await fetch(`${base}/api/projects/${imported.id}/cover`);
    expect(r.status).toBe(404);
  });
});

describe('坏掉的作品包', () => {
  it('过了形状校验但内部对不上：400 + 中文说明，库不能半残', async () => {
    const bad = {
      format: 'inkdesk',
      version: 1,
      project: { title: '坏包' },
      volumes: [null], // 形状校验只看到 Array.isArray(volumes)，导入时才会炸
    };
    const before = ((await j('/api/bootstrap')) as { projects: unknown[] }).projects.length;

    const r = await fetch(`${base}/api/projects/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ package: bad }),
    });
    expect(r.status).toBe(400);
    const body = (await r.json()) as { error: string };
    expect(body.error).toContain('这个作品包坏了');
    // 不能把 Node 的英文报错原样甩给用户
    expect(body.error).not.toMatch(/Cannot read properties/);

    const after = ((await j('/api/bootstrap')) as { projects: unknown[] }).projects.length;
    expect(after).toBe(before);
  });

  it('根本不是包的照旧 400', async () => {
    const r = await fetch(`${base}/api/projects/import`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ package: { hello: 'world' } }),
    });
    expect(r.status).toBe(400);
  });
});
