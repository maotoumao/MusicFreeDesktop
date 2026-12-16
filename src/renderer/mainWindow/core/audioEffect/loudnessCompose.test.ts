/**
 * 共用核心 composeChain 的响度补偿（桌面视角：宿主已在 <audio>.volume 上施加 −3 dB）：
 * 关态出空链（不触发接入）、开态 _headroom = G + 3、compressor makeup 计入 B、isEffectActive
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    composeChain,
    isEffectActive,
    isHeadroomNodeId,
    peakBoostDb,
    type ComposeState,
} from '@common/audioEffect/compose';
import { estimateLoudnessDeltaDb, SHARED_HEADROOM_DB } from '@common/audioEffect/loudness';
import type { EffectChain, EffectNode, EffectPreset } from '@common/audioEffect/types';

const FLAT = Array(10).fill(0);
const HOST = -SHARED_HEADROOM_DB;

function fxPreset(nodes: EffectNode[]): EffectPreset {
    return { id: 'p/fx', name: 'fx', kind: 'effect', nodes, knobs: [] };
}

function compose(gains: number[], preset?: EffectPreset, hostPreGainDb = HOST): EffectChain {
    const state: ComposeState = {
        eq: { gains },
        effect: preset ? { presetId: preset.id } : {},
    };
    return composeChain(
        state,
        (id) => (preset && id === preset.id ? preset : undefined),
        undefined,
        hostPreGainDb,
    );
}

function headroomOf(chain: EffectChain): number {
    const node = chain.nodes[0];
    assert.ok(isHeadroomNodeId(node.id), node.id);
    return node.type === 'gain' ? node.db : NaN;
}

function compressor(makeup: number): EffectNode {
    return {
        id: 'k',
        type: 'compressor',
        bypass: false,
        threshold: -20,
        ratio: 1,
        knee: 0,
        attack: 10,
        release: 100,
        makeup,
    };
}

const BASS_BOOST = fxPreset([{ id: 'bassBoost', type: 'builtin', bypass: false, knobs: {} }]);

describe('关态链', () => {
    it('桌面（宿主 −3 dB）：空链，不触发 Web Audio 接入', () => {
        assert.deepEqual(compose(FLAT), { version: 1, nodes: [] });
    });

    it('Android（宿主 0）：只有 _sharedHeadroom −3 dB', () => {
        assert.deepEqual(compose(FLAT, undefined, 0).nodes, [
            { id: '_sharedHeadroom', type: 'gain', bypass: false, db: -3 },
        ]);
    });
});

describe('开态增益余量', () => {
    it('响度主导：G = −3 − ΔL̂；桌面节点值 = G + 3（bassBoost 默认 → −1.03，Android −4.03）', () => {
        assert.equal(headroomOf(compose(FLAT, BASS_BOOST)), -1.03);
        assert.equal(headroomOf(compose(FLAT, BASS_BOOST, 0)), -4.03);
    });

    it('峰值上限主导：31 Hz +12 时 G = −B + 4.5', () => {
        const chain = compose([12, 0, 0, 0, 0, 0, 0, 0, 0, 0], undefined, 0);
        const middle = chain.nodes.slice(1, -1);
        const byPeak = -peakBoostDb(middle) + 4.5;
        assert.ok(byPeak < -3 - estimateLoudnessDeltaDb(middle));
        assert.equal(headroomOf(chain), Math.floor(byPeak * 100) / 100);
    });

    it('G 上限 0：整体衰减时桌面节点值为 +3（可以是正数）', () => {
        assert.equal(headroomOf(compose(Array(10).fill(-6))), 3);
    });

    it('G 下限 −24：桌面节点值 −21', () => {
        const preset = fxPreset([{ id: 'g', type: 'gain', bypass: false, db: 12 }, compressor(24)]);
        assert.equal(headroomOf(compose(FLAT, preset)), -21);
    });

    it('compressor 的正 makeup 计入 B', () => {
        assert.equal(headroomOf(compose(FLAT, fxPreset([compressor(10)]), 0)), -5.5);
    });
});

describe('isEffectActive', () => {
    it('开态链才算生效；空链 / 关态链不算', () => {
        assert.equal(isEffectActive(compose(FLAT, BASS_BOOST)), true);
        assert.equal(isEffectActive(compose(FLAT)), false);
        assert.equal(isEffectActive(compose(FLAT, undefined, 0)), false);
    });
});
