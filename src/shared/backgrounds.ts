/**
 * 背景图的取值规则。
 *
 * 背景存在设置里（`ui.background`），所以它和别的设置一样有作用域：
 * 全局一份，每本书可以单独覆盖。值只有三种形状：
 *
 *   none            不放背景
 *   tone / grid …   内置款式（id 见渲染层的 BG_PRESETS）
 *   custom:<id>     自己上传的那张，文件在 `<数据目录>/backgrounds/<id>.<ext>`
 *
 * 这里只有纯逻辑：不引任何图片资源，所以界面、引擎、测试都能用同一份。
 * 渲染层拿到解析结果之后，才去决定那张图怎么铺。
 */

export const BACKGROUND_KEY = 'ui.background';
export const BACKGROUND_OPACITY_KEY = 'ui.backgroundOpacity';
export const BACKGROUND_NONE = 'none';

/** 上传文件的 id：服务端生成，文件名就是它。只放行小写字母、数字和连字符，路径穿越从这里就断掉 */
export const BACKGROUND_ID = /^[a-z0-9][a-z0-9-]{5,63}$/;

export type BackgroundRef =
  | { kind: 'none' }
  | { kind: 'preset'; id: string }
  | { kind: 'custom'; id: string; url: string };

/**
 * 把设置里的字符串解析成引用。
 *
 * 认不出来的一律当"没有背景"——设置里可能是旧版本留下的值、也可能是手改过的，
 * 让界面因为一个陌生字符串白屏，比悄悄不显示背景糟糕得多。
 */
export function parseBackground(raw: unknown): BackgroundRef {
  const v = typeof raw === 'string' ? raw.trim() : '';
  if (!v || v === BACKGROUND_NONE) return { kind: 'none' };
  if (v.startsWith('custom:')) {
    const id = v.slice('custom:'.length);
    if (!BACKGROUND_ID.test(id)) return { kind: 'none' };
    return { kind: 'custom', id, url: `/api/backgrounds/${id}` };
  }
  if (!/^[a-z0-9-]{1,32}$/.test(v)) return { kind: 'none' };
  return { kind: 'preset', id: v };
}

/** 浓度：10–100 的整数。设置项本身有夹取，这里再兜一次，界面直接用 */
export function clampOpacity(raw: unknown, fallback = 70): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(10, Math.round(n)));
}
