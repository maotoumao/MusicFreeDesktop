/**
 * 音效预设 → 图标：与 Android 端同一套自绘线条图标（MusicFree src/assets/icons/fx-*.svg，原样转成 lucide iconNode）
 *
 * 认识的内置音效按引擎 nameKey 各取一个；音效包里的音效、引擎以后新增而界面还不认识的内置音效统一用通用图标。
 * 改图标时两端一起改。
 */
import { createLucideIcon, type LucideIcon } from 'lucide-react';
import type { IAudioEffectPreset } from '@renderer/mainWindow/core/audioEffect/hooks';

const FxNone = createLucideIcon('FxNone', [
    ['path', { d: 'M8 12h8', key: 'fx-none-0' }],
    ['circle', { cx: '5', cy: '12', r: '3', key: 'fx-none-1' }],
    ['circle', { cx: '19', cy: '12', r: '3', key: 'fx-none-2' }],
]);

const FxGeneric = createLucideIcon('FxGeneric', [
    ['rect', { x: '2', y: '4', width: '20', height: '16', rx: '4', key: 'fx-generic-0' }],
    ['path', { d: 'M6 12q3-6 6 0t6 0', key: 'fx-generic-1' }],
]);

const FxBassBoost = createLucideIcon('FxBassBoost', [
    ['circle', { cx: '12', cy: '10', r: '7', key: 'fx-bass-boost-0' }],
    [
        'circle',
        {
            cx: '12',
            cy: '10',
            r: '3',
            fill: 'currentColor',
            stroke: 'none',
            key: 'fx-bass-boost-1',
        },
    ],
    ['path', { d: 'M4 17q8 8 16 0', key: 'fx-bass-boost-2' }],
]);

const FxVocalBoost = createLucideIcon('FxVocalBoost', [
    [
        'circle',
        {
            cx: '12',
            cy: '8',
            r: '4',
            fill: 'currentColor',
            stroke: 'none',
            key: 'fx-vocal-boost-0',
        },
    ],
    ['path', { d: 'M6 20a6 6 0 0 1 12 0', key: 'fx-vocal-boost-1' }],
    ['path', { d: 'M2 9v2m3-4v6m14-6v6m3-4v2', key: 'fx-vocal-boost-2' }],
]);

const FxClarity = createLucideIcon('FxClarity', [
    ['path', { d: 'M13 7l-3-4C8 6 3 10 3 14a7 7 0 0 0 14 0q0-1-.5-2', key: 'fx-clarity-0' }],
    ['path', { d: 'M7 14a3 3 0 0 0 3 3', key: 'fx-clarity-1' }],
    [
        'path',
        {
            d: 'M19 2Q19.5 5.5 23 6Q19.5 6.5 19 10     Q18.5 6.5 15 6Q18.5 5.5 19 2Z',
            fill: 'currentColor',
            stroke: 'none',
            key: 'fx-clarity-2',
        },
    ],
]);

const FxWideStereo = createLucideIcon('FxWideStereo', [
    ['path', { d: 'M5 4a12 12 0 0 0 0 16M19 4a12 12 0 0 1 0 16', key: 'fx-wide-stereo-0' }],
    [
        'path',
        {
            d: 'M7 8q0-2 1.5-.5L11 10v4l-2.5 2.5Q7 18 7 16Z     M17 8q0-2-1.5-.5L13 10v4l2.5 2.5Q17 18 17 16Z',
            fill: 'currentColor',
            stroke: 'none',
            key: 'fx-wide-stereo-1',
        },
    ],
]);

const FxCrossfeed = createLucideIcon('FxCrossfeed', [
    ['path', { d: 'M3 15v-3a9 9 0 0 1 18 0v3', key: 'fx-crossfeed-0' }],
    [
        'rect',
        {
            x: '2',
            y: '13',
            width: '4',
            height: '8',
            rx: '2',
            fill: 'currentColor',
            stroke: 'none',
            key: 'fx-crossfeed-1',
        },
    ],
    [
        'rect',
        {
            x: '18',
            y: '13',
            width: '4',
            height: '8',
            rx: '2',
            fill: 'currentColor',
            stroke: 'none',
            key: 'fx-crossfeed-2',
        },
    ],
    ['path', { d: 'M8 10c5 0 3 8 7 8M16 10q-1 0-2 1M9 18q1 0 1.5-1', key: 'fx-crossfeed-3' }],
]);

const FxNightMode = createLucideIcon('FxNightMode', [
    ['path', { d: 'M6 5h12M6 19h12', key: 'fx-night-mode-0' }],
    ['path', { d: 'M2 12h3c2 0 2-3 4-3s4 6 6 6 2-3 4-3h3', key: 'fx-night-mode-1' }],
]);

const FxConcert = createLucideIcon('FxConcert', [
    [
        'rect',
        {
            x: '8',
            y: '2',
            width: '8',
            height: '4',
            rx: '1.5',
            fill: 'currentColor',
            stroke: 'none',
            key: 'fx-concert-0',
        },
    ],
    ['path', { d: 'M10 6 3 15M14 6l7 9', key: 'fx-concert-1' }],
    [
        'circle',
        { cx: '5', cy: '20', r: '2', fill: 'currentColor', stroke: 'none', key: 'fx-concert-2' },
    ],
    [
        'circle',
        { cx: '12', cy: '18', r: '2.5', fill: 'currentColor', stroke: 'none', key: 'fx-concert-3' },
    ],
    [
        'circle',
        { cx: '19', cy: '20', r: '2', fill: 'currentColor', stroke: 'none', key: 'fx-concert-4' },
    ],
]);

const FxStudio = createLucideIcon('FxStudio', [
    ['rect', { x: '2', y: '4', width: '8', height: '11', rx: '2', key: 'fx-studio-0' }],
    ['rect', { x: '14', y: '4', width: '8', height: '11', rx: '2', key: 'fx-studio-1' }],
    [
        'circle',
        { cx: '6', cy: '10', r: '1.5', fill: 'currentColor', stroke: 'none', key: 'fx-studio-2' },
    ],
    [
        'circle',
        { cx: '18', cy: '10', r: '1.5', fill: 'currentColor', stroke: 'none', key: 'fx-studio-3' },
    ],
    ['path', { d: 'M2 20h20', key: 'fx-studio-4' }],
]);

const FxKtv = createLucideIcon('FxKtv', [
    ['circle', { cx: '14', cy: '7', r: '5', key: 'fx-ktv-0' }],
    ['path', { d: 'M9 8 2.5 18.5l2 2L14 12M10.5 3.5l7 7', key: 'fx-ktv-1' }],
    [
        'circle',
        { cx: '17.5', cy: '19', r: '2.5', fill: 'currentColor', stroke: 'none', key: 'fx-ktv-2' },
    ],
    ['path', { d: 'M19 19v-6l3 1', key: 'fx-ktv-3' }],
]);

const FxHall = createLucideIcon('FxHall', [
    ['path', { d: 'M3 20v-8a9 9 0 0 1 18 0v8', key: 'fx-hall-0' }],
    ['path', { d: 'M7 16v-4a5 5 0 0 1 10 0v4', key: 'fx-hall-1' }],
    ['path', { d: 'M3 20l4-4h10l4 4', key: 'fx-hall-2' }],
    [
        'circle',
        { cx: '12', cy: '12', r: '1.5', fill: 'currentColor', stroke: 'none', key: 'fx-hall-3' },
    ],
]);

const FxSurround = createLucideIcon('FxSurround', [
    [
        'circle',
        { cx: '12', cy: '10', r: '5', fill: 'currentColor', stroke: 'none', key: 'fx-surround-0' },
    ],
    ['path', { d: 'M4 12c-6 6 1 10 10 7 7-2.3 10-8 6-10', key: 'fx-surround-1' }],
    [
        'circle',
        {
            cx: '18',
            cy: '17',
            r: '2.5',
            fill: 'currentColor',
            stroke: 'none',
            key: 'fx-surround-2',
        },
    ],
]);

/** 引擎内置音效 nameKey → 图标 */
const BUILTIN_ICONS: Record<string, LucideIcon> = {
    bassBoost: FxBassBoost,
    vocalBoost: FxVocalBoost,
    clarity: FxClarity,
    wideStereo: FxWideStereo,
    crossfeed: FxCrossfeed,
    nightMode: FxNightMode,
    concert: FxConcert,
    studio: FxStudio,
    ktv: FxKtv,
    hall: FxHall,
    surround: FxSurround,
};

/** null = 「无」 */
function effectIconOf(preset: Pick<IAudioEffectPreset, 'packId' | 'name'> | null): LucideIcon {
    if (!preset) return FxNone;
    // hasOwn：nameKey 来自引擎，`constructor` 之类不能落到原型上
    const known =
        !preset.packId && Object.prototype.hasOwnProperty.call(BUILTIN_ICONS, preset.name);
    return (known && BUILTIN_ICONS[preset.name]) || FxGeneric;
}

export { effectIconOf };
