import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { TFunction } from 'i18next';
import {
    fileNameOf,
    formatBatchInstallToast,
    installPluginFiles,
    isPluginFile,
} from './installPluginFiles';

/** 把 key 和参数原样拼出来，检查用了哪条文案、传了什么 */
const t = ((key: string, options?: Record<string, unknown>) =>
    options ? `${key}${JSON.stringify(options)}` : key) as unknown as TFunction;

describe('installPluginFiles', () => {
    it('installs every file in order and collects failures with reasons', async () => {
        const order: string[] = [];
        const result = await installPluginFiles(
            ['/a/ok.js', 'C:\\plugins\\dup.js', '/a/boom.js', '/a/silent.json'],
            async (p) => {
                order.push(p);
                if (p.endsWith('dup.js')) return { success: false, message: 'already installed' };
                if (p.endsWith('boom.js')) throw new Error('network');
                if (p.endsWith('silent.json')) return { success: false };
                return { success: true };
            },
            'invalid',
        );
        assert.deepEqual(order, [
            '/a/ok.js',
            'C:\\plugins\\dup.js',
            '/a/boom.js',
            '/a/silent.json',
        ]);
        assert.deepEqual(result, {
            installed: 1,
            failures: [
                { name: 'dup.js', reason: 'already installed' },
                { name: 'boom.js', reason: 'network' },
                { name: 'silent.json', reason: 'invalid' },
            ],
        });
    });

    it('counts the plugins inside a plugin list and its partial failures', async () => {
        const result = await installPluginFiles(
            ['/a/one.js', '/a/list.json', '/a/latest.json'],
            async (p) => {
                if (p.endsWith('list.json')) {
                    return { success: true, installed: 7, failed: 3, message: 'Failed: 3' };
                }
                if (p.endsWith('latest.json')) {
                    return {
                        success: false,
                        upToDate: true,
                        installed: 0,
                        failed: 0,
                        message: 'Up to date: 2',
                    };
                }
                return { success: true };
            },
            'invalid',
        );
        assert.deepEqual(result, {
            installed: 8,
            failures: [{ name: 'list.json', reason: 'Failed: 3', count: 3 }],
        });
        const toast = formatBatchInstallToast(result, t, 3);
        assert.equal(toast.type, 'warn');
        assert.match(toast.message, /"installed":8,"failed":3/);
    });

    it('does not count up-to-date files as failures unless nothing else happened', async () => {
        const upToDate = async (p: string) =>
            p.endsWith('new.js')
                ? { success: true }
                : { success: false, upToDate: true, message: 'up to date' };
        assert.deepEqual(await installPluginFiles(['/new.js', '/old.js'], upToDate, 'x'), {
            installed: 1,
            failures: [],
        });
        // 拖入时有被跳过的文件：只报跳过的，已是最新的不再算失败
        assert.deepEqual(
            await installPluginFiles(['/old.js'], upToDate, 'x', [
                { name: 'notes.txt', reason: 'invalid' },
            ]),
            { installed: 0, failures: [{ name: 'notes.txt', reason: 'invalid' }] },
        );
        assert.deepEqual(await installPluginFiles(['/old.js', '/old2.js'], upToDate, 'x'), {
            installed: 0,
            failures: [
                { name: 'old.js', reason: 'up to date' },
                { name: 'old2.js', reason: 'up to date' },
            ],
        });
    });

    it('does not start the next install before the previous one finishes', async () => {
        let running = 0;
        let maxRunning = 0;
        await installPluginFiles(
            ['/1.js', '/2.js', '/3.js'],
            async () => {
                running += 1;
                maxRunning = Math.max(maxRunning, running);
                await new Promise((r) => setTimeout(r, 5));
                running -= 1;
                return { success: true };
            },
            'invalid',
        );
        assert.equal(maxRunning, 1);
    });
});

describe('formatBatchInstallToast', () => {
    it('reports success when everything installed', () => {
        assert.deepEqual(formatBatchInstallToast({ installed: 3, failures: [] }, t, 3), {
            type: 'success',
            message: 'plugin.install_batch_success{"count":3}',
        });
    });

    it('lists failures, warn when some installed and error when none did', () => {
        const failures = [
            { name: 'a.js', reason: 'x' },
            { name: 'b.js', reason: 'y' },
        ];
        const partial = formatBatchInstallToast({ installed: 1, failures }, t, 3);
        assert.equal(partial.type, 'warn');
        assert.equal(
            partial.message,
            'plugin.install_batch_result' +
                JSON.stringify({
                    installed: 1,
                    failed: 2,
                    details:
                        'plugin.install_batch_detail{"name":"a.js","reason":"x"}' +
                        'plugin.install_batch_separator' +
                        'plugin.install_batch_detail{"name":"b.js","reason":"y"}',
                }),
        );
        assert.equal(formatBatchInstallToast({ installed: 0, failures }, t, 2).type, 'error');
    });
});

describe('formatBatchInstallToast for a single file', () => {
    it('keeps the single-install messages for one plugin', () => {
        assert.deepEqual(formatBatchInstallToast({ installed: 1, failures: [] }, t, 1), {
            type: 'success',
            message: 'plugin.install_successfully',
        });
        assert.deepEqual(
            formatBatchInstallToast(
                { installed: 0, failures: [{ name: 'a.js', reason: 'bad' }] },
                t,
                1,
            ),
            { type: 'error', message: 'plugin.install_failed: bad' },
        );
    });

    it('reports a plugin list with failures as a batch', () => {
        const toast = formatBatchInstallToast(
            { installed: 7, failures: [{ name: 'list.json', reason: 'r', count: 3 }] },
            t,
            1,
        );
        assert.equal(toast.type, 'warn');
        assert.match(toast.message, /"installed":7,"failed":3/);
        assert.equal(
            formatBatchInstallToast({ installed: 7, failures: [] }, t, 1).message,
            'plugin.install_batch_success{"count":7}',
        );
    });
});

describe('helpers', () => {
    it('extracts file names from POSIX and Windows paths', () => {
        assert.equal(fileNameOf('/x/y/p.js'), 'p.js');
        assert.equal(fileNameOf('C:\\x\\p.json'), 'p.json');
        assert.equal(fileNameOf('p.js'), 'p.js');
    });

    it('recognises plugin files by MIME type or extension', () => {
        assert.equal(isPluginFile({ name: 'a.js', type: '' }), true);
        assert.equal(isPluginFile({ name: 'A.JSON', type: '' }), true);
        assert.equal(isPluginFile({ name: 'noext', type: 'application/javascript' }), true);
        assert.equal(isPluginFile({ name: 'a.txt', type: 'text/plain' }), false);
    });
});
