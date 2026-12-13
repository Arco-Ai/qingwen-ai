/**
 * 从一张方形原图生成应用图标：裁到主体、抹掉角落的水印、切成圆角、出多尺寸 .ico。
 *
 * 为什么自己写而不是装一个图像库：这个脚本只做四件事（解码 PNG、裁切、缩放、写 ICO），
 * 依赖一个库就多一份要跟着升级的东西；而打包机上多一个原生依赖往往就是构建失败的原因。
 * 只用 Node 自带的 zlib，不装任何东西。
 *
 * 用法：
 *   node scripts/make-icon.mjs [原图]                默认 build/icon-source.png
 *   node scripts/make-icon.mjs --analyze [原图]      只报告主体范围与水印位置，不写文件
 *   node scripts/make-icon.mjs --clean <原图> <出图>  只抹掉角落水印、另存一张（排版前先做这一步）
 *   --full        整张图就是图标：不做主体检测、不抹水印（已经排好版的图用这个）
 *   --name=xxx    产物改名：build/xxx.ico、build/xxx.png、src/renderer/assets/xxx.png
 *   --no-ico      不写 .ico（界面里的小标用不上）
 *
 * 产物（默认 name=icon）：
 *   build/icon.ico                 16/24/32/48/64/128/256，exe 用
 *   build/icon.png                 512，窗口图标用
 *   src/renderer/assets/icon.png   256，网页图标用
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
};
const positional = args.filter((a) => !a.startsWith('--'));
const ANALYZE = flag('analyze');
const FULL = flag('full');
const CLEAN = flag('clean');
const NO_ICO = flag('no-ico');
const NAME = opt('name', 'icon');
const SRC = resolve(positional[0] ?? join(ROOT, 'build', 'icon-source.png'));
const CLEAN_OUT = positional[1] ? resolve(positional[1]) : '';

/* ------------------------------- PNG ------------------------------- */

function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG');
  let off = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let color = 0;
  let interlace = 0;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      color = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (depth !== 8 || (color !== 2 && color !== 6) || interlace !== 0) {
    throw new Error(`不支持的 PNG（位深 ${depth}，颜色类型 ${color}，隔行 ${interlace}）`);
  }
  const bpp = color === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(width * height * 4);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const base = y * (stride + 1);
    const f = raw[base];
    const line = Buffer.from(raw.subarray(base + 1, base + 1 + stride));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? line[i - bpp] : 0;
      const b = prev[i];
      const c = i >= bpp ? prev[i - bpp] : 0;
      let v = line[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = v & 255;
    }
    for (let x = 0; x < width; x++) {
      const s = x * bpp;
      const d = (y * width + x) * 4;
      px[d] = line[s];
      px[d + 1] = line[s + 1];
      px[d + 2] = line[s + 2];
      px[d + 3] = bpp === 4 ? line[s + 3] : 255;
    }
    prev = line;
  }
  return { width, height, px };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng({ width, height, px }) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    px.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------- 像素 ------------------------------- */

const at = (img, x, y) => (y * img.width + x) * 4;

/** 奶油色底：偏黄（R 比 B 高）；外边那圈留白是中性灰 */
const isPaper = (img, x, y) => {
  const i = at(img, x, y);
  return img.px[i] - img.px[i + 2] > 8;
};

/** 主体（奶油底圆角方块）在图里的范围：从四条边往里扫，碰到第一颗奶油色就算边界 */
function findBody(img) {
  const cy = Math.floor(img.height / 2);
  const cx = Math.floor(img.width / 2);
  let x0 = 0;
  let x1 = img.width - 1;
  let y0 = 0;
  let y1 = img.height - 1;
  while (x0 < cx && !isPaper(img, x0, cy)) x0++;
  while (x1 > cx && !isPaper(img, x1, cy)) x1--;
  while (y0 < cy && !isPaper(img, cx, y0)) y0++;
  while (y1 > cy && !isPaper(img, cx, y1)) y1--;
  return { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

/**
 * 右下角那块"不是奶油底、也不是作品本身"的东西——生成图的水印。
 *
 * 水印很淡（比底色暗不到十个色阶），所以不能靠"灰不灰"去认，只能靠"和底色不一样"：
 * 先在左下取一颗干净的底色当参照，再把右下角里所有对不上的像素圈出来。
 * 图外那圈留白是近白色（不是奶油色），要排除，否则会把圆角外的空白也算进来。
 */
function findWatermark(img, body) {
  const w = body.x1 - body.x0;
  const h = body.y1 - body.y0;
  const ref = at(img, body.x0 + Math.floor(w * 0.7), body.y0 + Math.floor(h * 0.93));
  const pr = img.px[ref];
  const pg = img.px[ref + 1];
  const pb = img.px[ref + 2];
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = body.y0 + Math.floor(h * 0.9); y < body.y1; y++) {
    for (let x = body.x0 + Math.floor(w * 0.78); x < body.x1; x++) {
      const i = at(img, x, y);
      const r = img.px[i];
      const g = img.px[i + 1];
      const b = img.px[i + 2];
      if (Math.min(r, g, b) > 246) continue; // 图外的留白
      if (Math.abs(r - pr) <= 4 && Math.abs(g - pg) <= 4 && Math.abs(b - pb) <= 4) continue; // 底色
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

function cropSquare(img, body, inset) {
  const side = Math.min(body.x1 - body.x0, body.y1 - body.y0) - inset * 2;
  const x0 = body.x0 + Math.floor((body.x1 - body.x0 - side) / 2);
  const y0 = body.y0 + Math.floor((body.y1 - body.y0 - side) / 2);
  const px = Buffer.alloc(side * side * 4);
  for (let y = 0; y < side; y++) {
    img.px.copy(px, y * side * 4, at(img, x0, y0 + y), at(img, x0, y0 + y) + side * 4);
  }
  return { width: side, height: side, px };
}

/** 用底色把一块区域抹平（去掉水印） */
function patch(img, box, pad = 6) {
  const x0 = Math.max(0, box.x0 - pad);
  const y0 = Math.max(0, box.y0 - pad);
  const x1 = Math.min(img.width, box.x1 + pad);
  const y1 = Math.min(img.height, box.y1 + pad);
  // 底色取这块区域左边那一条的中位数，躲开文字本身
  const samples = [];
  for (let y = y0; y < y1; y += 2) {
    const i = at(img, Math.max(0, x0 - 12), y);
    samples.push([img.px[i], img.px[i + 1], img.px[i + 2]]);
  }
  samples.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  const [r, g, b] = samples[Math.floor(samples.length / 2)] ?? [250, 246, 234];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = at(img, x, y);
      img.px[i] = r;
      img.px[i + 1] = g;
      img.px[i + 2] = b;
      img.px[i + 3] = 255;
    }
  }
  return { r, g, b };
}

/** 超椭圆圆角（n 越大越方），边缘做一像素抗锯齿 */
function roundCorners(img, n = 5) {
  const s = img.width;
  const half = s / 2;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const nx = Math.abs(x + 0.5 - half) / half;
      const ny = Math.abs(y + 0.5 - half) / half;
      const d = Math.pow(Math.pow(nx, n) + Math.pow(ny, n), 1 / n);
      // d=1 正好在边上；往里 1.5 像素算完全可见
      const a = Math.max(0, Math.min(1, (1 - d) * half / 1.5 + 0.5));
      const i = at(img, x, y);
      img.px[i + 3] = Math.round(img.px[i + 3] * a);
    }
  }
  return img;
}

/** 面积平均缩放（按预乘 alpha 算，透明边不会发灰） */
function resize(img, size) {
  const out = Buffer.alloc(size * size * 4);
  const k = img.width / size;
  for (let y = 0; y < size; y++) {
    const sy0 = Math.floor(y * k);
    const sy1 = Math.max(sy0 + 1, Math.floor((y + 1) * k));
    for (let x = 0; x < size; x++) {
      const sx0 = Math.floor(x * k);
      const sx1 = Math.max(sx0 + 1, Math.floor((x + 1) * k));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const i = at(img, sx, sy);
          const al = img.px[i + 3] / 255;
          r += img.px[i] * al;
          g += img.px[i + 1] * al;
          b += img.px[i + 2] * al;
          a += al;
          n++;
        }
      }
      const d = (y * size + x) * 4;
      if (a > 0) {
        out[d] = Math.round(r / a);
        out[d + 1] = Math.round(g / a);
        out[d + 2] = Math.round(b / a);
        out[d + 3] = Math.round((a / n) * 255);
      }
    }
  }
  return { width: size, height: size, px: out };
}

/* -------------------------------- ICO -------------------------------- */

/** 一张 32 位 BMP（自下而上）+ AND 掩码，Vista 以后的 Windows 都认 */
function bmpEntry(img) {
  const { width: w, height: h, px } = img;
  const xor = Buffer.alloc(w * h * 4);
  const maskStride = Math.ceil(w / 32) * 4;
  const and = Buffer.alloc(maskStride * h);
  for (let y = 0; y < h; y++) {
    const src = h - 1 - y; // BMP 行序是从下往上
    for (let x = 0; x < w; x++) {
      const s = (src * w + x) * 4;
      const d = (y * w + x) * 4;
      xor[d] = px[s + 2];
      xor[d + 1] = px[s + 1];
      xor[d + 2] = px[s];
      xor[d + 3] = px[s + 3];
      if (px[s + 3] === 0) and[y * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  const head = Buffer.alloc(40);
  head.writeUInt32LE(40, 0);
  head.writeInt32LE(w, 4);
  head.writeInt32LE(h * 2, 8);
  head.writeUInt16LE(1, 12);
  head.writeUInt16LE(32, 14);
  head.writeUInt32LE(xor.length + and.length, 20);
  return Buffer.concat([head, xor, and]);
}

function encodeIco(images) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  const blobs = images.map((img) => bmpEntry(img));
  let offset = head.length + dir.length;
  images.forEach((img, i) => {
    const o = i * 16;
    dir[o] = img.width >= 256 ? 0 : img.width;
    dir[o + 1] = img.height >= 256 ? 0 : img.height;
    dir[o + 2] = 0;
    dir[o + 3] = 0;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(blobs[i].length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += blobs[i].length;
  });
  return Buffer.concat([head, dir, ...blobs]);
}

/* -------------------------------- 主流程 -------------------------------- */

const img = decodePng(readFileSync(SRC));
console.log(`原图 ${img.width}×${img.height}（${SRC}）`);

const icoSizes = [16, 24, 32, 48, 64, 128, 256];

const out = (p, buf) => {
  const file = join(ROOT, p);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buf);
  console.log(`写出 ${p}（${(buf.length / 1024).toFixed(1)} KB）`);
};

const emit = (square) => {
  if (!NO_ICO) out(`build/${NAME}.ico`, encodeIco(icoSizes.map((s) => resize(square, s))));
  out(`build/${NAME}.png`, encodePng(resize(square, 512)));
  out(`src/renderer/assets/${NAME}.png`, encodePng(resize(square, 256)));
};

if (FULL) {
  // 整张图就是图标：只切圆角。排好版的图上不能再抹水印——右下角那块现在可能是文字
  const whole = { x0: 0, y0: 0, x1: img.width, y1: img.height };
  emit(roundCorners(cropSquare(img, whole, 0), 4.5));
} else {
  const body = findBody(img);
  const mark = findWatermark(img, body);
  console.log(`主体范围 x ${body.x0}–${body.x1}，y ${body.y0}–${body.y1}`);
  console.log(mark ? `水印范围 x ${mark.x0}–${mark.x1}，y ${mark.y0}–${mark.y1}` : '没找到水印');
  if (ANALYZE) process.exit(0);

  if (mark) patch(img, mark);

  if (CLEAN) {
    if (!CLEAN_OUT) throw new Error('--clean 要给第二个参数：出图路径');
    mkdirSync(dirname(CLEAN_OUT), { recursive: true });
    writeFileSync(CLEAN_OUT, encodePng(img));
    console.log(`写出 ${CLEAN_OUT}（${(img.width * img.height * 4 / 1024).toFixed(0)} KB 像素量）`);
    process.exit(0);
  }

  // 往里收 14 像素：自己的圆角要落在原图圆角之内，不然会露出图外那圈留白
  emit(roundCorners(cropSquare(img, body, 14), 4.5));
}
