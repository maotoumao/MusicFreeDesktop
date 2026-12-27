/**
 * Windows 任务栏歌词（闭源）
 *
 * 在任务栏的空位上自绘一条歌词。窗口、绘制、找空位都在模块自己的线程里，
 * 下面的函数都立即返回；数据不合格时按空值处理，不抛错。
 */
declare module '@main/native_modules/TaskbarLyric/TaskbarLyric.node' {
    export interface ITaskbarLyricOptions {
        /** tray：托盘旁；start：任务栏最左侧（图标靠左时没有空位，仍在托盘旁） */
        side: 'tray' | 'start';
        /** 第二行。auto：整首歌有翻译就显示翻译，否则显示下一句 */
        secondLine: 'auto' | 'next' | 'title' | 'none';
        /** 按钮一直显示；否则鼠标移上去才出现 */
        pinButtons: boolean;
    }

    export interface ITaskbarLyricLine {
        text: string;
        translation?: string;
        /** 开始时间（秒） */
        start: number;
        /** 逐字时间；没有就整行显示 */
        words?: { text: string; start: number; end: number }[];
    }

    /** 歌词时间轴上的一次采样，模块据此自己往后推 */
    export interface ITaskbarLyricClock {
        /** 位置（秒） */
        position: number;
        /** 采样时刻，Date.now() */
        at: number;
        /** 每秒前进多少秒，没在播放时为 0 */
        rate: number;
    }

    export type TaskbarLyricEvent =
        | { type: 'previous' | 'toggle' | 'next' | 'like' }
        /** 点了封面 */
        | { type: 'open' }
        /** info：歌词条显示状态变化的记录，只写日志 */
        | { type: 'error' | 'info'; message: string };

    /** 系统支持（Windows 11 22H2 起），且运行在 MusicFree 里 */
    export function isSupported(): boolean;
    /**
     * 不支持时返回 false。已经启动过就先停掉再启动。
     * 只能在单独的子进程里调用：歌词窗口卡死约 3 秒会结束整个进程（退出码 3），免得一直拖住任务栏。
     */
    export function start(
        options: ITaskbarLyricOptions,
        onEvent: (event: TaskbarLyricEvent) => void,
    ): boolean;
    export function stop(): void;
    export function setOptions(options: ITaskbarLyricOptions): void;
    /** 换歌，同时清掉歌词和喜欢状态；null 表示没有歌曲，歌词条收起 */
    export function setTrack(track: { title: string; artist: string } | null): void;
    /** 正方形的 RGBA 像素，边长不超过 512 */
    export function setCover(size: number, pixels: Buffer): void;
    /** 当前句为空时显示歌名和歌手 */
    export function setLines(
        current: ITaskbarLyricLine | null,
        next: ITaskbarLyricLine | null,
        /** 整首歌有没有翻译 */
        translated: boolean,
        clock: ITaskbarLyricClock,
    ): void;
    export function setPlayback(playing: boolean, clock: ITaskbarLyricClock): void;
    export function setLiked(liked: boolean): void;
}
