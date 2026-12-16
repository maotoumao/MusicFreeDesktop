import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bindFxExports, decodeUtf8, encodeUtf8, readCString } from './fxAbi';

const NAMES = [
    'fx_create',
    'fx_destroy',
    'fx_configure',
    'fx_set_chain',
    'fx_last_error',
    'fx_set_param',
    'fx_process',
    'fx_flush',
    'fx_take_stats',
    'fx_alloc',
    'fx_free',
    'fx_builtin_list',
];

describe('UTF-8', () => {
    it('编码与 Node 一致，解码能还原（含中文与补充平面字符）', () => {
        for (const s of ['abc', '演唱会', 'id-😀-x', '']) {
            const bytes = encodeUtf8(s);
            assert.deepEqual([...bytes], [...Buffer.from(s, 'utf-8')]);
            assert.equal(decodeUtf8(bytes), s);
        }
    });

    it('坏字节解成 U+FFFD，不抛错', () => {
        assert.equal(decodeUtf8(Uint8Array.from([0x61, 0xff, 0xe6, 0x62])), 'a��b');
    });

    it('readCString 读到 NUL 为止，NULL 指针为空串', () => {
        const memory = new WebAssembly.Memory({ initial: 1 });
        new Uint8Array(memory.buffer).set([...Buffer.from('{"a":1}'), 0, 0x41], 100);
        assert.equal(readCString(memory, 100, 1000), '{"a":1}');
        assert.equal(readCString(memory, 0, 1000), '');
        assert.equal(readCString(memory, 100, 3), '{"a');
    });
});

describe('bindFxExports', () => {
    const memory = new WebAssembly.Memory({ initial: 1 });

    it('认带下划线前缀的导出，并先跑 _initialize', () => {
        let initialized = 0;
        const raw: Record<string, unknown> = { memory, _initialize: () => initialized++ };
        for (const name of NAMES) raw[`_${name}`] = () => 7;
        const wasm = bindFxExports(raw as WebAssembly.Exports);
        assert.equal(initialized, 1);
        assert.equal(wasm.fx_create(48000, 2), 7);
    });

    it('缺导出或缺 memory 时抛错', () => {
        const raw: Record<string, unknown> = { memory };
        for (const name of NAMES.slice(1)) raw[name] = () => 0;
        assert.throws(() => bindFxExports(raw as WebAssembly.Exports), /fx_create/);
        assert.throws(() => bindFxExports({} as WebAssembly.Exports), /memory/);
    });
});
