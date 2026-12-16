/**
 * 真实引擎（native_modules/AudioFx/AudioFx.wasm）经本宿主驱动的冒烟：
 * 内置清单、gain、内置音效、换链。只验证宿主接线，算法正确性由引擎仓库自己的测试负责
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { parseBuiltinList } from '@common/audioEffect/builtins';
import { BUILTIN_LIST_LIMITS } from '@common/audioEffect/limits';
import { bindFxExports, readCString, stubImports } from './fxAbi';
import { createFxEngine } from './fxEngine';

const WASM = path.resolve(__dirname, '../../../native_modules/AudioFx/AudioFx.wasm');
const SR = 48000;
const BLOCK = 128;

function render(engine: ReturnType<typeof createFxEngine>, blocks: number) {
    const out: number[] = [];
    let n = 0;
    for (let b = 0; b < blocks; b++) {
        const input = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
        for (let i = 0; i < BLOCK; i++, n++) {
            input[0][i] = input[1][i] = 0.5 * Math.sin((2 * Math.PI * 1000 * n) / SR);
        }
        const output = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
        engine.process(input, output);
        out.push(...output[0]);
    }
    return Float32Array.from(out);
}

const rms = (x: Float32Array, from: number) => {
    let s = 0;
    for (let i = from; i < x.length; i++) s += x[i] * x[i];
    return Math.sqrt(s / (x.length - from));
};
const maxStep = (x: Float32Array) => {
    let m = 0;
    for (let i = 1; i < x.length; i++) m = Math.max(m, Math.abs(x[i] - x[i - 1]));
    return m;
};
const chain = (nodes: unknown[]) => JSON.stringify({ version: 1, nodes });

describe('真实引擎 wasm', () => {
    const module = new WebAssembly.Module(fs.readFileSync(WASM));

    it('内置清单可读', () => {
        const wasm = bindFxExports(new WebAssembly.Instance(module, stubImports(module)).exports);
        const list = parseBuiltinList(
            readCString(wasm.memory, wasm.fx_builtin_list(), BUILTIN_LIST_LIMITS.bytes + 1),
        );
        assert.equal(list.effects.length, 11);
        assert.equal(typeof wasm.fx_reclaim, 'function');
    });

    it('gain -6 dB ≈ 0.5；内置音效改变输出；换链无爆音', () => {
        const engine = createFxEngine(module, SR);
        const SINE_STEP = 2 * Math.PI * (1000 / SR) * 0.5;
        assert.equal(engine.setChain(chain([])), null);
        const dry = rms(render(engine, 100), 0);
        assert.equal(
            engine.setChain(chain([{ id: 'g', type: 'gain', bypass: false, db: -6.0206 }])),
            null,
        );
        const half = render(engine, 400);
        assert.ok(Math.abs(rms(half, 300 * BLOCK) / dry - 0.5) < 0.01);
        // 换链交叉淡化：相邻样本跳变不超过正弦本身的上限太多
        assert.ok(maxStep(half) < SINE_STEP * 1.2, `maxStep ${maxStep(half)}`);
        engine.reclaim();

        const wasm = bindFxExports(new WebAssembly.Instance(module, stubImports(module)).exports);
        const list = parseBuiltinList(
            readCString(wasm.memory, wasm.fx_builtin_list(), BUILTIN_LIST_LIMITS.bytes + 1),
        );
        const changed = list.effects.filter((fx) => {
            const e = createFxEngine(module, SR);
            const knobs = Object.fromEntries(fx.knobs.map((k) => [k.id, k.max]));
            const ok = e.setChain(chain([{ id: fx.id, type: 'builtin', bypass: false, knobs }]));
            const out = render(e, 400);
            e.dispose();
            return ok === null && Math.abs(rms(out, 300 * BLOCK) / dry - 1) > 0.02;
        });
        assert.ok(changed.length > 0, 'no builtin changed the output');
        engine.dispose();
    });
});
