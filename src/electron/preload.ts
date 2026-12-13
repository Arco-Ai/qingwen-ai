import { contextBridge, ipcRenderer } from 'electron';

/**
 * 渲染层与外壳之间唯一的桥。
 *
 * 只有两件事必须穿过边界：选目录、检查更新。渲染层跑在沙箱里（contextIsolation + 无 Node），
 * 拿不到系统对话框；为了它把 nodeIntegration 打开，等于把整条文件系统交给页面脚本。
 * 所以只暴露这两个函数：一个只能"让用户挑一个目录"，一个只能"去 GitHub 看一眼最新版本"，
 * 别的什么都做不了。
 */
contextBridge.exposeInMainWorld('inkdesk', {
  isDesktop: true,
  pickDir: (): Promise<string | null> => ipcRenderer.invoke('inkdesk:pick-dir'),
  checkUpdate: () => ipcRenderer.invoke('inkdesk:check-update'),
});
