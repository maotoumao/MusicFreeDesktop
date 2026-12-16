/**
 * 音质变了换新临时文件：旧文件删掉、进度清零、新路径写库
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type Database from 'better-sqlite3';
import type { IDownloadTask } from '@appTypes/infra/downloadManager';
import { isSameSourceKind, restartTempFile } from './restartTempFile';

describe('restartTempFile', () => {
    it('switches to a fresh temp file and resets progress', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-restart-'));
        const filePath = path.join(dir, 'song');
        const oldTemp = `${filePath}.abcd.downloading`;
        fs.writeFileSync(oldTemp, 'half of standard');
        const writes: unknown[][] = [];
        const setTempPath = { run: (...args: unknown[]) => writes.push(args) };
        const task = {
            id: 'abcd',
            filePath,
            tempPath: oldTemp,
            downloadedBytes: 16,
            totalBytes: 32,
        } as unknown as IDownloadTask;

        restartTempFile(task, setTempPath as unknown as Database.Statement);

        assert.notEqual(task.tempPath, oldTemp);
        assert.equal(task.tempPath!.length, oldTemp.length);
        assert.equal(task.downloadedBytes, 0);
        assert.equal(task.totalBytes, 0);
        assert.deepEqual(writes, [[task.tempPath, 'abcd']]);
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(fs.existsSync(oldTemp), false);
        fs.rmSync(dir, { recursive: true, force: true });
    });
});

describe('isSameSourceKind', () => {
    const plugin = { url: 'https://a/1?sig=2', quality: 'standard', origin: 'plugin' } as const;
    const embedded = { url: 'https://b/1', quality: 'standard', origin: 'embedded' } as const;
    const prev = (source: object) => JSON.stringify(source);

    it('allows resuming the same quality from the same kind of source, even if the url changed', () => {
        assert.equal(
            isSameSourceKind(prev({ ...plugin, url: 'https://a/1?sig=1' }), 'standard', plugin),
            true,
        );
    });

    it('refuses when the source switched from plugin to the item fallback at the same quality', () => {
        assert.equal(isSameSourceKind(prev(plugin), 'standard', embedded), false);
    });

    it('refuses when the quality changed', () => {
        assert.equal(isSameSourceKind(prev(plugin), 'high', plugin), false);
        assert.equal(isSameSourceKind(null, 'high', plugin), false);
    });

    it('refuses when the previous source has no origin (paused by an older version)', () => {
        assert.equal(
            isSameSourceKind(prev({ url: 'x', quality: 'standard' }), 'standard', plugin),
            false,
        );
    });

    it('only compares quality when there is no previous source', () => {
        assert.equal(isSameSourceKind(null, 'standard', embedded), true);
    });
});
