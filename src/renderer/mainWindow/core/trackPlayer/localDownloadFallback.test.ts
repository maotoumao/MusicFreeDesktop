import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { LocalDownloadFallback } from './localDownloadFallback';

const song = { platform: 'bili', id: '1' };

function setup(opts?: { fileExists?: boolean }) {
    let downloaded: { path: string } | null = { path: '/music/a.m4a' };
    const removed: string[] = [];
    const checked: string[] = [];
    const guard = new LocalDownloadFallback({
        getDownloaded: () => downloaded,
        toFileUrl: (p) => `file://${p}`,
        isFile: async (filePath) => {
            checked.push(filePath);
            return opts?.fileExists ?? true;
        },
        removeRecord: async (_platform, musicId) => {
            removed.push(musicId);
            downloaded = null;
        },
    });
    return { guard, removed, checked };
}

const flush = () => new Promise((r) => setImmediate(r));

describe('LocalDownloadFallback', () => {
    it('在播下载文件出错、文件还在：回退在线并清记录，同一次加载只接手一次', async () => {
        const { guard, removed, checked } = setup();
        guard.mark(3, 'file:///music/a.m4a', song);
        let fallbacks = 0;
        assert.equal(
            guard.handle(song, 3, () => fallbacks++),
            true,
        );
        await flush();
        assert.equal(fallbacks, 1);
        assert.deepEqual(checked, ['/music/a.m4a']);
        assert.deepEqual(removed, ['1']);
        // 回退后的在线源再出错：交回原流程
        assert.equal(
            guard.handle(song, 3, () => fallbacks++),
            false,
        );
    });

    it('文件不在（删了 / 外接盘没挂上）：只回退、不清记录', async () => {
        const { guard, removed } = setup({ fileExists: false });
        guard.mark(1, 'file:///music/a.m4a', song);
        let fallbacks = 0;
        assert.equal(
            guard.handle(song, 1, () => fallbacks++),
            true,
        );
        await flush();
        assert.equal(fallbacks, 1);
        assert.deepEqual(removed, []);
    });

    it('音源不是这首歌的下载文件（在线地址、插件给的别的 file: 地址）：不接手', () => {
        const { guard } = setup();
        guard.mark(1, 'https://cdn/a.mp3', song);
        assert.equal(
            guard.handle(song, 1, () => {}),
            false,
        );
        guard.mark(2, 'file:///other/b.flac', song);
        assert.equal(
            guard.handle(song, 2, () => {}),
            false,
        );
    });

    it('回退后同一次加载又挂上同一个下载文件（插件给了同一个 file: 地址）：不再接手', () => {
        const { guard } = setup({ fileExists: false });
        guard.mark(5, 'file:///music/a.m4a', song);
        assert.equal(
            guard.handle(song, 5, () => {}),
            true,
        );
        guard.mark(5, 'file:///music/a.m4a', song);
        assert.equal(
            guard.handle(song, 5, () => {}),
            false,
        );
        // 下一次加载照常
        guard.mark(6, 'file:///music/a.m4a', song);
        assert.equal(
            guard.handle(song, 6, () => {}),
            true,
        );
    });

    it('清记录前记录已换了路径：不清；清理抛错吞掉', async () => {
        let downloaded = { path: '/music/a.m4a' };
        const removed: string[] = [];
        const guard = new LocalDownloadFallback({
            getDownloaded: () => downloaded,
            toFileUrl: (p) => `file://${p}`,
            isFile: async () => {
                downloaded = { path: '/music/new.m4a' }; // 检查期间重新下载了
                return true;
            },
            removeRecord: async (_platform, musicId) => {
                removed.push(musicId);
            },
        });
        guard.mark(1, 'file:///music/a.m4a', song);
        guard.handle(song, 1, () => {});
        await flush();
        assert.deepEqual(removed, []);

        const failing = new LocalDownloadFallback({
            getDownloaded: () => ({ path: '/music/a.m4a' }),
            toFileUrl: (p) => `file://${p}`,
            isFile: async () => true,
            removeRecord: async () => {
                throw new Error('ipc closed');
            },
        });
        failing.mark(1, 'file:///music/a.m4a', song);
        assert.equal(
            failing.handle(song, 1, () => {}),
            true,
        );
        await flush();
    });

    it('已切到别的加载：不接手', () => {
        const { guard } = setup();
        guard.mark(1, 'file:///music/a.m4a', song);
        assert.equal(
            guard.handle(song, 2, () => {}),
            false,
        );
    });
});
