import { useEffect, useRef, useState } from 'react';
import {
  BACKGROUND_KEY,
  BACKGROUND_NONE,
  BACKGROUND_OPACITY_KEY,
  clampOpacity,
  parseBackground,
} from '../shared/backgrounds.js';
import { api, type BackgroundItem } from './api.js';
import gridUrl from './assets/backgrounds/grid.svg';
import nightUrl from './assets/backgrounds/night.svg';
import sakuraUrl from './assets/backgrounds/sakura.svg';
import toneUrl from './assets/backgrounds/tone.svg';
import washUrl from './assets/backgrounds/wash.svg';
import waveUrl from './assets/backgrounds/wave.svg';

/**
 * 背景图。
 *
 * 两件事：整屏铺一层图（`BackgroundLayer`），以及在设置里挑图（`BackgroundPicker`）。
 *
 * 选图有三条规矩：
 *   ① 内容卡片永远是白底黑边——背景只出现在卡片之间的空隙里，所以再花的图也不会吃掉正文；
 *   ② 背景是"氛围"不是"内容"：默认浓度 70%，看不清字就调低；
 *   ③ 深色背景自动把画布上那几行没装在卡片里的字换成浅色——靠量图的平均亮度判断，
 *      上传的图也一样，不用用户自己声明"我这张是深色的"。
 */

export interface BgPreset {
  id: string;
  name: string;
  note: string;
  url: string;
  /** tile = 小块平铺（网点、方格）；scene = 整屏一张（夜空、水彩） */
  kind: 'tile' | 'scene';
}

export const BG_PRESETS: readonly BgPreset[] = [
  { id: 'tone', name: '网点纸', note: '漫画的网屏', url: toneUrl, kind: 'tile' },
  { id: 'grid', name: '原稿方格', note: '写字的稿纸', url: gridUrl, kind: 'tile' },
  { id: 'wave', name: '青海波', note: '和风的波浪', url: waveUrl, kind: 'tile' },
  { id: 'wash', name: '水彩', note: '几团淡彩晕开', url: washUrl, kind: 'scene' },
  { id: 'sakura', name: '樱吹雪', note: '纸色底上落樱', url: sakuraUrl, kind: 'scene' },
  { id: 'night', name: '夜航', note: '深蓝夜空与月牙', url: nightUrl, kind: 'scene' },
];

interface BgImage {
  url: string;
  kind: 'tile' | 'scene';
}

/** 设置值 → 一张能铺的图。认不出来的 id（内置款式被删、上传的图片被删）一律当没有 */
export function resolveBackground(value: unknown): BgImage | null {
  const ref = parseBackground(value);
  if (ref.kind === 'none') return null;
  if (ref.kind === 'custom') return { url: ref.url, kind: 'scene' };
  const p = BG_PRESETS.find((x) => x.id === ref.id);
  return p ? { url: p.url, kind: p.kind } : null;
}

/**
 * 量一张图的平均亮度（0–1）。
 *
 * 缩到 24×24 再取平均就够了：我们要的只是"整体偏暗还是偏亮"，
 * 逐像素算一张 4K 图是白烧。透明处按纸色算——背景图带透明通道时露出来的是纸。
 */
async function measureLuminance(url: string): Promise<number> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const n = 24;
  const canvas = document.createElement('canvas');
  canvas.width = n;
  canvas.height = n;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 1;
  ctx.drawImage(img, 0, 0, n, n);
  const { data } = ctx.getImageData(0, 0, n, n);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    // sRGB 的相对亮度近似：人眼对绿最敏感
    const lum = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    sum += lum * a + 0.98 * (1 - a);
    count++;
  }
  return count ? sum / count : 1;
}

export function BackgroundLayer(props: { value: unknown; opacity: unknown }) {
  const img = resolveBackground(props.value);
  const opacity = clampOpacity(props.opacity) / 100;
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const body = document.body;
    if (!img) {
      body.classList.remove('has-bg', 'bg-dark');
      setReady(false);
      return;
    }
    let alive = true;
    setReady(false);
    measureLuminance(img.url)
      .then((lum) => {
        if (!alive) return;
        body.classList.add('has-bg');
        body.classList.toggle('bg-dark', lum < 0.45);
        setReady(true);
      })
      .catch(() => {
        // 图取不到（上传的那张被删了）：当没有背景，别在画布上留一块空透明
        if (!alive) return;
        body.classList.remove('has-bg', 'bg-dark');
        setReady(false);
      });
    return () => {
      alive = false;
    };
  }, [img?.url]);

  useEffect(
    () => () => {
      document.body.classList.remove('has-bg', 'bg-dark');
    },
    [],
  );

  if (!img || !ready) return null;
  return (
    <div
      className="app-bg"
      aria-hidden
      style={{
        backgroundImage: `url("${img.url}")`,
        backgroundSize: img.kind === 'tile' ? 'auto' : 'cover',
        opacity,
      }}
    />
  );
}

/** 上传前把超宽的图缩到 2560：4K 原图当背景，磁盘和内存都白烧 */
export async function shrinkForBackground(file: File, maxW = 2560): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const ratio = Math.min(1, maxW / bitmap.width);
  if (ratio >= 1) {
    bitmap.close();
    return file;
  }
  const w = Math.max(1, Math.round(bitmap.width * ratio));
  const h = Math.max(1, Math.round(bitmap.height * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('画布不可用');
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  // 保持原来的格式：png 的透明通道不能被 jpeg 的白底吃掉
  const type = file.type === 'image/png' ? 'image/png' : file.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
  return new Promise<Blob>((ok, bad) => {
    canvas.toBlob((b) => (b ? ok(b) : bad(new Error('压缩失败'))), type, 0.9);
  });
}

const fmtSize = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function BackgroundPicker(props: {
  value: unknown;
  opacity: unknown;
  scope: 'app' | 'project';
  /** 这一级改过（界面上要给出「恢复」）；上一级改过则显示「继承」 */
  overridden: boolean;
  inherited: boolean;
  onPick: (value: string) => void;
  onOpacity: (n: number) => void;
  onReset: () => void;
}) {
  const current = typeof props.value === 'string' ? props.value : BACKGROUND_NONE;
  const opacity = clampOpacity(props.opacity);
  /** 滑块拖动时每一格都发一次请求没必要：本地先跟上，停手 250ms 再落库 */
  const [draftOpacity, setDraftOpacity] = useState(opacity);
  const opacityTimer = useRef<number | null>(null);
  useEffect(() => setDraftOpacity(opacity), [opacity]);
  useEffect(
    () => () => {
      if (opacityTimer.current !== null) window.clearTimeout(opacityTimer.current);
    },
    [],
  );
  const changeOpacity = (n: number) => {
    setDraftOpacity(n);
    if (opacityTimer.current !== null) window.clearTimeout(opacityTimer.current);
    opacityTimer.current = window.setTimeout(() => props.onOpacity(n), 250);
  };
  const [items, setItems] = useState<BackgroundItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  /** 删除是两步：点一下先变成"确认？"，避免手滑删掉正在用的那张 */
  const [armed, setArmed] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const reload = () => {
    api
      .backgrounds()
      .then((r) => setItems(r.items))
      .catch(() => {
        /* 列不出来就先只显示内置款式 */
      });
  };
  useEffect(reload, []);

  const upload = async (file: File) => {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setErr('只支持 png / jpg / webp 图片');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const blob = await shrinkForBackground(file);
      const item = await api.uploadBackground(blob, file.name);
      reload();
      props.onPick(`custom:${item.id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setErr(null);
    try {
      await api.deleteBackground(id);
      setArmed(null);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const thumb = (url: string, kind: 'tile' | 'scene', label: string) => (
    <span
      className="bg-thumb"
      style={{
        backgroundImage: url ? `url("${url}")` : undefined,
        // 平铺款在缩略图里按一半比例铺：否则 40px 的格子只看得见一两条线
        backgroundSize: kind === 'tile' ? '50%' : 'cover',
      }}
    >
      {!url && <span className="bg-thumb-none">无</span>}
      <span className="sr-only">{label}</span>
    </span>
  );

  return (
    <div className="bg-picker">
      <div className="set-field-head">
        <span className="set-label">背景图</span>
        {props.overridden ? (
          <button className="set-badge on" onClick={props.onReset} title="点一下恢复为上一级的值">
            {props.scope === 'app' ? '已改全局 · 恢复' : '本书已改 · 恢复'}
          </button>
        ) : props.inherited ? (
          <span className="set-badge" title="值来自全局设置">
            继承全局
          </span>
        ) : (
          <span className="set-badge">默认</span>
        )}
      </div>

      <div className="bg-grid">
        <button className={`bg-cell ${current === BACKGROUND_NONE ? 'on' : ''}`} onClick={() => props.onPick(BACKGROUND_NONE)}>
          {thumb('', 'scene', '没有背景')}
          <span className="bg-name">素纸</span>
        </button>
        {BG_PRESETS.map((p) => (
          <button
            key={p.id}
            className={`bg-cell ${current === p.id ? 'on' : ''}`}
            onClick={() => props.onPick(p.id)}
            title={p.note}
          >
            {thumb(p.url, p.kind, p.name)}
            <span className="bg-name">{p.name}</span>
          </button>
        ))}
      </div>

      <div className="bg-custom">
        <div className="bg-custom-head">
          <span className="set-label">我的上传</span>
          <button className="ghost" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? '上传中…' : '＋ 上传图片'}
          </button>
          <span className="set-hint">png / jpg / webp，超过 2560 宽会先缩小再存</span>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void upload(f);
          }}
        />
        {items.length === 0 ? (
          <div className="set-hint">还没有上传过图片。</div>
        ) : (
          <div className="bg-grid">
            {items.map((it) => (
              <div key={it.id} className={`bg-cell ${current === `custom:${it.id}` ? 'on' : ''}`}>
                <button className="bg-cell-main" onClick={() => props.onPick(`custom:${it.id}`)} title={`${it.name}（${fmtSize(it.bytes)}）`}>
                  {thumb(it.url, 'scene', it.name)}
                  <span className="bg-name">{it.name}</span>
                </button>
                <button
                  className={`bg-del ${armed === it.id ? 'armed' : ''}`}
                  onClick={() => (armed === it.id ? void remove(it.id) : setArmed(it.id))}
                  title="删掉这张图（设置里如果还在用它，会退回素纸）"
                >
                  {armed === it.id ? '确认？' : '✕'}
                </button>
              </div>
            ))}
          </div>
        )}
        {err && <div className="notice bad">{err}</div>}
        {current.startsWith('custom:') && !items.some((it) => `custom:${it.id}` === current) && (
          <div className="notice">正在用的那张图已经不在了，现在显示的是素纸。换一张，或者点「恢复」。</div>
        )}
      </div>

      <div className="bg-opacity">
        <span className="set-label">浓度</span>
        <input
          type="range"
          min={10}
          max={100}
          step={5}
          value={draftOpacity}
          onChange={(e) => changeOpacity(Number(e.target.value))}
          aria-label="背景浓度"
        />
        <span className="bg-opacity-num">{draftOpacity}%</span>
      </div>
      <div className="set-hint">
        背景只铺在卡片之间的空隙里，正文卡片始终是白底。浓度调低就当它是张底纹。
      </div>
    </div>
  );
}

export { BACKGROUND_KEY, BACKGROUND_OPACITY_KEY };
