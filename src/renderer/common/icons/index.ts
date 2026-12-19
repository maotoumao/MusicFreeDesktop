// ============================================================================
// 自定义图标 — 基于 createLucideIcon 扩展
// ============================================================================
//
// 本文件存放项目中 Lucide 官方库未提供的自定义图标。
// 所有图标遵循 Lucide 图标规范：
//   - viewBox: 0 0 24 24
//   - stroke: currentColor, strokeWidth: 2
//   - strokeLinecap: round, strokeLinejoin: round
//   - 不使用 fill（或 fill="none"）
//
// 创建的图标类型为 LucideIcon，与官方图标完全兼容，可直接使用
// <IconName size={20} /> 等 props。
//
// 新增图标步骤：
//   1. 在下方用 createLucideIcon(displayName, iconNode) 定义
//   2. iconNode 格式: [tagName, svgAttributes][]
//   3. 导出即可使用

import { createLucideIcon } from 'lucide-react';

// ─── DesktopLyric ───────────────────────────────────────────────────────────
// 桌面歌词图标：一个显示器轮廓内嵌歌词文字行，表达"桌面歌词"概念。
// 设计思路：
//   - 外层为简洁的显示器边框（圆角矩形 + 底座）
//   - 内层为两条水平线条，象征歌词文字
//   - 整体在 16px 下仍可辨识
export const DesktopLyric = createLucideIcon('DesktopLyric', [
    // 显示器外框
    [
        'rect',
        {
            x: '2',
            y: '3',
            width: '20',
            height: '14',
            rx: '2',
            ry: '2',
        },
    ],
    // 显示器底座支架
    ['line', { x1: '12', y1: '17', x2: '12', y2: '21' }],
    // 底座横杆
    ['line', { x1: '8', y1: '21', x2: '16', y2: '21' }],
    // 歌词行 1（较长）
    ['line', { x1: '6', y1: '8', x2: '18', y2: '8' }],
    // 歌词行 2（较短，居中）
    ['line', { x1: '8', y1: '12', x2: '16', y2: '12' }],
]);

// ─── Romanization ───────────────────────────────────────────────────────────
// 音译歌词图标：上方带长音 / 声调的「ā」，下方三段短横象征原文歌词行，表达"给原文注音"。
// 与 Android 端 src/assets/icons/romanization.svg 同一份路径，改时两端一起改。
// 只用一条 path：主题色带透明度时，a 的圆弧与竖笔重合处只画一次，不会叠亮。
export const Romanization = createLucideIcon('Romanization', [
    [
        'path',
        {
            d: 'M17 11a5 5 0 1 0-10 0a5 5 0 1 0 10 0M17 6v10M9 2h6M2 21h4m4 0h4m4 0h4',
            key: 'romanization',
        },
    ],
]);

// ─── PlayNext ───────────────────────────────────────────────────────────────
// 下一首播放图标：音符 + 向前箭头，表达"这首歌接下来播"。
// 与 Android 端 src/assets/icons/play-next.svg 同一份路径，改时两端一起改。
export const PlayNext = createLucideIcon('PlayNext', [
    ['circle', { cx: '6.5', cy: '17', r: '3.5', key: 'play-next-note-head' }],
    ['path', { d: 'M10 17V3l5 3.5', key: 'play-next-note-stem' }],
    ['path', { d: 'M14 14h7.5', key: 'play-next-arrow-shaft' }],
    ['path', { d: 'm18 10.5 3.5 3.5-3.5 3.5', key: 'play-next-arrow-head' }],
]);
