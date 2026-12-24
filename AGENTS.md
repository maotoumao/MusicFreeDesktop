# MusicFree 桌面端开发规则

本文件是 AI 代理（Claude Code、Codex、Copilot 等）与维护者共用的唯一规则源。`CLAUDE.md` 只指向这里，`.github/prompts/`、`CONTRIBUTING.md` 不另写规则。

## 项目背景

- **插件化音乐播放器**的桌面端：Electron + React 19 + TypeScript，electron-forge + webpack 打包，包管理用 **pnpm**。播放器不含音源，音源 / 歌词 / 榜单由插件（JS 模块）提供。
- 三个窗口：主窗口、桌面歌词、迷你模式（`src/renderer/{mainWindow,lyricWindow,minimodeWindow}`）。preload 入口两个：`src/preload/main.ts`（主窗口）、`src/preload/auxiliary.ts`（另两个窗口）。
- Win7 版与 macOS 旧版（`darwin-x64-legacy`）单独构建：都用 Electron 22，CI 用同目录的 `X.win7.ts` 覆盖 `X.ts` 后再打包。改有 `.win7.ts` 孪生文件的模块时，两个文件一起看。

## 工作方式

- **先问再做**的只有这些：改插件协议、IPC 通道 / contextBridge key、数据库表结构、持久化格式与配置 key，新增依赖，调整模块划分。其余直接做，做完说明改了什么。
- **只做需求要的**：不顺手重构、改名、搬文件、修相邻问题。reviewer 的建议超出需求范围时，记录下来交给用户，不自行落实。工作区里与本任务无关的改动视为别人的，不碰。
- **修复只做主路径**，接受的体验损失写进提交说明。只有「崩溃、丢数据、改错文件、数据卡在异常状态」算 blocker；界面暂时陈旧、罕见并发 / 时序问题不算。兼容 / 迁移类修复里，单条数据失败就跳过，不为它加重试和回滚。审查最多 2～3 轮，还收不住就停下来，评估是不是设计太重。
- **交付前**跑 `npx tsc --noEmit` 和 `pnpm lint`，0 error 再提审或提交（格式由提交钩子的 prettier 处理）。改了 `scripts/release/` 再跑 `node --test 'scripts/release/test/*.test.mjs'`。`src/` 没有自动化测试，没有实际运行验证过的改动要在交付说明里写明。

## 架构

- **进程分层**：`src/main`（主进程）、`src/preload`、`src/renderer`，之间只走 IPC。渲染进程不开 `nodeIntegration`，主进程能力一律经 preload 的 `contextBridge` 暴露。
- **`src/infra/<mod>/`** 是跨进程的基础模块，内部按进程分层：`main` · `preload` · `renderer` · `common`。
    - 一层只有一个文件就叫 `main.ts` / `preload.ts` / `renderer.ts`；有多个文件就建同名目录（先例 `pluginManager/main/`、`pluginManager/renderer/`、`themepack/preload/`）。模块根目录不平铺别的文件。
    - `common/` 只放跨进程共享的契约：IPC 通道与 contextBridge key（`common/constant.ts`）、两个以上进程都用的纯函数（先例 `shortCut/common/accelerator.ts`）。只有一个进程用的代码放该进程的目录。
    - 模块之间的依赖经 `setup()` 注入，装配在 `src/main/index.ts` 的 `bootstrapInfra` 和 `src/renderer/bootstrap/`。对外类型放 `src/types/infra/<mod>/`（别名 `@appTypes/*`）。
- **`src/main/core/`**：主进程的应用级功能（窗口、托盘、深链、代理）。单文件直接放，多文件的功能建目录（先例 `appTray/`、`polyfills/`）。
- **`src/renderer/bootstrap/`**：各窗口的启动装配，以及应用级设置到界面的绑定。这类绑定不塞进不相关的 infra 模块，也不放 `mainWindow/core`。
- **`src/renderer/mainWindow/core/`**：主窗口的业务逻辑（`trackPlayer/`、`commandHandlers.ts` 等）。
- **界面**：`mainWindow/components/ui`（通用组件）、`components/business`（带业务的组件）、`components/layout`、`pages/<Name>Page/`（页面私有的 `components/`、`hooks/`、`store.ts` 放页面目录里）。多个窗口共用的渲染层代码放 `src/renderer/common/`。
- **`src/common/`**：跨进程共享的纯函数与常量。
- 状态管理用 Jotai。跨目录引用走别名（`@infra/*`、`@main/*`、`@renderer/*`、`@common/*`、`@appTypes/*`）。

## 代码组织

- **兼容与迁移独立成模块**：每项旧版兼容或一次性迁移放进自己的 `legacy*` 文件，位置按上面的规则落在所属模块、所属进程的目录里；业务主类（如 `PlaylistManager`）里最多留一行调用（先例 `mainWindow/core/legacyMigration.ts`，由 `bootstrap/postBootstrap.ts` 调用）。一次性迁移用完成标记兜住，不留常驻的双轨逻辑。
- **单文件 ≤ 600 行**（eslint `max-lines` 强制）。已超过的旧文件在 `eslint.config.mjs` 的豁免名单里，名单只减不增，改它们时净增量压到一两行调用，不顺手拆。
- 小模块先归一个文件，别拆成 enums / types / index 碎文件；出现独立接缝或接近 600 行时再拆成目录。

## 插件

- 插件必须是**标准 CommonJS** 模块（`module.exports`），不为非标准写法开口子。插件只在隔离的运行时里执行：隐藏的沙箱窗口开 Worker，常驻最多 4 个，几个插件合用一个；`require` 只放行白名单模块。插件给的元数据、返回值、请求都不可信。
- 兼容旧插件：能运行时回退就不扫插件源码；兼容分支集中在手机仓库 `src/pluginRuntime/` 的前导里，主流程不感知。
- `infra/pluginHost/` 是运行时的宿主，`infra/pluginManager/main/` 经 `pluginRuntime.ts` 调用它。运行时行为与手机端一致：`res/pluginRuntime/`、`main/{protocol,wire,storage,jsonBytes}.ts`、`main/host/` 由 `node scripts/sync-plugin-runtime.mjs <手机仓库>` 从手机仓库拷来，要改就改那边再同步（`--check` 核对）；`main/http/` 的规则改动要两端一起改（手机端在 Android 的 `pluginrt/` 和 iOS 的 `pluginRuntime/`）。
- 插件协议字段是对外契约，不改名、不改含义。IPC 通道名、数据库字段、配置 key 同样不随手改名。

## 样式与文案

- 写样式前先读 `.agents/skills/css-naming/SKILL.md`：全局 SCSS + BEM，不用 CSS Modules；颜色、间距、圆角用 `src/renderer/bootstrap/global.scss` 里的 CSS 变量，不硬编码。
- 动文案前先读 `.agents/skills/i18n-key-design/SKILL.md`。文案在 `res/lang/{zh-CN,zh-TW,en-US}.json`，三语同步改。
- 文案要简略，弹窗正文一两句说清后果，不罗列实现细节。

## Changelog

根目录 `CHANGELOG.md`，Keep a Changelog + 语义化版本，每个版本先中文小节、后英文小节，两边条目一一对应。英文可选：正式版缺英文时发版只提示，英文界面的更新弹窗回退显示中文。除「开发者」外，各小节的条目都会显示在 App 的更新弹窗里，读者是普通用户，在手机和电脑上逐条扫读。

- **小节**：中文 「新增 / 变更 / 修复 / 移除 / 安全 / 弃用 / 破坏性变更 / 开发者」，英文 `Added / Changed / Fixed / Removed / Security / Deprecated / Breaking Changes / Developers`。发布脚本按标题区分语言，并给弹窗里的每条加类型前缀：新增 →【新增】、变更 →【优化】、修复 →【修复】，英文为 `[New]` / `[Improved]` / `[Fixed]`；写成别的标题会被漏掉或不带前缀。条目里不要自己写【】。
- **用户条目**：沿用 0.x 版本更新日志的口吻（`git log -p -- release/version.json` 可以看到全部旧版），像作者本人在说话，朴素口语，一条只说一件事：
  - 新增：「支持……」「新增……」，要插件配合的在句末注明「（需要插件支持）」。
  - 变更：「优化了……」「调整……」，写用户能感受到的变化。
  - 修复：「修复……的问题」，写用户碰到的现象，不写改完以后怎样、怎么修的。

  中文正文不超过 40 字，英文不超过 100 个字符（不含前缀，超了发版会提示）。不写原因分析、实现细节、操作步骤，不写函数名、字段名、文件路径。开头与所在小节前缀相同的词（修复下的「修复（了）」、新增下的「新增（了）」、变更下的「优化（了）」）由发布脚本换成【】前缀，弹窗里不会重复，40 字按换完后的正文算；「了」会一起去掉，所以「新增了解……」这类要写成「新增：了解……」。英文条目不以 Add / Improve / Fix / Remove 开头，直接写功能或问题（前缀已经说明了类型）。issue 号写在句末括号里，发布脚本会从弹窗里去掉。
  - 好：`- 修复浅色主题下提示文字看不清的问题` → 弹窗显示「【修复】浅色主题下提示文字看不清的问题」
  - 不好：`- 修复主题相关的问题：浅色主题下列表底部提示和空状态文字看不清；旧版主题包的配色不生效（现在会生效，并在主题页标上「旧版主题」，Win7 版与 macOS 旧版除外）；……`（一条塞多件事，应拆成几条短句）
- **开发者条目**：只影响开发者的变更（打包 / 构建链路、CI 与发版流程、Issue 机器人、插件协议、架构迭代、核心依赖大版本迁移）写进「开发者 / Developers」，只出现在 changelog 和 GitHub Release 页，可以写技术细节。其中让用户感知到好处的（更快、更稳、更省电、支持更多系统），再在「变更」写一条用户视角的条目，只写有实测或代码依据的好处，例如「升级底层架构，启动更快」。一个版本只有开发者条目时，弹窗不显示更新内容，发版会提示。日常重构、测试、小的依赖升级不记。
- **不重复**：同一个 `## Unreleased` 周期里，后一次提交改动了前一次已记录的内容（再调整、修复刚引入的问题、改回），就改写原条目、只描述最终结果，不追加新条目；修复未发布改动自己引入的问题不单独记。
- **写到哪**：顶部 `## Unreleased`，条目跟对应改动放在同一个提交；已发布的版本节只读。发 beta 时条目仍留在这里，发正式版才归到版本标题下。

## 提交

提交信息用 Conventional Commits（`<type>(<scope>): <description>`），类型表见 `CONTRIBUTING.md`。
