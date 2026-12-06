import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import LyricParser, { type IParsedLrcItem } from './lyricParser';
import { MAX_LINE_TEXT_LENGTH } from './structuredLyric';

type Line = ILyric.ILyricLine;

const L = (start: number, original: ILyric.ILyricText, extra: Partial<Line> = {}): Line => ({
    start,
    original,
    ...extra,
});

const pick = <K extends keyof IParsedLrcItem>(parser: LyricParser, key: K) =>
    parser.getLyricItems().map((item) => item[key]);

describe('LyricParser: hostile translation / romanization on the line-level path', () => {
    it('does not run the metadata regex over a translation or romanization', () => {
        // 重复的未闭合 [a: 会让元数据正则反复回溯；合并译文 / 音译用不到元数据，不应该去解析
        const hostile = '[a:'.repeat(5000);
        const started = Date.now();
        const parser = new LyricParser('[ti:标题]\n[00:01.00]一\n[00:02.00]二', {
            translation: hostile,
            romanization: hostile,
        });
        const elapsed = Date.now() - started;
        assert.ok(elapsed < 200, `took ${elapsed} ms`);
        // 原文及其元数据照常解析
        assert.deepStrictEqual(parser.getMeta(), { ti: '标题' });
        assert.deepStrictEqual(pick(parser, 'time'), [1, 2]);
        assert.deepStrictEqual(pick(parser, 'lrc'), ['一', '二']);
    });
});

describe('LyricParser: per-text length limit when merging top-level texts', () => {
    const lines = [L(1000, 'A'), L(2000, 'B'), L(3000, 'C')];
    const fits = '乙'.repeat(MAX_LINE_TEXT_LENGTH);
    const tooLong = fits + '乙';

    it('skips an overlong timed row and keeps merging the others', () => {
        const parser = new LyricParser('', {
            lines,
            translation: `[00:01.00]甲\n[00:02.00]${tooLong}\n[00:03.00]丙`,
            romanization: `[00:01.00]a\n[00:02.00]${fits}\n[00:03.00]c`,
        });
        assert.deepStrictEqual(pick(parser, 'translation'), ['甲', undefined, '丙']);
        // 恰好等于上限的照常合入
        assert.deepStrictEqual(pick(parser, 'romanization'), ['a', fits, 'c']);
    });

    it('skips an overlong plain row and keeps pairing the others by row number', () => {
        const parser = new LyricParser('', {
            lines,
            translation: `甲\n${tooLong}\n丙`,
            romanization: `a\n${fits}\nc`,
        });
        assert.deepStrictEqual(pick(parser, 'translation'), ['甲', undefined, '丙']);
        assert.deepStrictEqual(pick(parser, 'romanization'), ['a', fits, 'c']);
    });

    it('does not let an overlong row use up the total budget or end the role', () => {
        // 行内文字 299990，余量 10：超长行直接跳过，后面放得下的短句照常配
        const full = [
            ...Array.from({ length: 299 }, (_, i) => L(i * 1000, 'x'.repeat(1000))),
            L(299000, 'x'.repeat(990)),
        ];
        const parser = new LyricParser('', {
            lines: full,
            translation: `[00:00.00]${tooLong}\n[00:01.00]12345\n[00:02.00]67890`,
            romanization: `${tooLong}\n12345`,
        });
        assert.deepStrictEqual(pick(parser, 'translation').slice(0, 3), [
            undefined,
            '12345',
            '67890',
        ]);
        // 译文用掉了全部余量，音译放不下
        assert.equal(parser.hasRomanization, false);
    });
});
