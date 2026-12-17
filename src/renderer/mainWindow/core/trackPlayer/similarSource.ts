/**
 * 「播放失败时尝试更换音源」：本插件和歌曲自带的音源都拿不到，或拿到的地址播不了时，
 * 到其他插件里搜同一首歌，用它的音源接着播。规则与 Android core/player/sourceResolver 一致：
 * - 只在播放时换；切换音质不换（那是同一首歌换音质，不能换成别的歌）
 * - 按插件顺序逐个试：搜第 1 页歌曲、取前 2 条候选挑最像的一首、再取它的音源，第一个拿到的胜出
 * - 单个插件搜索 8 秒、整次 20 秒（含本插件那一轮）
 * - 换来的音源标为不精确（approximate），不进原歌曲的音源缓存；队列里仍是原歌曲
 * 插件返回什么都可能：搜索结果为空、不是数组、字段畸形、抛错、卡住，都只当这个插件没找到
 */
import type { IGetMediaSourceParams, IGetMediaSourceResult } from '@appTypes/infra/pluginManager';
import { LOCAL_PLUGIN_NAME } from '@common/constant';
import { pickSimilarMusic, similarSearchTitle } from './similarMusic';

type IMediaSourceRequest = IGetMediaSourceParams & { hash: string };

/** 换源用到的外部能力（播放器装配时注入，测试时替换） */
export interface ISimilarSourceDeps {
    /** 「播放失败时尝试更换音源」是否开启 */
    isEnabled(): boolean;
    /** 可用来换源的插件：已启用、能搜歌、能取音源，按用户排序 */
    getPlugins(): ReadonlyArray<{ hash: string; platform: string }>;
    /** 在指定插件里搜歌（第 1 页） */
    search(hash: string, query: string): Promise<unknown>;
    /** 取原歌曲的音源（本插件按音质回退 → 歌曲自带音源；带缓存与在途去重） */
    getOwnSource(params: IMediaSourceRequest): Promise<IGetMediaSourceResult | null>;
    /** 取其他插件里相似歌的音源（不走缓存：结果不精确，也不能被别的请求复用） */
    getMediaSource(params: IMediaSourceRequest): Promise<IGetMediaSourceResult | null>;
}

/** 一次取音源的换源选项 */
export interface ISimilarFetchOptions {
    /** 允许换成其他插件里的相似歌（只在播放时；切换音质不换） */
    allowSimilarFallback: boolean;
    /** 本插件给的地址已确认播不了：跳过本插件与歌曲自带音源，只找相似歌 */
    similarOnly?: boolean;
    /** 已切到别的歌：不再继续找 */
    isStale(): boolean;
}

/** 时限（毫秒）；测试时缩短 */
interface ITimeouts {
    search: number;
    budget: number;
}

/** 相似歌搜索时每个插件取前几条候选 */
const SIMILAR_CANDIDATES = 2;

const DEFAULT_TIMEOUTS: ITimeouts = {
    /** 单个插件搜索的时限 */
    search: 8000,
    /** 一整次取音源的总时限（含本插件那一轮） */
    budget: 20000,
};

const TIMEOUT = Symbol('timeout');

/** 限时等待：超时返回 TIMEOUT（原 Promise 不再等），出错照常抛出 */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<typeof TIMEOUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** 搜索结果里的前几条候选；不是数组、条目不是对象的都丢掉 */
function toCandidates(result: unknown): IMusic.IMusicItem[] {
    const data = (result as { data?: unknown } | null | undefined)?.data;
    if (!Array.isArray(data)) return [];
    return data
        .slice(0, SIMILAR_CANDIDATES)
        .filter((item): item is IMusic.IMusicItem => !!item && typeof item === 'object');
}

/**
 * 播放取音源：先本插件（及歌曲自带音源），拿不到且开关开着时再到其他插件找相似歌。
 * 开关关或不允许换源时，与直接调 getMediaSource 完全一致
 */
export async function fetchWithSimilarFallback(
    params: IMediaSourceRequest,
    opts: ISimilarFetchOptions,
    deps: ISimilarSourceDeps,
    timeouts: ITimeouts = DEFAULT_TIMEOUTS,
): Promise<IGetMediaSourceResult | null> {
    // 本地歌不换（换源要联网）
    const allowSimilar =
        opts.allowSimilarFallback &&
        params.musicItem.platform !== LOCAL_PLUGIN_NAME &&
        deps.isEnabled();
    if (!opts.similarOnly && !allowSimilar) return deps.getOwnSource(params);
    const deadline = Date.now() + timeouts.budget;
    let ownError: unknown;
    let hasOwnError = false;
    if (!opts.similarOnly) {
        try {
            const own = await deps.getOwnSource(params);
            if (own?.url) return own;
        } catch (e) {
            hasOwnError = true;
            ownError = e;
        }
    }
    const similar = allowSimilar ? await trySimilar(params, opts, deps, deadline, timeouts) : null;
    if (similar) return { ...similar, approximate: true };
    // 相似歌也没有：本插件出错就照原样报错，与开关关时一致
    if (hasOwnError) throw ownError;
    return null;
}

/** 遍历其他插件，第一个能解析出音源的胜出 */
async function trySimilar(
    params: IMediaSourceRequest,
    opts: ISimilarFetchOptions,
    deps: ISimilarSourceDeps,
    deadline: number,
    timeouts: ITimeouts,
): Promise<IGetMediaSourceResult | null> {
    const target = params.musicItem;
    const query = similarSearchTitle(target);
    if (!query) return null;
    for (const plugin of deps.getPlugins()) {
        if (plugin.platform === target.platform) continue;
        if (opts.isStale() || Date.now() >= deadline) return null;
        const source = await resolveForeign(plugin.hash, query, params, opts, deps, {
            deadline,
            searchTimeout: timeouts.search,
        });
        if (source) return source;
    }
    return null;
}

/** 在一个插件里搜同一首、取最佳匹配、再取它的音源；任何一步失败都返回 null */
async function resolveForeign(
    hash: string,
    query: string,
    params: IMediaSourceRequest,
    opts: ISimilarFetchOptions,
    deps: ISimilarSourceDeps,
    limits: { deadline: number; searchTimeout: number },
): Promise<IGetMediaSourceResult | null> {
    try {
        const searched = await withTimeout(
            deps.search(hash, query),
            Math.min(limits.searchTimeout, limits.deadline - Date.now()),
        );
        if (searched === TIMEOUT) return null;
        const match = pickSimilarMusic(params.musicItem, toCandidates(searched));
        const remaining = limits.deadline - Date.now();
        if (!match || opts.isStale() || remaining <= 0) return null;
        const source = await withTimeout(
            deps.getMediaSource({ ...params, hash, musicItem: match }),
            remaining,
        );
        // 只认插件给的音源，不用搜索结果自带的直链（与 Android 一致）
        if (source === TIMEOUT || !source?.url || source.origin !== 'plugin') return null;
        return source;
    } catch {
        return null;
    }
}

/**
 * 播放出错（地址拿到了但播不了）后换源重试的守门：每次加载最多换一次。
 * 不换的情况：开关关；本地歌曲（换源要联网）；这次加载已经换过（换来的也播不了，照常按「播放失败时」处理）。
 * 换源进行中同一个旧源又报错（如 HLS 致命错误与 audio onerror 先后到达）时忽略，不打断换源
 */
export class SimilarRetryGuard {
    private claimedLoadSeq = -1;
    private retrying = false;

    constructor(private readonly isEnabled: () => boolean) {}

    /** 播放出错时调用：返回 true 表示已接手（发起相似歌重试，或重试进行中），false 由调用方按失败处理 */
    handle(item: IMedia.IMediaBase | null, loadSeq: number, retry: () => Promise<void>): boolean {
        if (loadSeq === this.claimedLoadSeq) return this.retrying;
        if (!item || item.platform === LOCAL_PLUGIN_NAME || !this.isEnabled()) return false;
        this.claimedLoadSeq = loadSeq;
        this.retrying = true;
        retry().finally(() => {
            if (this.claimedLoadSeq === loadSeq) this.retrying = false;
        });
        return true;
    }
}
