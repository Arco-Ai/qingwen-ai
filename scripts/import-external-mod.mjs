/**
 * 通用 MOD 导入器：把外部平台的「模组 / 角色卡 / 设定包」转成墨台的 .inkdesk-mod.json。
 *
 * 能吃：
 *   - 墨台自己的包（原样透传）
 *   - SillyTavern v2 角色卡（spec: chara_card_v2 / data.description|personality|scenario|system_prompt|mes_example）
 *   - 世界书条目数组 / 带 keys 的条目（→ lore）
 *   - 常见简写：{name|title, prompt|content|text|system|instructions, description|desc}
 *   - 纯文本：.md / .txt（文件名当标题，整篇进 prompt）
 *   - 目录：批量（每个文件一个 MOD）
 *
 * 用法：
 *   node scripts/import-external-mod.mjs <文件或目录> [--import <作品id>] [--out <目录>] [--dry]
 * 环境变量：INKDESK_BASE（默认 http://127.0.0.1:5300）、INKDESK_MOD_OUT
 *
 * 只读原文件，不改；输出是标准 MOD 包，可先看再导。
 */

import { readFile, writeFile, readdir, stat, mkdir } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'

const BASE = process.env.INKDESK_BASE || 'http://127.0.0.1:5300'

function parseArgs(argv) {
  const out = { input: '', import: '', out: process.env.INKDESK_MOD_OUT || process.cwd(), dry: false }
  const rest = []
  for (let i = 2; i < argv.length; i += 1) {
    const flag = argv[i]
    if (flag === '--import') out.import = argv[++i] ?? ''
    else if (flag === '--out') out.out = argv[++i] ?? out.out
    else if (flag === '--dry') out.dry = true
    else rest.push(flag)
  }
  out.input = rest[0] ?? ''
  return out
}

const trim = (v) => (v == null ? '' : String(v).trim())

/** 从一个对象里猜出 name / desc / prompt / lore */
function interpret(obj, fallbackName) {
  // 墨台自己的包：原样透传
  if (obj.format === 'inkdesk-mod' && typeof obj.prompt === 'string') {
    return { passthrough: true, pkg: obj }
  }

  // SillyTavern v2 / 角色卡
  const card = obj.data && typeof obj.data === 'object' ? obj.data : null
  const isCard = card || String(obj.spec ?? '').startsWith('chara_card')
  if (isCard) {
    const d = card ?? obj
    const parts = [
      trim(d.description),
      trim(d.personality) ? `性格：${trim(d.personality)}` : '',
      trim(d.scenario) ? `场景：${trim(d.scenario)}` : '',
      trim(d.system_prompt),
      trim(d.post_history_instructions),
      trim(d.mes_example) ? `示例对话：\n${trim(d.mes_example)}` : '',
    ].filter(Boolean)
    const lore = Array.isArray(d.character_book?.entries)
      ? d.character_book.entries.map((e) => ({
          kind: 'setting',
          title: trim(e.comment || e.name || (Array.isArray(e.keys) ? e.keys.join(' / ') : '')),
          keys: Array.isArray(e.keys) ? e.keys.map(trim).filter(Boolean) : [],
          trigger: 'auto',
          body: trim(e.content),
          priority: Number(e.insertion_order) || 0,
          enabled: e.enabled !== false,
        })).filter((e) => e.body)
      : []
    return {
      name: trim(d.name) || fallbackName,
      desc: trim(d.creator) ? `角色卡 · ${trim(d.creator)}` : '角色卡',
      prompt: parts.join('\n\n'),
      lore,
    }
  }

  // 世界书 / 设定包：带 keys 的条目集合
  const entries = Array.isArray(obj) ? obj : (Array.isArray(obj.entries) ? obj.entries : null)
  if (entries) {
    const lore = entries.map((e) => ({
      kind: 'setting',
      title: trim(e.comment || e.title || e.name || (Array.isArray(e.key) ? e.key.join(' / ') : '')),
      keys: (Array.isArray(e.key) ? e.key : Array.isArray(e.keys) ? e.keys : []).map(trim).filter(Boolean),
      trigger: 'auto',
      body: trim(e.content ?? e.body ?? e.text),
      priority: Number(e.order ?? e.priority) || 0,
      enabled: e.enabled !== false,
    })).filter((e) => e.body)
    if (lore.length) {
      return { name: trim(obj.name || obj.title) || fallbackName, desc: `${lore.length} 条设定`, prompt: '', lore }
    }
  }

  // 常见简写
  const prompt = trim(obj.prompt ?? obj.content ?? obj.text ?? obj.system ?? obj.instructions ?? obj.body)
  if (prompt) {
    return {
      name: trim(obj.name ?? obj.title ?? obj.key) || fallbackName,
      desc: trim(obj.description ?? obj.desc ?? obj.hint ?? ''),
      prompt,
      lore: [],
    }
  }
  return null
}

function toPackage(parsed, fallbackName) {
  if (!parsed) return null
  if (parsed.passthrough) return parsed.pkg
  if (!parsed.prompt && !parsed.lore?.length) return null
  return {
    format: 'inkdesk-mod',
    version: 1,
    name: parsed.name || fallbackName,
    desc: parsed.desc || '',
    prompt: parsed.prompt || '',
    claims: [],
    params: [],
    presets: {},
    lore: parsed.lore ?? [],
    enabled: false,   // 外部来的默认关着，别直接改你的生成
  }
}

async function collect(path) {
  const info = await stat(path)
  if (info.isFile()) return [path]
  const entries = await readdir(path, { withFileTypes: true })
  return entries.filter((e) => e.isFile() && /\.(json|md|txt|markdown)$/i.test(e.name)).map((e) => join(path, e.name))
}

async function toPackageFromFile(file) {
  const ext = extname(file).toLowerCase()
  const fallback = basename(file, ext)
  const raw = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')
  if (ext === '.md' || ext === '.markdown' || ext === '.txt') {
    return [toPackage({ name: fallback, prompt: raw.trim(), lore: [] }, fallback)].filter(Boolean)
  }
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    // 不是 JSON 就当纯文本
    return [toPackage({ name: fallback, prompt: raw.trim(), lore: [] }, fallback)].filter(Boolean)
  }
  // 世界书那种「条目数组」：整包合成一个 MOD，条目进 lore，别拆成一堆 MOD
  if (Array.isArray(data)) {
    const entries = data.every((e) => e && (e.key || e.keys) && (e.content ?? e.body ?? e.text))
    if (entries) return [toPackage(interpret(data, fallback), fallback)].filter(Boolean)
  }
  const list = Array.isArray(data) ? data : [data]
  return list.map((item) => toPackage(interpret(item ?? {}, fallback), fallback)).filter(Boolean)
}

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(`POST ${path} → ${res.status} ${data?.error ?? ''}`)
  return data
}

const args = parseArgs(process.argv)
if (!args.input) {
  console.log('用法：node scripts/import-external-mod.mjs <文件或目录> [--import <作品id>] [--out <目录>] [--dry]')
  process.exit(1)
}

const files = await collect(resolve(args.input))
if (!files.length) {
  console.log('没找到可导入的文件（.json / .md / .txt）')
  process.exit(1)
}

let ok = 0
let skipped = 0
for (const file of files) {
  const pkgs = await toPackageFromFile(file)
  if (!pkgs.length) {
    console.log(`  跳过（认不出形状）：${basename(file)}`)
    skipped += 1
    continue
  }
  for (const pkg of pkgs) {
    const promptChars = (pkg.prompt || '').length
    console.log(`  ${pkg.name} · prompt ${promptChars} 字 · lore ${pkg.lore?.length ?? 0} 条`)
    if (args.dry) { ok += 1; continue }
    await mkdir(args.out, { recursive: true })
    const outFile = join(args.out, `${pkg.name.replace(/[\\/:*?"<>|]/g, '_')}.inkdesk-mod.json`)
    await writeFile(outFile, `${JSON.stringify(pkg, null, 2)}\n`, 'utf8')
    if (args.import) {
      try {
        const data = await post(`/api/projects/${args.import}/mods/import`, { package: pkg })
        console.log(`    已导入：${data.mod?.name} · enabled=${data.mod?.enabled} · id=${data.mod?.id}`)
      } catch (error) {
        console.log(`    导入失败：${error.message}`)
        skipped += 1
        continue
      }
    }
    ok += 1
  }
}

console.log(`\n完成：${ok} 个 · 跳过 ${skipped} 个${args.import ? `（已导入作品 ${args.import}）` : '（只生成文件，加 --import <作品id> 才会写进墨台）'}`)


