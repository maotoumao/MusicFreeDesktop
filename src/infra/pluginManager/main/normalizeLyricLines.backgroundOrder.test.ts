/**
 * 背景行与主行同时开始时的先后：数组顺序不承载信息，归一后主行在前、背景行在后，
 * 背景行才会挂在同时开始的主行下面显示，而不是上一句下面
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import LyricParser from '@common/lyricParser';
import { normalizeLyricLines } from './normalizeLyricLines';

const L = (start: number, original: string, extra: Record<string, unknown> = {}) => ({
    start,
    original,
    ...extra,
});

/** 归一后各行的「原文 / bg」序列 */
const order = (lines: unknown[]) =>
    normalizeLyricLines(lines)?.map((line) =>
        line.isBackground ? `${line.original}/bg` : String(line.original),
    );

describe('normalizeLyricLines: background lines sharing a start', () => {
    it('moves a background line listed before its main line to after it', () => {
        assert.deepEqual(
            order([L(1000, '上一句'), L(2000, '和声', { isBackground: true }), L(2000, '主唱')]),
            ['上一句', '主唱', '和声/bg'],
        );
    });

    it('keeps plugin order among main lines and among background lines', () => {
        assert.deepEqual(
            order([
                L(2000, '和1', { isBackground: true }),
                L(2000, '甲'),
                L(2000, '和2', { isBackground: true }),
                L(2000, '乙'),
                L(1000, '前'),
            ]),
            ['前', '甲', '乙', '和1/bg', '和2/bg'],
        );
    });

    it('still orders by start first: an earlier background line stays before a later main line', () => {
        assert.deepEqual(
            order([L(2000, '主'), L(1500, '和', { isBackground: true }), L(1000, '前')]),
            ['前', '和/bg', '主'],
        );
    });

    it('treats non-true isBackground values as main lines', () => {
        assert.deepEqual(
            order([
                L(2000, '甲', { isBackground: 'yes' }),
                L(2000, '和', { isBackground: true }),
                L(2000, '乙', { isBackground: 1 }),
            ]),
            ['甲', '乙', '和/bg'],
        );
    });

    it('fixes the order of cached lines when they are normalized again, and is stable', () => {
        const cached = [
            L(1000, '上一句'),
            L(2000, '和声', { isBackground: true }),
            L(2000, '主唱'),
        ];
        const once = normalizeLyricLines(cached);
        assert.deepEqual(
            once?.map((line) => line.original),
            ['上一句', '主唱', '和声'],
        );
        assert.deepEqual(normalizeLyricLines(once), once);
    });

    it('keeps the last main line of the group as the current line', () => {
        const lines = normalizeLyricLines([
            L(1000, '上一句'),
            L(2000, '和声', { isBackground: true }),
            L(2000, '甲'),
            L(2000, '乙'),
            L(3000, '下一句'),
        ]);
        const parser = new LyricParser('', { lines });
        assert.deepEqual(
            parser.getLyricItems().map((item) => item.lrc),
            ['上一句', '甲', '乙', '和声', '下一句'],
        );
        assert.equal(parser.getPosition(2.5)?.lrc, '乙');
        assert.equal(parser.getNextItem(parser.getPosition(2.5))?.lrc, '下一句');
    });
});
