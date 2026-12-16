import { useMemo } from 'react';
import { frequencyGrid, nodesResponseDb } from '@common/audioEffect/response';
import { GRAPHIC_EQ } from '@common/audioEffect/limits';
import type { EffectNode } from '@common/audioEffect/types';

interface ResponseCurveProps {
    /** 要画的线性节点（gain / eq）；其余类型按 0 dB 计 */
    nodes: readonly EffectNode[];
    /** 读屏朗读的名称 */
    label: string;
}

const WIDTH = 1000;
const HEIGHT = 160;
/** 纵轴范围（dB），比滑块范围略宽，曲线顶到头时不贴边 */
const RANGE_DB = 15;
/** 网格线（dB） */
const GRID_DB = [-12, -6, 6, 12];
const GRID = frequencyGrid(24, 20, 20000);
const BAND_COUNT = GRAPHIC_EQ.freqs.length;
/** 第一段的频率，横轴按它做倍频程对齐 */
const FIRST_BAND = GRAPHIC_EQ.freqs[0];

/**
 * 横坐标：每个倍频程占一列，与下方的频段滑块一一对齐（31 Hz 落在第一列中间）
 * 频段是 31·2^i 的近似值，所以按倍频程换算就能对齐
 */
function xOf(freq: number): number {
    return ((Math.log2(freq / FIRST_BAND) + 0.5) / BAND_COUNT) * WIDTH;
}

function yOf(db: number): number {
    const clamped = Math.max(-RANGE_DB, Math.min(RANGE_DB, db));
    return HEIGHT / 2 - (clamped / RANGE_DB) * (HEIGHT / 2);
}

/**
 * ResponseCurve — 均衡器频响曲线（SVG）
 *
 * 用共用核心的 nodesResponseDb 在 1/24 倍频程网格上算合成增益；横向拉伸铺满容器。
 */
export function ResponseCurve({ nodes, label }: ResponseCurveProps) {
    const { line, area } = useMemo(() => {
        const response = nodesResponseDb(nodes, GRID);
        const points = GRID.map((f, i) => `${xOf(f).toFixed(1)},${yOf(response[i]!).toFixed(1)}`);
        const zeroY = yOf(0).toFixed(1);
        const first = xOf(GRID[0]!).toFixed(1);
        const last = xOf(GRID[GRID.length - 1]!).toFixed(1);
        return {
            line: `M${points.join('L')}`,
            area: `M${first},${zeroY}L${points.join('L')}L${last},${zeroY}Z`,
        };
    }, [nodes]);

    return (
        <svg
            className="p-audio-effect__curve"
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={label}
        >
            {GRID_DB.map((db) => (
                <line
                    key={db}
                    className="p-audio-effect__curve-grid"
                    x1={0}
                    x2={WIDTH}
                    y1={yOf(db)}
                    y2={yOf(db)}
                    vectorEffect="non-scaling-stroke"
                />
            ))}
            <line
                className="p-audio-effect__curve-zero"
                x1={0}
                x2={WIDTH}
                y1={yOf(0)}
                y2={yOf(0)}
                vectorEffect="non-scaling-stroke"
            />
            <path className="p-audio-effect__curve-area" d={area} />
            <path
                className="p-audio-effect__curve-line"
                d={line}
                vectorEffect="non-scaling-stroke"
            />
        </svg>
    );
}
