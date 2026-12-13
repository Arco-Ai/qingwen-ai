/// <reference types="vite/client" />

/**
 * 让 `import logo from './assets/icon.png'` 有类型。
 *
 * tsconfig 的 `types` 只放了 node（引擎和测试要用），没有 vite 的客户端类型，
 * 不补这一行，界面里引图片会被 tsc 当成"找不到模块"。
 */
declare module '*.png' {
  const src: string;
  export default src;
}
