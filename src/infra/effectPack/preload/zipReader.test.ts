import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import iconv from 'iconv-lite';
import { decodeEntryName } from './zipReader';

describe('decodeEntryName', () => {
    it('标了 UTF-8 的按 UTF-8 解', () => {
        assert.equal(decodeEntryName(Buffer.from('ir/大厅.wav', 'utf-8'), 0x800), 'ir/大厅.wav');
    });

    it('没标 UTF-8：合法 UTF-8 照用，否则按 GBK（Windows 中文系统打的包）', () => {
        assert.equal(decodeEntryName(Buffer.from('ir/大厅.wav', 'utf-8'), 0), 'ir/大厅.wav');
        assert.equal(decodeEntryName(iconv.encode('ir/大厅.wav', 'gbk'), 0), 'ir/大厅.wav');
    });

    it('反斜杠原样保留（不改成斜杠，避免撞名）', () => {
        assert.equal(decodeEntryName(Buffer.from('ir\\a.wav'), 0), 'ir\\a.wav');
    });
});
