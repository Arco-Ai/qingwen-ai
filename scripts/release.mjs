/**
 * 发布一个新版本：改版本号 → 构建 + 打包 → 在 GitHub 建 Release → 上传 exe 和 latest.json。
 *
 * 用法：
 *   GH_TOKEN=github_pat_... node scripts/release.mjs 0.1.1
 *   GH_TOKEN=... node scripts/release.mjs patch|minor|major
 *   可选：--notes "一句话说明"、--notes-file notes.md、--draft、--dry-run
 *
 * 说明：
 * - 打包到 .tmp/relbuild，不碰 release/ 里你正在检查的那份 exe；
 * - 令牌只从环境变量读；用完可以去 GitHub 撤销；
 * - 脚本只改 package.json 的版本号并发布，不替你提交/推送源码——那一步由你决定。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TOKEN = process.env.GH_TOKEN || '';
const REPO = process.env.GH_REPO || 'Arco-Ai/qingwen-ai';
const args = process.argv.slice(2);
const has = (f) => args.includes(`--${f}`);
const opt = (name) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  if (hit) return hit.slice(name.length + 3);
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const DRY = has('dry-run');
const DRAFT = has('draft');
const want = args.find((a) => !a.startsWith('--') && a !== opt('notes') && a !== opt('notes-file'));

const pkgPath = join(ROOT, 'package.json');
const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
const current = String(pkg.version || '0.0.0');

function parse(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v).trim());
  return m ? m.slice(1).map(Number) : null;
}

function nextVersion(from, arg) {
  if (!arg) throw new Error('要给一个版本号（0.1.1）或者 patch/minor/major');
  const cur = parse(from);
  if (!cur) throw new Error(`当前版本号看不懂：${from}`);
  if (arg === 'patch' || arg === 'minor' || arg === 'major') {
    const [a, b, c] = cur;
    if (arg === 'patch') return `${a}.${b}.${c + 1}`;
    if (arg === 'minor') return `${a}.${b + 1}.0`;
    return `${a + 1}.0.0`;
  }
  const p = parse(arg);
  if (!p) throw new Error(`版本号要写成 x.y.z：${arg}`);
  return p.join('.');
}

const next = nextVersion(current, want);
const cmp = (() => {
  const a = parse(next);
  const b = parse(current);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
})();
// 允许"按当前版本发布"：第一次发版时 package.json 里的版本就是要发的版本
if (cmp < 0) throw new Error(`新版本 ${next} 比当前 ${current} 旧`);
if (cmp === 0) console.log('按当前版本发布（版本号不变）');

const notes = (opt('notes-file') ? readFileSync(opt('notes-file'), 'utf8') : opt('notes') || '').trim() || `轻文AI v${next}`;

console.log(`版本：${current} → ${next}`);
if (!DRY && !TOKEN) throw new Error('缺少 GH_TOKEN（发布要它来建 Release、传附件）');

if (!DRY) {
  // 有未提交的改动不拦，但要说明：它们会被打进这个 exe
  try {
    const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim();
    if (dirty) console.log('注意：工作区有未提交的改动，这些改动会包含在这次发布里。');
  } catch {
    /* 不是 git 仓库也照样发布 */
  }

  pkg.version = next;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8');
  console.log(`package.json 版本已改为 ${next}`);

  const run = (cmd, cmdArgs) => execFileSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' });
  console.log('构建…');
  run('npm', ['run', 'build']);
  console.log('打包…');
  run('npx', ['electron-builder', '--win', 'portable', '--config.directories.output=.tmp/relbuild']);

  const exePath = join(ROOT, '.tmp', 'relbuild', '轻文AI.exe');
  if (!existsSync(exePath)) throw new Error(`没有找到打包产物：${exePath}`);
  const exeBuf = readFileSync(exePath);
  const sha256 = createHash('sha256').update(exeBuf).digest('hex');
  console.log(`exe：${(exeBuf.length / 1024 / 1024).toFixed(1)} MB，sha256 ${sha256.slice(0, 16)}…`);

  const api = async (path, init = {}) => {
    const res = await fetch(`https://api.github.com${path}`, {
      ...init,
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${TOKEN}`,
        'x-github-api-version': '2022-11-28',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} → ${res.status} ${JSON.stringify(data).slice(0, 400)}`);
    return data;
  };

  console.log('建 Release…');
  const rel = await api(`/repos/${REPO}/releases`, {
    method: 'POST',
    body: JSON.stringify({
      tag_name: `v${next}`,
      target_commitish: 'main',
      name: `轻文AI v${next}`,
      body: notes,
      draft: DRAFT,
      prerelease: false,
    }),
  });

  const upload = async (name, buf, type) => {
    const base = String(rel.upload_url).split('{')[0];
    const res = await fetch(`${base}?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${TOKEN}`,
        'content-type': type,
      },
      body: buf,
      signal: AbortSignal.timeout(600000),
    });
    if (!res.ok) throw new Error(`上传 ${name} 失败：${res.status} ${(await res.text()).slice(0, 300)}`);
    console.log(`已上传 ${name}`);
  };

  console.log('传 exe…');
  // 附件名用英文：GitHub 会悄悄吞掉中文前缀（实测「轻文AI-0.1.0.exe」传上去只剩「AI-0.1.0.exe」）
  await upload(`QingwenAI-${next}.exe`, exeBuf, 'application/octet-stream');
  const meta = {
    version: next,
    exe: `QingwenAI-${next}.exe`,
    sha256,
    bytes: exeBuf.length,
    publishedAt: new Date().toISOString(),
    page: rel.html_url,
    notes,
  };
  console.log('传 latest.json…');
  await upload('latest.json', Buffer.from(`${JSON.stringify(meta, null, 2)}\n`, 'utf8'), 'application/json');

  console.log(`完成：${rel.html_url}`);
  console.log('源码里的版本改动还没提交——要不要推送由你决定。');
} else {
  console.log('（dry-run）会执行：npm run build → electron-builder → 建 Release v' + next + ' → 上传 exe 与 latest.json');
}