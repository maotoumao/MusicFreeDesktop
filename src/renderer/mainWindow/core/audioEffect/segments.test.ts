import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { EffectChain, EffectNode } from '@common/audioEffect/types';
import { diffNodes, engineChainJson, segmentLayout, splitChain } from './segments';

const gain = (id: string, db = 0): EffectNode => ({ id, type: 'gain', bypass: false, db });
const conv = (id: string, ir = 'file:///fx/ir/a.wav', bypass = false): EffectNode => ({
    id,
    type: 'convolver',
    bypass,
    ir,
    wet: 0.3,
    dry: 1,
    normalize: true,
});
const eq = (
    id: string,
    gains: number[],
    filter: 'peaking' | 'lowshelf' = 'peaking',
): EffectNode => ({
    id,
    type: 'eq',
    bypass: false,
    bands: gains.map((g, i) => ({ filter, freq: 100 * (i + 1), q: 1, gain: g })),
});
const chain = (nodes: EffectNode[]): EffectChain => ({ version: 1, nodes });

describe('splitChain', () => {
    it('没有卷积时整条链是一个引擎段', () => {
        const segments = splitChain(chain([gain('a'), eq('b', [1]), gain('c')]));
        assert.equal(segments.length, 1);
        assert.equal(segments[0].kind, 'engine');
    });

    it('按卷积切段：[g, g, conv, g] → 引擎 / 卷积 / 引擎', () => {
        const segments = splitChain(chain([gain('a'), gain('b'), conv('c'), gain('d')]));
        assert.deepEqual(
            segments.map((s) => (s.kind === 'engine' ? s.nodes.map((n) => n.id) : s.node.id)),
            [['a', 'b'], 'c', ['d']],
        );
    });

    it('相邻卷积之间没有空引擎段，旁路的卷积去掉后两侧合并', () => {
        assert.deepEqual(
            splitChain(chain([conv('a'), conv('b')])).map((s) => s.kind),
            ['convolver', 'convolver'],
        );
        const merged = splitChain(chain([gain('a'), conv('b', undefined, true), gain('c')]));
        assert.equal(merged.length, 1);
        assert.equal(merged[0].kind === 'engine' && merged[0].nodes.length, 2);
    });

    it('空链没有段', () => {
        assert.deepEqual(splitChain(chain([])), []);
        assert.equal(segmentLayout([]), '');
    });
});

describe('segmentLayout', () => {
    it('ir 或 normalize 变了结构就变，引擎段的参数变化不影响', () => {
        const a = segmentLayout(splitChain(chain([gain('x', 1), conv('c', 'file:///a.wav')])));
        const b = segmentLayout(splitChain(chain([gain('x', 5), conv('c', 'file:///a.wav')])));
        const c = segmentLayout(splitChain(chain([gain('x', 1), conv('c', 'file:///b.wav')])));
        assert.equal(a, b);
        assert.notEqual(a, c);
    });
});

describe('diffNodes', () => {
    it('只差数值参数：逐个给出 fxSetParam 寻址', () => {
        const updates = diffNodes(
            [gain('h', -3), eq('eq0', [0, 0])],
            [gain('h', -4), eq('eq0', [0, 2])],
        );
        assert.deepEqual(updates, [
            { node: 'h', param: 'db', value: -4 },
            { node: 'eq0', param: 'bands.1.gain', value: 2 },
        ]);
    });

    it('完全相同返回空数组', () => {
        assert.deepEqual(diffNodes([gain('h', -3)], [gain('h', -3)]), []);
    });

    it('结构变化返回 undefined：节点数、id、类型、旁路、频段数、滤波器类型', () => {
        assert.equal(diffNodes([gain('a')], [gain('a'), gain('b')]), undefined);
        assert.equal(diffNodes([gain('a')], [gain('b')]), undefined);
        assert.equal(diffNodes([gain('a')], [{ ...gain('a'), bypass: true }]), undefined);
        assert.equal(diffNodes([eq('e', [0])], [eq('e', [0, 0])]), undefined);
        assert.equal(diffNodes([eq('e', [0])], [eq('e', [0], 'lowshelf')]), undefined);
    });

    it('builtin 节点：旋钮值变化按旋钮名寻址，旋钮集合变化整段换链', () => {
        const a: EffectNode = { id: 'ktv', type: 'builtin', bypass: false, knobs: { mix: 0.5 } };
        assert.deepEqual(diffNodes([a], [{ ...a, knobs: { mix: 0.5 } }]), []);
        assert.deepEqual(diffNodes([a], [{ ...a, knobs: { mix: 0.7 } }]), [
            { node: 'ktv', param: 'mix', value: 0.7 },
        ]);
        assert.equal(diffNodes([a], [{ ...a, knobs: { mix: 0.5, room: 0.1 } }]), undefined);
    });
});

describe('engineChainJson', () => {
    it('输出契约 §1 的链 JSON', () => {
        assert.deepEqual(JSON.parse(engineChainJson([gain('a', 1)])), {
            version: 1,
            nodes: [{ id: 'a', type: 'gain', bypass: false, db: 1 }],
        });
    });
});
