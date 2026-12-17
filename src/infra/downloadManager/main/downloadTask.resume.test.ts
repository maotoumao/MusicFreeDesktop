/**
 * 断点续传：已有字节时，206 响应必须带合法、能接上已有字节的 Content-Range 才能接着写（#501）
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

// 完整文件 200 字节；续传用例里前 100 字节已在临时文件中
const FULL = Buffer.alloc(200, 0x41);
const EXISTING = 100;

/** 各用例的响应：Content-Range（undefined 表示不带）与响应体 */
const RESPONSES: Record<string, { range?: string; body: Buffer }> = {
    valid: { range: 'bytes 100-199/200', body: FULL.subarray(EXISTING) },
    'valid-unknown-total': { range: 'bytes 100-199/*', body: FULL.subarray(EXISTING) },
    missing: { body: FULL.subarray(EXISTING) },
    malformed: { range: 'bytes=100-199', body: FULL.subarray(EXISTING) },
    'end-before-start': { range: 'bytes 100-99/200', body: FULL.subarray(0, 20) },
    'total-not-after-end': { range: 'bytes 100-119/110', body: FULL.subarray(0, 20) },
    // 从头下载（没有已有字节）时服务器回 206 不带 Content-Range：照常整段写入
    fresh: { body: FULL },
};

let server: http.Server;
let base: string;
let dir: string;

before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-resume-'));
    server = http.createServer((req, res) => {
        const { range, body } = RESPONSES[(req.url ?? '/').slice(1)];
        const headers: Record<string, string | number> = {
            'Content-Type': 'audio/mpeg',
            'Content-Length': body.length,
        };
        if (range) headers['Content-Range'] = range;
        res.writeHead(206, headers);
        res.end(body);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

function run(mode: string, existingBytes: number) {
    const filePath = path.join(dir, mode);
    const tempPath = `${filePath}.downloading`;
    if (existingBytes > 0) fs.writeFileSync(tempPath, FULL.subarray(0, existingBytes));
    const task = {
        id: 'id',
        filePath,
        tempPath,
        mediaSource: JSON.stringify({ url: `${base}/${mode}` }),
        downloadedBytes: existingBytes,
        totalBytes: FULL.length,
    } as unknown as IDownloadTask;
    return new Promise<{ error?: Error; completed: boolean }>((resolve) => {
        new DownloadTask(task)
            .execute(
                () => {},
                () => resolve({ completed: true }),
                (error) => resolve({ error, completed: false }),
            )
            .catch((error) => resolve({ error, completed: false }));
    }).then((result) => ({ ...result, tempPath, finalPath: task.filePath }));
}

/** 目录里本用例的成品文件（完成时 filePath 会补上识别出的扩展名，这里不依赖具体扩展名） */
function finishedFiles(mode: string) {
    return fs
        .readdirSync(dir)
        .filter((name) => name.startsWith(`${mode}.`) && !name.endsWith('.downloading'));
}

describe('DownloadTask resume', () => {
    for (const mode of ['valid', 'valid-unknown-total']) {
        it(`appends when Content-Range is ${mode}`, async () => {
            const result = await run(mode, EXISTING);
            assert.equal(result.completed, true);
            assert.equal(fs.statSync(result.finalPath).size, FULL.length);
        });
    }

    for (const mode of ['missing', 'malformed', 'end-before-start', 'total-not-after-end']) {
        it(`fails without appending when Content-Range is ${mode}`, async () => {
            const result = await run(mode, EXISTING);
            assert.equal(result.completed, false);
            assert.match(result.error?.message ?? '', /Content-Range/);
            // 临时文件保持原样，没有被追加；也没有生成成品文件
            assert.equal(fs.statSync(result.tempPath).size, EXISTING);
            assert.deepEqual(finishedFiles(mode), []);
        });
    }

    it('writes from scratch on a 206 without Content-Range when nothing was downloaded', async () => {
        const result = await run('fresh', 0);
        assert.equal(result.completed, true);
        assert.equal(fs.statSync(result.finalPath).size, FULL.length);
    });
});
