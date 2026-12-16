/**
 * 下载拿到 HLS / DASH 清单（没有后缀的流接口）时按失败处理，不登记为完成
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';
import type { IDownloadTask } from '@appTypes/infra/downloadManager';
import { DownloadTask } from './downloadTask';

let server: http.Server;
let base: string;
let dir: string;

before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-manifest-'));
    server = http.createServer((req, res) => {
        const type = decodeURIComponent((req.url ?? '/').slice(1));
        res.writeHead(200, { 'Content-Type': type });
        res.end('#EXTM3U\n#EXT-X-ENDLIST\n');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

function run(contentType: string) {
    const filePath = path.join(dir, contentType.replace(/\W/g, '_'));
    const task = {
        id: 'id',
        filePath,
        tempPath: `${filePath}.downloading`,
        mediaSource: JSON.stringify({ url: `${base}/${encodeURIComponent(contentType)}` }),
        downloadedBytes: 0,
        totalBytes: 0,
    } as unknown as IDownloadTask;
    return new Promise<{ error?: Error; completed: boolean }>((resolve) => {
        new DownloadTask(task)
            .execute(
                () => {},
                () => resolve({ completed: true }),
                (error) => resolve({ error, completed: false }),
            )
            .catch((error) => resolve({ error, completed: false }));
    });
}

describe('DownloadTask streaming manifests', () => {
    for (const type of [
        'application/vnd.apple.mpegurl',
        'application/x-mpegURL; charset=utf-8',
        'application/dash+xml',
    ]) {
        it(`fails on ${type}`, async () => {
            const result = await run(type);
            assert.equal(result.completed, false);
            assert.match(result.error?.message ?? '', /Not an audio file/);
        });
    }
});
