import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';

let matchLegacySheets: typeof import('./legacyOrderFix').matchLegacySheets;

before(async () => {
    // 渲染进程模块加载时会读取 preload 暴露在 window 上的 bridge；这里只需能加载，给一个空桩
    const bridge = new Proxy({}, { get: () => (): undefined => undefined });
    (globalThis as any).window ??= new Proxy({}, { get: () => bridge });
    ({ matchLegacySheets } = await import('./legacyOrderFix'));
});

describe('matchLegacySheets', () => {
    const playlists = [
        { id: 'favorite', title: '我喜欢', type: 'user' },
        { id: 'n1', title: 'Rock', type: 'user' },
        { id: 'n2', title: 'Dup', type: 'user' },
        { id: 'n3', title: 'Dup', type: 'user' },
        { id: 'n4', title: 'Jazz', type: 'user' },
        { id: 'sys', title: 'Same', type: 'system' },
    ];

    it('matches favorite by id and other sheets by a unique title', () => {
        const legacy = [
            { id: 'favorite', title: 'Old name' },
            { id: 'o1', title: 'Rock' },
            { id: 'o2', title: 'Dup' },
            { id: 'o3', title: 'Jazz' },
            { id: 'o4', title: 'Jazz' },
            { id: 'o5', title: 'Same' },
            { id: 'o6', title: 'Missing' },
        ];
        const result = matchLegacySheets(legacy, playlists, 'favorite');
        // 新版同名（Dup）、旧版同名（Jazz）、系统歌单（Same）、找不到的都跳过
        assert.deepEqual(
            [...result].map(([id, sheet]) => [id, sheet.id]),
            [
                ['favorite', 'favorite'],
                ['n1', 'o1'],
            ],
        );
    });
});
