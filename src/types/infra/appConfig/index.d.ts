import type { IShortCutMap } from '@appTypes/infra/shortCut';
import type { ISize, IPoint } from '../windowDrag';
import type { IInstalledEffectPack } from '../effectPack';

/** 可序列化的音频输出设备信息（替代不可序列化的 MediaDeviceInfo） */
export interface IAudioOutputDevice {
    deviceId: string;
    label: string;
    groupId: string;
}

/** 均衡器槽（键名与 Android 端一致；读回时按不可信数据校验） */
export interface IAudioEffectEqConfig {
    /** 10 段图形均衡增益（dB） */
    gains: number[];
    /** 选中的均衡预设；缺省 = 用图形曲线 */
    presetId?: string;
    /** 从自定义曲线切到预设时留的快照，切回自定义时恢复 */
    customGains?: number[];
}

/** 音效槽 */
export interface IAudioEffectEffectConfig {
    /** 选中的音效；缺省 = 无 */
    presetId?: string;
    /** 各预设的旋钮值：presetId → knobId → 0..1 */
    knobs?: Record<string, Record<string, number>>;
}

interface _IAppConfig {
    '$schema-version': number;
    'normal.closeBehavior': 'exit_app' | 'minimize';
    'normal.maxHistoryLength': number;
    'normal.checkUpdate': boolean;
    'normal.taskbarThumb': 'window' | 'artwork';
    'normal.musicListHideColumns': Array<'duration' | 'platform' | 'quality'>;
    /** [win10+] 使用自定义原生托盘菜单 */
    'normal.useCustomTrayMenu': boolean;
    'normal.language': string;
    /** [win32/darwin] 开机自启（启动后收起到托盘） */
    'normal.launchAtLogin': boolean;
    /** 减少视觉特效（关闭背景模糊） */
    'normal.reduceEffects': boolean;

    /** 歌单内搜索区分大小写 */
    'playMusic.caseSensitiveInSearch': boolean;
    /** 默认播放音质 */
    'playMusic.defaultQuality': IMusic.IQualityKey;
    /** 默认播放音质缺失时 */
    'playMusic.whenQualityMissing': 'higher' | 'lower' | 'skip';
    /** 双击音乐列表时 */
    'playMusic.clickMusicList': 'normal' | 'replace';
    /** 播放失败时 */
    'playMusic.playError': 'pause' | 'skip';
    /** 播放失败时尝试从其他插件找相似歌曲 */
    'playMusic.tryChangeSourceWhenPlayFail': boolean;
    /** 输出设备 */
    'playMusic.audioOutputDevice': IAudioOutputDevice | null;
    /** 设备变化时 */
    'playMusic.whenDeviceRemoved': 'pause' | 'play';

    /** 均衡器 */
    'audioEffect.eq': IAudioEffectEqConfig;
    /** 音效 */
    'audioEffect.effect': IAudioEffectEffectConfig;
    /** 音量提升（dB，0 = 关闭） */
    'audioEffect.boost': number;
    /** 已安装音效包索引（缓存，可由 fx/packs 原文件重建） */
    'audioEffect.packs': IInstalledEffectPack[];

    /** [darwin only] 显示状态栏歌词 */
    'lyric.enableStatusBarLyric': boolean;
    /** 显示桌面歌词 */
    'lyric.enableDesktopLyric': boolean;
    /** [win32 only] 显示任务栏歌词 */
    'lyric.enableTaskbarLyric': boolean;
    /** 任务栏歌词的位置：托盘旁 / 任务栏最左侧 */
    'lyric.taskbarLyricSide': 'tray' | 'start';
    /** 任务栏歌词第二行。auto：整首歌有翻译就显示翻译，否则显示下一句 */
    'lyric.taskbarLyricSecondLine': 'auto' | 'next' | 'title' | 'none';
    /** 任务栏歌词的按钮一直显示；关闭时鼠标移上去才出现 */
    'lyric.taskbarLyricPinButtons': boolean;
    /** 桌面歌词置顶 */
    'lyric.alwaysOnTop': boolean;
    /** 锁定桌面歌词 */
    'lyric.lockLyric': boolean;
    /** 字体 */
    'lyric.fontData': FontData;
    /** 字体颜色 */
    'lyric.fontColor': string;
    /** 逐字歌词当前句未唱部分的颜色 */
    'lyric.unplayedColor': string;
    /** 字体大小 */
    'lyric.fontSize': number;
    /** 桌面歌词是否显示描边 */
    'lyric.enableStroke': boolean;
    /** 描边颜色 */
    'lyric.strokeColor': string;
    /** 桌面歌词显示翻译（有翻译时） */
    'lyric.showTranslation': boolean;
    /** 桌面歌词显示音译（有音译时） */
    'lyric.showRomanization': boolean;
    /** 桌面歌词双行显示（当前句与下一句） */
    'lyric.doubleLine': boolean;

    /** 是否启用本地快捷键 */
    'shortCut.enableLocal': boolean;
    /** 是否启用全局快捷键 */
    'shortCut.enableGlobal': boolean;
    /** 快捷键映射 */
    'shortCut.shortcuts': IShortCutMap;

    /** 下载路径 */
    'download.path': string;
    /** 默认下载音质 */
    'download.defaultQuality': IMusic.IQualityKey;
    /** 默认下载音质缺失时 */
    'download.whenQualityMissing': 'higher' | 'lower';
    /** 下载文件名模板，占位符：{title} {artist} {album} */
    'download.fileNameTemplate': string;
    /** 最多同时下载 */
    'download.concurrency': number;
    /** 下载启动间隔（秒），两次任务启动之间的最小间隔，0 表示关闭 */
    'download.interval': number;
    /** 下载启动间隔的随机抖动（秒），实际间隔在 interval ± jitter 之间 */
    'download.intervalJitter': number;

    /** 是否自动升级插件 */
    'plugin.autoUpdatePlugin': boolean;
    /** 是否不检测插件版本 */
    'plugin.notCheckPluginVersion': boolean;

    /** 是否启用代理 */
    'network.proxy.enabled': boolean;
    'network.proxy.host': string;
    'network.proxy.port': string;
    'network.proxy.username': string;
    'network.proxy.password': string;

    /** 恢复歌单时行为 */
    'backup.resumeBehavior': 'append' | 'overwrite';
    /** URL */
    'backup.webdav.url': string;
    /** 用户名 */
    'backup.webdav.username': string;
    /** 密码 */
    'backup.webdav.password': string;

    /** 本地音乐：扫描目录列表（由 scan_folders 表管理，此项已废弃） */
    'localMusic.watchDir': string[];
    /** 本地音乐：排除路径列表（绝对路径，子路径也会被排除） */
    'localMusic.excludedPaths': string[];
    /** 本地音乐：最短时长过滤（秒），低于此值的文件在渲染进程侧过滤 */
    'localMusic.minDurationSec': number;

    /** 不需要用户配置的数据 */
    'private.mainWindowSize': ISize;
    'private.lyricWindowPosition': IPoint;
    'private.lyricWindowSize': ISize;

    'private.minimodeWindowPosition': IPoint;

    /** 插件订阅源列表 */
    'private.pluginSubscription': Array<{ name: string; srcUrl: string }>;
}

type PartialOrNull<T> = { [P in keyof T]?: T[P] | null };
export type IAppConfig = PartialOrNull<_IAppConfig>;
export type IAppConfigKey = keyof IAppConfig;

export type ConfigSource = 'main' | 'renderer';

/**
 * appConfig 模块对外暴露的只读能力接口。
 *
 * 用于其他 infra 模块通过 setup 注入来消费配置，
 * 而无需直接 import appConfig 单例。
 * main 和 renderer 侧均使用此接口。
 */
export interface IAppConfigReader {
    getConfig(): IAppConfig;
    getConfigByKey<T extends keyof IAppConfig>(key: T): IAppConfig[T];
    onConfigUpdated(
        cb: (patch: IAppConfig, config: IAppConfig, source: ConfigSource) => void,
    ): void;
    offConfigUpdated(
        cb: (patch: IAppConfig, config: IAppConfig, source: ConfigSource) => void,
    ): void;
}
