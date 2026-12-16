/**
 * EffectGraph 的故障路径（用假 Web Audio 只看连线与增益）：
 * 接手干声直连、建图失败不哑、ir 读不到整段直通且下次重试、processorerror 后整段直通
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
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

function fakeContext(opts: { failGainAfter?: number } = {}) {
    let gains = 0;
    return {
        currentTime: 0,
        audioWorklet: { addModule: async () => {} },
        createGain() {
            if (opts.failGainAfter !== undefined && gains++ >= opts.failGainAfter) {
                throw new Error('injected');
            }
            return new FakeGain('gain');
        },
        createConvolver: () => new FakeConvolver('convolver'),
        decodeAudioData: async () => ({ duration: 0.1, numberOfChannels: 1, length: 4800 }),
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
    ctxOpts: { failGainAfter?: number } = {},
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
    return { input, output, deps };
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
