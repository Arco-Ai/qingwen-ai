/**
 * 把 build/icon-art.html 渲染成图标原图。
 *
 * 为什么要一个渲染步骤：图标上的"轻文AI"四个字必须是真字——让出图模型写中文，
 * 十个里有八个会缺笔少画。所以角色交给模型画（不带字），名字用系统的微软雅黑排，
 * 两层合在一起再交给 scripts/make-icon.mjs 切圆角、出 .ico。
 *
 * 用法（在项目根目录）：
 *   node_modules/electron/dist/electron.exe scripts/render-icon-art.cjs
 *
 * 产物：
 *   build/icon-source.png        带名字
 *   build/icon-mark-source.png   只有角色（?mark=1）
 */
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const HTML = pathToFileURL(path.join(ROOT, 'build', 'icon-art.html')).href;

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1024,
    height: 1024,
    useContentSize: true,
    frame: false,
    show: false,
    webPreferences: { sandbox: true },
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const shoot = async (outFile) => {
    await wait(300);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(ROOT, outFile), img.toPNG());
    console.log(`写出 ${outFile} ${JSON.stringify(img.getSize())}`);
  };
  try {
    // 一个窗口拍两张：第二次再开一个窗口加载同一个 file:// 会 ERR_FAILED
    await win.loadURL(HTML);
    // 图和字体都到位再拍：否则可能拍到字还没加载完的那一帧
    await win.webContents.executeJavaScript(`Promise.all([...document.images].map((i) => i.decode().catch(() => {})))`);
    await win.webContents.executeJavaScript(`document.fonts.ready.then(() => true)`);
    await shoot('build/icon-source.png');
    await win.webContents.executeJavaScript(`document.body.classList.add('mark'), true`);
    await shoot('build/icon-mark-source.png');
  } catch (e) {
    console.error('渲染失败', e);
    process.exitCode = 1;
  }
  app.quit();
});
