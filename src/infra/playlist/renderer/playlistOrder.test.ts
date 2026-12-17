import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

/** 桥的行为：测试里按需改写 */
const bridge: Record<string, (...args: any[]) => any> = {};
const calls: Array<[string, unknown]> = [];

// 渲染侧模块加载时就读取 preload 桥：先挂上桩再 require，随即恢复
const originalWindow = (globalThis as any).window;
const bridgeProxy = new Proxy(bridge, {
    get: (target, key: string) =>
        target[key] ?? ((...args: unknown[]) => Promise.resolve(calls.push([key, args]))),
});
(globalThis as any).window = new Proxy({}, { get: () => bridgeProxy });
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { setPlaylistOrder, setStarredOrder } = require('./playlistOrder');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { playlistsAtom, starredPlaylistsAtom } = require('./index');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { getDefaultStore } = require('jotai');
(globalThis as any).window = originalWindow;

const store = getDefaultStore();
const sheet = (id: string) => ({ id, title: id, type: 'user' });
const starred = (platform: string, id: string) => ({ platform, id, title: id });
const ids = () => store.get(playlistsAtom).map((p: { id: string }) => p.id);
const starredIds = () => store.get(starredPlaylistsAtom).map((p: { id: string }) => p.id);

describe('侧栏歌单排序（渲染进程）', () => {
    beforeEach(() => {
        for (const key of Object.keys(bridge)) delete bridge[key];
        calls.length = 0;
        store.set(playlistsAtom, ['favorite', 'a', 'b', 'c'].map(sheet));
        store.set(starredPlaylistsAtom, [starred('p', '1'), starred('p', '2'), starred('q', '3')]);
    });

    it('先乐观更新、「我喜欢」留在最前，再把顺序交给主进程', async () => {
        let resolveWrite!: () => void;
        bridge.setPlaylistOrder = (orderedIds: string[]) => {
            calls.push(['setPlaylistOrder', orderedIds]);
            return new Promise<void>((r) => (resolveWrite = r));
        };
        const pending = setPlaylistOrder(['c', 'a', 'b']);
        // 写库还没完成，界面已是新顺序
        assert.deepEqual(ids(), ['favorite', 'c', 'a', 'b']);
        assert.deepEqual(calls, [['setPlaylistOrder', ['c', 'a', 'b']]]);
        resolveWrite();
        await pending;
        assert.deepEqual(ids(), ['favorite', 'c', 'a', 'b']);
    });

    it('写库失败时按主进程的实际顺序恢复；读不到就退回排序前', async () => {
        bridge.setPlaylistOrder = async () => {
            throw new Error('db');
        };
        bridge.getAllPlaylists = async () => ['favorite', 'b', 'a', 'c'].map(sheet);
        assert.equal(await setPlaylistOrder(['c', 'a', 'b']), false);
        assert.deepEqual(ids(), ['favorite', 'b', 'a', 'c']);

        bridge.getAllPlaylists = async () => {
            throw new Error('ipc');
        };
        await setPlaylistOrder(['c', 'a']);
        assert.deepEqual(ids(), ['favorite', 'b', 'a', 'c']);
    });

    it('收藏歌单按键重排，交给主进程的是完整的 platform / id 列表', async () => {
        bridge.setStarredOrder = async (keys: unknown) => {
            calls.push(['setStarredOrder', keys]);
        };
        await setStarredOrder(['q\u00003', 'p\u00001']);
        assert.deepEqual(starredIds(), ['3', '1', '2']);
        assert.deepEqual(calls, [
            [
                'setStarredOrder',
                [
                    { platform: 'q', id: '3' },
                    { platform: 'p', id: '1' },
                    { platform: 'p', id: '2' },
                ],
            ],
        ]);
    });

    it('收藏歌单写库失败时恢复', async () => {
        bridge.setStarredOrder = async () => {
            throw new Error('db');
        };
        bridge.getStarredPlaylists = async () => {
            throw new Error('ipc');
        };
        assert.equal(await setStarredOrder(['q\u00003']), false);
        assert.deepEqual(starredIds(), ['1', '2', '3']);
    });
});
