/**
 * 音效链 → Web Audio 图的分段（纯函数）
 *
 * 连续的非 convolver 节点合成一个引擎段（一个 AudioWorkletNode 里跑一个 wasm 引擎实例）；
 * convolver 用 ConvolverNode。例：[eq, reverb, convolver, limiter] → 引擎(eq, reverb) → 卷积 → 引擎(limiter)。
 * 旁路的 convolver 直接去掉（两侧的引擎段随之合并）；其余节点的旁路交给引擎处理。
 */
import { diffChainParams, type ParamUpdate } from '@common/audioEffect/compose';
import { SUPPORTED_CHAIN_VERSION } from '@common/audioEffect/limits';
import type { ConvolverFx, EffectChain, EffectNode } from '@common/audioEffect/types';

export type Segment =
    { kind: 'engine'; nodes: EffectNode[] } | { kind: 'convolver'; node: ConvolverFx };

export function splitChain(chain: EffectChain): Segment[] {
    const segments: Segment[] = [];
    for (const node of chain.nodes) {
        if (node.type === 'convolver') {
            if (!node.bypass) segments.push({ kind: 'convolver', node });
            continue;
        }
        const last = segments[segments.length - 1];
        if (last?.kind === 'engine') last.nodes.push(node);
        else segments.push({ kind: 'engine', nodes: [node] });
    }
    return segments;
}

/** 图的结构：段的种类与顺序、每个卷积的 ir / normalize。结构相同就只改参数，不重建图 */
export function segmentLayout(segments: readonly Segment[]): string {
    return segments
        .map((s) =>
            s.kind === 'engine'
                ? 'E'
                : `C:${s.node.normalize ? 1 : 0}:${s.node.ir.length}:${s.node.ir}`,
        )
        .join('|');
}

/** 引擎段的子链 JSON */
export function engineChainJson(nodes: readonly EffectNode[]): string {
    return JSON.stringify({ version: SUPPORTED_CHAIN_VERSION, nodes });
}

/**
 * 同一段前后两版节点只差可寻址的数值参数时返回逐个 fxSetParam 更新；结构有变返回 undefined（整段换链）。
 * 寻址与结构判定都用共用核心的 diffChainParams（与 Android 一致）
 */
export function diffNodes(
    prev: readonly EffectNode[],
    next: readonly EffectNode[],
): ParamUpdate[] | undefined {
    return diffChainParams(
        { version: SUPPORTED_CHAIN_VERSION, nodes: [...prev] },
        { version: SUPPORTED_CHAIN_VERSION, nodes: [...next] },
    );
}
