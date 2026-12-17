import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { copyThrough, PassthroughEngine, WasmFxEngine } from './fxEngine';
import type { IFxWasmExports } from './fxAbi';

const HANDLE = 4096;

/**
 * 用 JS 模拟引擎 C ABI：线性内存 + 简单分配器；fx_process 把交错缓冲乘上 gain；
 * fx_set_chain 在 JSON 首字节不是 '{' 时失败并给出错误串；记录调用
 */
function fakeWasm(gain = 0.5) {
    const memory = new WebAssembly.Memory({ initial: 1 });
    let next = 8192;
    const calls: string[] = [];
    const errorPtr = 64;
    const bytes = () => new Uint8Array(memory.buffer);
    const cstr = (ptr: number) => {
        const end = bytes().indexOf(0, ptr);
        return Buffer.from(bytes().subarray(ptr, end)).toString('utf-8');
    };
    const setError = (text: string) => {
        bytes().set([...Buffer.from(text, 'utf-8'), 0], errorPtr);
    };
    setError('');
    const exports: IFxWasmExports = {
        memory,
        fx_alloc: (n: number): number => {
            const ptr = next;
            next += Math.ceil(n / 8) * 8;
            return ptr;
        },
        fx_free: (): void => {},
        fx_create: (sr: number, ch: number): number => {
            calls.push(`create ${sr} ${ch}`);
            return HANDLE;
        },
        fx_destroy: (h: number): void => {
            calls.push(`destroy ${h}`);
        },
        fx_configure: (): void => {},
        fx_set_chain: (h: number, ptr: number, len: number): number => {
            const json = Buffer.from(bytes().subarray(ptr, ptr + len)).toString('utf-8');
            calls.push(`chain ${h} ${json}`);
            if (json.startsWith('{')) {
                setError('');
                return 0;
            }
            setError('bad json: 节点');
            return 1;
        },
        fx_last_error: (): number => errorPtr,
        fx_set_param: (h: number, node: number, param: number, value: number): void => {
            calls.push(`param ${h} ${cstr(node)} ${cstr(param)} ${value}`);
        },
        fx_process: (_h: number, ptr: number, frames: number): void => {
            const buf = new Float32Array(memory.buffer, ptr, frames * 2);
            for (let i = 0; i < buf.length; i++) buf[i] *= gain;
        },
        fx_flush: (h: number): void => {
            calls.push(`flush ${h}`);
        },
        fx_take_stats: (_h: number, out: number): void => {
            const view = new DataView(memory.buffer, out, 40);
            view.setInt32(0, 1, true);
            view.setInt32(4, 48000, true);
            view.setInt32(8, 2, true);
            view.setBigUint64(16, 1234n, true);
            view.setFloat32(24, 0.5, true);
            view.setFloat32(28, 0.25, true);
        },
        fx_builtin_list: (): number => 0,
    };
    return { exports, calls };
}

const block = (fill: (i: number) => number, n = 128) =>
    Float32Array.from({ length: n }, (_, i) => fill(i));

describe('copyThrough', () => {
    it('单声道输入复制到两个输出声道，没有输入输出静音', () => {
        const out = [new Float32Array(4), new Float32Array(4)];
        copyThrough([Float32Array.from([1, 2, 3, 4])], out);
        assert.deepEqual([...out[1]], [1, 2, 3, 4]);
        copyThrough([], out);
        assert.deepEqual([...out[0]], [0, 0, 0, 0]);
    });
});

describe('PassthroughEngine', () => {
    it('原样输出，建链总成功，没有统计', () => {
        const engine = new PassthroughEngine();
        const out = [new Float32Array(128), new Float32Array(128)];
        engine.process([block((i) => i / 128), block((i) => -i / 128)], out);
        assert.equal(out[1][64], -0.5);
        assert.equal(engine.setChain(), null);
        assert.equal(engine.takeStats(), null);
    });
});

describe('WasmFxEngine', () => {
    it('按句柄交错进出引擎，左右声道不串', () => {
        const { exports, calls } = fakeWasm(0.5);
        const engine = new WasmFxEngine(exports, 48000);
        assert.equal(calls[0], 'create 48000 2');
        const out = [new Float32Array(128), new Float32Array(128)];
        engine.process([block(() => 1), block(() => -1)], out);
        assert.ok(out[0].every((v) => v === 0.5));
        assert.ok(out[1].every((v) => v === -0.5));
    });

    it('单声道输入按双声道送入引擎', () => {
        const { exports } = fakeWasm(1);
        const engine = new WasmFxEngine(exports, 44100);
        const out = [new Float32Array(128), new Float32Array(128)];
        engine.process([block(() => 0.25)], out);
        assert.ok(out[1].every((v) => v === 0.25));
    });

    it('setChain 传 (h, ptr, len)；失败时带回 fx_last_error；setParam 传 NUL 结尾字符串', () => {
        const { exports, calls } = fakeWasm();
        const engine = new WasmFxEngine(exports, 48000);
        assert.equal(engine.setChain('{"version":1,"nodes":[]}'), null);
        assert.equal(engine.setChain('broken'), 'bad json: 节点');
        engine.setParam('eq0', 'bands.3.gain', 2.5);
        engine.setParam('eq0', 'bands.3.gain', NaN);
        engine.flush();
        engine.dispose();
        assert.deepEqual(calls.slice(1), [
            `chain ${HANDLE} {"version":1,"nodes":[]}`,
            `chain ${HANDLE} broken`,
            `param ${HANDLE} eq0 bands.3.gain 2.5`,
            `flush ${HANDLE}`,
            `destroy ${HANDLE}`,
        ]);
    });

    it('takeStats 按 fx_stats_t 布局读出', () => {
        const { exports } = fakeWasm();
        const stats = new WasmFxEngine(exports, 48000).takeStats();
        assert.deepEqual(stats, {
            active: true,
            sampleRate: 48000,
            channels: 2,
            framesProcessed: 1234,
            inputPeak: 0.5,
            outputPeak: 0.25,
            inputRms: 0,
            outputRms: 0,
        });
    });

    it('fx_create 返回 NULL 时构造抛错（processor 据此退回直通）', () => {
        const { exports } = fakeWasm();
        exports.fx_create = () => 0;
        assert.throws(() => new WasmFxEngine(exports, 48000));
    });
});
