import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLyricLines, normalizeLyricSource } from './normalizeLyricLines';

/** 构造一行插件返回的原始数据 */
const L = (start: unknown, original: unknown, extra: Record<string, unknown> = {}) => ({
    start,
    original,
    ...extra,
});

describe('normalizeLyricLines', () => {
    it('gives up on lines that are not an array, too long, or have no valid line', () => {
        assert.equal(normalizeLyricLines(undefined), undefined);
        assert.equal(normalizeLyricLines(null), undefined);
        assert.equal(normalizeLyricLines('x'), undefined);
        assert.equal(normalizeLyricLines({ length: 1, 0: L(0, 'a') }), undefined);
        assert.equal(normalizeLyricLines([]), undefined);
        assert.equal(normalizeLyricLines([null, 1, 'x', L(-1, 'a')]), undefined);

        const many = (n: number) => Array.from({ length: n }, (_, i) => L(i, 'a'));
        assert.equal(normalizeLyricLines(many(3001)), undefined);
        assert.equal(normalizeLyricLines(many(3000))?.length, 3000);
    });

    it('drops lines that are not objects or have an invalid start', () => {
        const out = normalizeLyricLines([
            null,
            42,
            'str',
            [],
            L(-1, 'neg'),
            L(NaN, 'nan'),
            L(Infinity, 'inf'),
            L('100', 'strnum'),
            { original: 'nostart' },
            L(0, 'ok0'),
            L(100, 'ok'),
        ]);
        assert.deepStrictEqual(out, [
            { start: 0, original: 'ok0' },
            { start: 100, original: 'ok' },
        ]);
    });

    it('treats an invalid end as unknown and normalizes voice / isBackground', () => {
        const out = normalizeLyricLines([
            L(100, 'a', { end: 50 }),
            L(200, 'b', { end: NaN }),
            L(300, 'c', { end: '400' }),
            L(400, 'd', { end: 400 }),
            L(500, 'e', { end: 900, voice: '', isBackground: 1 }),
            L(600, 'f', { voice: 'v1', isBackground: true }),
            L(700, 'g', { voice: 7, isBackground: 'true', unknownField: 1 }),
        ]);
        assert.deepStrictEqual(out, [
            { start: 100, original: 'a' },
            { start: 200, original: 'b' },
            { start: 300, original: 'c' },
            { start: 400, original: 'd', end: 400 },
            { start: 500, original: 'e', end: 900 },
            { start: 600, original: 'f', voice: 'v1', isBackground: true },
            { start: 700, original: 'g' },
        ]);
    });

    it('drops a line without displayable original, but only the text for other roles', () => {
        const out = normalizeLyricLines([
            L(0, '   '),
            L(1, undefined),
            L(2, 123),
            L(3, []),
            L(4, [{ start: 4, text: '' }]),
            L(5, [{ start: 5, text: '  ' }]),
            L(6, [{ start: 6, text: 5 }]),
            L(7, 'keep', { translation: '  ', romanization: { a: 1 } }),
            L(8, 'keep2', { translation: [{ start: 8, text: 1 }], romanization: 'ro' }),
            L(9, ' untrimmed '),
        ]);
        assert.deepStrictEqual(out, [
            { start: 7, original: 'keep' },
            { start: 8, original: 'keep2', romanization: 'ro' },
            { start: 9, original: ' untrimmed ' },
        ]);
    });

    it('drops a text with more than 300 segments or a non-string segment text', () => {
        const segs = (n: number) => Array.from({ length: n }, (_, i) => ({ start: i, text: 'a' }));
        assert.equal(normalizeLyricLines([L(0, segs(301))]), undefined);

        const out = normalizeLyricLines([
            L(0, segs(300)),
            L(0, 'x', { translation: segs(301) }),
            L(0, 'y', { translation: [{ start: 0, text: 'ok' }, null] }),
            L(0, 'z', { translation: [{ start: 0, text: 'ok' }, 5] }),
        ])!;
        assert.equal((out[0].original as ILyric.ILyricSegment[]).length, 300);
        assert.deepStrictEqual(out.slice(1), [
            { start: 0, original: 'x' },
            { start: 0, original: 'y' },
            { start: 0, original: 'z' },
        ]);
    });

    it('degrades segments to a string when their timing is invalid', () => {
        const cases: Array<[string, unknown[], Record<string, unknown>]> = [
            [
                'start is not a number',
                [
                    { start: 'x', text: 'ab' },
                    { start: 1100, text: 'cd' },
                ],
                {},
            ],
            [
                'start is negative',
                [
                    { start: -5, text: 'ab' },
                    { start: 1100, text: 'cd' },
                ],
                {},
            ],
            ['start is missing', [{ text: 'ab' }, { start: 1100, text: 'cd' }], {}],
            [
                'before line start',
                [
                    { start: 999, text: 'ab' },
                    { start: 1100, text: 'cd' },
                ],
                {},
            ],
            [
                'after line end',
                [
                    { start: 1000, text: 'ab' },
                    { start: 2001, text: 'cd' },
                ],
                { end: 2000 },
            ],
            [
                'before previous',
                [
                    { start: 1500, text: 'ab' },
                    { start: 1400, text: 'cd' },
                ],
                {},
            ],
        ];
        for (const [name, original, extra] of cases) {
            const out = normalizeLyricLines([L(1000, original, extra)])!;
            assert.equal(out[0].original, 'abcd', name);
        }
    });

    it('keeps segments on the boundaries and skips empty ones', () => {
        const out = normalizeLyricLines([
            L(
                1000,
                [
                    { start: -1, text: '' }, // 空串跳过，不参与时间检查
                    { start: 1000, end: 900, text: 'a' }, // end 小于 start → 未知
                    { start: 1000, end: 1000, text: 'b' }, // 与前一片段同起点、时长为 0
                    { start: 1500, end: 'x', text: 'c' },
                    { start: 2000, end: 2300, text: 'd', extra: 1 }, // 等于行 end
                ],
                { end: 2000 },
            ),
            L(3000, [{ start: 999999, text: 'no upper bound without line end' }]),
        ])!;
        assert.deepStrictEqual(out[0].original, [
            { start: 1000, text: 'a' },
            { start: 1000, text: 'b', end: 1000 },
            { start: 1500, text: 'c' },
            { start: 2000, text: 'd', end: 2300 },
        ]);
        assert.deepStrictEqual(out[1].original, [
            { start: 999999, text: 'no upper bound without line end' },
        ]);
    });

    it('rounds to integer milliseconds and sorts stably by start', () => {
        const out = normalizeLyricLines([
            L(300.4, 'c', { end: 400.5 }),
            L(100, 'a1'),
            L(100, 'a2'),
            L(99.6, 'a3'),
            L(0.4, [{ start: 0.4, end: 10.6, text: 'z' }]),
        ]);
        assert.deepStrictEqual(out, [
            { start: 0, original: [{ start: 0, text: 'z', end: 11 }] },
            { start: 100, original: 'a1' },
            { start: 100, original: 'a2' },
            { start: 100, original: 'a3' },
            { start: 300, original: 'c', end: 401 },
        ]);
    });

    it('checks ranges and order on the raw values, before rounding', () => {
        const out = normalizeLyricLines([
            // end 取整后是 0，但原值早于 start
            L(0, 'a', { end: -0.4 }),
            L(10.4, 'b', { end: 10.3 }),
            // 片段原值早于行起点，取整后却相等
            L(10.4, [{ start: 10.3, text: 'early' }]),
            // 片段原值晚于行 end
            L(20, [{ start: 30.4, text: 'late' }], { end: 30.3 }),
            // 片段原值倒序
            L(40, [
                { start: 40.4, text: 'x' },
                { start: 40.3, text: 'y' },
            ]),
            // 片段 end 原值早于自己的 start
            L(50, [{ start: 50.4, end: 50.3, text: 'e' }]),
            // 合规：取整后顺序不变
            L(60.4, [
                { start: 60.4, end: 60.6, text: 'o' },
                { start: 60.6, text: 'k' },
            ]),
        ]);
        assert.deepStrictEqual(out, [
            { start: 0, original: 'a' },
            { start: 10, original: 'b' },
            { start: 10, original: 'early' },
            { start: 20, original: 'late', end: 30 },
            { start: 40, original: 'xy' },
            { start: 50, original: [{ start: 50, text: 'e' }] },
            {
                start: 60,
                original: [
                    { start: 60, text: 'o', end: 61 },
                    { start: 61, text: 'k' },
                ],
            },
        ]);
    });
});

describe('normalizeLyricSource', () => {
    it('passes line-level fields through untouched when there are no valid lines', () => {
        assert.deepStrictEqual(normalizeLyricSource({ rawLrc: 'r', translation: 't', lrc: 'u' }), {
            lrc: 'u',
            rawLrc: 'r',
            translation: 't',
            romanization: undefined,
            lines: undefined,
        });
        // 行级路径不替旧插件纠正类型，行为与以前一致
        const legacy = normalizeLyricSource({ rawLrc: 7, translation: 8, lines: 'x' });
        assert.equal(legacy.rawLrc, 7);
        assert.equal(legacy.translation, 8);
        assert.equal(legacy.lines, undefined);
    });

    it('validates lines and only accepts a string romanization', () => {
        const out = normalizeLyricSource({ romanization: 'ro', lines: [L(5.5, 'a'), null] });
        assert.equal(out.romanization, 'ro');
        assert.deepStrictEqual(out.lines, [{ start: 6, original: 'a' }]);
        assert.equal(
            normalizeLyricSource({ rawLrc: 'r', romanization: 5 }).romanization,
            undefined,
        );
    });

    it('drops non-string top-level texts when lines are valid', () => {
        const out = normalizeLyricSource({
            rawLrc: 1,
            translation: 7,
            romanization: {},
            lines: [L(0, 'a')],
        });
        assert.deepStrictEqual(out, {
            lrc: undefined,
            rawLrc: undefined,
            translation: undefined,
            romanization: undefined,
            lines: [{ start: 0, original: 'a' }],
        });

        const kept = normalizeLyricSource({ rawLrc: 'r', translation: 't', lines: [L(0, 'a')] });
        assert.equal(kept.rawLrc, 'r');
        assert.equal(kept.translation, 't');
    });
});
