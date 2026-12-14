# 轻文AI

本地优先的长篇小说写作客户端：书目、场景、设定、记忆、MOD 都在本机，稿子不出这台机器。

**不含任何稿件、设定、API 密钥或本地数据库** —— 克隆下来就是一个干净的客户端，第一次启动会新建空库。

这一版是隔离版：只带一个文风 MOD 和三段范例。

## 能做什么

### 全局 MOD 库

MOD 是「一段可以单独开关的写作规矩」。默认随书存，写第二本书要重新配一遍；所以另有一个跨书的全局库：

- `mods` 表里用保留的 `projectId = '__global__'` 存全局条目，并建一行隐藏的宿主项目满足外键（迁移 v11）
- 书架、回收站、`listProjects` 三处查询都过滤掉这行，它不会出现在界面上
- MOD 页签顶部多一块「全局库」，每条一个「加入本书」，右上角「全部加入」
- 加入是**复制**，不是引用：改本书那份不影响全局库，反之亦然（按名字去重）

路由：`GET/POST/DELETE /api/global/mods*`、`POST /api/projects/:id/mods/from-global`

涉及文件：`server/app.ts`、`server/db/schema.ts`、`server/db/repo.ts`、`renderer/mods.tsx`、`renderer/App.tsx`

### 正文里的折叠卡片

状态卡、记忆表这类内容有几屏长，摊在正文里会把故事切两半。正文渲染时会识别三种写法，折叠成一行标题（点开才展开）：

```
<details><summary>标题</summary>内容</details>    外部平台的原生格式，可以直接粘
:::card 标题 … :::                              纯文本简写
◆ 字段：值  连续几行                             字段式，合成一张「信息区」卡
◆ 标题 + 后续几行                               标题式，单独一张卡
```

卡片按标题关键词上色加图标（选项蓝、状态粉、记忆绿、信息金），用原生 `<details>` 实现，没有引入 markdown 库。

涉及文件：`renderer/ui.tsx`（`parseProse` / `foldDiamondBlocks` / `ProseCard`）、`renderer/styles.css`

### 模型拒绝检测

模型有时不写正文，而是回一段「I cannot fulfill…」或「这个我没法写」。这段要是被当成正文落库，看起来就像写崩了。

生成完先扫一遍：文本短（< 1200 字）且开头命中拒绝句式时，判为拒绝，**不落库**，改为推一个 `refusal` 事件，界面提示换 provider 或改概要。

```
I cannot / can't / won't fulfill|assist|provide|generate|write…
as an AI / as a language model
violates safety|usage|content policy
抱歉，我无法… / 无法提供|生成|创作…内容
没法写|不做这个 / 能换的方向
```

长文里的「抱歉」是角色台词，不会误判（有字数门槛）。

涉及文件：`server/services/generate.ts`（`detectRefusal`）、`shared/events.ts`、`renderer/App.tsx`

### 基底提示词可整段替换

系统提示的 `base` 段默认是五行（"你在写一部长篇小说正文…"）。设置里多了一项「基底提示词」，按书生效：

- 留空 → 用默认那五行
- 填了 → **整段替换** `base`，接管 system 段的结构
- 支持 `{{pov}}` 变量

用来换掉宿主约束、调整生成纪律，而不用改代码。

涉及文件：`shared/settings.ts`（`writing.base`）、`shared/types.ts`（`PipelineContext.baseOverride`）、`core/pipeline/compose.ts`、`server/services/context.ts`

### 大纲

左栏「＋ 大纲」：写一句思路，选章数（3–40）和结构（三幕 / 起承转合 / 自由），AI 扩成「一句话卖点 / 主要人物 / 分章表 / 伏笔」。结果是可编辑的，保存后作为大纲资料（`kind='outline'`）进入上下文；没配模型时会回一份空骨架，照着填也能用。

### 世界书

左栏「世界书」，两页：

- **设定文档**：上传 docx / txt / md，或直接手写（标题 + 正文，带草稿）；每份整段进入生成上下文（上限 8000 字），适合世界观、年表、人物小传。
- **设定条目**：右栏「设定」里那套按关键词命中的结构化条目，这里给目录与新建 / 编辑入口。

### 背景图

设置 → 界面 → 背景。六款内置（网点纸 / 原稿方格 / 青海波 / 水彩 / 樱吹雪 / 夜航），都是仓库里的 SVG，不占体积、不联网。

- 背景只铺在卡片之间的空隙里，正文卡片始终是白底黑边；浓度可调（10–100%），默认 70%
- 深色背景会自动把画布上没装在卡片里的那几行字换成浅色——靠量图的平均亮度判断，上传的图也一样
- 可以「全局」设一份，也可以「这本书」单独覆盖（设置面板右上角切换作用域）
- 上传的图片存在 `<数据目录>/backgrounds/`，跟着作品库一起搬；只收 png / jpg / webp，超过 2560 宽会先缩小

加一款内置背景：把 SVG 放进 `src/renderer/assets/backgrounds/`，在 `src/renderer/backgrounds.tsx` 的 `BG_PRESETS` 里登记一行。

## 附带的示例

```
mods/      一个纯文风模块（约 420 token）
examples/  三段用它单独生成的结果
```

文风模块只影响「怎么写」，不涉及题材或尺度，可直接导入轻文AI 试用。

## 图标

图标是"角色 + 名字"两层合出来的：

```
build/icon-character.png      角色原图（出图模型画的，不带字）
build/icon-art.html           排版稿：角色铺满，底部压「轻文AI」
build/icon-source.png         渲染结果（带名字），exe、窗口、网页图标用
build/icon-mark-source.png    渲染结果（只有角色），界面顶栏与书架的小标用
```

出图模型写中文十个有八个缺笔少画，所以名字用系统的微软雅黑排上去，不让模型写。

改图标：

```bash
# 1 角色换了：先把新图的水印抹掉
node scripts/make-icon.mjs --clean build/icon-character.png build/icon-character.png
# 2 重新排版渲染（要 Electron；这个目录里跑不起来的话，换到别的目录跑）
node_modules/electron/dist/electron.exe scripts/render-icon-art.cjs
# 3 切圆角、出多尺寸
node scripts/make-icon.mjs --full
node scripts/make-icon.mjs --full --name=icon-mark --no-ico build/icon-mark-source.png
npm run dist
```

`scripts/make-icon.mjs` 只用 Node 自带的 zlib，不装任何图像库。

## 发布与更新

客户端会静默检查 GitHub Releases；发现比当前版本新，就在右下角浮一张小卡片，点「去下载」打开发布页。现在只做提示，不自动下载替换。

发布一个新版本（需要令牌；令牌只用于这一步）：

```bash
GH_TOKEN=github_pat_... npm run release -- 0.1.1
# 或者 npm run release -- patch|minor|major
# 可选：--notes "说明" / --notes-file notes.md / --draft / --dry-run
```

脚本会：改 `package.json` 版本号 → 构建并打包到 `.tmp/relbuild`（不碰 `release/` 里你在检查的那份）→ 建 `v<版本>` 的 Release → 上传 `QingwenAI-<版本>.exe` 和 `latest.json`（版本、sha256、大小、说明）。
版本号的提交与源码推送由你自己决定，脚本不动 git。

## 跑起来

```bash
npm install
npm run dev        # 引擎 5300 + 前端 5301
npm run build      # 构建渲染层与主进程
npm run dist       # 打包 portable exe（复用本地 electron，不联网下载）
npm test           # 602 个测试
```

数据目录默认在用户目录下，第一次启动会建库。

## 不包含什么

| 排除 | 原因 |
| --- | --- |
| 任何稿件、章节、设定、记忆 | 个人创作内容 |
| SQLite 数据库 | 含上述内容 |
| API 密钥 / `secrets.json` | 凭据 |
| `node_modules` / `dist` / `release` | 构建产物，`npm install` 可重建 |
| `.verify` / `.tmp` / `preview` | 开发临时目录 |

## 许可

作者尚未选定许可。