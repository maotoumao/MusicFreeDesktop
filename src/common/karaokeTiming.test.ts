import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { IParsedLrcItem, IParsedLrcSegment } from '@common/lyricParser';
import {
    MAX_KARAOKE_SEGMENTS,
    collectBackgroundNeighbors,
    extrapolateLyricClock,
    findNextLineTime,
    pickSegments,
    resolveLineEnd,
    resolveSegmentSpans,
    spanProgress,
} from './karaokeTiming';

const seg = (time: number, text = 'x', end?: number): IParsedLrcSegment =>
    end === undefined ? { time, text } : { time, end, text };

/** 用「m / b + 起点」描述一组行：m10 是 10 秒开始的主行，b12 是 12 秒开始的背景行 */
function lines(...specs: string[]): IParsedLrcItem[] {
    return specs.map((spec, index) => {
        const item: IParsedLrcItem = { time: Number(spec.slice(1)), lrc: spec, index };
        if (spec[0] === 'b') item.isBackground = true;
        return item;
    });
}

describe('pickSegments', () => {
    it('returns the array itself when every segment is usable', () => {
        const segments = [seg(1), seg(2)];
        assert.equal(pickSegments(segments), segments);
    });

    it('rejects missing, empty and oversized arrays', () => {
        assert.equal(pickSegments(undefined), undefined);
        assert.equal(pickSegments('la la'), undefined);
        assert.equal(pickSegments([]), undefined);
        const tooMany = Array.from({ length: MAX_KARAOKE_SEGMENTS + 1 }, (_, i) => seg(i));
        assert.equal(pickSegments(tooMany), undefined);
        assert.equal(pickSegments(tooMany.slice(1))?.length, MAX_KARAOKE_SEGMENTS);
    });

    it('rejects the whole line when any segment is malformed', () => {
        assert.equal(pickSegments([seg(1), null]), undefined);
        assert.equal(pickSegments([seg(1), { time: 2 }]), undefined);
        assert.equal(pickSegments([seg(1), { time: 2, text: 3 }]), undefined);
        assert.equal(pickSegments([seg(1), { time: NaN, text: 'a' }]), undefined);
        assert.equal(pickSegments([seg(1), { time: '2', text: 'a' }]), undefined);
    });
});

describe('resolveSegmentSpans', () => {
    it('keeps a known end', () => {
        assert.deepEqual(resolveSegmentSpans([seg(1, 'a', 1.5), seg(2, 'b', 2.4)]), [
            { time: 1, end: 1.5 },
            { time: 2, end: 2.4 },
        ]);
    });

    it('falls back to the next segment, then the line end, then the next line', () => {
        const segments = [seg(1), seg(2), seg(3)];
        assert.deepEqual(resolveSegmentSpans(segments, 4, 6), [
            { time: 1, end: 2 },
            { time: 2, end: 3 },
            { time: 3, end: 4 },
        ]);
        assert.deepEqual(resolveSegmentSpans(segments, undefined, 6)[2], { time: 3, end: 6 });
    });

    it('ends the last segment at its start when nothing else is known', () => {
        assert.deepEqual(resolveSegmentSpans([seg(1), seg(3)])[1], { time: 3, end: 3 });
    });

    it('does not use the line end for segments that are not last', () => {
        // 中间片段缺 end 只看下一片段，不会一路擦到行尾
        assert.deepEqual(resolveSegmentSpans([seg(1), seg(2, 'b', 2.5)], 9)[0], {
            time: 1,
            end: 2,
        });
    });

    it('skips fallbacks that are not finite or earlier than the start', () => {
        assert.deepEqual(resolveSegmentSpans([seg(5, 'a', 4)], 3, 8), [{ time: 5, end: 8 }]);
        assert.deepEqual(resolveSegmentSpans([seg(5, 'a', NaN)], Infinity, 2), [
            { time: 5, end: 5 },
        ]);
    });

    it('never produces NaN for malformed segments', () => {
        const spans = resolveSegmentSpans(
            [seg(1), { time: NaN, text: 'a' }, { time: undefined as any, text: 'b' }],
            10,
        );
        for (const span of spans) {
            assert.ok(Number.isFinite(span.time) && Number.isFinite(span.end));
            assert.ok(span.end >= span.time);
        }
    });
});

describe('spanProgress', () => {
    it('is 0 before, 1 after and linear in between', () => {
        assert.equal(spanProgress(10, 12, 9), 0);
        assert.equal(spanProgress(10, 12, 10), 0);
        assert.equal(spanProgress(10, 12, 10.5), 0.25);
        assert.equal(spanProgress(10, 12, 12), 1);
        assert.equal(spanProgress(10, 12, 99), 1);
    });

    it('treats a zero-length segment as sung once reached', () => {
        assert.equal(spanProgress(10, 10, 9.99), 0);
        assert.equal(spanProgress(10, 10, 10), 1);
    });

    it('is 0 for an unknown position', () => {
        assert.equal(spanProgress(10, 12, NaN), 0);
    });
});

describe('findNextLineTime', () => {
    it('skips background lines and lines starting at the same time', () => {
        const items = lines('m10', 'b11', 'm10', 'b12', 'm15', 'm20');
        assert.equal(findNextLineTime(items, 0), 15);
        assert.equal(findNextLineTime(items, 1), 15);
        assert.equal(findNextLineTime(items, 4), 20);
        assert.equal(findNextLineTime(items, 5), undefined);
    });

    it('only looks a bounded number of lines ahead', () => {
        const items = lines('m1', ...Array.from({ length: 40 }, () => 'b2'), 'm3');
        assert.equal(findNextLineTime(items, 0), undefined);
        assert.equal(findNextLineTime(items, 39), 3);
    });

    it('tolerates an out-of-range index', () => {
        assert.equal(findNextLineTime(lines('m1'), 5), undefined);
        assert.equal(findNextLineTime([], 0), undefined);
    });
});

describe('resolveLineEnd', () => {
    const line = (end?: number): IParsedLrcItem => ({ time: 10, lrc: '', index: 0, end });

    it('prefers the line end, then the next line, then stays open', () => {
        assert.equal(resolveLineEnd(line(12), 15), 12);
        assert.equal(resolveLineEnd(line(), 15), 15);
        assert.equal(resolveLineEnd(line()), Infinity);
    });

    it('ignores an end before the start', () => {
        assert.equal(resolveLineEnd(line(8), 15), 15);
        assert.equal(resolveLineEnd(line(NaN), 9), Infinity);
    });
});

describe('collectBackgroundNeighbors', () => {
    it('takes background lines adjacent to the current line on both sides', () => {
        const items = lines('m1', 'b2', 'm5', 'b6', 'b7', 'm9', 'b10');
        assert.deepEqual(collectBackgroundNeighbors(items, 2), [1, 3, 4]);
        assert.deepEqual(collectBackgroundNeighbors(items, 0), [1]);
        assert.deepEqual(collectBackgroundNeighbors(items, 5), [4, 3, 6]);
    });

    it('takes leading background lines before the first line is reached', () => {
        assert.deepEqual(collectBackgroundNeighbors(lines('b0', 'b1', 'm2'), -1), [0, 1]);
        assert.deepEqual(collectBackgroundNeighbors(lines('m0', 'b1'), -1), []);
    });

    it('is bounded no matter how many background lines there are', () => {
        const items = lines(
            ...Array.from({ length: 50 }, () => 'b1'),
            'm2',
            ...Array.from({ length: 50 }, () => 'b3'),
        );
        assert.deepEqual(collectBackgroundNeighbors(items, 50), [49, 48, 47, 51, 52, 53]);
    });

    it('returns nothing for lyrics without background lines', () => {
        assert.deepEqual(collectBackgroundNeighbors(lines('m1', 'm2', 'm3'), 1), []);
        assert.deepEqual(collectBackgroundNeighbors([], -1), []);
    });
});

describe('extrapolateLyricClock', () => {
    it('advances by elapsed time times rate', () => {
        const clock = { position: 30, at: 1_000_000, rate: 1 };
        assert.equal(extrapolateLyricClock(clock, 1_000_000), 30);
        assert.equal(extrapolateLyricClock(clock, 1_000_500), 30.5);
        assert.equal(extrapolateLyricClock({ ...clock, rate: 1.5 }, 1_000_400), 30.6);
    });

    it('stays put while paused', () => {
        assert.equal(
            extrapolateLyricClock({ position: 30, at: 1_000_000, rate: 0 }, 1_009_000),
            30,
        );
    });

    it('caps how far it runs ahead of the last sample', () => {
        const clock = { position: 30, at: 1_000_000, rate: 1 };
        assert.equal(extrapolateLyricClock(clock, 1_060_000), 32);
    });

    it('does not run backwards when the sample is from the future', () => {
        assert.equal(extrapolateLyricClock({ position: 30, at: 1_000_000, rate: 1 }, 999_000), 30);
    });

    it('returns NaN without a usable sample', () => {
        assert.ok(Number.isNaN(extrapolateLyricClock(undefined, 1)));
        assert.ok(Number.isNaN(extrapolateLyricClock(null, 1)));
        assert.ok(Number.isNaN(extrapolateLyricClock({ position: NaN, at: 1, rate: 1 }, 1)));
        assert.equal(extrapolateLyricClock({ position: 5, at: NaN, rate: 1 }, 1), 5);
    });
});
