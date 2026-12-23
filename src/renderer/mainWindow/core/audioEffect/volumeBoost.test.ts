/**
 * 音量提升（桌面视角：宿主已在 <audio>.volume 上施加 −3 dB）：
 * 0 与原来逐字节相同、关态也能单独开、叠加在开态余量上、上下限；真引擎里安静的声音按提升量变响、满幅声音不过载
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import {
    composeChain,
    diffChainParams,
    isEffectActive,
    isHeadroomNodeId,
    normalizeVolumeBoost,
} from '@common/audioEffect/compose';
import { GRAPHIC_EQ, VOLUME_BOOST } from '@common/audioEffect/limits';
import { SHARED_HEADROOM_DB } from '@common/audioEffect/loudness';
import type { EffectChain } from '@common/audioEffect/types';
import { engineChainJson } from './segments';
import { createFxEngine } from './worklet/fxEngine';

const FLAT = GRAPHIC_EQ.freqs.map(() => 0);
const CUT = FLAT.map((_, i) => (i === 3 ? -12 : 0));

function compose(gains: number[], volumeBoostDb?: number): EffectChain {
    return composeChain(
        { eq: { gains }, effect: {}, volumeBoostDb },
        () => undefined,
        undefined,
        -SHARED_HEADROOM_DB,
    );
}

function headroomDb(chain: EffectChain): number {
    const node = chain.nodes[0];
    assert.ok(isHeadroomNodeId(node.id), node.id);
    return node.type === 'gain' ? node.db : NaN;
}

describe('音量提升', () => {
    it('0 / 缺省 / 坏值与没有这项时相同', () => {
        for (const gains of [FLAT, CUT]) {
            const before = compose(gains);
            for (const value of [0, -3, NaN]) assert.deepEqual(compose(gains, value), before);
        }
        assert.deepEqual(compose(FLAT, 0).nodes, []);
        // 与 1.0.2 发出的余量节点一致
        assert.deepEqual(compose(CUT, 0).nodes[0], {
            id: '_headroom.m2jcpv',
            type: 'gain',
            bypass: false,
            db: 1.89,
        });
    });

    it('原声 + 无：只有余量与限幅器，算作生效', () => {
        const chain = compose(FLAT, 4);
        assert.deepEqual(
            chain.nodes.map((n) => n.type),
            ['gain', 'limiter'],
        );
        // 相对原声 −3 + 4 = +1；宿主已经施加 −3，节点补 +4
        assert.equal(headroomDb(chain), 4);
        assert.equal(isEffectActive(chain), true);
    });

    it('开着均衡：在原有余量上再加，换一格就换余量节点 id（整链替换，不发参数）', () => {
        const [off, low, high] = [compose(CUT), compose(CUT, 2), compose(CUT, 5)];
        assert.ok(Math.abs(headroomDb(low) - headroomDb(off) - 2) < 0.011);
        assert.ok(Math.abs(headroomDb(high) - headroomDb(off) - 5) < 0.011);
        assert.equal(diffChainParams(low, high), undefined);
        assert.equal(diffChainParams(off, low), undefined);
    });

    it('归一：取整、夹到 0..6', () => {
        assert.deepEqual([2.4, 2.6, -1, 99, NaN, '3', undefined].map(normalizeVolumeBoost), [
            2,
            3,
            0,
            VOLUME_BOOST.max,
            0,
            0,
            0,
        ]);
    });
});

describe('音量提升（真实引擎）', () => {
    const module = new WebAssembly.Module(
        fs.readFileSync(path.resolve(__dirname, '../../native_modules/AudioFx/AudioFx.wasm')),
    );
    const SR = 48000;
    const BLOCK = 128;

    /** 原声幅度 amplitude 的 1 kHz 正弦（宿主先压 −3 dB）经过链之后，稳定段的峰值 */
    function peakAfter(chain: EffectChain, amplitude: number): number {
        const engine = createFxEngine(module, SR);
        assert.equal(engine.setChain(engineChainJson(chain.nodes)), null);
        const host = amplitude * 10 ** (-SHARED_HEADROOM_DB / 20);
        let peak = 0;
        for (let b = 0; b < 400; b++) {
            const input = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
            for (let i = 0; i < BLOCK; i++) {
                input[0][i] = input[1][i] =
                    host * Math.sin((2 * Math.PI * 1000 * (b * BLOCK + i)) / SR);
            }
            const output = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
            engine.process(input, output);
            if (b >= 200) for (const v of output[0]) peak = Math.max(peak, Math.abs(v));
        }
        engine.dispose();
        return peak;
    }

    it('安静的声音：相对原声 −3 + 提升量', () => {
        for (const boost of [1, 3, 6]) {
            const db = 20 * Math.log10(peakAfter(compose(FLAT, boost), 0.05) / 0.05);
            assert.ok(Math.abs(db - (boost - SHARED_HEADROOM_DB)) < 0.1, `${boost}: ${db}`);
        }
    });

    it('满幅声音：压在 −1 dBFS 以内', () => {
        assert.ok(peakAfter(compose(FLAT, 6), 1) <= 10 ** (-1 / 20) + 0.001);
    });
});
