import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
    defaultIsFileMissing,
    scheduleVerifyDownloaded,
    verifyDownloadedFiles,
    type IDownloadedRecord,
} from './verifyDownloaded';

describe('defaultIsFileMissing', () => {
    it('returns false for existing file and true for missing path or directory', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-verify-dl-'));
        const file = path.join(dir, 'song.mp3');
        fs.writeFileSync(file, 'audio');

        try {
            assert.equal(await defaultIsFileMissing(file), false);
            assert.equal(await defaultIsFileMissing(path.join(dir, 'deleted.mp3')), true);
            assert.equal(await defaultIsFileMissing(dir), true);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('verifyDownloadedFiles', () => {
    it('removes records whose files are missing and keeps existing ones', async () => {
        const records: IDownloadedRecord[] = [
            { platform: 'bili', musicId: '1', path: '/a.mp3' },
            { platform: 'bili', musicId: '2', path: '/b.mp3' },
            { platform: 'bili', musicId: '3', path: '/c.mp3' },
        ];
        const removed: string[] = [];

        const count = await verifyDownloadedFiles(
            {
                getAllDownloaded: () => records,
                getDownloadData: (platform, musicId) => {
                    const hit = records.find(
                        (r) => r.platform === platform && r.musicId === musicId,
                    );
                    return hit ? { path: hit.path } : null;
                },
                removeDownload: async (_platform, musicId) => {
                    removed.push(musicId);
                },
                isFileMissing: async (filePath) => filePath === '/b.mp3',
            },
            () => false,
            { batchSize: 2, yieldDelayMs: 0 },
        );

        assert.equal(count, 1);
        assert.deepEqual(removed, ['2']);
    });

    it('skips removal if the record path changed during verification', async () => {
        const records: IDownloadedRecord[] = [{ platform: 'bili', musicId: '1', path: '/old.mp3' }];
        const removed: string[] = [];

        const count = await verifyDownloadedFiles(
            {
                getAllDownloaded: () => records,
                getDownloadData: () => ({ path: '/new.mp3' }),
                removeDownload: async (_platform, musicId) => {
                    removed.push(musicId);
                },
                isFileMissing: async () => true,
            },
            () => false,
            { yieldDelayMs: 0 },
        );

        assert.equal(count, 0);
        assert.deepEqual(removed, []);
    });

    it('stops early when cancelled and skips single-item errors', async () => {
        const records: IDownloadedRecord[] = [
            { platform: 'bili', musicId: '1', path: '/1.mp3' },
            { platform: 'bili', musicId: '2', path: '/2.mp3' },
            { platform: 'bili', musicId: '3', path: '/3.mp3' },
        ];
        let cancelled = false;
        const removed: string[] = [];

        const count = await verifyDownloadedFiles(
            {
                getAllDownloaded: () => records,
                getDownloadData: (platform, musicId) => {
                    const hit = records.find(
                        (r) => r.platform === platform && r.musicId === musicId,
                    );
                    return hit ? { path: hit.path } : null;
                },
                removeDownload: async (_platform, musicId) => {
                    if (musicId === '1') throw new Error('db busy');
                    removed.push(musicId);
                    cancelled = true;
                },
                isFileMissing: async () => true,
            },
            () => cancelled,
            { yieldDelayMs: 0 },
        );

        assert.equal(count, 1);
        assert.deepEqual(removed, ['2']);
    });
});

describe('scheduleVerifyDownloaded', () => {
    it('does not run if cancelled before initialDelayMs', async () => {
        let called = false;
        const cancel = scheduleVerifyDownloaded(
            {
                getAllDownloaded: () => {
                    called = true;
                    return [];
                },
                getDownloadData: () => null,
                removeDownload: async () => {},
            },
            { initialDelayMs: 30, yieldDelayMs: 0 },
        );
        cancel();
        await new Promise((r) => setTimeout(r, 60));
        assert.equal(called, false);
    });
});
