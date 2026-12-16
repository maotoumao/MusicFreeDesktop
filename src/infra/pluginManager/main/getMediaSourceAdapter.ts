/**
 * pluginManager — getMediaSource 适配器（主进程）
 *
 * 在主进程中实现音质回退和重试逻辑：
 * 1. 按音质偏好顺序依次尝试
 * 2. 每个音质尝试 2 次（初次 + 150ms 延迟重试）
 * 3. normalizer 返回 null 表示该音质不可用，跳过重试直接下一个音质
 * 4. 单次调用 10s、整次插件解析 20s 超时（对齐 Android sourceResolver）：超时就不再试插件的其他音质
 * 5. 插件取不到（含超时、没有插件）时，按同一顺序用条目自带的内嵌音源 source[q] → qualities[q].url，
 *    最后是直链 url（与 Android sourceResolver 一致）
 * 6. 实际音质与请求的不同（音质回退）时标记 approximate
 * 7. 下载用时（downloadable）只收 http(s) 的 progressive 直链，HLS / DASH 跳过继续找下一个
 *
 * 此适配器在主进程运行，直接调用 callPluginMethod（无 IPC 开销）。
 */

import type {
    IGetMediaSourceParams,
    IGetMediaSourceResult,
    ICallPluginMethodParams,
} from '@appTypes/infra/pluginManager';
import { QUALITY_KEYS } from '@common/constant';
import delay from '@common/delay';
import { normalizeMediaSource } from './mediaSource';

/** 调用插件方法的函数类型（由 PluginManager 注入） */
type CallPluginMethodFn = (params: ICallPluginMethodParams) => Promise<any>;

const RETRY_DELAY_MS = 150;

/** 单次 getMediaSource 超时（毫秒） */
const CALL_TIMEOUT_MS = 10000;

/** 整次插件解析的总预算（毫秒） */
const RESOLVE_BUDGET_MS = 20000;

const TIMEOUT = Symbol('timeout');

/** 限时等待：超时返回 TIMEOUT（原 Promise 不再等），出错照常抛出 */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMEOUT> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<typeof TIMEOUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT), ms);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** 是否可下载的 http(s) progressive 直链：http(s) scheme + 后缀非 HLS / DASH（剥掉 query / fragment 后判断） */
function isDownloadableUrl(url: string): boolean {
    const lower = url.toLowerCase();
    if (!lower.startsWith('http://') && !lower.startsWith('https://')) return false;
    const clean = lower.split('#')[0].split('?')[0];
    return !clean.endsWith('.m3u8') && !clean.endsWith('.mpd');
}

/**
 * 构建音质尝试顺序。
 * 从请求的音质开始，按 qualityFallbackOrder 方向排列。
 */
function buildQualityOrder(
    requestedQuality: IMusic.IQualityKey,
    qualityOrder: IMusic.IQualityKey[],
    fallbackDirection: 'higher' | 'lower',
): IMusic.IQualityKey[] {
    const idx = QUALITY_KEYS.indexOf(requestedQuality);
    if (idx === -1) return [requestedQuality];

    const result: IMusic.IQualityKey[] = [requestedQuality];

    if (fallbackDirection === 'higher') {
        // 向高音质回退：从当前往上
        for (let i = idx + 1; i < QUALITY_KEYS.length; i++) {
            result.push(QUALITY_KEYS[i]);
        }
        // 然后向低音质
        for (let i = idx - 1; i >= 0; i--) {
            result.push(QUALITY_KEYS[i]);
        }
    } else {
        // 向低音质回退：从当前往下
        for (let i = idx - 1; i >= 0; i--) {
            result.push(QUALITY_KEYS[i]);
        }
        // 然后向高音质
        for (let i = idx + 1; i < QUALITY_KEYS.length; i++) {
            result.push(QUALITY_KEYS[i]);
        }
    }

    // 过滤出 qualityOrder 中包含的音质
    return result.filter((q) => qualityOrder.includes(q));
}

/** getMediaSource adapter 所需的参数（含 hash） */
export interface IGetMediaSourceAdapterParams extends IGetMediaSourceParams {
    /** 插件 hash；为空表示没有插件，只用条目自带的音源 */
    hash: string;
    /** 下载用：只收 http(s) 的 progressive 直链 */
    downloadable?: boolean;
}

/** 测试用：缩短超时 */
interface ITimeouts {
    call: number;
    budget: number;
}

/**
 * getMediaSource 适配器（主进程版本）。
 * 直接调用 callPluginMethod，无 IPC 开销。
 *
 * @param params 请求参数（含 hash）
 * @param callPluginMethod 调用插件方法的函数
 * @returns 媒体源结果（含实际音质），或 null
 */
export async function getMediaSourceAdapter(
    params: IGetMediaSourceAdapterParams,
    callPluginMethod: CallPluginMethodFn,
    timeouts: ITimeouts = { call: CALL_TIMEOUT_MS, budget: RESOLVE_BUDGET_MS },
): Promise<IGetMediaSourceResult | null> {
    const { musicItem, quality, qualityOrder, qualityFallbackOrder, hash } = params;

    const orderedQualities = buildQualityOrder(quality, qualityOrder, qualityFallbackOrder);
    const accept = (source: IGetMediaSourceResult | null) =>
        !!source?.url && (!params.downloadable || isDownloadableUrl(source.url));
    // 旧插件只给 headers、url 放在同档 qualities[q].url 时记下的 headers（见 tryEmbeddedSource）
    const legacyHeaders = new Map<IMusic.IQualityKey, Record<string, string>>();

    const fromPlugin = hash
        ? await tryPluginSource(
              { musicItem, orderedQualities, hash, accept, legacyHeaders, timeouts },
              callPluginMethod,
          )
        : null;
    const source: IGetMediaSourceResult | null = fromPlugin
        ? { ...fromPlugin, origin: 'plugin' }
        : tryEmbeddedSource(musicItem, orderedQualities, accept, legacyHeaders);
    if (!source) return null;
    // 实际音质与请求的不同：这条音源与「歌曲 + 请求音质」不精确对应，不进 URL 缓存
    return source.quality === quality ? source : { ...source, approximate: true };
}

/** 在插件上按音质顺序调 getMediaSource，取第一个可用的结果；超时或预算用完返回 null */
async function tryPluginSource(
    ctx: {
        musicItem: IMusic.IMusicItem;
        orderedQualities: IMusic.IQualityKey[];
        hash: string;
        accept: (source: IGetMediaSourceResult | null) => boolean;
        legacyHeaders: Map<IMusic.IQualityKey, Record<string, string>>;
        timeouts: ITimeouts;
    },
    callPluginMethod: CallPluginMethodFn,
): Promise<IGetMediaSourceResult | null> {
    const { musicItem, orderedQualities, hash, accept, legacyHeaders, timeouts } = ctx;
    const deadline = Date.now() + timeouts.budget;
    for (const currentQuality of orderedQualities) {
        // 每个音质最多尝试 2 次
        for (let attempt = 0; attempt < 2; attempt++) {
            if (attempt > 0) {
                if (deadline - Date.now() <= RETRY_DELAY_MS) break;
                await delay(RETRY_DELAY_MS);
            }
            const remaining = deadline - Date.now();
            if (remaining <= 0) return null;

            try {
                const result = await withTimeout(
                    callPluginMethod({
                        hash,
                        method: 'getMediaSource',
                        args: [musicItem, currentQuality],
                    }),
                    Math.min(timeouts.call, remaining),
                );
                // 插件后端卡住：其他音质走同一个后端，不再试，交给条目兜底
                if (result === TIMEOUT) return null;

                if (result?.url) {
                    const source = { ...result, quality: result.quality ?? currentQuality };
                    if (accept(source)) return source;
                } else if (result?.headers) {
                    legacyHeaders.set(currentQuality, result.headers);
                }

                // null / 无 url / 不可用（如下载时拿到 HLS）：这一档没有，跳到下一音质
                break;
            } catch (err: any) {
                // 网络/临时错误，继续重试
                console.warn(
                    `[getMediaSource] Attempt ${attempt + 1} failed for quality ${currentQuality}:`,
                    err?.message ?? '',
                );
            }
        }
    }

    return null;
}

/**
 * 条目自带的内嵌音源 / 直链兜底（对应 Android sourceResolver 的 #tryEmbedded）：
 * 按音质顺序逐档先看 source[q]（可带 headers / maxAge / 响度元数据），再看 qualities[q].url；
 * 都没有再用直链 url，直链没有音质信息，记作 standard。
 * 旧插件兼容：插件对某档只给了 headers 时，命中同档 qualities[q].url 才带上这份 headers（其他档不带）
 */
function tryEmbeddedSource(
    musicItem: IMusic.IMusicItem,
    orderedQualities: IMusic.IQualityKey[],
    accept: (source: IGetMediaSourceResult | null) => boolean,
    legacyHeaders: Map<IMusic.IQualityKey, Record<string, string>>,
): IGetMediaSourceResult | null {
    for (const q of orderedQualities) {
        const embedded = normalizeMediaSource(musicItem.source?.[q], q);
        if (accept(embedded)) return { ...embedded!, origin: 'embedded' };
        // 带了插件 headers 的结果拿不到插件给的 maxAge / cacheControl，不缓存（maxAge 0）
        const headers = legacyHeaders.get(q);
        const fromQualities = normalizeMediaSource(
            { url: musicItem.qualities?.[q]?.url, headers, maxAge: headers ? 0 : undefined },
            q,
        );
        if (accept(fromQualities)) return { ...fromQualities!, origin: 'embedded' };
    }
    const direct = normalizeMediaSource({ url: musicItem.url }, 'standard');
    return accept(direct) ? { ...direct!, origin: 'embedded' } : null;
}
