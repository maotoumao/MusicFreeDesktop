/**
 * 卷积湿声峰值补偿：经真实引擎 wasm（native_modules/AudioFx/AudioFx.wasm）的 fx_ir_wet_compensation 求值。
 * 参考值来自引擎仓库的 Python 参考实现，
 * 这里只验证主线程接线（planar 排布、normalize、失败回退），算法正确性由引擎仓库自己的测试负责
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { computeIrCompensation, IrCompensation } from './irCompensation';

const WASM = path.resolve(__dirname, '../../native_modules/AudioFx/AudioFx.wasm');
const SR = 48000;

/** 只带 computeIrCompensation 用到的字段的 AudioBuffer */
function fakeIrBuffer(channels: Float32Array[], sampleRate = SR): AudioBuffer {
    return {
        sampleRate,
        length: channels[0].length,
        numberOfChannels: channels.length,
        duration: channels[0].length / sampleRate,
        getChannelData: (ch: number) => channels[ch],
    } as unknown as AudioBuffer;
}

const tone = (n: number, freq: number, tau: number, amp = 1) =>
    Float32Array.from(
        { length: n },
        (_, i) => amp * Math.exp(-i / (tau * SR)) * Math.sin((2 * Math.PI * freq * i) / SR),
    );

/** 99 Hz 共振 + 弱 2.5 kHz（与参考脚本 resonant() 一致）；normalize 后 comp ≈ −15.054 dB */
function resonantIr(n = SR): Float32Array {
    const low = tone(n, 99, 0.3);
    const high = tone(n, 2500, 0.05, 0.05);
    return low.map((v, i) => v + high[i]);
}
const RESONANT_COMP_DB = -15.054;

const toDb = (x: number) => 20 * Math.log10(x);

describe('卷积湿声峰值补偿', () => {
    const module = new WebAssembly.Module(fs.readFileSync(WASM));

    it('偏频谱 ir：与参考值一致（≤ 0.05 dB）', async () => {
        const comp = await computeIrCompensation(module, fakeIrBuffer([resonantIr()]), true);
        assert.ok(Math.abs(toDb(comp) - RESONANT_COMP_DB) <= 0.05, `comp ${toDb(comp)} dB`);
    });

    it('planar 排布：立体声各声道分别分析（第二声道是共振 ir 时同样补偿）', async () => {
        const impulse = new Float32Array(SR);
        impulse[0] = 1;
        const flat = await computeIrCompensation(module, fakeIrBuffer([impulse, impulse]), true);
        assert.equal(flat, 1);
        const right = await computeIrCompensation(
            module,
            fakeIrBuffer([impulse, resonantIr()]),
            true,
        );
        assert.ok(right < 0.5, `comp ${right}`);
    });

    it('normalize 关：按原始幅度分析（2 倍冲激 G = +6 dB → comp = 10^(3/20) / 2）', async () => {
        const impulse2 = new Float32Array(SR);
        impulse2[0] = 2;
        const raw = await computeIrCompensation(module, fakeIrBuffer([impulse2]), false);
        assert.ok(Math.abs(raw - 10 ** (3 / 20) / 2) < 1e-6, `comp ${raw}`);
        assert.equal(await computeIrCompensation(module, fakeIrBuffer([impulse2]), true), 1);
    });

    it('极大的有限 ir（频谱溢出）→ 0', async () => {
        const huge = new Float32Array(512).fill(1e37);
        assert.equal(await computeIrCompensation(module, fakeIrBuffer([huge]), false), 0);
    });

    it('算不出时回退 1：模块缺导出 / 实例化失败', async () => {
        const empty = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
        assert.equal(await computeIrCompensation(empty, fakeIrBuffer([resonantIr()]), true), 1);
    });

    it('按 ir + normalize 缓存，引擎不可用时为 1', async () => {
        let loads = 0;
        const cache = new IrCompensation(async () => {
            loads++;
            return module;
        });
        const ir = fakeIrBuffer([resonantIr()]);
        const a = await cache.get(ir, true);
        assert.equal(await cache.get(ir, true), a);
        assert.equal(loads, 1);
        await cache.get(ir, false);
        assert.equal(loads, 2);
        assert.equal(await new IrCompensation(async () => null).get(ir, true), 1);
    });
});
