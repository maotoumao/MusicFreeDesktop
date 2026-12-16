/**
 * EffectGraph 的故障路径（用假 Web Audio 只看连线与增益）：
 * 接手干声直连、建图失败不哑、ir 读不到整段直通且下次重试、processorerror 后整段直通；
 * 卷积段湿声乘峰值补偿（真实引擎 wasm 算 comp）
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import type { EffectChain, EffectNode } from '@common/audioEffect/types';
import { EffectGraph } from './effectGraph';

class FakeParam {
    constructor(public value: number) {}
    setValueAtTime(v: number) {
        this.value = v;
    }
    linearRampToValueAtTime(v: number) {
        this.value = v;
    }
    setTargetAtTime(v: number) {
        this.value = v;
    }
    cancelScheduledValues() {}
}

class FakeNode {
    readonly outs = new Set<FakeNode>();
    constructor(readonly label: string) {}
    connect(node: FakeNode) {
        this.outs.add(node);
        return node;
    }
    disconnect(node?: FakeNode) {
        if (!node) return this.outs.clear();
        if (!this.outs.delete(node)) throw new Error('InvalidAccessError');
    }
}

class FakeGain extends FakeNode {
    gain = new FakeParam(1);
}

class FakeConvolver extends FakeNode {
    normalize = true;
    buffer: unknown = null;
}

class FakeWorkletNode extends FakeNode {
    static created: FakeWorkletNode[] = [];
    port = { postMessage() {}, close() {}, onmessage: null as unknown };
    onprocessorerror: (() => void) | null = null;
    constructor(
        _ctx: unknown,
        readonly name: string,
    ) {
        super(`worklet:${name}`);
        FakeWorkletNode.created.push(this);
    }
}
(globalThis as unknown as { AudioWorkletNode: unknown }).AudioWorkletNode = FakeWorkletNode;

interface ICtxOpts {
    failGainAfter?: number;
    /** decodeAudioData 的结果（缺省为不带数据的假 buffer） */
    decoded?: unknown;
}

function fakeContext(opts: ICtxOpts = {}) {
    let gains = 0;
    return {
        convolvers: [] as FakeConvolver[],
        currentTime: 0,
        audioWorklet: { addModule: async () => {} },
        createGain() {
            if (opts.failGainAfter !== undefined && gains++ >= opts.failGainAfter) {
                throw new Error('injected');
            }
            return new FakeGain('gain');
        },
        createConvolver() {
            const node = new FakeConvolver('convolver');
            this.convolvers.push(node);
            return node;
        },
        decodeAudioData: async () =>
            opts.decoded ?? { duration: 0.1, numberOfChannels: 1, length: 4800 },
    };
}

/** 从 from 到 to 有没有一条增益都不为 0 的路径；avoid 里的节点不走 */
function audible(from: FakeNode, to: FakeNode, avoid: FakeNode[] = []): boolean {
    const seen = new Set<FakeNode>();
    const walk = (n: FakeNode): boolean => {
        if (n === to) return true;
        if (seen.has(n) || avoid.includes(n)) return false;
        seen.add(n);
        if (n instanceof FakeGain && n.gain.value === 0) return false;
        return [...n.outs].some(walk);
    };
    return walk(from);
}

/** 从 from 能不能走到卷积节点（不看增益） */
function reachesConvolver(from: FakeNode): boolean {
    const seen = new Set<FakeNode>();
    const walk = (n: FakeNode): boolean => {
        if (n instanceof FakeConvolver) return true;
        if (seen.has(n)) return false;
        seen.add(n);
        return [...n.outs].some(walk);
    };
    return walk(from);
}

/** 交叉淡化后摘旧实例的延时（30 ms + 50 ms 余量）再多等一点 */
const CROSSFADE_DISPOSE_MS = 120;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function settled(graph: EffectGraph) {
    await sleep(0);
    while ((graph as unknown as { building: boolean }).building) await sleep(1);
    await sleep(0);
}

const chain = (...nodes: unknown[]): EffectChain => ({ version: 1, nodes: nodes as EffectNode[] });
const conv = (ir: string) => ({
    id: 'c',
    type: 'convolver',
    bypass: false,
    ir,
    wet: 1,
    dry: 0,
    normalize: false,
});
const gain = { id: 'g', type: 'gain', bypass: false, db: -6 };

function setup(
    ctxOpts: ICtxOpts = {},
    loadIr = async (): Promise<ArrayBuffer | null> => null,
    engine: WebAssembly.Module | null = {} as WebAssembly.Module,
) {
    const context = fakeContext(ctxOpts);
    const input = new FakeGain('source');
    const output = new FakeGain('destination');
    // 宿主接入时接好的干声直连
    input.connect(output);
    const deps = {
        context: context as unknown as BaseAudioContext,
        input: input as unknown as AudioNode,
        output: output as unknown as AudioNode,
        workletUrl: 'fake://worklet.js',
        loadEngine: async (): Promise<WebAssembly.Module | null> => engine,
        loadIr,
    };
    return { input, output, deps, context };
}

describe('EffectGraph 故障路径', () => {
    it('接手干声直连：图接上后才断开直连', () => {
        const { input, output, deps } = setup();
        const graph = new EffectGraph(deps);
        assert.equal(input.outs.has(output), false);
        assert.equal(audible(input, output), true);
        graph.destroy();
    });

    it('建图中途抛错：干声直连保留，播放不哑', () => {
        // 空链实例要两个增益节点，第二个抛错
        const { input, output, deps } = setup({ failGainAfter: 1 });
        assert.throws(() => new EffectGraph(deps));
        assert.equal(input.outs.has(output), true);
    });

    it('ir 读不到：卷积段整段直通（干声 1、湿声 0），失败不缓存', async () => {
        let reads = 0;
        const { input, output, deps } = setup({}, async () => {
            reads++;
            return null;
        });
        const graph = new EffectGraph(deps);
        graph.update(chain(conv('file:///a.wav')));
        await settled(graph);
        assert.equal(audible(input, output), true);
        // 换个结构再换回来：重新读 ir
        graph.update(chain());
        await settled(graph);
        graph.update(chain(conv('file:///a.wav')));
        await settled(graph);
        assert.equal(reads, 2);
        graph.destroy();
    });

    it('processorerror：引擎段换成直通', async () => {
        FakeWorkletNode.created = [];
        const { input, output, deps } = setup();
        const graph = new EffectGraph(deps);
        graph.update(chain(gain));
        await settled(graph);
        const engine = FakeWorkletNode.created.find((n) => n.name === 'musicfree-fx-engine');
        assert.ok(engine);
        assert.equal(audible(input, output, [engine]), false);
        engine.onprocessorerror?.();
        assert.equal(audible(input, output, [engine]), true);
        graph.destroy();
    });

    it('引擎不可用 + 含卷积：整链空链，输出 = 输入（卷积段不建）', async () => {
        const ir = async () => new ArrayBuffer(8);
        const { input, output, deps } = setup({}, ir, null);
        const graph = new EffectGraph(deps);
        graph.update(chain(gain, conv('file:///a.wav'), gain));
        await settled(graph);
        assert.equal(reachesConvolver(input), false);
        assert.equal(audible(input, output), true);
        graph.destroy();
    });

    it('引擎运行中报不可用：换成空链，卷积段摘掉', async () => {
        FakeWorkletNode.created = [];
        const { input, output, deps } = setup({}, async () => new ArrayBuffer(8));
        const graph = new EffectGraph(deps);
        graph.update(chain(gain, conv('file:///a.wav'), gain));
        await settled(graph);
        assert.equal(reachesConvolver(input), true);
        const engine = FakeWorkletNode.created.find((n) => n.name === 'musicfree-fx-engine');
        const onmessage = engine?.port.onmessage as (e: { data: unknown }) => void;
        onmessage({ data: { type: 'ready', ok: false, message: 'x' } });
        await settled(graph);
        await sleep(CROSSFADE_DISPOSE_MS);
        assert.equal(reachesConvolver(input), false);
        assert.equal(audible(input, output), true);
        graph.destroy();
    });

    it('destroy：摘掉当前图与声道探针，之后的 update 不再建图', async () => {
        FakeWorkletNode.created = [];
        const { input, output, deps } = setup();
        const graph = new EffectGraph(deps);
        await settled(graph);
        const probe = FakeWorkletNode.created.find((n) => n.name === 'musicfree-fx-probe');
        assert.ok(probe && input.outs.has(probe));
        graph.destroy();
        assert.equal(input.outs.has(probe), false);
        graph.update(chain(gain));
        await settled(graph);
        assert.equal(audible(input, output), false);
    });
});

describe('EffectGraph 卷积湿声峰值补偿', () => {
    const engine = new WebAssembly.Module(
        fs.readFileSync(path.resolve(__dirname, '../../native_modules/AudioFx/AudioFx.wasm')),
    );
    const SR = 48000;
    /** 99 Hz 共振 + 弱 2.5 kHz：normalize 后 comp ≈ −15.054 dB（引擎仓库 Python 参考值） */
    const resonant = Float32Array.from({ length: SR }, (_, i) => {
        const low = Math.exp(-i / (0.3 * SR)) * Math.sin((2 * Math.PI * 99 * i) / SR);
        const high = 0.05 * Math.exp(-i / (0.05 * SR)) * Math.sin((2 * Math.PI * 2500 * i) / SR);
        return low + high;
    });
    const decoded = {
        sampleRate: SR,
        length: SR,
        numberOfChannels: 1,
        duration: 1,
        getChannelData: () => resonant,
    };
    const COMP = 10 ** (-15.054 / 20);
    const near = (a: number, b: number) => Math.abs(a - b) <= b * 0.006; // ≈ 0.05 dB

    /** 卷积段的湿声 / 干声增益：湿声 = 卷积节点的唯一出口，干声 = 另一个接到同一汇合点的增益 */
    function stageGains(convolver: FakeConvolver, input: FakeNode) {
        const wet = [...convolver.outs][0] as FakeGain;
        const merge = [...wet.outs][0];
        const seen = new Set<FakeNode>();
        let dry: FakeGain | undefined;
        const walk = (n: FakeNode) => {
            if (seen.has(n)) return;
            seen.add(n);
            if (n !== wet && n instanceof FakeGain && n.outs.has(merge)) dry = n;
            n.outs.forEach(walk);
        };
        walk(input);
        return { wet, dry: dry! };
    }

    it('湿声 = wet·comp；只改 wet / dry 时（同步参数）保留 comp，干声不乘', async () => {
        const { input, deps, context } = setup({ decoded }, async () => new ArrayBuffer(8), engine);
        const graph = new EffectGraph(deps);
        const node = { ...conv('file:///a.wav'), normalize: true, wet: 1, dry: 0.5 };
        graph.update(chain(gain, node, gain));
        await settled(graph);
        const convolver = context.convolvers[context.convolvers.length - 1];
        const { wet, dry } = stageGains(convolver, input);
        assert.ok(near(wet.gain.value, COMP), `wet ${wet.gain.value}, comp ${COMP}`);
        assert.equal(dry.gain.value, 0.5);

        graph.update(chain(gain, { ...node, wet: 0.4, dry: 0.8 }, gain));
        await settled(graph);
        assert.equal(context.convolvers.length, 1); // 结构没变：没有重建
        assert.ok(near(wet.gain.value, 0.4 * COMP), `wet ${wet.gain.value}`);
        assert.equal(dry.gain.value, 0.8);
        graph.destroy();
    });

    it('改 normalize 重建卷积段，按新 normalize 重算 comp', async () => {
        // 2 倍单位冲激：normalize 关时 G = +6 dB → comp = 10^(3/20) / 2；normalize 开时平坦 → 1
        const impulse2 = new Float32Array(SR);
        impulse2[0] = 2;
        const loud = { ...decoded, getChannelData: () => impulse2 };
        const { input, deps, context } = setup(
            { decoded: loud },
            async () => new ArrayBuffer(8),
            engine,
        );
        const graph = new EffectGraph(deps);
        const node = { ...conv('file:///a.wav'), normalize: false, wet: 0.5 };
        graph.update(chain(gain, node, gain));
        await settled(graph);
        const rawWet = stageGains(context.convolvers[0], input).wet.gain.value;
        assert.ok(Math.abs(rawWet - (0.5 * 10 ** (3 / 20)) / 2) < 1e-6, `wet ${rawWet}`);
        graph.update(chain(gain, { ...node, normalize: true }, gain));
        await settled(graph);
        const rebuilt = context.convolvers[1];
        assert.equal(rebuilt.normalize, true);
        assert.equal(stageGains(rebuilt, input).wet.gain.value, 0.5);
        graph.destroy();
    });

    it('comp = 0（极大的有限 ir，频谱溢出）：不建 ConvolverNode，干声可达输出；改 wet 仍不接', async () => {
        const huge = new Float32Array(512).fill(1e37);
        const hugeIr = { ...decoded, length: 512, duration: 512 / SR, getChannelData: () => huge };
        const { input, output, deps, context } = setup(
            { decoded: hugeIr },
            async () => new ArrayBuffer(8),
            engine,
        );
        const graph = new EffectGraph(deps);
        const node = { ...conv('file:///a.wav'), normalize: false, wet: 1, dry: 0.7 };
        graph.update(chain(gain, node, gain));
        await settled(graph);
        assert.equal(context.convolvers.length, 0);
        assert.equal(audible(input, output), true);
        graph.update(chain(gain, { ...node, wet: 0.3 }, gain));
        await settled(graph);
        assert.equal(context.convolvers.length, 0);
        assert.equal(audible(input, output), true);
        graph.destroy();
    });
});
