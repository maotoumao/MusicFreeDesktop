# 更新日志 | Changelog

本项目的所有重要变更都会记录在此文件中。

All notable changes to this project will be documented in this file.

格式基于 [Keep a Changelog 1.1.0](https://keepachangelog.com/zh-CN/1.1.0/)，并且本项目遵循[语义化版本](https://semver.org/lang/zh-CN/)。

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

---

## Unreleased

### 新增

- 支持在音效设置里调高音量（[#780](https://github.com/maotoumao/MusicFree/discussions/780)）
- 支持在 Windows 11 任务栏显示歌词和切歌（[#527](https://github.com/maotoumao/MusicFreeDesktop/issues/527)）
- 支持扫描和播放本地 .m4b、.webm、.weba、.mka、.oga 文件

### 变更

- 装的插件多时，MusicFree 启动更快了
- 插件卡死不再拖住整个软件，插件不可用时可以在插件列表里看到原因
- 推荐歌单的「默认」分类单独列出，选了其他分类也能切回来
- 更新插件时，即使版本号没变，只要内容有变化也会更新
- 设置项分组了，找起来更方便
- 扫描本地音乐时，歌曲会陆续出现在列表里，也能查看进度、随时停止（[#532](https://github.com/maotoumao/MusicFreeDesktop/issues/532)）

### 修复

- 修复 macOS 全屏时左上角 Logo 旁边空出一块的问题
- 修复英文界面下，本地歌曲的来源标签仍显示「本地」的问题
- 修复 macOS 桌面歌词的文字外圈有一层灰边和阴影的问题
- 修复下载路径太长时，设置页的按钮被挤出卡片的问题
- 修复有声书等大文件较多时，本地音乐扫描特别慢的问题（[#532](https://github.com/maotoumao/MusicFreeDesktop/issues/532)）
- 修复部分 MP3、M4S 等文件时长显示不对的问题
- 修复同一首歌有两个本地文件时，删除可能删错文件的问题

### 安全

- 插件不能再读写 MusicFree 自身的数据或调用内部功能

### 破坏性变更

- 个别旧插件可能需要更新后才能使用

### 开发者

- 插件改在独立于 App 的 JS 运行时里以严格模式执行。已安装的插件最多分在 4 个运行时里，共用一个运行时的插件仍会共享全局对象。`require` 未知模块时改为抛错，`WebAssembly`、`SharedArrayBuffer` 等不再提供。
- 插件没有变化时，启动直接读取缓存的插件信息，不再逐个执行插件代码。请勿依赖每次启动都会执行模块顶层代码。
- `musicfree/storage` 的值统一按字符串保存，已有的非字符串值会转成 JSON 文本。新增 `storage.session`，实例重建时保留，更新插件或重启软件后清空。两种存储都按插件独立。
- 每个插件各有自己的 axios 实例和 CookieJar。后续请求默认自动带上匹配的 Cookie，自己写了 `Cookie` 请求头时以手写的为准。
- axios 默认超时从 15 秒改为 2 秒。超时和连接被拒绝时统一报 `ERR_NETWORK`，具体原因可从 `cause` 读取。
- `responseType: 'arraybuffer'` 返回 `ArrayBuffer`，不再是 Node 的 `Buffer`。文本响应按 charset 或 BOM 解码，GBK 网页不再乱码。直接调用 `TextDecoder('gbk')` 改为抛出 `RangeError`。
- 插件加载仍限时 10 秒，执行中连续 5 秒无响应会被中断并重建实例。卡死的插件仍可使用，插件列表会显示连续异常次数。
- 单次请求最长 120 秒，响应最大 32 MB，方法返回值按估算最大 16 MB。每个主机最多同时请求 5 个，总并发上限为 64。两端差异和完整变更清单见插件开发文档。
- 没有声明 `supportedSearchType` 的插件，搜歌单时先收到 `"playlist"`，没有歌单结果再收到 `"sheet"`，有效的那个会记到软件退出或插件更新。之前只会收到 `"sheet"`。
- 更新插件（含自动更新）时，内容有变化且版本号不低于已安装的就会更新。之前要求版本号更高。

### Added

- You can now boost the volume in Sound Effects ([#780](https://github.com/maotoumao/MusicFree/discussions/780))
- View lyrics and switch tracks from the Windows 11 taskbar ([#527](https://github.com/maotoumao/MusicFreeDesktop/issues/527))
- You can now scan and play local .m4b, .webm, .weba, .mka and .oga files

### Changed

- MusicFree starts faster when you have lots of plugins installed
- A stalled plugin no longer freezes the app. The plugin list shows why a plugin is unavailable
- Recommended playlists now have a separate Default category you can always switch back to
- Updating a plugin now picks up changed content even if its version number is the same
- Settings are now grouped so you can find what you need more easily
- Songs appear in Local Music as they’re found. You can track progress or stop the scan at any time ([#532](https://github.com/maotoumao/MusicFreeDesktop/issues/532))

### Fixed

- Empty gap to the left of the logo in full screen on macOS
- The source label for local songs still appeared in Chinese when the app was set to English
- Gray outline and shadow around desktop lyrics on macOS
- Buttons in Settings pushed off the card by a long download path
- Scanning local music was very slow with lots of large files like audiobooks ([#532](https://github.com/maotoumao/MusicFreeDesktop/issues/532))
- Incorrect durations for some MP3, M4S and other audio files
- Deleting a song with two local copies could remove the wrong file

### Security

- Plugins can no longer read or change MusicFree’s own data or call its internal functions

### Breaking Changes

- Some older plugins may need an update to work again

### Developers

- Plugins now run in strict mode in JS runtimes separate from the app. Installed plugins share up to four runtimes. Plugins in the same runtime still share a global object. `require` now throws for unknown modules. `WebAssembly`, `SharedArrayBuffer` and several other globals are no longer available.
- Startup reads cached plugin metadata for unchanged plugins without running their code. Plugins should not rely on top-level module code running at every startup.
- `musicfree/storage` now stores all values as strings. Existing non-string values are converted to JSON text. The new `storage.session` survives instance resets and is cleared when the plugin is updated or the app restarts. Both stores are private to each plugin.
- Each plugin has its own axios instance and cookie jar. Subsequent requests include matching cookies by default. An explicit `Cookie` header takes precedence.
- The default axios timeout is now 2 seconds, down from 15. Timeouts and refused connections both produce `ERR_NETWORK`. The underlying error is available in `cause`.
- `responseType: 'arraybuffer'` now returns an `ArrayBuffer` instead of a Node `Buffer`. Text responses are decoded using the charset or BOM, so GBK pages display correctly. Calling `TextDecoder('gbk')` directly now throws a `RangeError`.
- The load timeout remains 10 seconds. A plugin that stops responding for 5 seconds is interrupted and its instance is recreated. Plugins that hang stay enabled, and the plugin list shows how many times in a row they have failed.
- Requests are limited to 120 seconds, responses to 32 MB and method return values to an estimated 16 MB. Up to 5 requests per host and 64 in total can run concurrently. See the plugin development docs for platform differences and the full list of changes.
- When searching playlists, plugins without `supportedSearchType` now receive `"playlist"` first, then `"sheet"` if no playlists come back. Whichever works is remembered until the app quits or the plugin is updated. Previously they only received `"sheet"`.
- Manual and automatic updates now install changed code as long as its version is not lower than the installed one. Previously the version had to be higher.

---

## 1.0.2 - 2026-12-20

### 新增

- 下载管理的已下载列表支持多选，可以批量删除下载记录和本地文件（[#473](https://github.com/maotoumao/MusicFreeDesktop/issues/473)）
- 支持关闭桌面歌词的描边（[#757](https://github.com/maotoumao/MusicFree/issues/757)）
- 新增自研 DSP 音效引擎，从播放设置、播放栏或播放详情页进入
- 支持 10 段均衡器（12 种预设）和 11 种可调的内置音效
- 支持导入、导出音效包，可从文件、链接或拖入窗口导入，也支持 APO 参数
- 支持在 Windows 和 macOS 上双击直接打开音效包
- 新增「播放失败时尝试更换音源」，从其他插件查找相似歌曲（[#470](https://github.com/maotoumao/MusicFreeDesktop/issues/470)）
- 支持在歌曲右键菜单里复制歌名（[#487](https://github.com/maotoumao/MusicFreeDesktop/issues/487)）
- 支持把歌单、专辑或榜单里的歌曲添加到播放列表（[#486](https://github.com/maotoumao/MusicFreeDesktop/issues/486)）
- 支持拖动调整侧栏歌单的顺序（[#490](https://github.com/maotoumao/MusicFreeDesktop/issues/490)）
- 支持在播放详情页查看歌曲评论（需要插件支持）（[#505](https://github.com/maotoumao/MusicFreeDesktop/discussions/505)）

### 变更

- 更新说明在条目左侧显示分类标签，条目间距也加大了。
- 调整了音译歌词按钮的图标
- 调整了下一首播放、添加到歌单、移除等操作的图标
- 优化了 macOS 菜单栏图标，跟随系统的浅色和深色外观（[#496](https://github.com/maotoumao/MusicFreeDesktop/issues/496)）
- macOS 主窗口改用左上角的系统红绿灯按钮，绿灯可进入全屏
- macOS 上关闭主窗口只会将其隐藏，不再提供「关闭按钮行为」设置
- Linux 上窗口按钮的数量和左右位置跟随桌面环境设置
- 播放详情页的按钮集中到了底部，顺序和主窗口的播放栏一致
- 优化了设置页布局，大窗口下文字和开关离得更近，说明文字也能换行了
- 启动后会在后台清理本地文件已被删除的下载记录
- 重新设计了 Windows 安装界面（Win7/8 版除外）

### 修复

- 修复 Linux Wayland 下桌面歌词和迷你模式窗口无法移动、置顶不生效的问题
- 修复使用旧版主题时，桌面歌词背景被主题壁纸铺满的问题（[#488](https://github.com/maotoumao/MusicFreeDesktop/issues/488)）
- 修复排行榜和热门歌单从详情页返回后跳回第一个插件的问题（[#491](https://github.com/maotoumao/MusicFreeDesktop/issues/491)）
- 修复 Windows 安装版点击插件安装链接没有反应的问题
- 修复安全问题：Win7 版和 macOS 旧版的动态主题可以访问本机文件
- 修复 macOS 上启动时弹出报错的问题（[#499](https://github.com/maotoumao/MusicFreeDesktop/issues/499)）
- 修复断点续传的下载可能保存成损坏文件的问题（[#501](https://github.com/maotoumao/MusicFreeDesktop/issues/501)）
- 修复部分已下载歌曲播放失败时直接跳到下一首的问题
- 修复部分歌曲下载后无法播放的问题

### 开发者

- 补全类型前缀并去重，应用内说明不再带末尾 issue 号。
- 新增「开发者」小节，仅入更新日志和 Release，不进弹窗；纯开发者版可发版。
- 发布时对超过中文 40 字或英文 100 字符的条目发出非阻塞警告。
- 新增自研 DSP 音效引擎，桌面端随包提供预编译 WebAssembly；音效包 `.mfeffect` 为 ZIP，内含 `manifest.json` 和 WAV 文件。
- 插件协议与 Android 对齐：`MediaSource` 新增可选字段 `loudness`（积分响度 LUFS，接收 −70～0）和 `peak`（峰值 dBFS，接收 −60～+6），越界或非有限数按未知处理，目前只校验并随播放和下载的解析结果透传；补齐 `size` / `maxAge` 字段，`getMediaSource` 结果按协议字段规整、保留插件直接返回的 `userAgent`；支持歌曲内嵌音源 `source[quality]`；播放解析按 `maxAge` 缓存 URL（没给时回退插件级 `cacheControl`，默认 10 分钟）；取源加单次 10 秒、整次 20 秒超时，下载只选 http(s) 直链。
- 官网的更新日志页改为构建时读取本仓库 changelog；master 上的 changelog 有变化或发布正式版后，自动通知官网重新部署，正式版还会把插件文档里本端的「待发布」标注换成版本号。
- 手动运行 Build Desktop 时支持只构建一个平台自测，发布仍需全平台构建。
- Windows 安装包改用 Inno Setup 7.1.1 编译：CI 通过本地组合操作 `.github/actions/setup-inno` 下载官方安装程序并校验 SHA-256，繁体中文改用官方翻译，「添加或删除程序」里的名称改为「MusicFree 版本号」。新安装界面是无边框自绘窗口（`release/windows/installer`），位图按 100%～200% 五档缩放预渲染，源文件为 `assets.html`；Win7/8 版用 `/DLegacyWizard` 编译，保留原生向导。

### Added

- The downloaded list in Downloads supports multi-select, to remove records or local files in bulk ([#473](https://github.com/maotoumao/MusicFreeDesktop/issues/473)).
- Desktop lyrics stroke can now be turned off ([#757](https://github.com/maotoumao/MusicFree/issues/757)).
- In-house DSP sound effect engine, from Playback settings, the player bar or the player details page.
- 10-band EQ with 12 presets, plus 11 adjustable built-in effects.
- Export effect packs, import them via file, link or drag and drop, and import Equalizer APO files.
- Double-click effect packs to open them in MusicFree on Windows and macOS.
- “Try another source when playback fails” looks for a similar song from other plugins ([#470](https://github.com/maotoumao/MusicFreeDesktop/issues/470)).
- Song titles can be copied from the song's right-click menu ([#487](https://github.com/maotoumao/MusicFreeDesktop/issues/487)).
- Songs from playlists, albums, and charts can be added to the play queue ([#486](https://github.com/maotoumao/MusicFreeDesktop/issues/486)).
- Sidebar playlists can be reordered by dragging ([#490](https://github.com/maotoumao/MusicFreeDesktop/issues/490)).
- Song comments in the player details page (requires plugin support) ([#505](https://github.com/maotoumao/MusicFreeDesktop/discussions/505)).

### Changed

- Update notes show category tags on the left and leave more space between entries.
- New icon for the romanization lyrics button
- New icons for play next, add to playlist and remove actions
- The macOS menu bar icon now follows the light and dark system appearance ([#496](https://github.com/maotoumao/MusicFreeDesktop/issues/496)).
- The main window now uses macOS traffic light buttons, including the green full-screen button.
- On macOS, closing the main window now always hides it. The close button setting is gone.
- On Linux, the number and position of window buttons now follow your desktop settings.
- Controls on the player details page now sit at the bottom in the same order as on the player bar.
- Settings labels and switches sit closer together in wide windows, and descriptions can wrap.
- Download records for deleted files are cleaned up in the background after launch.
- A redesigned Windows installer (except the Windows 7/8 build).

### Fixed

- Desktop lyrics and mini mode windows could not be moved or kept on top on Linux Wayland.
- With older themes, the desktop lyrics background was covered by the theme wallpaper ([#488](https://github.com/maotoumao/MusicFreeDesktop/issues/488)).
- Going back from a detail page in Top Charts or Popular Playlists jumped to the first plugin tab ([#491](https://github.com/maotoumao/MusicFreeDesktop/issues/491)).
- On the Windows installed version, plugin install links did nothing when clicked.
- Security issue: dynamic themes could access local files on the Win7 and legacy macOS builds.
- On macOS, an error message appeared at launch ([#499](https://github.com/maotoumao/MusicFreeDesktop/issues/499)).
- Resumed downloads could be saved as corrupted files ([#501](https://github.com/maotoumao/MusicFreeDesktop/issues/501)).
- Some downloaded songs skipped to the next track when local playback failed.
- Some downloaded songs couldn't be played.

### Developers

- Tag every entry, dedupe type words, and drop trailing issue refs from in-app notes.
- Add Developers section: changelog and GitHub Release only, not app dialog; dev-only releases work.
- Warn without blocking release when entries exceed 40 Chinese or 100 English characters.
- The in-house DSP engine ships as prebuilt WebAssembly. `.mfeffect` packs are ZIPs with `manifest.json` and WAV files.
- Plugin protocol aligned with Android: `MediaSource` gains optional `loudness` (integrated LUFS, accepted −70 to 0) and `peak` (dBFS, accepted −60 to +6); out-of-range or non-finite values count as unknown, and for now they are only validated and carried through playback and download sources. Also adds `size` / `maxAge`, normalizes `getMediaSource` results to the protocol fields while keeping a plugin-supplied `userAgent`, supports embedded `source[quality]` on music items, and caches playback URLs by `maxAge` (falling back to the plugin-level `cacheControl`, 10 minutes by default). Source resolving now times out at 10 s per call and 20 s overall, and downloads only pick http(s) direct links.
- The website changelog page is now built from this repo's changelog. Changelog changes on master and stable releases notify the site to redeploy; a stable release also turns this platform's "unreleased" badges in the plugin docs into the version number.
- Manual Build Desktop runs can target a single platform for testing. Releases still require all platforms.
- Windows installers are now built with Inno Setup 7.1.1. CI uses the local composite action `.github/actions/setup-inno` to download the official installer and verify its SHA-256. Traditional Chinese uses the official translation, and the Add/Remove Programs entry is now named "MusicFree <version>". The new installer UI is a borderless custom-drawn window (`release/windows/installer`) with bitmaps pre-rendered at five scales from 100% to 200% from `assets.html`; the Windows 7/8 build compiles with `/DLegacyWizard` and keeps the native wizard.

---

## 1.0.1 - 2026-12-06

### 新增

- 全屏播放器的歌词面板和桌面歌词窗口支持逐字高亮。桌面歌词新增「未播放颜色」，可单独设置当前行中尚未唱到的文字颜色，默认为白色（40% 不透明度）。
- 插件提供音译时，可显示在原文上方，默认关闭；全屏播放器和桌面歌词各有独立开关。
- 伴唱（和声）行仅在全屏歌词面板显示，字更小、颜色更淡。
- 安装本地插件和添加扫描文件夹支持多选，也可以一次拖入多个插件文件，安装结果汇总在一条提示中。
- 下载页「已完成」支持按列排序；歌单（每个歌单分别）和「已完成」会记住排序方式，「#」列可以倒序。
- 设置 → 常规新增「减少视觉特效」，关闭背景模糊（毛玻璃）以降低 GPU 负载。
- 新增 macOS 旧版安装包（`darwin-x64-legacy.dmg`），支持 macOS 10.13～12；正式包需要 macOS 13 及以上（[#466](https://github.com/maotoumao/MusicFreeDesktop/issues/466)）。

### 变更

- 插件协议新增结构化歌词字段。插件可通过 env.capabilities.structuredLyric 判断客户端是否支持结构化歌词。
- 输入版本号后，可一键整理更新日志、更新项目版本号，并构建和发布新版本。
- 桌面版构建达到 60 分钟时会自动停止。
- 更新提示弹窗按界面语言显示更新说明：中文界面显示中文，其他语言界面显示英文。该版本没有英文说明时，显示中文。

### 修复

- 修复部分为旧版编写的插件无法加载或运行出错的问题。
- 修复从 0.x 升级后插件的排序和用户变量丢失的问题。
- 修复更新插件或覆盖安装同一插件后，插件的排序、用户变量和保存的数据丢失的问题。
- 修复代理主机一栏填写完整网址（旧版写法）时代理不生效的问题；代理设置无效时改为直连，不再启动出错。
- 修复切换音质时插件拿不到音源就切换失败的问题：已下载的文件比正在播放的音质更高时，改为播放该文件并显示其实际音质。
- 修复从旧版迁移的歌单把最早加入的歌曲排在前面的问题；已在 1.0.0 迁移过、且能确认没有调整过顺序的歌单，会在启动时自动修正一次。
- 修复读取旧版数据失败时迁移仍被标记为已完成、之后无法再迁移的问题；现在会在下次启动时重试。
- 修复主题相关的问题：浅色主题下列表底部提示和空状态文字看不清；旧版主题包的配色不生效（现在会生效，并在主题页标上「旧版主题」，Win7 版与 macOS 旧版除外）；只改了样式文件的主题重启后仍显示旧样式；动态背景主题卡顿、GPU 占用高（现在会自动关闭毛玻璃效果，[#465](https://github.com/maotoumao/MusicFreeDesktop/issues/465)）；快速切换主题时残留上一个主题的动态背景，以及动态背景文件缺失时启动白屏。
- 修复插件一直未返回歌词时无法尝试其他歌词来源，以及从播放列表切歌时未用歌曲自带的歌词链接兜底的问题。现在每次向插件获取歌词最多等待 10 秒，超时后会继续尝试其他可用来源。
- 修复 Windows 7 版无法加载依赖 `cheerio` 的插件的问题。新增的 macOS 旧版也支持加载这类插件。

### Added

- Word-by-word lyric highlighting in the fullscreen player's lyrics panel and the desktop lyrics window. The desktop lyrics window adds an "Unsung lyrics color" setting for the unsung text in the current line, with white at 40% opacity by default.
- Romanization from plugins can be shown above the original lyrics; off by default, with separate toggles for the fullscreen player and desktop lyrics.
- Backing vocal lines appear only in the fullscreen lyrics panel, in smaller, lighter text.
- Installing local plugins and adding scan folders now support multiple selection, and several plugin files can be dropped at once, with the results summarized in one message.
- The Completed tab on the Downloads page can be sorted by column; playlists (each on its own) and the Completed tab remember their sort, and the # column can be reversed.
- Add "Reduce visual effects" under Settings → General, which turns off background blur (frosted glass) to reduce GPU load.
- Add a legacy macOS package (`darwin-x64-legacy.dmg`) for macOS 10.13 – 12; the regular packages need macOS 13 or later ([#466](https://github.com/maotoumao/MusicFreeDesktop/issues/466)).

### Changed

- Add structured lyric fields to the plugin protocol. Plugins can check client support with env.capabilities.structuredLyric.
- Enter a version number to update the changelog and project version, then build and publish the release, all in one step.
- Desktop builds now time out after 60 minutes.
- The update prompt now shows release notes in Chinese when the interface is set to Chinese, and in English for all other languages. If a release has no English notes, the prompt shows the Chinese notes.

### Fixed

- Fix some plugins written for older versions failing to load or run.
- Fix plugin order and user variables being lost after upgrading from 0.x.
- Fix a plugin's order, user variables and saved data being lost after updating it or installing over it.
- Fix the proxy not working when the host field contains a full URL (as older versions allowed); invalid proxy settings now fall back to a direct connection instead of causing an error at startup.
- Fix switching quality failing when the plugin returns no source; if a downloaded copy has a higher quality than what is playing, it is played instead and its actual quality is shown.
- Fix playlists migrated from older versions listing the earliest-added songs first; playlists already migrated in 1.0.0 are corrected once at startup when their order can be confirmed as untouched.
- Fix migration being marked as done when the old data could not be read, so it was never retried; it now retries at the next startup.
- Fix several theme issues: list footer hints and empty-state text being hard to read on light themes; colors from older theme packs not applying (they now apply and are marked "Legacy" on the theme page, except on the Win7 and legacy macOS builds); a theme still showing old styles after restart when only its stylesheet changed; stutter and high GPU usage with animated-background themes (frosted-glass effects are now turned off for them, [#465](https://github.com/maotoumao/MusicFreeDesktop/issues/465)); and the previous theme's animated background staying after switching themes quickly, or a blank window at startup when an animated background file is missing.
- Fix stalled plugin requests blocking other lyrics sources, and use the track’s own lyrics URL as a fallback when switching tracks from a playlist. Each plugin lyrics request now waits up to 10 seconds before trying other available sources.
- Fix an issue that prevented plugins that depend on `cheerio` from loading on Windows 7. These plugins can also load in the new legacy macOS build.

---

## 1.0.0 - 2026-12-02

### 新增

- 支持手机端新版插件协议的歌单命名：插件实现 getPlaylistInfo、importPlaylist、getRecommendPlaylistTags、getRecommendPlaylistsByTag 或声明搜索类型 playlist 时也能正常使用；只实现旧名称的插件行为不变。
- 下载设置新增「下载间隔」与「随机抖动」：可设置两次下载任务启动之间的最小间隔（秒），并在其基础上叠加随机浮动，默认关闭。
- 引入 Issue / PR 治理工作流：长期无活动的 Issue 会被自动标记 `stale` 并关闭；本项目暂不接受 Pull Request，收到的 PR 会附上说明后自动关闭。
- 本地音乐列表会记住上次的排序方式，重新进入后保持。
- 桌面歌词支持显示翻译（歌曲有翻译时显示在原文下方），可在桌面歌词工具栏或设置中开关。
- 设置新增「开机自启」（Windows、macOS）：开机后自动启动并收起到系统托盘。
- 新增默认应用内快捷键：空格播放 / 暂停，Ctrl（macOS 为 Cmd）+ ← / → 切换上一首 / 下一首；只对从未修改过快捷键的用户生效，在输入框中，或用键盘（Tab）把焦点移到按钮等控件上时，空格仍交给控件。
- 插件管理新增「全部卸载」，一次卸载所有已安装插件（内置本地插件除外）。
- 无障碍：播放进度、音量、倍速支持键盘操作（Tab 聚焦后用方向键、PageUp / PageDown、Home / End 调节），读屏软件可朗读当前值。
- 歌词页（全屏播放）新增窗口最小化 / 最大化 / 关闭按钮。
- 下载设置新增「文件名格式」，可选「歌手 - 标题」「标题 - 歌手」「标题」「歌手 - 专辑 - 标题」。
- 把音频文件或文件夹拖进窗口即可插入播放队列并播放（此前拖入文件会让整个窗口变成浏览器播放页）。
- 支持从系统「打开方式」用 MusicFree 打开音频文件并直接播放（安装后出现在打开方式列表中，不会改变默认播放器）。
- 桌面歌词工具栏新增「水平居中」，一键把歌词窗口移到所在屏幕的水平中央（保持高度位置）。
- 桌面歌词新增「双行显示」：当前句与下一句交替显示在上下两行（可在桌面歌词工具栏或设置中开关）；单行模式下长歌词的滚动速度改为按实际时长计算。
- 本地音乐与已下载列表新增「音质」列：本地文件显示编码参数（如 FLAC 24bit/96kHz、MP3 320kbps），已下载歌曲显示下载音质；可在设置的「隐藏列」中关闭。升级后首次扫描会为已有本地歌曲补齐参数，不影响已修改过的标签。
- 本地歌曲右键菜单新增「歌曲信息」，查看标签、文件路径与大小、编码、码率、采样率、位深和声道。
- 新增 Linux ARM64 安装包（deb、rpm），可用于树莓派等 ARM 设备。
- 下载完成后把歌曲的标题、歌手、专辑和封面写入文件标签（MP3、FLAC、M4A、OGG、Opus、WAV、WMA 等），其他播放器和手机也能显示歌曲信息；Win7 版不写入。
- 本地音乐「编辑歌曲信息」现在可以把修改写入 FLAC、M4A、OGG、Opus、WAV、WMA 等格式的文件标签（此前只支持 MP3，其他格式只改数据库）；Win7 版仍只保存到数据库。

### 变更

- 通知提示（toast）重新设计：改为随主题配色的浮层，用图标颜色区分成功、提示、警告和失败；操作按钮移到右侧；关闭时有退场动画；鼠标悬停或键盘焦点在提示上时暂停自动关闭；相同内容不再重复堆叠；读屏软件会朗读提示。
- Electron 升级到 45。macOS 版最低需要 macOS 13 Ventura（不再支持 macOS 12）。
- 文件选择 / 保存对话框在本次运行中从上次选择的目录打开；启动后第一次打开时默认位于「下载」文件夹。
- 应用图标换成与手机版一致的新图标，并补齐高分辨率尺寸，在 Retina 屏和 Windows 大图标下不再模糊。
- Linux 安装包（deb、rpm）在应用菜单中显示 MusicFree 图标并归入「影音」分类，名称和说明支持中文；rpm 版也能关联音频文件和 musicfree:// 链接。
- macOS 安装镜像（DMG）换成 MusicFree 的背景、提示文字和卷图标，不再显示 Electron 的默认样式。
- Windows 安装程序使用 MusicFree 的向导配图，新增繁体中文界面；系统语言能匹配时不再先弹出语言选择框。
- 备份文件会记录本机的安装标识。恢复时，来自其他电脑或手机的本地歌曲会被跳过并提示数量；没有标识的旧备份按文件在本机是否存在判断。
- 安装包去掉了运行时用不到的文件（macOS 和 Linux 版不再带 Windows 专用的图片处理库，各平台都不再带 SQLite 源码），macOS 版安装后约小 29 MB。

### 修复

- 修复插件返回的歌单或专辑信息带有不同的平台或 ID 时，歌单详情或专辑详情翻到第二页一直处于加载中的问题。
- 修复删除正在查看的歌单后，页面停留在已删除歌单的空白页的问题；现在会回到「我喜欢」。
- 修复恢复备份时，只要有一首歌的信息不完整（如缺标题、歌手不是文字）就整体失败并提示「SQLite3 can only bind ...」的问题；现在缺少平台或 ID 的歌曲会被跳过，其余字段不合法时新歌曲按空值恢复、库里已有的歌曲保留原有信息；歌单结构损坏的备份会整体拒绝，不会在覆盖恢复时清空现有歌单 ([#393](https://github.com/maotoumao/MusicFreeDesktop/issues/393))。
- 修复 Windows 上显示缩放不是 100% 时，拖动桌面歌词或迷你模式窗口会一顿一顿、跟不上鼠标，缩放较高时甚至被甩出屏幕的问题。
- 修复安全问题：插件或主题包提供的链接可以用 file: 等协议打开本机文件或程序；现在外部链接只允许 http(s) 和邮件链接，「打开下载目录」只会打开文件夹。
- 修复安全问题：网页或其他应用通过 musicfree://install 链接可以不经确认直接安装插件（包括本机文件）；现在只接受 http(s) 地址（网络上的插件列表也只安装其中的网络地址），并会先弹框列出来源地址，确认后才安装。
- 修复安全问题：页面中运行的脚本可以创建带完整 Node 能力的 Worker、使用 webview 标签；现在各窗口的页面只能通过预加载暴露的接口访问系统能力。
- 修复动态主题包配置的模糊占位图（blurHash）从不显示的问题：切换或启动时，背景加载完成前会先显示与背景相近的模糊色块。
- 修复备份文件过大的问题：本地歌曲内嵌的封面图片不再写入备份（播放时仍会从文件读取），在线歌曲不受影响。
- 修复备份时漏掉部分歌曲的问题：歌单里缺少完整数据的歌（例如从「本地音乐」页加入、库里没有完整数据的已下载歌曲）不再被跳过，改为按歌名、歌手等展示信息导出。
- 修复部分在线音源（WebDAV 等需附加请求头的插件音源）播放时，歌曲未播完就跳到下一首、长时间播放后卡死或无限跳歌的问题。
- 修复 Windows 上本地媒体代理端口落在系统保留端口段（常见于装有 WSL2、Hyper-V 或 Docker 的机器）时无法启动，导致需附加请求头的音源播完不切歌、切歌后无声的问题。
- 修复切歌或停止播放后，上一首仍在加载的音源晚到时被挂到当前歌曲上，或误报播放错误导致跳歌的问题。
- 修复本地媒体代理不可用、改为直接下载音源时，切歌后一直不出声，以及续播、切换音质后进度回到开头的问题。
- 修复音源加载失败（或启动时恢复上次歌曲失败）后，再点播放没有任何反应、只能切歌或重启的问题。
- 修复无法恢复手机端新版（1.0 起）导出到文件或 WebDAV 的备份、提示「不支持的备份文件格式」的问题；恢复时会跳过手机上的本地歌曲。
- 修复扫描目录（或其子目录）暂时无法访问时（如移动硬盘未连接、网络盘断开、无权限），重新扫描会把该目录下的本地歌曲从库中全部删除的问题。
- 修复全局快捷键绑定方向键、空格、加号或多媒体音量 / 切歌键时始终注册失败的问题（已保存的绑定无需重新设置）。
- 修复「默认播放音质」设置不生效的问题：新歌曲改为按该设置请求音质，不再沿用上一首的实际音质，也不会在播放出错后被改回标准音质（重启后同样生效）。
- 修复插件在线更新因网络错误或下载内容无法解析而失败时，仍提示「已是最新版本」的问题。
- 修复下载的 FLAC 等无损或非 MP3 格式文件被保存为 .mp3 扩展名的问题：扩展名改为按文件内容识别。
- 修复歌曲加载期间再次点击播放会重复加载、播放片刻后从头开始，以及上一首加载失败的结果晚到时打断当前歌曲或在重试成功后仍被跳过的问题。
- 修复失败的下载任务点击重试后，进度条先显示失败前的旧进度和速度的问题。
- 修复本地歌曲（如 FLAC）内嵌带时间轴的歌词丢失时间轴、歌词页一直停在最后一句且不随播放滚动的问题。
- 修复部分本地 MP3 的 GB2312 编码标签（尤其是较短的歌名、歌手名）显示为乱码的问题。
- 修复 Windows 上主窗口收起到托盘后，从托盘进入迷你模式再返回主窗口时界面白屏的问题。
- 修复应用内快捷键绑定「+」键时失效的问题：Ctrl+Shift+「+」会在按下 Ctrl+Shift 时就误触发，Ctrl+小键盘「+」则从不触发；设置页也显示错乱。
- 修复切换音质过程中暂停后，新音源就绪时又自动播放的问题；本地媒体代理不可用、音源仍在下载时切换音质，不再丢失播放和定位。
- 修复播放队列中所有歌曲都无法播放时，「出错时跳过」会无限循环切歌的问题：现在连续 3 首失败后停止。
- 修复从播放队列播放本地歌曲（包括重启后继续播放）时，内嵌歌词不显示的问题。
- 修复 Apple 芯片 Mac 上下载的安装包提示「已损坏，无法打开」的问题（应用签名在打包过程中失效）。
- 修复 macOS 上 Cmd+Q 无法退出、Cmd+W / Cmd+M 无法关闭或最小化窗口的问题，应用菜单新增「窗口」菜单；Cmd+W 与各窗口的关闭按钮效果一致（主窗口按「关闭按钮行为」设置），窗口收起后点击 Dock 图标可重新打开主窗口。
- 修复系统媒体控件（Windows 媒体浮层、macOS 正在播放）在启动恢复上一首后没有歌曲信息、本地歌曲不显示封面的问题。
- 修复低分辨率或高缩放屏幕（如 1366×768、1080p 开 150% 缩放）上主窗口超出屏幕、底部播放栏显示不全的问题：最小高度从 760 降到 600，初始尺寸不超过屏幕可用区域。
- 修复同时下载多首同名歌曲（如文件名格式选「标题」）时，下载完成的文件互相覆盖的问题。
- 修复插件更新尚未完成时卸载该插件（或全部卸载），更新完成后插件又被装回的问题。
- 修复从文件夹导入本地歌单（或拖入大量本地歌曲）时，因每首歌的封面都随歌曲数据传递和保存，导致内存暴涨、界面卡顿的问题：本地歌曲的封面改为播放时读取，导入的歌单仍以第一首的封面作为默认封面。
- 修复切歌后新歌词加载出来之前，桌面歌词和歌词页按新歌的进度显示上一首歌词的问题。
- 修复 macOS 上设置页把 Cmd 组合键显示成 Ctrl 的问题（实际生效的是 Cmd），用户照着按 Ctrl 无效；Option 键也不再显示成 Alt。
- 修复提示文字中路径、网址里的「/」显示成 `&#x2F;` 的问题（例如添加扫描文件夹时的路径重叠提示）。
- 修复插件订阅「全部更新」时，插件下载或解析失败仍提示「更新成功」的问题；已是最新版本的插件仍算作更新成功。
- 修复对正在播放的歌曲选择「下一首播放」时，队列没有变化却提示「已添加到下一首播放」的问题。
- 修复歌曲右键菜单复制信息失败时仍提示「已复制」的问题；现在提示「复制失败」。
- 修复向已达上限（10 万首）的歌单添加歌曲时仍提示「已添加」、列表里短暂出现没有保存的歌曲的问题；现在会提示歌单已达上限，写入失败时提示「添加到歌单失败」。
- 修复提示文字中插入的内容（如文件路径、错误信息）里的引号等符号显示成 &#39; 之类转义字符的问题。
- 修复向歌单添加歌曲后立即打开该歌单（或打开时还有其他歌单写入在进行）时，列表里缺少刚添加的歌曲、要重新进入才出现的问题。
- 修复把已在歌单里的歌曲再次添加（例如歌曲信息有更新）后，当前列表仍显示旧的标题、歌手、专辑或封面，要重新打开歌单才更新的问题。
- 修复一次添加的歌曲里有重复（如导入的歌单里同一首歌出现两次）时，当前列表把这首歌显示两份、重新打开歌单才恢复的问题。
- 修复删除歌曲后再把它（不带封面的版本）加回歌单时，列表里不显示封面、要重新打开歌单才出现的问题。
- 修复插件返回的歌曲封面不是文字（如 false、数字、对象）时，添加到歌单或播放队列失败、下载完成后文件被删除，或库里原有封面被改写的问题；这类封面现在按没有封面处理。
- 修复下载完成后，歌曲在下载期间更新过的标题、歌手、专辑或封面被改回下载开始时的旧信息的问题；登记到「已下载」时只补上缺少的信息。
- 修复下载即将完成时暂停又立即继续，会留下一份不在「已下载」里的重复文件、下载按钮可能一直显示「下载中」的问题（这种情况下会重新下载这首歌）；删除正在收尾的下载任务也不再留下文件；在下载收尾时退出应用，会稍等它完成登记（最多 3 秒，此时还没取到的封面不再写入文件），不再留下没有登记的文件。
- 修复继续下载时，部分服务器的回复不带本次长度，进度一直显示 100% 的问题。
- 修复继续下载时服务器只返回部分内容或从错误位置返回，文件不完整却被当作下载完成的问题；现在会显示下载失败，重试会从头下载。
- 修复下载队列的「大小」列在首次下载时一直显示「-」、从头重新下载时显示上一次大小的问题。
- 修复退出应用时窗口可能短暂闪烁白屏的问题。

### Added

- Support the playlist naming of the mobile app's newer plugin protocol: plugins implementing getPlaylistInfo, importPlaylist, getRecommendPlaylistTags or getRecommendPlaylistsByTag, or declaring the playlist search type, now work too; plugins that only implement the old names behave as before.
- Add "Download interval" and "Random jitter" download settings: configure the minimum interval (seconds) between starting two download tasks, with an optional random variation on top. Disabled by default.
- Add issue/PR governance workflows: inactive issues are automatically marked `stale` and closed; pull requests are not accepted at the moment and are closed automatically with an explanation.
- The local music list remembers its last sort order when you come back to it.
- Desktop lyrics can show the translation below the original line when available, toggled from the desktop lyric toolbar or in settings.
- Add "Launch at startup" (Windows, macOS): start automatically on sign-in and stay in the system tray.
- Add default in-app shortcuts: Space to play / pause, Ctrl (Cmd on macOS) + Left / Right for previous / next track; applies only if you have never changed your shortcuts, and Space still goes to an input you are typing in or to a button focused with the keyboard (Tab).
- Add "Uninstall all" to plugin management, removing every installed plugin except the built-in local plugin.
- Accessibility: playback progress, volume and speed can be adjusted from the keyboard (Tab to focus, then arrow keys, Page Up / Page Down, Home / End), and screen readers announce the current value.
- The lyrics page (fullscreen player) now has window minimize / maximize / close buttons.
- Add a "File name format" download setting: Artist - Title, Title - Artist, Title, or Artist - Album - Title.
- Drag audio files or folders into the window to add them to the queue and play (previously the whole window turned into a browser media page).
- Open audio files with MusicFree from the system "Open with" menu to play them directly (listed as an option without becoming the default player).
- Add "Center horizontally" to the desktop lyric toolbar to move the lyric window to the horizontal center of its screen, keeping its vertical position.
- Add a two-line desktop lyric mode showing the current and next lines on alternating rows (toggle in the desktop lyric toolbar or in settings); long lines in single-line mode now scroll according to the actual line duration.
- Add a Quality column to the local music and downloaded lists: local files show their encoding (e.g. FLAC 24bit/96kHz, MP3 320kbps) and downloads show the downloaded quality; it can be hidden in settings. The first scan after upgrading fills this in for existing local songs without touching tags you have edited.
- Add "Song info" to the local song context menu, showing tags, file path and size, codec, bitrate, sample rate, bit depth and channels.
- Add Linux ARM64 packages (deb, rpm) for ARM devices such as the Raspberry Pi.
- Downloaded songs now get their title, artist, album and cover written into the file's tags (MP3, FLAC, M4A, OGG, Opus, WAV, WMA and more), so other players and phones show the song info; the Win7 build skips this.
- Editing a local song's info now writes the changes into FLAC, M4A, OGG, Opus, WAV, WMA and other files (previously only MP3; other formats only changed the database); the Win7 build still saves to the database only.

### Changed

- Redesigned the toast notifications: they now use a floating panel that follows the theme, with the icon color marking success, info, warning or failure; the action button sits on the right; toasts animate out when closed; hovering or focusing a toast pauses its auto-dismiss; identical toasts no longer stack up; and screen readers announce them.
- Upgrade Electron to 45. The macOS build now requires macOS 13 Ventura or later (macOS 12 is no longer supported).
- File open / save dialogs open in the folder you last picked during the current session; the first one after launch starts in the Downloads folder.
- The app icon now matches the mobile app and ships in high resolutions, so it is no longer blurry on Retina screens or in large Windows icon views.
- The Linux packages (deb, rpm) now show the MusicFree icon in the app menu under Audio/Video, with localized name and description; the rpm package also registers audio files and musicfree:// links.
- The macOS disk image (DMG) now has a MusicFree background, install hint and volume icon instead of Electron's defaults.
- The Windows installer uses MusicFree wizard artwork and adds Traditional Chinese; it no longer asks for a language first when one matches the system language.
- Backups now record this installation's ID. When restoring, local songs from another computer or phone are skipped and counted; older backups without an ID keep a local song only if its file exists on this computer.
- Files the app never uses at runtime are no longer packaged (the Windows-only image library on macOS and Linux, and SQLite sources on every platform); the installed macOS app is about 29 MB smaller.

### Fixed

- Fix playlist and album details loading forever on the second page when a plugin returned playlist or album info with a different platform or ID.
- Fix the page staying on a blank, deleted playlist after deleting the playlist being viewed; it now returns to My Favorites.
- Fix restoring a backup failing entirely with "SQLite3 can only bind ..." when a single song had incomplete info, such as a missing title or a non-text artist; songs without a platform or ID are now skipped, other invalid fields are restored as empty for new songs while songs already in the library keep their info, and backups with damaged playlists are rejected as a whole instead of clearing existing playlists in overwrite mode ([#393](https://github.com/maotoumao/MusicFreeDesktop/issues/393)).
- Fix dragging the desktop lyric or mini mode window on Windows with display scaling other than 100%, where the window stuttered behind the cursor or, at higher scaling, was thrown off-screen.
- Fix a security issue where links provided by plugins or theme packs could open local files or programs through protocols such as file:; external links are now limited to http(s) and mailto, and opening the download folder only opens folders.
- Fix a security issue where a web page or another app could install plugins through a musicfree://install link without asking, including local files; only http(s) addresses are accepted now (plugin lists from the network only install network addresses), and a dialog listing them asks for confirmation first.
- Fix a security issue where scripts running in the page could start Workers with full Node access and use the webview tag; window pages can now reach system features only through the interfaces exposed by the preload scripts.
- Fix dynamic theme packs' blur placeholder (blurHash) never showing: a blurred preview close to the background now appears while the background loads, on switching and at startup.
- Fix oversized backups: covers embedded in local songs are no longer written into the backup (they are still read from the file when playing); online songs are unaffected.
- Fix backups silently skipping songs that have no full data in the library (e.g. downloaded songs added from Local Music whose full data was never stored); they are now exported with their title, artist and other display fields.
- Fix some streamed online sources (WebDAV and other plugin sources requiring custom request headers) skipping to the next track before finishing, and hanging or skipping endlessly after long playback sessions.
- Fix the local media proxy failing to start on Windows when its port falls in a system-reserved range (common with WSL2, Hyper-V or Docker), which left sources requiring custom headers stuck after a track ended or silent after skipping.
- Fix a previous track's still-loading source being attached to the current track after skipping or stopping, or reporting a spurious playback error that skipped the track.
- Fix tracks staying silent after skipping, and resume or quality switching restarting from the beginning, when the local media proxy is unavailable and sources are downloaded directly.
- Fix pressing play doing nothing after a source failed to load (or the last track failed to restore at startup), which previously required skipping or restarting.
- Fix backups exported by the mobile app (1.0 and later) to a file or WebDAV failing to restore with "Unsupported backup file format"; local songs from the phone are skipped.
- Fix rescanning removing every local song under a scan folder (or subfolder) that was temporarily inaccessible, such as a disconnected external or network drive or a permission error.
- Fix global shortcuts bound to arrow keys, Space, Plus, or media volume / track keys always failing to register (existing bindings work without re-recording).
- Fix the "Default playback quality" setting being ignored: new tracks now request that quality instead of inheriting the previous track's actual quality, and a playback error no longer resets it to standard (also after restart).
- Fix a plugin update that failed because of a network error or unparsable download still reporting "already up to date".
- Fix downloaded FLAC and other non-MP3 files being saved with an .mp3 extension: the extension is now detected from the file content.
- Fix pressing play while a track is loading reloading it and restarting playback, and a previous track's late load failure interrupting the current track or skipping a successfully retried one.
- Fix a retried failed download briefly showing the progress and speed from before it failed.
- Fix timed lyrics embedded in local files (such as FLAC) losing their timestamps, which left the lyric view stuck on the last line instead of following playback.
- Fix GB2312-encoded tags in some local MP3 files (especially short titles and artist names) showing as garbled text.
- Fix the main window turning blank on Windows when entering mini mode from the tray after the window was closed to the tray, then returning to it.
- Fix in-app shortcuts bound to the "+" key: Ctrl+Shift+"+" fired as soon as Ctrl+Shift was pressed, Ctrl+numpad "+" never fired, and the settings page displayed them incorrectly.
- Fix playback resuming by itself after pausing during a quality switch, and switching quality while a source is still downloading (local media proxy unavailable) no longer drops playback and the seek position.
- Fix "skip on error" cycling through the queue endlessly when every track fails to play; playback now stops after 3 consecutive failures.
- Fix embedded lyrics not showing for local songs played from the play queue, including after a restart.
- Fix downloaded builds on Apple silicon Macs reporting "is damaged and can't be opened" (the app signature was invalidated during packaging).
- Fix Cmd+Q not quitting and Cmd+W / Cmd+M not closing or minimizing the window on macOS; the app menu now has a Window menu. Cmd+W does what each window's own close button does (the main window follows the close button setting), and clicking the Dock icon brings the main window back after it was hidden.
- Fix the system media controls (Windows media overlay, macOS Now Playing) showing no track info after restoring the last track at startup, and no cover for local songs.
- Fix the main window extending past the screen and cutting off the player bar on low-resolution or high-scaling displays (e.g. 1366×768, 1080p at 150%): the minimum height drops from 760 to 600 and the initial size stays within the available screen area.
- Fix songs with the same name (for example with the Title file name format) overwriting each other when their downloads finish at the same time.
- Fix a plugin coming back after being uninstalled (alone or with Uninstall all) while its update was still downloading.
- Fix memory spikes and freezes when importing a local folder as a playlist (or dropping many local songs) caused by every song carrying its embedded cover; local covers are now read when the song plays, and imported playlists still use the first song's cover.
- Fix the desktop lyrics and the lyrics page showing the previous song's lyrics, following the new song's progress, until the new lyrics finished loading.
- Fix the settings page on macOS showing Cmd shortcuts as Ctrl (Cmd is what actually works), so pressing Ctrl as shown did nothing; the Option key is no longer shown as Alt either.
- Fix `/` in paths and URLs showing up as `&#x2F;` in messages (for example the overlap warning when adding a scan folder).
- Fix "Update all" in plugin subscriptions reporting success when a plugin failed to download or parse; plugins that are already up to date still count as updated.
- Fix "Play next" on the song that is currently playing showing "Added to play next" although the queue did not change.
- Fix copying song info from the context menu showing "Copied" when the copy failed; it now shows "Copy failed".
- Fix adding songs to a playlist that has reached its 100,000-song limit still showing "Added" and briefly listing songs that were not saved; it now says the playlist is full, and shows "Failed to add to playlist" when the write fails.
- Fix quotes and similar characters in inserted values (such as file paths and error messages) showing as escape sequences like &#39; in messages.
- Fix a playlist opened right after adding songs to it (or while other playlist writes were still in progress) missing the songs just added until it was reopened.
- Fix re-adding a song already in a playlist (for example with updated info) leaving the old title, artist, album or artwork in the open list until the playlist was reopened.
- Fix a song appearing twice in the open list, until the playlist was reopened, when the songs added at once contained duplicates (for example the same song listed twice in an imported playlist).
- Fix a song removed and then added back to a playlist without artwork showing no cover in the open list until the playlist was reopened.
- Fix songs whose plugin-provided artwork is not text (such as false, a number or an object) failing to be added to playlists or the play queue, getting their downloaded file deleted after download, or overwriting the stored cover; such artwork is now treated as missing.
- Fix a finished download reverting the song's title, artist, album or cover to what it was when the download started, discarding updates made in the meantime; registering a song as downloaded now only fills in missing information.
- Fix pausing a download just as it finishes and resuming right away leaving a duplicate file outside "Downloaded" and possibly a download button stuck on "Downloading" (the song is downloaded again in this case); removing a download task while it is finishing no longer leaves its file behind; quitting the app at that moment now waits briefly for it to be registered (up to 3 seconds; a cover not yet fetched is skipped), so no unregistered file is left behind.
- Fix resumed downloads showing 100% the whole time when the server's reply omits the length of the remaining part.
- Fix a resumed download being treated as complete when the server returned only part of the file or resumed from the wrong position; it now shows as failed, and retrying downloads it from the beginning.
- Fix the download queue's size column showing "-" throughout a first download, or the previous size when a download restarts from the beginning.
- Fix windows briefly flashing white when quitting the app.

---

## 1.0.0-beta.4 - 2026-03-23 · 预发布 Pre-release

### 修复

- 修复无法播放本地音乐列表中的歌曲的问题。

### Fixed

- Fix songs in the local music list failing to play.

---

## 1.0.0-beta.3 - 2026-03-22 · 预发布 Pre-release

### 变更

- 本地音乐支持多选。

### 修复

- 修复环境变量保存后不显示的问题。
- 修复主窗口右上角关闭按钮功能异常的问题。
- 修复导入歌单功能异常的问题。
- 修复在输入框上右键不出现菜单的问题。

### Changed

- Support multi-selection for local music.

### Fixed

- Fix environment variables not showing after being saved.
- Fix the close button in the top-right corner of the main window not working correctly.
- Fix the playlist import feature not working correctly.
- Fix the context menu not appearing when right-clicking on input fields.

---

## 1.0.0-beta.2 - 2026-03-16 · 预发布 Pre-release

### 变更

- 统一本地音乐支持的文件扩展名。
- 调整应用界面的部分底色。

### 修复

- 修复允许出现多个实例的问题，限制为单实例运行。
- 修复本地歌曲无法读取和显示内嵌歌词和封面的问题 ([#370](https://github.com/maotoumao/MusicFreeDesktop/issues/370))。
- 修复浅色模式下播放列表音乐作者颜色显示错误的问题 ([#371](https://github.com/maotoumao/MusicFreeDesktop/issues/371))。
- 修复托盘菜单显示及交互的相关问题 ([#369](https://github.com/maotoumao/MusicFreeDesktop/issues/369), [#372](https://github.com/maotoumao/MusicFreeDesktop/pull/372))。
- 修复执行数据迁移时，当前正在播放的歌曲会被清空的问题。

### Changed

- Unify the supported file extensions for local music.
- Adjust some background colors of the application interface.

### Fixed

- Fix multiple instances being allowed; the app is now restricted to a single instance.
- Fix local songs failing to read and display embedded lyrics and cover art ([#370](https://github.com/maotoumao/MusicFreeDesktop/issues/370)).
- Fix incorrect artist color in the playlist under light mode ([#371](https://github.com/maotoumao/MusicFreeDesktop/issues/371)).
- Fix tray menu display and interaction issues ([#369](https://github.com/maotoumao/MusicFreeDesktop/issues/369), [#372](https://github.com/maotoumao/MusicFreeDesktop/pull/372)).
- Fix the currently playing song being cleared during data migration.

---

## 1.0.0-beta.1 - 2026-03-15 · 预发布 Pre-release

### 变更

- 重写了整个软件。

### Changed

- Rewrite the entire application.

---

## 0.0.8 - 2025-10-26

### 修复

- 修复了一些可能导致白屏的问题。

### Fixed

- Fix several issues that could cause a blank/white screen.

---

## 0.0.7 - 2025-04-04

### 新增

- 开发者模式：连续点击托盘图标可打开开发者工具。

### 修复

- 修复退出应用时可能出现的进程残留的问题（感谢 [@dyfllll](https://github.com/dyfllll)）。
- 修复 Windows 控制中心无法控制暂停/播放状态的问题。
- 修复打开歌词窗口/迷你模式窗口歌词可能始终为空的问题。
- 修复配置出错时软件白屏的问题。
- 修复任务栏上的关闭按钮表现和设置中的选项不一致的问题。

### Added

- Developer mode: rapidly clicking the tray icon opens the developer tools.

### Fixed

- Fix possible lingering processes after quitting the app (thanks to [@dyfllll](https://github.com/dyfllll)).
- Fix the Windows control center being unable to control the pause/play state.
- Fix lyrics possibly always being empty when opening the lyrics window / mini-mode window.
- Fix a blank screen when the configuration is corrupted.
- Fix the taskbar close button behavior being inconsistent with the option in settings.

---

## 0.0.6 - 2024-12-25

### 新增

- 新增播放失败时不寻找其他音质版本的配置。
- 歌单内支持通过 Ctrl 键多选歌曲进行批量操作。
- 支持自定义主窗口大小。
- 支持自定义歌词窗口大小。
- 支持评论功能（需要插件支持）。

### 变更

- 大量代码重构。
- 调整播放详情页面的样式。

### 修复

- 修复歌单 ID 无法带特殊字符的问题。
- 修复音源太多时布局异常的问题。

### Added

- Add an option to skip searching for other audio-quality versions when playback fails.
- Support multi-selecting songs in a playlist via the Ctrl key for batch operations.
- Support customizing the main window size.
- Support customizing the lyrics window size.
- Support a comment feature (requires plugin support).

### Changed

- Extensive code refactoring.
- Adjust the styling of the playback detail page.

### Fixed

- Fix playlist IDs being unable to contain special characters.
- Fix layout glitches when there are too many music sources.

---

## 0.0.5 - 2024-06-25

### 修复

- 修复重启软件后歌单丢失的问题；如果未出现上述问题可忽略此版本更新。

### Fixed

- Fix playlists being lost after restarting the app; you may skip this update if you never encountered this issue.

---

## 0.0.4 - 2024-06-17

### 新增

- 播放列表支持拖拽排序。
- 支持多语言，本次支持简体中文、繁体中文、英文、西班牙语。
- 支持歌词翻译功能（需要插件实现 getLyric 方法）。
- 新增最近播放，默认保存最近播放的 500 首歌。
- 新增小窗模式。
- 新增音频设备移除时的行为设置，现在可以在拔掉耳机时停止播放。
- 新增单独的主题页，可在主题市场中直接使用主题；本地 .mftheme 主题可直接拖拽到播放器安装。

### 变更

- 本地音乐会尝试读取本地路径下的同名 .lrc 文件作为歌词，同时读取同名 -tr.lrc 文件作为翻译。

### 修复

- 修复部分情况下本地歌词无法读取的问题。
- 修复 Linux 托盘点击无效的问题。

### Added

- Support drag-and-drop reordering for the play queue.
- Support multiple languages: Simplified Chinese, Traditional Chinese, English, and Spanish in this release.
- Support lyric translation (requires the plugin to implement the `getLyric` method).
- Add recently played, keeping the last 500 played songs by default.
- Add a mini-window mode.
- Add behavior settings for audio device removal; playback can now stop when headphones are unplugged.
- Add a dedicated theme page where themes can be used directly from the theme market; local `.mftheme` themes can be installed by dragging them onto the player.

### Changed

- Local music now tries to read a sibling `.lrc` file as lyrics and a sibling `-tr.lrc` file as the translation.

### Fixed

- Fix local lyrics failing to load in some cases.
- Fix tray clicks not working on Linux.

---

## 0.0.3 - 2023-12-23

### 新增

- 插件支持拖拽排序，该排序会影响搜索结果、排行榜、热门歌单的展示顺序。
- 播放列表支持多选快捷键（Ctrl + A 全选、按住 Shift 批量选择）。
- 本地音乐新增搜索功能。
- 歌单内歌曲支持拖拽排序。
- 新增了一些插件设置，比如启动软件时自动更新插件。
- 新增缓存设置，可以在设置中清空软件缓存。
- 新增网络代理设置。
- 插件协议更新：新增支持「用户变量」。
- 插件协议更新：榜单列表支持分页。
- 歌单支持 WebDAV 备份；插件预置的 npm 包新增 webdav，配合 WebDAV 插件即可播放 WebDAV 源。

### 变更

- 排序/过滤后，点击歌单列表会播放排序/过滤后的歌曲，而非全部歌曲。
- 优化批量删除歌曲失败时的表现。
- 优化歌单内歌曲较多时的体验。
- 优化歌曲名称超长时右下角菜单的显示。
- 加载本地歌曲时会自动识别歌曲元信息的编码，减少出现乱码的可能性。
- 优化本地歌曲过多时的拖拽表现。
- 优化 Windows 7/8 部分按钮的表现。

### 修复

- 修复 macOS、Linux 本地歌曲无法播放的问题。
- 修复部分情况下无法右键打开下载文件夹的问题。
- 修复 macOS 输入框无法粘贴的问题。
- 修复部分情况下快捷键无法删除的问题。
- 重写了本地歌单逻辑，修复收藏歌单部分情况下无法点击的问题。

### Added

- Support drag-and-drop reordering for plugins, which affects the order of search results, charts, and popular playlists.
- Support multi-selection shortcuts in the play queue (Ctrl + A to select all, hold Shift for range selection).
- Add a search feature for local music.
- Support drag-and-drop reordering for songs within a playlist.
- Add several plugin settings, such as auto-updating plugins on startup.
- Add cache settings to clear the app cache from settings.
- Add network proxy settings.
- Plugin protocol update: add support for "user variables".
- Plugin protocol update: support pagination for chart lists.
- Support WebDAV backup for playlists; the `webdav` npm package is now bundled for plugins, enabling WebDAV sources together with a WebDAV plugin.

### Changed

- After sorting/filtering, clicking a playlist now plays the sorted/filtered songs instead of all songs.
- Improve behavior when batch song deletion fails.
- Improve the experience when a playlist contains many songs.
- Improve the display of the bottom-right menu for overly long song titles.
- Automatically detect the encoding of song metadata when loading local songs to reduce garbled text.
- Improve drag-and-drop behavior when there are many local songs.
- Improve the behavior of some buttons on Windows 7/8.

### Fixed

- Fix local songs failing to play on macOS and Linux.
- Fix the inability to right-click and open the download folder in some cases.
- Fix the inability to paste in input fields on macOS.
- Fix shortcuts failing to be deleted in some cases.
- Rewrite the local playlist logic, fixing the favorites playlist being unclickable in some cases.

---

## 0.0.2 - 2023-11-05

### 新增

- 支持播放 .m3u8 源。
- 打开播放列表时锚定到当前正在播放的歌曲。
- 新增搜索歌词功能，可在歌曲详情页右键点击「搜索歌词」唤起搜索弹窗。
- 重写了本地歌曲的导入机制，新增本地音乐视图（列表、作者、专辑、文件夹）。
- 新增支持隐藏歌曲列表的部分列。
- 新增快捷键：喜欢/不喜欢歌曲。
- 已下载的歌曲/本地歌曲支持右键打开。
- （Windows）新增缩略图配置，可选择在任务栏悬浮图标时展示原窗口或专辑封面。
- （Windows）新增任务栏播放控制按钮。
- （打包）新增 Windows 免安装版、Mac M1/M2 版、Linux 版。

### 变更

- 优化主题包安装机制：取消原本安装文件夹的机制，改为安装 .mftheme 或 .zip 文件，支持批量安装。
- 优化从热门歌单详情页返回时的表现。
- 优化歌曲详情页右键按钮的表现。
- 优化主窗口和歌词窗口的通信机制。
- 桌面版取消 -alpha 后缀，以正式版本号发布。

### 修复

- 修复作者页歌曲显示不全的问题。
- 修复包含特殊字符时下载失败的问题。
- （macOS）修复图标显示异常的问题。
- （Linux）修复无法最小化的问题。

### Added

- Support playing `.m3u8` sources.
- Anchor to the currently playing song when opening the play queue.
- Add a lyric search feature; right-click "Search Lyrics" on the song detail page to open the search dialog.
- Rewrite the local song import mechanism and add local music views (list, artist, album, folder).
- Support hiding some columns of the song list.
- Add shortcuts to like/unlike a song.
- Support right-click to open downloaded/local songs.
- (Windows) Add a thumbnail option to show either the original window or the album cover when hovering over the taskbar icon.
- (Windows) Add taskbar playback control buttons.
- (Packaging) Add Windows portable, Mac M1/M2, and Linux builds.

### Changed

- Improve the theme pack installation mechanism: replace the folder-based installation with installing `.mftheme` or `.zip` files, supporting batch installation.
- Improve the behavior when returning from a popular playlist detail page.
- Improve the behavior of the right-click buttons on the song detail page.
- Improve the communication mechanism between the main window and the lyrics window.
- Drop the `-alpha` suffix for the desktop app and release it under a formal version number.

### Fixed

- Fix songs not being fully displayed on the artist page.
- Fix download failures when names contain special characters.
- (macOS) Fix abnormal icon display.
- (Linux) Fix the inability to minimize.

---

## 0.0.0-alpha.0 - 2023-07-23 · 预发布 Pre-release

### 新增

- 首个公开测试版本。

### Added

- First public test release.
