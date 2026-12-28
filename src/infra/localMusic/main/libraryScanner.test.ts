import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'events';
import electron from 'electron';
import type { IScanFolder, IScanProgress, ScanEvent } from '@appTypes/infra/localMusic';
import LibraryScanner from './libraryScanner';

class FakeChild extends EventEmitter {
    public killed = false;
    public postMessage() {}
    public kill() {
        this.killed = true;
    }
}

const last = <T>(items: T[]): T => items[items.length - 1];

function setup() {
    const children: FakeChild[] = [];
    (electron as unknown as { utilityProcess: unknown }).utilityProcess = {
        fork: () => {
            const child = new FakeChild();
            children.push(child);
            return child;
        },
    };
    const progress: IScanProgress[] = [];
    let batches = 0;
    const scanner = new LibraryScanner({
        createRequest: ({ folderPath }) => ({ folderPath, excludedPaths: [], known: [] }),
        commitBatch: () => batches++,
        commitDone: () => {},
        onProgress: (value) => progress.push(value),
    });
    return { scanner, children, progress, getBatches: () => batches };
}

const FOLDERS = [{ id: 'a', folderPath: '/a' }] as IScanFolder[];
const BATCH: ScanEvent = {
    type: 'batch',
    parsed: [],
    refreshed: [],
    progress: { phase: 'parsing', scanned: 3, total: 9 },
};

test('自动扫描途中用户点了开始扫描：并入当前扫描，并补发进度', () => {
    const { scanner, children, progress } = setup();
    void scanner.start(FOLDERS, true);
    children[0].emit('message', BATCH);
    assert.equal(last(progress).silent, true);
    void scanner.start(FOLDERS, false);
    assert.equal(children.length, 1);
    assert.deepEqual(last(progress), { phase: 'parsing', scanned: 3, total: 9, silent: false });
});

test('停止后结束子进程，迟到的结果不再入库', async () => {
    const { scanner, children, progress, getBatches } = setup();
    const result = scanner.start(FOLDERS, false);
    children[0].emit('message', BATCH);
    scanner.cancel();
    children[0].emit('message', BATCH);
    children[0].emit('exit');
    await result;
    assert.equal(children[0].killed, true);
    assert.equal(getBatches(), 1);
    assert.equal(last(progress).phase, 'done');
});

test('子进程意外退出时重试一次，再退出则报错', async () => {
    const { scanner, children } = setup();
    const result = scanner.start(FOLDERS, false);
    children[0].emit('exit');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(children.length, 2);
    children[1].emit('exit');
    await assert.rejects(result);
});
