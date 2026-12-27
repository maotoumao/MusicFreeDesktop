/**
 * 逐字歌词绘制器 —— 直接写 DOM，不经过 React。
 *
 * KaraokeText 把片段的起止时间写在元素的 data 属性上；bind() 把它们收集成数组，
 * paint() 每帧按当前位置算出各片段的进度，只把变化了的写回元素的 CSS 变量，
 * 擦色效果由各窗口自己的样式根据这个变量实现。
 *
 * 每帧开销 = 已收集的片段数（当前行与相邻背景行，各至多 300）次比较，
 * 加上进度有变化的那一两个片段的样式写入；与全曲行数无关。
 */
import { spanProgress } from '@common/karaokeTiming';

/** 写在片段元素上的进度变量，0 ~ 1 */
export const KARAOKE_PROGRESS_VAR = '--karaoke-progress';

/** 片段元素：data-karaoke-time / data-karaoke-end 为起止时间（秒） */
const SEGMENT_SELECTOR = '[data-karaoke-time]';
/** 区间元素（背景行）：位置落在区间内时加上 is-active */
const RANGE_SELECTOR = '[data-karaoke-range-start]';
const ACTIVE_CLASS = 'is-active';

/** 一次最多收集多少个片段元素；正常远小于它，只为给异常 DOM 兜底 */
const MAX_BOUND_SEGMENTS = 4200;

/** 进度写入精度：千分之一，足够平滑，也避免每帧因浮点抖动重复写样式 */
const PROGRESS_STEPS = 1000;

interface IBoundSegment {
    el: HTMLElement;
    time: number;
    end: number;
    /** 上次写入的进度，-1 表示还没写过 */
    painted: number;
}

interface IBoundRange {
    el: HTMLElement;
    start: number;
    end: number;
    active: boolean;
}

/** 非有限数一律当 fallback 处理 */
function toNumber(raw: string | undefined, fallback: number): number {
    const value = Number(raw);
    return raw !== undefined && raw !== '' && !Number.isNaN(value) ? value : fallback;
}

export class KaraokePainter {
    private segments: IBoundSegment[] = [];
    private ranges: IBoundRange[] = [];

    /** 没有需要逐帧更新的内容 */
    get isEmpty(): boolean {
        return this.segments.length === 0 && this.ranges.length === 0;
    }

    /** 重新收集 root 下的片段与区间元素；传 null 清空 */
    bind(root: ParentNode | null): void {
        // 不再跟踪的背景行不能停留在高亮状态
        for (const range of this.ranges) {
            if (range.active) range.el.classList.remove(ACTIVE_CLASS);
        }
        this.segments = [];
        this.ranges = [];
        if (!root) return;

        const segmentEls = root.querySelectorAll<HTMLElement>(SEGMENT_SELECTOR);
        const count = Math.min(segmentEls.length, MAX_BOUND_SEGMENTS);
        for (let i = 0; i < count; ++i) {
            const el = segmentEls[i];
            const time = toNumber(el.dataset.karaokeTime, 0);
            const end = Math.max(toNumber(el.dataset.karaokeEnd, time), time);
            this.segments.push({ el, time, end, painted: -1 });
        }

        root.querySelectorAll<HTMLElement>(RANGE_SELECTOR).forEach((el) => {
            const start = toNumber(el.dataset.karaokeRangeStart, 0);
            const end = toNumber(el.dataset.karaokeRangeEnd, Infinity);
            this.ranges.push({ el, start, end, active: false });
        });
    }

    /** 按歌词位置（秒）更新所有已收集的元素 */
    paint(position: number): void {
        for (const segment of this.segments) {
            const progress =
                Math.round(spanProgress(segment.time, segment.end, position) * PROGRESS_STEPS) /
                PROGRESS_STEPS;
            if (progress !== segment.painted) {
                segment.painted = progress;
                segment.el.style.setProperty(KARAOKE_PROGRESS_VAR, String(progress));
            }
        }

        for (const range of this.ranges) {
            const active = position >= range.start && position < range.end;
            if (active !== range.active) {
                range.active = active;
                range.el.classList.toggle(ACTIVE_CLASS, active);
            }
        }
    }
}
