import assert from 'node:assert/strict';
import { test } from 'node:test';

import { pickChangeLog, splitChangeLogTag } from './changeLog';

const both = { changeLog: ['【修复】甲'], changeLogEn: ['[Fixed] A'] };

test('中文界面（简体、繁体）与语言未就绪时显示中文', () => {
    assert.deepEqual(pickChangeLog(both, 'zh-CN'), ['【修复】甲']);
    assert.deepEqual(pickChangeLog(both, 'zh-TW'), ['【修复】甲']);
    assert.deepEqual(pickChangeLog(both, ''), ['【修复】甲']);
});

test('其他语言显示英文，缺失或为空时回退中文', () => {
    assert.deepEqual(pickChangeLog(both, 'en-US'), ['[Fixed] A']);
    assert.deepEqual(pickChangeLog({ changeLog: ['甲'] }, 'en-US'), ['甲']);
    assert.deepEqual(pickChangeLog({ changeLog: ['甲'], changeLogEn: [] }, 'en-US'), ['甲']);
});

test('字段类型不对时当空、只留非空字符串，不抛错', () => {
    assert.deepEqual(pickChangeLog({ changeLog: '甲' }, 'zh-CN'), []);
    assert.deepEqual(
        pickChangeLog({ changeLog: ['甲', 1, null, ' '], changeLogEn: 'A' }, 'en-US'),
        ['甲'],
    );
    assert.deepEqual(pickChangeLog({}, 'en-US'), []);
});

test('条数封顶 30，单条中文 200、英文 400', () => {
    const many = Array.from({ length: 100 }, () => 'x'.repeat(1000));
    const zh = pickChangeLog({ changeLog: many }, 'zh-CN');
    assert.equal(zh.length, 30);
    assert.equal(zh[0].length, 200);
    const en = pickChangeLog({ changeLog: ['甲'], changeLogEn: many }, 'en-US');
    assert.equal(en.length, 30);
    assert.equal(en[0].length, 400);
});

test('splitChangeLogTag：拆出中文【】与英文 [] 前缀', () => {
    assert.deepEqual(splitChangeLogTag('【修复】歌词不显示'), { tag: '修复', text: '歌词不显示' });
    assert.deepEqual(splitChangeLogTag('[Fixed] Lyrics missing'), {
        tag: 'Fixed',
        text: 'Lyrics missing',
    });
    assert.deepEqual(splitChangeLogTag('【破坏性变更】甲'), { tag: '破坏性变更', text: '甲' });
});

test('splitChangeLogTag：没有前缀、前缀后没有正文、方括号不是类型词时原样返回', () => {
    for (const line of [
        '修复歌词不显示',
        '【修复】',
        '[#727] 歌词',
        '[a](https://x) 链接',
        '【一二三四五六七八九】过长',
    ]) {
        assert.deepEqual(splitChangeLogTag(line), { tag: null, text: line });
    }
});
