/**
 * 播放用的音源 URL 缓存（只在内存，不落盘），语义与 Android core/player/sourceCache 一致：
 * - 键：platform + id + 请求的音质
 * - 时长按音源的 maxAge（秒）：< 0 或 Infinity 永久，0 不缓存，没给默认 10 分钟
 *   （插件级 cacheControl 已由主进程折算进 maxAge）
 * - 不精确的结果（approximate，音质回退）不缓存
 * - 同一个键同时只解析一次（in-flight 去重）；超上限先清过期、再按最久未用淘汰
 *
 * 只缓存插件 / 内嵌音源的解析结果；本地文件在缓存之前判断，不进缓存。下载不走这里。
 */
import type { IGetMediaSourceResult } from '@appTypes/infra/pluginManager';
import { QUALITY_KEYS } from '@common/constant';

/** 没给 maxAge 时的默认缓存时长（秒） */
const DEFAULT_MAX_AGE_SEC = 10 * 60;

/** 缓存条目上限，超出按最久未用淘汰 */
const MAX_ENTRIES = 1500;

interface ICacheEntry {
    source: IGetMediaSourceResult;
    resolvedAt: number;
    maxAgeMs: number;
}

/** 缓存键：platform + id + 请求的音质（JSON 编码防撞键） */
function sourceCacheKey(ref: IMedia.IMediaBase, quality: IMusic.IQualityKey): string {
    return JSON.stringify([ref.platform, String(ref.id), quality]);
}

/**
 * maxAge（秒）→ 缓存毫秒数：< 0 或 Infinity 永久（Infinity），0 不缓存，> 0 按秒数，
 * 不是数字（含 NaN）按默认 10 分钟
 */
export function computeMaxAgeMs(maxAge: unknown): number {
    if (typeof maxAge !== 'number' || Number.isNaN(maxAge)) {
        return DEFAULT_MAX_AGE_SEC * 1000;
    }
    if (maxAge === Infinity || maxAge < 0) return Infinity;
    return maxAge * 1000;
}

export class SourceCache {
    /** Map 插入序 = 近用序（队首最旧） */
    private readonly entries = new Map<string, ICacheEntry>();
    private readonly inflight = new Map<string, Promise<IGetMediaSourceResult | null>>();

    constructor(private readonly now: () => number = Date.now) {}

    /**
     * 命中缓存直接返回；同一个键有在途解析就复用；否则调 fetch(params)，按 maxAge 写缓存。
     * 键取 params 里的歌曲与请求音质；fetch 返回空或抛错都不写缓存（错误原样抛给调用方）
     */
    async resolve<P extends { musicItem: IMedia.IMediaBase; quality: IMusic.IQualityKey }>(
        fetch: (params: P) => Promise<IGetMediaSourceResult | null>,
        params: P,
    ): Promise<IGetMediaSourceResult | null> {
        const key = sourceCacheKey(params.musicItem, params.quality);
        const cached = this.get(key);
        if (cached) return cached;
        const existing = this.inflight.get(key);
        if (existing) return existing;
        const task: Promise<IGetMediaSourceResult | null> = fetch(params).then((source) => {
            // 期间被失效 / 清空（或已换成新的解析）：迟到的结果不写缓存
            if (source?.url && this.inflight.get(key) === task) this.put(key, source);
            return source;
        });
        this.inflight.set(key, task);
        try {
            return await task;
        } finally {
            if (this.inflight.get(key) === task) this.inflight.delete(key);
        }
    }

    /** 失效这首歌各音质的缓存和在途解析（播放出错、截断续播要拿新链接时用） */
    invalidate(ref: IMedia.IMediaBase): void {
        for (const quality of QUALITY_KEYS) {
            const key = sourceCacheKey(ref, quality);
            this.entries.delete(key);
            this.inflight.delete(key);
        }
    }

    /** 清空全部缓存和在途解析（插件安装 / 卸载 / 更新、重定向或用户变量等设置变化时用） */
    clear(): void {
        this.entries.clear();
        this.inflight.clear();
    }

    private get(key: string): IGetMediaSourceResult | undefined {
        const entry = this.entries.get(key);
        if (!entry) return undefined;
        if (this.isExpired(entry)) {
            this.entries.delete(key);
            return undefined;
        }
        // 命中移到队尾（近用）
        this.entries.delete(key);
        this.entries.set(key, entry);
        return { ...entry.source };
    }

    private put(key: string, source: IGetMediaSourceResult): void {
        if (source.approximate) return;
        const maxAgeMs = computeMaxAgeMs(source.maxAge);
        if (maxAgeMs <= 0) return;
        this.entries.delete(key);
        this.entries.set(key, { source: { ...source }, resolvedAt: this.now(), maxAgeMs });
        this.evictIfNeeded();
    }

    private isExpired(entry: ICacheEntry): boolean {
        return this.now() - entry.resolvedAt >= entry.maxAgeMs;
    }

    /** 超上限：先清过期，仍超再从队首（最久未用）删 */
    private evictIfNeeded(): void {
        if (this.entries.size <= MAX_ENTRIES) return;
        for (const [key, entry] of this.entries) {
            if (this.isExpired(entry)) this.entries.delete(key);
        }
        while (this.entries.size > MAX_ENTRIES) {
            const oldest = this.entries.keys().next().value;
            if (oldest === undefined) break;
            this.entries.delete(oldest);
        }
    }
}

/** 主窗口播放共用的一份缓存 */
export const sourceCache = new SourceCache();
