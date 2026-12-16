/**
 * pluginManager — 音源（MediaSource）规整（主进程）
 *
 * 插件数据不可信，规则与 Android 一致：
 * - 只认自有数据属性：读属性描述符取值，不触发 getter，不采信原型链上的值，键名是 __proto__ 也不会改到原型
 * - 校验与输出用同一次取到的值
 * - loudness（−70～0 LUFS）/ peak（−60～+6 dBFS）各自独立校验，不是有限数或越界的删掉该字段
 * - 规整结果只含协议字段（url / headers / userAgent / quality / size / maxAge / loudness / peak），
 *   是可以安全跨 IPC、写进下载任务 JSON 的普通对象
 */
import { QUALITY_KEYS } from '@common/constant';

type LoudnessKey = 'loudness' | 'peak';
type LoudnessFields = Pick<IPlugin.IMediaSourceResult, LoudnessKey>;
type Predicate = (value: unknown) => value is number;

/** 普通对象：排除 null 与数组 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 闭区间 [min, max] 内的有限数 */
const numberInRange =
    (min: number, max: number): Predicate =>
    (value: unknown): value is number =>
        typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

/** 积分响度（LUFS）接收范围 */
const isLoudness = numberInRange(-70, 0);

/** 峰值（dBFS）接收范围 */
const isPeak = numberInRange(-60, 6);

function isQualityKey(value: unknown): value is IMusic.IQualityKey {
    return (QUALITY_KEYS as unknown[]).includes(value);
}

/** 自有数据属性的值；没有该属性、是访问器属性或只在原型链上都返回 undefined */
function ownValue(source: object, key: string): unknown {
    const desc = Object.getOwnPropertyDescriptor(source, key);
    return desc && 'value' in desc ? desc.value : undefined;
}

/**
 * 取响度字段的校验结果：undefined = 完全没有该字段；null = 有但非法（含访问器属性、只在原型链上）；
 * number = 合法值
 */
function readLoudnessField(
    source: object,
    key: LoudnessKey,
    isValid: Predicate,
): number | null | undefined {
    const desc = Object.getOwnPropertyDescriptor(source, key);
    if (!desc) return key in source ? null : undefined;
    if (!('value' in desc)) return null;
    return isValid(desc.value) ? desc.value : null;
}

/** 只挑出合法的 loudness / peak；非法或缺失的字段不出现在结果里 */
function pickLoudness(source: object): LoudnessFields {
    const out: LoudnessFields = {};
    const loudness = readLoudnessField(source, 'loudness', isLoudness);
    const peak = readLoudnessField(source, 'peak', isPeak);
    if (typeof loudness === 'number') out.loudness = loudness;
    if (typeof peak === 'number') out.peak = peak;
    return out;
}

/**
 * 删掉非法的 loudness / peak，其余字段原样保留；没有要删的就返回原对象。
 * 复制时按属性描述符拷贝，不触发其他字段的 getter；两个字段用校验时那份取值重写
 */
export function omitInvalidLoudness<T extends object>(source: T): T {
    const loudness = readLoudnessField(source, 'loudness', isLoudness);
    const peak = readLoudnessField(source, 'peak', isPeak);
    if (loudness !== null && peak !== null) return source;
    const descriptors: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(source);
    delete descriptors.loudness;
    delete descriptors.peak;
    const snapshot = { loudness, peak };
    for (const key of ['loudness', 'peak'] as const) {
        const value = snapshot[key];
        if (typeof value === 'number') {
            descriptors[key] = { value, writable: true, enumerable: true, configurable: true };
        }
    }
    return Object.defineProperties({}, descriptors) as T;
}

/** headers 只留自有、可枚举、值为字符串的项；不是对象或一项都没有时返回 undefined */
export function pickHeaders(raw: unknown): Record<string, string> | undefined {
    if (!isRecord(raw)) return undefined;
    const headers = ownValue(raw, 'headers');
    if (!isRecord(headers)) return undefined;
    const out: Record<string, string> = {};
    for (const key of Object.keys(headers)) {
        const value = ownValue(headers, key);
        if (typeof value === 'string' && key !== '__proto__') out[key] = value;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * 规整一条音源（getMediaSource 返回值或内嵌的 source[q]），只构造协议字段：
 * - 没有有效 url（非字符串、空串或纯空白）返回 null，表示这一档没有音源
 * - userAgent：headers 里有 User-Agent 键（大小写不敏感）就以它为准，没有才用插件直接给的 userAgent
 * - quality 不是四档之一时取请求的音质
 * - maxAge 为 Infinity 时记作 -1（同样表示永久，写进 JSON 不会变成 null）
 * - 非法的 loudness / peak 删掉
 */
export function normalizeMediaSource(
    raw: unknown,
    quality: IMusic.IQualityKey,
): (IPlugin.IMediaSourceResult & { quality: IMusic.IQualityKey }) | null {
    if (!isRecord(raw)) return null;
    const rawUrl = ownValue(raw, 'url');
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!url) return null;

    const result: IPlugin.IMediaSourceResult & { quality: IMusic.IQualityKey } = { url, quality };
    const rawQuality = ownValue(raw, 'quality');
    if (isQualityKey(rawQuality)) result.quality = rawQuality;

    const headers = pickHeaders(raw);
    if (headers) result.headers = headers;
    const uaKey = Object.keys(headers ?? {}).find((key) => key.toLowerCase() === 'user-agent');
    const userAgent = uaKey === undefined ? ownValue(raw, 'userAgent') : headers![uaKey];
    if (typeof userAgent === 'string' && userAgent) result.userAgent = userAgent;

    const size = ownValue(raw, 'size');
    if (typeof size === 'number' && Number.isFinite(size)) result.size = size;
    const maxAge = ownValue(raw, 'maxAge');
    if (typeof maxAge === 'number' && !Number.isNaN(maxAge)) {
        result.maxAge = maxAge === Infinity ? -1 : maxAge;
    }

    return Object.assign(result, pickLoudness(raw));
}

/** 旧插件的插件级 cacheControl → maxAge：cache 永久（-1）、no-store 不缓存（0）、其余（含 no-cache）用默认 */
export function legacyCacheControlToMaxAge(
    cacheControl: IPlugin.IPluginDefine['cacheControl'],
): number | undefined {
    if (cacheControl === 'cache') return -1;
    if (cacheControl === 'no-store') return 0;
    return undefined;
}

/**
 * 内嵌音源表规整（原地改条目的 source 字段，对应 Android normalizer 的 normalizeEmbeddedSources）：
 * 只看四个音质档的自有数据属性，逐档剔除非法的 loudness / peak、把 maxAge 的 Infinity 记作 -1；
 * 其余键（插件自己的扩展字段）与访问器档原样不动。没有要改的档就不动 source
 */
export function normalizeEmbeddedSources<T>(item: T): T {
    if (!isRecord(item)) return item;
    const sources = ownValue(item, 'source');
    if (!isRecord(sources)) return item;
    let descriptors: PropertyDescriptorMap | undefined;
    for (const quality of QUALITY_KEYS) {
        const source = ownValue(sources, quality);
        if (!isRecord(source)) continue;
        let next = omitInvalidLoudness(source);
        if (ownValue(next, 'maxAge') === Infinity) {
            const copy: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(next);
            copy.maxAge = { value: -1, writable: true, enumerable: true, configurable: true };
            next = Object.defineProperties({}, copy);
        }
        if (next !== source) {
            descriptors ??= Object.getOwnPropertyDescriptors(sources);
            descriptors[quality] = {
                value: next,
                writable: true,
                enumerable: true,
                configurable: true,
            };
        }
    }
    if (descriptors) {
        Object.defineProperty(item, 'source', {
            value: Object.defineProperties({}, descriptors),
            writable: true,
            enumerable: true,
            configurable: true,
        });
    }
    return item;
}
