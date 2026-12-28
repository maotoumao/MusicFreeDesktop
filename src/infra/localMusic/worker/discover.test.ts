import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import { discoverAudioFiles, type IFoundFile } from './discover';
import TaskPool from './taskPool';

function createLibrary(t: { after: (fn: () => void) => void }): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mfd-discover-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    for (const name of ['a.mp3', 'b.txt', 'sub/c.FLAC', 'sub/deep/d.m4b', 'skip/e.mp3']) {
        fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
        fs.writeFileSync(path.join(root, name), 'x');
    }
    return root;
}

async function discover(root: string, excluded: string[] = []) {
    const found: string[] = [];
    const isGone = await discoverAudioFiles(root, excluded, new TaskPool(4), (file: IFoundFile) =>
        found.push(path.relative(root, file.filePath).split(path.sep).join('/')),
    );
    return { found: found.sort(), isGone };
}

test('递归列出支持的音频文件，跳过排除的文件夹', async (t) => {
    const root = createLibrary(t);
    const { found } = await discover(root, [path.join(root, 'skip')]);
    assert.deepEqual(found, ['a.mp3', 'sub/c.FLAC', 'sub/deep/d.m4b']);
});

test('目录读取失败时，里面的歌不算已删除', async (t) => {
    const root = createLibrary(t);
    const original = fsp.readdir;
    t.mock.method(fsp, 'readdir', (dir: string, options: never) =>
        dir.endsWith('sub')
            ? Promise.reject(Object.assign(new Error(), { code: 'EACCES' }))
            : original(dir, options),
    );
    const { found, isGone } = await discover(root);
    assert.deepEqual(found, ['a.mp3', 'skip/e.mp3']);
    assert.equal(isGone(path.join(root, 'sub', 'deep', 'd.m4b')), false);
    assert.equal(isGone(path.join(root, 'gone.mp3')), true);
});

test('扫描文件夹本身不存在（硬盘拔掉）时，不把歌算作已删除', async () => {
    const root = path.join(os.tmpdir(), 'mfd-missing-folder');
    const { found, isGone } = await discover(root);
    assert.deepEqual(found, []);
    assert.equal(isGone(path.join(root, 'a.mp3')), false);
});

test('扫描途中硬盘掉线时，不把剩下的歌算作已删除', async (t) => {
    const root = createLibrary(t);
    t.mock.method(fsp, 'stat', () =>
        Promise.reject(Object.assign(new Error(), { code: 'ENOENT' })),
    );
    const { isGone } = await discover(root);
    assert.equal(isGone(path.join(root, 'a.mp3')), false);
});

test('读取失败的扫描文件夹以分隔符结尾（盘根目录）时，也不算已删除', async () => {
    const root = path.join(os.tmpdir(), 'mfd-missing-drive') + path.sep;
    const { isGone } = await discover(root);
    assert.equal(isGone(path.join(root, 'a.mp3')), false);
});

test('任务池：并发不超过上限，执行中新加的任务也会等到', async () => {
    const pool = new TaskPool(3);
    let running = 0;
    let peak = 0;
    let finished = 0;
    const task = (depth: number) => async () => {
        peak = Math.max(peak, ++running);
        await new Promise((resolve) => setImmediate(resolve));
        if (depth > 0) pool.add(task(depth - 1));
        running--;
        finished++;
    };
    for (let i = 0; i < 2000; i++) pool.add(task(1));
    await pool.idle();
    assert.equal(finished, 4000);
    assert.equal(peak, 3);
});
