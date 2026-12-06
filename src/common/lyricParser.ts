import { buildStructuredItems, foldLineBreaks, formatLrcTimestamp } from './structuredLyric';

const metaReg = /\[(.+):(.+)\]/g;

type LyricMeta = Record<string, any>;

interface IOptions {
    musicItem?: IMusic.IMusicItem;
    translation?: string;
    /** 音译：标准行级 LRC 或纯文本 */
    romanization?: string;
    /** 结构化歌词（已校验）。非空时原文取自它，不读 raw */
    lines?: ILyric.ILyricLine[];
}

/** 一段带时间的文字（逐字 / 逐词） */
export interface IParsedLrcSegment {
    /** 开始时间 s */
    time: number;
    /** 结束时间 s，未知时没有 */
    end?: number;
    /** 文字；一行的各片段按顺序直接拼接就是整行 */
    text: string;
}

export interface IParsedLrcItem {
    /** 时间 s */
    time: number;
    /** 歌词（原文整行） */
    lrc: string;
    /** 翻译（整行） */
    translation?: string;
    /** 位置 */
    index: number;
    /** 音译（整行） */
    romanization?: string;
    /** 结束时间 s，未知时没有 */
    end?: number;
    /** 原文的逐字片段；只有行级时间时没有 */
    lrcSegments?: IParsedLrcSegment[];
    /** 译文的逐字片段 */
    translationSegments?: IParsedLrcSegment[];
    /** 音译的逐字片段 */
    romanizationSegments?: IParsedLrcSegment[];
    /** 是否为背景人声；背景行不会成为当前行 */
    isBackground?: boolean;
    /** 演唱者标识，只表示「相同 / 不同」 */
    voice?: string;
}

export default class LyricParser {
    public hasTranslation = false;
    public hasRomanization = false;
    /** 歌词是否来自结构化数据（lines） */
    public readonly isStructured: boolean = false;

    private _musicItem?: IMusic.IMusicItem;

    private meta: LyricMeta;
    private lrcItems: Array<IParsedLrcItem>;
    /**
     * 结构化歌词用：下标 i → 不晚于 i 的最后一个非背景行的下标（没有为 -1）。
     * 预先算好，getPosition 不必每次往回跳过背景行，保持 O(log n)
     */
    private lastMainIndex?: number[];

    get musicItem() {
        return this._musicItem;
    }

    constructor(raw: string, options?: IOptions) {
        // init
        this._musicItem = options?.musicItem;
        let translation = options?.translation;
        const romanization = options?.romanization;

        if (options?.lines?.length) {
            this.isStructured = true;
            // 结构化歌词的时间已是最终值，不读 raw 及其中的 offset
            this.meta = {};
            this.lrcItems = buildStructuredItems(
                options.lines,
                { translation, romanization },
                (tag) => this.parseTime(tag),
            );
            this.hasTranslation = this.lrcItems.some((item) => !!item.translation);
            this.hasRomanization = this.lrcItems.some((item) => !!item.romanization);
            let lastMain = -1;
            this.lastMainIndex = this.lrcItems.map((item, i) => {
                if (!item.isBackground) lastMain = i;
                return lastMain;
            });
            return;
        }

        if (!raw && translation) {
            raw = translation;
            translation = undefined;
        }

        const { lrcItems, meta } = this.parseLyricImpl(raw);
        this.meta = meta;
        this.lrcItems = lrcItems;

        if (translation) {
            this.hasTranslation = this.mergeByTime('translation', translation);
        }
        if (romanization && typeof romanization === 'string') {
            this.hasRomanization = this.mergeByTime('romanization', romanization);
        }
    }

    /**
     * 当前行：起点不晚于 position 的非背景行里起点最晚的一行。
     * Binary search: find the last lrcItem where time <= position, O(log n)
     */
    getPosition(position: number): IParsedLrcItem | null {
        position = position - (this.meta?.offset ?? 0);
        const items = this.lrcItems;

        if (!items.length || position < items[0].time) {
            return null;
        }

        let lo = 0;
        let hi = items.length - 1;
        while (lo <= hi) {
            const mid = (lo + hi) >>> 1;
            if (items[mid].time <= position) {
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        // 背景行不抢当前行；行的 end 不参与判断，重叠或有间隙时上一行都留到下一行开始
        return items[this.lastMainIndex ? this.lastMainIndex[hi] : hi] ?? null;
    }

    /** current 之后的下一个非背景行；没有 current 时返回第一个非背景行 */
    getNextItem(current?: IParsedLrcItem | null): IParsedLrcItem | null {
        const items = this.lrcItems;
        let next = current ? current.index + 1 : 0;
        while (items[next]?.isBackground) {
            ++next;
        }
        return items[next] ?? null;
    }

    getLyricItems() {
        return this.lrcItems;
    }

    getMeta() {
        return this.meta;
    }

    toString(options?: { withTimestamp?: boolean; type?: 'raw' | 'translation' }) {
        const { type = 'raw', withTimestamp = true } = options || {};

        // 结构化歌词只导出标准行级 LRC：一行一个时间戳，毫秒舍入到百分之一秒。
        // 背景行不导出：行级 LRC 表达不了背景人声，写进去会在别的播放器或重新导入时变成主行
        if (this.isStructured) {
            return this.lrcItems
                .filter((item) => !item.isBackground)
                .map((item) => {
                    const text = (type === 'raw' ? item.lrc : item.translation) ?? '';
                    if (!withTimestamp) return text;
                    // 行内换行折叠成空格，保证导出的每一行都带时间戳
                    return `${formatLrcTimestamp(Math.round(item.time * 1000))} ${foldLineBreaks(text)}`;
                })
                .join('\r\n');
        }

        if (withTimestamp) {
            return this.lrcItems
                .map(
                    (item) =>
                        `${this.timeToLrctime(item.time)} ${
                            type === 'raw' ? item.lrc : item.translation
                        }`,
                )
                .join('\r\n');
        } else {
            return this.lrcItems
                .map((item) => (type === 'raw' ? item.lrc : item.translation))
                .join('\r\n');
        }
    }

    /** 把译文 / 音译按时间戳配到原文行上；没有可配的行时返回 false */
    private mergeByTime(role: 'translation' | 'romanization', text: string): boolean {
        // 只用得到行，不解析元数据：插件给的译文 / 音译不必过那条会回溯的元数据正则
        const roleItems = this.parseLyricImpl(text, true).lrcItems;
        if (roleItems.length === 0) return false;

        // Two-pointer merge: both arrays are sorted by time
        let p2 = 0;
        for (let p1 = 0; p1 < this.lrcItems.length; ++p1) {
            const lrcItem = this.lrcItems[p1];
            while (p2 < roleItems.length - 1 && roleItems[p2].time < lrcItem.time) {
                ++p2;
            }
            lrcItem[role] = roleItems[p2].time === lrcItem.time ? roleItems[p2].lrc : '';
        }
        return true;
    }

    /** [xx:xx.xx] => x s */
    private parseTime(timeStr: string): number {
        let result = 0;
        const nums = timeStr.slice(1, timeStr.length - 1).split(':');
        for (let i = 0; i < nums.length; ++i) {
            result = result * 60 + +nums[i];
        }
        return result;
    }
    /** x s => [xx:xx.xx] */
    private timeToLrctime(sec: number) {
        const min = Math.floor(sec / 60);
        sec = sec - min * 60;
        const secInt = Math.floor(sec);
        const secFloat = sec - secInt;
        return `[${min.toFixed(0).padStart(2, '0')}:${secInt
            .toString()
            .padStart(2, '0')}.${secFloat.toFixed(2).slice(2)}]`;
    }

    private parseMetaImpl(metaStr: string) {
        if (metaStr === '') {
            return {};
        }
        const metaArr = metaStr.match(metaReg) ?? [];
        const meta: any = {};
        let k, v;
        for (const m of metaArr) {
            k = m.substring(1, m.indexOf(':'));
            v = m.substring(k.length + 2, m.length - 1);
            if (k === 'offset') {
                meta[k] = +v / 1000;
            } else {
                meta[k] = v;
            }
        }
        return meta;
    }

    /** @param skipMeta 不解析首个时间标签之前的元数据（[ti:…]、[offset:…]），meta 返回空对象 */
    private parseLyricImpl(raw: string, skipMeta = false) {
        raw = raw.trim();

        const timeRegLocal = /\[[\d:.]+\]/g;
        const rawLrcs = raw.split(timeRegLocal);
        const rawTimes = raw.match(timeRegLocal) ?? [];
        const len = rawTimes.length;

        const meta = skipMeta ? {} : this.parseMetaImpl(rawLrcs[0].trim());

        // Use cursor instead of shift() to avoid O(n²) array re-indexing
        let cursor = 1;
        const rawLrcItems: Array<IParsedLrcItem> = [];

        for (let i = 0; i < len; ++i) {
            let counter = 0;
            while (rawLrcs[cursor] === '') {
                ++counter;
                ++cursor;
            }
            const lrc = rawLrcs[cursor]?.trim() ?? '';
            for (let j = i; j < i + counter; ++j) {
                rawLrcItems.push({
                    time: this.parseTime(rawTimes[j]),
                    lrc,
                    index: 0,
                });
            }
            i += counter;
            if (i < len) {
                rawLrcItems.push({
                    time: this.parseTime(rawTimes[i]),
                    lrc,
                    index: 0,
                });
            }
            ++cursor;
        }

        // Sort by time, then reassign continuous indices
        rawLrcItems.sort((a, b) => a.time - b.time);
        for (let i = 0; i < rawLrcItems.length; ++i) {
            rawLrcItems[i].index = i;
        }

        let lrcItems = rawLrcItems;
        if (lrcItems.length === 0 && raw.length) {
            lrcItems = raw.split('\n').map((line, index) => ({
                time: 0,
                lrc: line,
                index,
            }));
        }

        return {
            lrcItems,
            meta,
        };
    }
}
