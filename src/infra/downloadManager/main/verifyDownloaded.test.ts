import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
    defaultFileState,
    scheduleVerifyDownloaded,
    verifyDownloadedFiles,
    type IDownloadedRecord,
    type IFileState,
} from './verifyDownloaded';

/** 记录表 + 清理记录，模拟 mediaMeta 与 removeDownload */
function setup(records: IDownloadedRecord[]) {
    const removed: string[] = [];
    const source = {
        getAllDownloaded: () => records,
        getDownloadData: (platform: string, musicId: string) => {
            const hit = records.find((r) => r.platform === platform && r.musicId === musicId);
            return hit ? { path: hit.path } : null;
        },
    };
    const removeDownload = async (_platform: string, musicId: string, deleteFile: boolean) => {
        assert.equal(deleteFile, false);
        removed.push(musicId);
    };
    return { source, removeDownload, removed };
}

function recordsOf(paths: string[]): IDownloadedRecord[] {
    return paths.map((p, i) => ({ platform: 'bili', musicId: String(i + 1), path: p }));
}

function stateBy(map: Record<string, IFileState>) {
    return async (filePath: string) => map[filePath] ?? 'present';
}

describe('defaultFileState', () => {
    it('分清文件在、目录在文件不在、目录也不在', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-verify-dl-'));
        const file = path.join(dir, 'song.mp3');
        fs.writeFileSync(file, 'audio');
        const cache = new Map<string, Promise<boolean>>();
        try {
            assert.equal(await defaultFileState(file, cache), 'present');
            assert.equal(await defaultFileState(path.join(dir, 'deleted.mp3'), cache), 'missing');
            // 路径是个目录：不再是文件，算失效
            assert.equal(await defaultFileState(dir, cache), 'missing');
            // 所在目录不在（盘没挂上 / 目录改名）：判断不了
            assert.equal(await defaultFileState(path.join(dir, 'gone', 'a.mp3'), cache), 'unknown');
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('verifyDownloadedFiles', () => {
    it('只清确认不在的，判断不了的和在的都留着', async () => {
        const { source, removeDownload, removed } = setup(recordsOf(['/a', '/b', '/c']));
        const count = await verifyDownloadedFiles(source, removeDownload, () => false, {
            batchSize: 2,
            yieldDelayMs: 0,
            fileState: stateBy({ '/b': 'missing', '/c': 'unknown' }),
        });
        assert.equal(count, 1);
        assert.deepEqual(removed, ['2']);
    });

    it('巡检期间记录换了路径：不清', async () => {
        const { source, removeDownload, removed } = setup(recordsOf(['/old']));
        source.getDownloadData = () => ({ path: '/new' });
        const count = await verifyDownloadedFiles(source, removeDownload, () => false, {
            yieldDelayMs: 0,
            fileState: async () => 'missing',
        });
        assert.equal(count, 0);
        assert.deepEqual(removed, []);
    });

    it('一个目录整个失效（空挂载点）：这个目录不清，别的目录照常清', async () => {
        const mnt = Array.from({ length: 10 }, (_, i) => `/mnt/music/${i}.mp3`);
        const local = Array.from({ length: 30 }, (_, i) => `/home/m/${i}.mp3`);
        const { source, removeDownload, removed } = setup(recordsOf([...mnt, ...local]));
        const count = await verifyDownloadedFiles(source, removeDownload, () => false, {
            yieldDelayMs: 0,
            fileState: async (p) =>
                p.startsWith('/mnt/') || p === '/home/m/0.mp3' ? 'missing' : 'present',
        });
        assert.equal(count, 1);
        assert.deepEqual(removed, ['11']);
    });

    it('目录里还剩文件：失效的照常清', async () => {
        const paths = Array.from({ length: 12 }, (_, i) => `/music/${i}.mp3`);
        const { source, removeDownload, removed } = setup(recordsOf(paths));
        const count = await verifyDownloadedFiles(source, removeDownload, () => false, {
            yieldDelayMs: 0,
            fileState: async (p) => (p === '/music/0.mp3' ? 'present' : 'missing'),
        });
        assert.equal(count, 11);
        assert.equal(removed.length, 11);
    });

    it('整个目录失效但条数少于下限：照常清', async () => {
        const { source, removeDownload, removed } = setup(recordsOf(['/a', '/b', '/c']));
        const count = await verifyDownloadedFiles(source, removeDownload, () => false, {
            yieldDelayMs: 0,
            fileState: async () => 'missing',
        });
        assert.equal(count, 3);
        assert.deepEqual(removed, ['1', '2', '3']);
    });

    it('取消后停下，单条清理失败跳过', async () => {
        const { source, removed } = setup(recordsOf(['/1', '/2', '/3']));
        let cancelled = false;
        const count = await verifyDownloadedFiles(
            source,
            async (_platform, musicId) => {
                if (musicId === '1') throw new Error('db busy');
                removed.push(musicId);
                cancelled = true;
            },
            () => cancelled,
            { yieldDelayMs: 0, fileState: async () => 'missing' },
        );
        assert.equal(count, 1);
        assert.deepEqual(removed, ['2']);
    });
});

describe('scheduleVerifyDownloaded', () => {
    it('延迟到点前取消就不跑', async () => {
        let called = false;
        const cancel = scheduleVerifyDownloaded(
            {
                getAllDownloaded: () => {
                    called = true;
                    return [];
                },
                getDownloadData: () => null,
            },
            async () => {},
            { initialDelayMs: 30, yieldDelayMs: 0 },
        );
        cancel();
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(called, false);
    });
});
