import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import LyricParser, { type IParsedLrcItem } from './lyricParser';
import { formatLrcTimestamp } from './structuredLyric';

type Line = ILyric.ILyricLine;

/** 构造一行已校验的结构化歌词 */
const L = (start: number, original: ILyric.ILyricText, extra: Partial<Line> = {}): Line => ({
    start,
    original,
    ...extra,
});

const structured = (lines: Line[], top: { translation?: any; romanization?: any } = {}) =>
    new LyricParser('', { lines, ...top });

const pick = <K extends keyof IParsedLrcItem>(parser: LyricParser, key: K) =>
    parser.getLyricItems().map((item) => item[key]);

describe('LyricParser: line-level lyrics', () => {
    const raw = '[ti:标题]\n[offset:500]\n[00:01.00]一\n[00:05.50]二\n[00:10.00][00:20.00]三';

    it('parses lines, meta and translation as before', () => {
        const parser = new LyricParser(raw, {
            translation: '[00:01.00]one\n[00:10.00]three',
        });
        assert.equal(parser.isStructured, false);
        assert.deepStrictEqual(parser.getMeta(), { ti: '标题', offset: 0.5 });
        assert.deepStrictEqual(parser.getLyricItems(), [
            { time: 1, lrc: '一', index: 0, translation: 'one' },
            { time: 5.5, lrc: '二', index: 1, translation: '' },
            { time: 10, lrc: '三', index: 2, translation: 'three' },
            { time: 20, lrc: '三', index: 3, translation: '' },
        ]);
        assert.equal(parser.hasTranslation, true);
        assert.equal(parser.hasRomanization, false);
        // offset 0.5s：position 要先减去它
        assert.equal(parser.getPosition(1.4), null);
        assert.equal(parser.getPosition(1.5)?.lrc, '一');
        assert.equal(parser.getPosition(100)?.index, 3);
        assert.equal(parser.getNextItem(null)?.index, 0);
        assert.equal(parser.getNextItem(parser.getLyricItems()[1])?.index, 2);
        assert.equal(parser.getNextItem(parser.getLyricItems()[3]), null);
        assert.equal(
            parser.toString(),
            '[00:01.00] 一\r\n[00:05.50] 二\r\n[00:10.00] 三\r\n[00:20.00] 三',
        );
        assert.equal(parser.toString({ withTimestamp: false }), '一\r\n二\r\n三\r\n三');
    });

    it('adds no new keys when there is no romanization', () => {
        const parser = new LyricParser('[00:01.00]a', { romanization: undefined, lines: [] });
        assert.deepStrictEqual(parser.getLyricItems(), [{ time: 1, lrc: 'a', index: 0 }]);
        assert.deepStrictEqual(new LyricParser('plain\ntext').getLyricItems(), [
            { time: 0, lrc: 'plain', index: 0 },
            { time: 0, lrc: 'text', index: 1 },
        ]);
    });

    it('merges a top-level romanization the same way as the translation', () => {
        const text = '[00:01.00]x\n[00:10.00]z';
        const asTranslation = new LyricParser(raw, { translation: text });
        const asRomanization = new LyricParser(raw, { romanization: text });
        assert.deepStrictEqual(
            pick(asRomanization, 'romanization'),
            pick(asTranslation, 'translation'),
        );
        assert.deepStrictEqual(pick(asRomanization, 'romanization'), ['x', '', 'z', '']);
        assert.equal(asRomanization.hasRomanization, true);
        assert.equal(asRomanization.hasTranslation, false);
        assert.equal('translation' in asRomanization.getLyricItems()[0], false);
    });
});

describe('LyricParser: structured source selection', () => {
    it('reads the original from lines and ignores rawLrc and its offset', () => {
        const parser = new LyricParser('[offset:5000]\n[00:01.00]raw line', {
            lines: [
                L(1000, 'A'),
                L(
                    2000,
                    [
                        { start: 2000, end: 2500, text: 'B' },
                        { start: 2500, text: 'C' },
                    ],
                    { end: 3000 },
                ),
            ],
        });
        assert.equal(parser.isStructured, true);
        assert.deepStrictEqual(parser.getMeta(), {});
        assert.deepStrictEqual(parser.getLyricItems(), [
            { time: 1, lrc: 'A', index: 0 },
            {
                time: 2,
                lrc: 'BC',
                index: 1,
                end: 3,
                lrcSegments: [
                    { time: 2, text: 'B', end: 2.5 },
                    { time: 2.5, text: 'C' },
                ],
            },
        ]);
        assert.equal(parser.getPosition(1.5)?.lrc, 'A');
        assert.equal(parser.hasTranslation, false);
        assert.equal(parser.hasRomanization, false);
    });

    it('carries inline roles, voice and isBackground onto the item', () => {
        const parser = structured([
            L(1000, 'A', {
                translation: [{ start: 1000, text: '甲' }],
                romanization: 'a',
                voice: 'v1',
                isBackground: true,
            }),
        ]);
        assert.deepStrictEqual(parser.getLyricItems(), [
            {
                time: 1,
                lrc: 'A',
                index: 0,
                translation: '甲',
                translationSegments: [{ time: 1, text: '甲' }],
                romanization: 'a',
                voice: 'v1',
                isBackground: true,
            },
        ]);
        assert.equal(parser.hasTranslation, true);
        assert.equal(parser.hasRomanization, true);
    });
});

describe('LyricParser: merging top-level texts into lines', () => {
    const lines = [
        L(1000, 'A'),
        L(2000, 'B'),
        L(2100, 'bg', { isBackground: true }),
        L(3000, 'C'),
        L(4000, 'D'),
    ];

    it('prefers inline texts per role and never reads the top-level one then', () => {
        const parser = structured(
            [L(1000, 'A'), L(2000, 'B', { translation: '乙(行内)' }), L(3000, 'C')],
            {
                translation: '[00:01.00]甲\n[00:02.00]乙\n[00:03.00]丙',
                romanization: '[00:01.00]a\n[00:02.00]b\n[00:03.00]c',
            },
        );
        assert.deepStrictEqual(pick(parser, 'translation'), [undefined, '乙(行内)', undefined]);
        assert.deepStrictEqual(pick(parser, 'romanization'), ['a', 'b', 'c']);
    });

    it('survives an invalid top-level text', () => {
        // 行内已有译文：顶层那个根本不解析
        const inline = structured([L(1000, 'A', { translation: '甲' })], { translation: 7 });
        assert.deepStrictEqual(pick(inline, 'translation'), ['甲']);
        // 行内没有：非字符串的顶层文本当作没有
        const none = structured([L(1000, 'A')], { translation: 7, romanization: {} });
        assert.deepStrictEqual(pick(none, 'lrc'), ['A']);
        assert.equal(none.hasTranslation, false);
        assert.equal(none.hasRomanization, false);
    });

    it('matches timed texts to the nearest line within 300 ms, skipping background lines', () => {
        // 1300 → A（差 300，恰好）；2100 → B（背景行不参与）；3301 → 超出 C；4000 → D
        const parser = structured(lines, {
            translation: '[00:01.30]甲\n[00:02.10]乙\n[00:03.301]丙\n[00:04.00]丁',
        });
        assert.deepStrictEqual(pick(parser, 'translation'), [
            '甲',
            '乙',
            undefined,
            undefined,
            '丁',
        ]);
        assert.equal('translation' in parser.getLyricItems()[2], false);
        assert.equal(parser.hasTranslation, true);
    });

    it('assigns greedily by ascending difference, each text used once', () => {
        // B-X 差 50 先配；A 只剩 Y（差 450，超限）
        const a = structured([L(1000, 'A'), L(1200, 'B')], {
            translation: '[00:01.15]X\n[00:01.45]Y',
        });
        assert.deepStrictEqual(pick(a, 'translation'), [undefined, 'X']);

        const b = structured([L(1000, 'A'), L(1200, 'B')], {
            translation: '[00:00.90]X\n[00:01.15]Y',
        });
        assert.deepStrictEqual(pick(b, 'translation'), ['X', 'Y']);

        // 同起点的两行（对唱）与两条同时刻的顶层行：按顺序各拿一条
        const c = structured([L(1000, 'A'), L(1000, 'B')], {
            translation: '[00:01.00]X\n[00:01.00]Y',
        });
        assert.deepStrictEqual(pick(c, 'translation'), ['X', 'Y']);

        // 顶层行比结构化行少：只有最近的一行拿到
        const d = structured([L(1000, 'A'), L(1100, 'B'), L(1200, 'C')], {
            translation: '[00:01.10]X',
        });
        assert.deepStrictEqual(pick(d, 'translation'), [undefined, 'X', undefined]);

        // 差值相同：时间靠前的顶层行优先
        const e = structured([L(1000, 'A')], { translation: '[00:01.10]后\n[00:00.90]前' });
        assert.deepStrictEqual(pick(e, 'translation'), ['前']);
    });

    it('ignores empty timed texts and rows without a time tag', () => {
        const parser = structured([L(1000, 'A'), L(2000, 'B')], {
            translation:
                '[ti:标题]\n[00:01.00]\n[00:01.20]甲\n没有时间标签的行\n[00:02.00][00:09.00]乙',
        });
        assert.deepStrictEqual(pick(parser, 'translation'), ['甲', '乙']);
    });

    it('matches plain texts by row number, skipping background lines', () => {
        const parser = structured(lines, {
            translation: '甲\r\n乙\r\n\r\n丁\r\n多出来的',
            romanization: 'a\nb',
        });
        assert.deepStrictEqual(pick(parser, 'translation'), [
            '甲',
            '乙',
            undefined,
            undefined,
            '丁',
        ]);
        assert.deepStrictEqual(pick(parser, 'romanization'), [
            'a',
            'b',
            undefined,
            undefined,
            undefined,
        ]);
    });

    it('only treats leading standard time tags as a timeline', () => {
        // 正文里的 [1]、[1.5]、行中的 [00:01.00] 都不是时间轴 → 纯文本，按序号配
        const parser = structured([L(1000, 'A'), L(2000, 'B'), L(3000, 'C')], {
            translation: '[1] 第一行\n[1.5] 第二行\n见 [00:01.00] 处',
        });
        assert.deepStrictEqual(pick(parser, 'translation'), [
            '[1] 第一行',
            '[1.5] 第二行',
            '见 [00:01.00] 处',
        ]);
    });

    it('gives the same result as sorting every pair, without building them', () => {
        // 参照实现：物化全部 ≤300 ms 的配对，按（差值，行，顶层行）排序后贪心
        const reference = (starts: number[], times: number[]) => {
            const order = times.map((ms, i) => ({ ms, i })).sort((x, y) => x.ms - y.ms);
            const pairs: Array<[number, number, number]> = [];
            starts.forEach((start, t) => {
                order.forEach((cand, c) => {
                    const diff = Math.abs(cand.ms - start);
                    if (diff <= 300) pairs.push([diff, t, c]);
                });
            });
            pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
            const result = new Array<string | undefined>(starts.length).fill(undefined);
            const used = new Set<number>();
            for (const [, t, c] of pairs) {
                if (result[t] !== undefined || used.has(c)) continue;
                result[t] = `t${order[c].i}`;
                used.add(c);
            }
            return result;
        };
        const tag = (ms: number) =>
            `[${String(Math.floor(ms / 60000)).padStart(2, '0')}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}]`;

        // 固定种子的伪随机，时间挤在一起以制造大量并列和争抢
        let seed = 42;
        const rand = (n: number) => {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            return seed % n;
        };
        for (let round = 0; round < 200; ++round) {
            const span = [50, 400, 2000, 20000][round % 4];
            const starts = Array.from({ length: 1 + rand(30) }, () => rand(span)).sort(
                (x, y) => x - y,
            );
            const times = Array.from({ length: rand(30) }, () => rand(span));
            const parser = structured(
                starts.map((start, i) => L(start, `l${i}`)),
                { translation: times.map((ms, i) => `${tag(ms)}t${i}`).join('\n') },
            );
            assert.deepStrictEqual(
                pick(parser, 'translation'),
                reference(starts, times),
                JSON.stringify({ starts, times }),
            );
        }
    });

    it('stays fast when thousands of lines and texts share one window', () => {
        const n = 3000;
        const started = Date.now();
        const parser = structured(
            Array.from({ length: n }, (_, i) => L(60000 + (i % 200), `l${i}`)),
            {
                translation: Array.from(
                    { length: n },
                    (_, i) => `[01:00.${String(i % 300).padStart(3, '0')}]t${i}`,
                ).join('\n'),
            },
        );
        assert.equal(pick(parser, 'translation').filter(Boolean).length, n);
        assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
    });
});

describe('LyricParser: current line with structured lyrics', () => {
    const parser = structured([
        L(500, 'bg0', { isBackground: true }),
        L(1000, 'A', { end: 5000 }),
        L(1500, 'bg1', { isBackground: true }),
        L(3000, 'B', { end: 3500 }), // 与 A 重叠
        L(3200, 'bg2', { isBackground: true }),
        L(9000, 'C'),
        L(9500, 'bg3', { isBackground: true }),
    ]);

    it('never picks a background line', () => {
        assert.equal(parser.getPosition(0.2), null);
        assert.equal(parser.getPosition(0.7), null); // 只有背景行开始了
        assert.equal(parser.getPosition(1.0)?.lrc, 'A');
        assert.equal(parser.getPosition(1.6)?.lrc, 'A');
        assert.equal(parser.getPosition(3.3)?.lrc, 'B');
        assert.equal(parser.getPosition(9.6)?.lrc, 'C');
    });

    it('keeps a line current until the next non-background line starts', () => {
        assert.equal(parser.getPosition(2.99)?.lrc, 'A');
        assert.equal(parser.getPosition(3.0)?.lrc, 'B'); // 重叠：起点最晚的非背景行
        assert.equal(parser.getPosition(4.0)?.lrc, 'B'); // B 的 end 已过，仍是 B
        assert.equal(parser.getPosition(8.99)?.lrc, 'B');
    });

    it('skips background lines when looking for the next line', () => {
        assert.equal(parser.getNextItem(null)?.lrc, 'A');
        assert.equal(parser.getNextItem(parser.getPosition(1.0))?.lrc, 'B');
        assert.equal(parser.getNextItem(parser.getPosition(3.0))?.lrc, 'C');
        assert.equal(parser.getNextItem(parser.getPosition(9.0)), null);
    });
});

describe('LyricParser: exporting structured lyrics', () => {
    it('rounds timestamps to hundredths of a second with carry', () => {
        assert.equal(formatLrcTimestamp(0), '[00:00.00]');
        assert.equal(formatLrcTimestamp(4), '[00:00.00]');
        assert.equal(formatLrcTimestamp(5), '[00:00.01]');
        assert.equal(formatLrcTimestamp(1235), '[00:01.24]');
        assert.equal(formatLrcTimestamp(59994), '[00:59.99]');
        assert.equal(formatLrcTimestamp(59995), '[01:00.00]');
        assert.equal(formatLrcTimestamp(83270), '[01:23.27]');
        assert.equal(formatLrcTimestamp(6000000), '[100:00.00]');
    });

    it('writes standard line-level LRC that the parser can read back', () => {
        const parser = structured([
            L(1234, [
                { start: 1234, text: 'Hel' },
                { start: 1500, text: 'lo' },
            ]),
            L(59995, 'World', { translation: '世界' }),
            L(60500, 'Again'),
        ]);
        assert.equal(parser.toString(), '[00:01.23] Hello\r\n[01:00.00] World\r\n[01:00.50] Again');
        assert.equal(parser.toString({ withTimestamp: false }), 'Hello\r\nWorld\r\nAgain');
        assert.equal(
            parser.toString({ type: 'translation' }),
            '[00:01.23] \r\n[01:00.00] 世界\r\n[01:00.50] ',
        );

        const back = new LyricParser(parser.toString());
        assert.deepStrictEqual(pick(back, 'lrc'), ['Hello', 'World', 'Again']);
        assert.deepStrictEqual(pick(back, 'time'), [1.23, 60, 60.5]);
    });

    it('leaves background lines out of the export', () => {
        const parser = structured([
            L(500, 'ooh', { isBackground: true }),
            L(1000, 'Main one'),
            L(1200, '(yeah)', { isBackground: true, translation: '（耶）' }),
            L(2000, 'Main two', { translation: '第二句' }),
        ]);
        assert.equal(parser.toString(), '[00:01.00] Main one\r\n[00:02.00] Main two');
        assert.equal(parser.toString({ withTimestamp: false }), 'Main one\r\nMain two');
        assert.equal(parser.toString({ type: 'translation' }), '[00:01.00] \r\n[00:02.00] 第二句');
        // 重新导入后不会多出抢当前行的行
        const back = new LyricParser(parser.toString());
        assert.equal(back.getPosition(1.5)?.lrc, 'Main one');
        assert.equal(back.getLyricItems().length, 2);
    });

    it('folds line breaks inside a line so every exported row has a timestamp', () => {
        const parser = structured([L(1000, 'first\nsecond'), L(2000, 'a \r\n\r\n b')]);
        assert.equal(parser.toString(), '[00:01.00] first second\r\n[00:02.00] a b');
        const back = new LyricParser(parser.toString());
        assert.deepStrictEqual(pick(back, 'lrc'), ['first second', 'a b']);
    });
});

describe('LyricParser: extreme structured input', () => {
    const wellFormed = /^\[\d{2,4}:\d{2}\.\d{2}\]$/;

    it('never writes a malformed timestamp', () => {
        for (const ms of [NaN, -1, -Infinity, Infinity, 1e308, Number.MAX_VALUE, 1e21, 2 ** 53]) {
            assert.match(formatLrcTimestamp(ms), wellFormed, String(ms));
        }
        assert.equal(formatLrcTimestamp(NaN), '[00:00.00]');
        assert.equal(formatLrcTimestamp(-5), '[00:00.00]');
        assert.equal(formatLrcTimestamp(Infinity), '[5999:59.99]');
        assert.equal(formatLrcTimestamp(359999990), '[5999:59.99]');
        assert.equal(formatLrcTimestamp(359999980), '[5999:59.98]');

        const parser = structured([L(0, 'a'), L(1e15, 'b'), L(Number.MAX_VALUE, 'c')]);
        const rows = parser.toString().split('\r\n');
        assert.deepStrictEqual(rows, ['[00:00.00] a', '[5999:59.99] b', '[5999:59.99] c']);
        assert.equal(parser.getPosition(10)?.lrc, 'a');
        assert.equal(parser.getPosition(Number.MAX_VALUE)?.lrc, 'c');
    });

    it('ignores top-level time tags that overflow', () => {
        const parser = structured([L(1000, 'A'), L(2000, 'B')], {
            translation: `[${'9'.repeat(400)}:00.00]溢出\n[00:02.00]乙`,
        });
        assert.deepStrictEqual(pick(parser, 'translation'), [undefined, '乙']);

        // 全部溢出：仍是带时间轴的文本，配不上任何行，不退化成按序号配
        const allOverflow = structured([L(1000, 'A'), L(2000, 'B')], {
            translation: `[${'9'.repeat(400)}:00.00]甲\n[${'9'.repeat(17)}:00.00]乙`,
        });
        assert.deepStrictEqual(pick(allOverflow, 'translation'), [undefined, undefined]);
        assert.equal(allOverflow.hasTranslation, false);
    });

    it('folds long runs of whitespace around line breaks in linear time', () => {
        const blank = ' '.repeat(996);
        // 没有换行的长空白：原样保留；有换行的：两侧空白连同换行折叠成一个空格
        const lines = Array.from({ length: 3000 }, (_, i) =>
            L(
                i * 1000,
                i % 2 === 0 ? `a${blank}b` : `a${blank.slice(0, 400)}\n${blank.slice(0, 400)}b`,
            ),
        );
        const started = Date.now();
        const rows = structured(lines).toString().split('\r\n');
        const elapsed = Date.now() - started;

        assert.equal(rows.length, 3000);
        assert.equal(rows[0], `[00:00.00] a${blank}b`);
        assert.equal(rows[1], '[00:01.00] a b');
        assert.ok(rows.every((row, i) => row.endsWith(i % 2 === 0 ? `a${blank}b` : ' a b')));
        // 回溯的正则在这组数据上要跑约 2 s；线性实现是几毫秒
        assert.ok(elapsed < 500, `took ${elapsed} ms`);
    });

    it('folds line breaks the same way a single regex replace would', () => {
        const samples = [
            'a\nb',
            'a \r\n\r\n b',
            'a\n',
            '\nb',
            '\n',
            ' \n ',
            'a\n \n',
            ' \n \nb',
            'a \t\n\t \r \n b \n c',
            'no break',
            '  keeps outer spaces  ',
            '  outer \n kept  ',
            '',
        ];
        const parser = (text: string) => structured([L(0, 'x'), L(1000, text)]);
        for (const text of samples) {
            const expected = text.replace(/\s*[\r\n]+\s*/g, ' ');
            assert.equal(
                parser(text).toString().split('\r\n')[1],
                `[00:01.00] ${expected}`,
                JSON.stringify(text),
            );
        }
    });

    it('stops merging a role once the song would exceed 300000 characters', () => {
        const text = 'y'.repeat(1000);
        // 一条带 300 个时间标签的顶层行：不设限会被放大成 300 × 1000 字
        const tag = (ms: number) =>
            `[${String(Math.floor(ms / 60000)).padStart(2, '0')}:${((ms % 60000) / 1000).toFixed(2).padStart(5, '0')}]`;
        const lines = Array.from({ length: 300 }, (_, i) => L(i * 1000, 'x'));
        const amplified = structured(lines, {
            translation: lines.map((line) => tag(line.start)).join('') + text,
            romanization: lines.map(() => 'r').join('\n'),
        });
        // 行内已有 300 字，余量 299700：译文配进 299 行后停止
        const translations = pick(amplified, 'translation');
        assert.equal(translations.filter(Boolean).length, 299);
        assert.equal(translations[299], undefined);
        // 余量还剩 700：音译（每行 1 字）照常配满
        assert.equal(pick(amplified, 'romanization').filter(Boolean).length, 300);

        // 纯文本同理
        const plain = structured(lines, { translation: lines.map(() => text).join('\n') });
        assert.equal(pick(plain, 'translation').filter(Boolean).length, 299);
    });

    it('does not resume merging a role after a text failed to fit', () => {
        // 行内文字 299990，余量 10：第一条放不下就停，后面放得下的短句也不再配
        const full = [
            ...Array.from({ length: 299 }, (_, i) => L(i * 1000, 'x'.repeat(1000))),
            L(299000, 'x'.repeat(990)),
        ];
        const timed = structured(full, {
            translation: `[00:00.00]${'y'.repeat(11)}\n[00:01.00]short`,
            romanization: `${'r'.repeat(11)}\nshort`,
        });
        assert.equal(timed.hasTranslation, false);
        assert.equal(timed.hasRomanization, false);

        // 放得下的照常配，余量随之减少
        const fits = structured(full, {
            translation: '[00:00.00]12345\n[00:01.00]67890\n[00:02.00]x',
        });
        assert.deepStrictEqual(pick(fits, 'translation').slice(0, 3), [
            '12345',
            '67890',
            undefined,
        ]);
    });

    it('finds the current line among thousands of background lines', () => {
        // 每 500 行才有一行主唱，其余全是背景行
        const lines = Array.from({ length: 3000 }, (_, i) =>
            L(i * 100, `l${i}`, i % 500 === 0 ? {} : { isBackground: true }),
        );
        const parser = structured(lines);
        const expected = (seconds: number) => {
            let found: string | null = null;
            for (const line of lines) {
                if (line.start / 1000 > seconds) break;
                if (!line.isBackground) found = line.original as string;
            }
            return found;
        };
        for (let seconds = -1; seconds < 310; seconds += 0.37) {
            assert.equal(parser.getPosition(seconds)?.lrc ?? null, expected(seconds));
        }

        // 第一行就是背景行：主唱开始前没有当前行
        const lateMain = structured([
            L(0, 'bg', { isBackground: true }),
            L(100, 'bg', { isBackground: true }),
            L(5000, 'main'),
        ]);
        assert.equal(lateMain.getPosition(3), null);
        assert.equal(lateMain.getPosition(5)?.lrc, 'main');

        const started = Date.now();
        for (let i = 0; i < 200000; ++i) parser.getPosition((i % 3000) / 10);
        assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
    });

    it('stays fast when nothing can be matched', () => {
        // 3000 行、3000 条顶层行，全部差 301 ms 以上：每一行都要扫完整个窗口
        const n = 3000;
        const tag = (ms: number) =>
            `[${String(Math.floor(ms / 60000)).padStart(2, '0')}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}]`;
        const started = Date.now();
        const parser = structured(
            Array.from({ length: n }, (_, i) => L(i * 1000, `l${i}`)),
            {
                translation: Array.from(
                    { length: n },
                    (_, i) => `${tag(i * 1000 + 500)}t${i}`,
                ).join('\n'),
                romanization: Array.from({ length: n }, (_, i) => `r${i}`).join('\n'),
            },
        );
        assert.equal(parser.hasTranslation, false);
        assert.equal(pick(parser, 'romanization').filter(Boolean).length, n);
        assert.ok(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
    });
});
