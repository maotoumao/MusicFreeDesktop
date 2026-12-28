/**
 * LocalMusicPage Store — jotai 全局状态
 *
 * 数据源：通过异步 IPC 获取全量 IMusicItem[]（含 folder 字段）。
 * 聚合/过滤全部在渲染进程侧通过 atom 派生同步完成。
 *
 * 首次进入页面时加载全量，之后只应用 libraryChanged 给出的变化。
 * 始终按标题排序：扫描中、扫描后、重新打开页面都是同一个顺序。
 */

import { atom, getDefaultStore } from 'jotai';
import localMusic from '@infra/localMusic/renderer';
import appConfig from '@infra/appConfig/renderer';
import type { ILibraryPatch, IScanProgress } from '@appTypes/infra/localMusic';

const store = getDefaultStore();

// ─── 类型 ───

/** IMusicItem + folder（由主进程 toMusicItem 附加） */
export type LocalMusicItem = IMusic.IMusicItem & { folder: string };

export interface ArtistAggregation {
    artist: string;
    count: number;
}

export interface AlbumAggregation {
    album: string;
    artist: string;
    count: number;
}

export interface FolderAggregation {
    folder: string;
    count: number;
}

// ─── 源数据 Atom ───

/** 全量本地音乐 */
const allLocalMusicAtom = atom<LocalMusicItem[]>([]);

/** 是否正在加载（仅首次） */
export const localMusicLoadingAtom = atom(true);

/** 扫描进度；没有在扫描时为 null */
export const scanProgressAtom = atom(null as IScanProgress | null);

/** 最短时长过滤阈值（秒），0 = 不过滤 */
export const minDurationSecAtom = atom(0);

// ─── 派生 Atom ───

/** 过滤后的本地音乐（按 minDurationSec 过滤短音频） */
export const filteredLocalMusicAtom = atom<LocalMusicItem[]>((get) => {
    const songs = get(allLocalMusicAtom);
    const minDuration = get(minDurationSecAtom);
    if (minDuration <= 0) return songs;
    return songs.filter((s) => s.duration == null || s.duration >= minDuration);
});

const collator = new Intl.Collator();

/** 歌手聚合列表 */
export const artistListAtom = atom<ArtistAggregation[]>((get) => {
    const songs = get(filteredLocalMusicAtom);
    const map = new Map<string, number>();
    for (const s of songs) {
        map.set(s.artist, (map.get(s.artist) ?? 0) + 1);
    }
    return Array.from(map, ([artist, count]) => ({ artist, count })).sort((a, b) =>
        collator.compare(a.artist, b.artist),
    );
});

/** 专辑聚合列表 */
export const albumListAtom = atom<AlbumAggregation[]>((get) => {
    const songs = get(filteredLocalMusicAtom);
    const map = new Map<string, AlbumAggregation>();
    for (const s of songs) {
        const key = `${s.album ?? ''}||${s.artist}`;
        const existing = map.get(key);
        if (existing) {
            existing.count++;
        } else {
            map.set(key, { album: s.album ?? '', artist: s.artist, count: 1 });
        }
    }
    return Array.from(map.values()).sort((a, b) => collator.compare(a.album, b.album));
});

/** 文件夹聚合列表 */
export const folderListAtom = atom<FolderAggregation[]>((get) => {
    const songs = get(filteredLocalMusicAtom);
    const map = new Map<string, number>();
    for (const s of songs) {
        map.set(s.folder, (map.get(s.folder) ?? 0) + 1);
    }
    return Array.from(map, ([folder, count]) => ({ folder, count })).sort((a, b) =>
        collator.compare(a.folder, b.folder),
    );
});

/** 歌手数、专辑数：只用于标签上的计数，不必排序 */
export const artistCountAtom = atom(
    (get) => new Set(get(filteredLocalMusicAtom).map((s) => s.artist)).size,
);
export const albumCountAtom = atom(
    (get) => new Set(get(filteredLocalMusicAtom).map((s) => `${s.album ?? ''}||${s.artist}`)).size,
);

/** 总歌曲数 */
export const totalCountAtom = atom((get) => get(filteredLocalMusicAtom).length);

// ─── 初始化 ───

let initialized = false;
/** 是否成功加载过全量 */
let isLoaded = false;
/** 正在加载全量：这期间的变化先攒着，加载完再应用 */
let isLoading = false;

/** 标题相同时按路径，保证每次打开的顺序一致 */
function sortByTitle(items: LocalMusicItem[]): LocalMusicItem[] {
    const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    return items.sort((a, b) => compare(a.title, b.title) || compare(a.localPath!, b.localPath!));
}

async function loadAllMusicItems() {
    isLoading = true;
    try {
        const items = (await localMusic.getAllMusicItems()) as LocalMusicItem[];
        isLoaded = true;
        store.set(allLocalMusicAtom, sortByTitle(items));
    } catch (e) {
        console.error('[LocalMusicPage] load all music items error:', e);
    } finally {
        isLoading = false;
        applyPendingPatches();
        store.set(localMusicLoadingAtom, false);
    }
}

// ─── 增量更新 ───

/** 扫描时变化很密，合并后再更新界面 */
const PATCH_INTERVAL = 400;
let pendingPatches: ILibraryPatch[] = [];
let patchTimer: ReturnType<typeof setTimeout> | null = null;
let lastAppliedAt = 0;

function applyPendingPatches() {
    if (patchTimer) clearTimeout(patchTimer);
    patchTimer = null;
    if (isLoading || pendingPatches.length === 0) return;
    const patches = pendingPatches;
    pendingPatches = [];
    lastAppliedAt = Date.now();

    const items = new Map(store.get(allLocalMusicAtom).map((item) => [item.localPath, item]));
    for (const { upserts, removed } of patches) {
        for (const item of upserts) items.set(item.localPath, item as LocalMusicItem);
        for (const filePath of removed) items.delete(filePath);
    }
    store.set(allLocalMusicAtom, sortByTitle([...items.values()]));
}

function handleLibraryChanged(patch: ILibraryPatch) {
    pendingPatches.push(patch);
    // 平时的单次变化（编辑、删除）立即更新
    patchTimer ??= setTimeout(
        applyPendingPatches,
        Math.max(0, lastAppliedAt + PATCH_INTERVAL - Date.now()),
    );
}

/**
 * 确保本地音乐数据已加载。
 * 首次调用时异步拉取全量并注册 libraryChanged 监听。
 * 多次调用安全（幂等）。注册的监听为永久性全局监听，无需清理。
 */
export function ensureLocalMusicStore() {
    if (initialized) {
        // 上次加载失败，再试一次
        if (!isLoaded && !isLoading) loadAllMusicItems();
        return;
    }
    initialized = true;

    // 初始化 minDurationSec
    store.set(minDurationSecAtom, appConfig.getConfigByKey('localMusic.minDurationSec') ?? 0);

    // 监听配置变化，同步 minDurationSec
    appConfig.onConfigUpdated((patch) => {
        if ('localMusic.minDurationSec' in patch) {
            store.set(minDurationSecAtom, patch['localMusic.minDurationSec'] ?? 0);
        }
    });

    // 先监听再加载，加载期间的变化才不会漏
    localMusic.onLibraryChanged(handleLibraryChanged);
    localMusic.onScanProgress((progress) => {
        store.set(scanProgressAtom, progress.phase === 'done' ? null : progress);
    });
    loadAllMusicItems();
}
