import { describe, expect, it, beforeEach } from 'vitest';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, migrate, type Db } from '../src/server/db/index.js';
import { ProviderRegistry, type SecretCodec } from '../src/server/services/provider-registry.js';

/**
 * 密钥落盘的三种形态：明文（历史）、加密（桌面版）、解不开（形态不对）。
 *
 * 最要紧的一条是"解不开时不能写"：读出来是空的，一写就把真 Key 覆盖没了。
 * 这条没有测试就等于没有——它平时不触发，出事时已经晚了。
 */

let db: Db;
let file: string;

/** 假编解码器：可逆但不是真加密，够用来验读写路径 */
const fakeCodec = (available = true): SecretCodec => ({
  available: () => available,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
  decrypt: (cipher) => {
    const s = Buffer.from(cipher, 'base64').toString('utf8');
    if (!s.startsWith('enc:')) throw new Error('解不开');
    return s.slice(4);
  },
});

beforeEach(() => {
  const dir = mkdtempSync(join(tmpdir(), 'inkdesk-secrets-'));
  db = openDb(join(dir, 'test.db'));
  migrate(db);
  file = join(dir, 'secrets.json');
});

describe('有编解码器（桌面版）', () => {
  it('写下去的是加密文件，文件里看不到明文 Key', () => {
    const reg = new ProviderRegistry(db, file, fakeCodec());
    reg.setKey('mine', 'sk-真密钥');

    const raw = readFileSync(file, 'utf8');
    expect(raw).not.toContain('sk-真密钥');
    const parsed = JSON.parse(raw) as { v?: number; enc?: string };
    expect(parsed.v).toBe(2);
    expect(typeof parsed.enc).toBe('string');
    expect(reg.secretsState()).toBe('encrypted');
  });

  it('读回来还是原来那个 Key', () => {
    const reg = new ProviderRegistry(db, file, fakeCodec());
    reg.setKey('mine', 'sk-真密钥');
    expect(reg.keyOf('mine')).toBe('sk-真密钥');
    // 换一个实例再读：证明是落盘的内容，不是我内存里记着
    expect(new ProviderRegistry(db, file, fakeCodec()).keyOf('mine')).toBe('sk-真密钥');
  });

  it('历史的明文文件照读，下次写入时升级成加密', () => {
    writeFileSync(file, JSON.stringify({ providers: { mine: 'sk-老密钥' } }), 'utf8');
    const reg = new ProviderRegistry(db, file, fakeCodec());
    expect(reg.keyOf('mine')).toBe('sk-老密钥');
    expect(reg.secretsState()).toBe('plain');

    reg.setKey('other', 'sk-新密钥');
    expect(reg.secretsState()).toBe('encrypted');
    expect(reg.keyOf('mine')).toBe('sk-老密钥');
    expect(reg.keyOf('other')).toBe('sk-新密钥');
  });

  it('删 Key 是删掉那一条，不是清空整个文件', () => {
    const reg = new ProviderRegistry(db, file, fakeCodec());
    reg.setKey('a', 'sk-a');
    reg.setKey('b', 'sk-b');
    reg.setKey('a', '');
    expect(reg.keyOf('a')).toBe('');
    expect(reg.keyOf('b')).toBe('sk-b');
  });
});

describe('没有编解码器（浏览器开发形态）', () => {
  it('照旧明文存，不假装加密', () => {
    const reg = new ProviderRegistry(db, file);
    reg.setKey('mine', 'sk-明文');
    expect(readFileSync(file, 'utf8')).toContain('sk-明文');
    expect(reg.secretsState()).toBe('plain');
  });

  it('编解码器说不可用时也退回明文', () => {
    const reg = new ProviderRegistry(db, file, fakeCodec(false));
    reg.setKey('mine', 'sk-明文');
    expect(reg.secretsState()).toBe('plain');
  });

  it('遇到加密文件：读不出来、状态是 locked、且拒绝写（不覆盖真 Key）', () => {
    // 先用"桌面版"写一份加密的
    new ProviderRegistry(db, file, fakeCodec()).setKey('mine', 'sk-真密钥');
    const before = readFileSync(file, 'utf8');

    // 再用"浏览器形态"打开同一座库
    const reg = new ProviderRegistry(db, file);
    expect(reg.keyOf('mine')).toBe('');
    expect(reg.secretsState()).toBe('locked');

    // 试图改 Key：必须被拒，文件一个字节都不能变
    expect(() => reg.setKey('mine', 'sk-乱填')).toThrow(/桌面版/);
    expect(readFileSync(file, 'utf8')).toBe(before);

    // 桌面版回来还是好的
    expect(new ProviderRegistry(db, file, fakeCodec()).keyOf('mine')).toBe('sk-真密钥');
  });

  it('密文被改坏时同样拒绝写', () => {
    writeFileSync(file, JSON.stringify({ v: 2, enc: 'bm90LXJlYWw=' }), 'utf8');
    const reg = new ProviderRegistry(db, file, fakeCodec());
    expect(reg.keyOf('mine')).toBe('');
    expect(reg.secretsState()).toBe('locked');
    expect(() => reg.setKey('mine', 'x')).toThrow();
  });
});

describe('解不开时不能改到一半', () => {
  /** 先用"桌面版"存一份加密的（两家提供商，a 带 Key），然后换成"浏览器形态" */
  const setupLocked = () => {
    const desk = new ProviderRegistry(db, file, fakeCodec());
    desk.create({ id: 'a', name: '第一家', baseUrl: 'https://a.example.com/v1', models: ['m'], apiKey: 'sk-a' });
    desk.create({ id: 'b', name: '第二家', baseUrl: 'https://b.example.com/v1', models: ['m'] });
    const reg = new ProviderRegistry(db, file);
    // 关键：光看文件是 encrypted，得真试一次才知道这个进程解不开
    expect(reg.secretsState()).toBe('locked');
    return { desk, reg };
  };

  it('改 Key 被拒时，地址不能已经改掉了', () => {
    const { desk, reg } = setupLocked();
    expect(() => reg.update('a', { baseUrl: 'https://改过的地址/v1', apiKey: 'sk-新' })).toThrow(/桌面版/);

    // 用桌面版回看：地址还是原来的，Key 也还是原来的
    const back = desk.get('a');
    expect(back?.baseUrl).not.toContain('改过的地址');
    expect(desk.keyOf('a')).toBe('sk-a');
  });

  it('只改地址不改 Key 是允许的（不碰密钥文件）', () => {
    const { reg } = setupLocked();
    const out = reg.update('a', { baseUrl: 'https://新地址/v1' });
    expect(out.baseUrl).toContain('新地址');
  });

  it('删提供商被整个拒绝：记录还在，Key 也还在', () => {
    const { desk, reg } = setupLocked();
    expect(() => reg.remove('b')).toThrow(/桌面版/);
    expect(desk.get('b')).toBeTruthy();
    expect(desk.keyOf('a')).toBe('sk-a');
  });

  it('新建带 Key 的提供商被整个拒绝：库里不能多出一条记录', () => {
    const { desk, reg } = setupLocked();
    expect(() => reg.create({ id: 'c', name: '第三家', baseUrl: 'https://c.example.com/v1', apiKey: 'sk-c' })).toThrow(/桌面版/);
    expect(desk.get('c')).toBeNull();
  });

  it('新建不带 Key 的提供商照常可以（不碰密钥文件）', () => {
    const { reg } = setupLocked();
    const made = reg.create({ id: 'd', name: '第四家', baseUrl: 'https://d.example.com/v1', models: ['m'] });
    expect(made.id).toBe('d');
  });
});

describe('没有密钥文件', () => {
  it('状态是 none，不凭空造一个文件', () => {
    const reg = new ProviderRegistry(db, file, fakeCodec());
    expect(reg.secretsState()).toBe('none');
    expect(reg.keyOf('mine')).toBe('');
    expect(existsSync(file)).toBe(false);
  });
});
