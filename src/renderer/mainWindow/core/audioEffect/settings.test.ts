import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readEffectConfig, readEqConfig, readKnobValues, readPackIndex } from './settings';

const flat = Array(10).fill(0);

describe('readEqConfig', () => {
    it('缺失 / 类型错 / 长度不对 / NaN → 全 0 曲线', () => {
        for (const raw of [
            undefined,
            null,
            'x',
            { gains: [1, 2] },
            { gains: [...flat.slice(1), NaN] },
        ]) {
            assert.deepEqual(readEqConfig(raw), { gains: flat });
        }
    });

    it('增益夹到 ±12，presetId / customGains 合法才保留', () => {
        const gains = [20, -20, 1, 0, 0, 0, 0, 0, 0, 0];
        const eq = readEqConfig({ gains, presetId: 'builtin/pop', customGains: [1] });
        assert.deepEqual(eq.gains.slice(0, 3), [12, -12, 1]);
        assert.equal(eq.presetId, 'builtin/pop');
        assert.equal(eq.customGains, undefined);
        assert.equal(readEqConfig({ gains, presetId: '' }).presetId, undefined);
        assert.equal(readEqConfig({ gains, presetId: 'x'.repeat(1000) }).presetId, undefined);
    });
});

describe('readKnobValues / readEffectConfig', () => {
    it('只保留有限数并夹到 0..1，丢弃非法 id 与非对象', () => {
        const knobs = readKnobValues({
            'builtin/ktv': { amount: 2, tone: -1, bad: NaN, 'not ok!': 0.5 },
            'builtin/x': 'nope',
            '': { a: 0.1 },
        });
        assert.deepEqual(knobs, { 'builtin/ktv': { amount: 1, tone: 0 } });
    });

    it('presetId 非字符串时为无', () => {
        assert.deepEqual(readEffectConfig({ presetId: 42, knobs: null }), { knobs: {} });
    });
});

describe('readPackIndex', () => {
    const pack = {
        id: 'demo.pack',
        name: 'Demo',
        author: 'me',
        presets: [
            {
                id: 'p1',
                name: 'P1',
                kind: 'eq',
                nodes: [{ id: 'g', type: 'gain', bypass: false, db: -2 }],
                knobs: [] as unknown[],
            },
        ],
    };

    it('合法索引原样读回', () => {
        const packs = readPackIndex([pack]);
        assert.equal(packs?.length, 1);
        assert.equal(packs?.[0].author, 'me');
        assert.equal(packs?.[0].presets[0].nodes[0].type, 'gain');
    });

    it('任何一项被改坏就返回 null（由原文件重建）', () => {
        const broken = [
            null,
            'x',
            [{ ...pack, id: '../evil' }],
            [pack, pack],
            [{ ...pack, presets: [] }],
            [{ ...pack, presets: [{ ...pack.presets[0], kind: 'other' }] }],
            [{ ...pack, presets: [{ ...pack.presets[0], nodes: [{ id: 'g', type: 'unknown' }] }] }],
            [
                {
                    ...pack,
                    presets: [{ ...pack.presets[0], nodes: [{ id: 'g', type: 'gain', db: 'x' }] }],
                },
            ],
            [
                {
                    ...pack,
                    presets: [
                        {
                            ...pack.presets[0],
                            nodes: [{ id: 'c', type: 'convolver', ir: 'ir/relative.wav' }],
                        },
                    ],
                },
            ],
        ];
        for (const raw of broken) assert.equal(readPackIndex(raw), null, JSON.stringify(raw));
    });
});
