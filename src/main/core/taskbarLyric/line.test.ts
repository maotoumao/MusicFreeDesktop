import assert from 'node:assert/strict';
import test from 'node:test';

import type { IParsedLrcItem } from '@common/lyricParser';
import { toTaskbarLine } from './line';

const line = (extra: Partial<IParsedLrcItem>): IParsedLrcItem => ({
    time: 10,
    lrc: '傍晚的风',
    index: 0,
    ...extra,
});

test('没有歌词行时为空', () => {
    assert.equal(toTaskbarLine(null), null);
    assert.equal(toTaskbarLine(undefined), null);
});

test('没有逐字时间就只给整行', () => {
    assert.deepEqual(toTaskbarLine(line({ translation: 'Evening wind' }), 15), {
        text: '傍晚的风',
        translation: 'Evening wind',
        start: 10,
        words: undefined,
    });
});

test('逐字时间按现有规则补齐结束时间', () => {
    const lrcSegments = [
        { time: 10, text: '傍晚' },
        { time: 11, end: 11.5, text: '的' },
        { time: 12, text: '风' },
    ];
    const words = [
        { text: '傍晚', start: 10, end: 11 },
        { text: '的', start: 11, end: 11.5 },
    ];
    assert.deepEqual(toTaskbarLine(line({ lrcSegments }), 15)?.words, [
        ...words,
        { text: '风', start: 12, end: 15 },
    ]);
    // 不知道下一句什么时候开始：到点即唱完
    assert.deepEqual(toTaskbarLine(line({ lrcSegments }))?.words, [
        ...words,
        { text: '风', start: 12, end: 12 },
    ]);
});

test('逐字数据不合格时退回整行', () => {
    const lrcSegments = [{ time: NaN, text: '傍晚' }];
    assert.equal(toTaskbarLine(line({ lrcSegments }))?.words, undefined);
});
