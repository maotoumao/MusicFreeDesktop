/**
 * 共用核心 spec/loudness（与 Android 逐字一致）：线性部分与实验解析值对齐、内置音效标定表插值、convolver、兜底
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { graphicEqNode } from '@common/audioEffect/compose';
import {
    builtinLoudnessDb,
    estimateLoudnessDeltaDb,
    MUSIC_SPECTRUM_WEIGHTS,
    type BuiltinLoudnessTable,
} from '@common/audioEffect/loudness';
import { builtinEqPreset } from '@common/audioEffect/presets';
import type { EffectNode } from '@common/audioEffect/types';

function near(actual: number, expected: number, tolerance = 1e-9): void {
    assert.ok(
        Math.abs(actual - expected) <= tolerance,
        `${actual} 与 ${expected} 相差超过 ${tolerance}`,
    );
}

function gainNode(db: number, bypass = false): EffectNode {
    return { id: 'g', type: 'gain', bypass, db };
}

function convolver(dry: number, wet: number, bypass = false): EffectNode {
    return {
        id: 'c',
        type: 'convolver',
        bypass,
        ir: 'file:///ir.wav',
        dry,
        wet,
        normalize: true,
    };
}

describe('音乐权重表', () => {
    it('31 个 1/3 倍频程点，20 Hz–20 kHz，和为 1', () => {
        assert.equal(MUSIC_SPECTRUM_WEIGHTS.length, 31);
        assert.equal(MUSIC_SPECTRUM_WEIGHTS[0][0], 20);
        assert.equal(MUSIC_SPECTRUM_WEIGHTS[30][0], 20000);
        near(
            MUSIC_SPECTRUM_WEIGHTS.reduce((s, [, w]) => s + w, 0),
            1,
            1e-5,
        );
    });
});

describe('线性部分（eq / gain）与实验解析值对齐', () => {
    for (const [id, expected] of [
        ['bass', 1.8],
        ['pop', 2.83],
        ['heavyMetal', 3.4],
    ] as const) {
        it(`内置均衡预设 ${id} ≈ ${expected} LU`, () => {
            near(estimateLoudnessDeltaDb(builtinEqPreset(`builtin/${id}`)!.nodes), expected, 0.1);
        });
    }

    it('10 段全 +12 曲线 ≈ +16.45 LU', () => {
        near(estimateLoudnessDeltaDb([graphicEqNode(Array(10).fill(12))]), 16.45, 0.1);
    });

    it('平直 = 0；gain 按 db 计一次；旁路不计', () => {
        assert.equal(estimateLoudnessDeltaDb([graphicEqNode(Array(10).fill(0))]), 0);
        near(estimateLoudnessDeltaDb([gainNode(-6)]), -6);
        assert.equal(estimateLoudnessDeltaDb([gainNode(6, true)]), 0);
    });
});

describe('内置音效标定表插值', () => {
    it('默认值点 = base；没写的旋钮按默认', () => {
        near(builtinLoudnessDb('bassBoost', { intensity: 0.5 }), 1.03);
        near(builtinLoudnessDb('bassBoost', {}), 1.03);
        near(builtinLoudnessDb('crossfeed', { intensity: 0.25 }), -0.92);
    });

    it('端点、区间内插值、多旋钮相加', () => {
        near(builtinLoudnessDb('bassBoost', { intensity: 0 }), 0.31);
        near(builtinLoudnessDb('bassBoost', { intensity: 1 }), 1.94);
        near(builtinLoudnessDb('bassBoost', { intensity: 0.75 }), (1.03 + 1.94) / 2);
        near(builtinLoudnessDb('surround', { width: 1, space: 0 }), 0.91);
    });

    it('超出范围夹端点；非有限值按默认', () => {
        near(builtinLoudnessDb('bassBoost', { intensity: -5 }), 0.31);
        near(builtinLoudnessDb('bassBoost', { intensity: 5 }), 1.94);
        near(builtinLoudnessDb('bassBoost', { intensity: NaN }), 1.03);
    });

    it('横坐标重复：只保留第一个点，不出 NaN、跨过重复点连续', () => {
        const table: BuiltinLoudnessTable = {
            x: {
                base: 1,
                knobs: {
                    k: {
                        default: 0.5,
                        points: [
                            [0, 0],
                            [0.5, 1],
                            [0.5, 2],
                            [1, 3],
                        ],
                    },
                },
            },
        };
        for (const v of [0, 0.25, 0.5, 0.75, 1]) {
            assert.ok(Number.isFinite(builtinLoudnessDb('x', { k: v }, table)));
        }
        near(builtinLoudnessDb('x', { k: 0.75 }, table), 2);
        const left = builtinLoudnessDb('x', { k: 0.5 - 1e-6 }, table);
        const right = builtinLoudnessDb('x', { k: 0.5 + 1e-6 }, table);
        assert.ok(Math.abs(right - left) < 1e-4);
    });

    it('未知内置音效、nightMode 记 0', () => {
        assert.equal(builtinLoudnessDb('futureFx', { intensity: 1 }), 0);
        assert.equal(builtinLoudnessDb('nightMode', { intensity: 1 }), 0);
        assert.equal(builtinLoudnessDb('toString', {}), 0);
    });
});

describe('convolver 与兜底', () => {
    it('湿声按 −6 dB 标定、与原声按功率相加，只计增大', () => {
        const wet = 0.3 * 10 ** (-6 / 20);
        near(estimateLoudnessDeltaDb([convolver(1, 0.3)]), 10 * Math.log10(1 + wet * wet));
        assert.equal(estimateLoudnessDeltaDb([convolver(0.5, 0.3)]), 0);
        assert.equal(estimateLoudnessDeltaDb([convolver(1, 1, true)]), 0);
    });

    it('结果不是有限数 → 0', () => {
        assert.equal(estimateLoudnessDeltaDb([gainNode(NaN)]), 0);
    });
});
