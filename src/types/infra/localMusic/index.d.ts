import type { IMusicItemSlim } from '@appTypes/infra/playlist';

/** 本地音频文件的编码参数（缺失项表示未知） */
export interface IAudioFormat {
    /** 编码短名，如 FLAC、MP3、AAC、ALAC */
    codec?: string;
    lossless?: boolean;
    /** 码率（bps） */
    bitrate?: number;
    /** 采样率（Hz） */
    sampleRate?: number;
    bitsPerSample?: number;
    channels?: number;
}

/**
 *
 * 继承 IMusicItemSlim 的 7 个字段（platform, id, title, artist, album, duration, artwork），
 * 其中 `id` 对应 DB 列 `music_id`，在扫描时确定：
 * - App 下载的歌 → 原始 id（通过 download_path 反查）
 * - 纯本地歌 → filePath
 */
export interface ILocalMusicItem extends IMusicItemSlim {
    /** 文件绝对路径（DB 主键） */
    filePath: string;
    /** 所在文件夹路径 */
    folder: string;
    /** 文件大小（字节） */
    fileSize: number | null;
    /** 文件修改时间（ms timestamp） */
    fileMtime: number | null;
    /** 所属扫描文件夹 ID */
    scanFolderId: string;
    /** 入库时间 */
    createdAt: number;
    /** 编码短名；NULL 表示尚未解析，空字符串表示已解析但未识别 */
    codec: string | null;
    lossless: number | null;
    bitrate: number | null;
    sampleRate: number | null;
    bitsPerSample: number | null;
    channels: number | null;
}

/** 扫描文件夹 */
export interface IScanFolder {
    id: string;
    folderPath: string;
    lastScanAt: number | null;
    createdAt: number;
}

/** 扫描进度（多个文件夹累计） */
export interface IScanProgress {
    /**
     * - `discovering`：正在列目录，同时已经在解析，total 还会增加
     * - `parsing`：目录列完了，继续解析
     * - `measuring`：歌曲都已入库，正在补时长
     * - `done`：没有扫描在进行
     */
    phase: 'discovering' | 'parsing' | 'measuring' | 'done';
    /** 已处理的文件数 */
    scanned: number;
    /** 需要处理的文件数（没有变化的不算） */
    total: number;
    /** 启动后的自动扫描，不需要向用户展示进度 */
    silent?: boolean;
}

/** 扫描结果摘要 */
export interface IScanResult {
    added: number;
    updated: number;
    removed: number;
    unchanged: number;
    elapsed: number;
}

/** 歌曲库的变化：先应用 upserts 再应用 removed */
export interface ILibraryPatch {
    upserts: IMusic.IMusicItem[];
    /** 文件路径 */
    removed: string[];
}

// ─── 主进程 ↔ 扫描子进程 ───

/** 数据库里已有的文件，用来判断哪些有变化 */
export interface IKnownFile {
    filePath: string;
    size: number | null;
    mtime: number | null;
    /** 时长和编码参数是否已算完 */
    hasFormat: boolean;
}

export interface IScanRequest {
    folderPath: string;
    excludedPaths: string[];
    known: IKnownFile[];
}

/** 新增或有变化的文件 */
export interface IParsedFile {
    filePath: string;
    size: number;
    mtime: number;
    title?: string;
    artist?: string;
    album?: string;
    duration?: number;
    audio?: IAudioFormat;
    /** 时长要读较多数据才能算，稍后随 refreshed 给出 */
    needsDuration?: boolean;
}

/** 只重算了时长和编码参数的文件，标题等信息保持不变 */
export interface IRefreshedFile {
    filePath: string;
    size: number;
    mtime: number;
    duration?: number;
    audio?: IAudioFormat;
}

export type ScanEvent =
    | {
          type: 'batch';
          parsed: IParsedFile[];
          refreshed: IRefreshedFile[];
          progress: Pick<IScanProgress, 'phase' | 'scanned' | 'total'>;
      }
    | {
          type: 'done';
          /** 已不在磁盘上的文件 */
          removed: string[];
          added: number;
          updated: number;
          unchanged: number;
      }
    | { type: 'error'; message: string };
