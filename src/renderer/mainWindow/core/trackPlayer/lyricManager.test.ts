import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

/** 插件 getLyric 的应答队列：每次调用取队首 */
const replies: Array<Promise<ILyric.ILyricSource | null>> = [];

// 渲染侧模块加载时就读取 preload 桥并存为模块常量：先挂上桩再 require，随即恢复，免得同进程的其他测试拿到这份桩
const originalWindow = (globalThis as any).window;
(globalThis as any).window = {
    '@infra/plugin-manager': { getLyric: () => replies.shift() },
    '@infra/media-meta': { getMeta: async (): Promise<null> => null },
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const LyricManager = require('./lyricManager').default;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { store, currentLyricAtom } = require('./store');
(globalThis as any).window = originalWindow;

const song = { platform: 'p', id: '1', title: 't', artist: 'a' } as IMusic.IMusicItem;

describe('LyricManager 取词结果的先后', () => {
    it('同一首歌刷新取词后，先发出的旧请求晚到（如插件超时返回 null）不会清掉新歌词', async () => {
        let resolveOld!: (v: ILyric.ILyricSource | null) => void;
        replies.push(new Promise((r) => (resolveOld = r)));
        replies.push(Promise.resolve({ rawLrc: '[00:01.00]hi' }));

        const manager = new LyricManager();
        const oldFetch = manager.fetchLyric(song);
        await manager.refreshLyric(song);
        assert.ok(store.get(currentLyricAtom)?.parser, '刷新后应显示新歌词');

        resolveOld(null);
        await oldFetch;
        assert.ok(store.get(currentLyricAtom)?.parser, '旧请求晚到后新歌词应保留');
    });
});
