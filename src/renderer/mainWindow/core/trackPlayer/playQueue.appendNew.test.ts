import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

/** 主进程收到的 playQueueAdd 调用 */
const addCalls: Array<{ items: IMusic.IMusicItem[]; afterIndex: number }> = [];

// 渲染侧模块加载时就读取 preload 桥并存为模块常量：先挂上桩再 require，随即恢复
const originalWindow = (globalThis as any).window;
(globalThis as any).window = {
    '@infra/playlist': {
        playQueueGetAll: async (): Promise<never[]> => [],
        playQueueSet: async () => {},
        playQueueAdd: async (items: IMusic.IMusicItem[], afterIndex: number) => {
            addCalls.push({ items, afterIndex });
        },
        playQueueRemove: async () => {},
        playQueueClear: async () => {},
    },
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PlayQueue = require('./playQueue').default;
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { store, musicQueueAtom } = require('./store');
(globalThis as any).window = originalWindow;

const song = (id: string) => ({ platform: 'p', id, title: id, artist: 'a' }) as IMusic.IMusicItem;
const ids = (list: Array<{ id: string }>) => list.map((m) => m.id);
const flush = () => new Promise((r) => setTimeout(r, 0));

/** 读出随机序列（私有字段，只在测试里看） */
const shuffleOf = (q: any): string[] => q.shuffleKeys.map((k: string) => k.split(/\W/).pop());

describe('PlayQueue.appendNew', () => {
    beforeEach(() => {
        addCalls.length = 0;
    });

    it('追加到队尾，跳过已在队列里的歌且不移动它们，同一批里的重复只加一次', async () => {
        const q = new PlayQueue();
        q.setQueue([song('a'), song('b'), song('c')], { playIndex: 1 });
        await flush();

        const added = q.appendNew([song('c'), song('d'), song('a'), song('e'), song('d')]);
        assert.equal(added, 2);
        assert.deepEqual(ids(q.queue), ['a', 'b', 'c', 'd', 'e']);
        assert.deepEqual(ids(store.get(musicQueueAtom)), ['a', 'b', 'c', 'd', 'e']);
        // 当前播放位置不变
        assert.equal(q.getCurrentIndex(), 1);
        assert.equal(q.findIndex(song('e')), 4);

        await flush();
        // 只把新歌交给主进程，afterIndex 超出范围 → 主进程追加到末尾
        assert.equal(addCalls.length, 1);
        assert.deepEqual(ids(addCalls[0].items), ['d', 'e']);
        assert.ok(addCalls[0].afterIndex >= 5);
    });

    it('全部已在队列里时不改动队列、不写库，返回 0', async () => {
        const q = new PlayQueue();
        q.setQueue([song('a'), song('b')], { playIndex: 0 });
        await flush();
        const before = q.queue;

        assert.equal(q.appendNew([song('b'), song('a')]), 0);
        assert.equal(q.queue, before);
        await flush();
        assert.equal(addCalls.length, 0);
    });

    it('空队列也能追加，且不会开始播放（当前位置仍为 -1）', async () => {
        const q = new PlayQueue();
        assert.equal(q.appendNew([song('a'), song('b')]), 2);
        assert.deepEqual(ids(q.queue), ['a', 'b']);
        assert.equal(q.getCurrentIndex(), -1);
        assert.equal(q.getNextIndex(), 0);
    });

    it('随机播放时新歌进入还没播的部分，已播的和原有后续顺序不变', () => {
        for (let round = 0; round < 50; round++) {
            const q = new PlayQueue();
            q.setQueue(['a', 'b', 'c', 'd', 'e'].map(song), { playIndex: 0 });
            q.enterShuffle();
            // 往后走两首，制造「已播」部分
            q.setCurrentIndex(q.getNextIndex());
            q.setCurrentIndex(q.getNextIndex());
            const before = shuffleOf(q);
            const position = q.shufflePosition as number;

            q.appendNew(['x', 'y', 'z'].map(song));
            const after = shuffleOf(q);

            assert.equal(after.length, 8);
            // 已播部分（含当前）原样保留
            assert.deepEqual(after.slice(0, position + 1), before.slice(0, position + 1));
            const upcoming = after.slice(position + 1);
            // 新歌全在后续部分
            assert.deepEqual([...upcoming].filter((k) => 'xyz'.includes(k)).sort(), [
                'x',
                'y',
                'z',
            ]);
            // 原有后续歌曲的相对顺序不变
            assert.deepEqual(
                upcoming.filter((k) => !'xyz'.includes(k)),
                before.slice(position + 1),
            );
            // 依次「下一首」能走到每一首新歌
            const reached = new Set<string>();
            for (let i = 0; i < upcoming.length; i++) {
                q.setCurrentIndex(q.getNextIndex());
                reached.add(q.getCurrentMusic().id);
            }
            for (const k of ['x', 'y', 'z']) assert.ok(reached.has(k));
        }
    });

    it('随机播放时新歌并不总排在最后（会被随机到）', () => {
        let notLast = false;
        for (let round = 0; round < 50 && !notLast; round++) {
            const q = new PlayQueue();
            q.setQueue(['a', 'b', 'c', 'd', 'e', 'f'].map(song), { playIndex: 0 });
            q.enterShuffle();
            q.appendNew([song('x')]);
            notLast = shuffleOf(q).indexOf('x') !== 6;
        }
        assert.ok(notLast);
    });
});
