import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'vm';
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
        // 没有 lines 键的旧插件：不替它纠正类型，行为与以前一致
        const legacy = normalizeLyricSource({ rawLrc: 7, translation: 8, lrc: 9 });
        assert.equal(legacy.rawLrc, 7);
        assert.equal(legacy.translation, 8);
        assert.equal(legacy.lrc, 9);
    });

    it('only accepts string top-level fields once the plugin returns a lines key', () => {
        // lines 键存在但校验后无效：走行级路径，坏的顶层字段不能带过 IPC
        const fn = () => {};
        for (const lines of ['x', [], [{ start: -1, original: 'a' }], null, undefined]) {
            assert.deepStrictEqual(
                normalizeLyricSource({ lrc: 9, rawLrc: '[00:01.00]a', translation: fn, lines }),
                {
                    lrc: undefined,
                    rawLrc: '[00:01.00]a',
                    translation: undefined,
                    romanization: undefined,
                    lines: undefined,
                },
            );
            const out = normalizeLyricSource({ rawLrc: { a: fn }, translation: {}, lines });
            assert.equal(out.rawLrc, undefined);
            assert.equal(out.translation, undefined);
            assert.doesNotThrow(() => structuredClone(out));
        }
        // 插件返回的不是对象：没有 lines 键，也没有可读的字段
        assert.deepStrictEqual(normalizeLyricSource('oops'), {
            lrc: undefined,
            rawLrc: undefined,
            translation: undefined,
            romanization: undefined,
            lines: undefined,
        });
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

describe('normalizeLyricLines: untrusted plugin data', () => {
    /** base 的副本，外加读取就抛错的属性 keys */
    const throwing = (keys: string | string[], base: Record<string, unknown> = {}) => {
        const target = { ...base };
        for (const key of [keys].flat()) {
            Object.defineProperty(target, key, {
                enumerable: true,
                get() {
                    throw new Error(`getter ${key}`);
                },
            });
        }
        return target;
    };

    it('falls back to the line-level fields when reading lines throws', () => {
        const badLines = [
            [L(0, 'ok'), throwing('start', { original: 'x' })],
            [L(0, 'ok'), throwing('original', { start: 1 })],
            [L(0, 'ok'), throwing('isBackground', L(1, 'x'))],
            [L(0, [{ start: 0, text: 'a' }, throwing('text', { start: 1 })])],
            [L(0, [throwing('start', { text: 'a' })])],
            new Proxy([L(0, 'ok')], {
                get(target, key, receiver) {
                    if (key === '0') throw new Error('proxy');
                    return Reflect.get(target, key, receiver);
                },
            }),
        ];
        for (const lines of badLines) {
            assert.throws(() => normalizeLyricLines(lines));
            assert.deepStrictEqual(normalizeLyricSource({ rawLrc: 'r', translation: 't', lines }), {
                lrc: undefined,
                rawLrc: 'r',
                translation: 't',
                romanization: undefined,
                lines: undefined,
            });
        }
        // lines 这个属性本身读取就抛
        const source = normalizeLyricSource(throwing('lines', { rawLrc: 'r' }));
        assert.equal(source.rawLrc, 'r');
        assert.equal(source.lines, undefined);
    });

    it('keeps valid lines when a top-level field throws, and never lets romanization throw', () => {
        const lines = [L(0, 'a')];
        const out = normalizeLyricSource(
            throwing(['lrc', 'rawLrc', 'translation', 'romanization'], { lines }),
        );
        assert.deepStrictEqual(out, {
            lrc: undefined,
            rawLrc: undefined,
            translation: undefined,
            romanization: undefined,
            lines: [{ start: 0, original: 'a' }],
        });

        assert.equal(normalizeLyricSource(throwing('romanization', { rawLrc: 'r' })).rawLrc, 'r');
        // 行级路径读 rawLrc 抛错：照旧向外抛，由调用方当作取词失败
        assert.throws(() => normalizeLyricSource(throwing('rawLrc')));
    });

    it('returns plain data that survives IPC even for cyclic or exotic input', () => {
        const line: any = L(1000, [{ start: 1000, text: 'A' }], { voice: 'v' });
        line.self = line;
        line.fn = () => {};
        line.original[0].parent = line;
        const lines: any[] = [line];
        lines.push(lines); // 数组里放自己
        const source: any = { lines, lrc: () => {}, rawLrc: { toString: () => 'x' } };
        source.self = source;

        const out = normalizeLyricSource(source);
        assert.deepStrictEqual(out, {
            lrc: undefined,
            rawLrc: undefined,
            translation: undefined,
            romanization: undefined,
            lines: [{ start: 1000, original: [{ start: 1000, text: 'A' }], voice: 'v' }],
        });
        assert.deepStrictEqual(structuredClone(out), out);
        assert.doesNotThrow(() => JSON.stringify(out));
        // 输出不引用插件的对象
        assert.notEqual(out.lines![0], line);
        assert.notEqual((out.lines![0].original as ILyric.ILyricSegment[])[0], line.original[0]);
    });

    it('handles objects created in another realm', () => {
        const fromSandbox = vm.runInNewContext(`({
            romanization: '[00:01.00]ro',
            lines: [
                { start: 1000, end: 2000, original: [{ start: 1000, end: 1500, text: 'A' }] },
                { start: 500, original: 'B', isBackground: true },
            ],
        })`);
        const out = normalizeLyricSource(fromSandbox);
        assert.deepStrictEqual(structuredClone(out.lines), [
            { start: 500, original: 'B', isBackground: true },
            { start: 1000, original: [{ start: 1000, text: 'A', end: 1500 }], end: 2000 },
        ]);
        assert.equal(Object.getPrototypeOf(out.lines![0]), Object.prototype);
        assert.equal(out.romanization, '[00:01.00]ro');
    });

    it('does not recurse into deeply nested values', () => {
        let nested: any = 'leaf';
        for (let i = 0; i < 100000; ++i) nested = [nested];
        let chain: any = { text: 'x', start: 0 };
        for (let i = 0; i < 100000; ++i) chain = { text: chain, start: 0, original: chain };

        const out = normalizeLyricLines([
            L(0, nested),
            L(1, [chain]),
            L(2, 'ok', { translation: nested, romanization: [nested] }),
        ]);
        assert.deepStrictEqual(out, [{ start: 2, original: 'ok' }]);
    });

    it('reads lengths once and never uses the plugin-provided iterator', () => {
        const endless: any[] = [L(0, 'a'), L(1, 'b')];
        endless[Symbol.iterator] = function* forever() {
            for (;;) yield L(0, 'x');
        } as any;
        const segments: any[] = [{ start: 0, text: 'a' }];
        segments[Symbol.iterator] = endless[Symbol.iterator];
        assert.deepStrictEqual(normalizeLyricLines(endless), [
            { start: 0, original: 'a' },
            { start: 1, original: 'b' },
        ]);
        assert.deepStrictEqual(normalizeLyricLines([L(0, segments)]), [
            { start: 0, original: [{ start: 0, text: 'a' }] },
        ]);

        // 声称有天文数字个元素的 Proxy：按长度上限直接放弃，不去遍历
        const huge = new Proxy([L(0, 'a')], {
            get: (target, key, receiver) =>
                key === 'length' ? Number.MAX_SAFE_INTEGER : Reflect.get(target, key, receiver),
        });
        assert.equal(normalizeLyricLines(huge), undefined);
        const badLength = new Proxy([L(0, 'a')], {
            get: (target, key, receiver) =>
                key === 'length' ? 'many' : Reflect.get(target, key, receiver),
        });
        assert.equal(normalizeLyricLines(badLength), undefined);
    });

    it('handles NaN, Infinity, -0 and out-of-range timestamps per the validation table', () => {
        const MAX = Number.MAX_SAFE_INTEGER;
        const out = normalizeLyricLines([
            L(NaN, 'nan'),
            L(Infinity, 'inf'),
            L(-Infinity, '-inf'),
            L(-1e308, 'neg huge'),
            L(1e308, 'beyond safe integers'),
            L(MAX + 2, 'just beyond'),
            L(-0, 'minus zero', { end: -0 }),
            L(5, [{ start: NaN, text: 'a' }]),
            L(6, [{ start: Infinity, text: 'b' }]),
            L(7, [{ start: 7, end: -Infinity, text: 'c' }]),
            L(8, 'd', { end: -Infinity }),
            L(9, 'e', { end: 1e308 }),
            L(10, [{ start: MAX + 2, text: 'f' }]),
            L(11, [{ start: 11, end: 1e308, text: 'g' }]),
            L(MAX, [{ start: MAX, end: MAX, text: 'max' }], { end: MAX }),
        ])!;
        assert.deepStrictEqual(out, [
            { start: 0, original: 'minus zero', end: 0 },
            { start: 5, original: 'a' },
            { start: 6, original: 'b' },
            { start: 7, original: [{ start: 7, text: 'c' }] },
            { start: 8, original: 'd' },
            { start: 9, original: 'e' },
            { start: 10, original: 'f' },
            { start: 11, original: [{ start: 11, text: 'g' }] },
            { start: MAX, original: [{ start: MAX, text: 'max', end: MAX }], end: MAX },
        ]);
        // -0 归成 0，序列化前后一致
        assert.ok(Object.is(out[0].start, 0));
        assert.ok(Object.is(out[0].end, 0));
    });

    it('treats an array as invalid unless its length is an integer within the limit', () => {
        const withLength = (length: unknown) =>
            new Proxy([L(0, 'a')], {
                get: (target, key, receiver) =>
                    key === 'length' ? length : Reflect.get(target, key, receiver),
            });
        // 每次比较都换一个值的对象：先说自己很短，循环时再说自己很长
        let calls = 0;
        const shifty = {
            valueOf: () => (calls++ === 0 ? 1 : Number.MAX_SAFE_INTEGER),
        };
        const bad = [shifty, '1', 1.5, -1, NaN, Infinity, null, undefined, 3001, 2 ** 53];
        for (const length of bad) {
            assert.equal(normalizeLyricLines(withLength(length)), undefined, String(length));
            // 片段数组同理：这段文本无效，原文无效则整行去掉
            assert.equal(
                normalizeLyricLines([L(0, withLength(length))]),
                undefined,
                String(length),
            );
        }
        assert.equal(calls, 0);
        assert.deepStrictEqual(normalizeLyricLines(withLength(1)), [{ start: 0, original: 'a' }]);
        assert.equal(normalizeLyricLines(withLength(0)), undefined);
    });

    it('treats every line as a main line when all of them are background lines', () => {
        const allBackground = normalizeLyricLines([
            L(0, 'a', { isBackground: true }),
            L(1000, 'b', { isBackground: true, voice: 'v' }),
        ]);
        assert.deepStrictEqual(allBackground, [
            { start: 0, original: 'a' },
            { start: 1000, original: 'b', voice: 'v' },
        ]);
        // 去掉无效行之后才判断
        const afterDrop = normalizeLyricLines([
            L(-1, 'invalid main line'),
            L(0, 'a', { isBackground: true }),
        ]);
        assert.deepStrictEqual(afterDrop, [{ start: 0, original: 'a' }]);
        // 有主唱行时保持原样
        const mixed = normalizeLyricLines([L(0, 'a'), L(1000, 'b', { isBackground: true })]);
        assert.deepStrictEqual(mixed, [
            { start: 0, original: 'a' },
            { start: 1000, original: 'b', isBackground: true },
        ]);
    });

    it('gives up on lines once the total text exceeds 300000 characters', () => {
        const text = 'x'.repeat(1000);
        // 恰好 30 万：100 行 × 3 类 × 1000 字
        const lines = Array.from({ length: 100 }, (_, i) =>
            L(i, text, {
                translation: text,
                romanization: [
                    { start: i, text: 'x'.repeat(500) },
                    { start: i, text: 'x'.repeat(500) },
                ],
            }),
        );
        assert.equal(normalizeLyricLines(lines)?.length, 100);
        // 再多一个字就放弃，回到行级路径
        assert.equal(normalizeLyricLines([...lines, L(999, 'y')]), undefined);
        const source = normalizeLyricSource({ rawLrc: 'r', lines: [...lines, L(999, 'y')] });
        assert.equal(source.lines, undefined);
        assert.equal(source.rawLrc, 'r');
        // 被去掉的行和文本不计入
        const withDropped = [...lines.slice(0, 99), L(-1, text), L(500, text, { translation: 7 })];
        assert.equal(normalizeLyricLines(withDropped)?.length, 100);
    });

    it('drops texts longer than 1000 characters and voices longer than 100', () => {
        const out = normalizeLyricLines([
            L(0, 'x'.repeat(1001)),
            L(1, 'x'.repeat(1000)),
            L(2, [
                { start: 2, text: 'y'.repeat(600) },
                { start: 3, text: 'y'.repeat(401) },
            ]),
            L(3, [
                { start: 3, text: 'z'.repeat(600) },
                { start: 4, text: 'z'.repeat(400) },
            ]),
            L(4, 'ok', {
                translation: 't'.repeat(5000),
                romanization: [{ start: 4, text: 'r'.repeat(5000) }],
                voice: 'v'.repeat(101),
            }),
            L(5, 'ok2', { voice: 'v'.repeat(100) }),
        ])!;
        assert.deepStrictEqual(
            out.map((line) => line.start),
            [1, 3, 4, 5],
        );
        assert.equal((out[0].original as string).length, 1000);
        assert.equal((out[1].original as ILyric.ILyricSegment[]).length, 2);
        assert.deepStrictEqual(out[2], { start: 4, original: 'ok' });
        assert.equal(out[3].voice?.length, 100);
    });

    it('degrades every text to a string once the song exceeds 20000 segments', () => {
        const segs = (n: number, start: number) =>
            Array.from({ length: n }, (_, i) => ({ start: start + i, text: 'a' }));
        const song = (lineCount: number, perLine: number, extra = 0) => {
            const lines: any[] = Array.from({ length: lineCount }, (_, i) =>
                L(i * 1000, segs(perLine, i * 1000)),
            );
            if (extra)
                lines.push(
                    L(lineCount * 1000, 'tail', { translation: segs(extra, lineCount * 1000) }),
                );
            return normalizeLyricLines(lines)!;
        };
        const isTimed = (text: unknown) => Array.isArray(text);

        // 恰好 20000：保留
        const atLimit = song(100, 200);
        assert.ok(atLimit.every((line) => isTimed(line.original)));

        // 20001（多出来的一个在译文里，三类文本共用一个预算）：全部降级，行级信息保留
        const over = song(100, 200, 1);
        assert.equal(over.length, 101);
        assert.ok(over.every((line) => !isTimed(line.original) && !isTimed(line.translation)));
        assert.equal(over[0].original, 'a'.repeat(200));
        assert.equal(over[100].translation, 'a');
        assert.deepStrictEqual(
            over.slice(0, 3).map((line) => line.start),
            [0, 1000, 2000],
        );

        // 片段多但文字少：3000 行 × 3 类 × 30 片段（27 万片段、27 万字），全部降级为字符串
        const many = normalizeLyricLines(
            Array.from({ length: 3000 }, (_, i) =>
                L(i * 1000, segs(30, i * 1000), {
                    translation: segs(30, i * 1000),
                    romanization: segs(30, i * 1000),
                }),
            ),
        )!;
        assert.equal(many.length, 3000);
        assert.ok(
            many.every(
                (line) =>
                    typeof line.original === 'string' &&
                    typeof line.translation === 'string' &&
                    typeof line.romanization === 'string',
            ),
        );
        // 最坏体量：3000 行 × 3 类 × 300 片段，文字总量超限，放弃 lines
        const worst = normalizeLyricLines(
            Array.from({ length: 3000 }, (_, i) =>
                L(i * 1000, segs(300, i * 1000), {
                    translation: segs(300, i * 1000),
                    romanization: segs(300, i * 1000),
                }),
            ),
        );
        assert.equal(worst, undefined);
    });
});
