/**
 * PluginManager 端到端用例：旧版 meta 导入，以及换 hash（覆盖安装、更新）时 meta 与存储的迁移。
 * PluginManager 是单例、setup 只能执行一次，所以用例按顺序共享同一份状态。
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';
import { ipcMain } from 'electron';
import {
    IPC_CALL_PLUGIN_METHOD,
    IPC_UNINSTALL_PLUGIN,
    IPC_GET_ALL_PLUGIN_META,
    IPC_GET_ALL_PLUGINS,
    IPC_INSTALL_PLUGIN,
    IPC_SET_PLUGIN_META,
    IPC_UPDATE_PLUGIN,
    PLUGIN_DIR_NAME,
    PLUGIN_META_FILE_NAME,
    PLUGIN_STORAGE_DIR_NAME,
    PLUGIN_STORAGE_FILE_NAME,
} from '../common/constant';
import { PluginHostStub } from '../../../../scripts/test/pluginHostStub';
import { computeHash } from './loadedPlugin';
import pluginManager from './index';

type Handler = (...args: unknown[]) => unknown;
const ipcHandlers = new Map<string, Handler>();
(ipcMain as unknown as { handle: (channel: string, fn: Handler) => void }).handle = (channel, fn) =>
    ipcHandlers.set(channel, fn);
const invoke = (channel: string, ...args: unknown[]) => ipcHandlers.get(channel)!({}, ...args);

let userData: string;
let server: http.Server;
let srcUrl: string;
let updateCode = '';
const host = new PluginHostStub();

/** 测试插件：加载时就读一次存储和用户变量，从 getMusicInfo 返回，用来检查新代码加载时能否读到继承的数据 */
const pluginCode = (version: string, platform = 'A') =>
    `const storage = require('musicfree/storage');
    module.exports = {
        platform: '${platform}',
        version: '${version}',
        srcUrl: '${srcUrl}',
        getMusicInfo: ((token, cookie) => () => ({ token, cookie }))(
            storage.getItem('token'), env.getUserVariables().cookie ?? null),
    };`;

const callInfo = (hash: string) =>
    invoke(IPC_CALL_PLUGIN_METHOD, { hash, method: 'getMusicInfo', args: [{ id: '1' }] });

/** 直接读存储文件 */
function readStorageFile(): Record<string, Record<string, string>> {
    const file = path.join(userData, PLUGIN_STORAGE_DIR_NAME, PLUGIN_STORAGE_FILE_NAME);
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

function readStorageAfterFlush(): Record<string, Record<string, string>> {
    pluginManager.dispose();
    return readStorageFile();
}

async function getDelegate(hash: string): Promise<Record<string, any> | undefined> {
    const plugins = (await invoke(IPC_GET_ALL_PLUGINS)) as Array<Record<string, any>>;
    return plugins.find((p) => p.hash === hash);
}

before(async () => {
    server = http.createServer((_req, res) => res.end(updateCode));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    srcUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/a.js`;

    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-plugin-manager-'));
    globalContext.appPath.userData = userData;

    const v1 = pluginCode('1.0.0');
    fs.mkdirSync(path.join(userData, PLUGIN_DIR_NAME));
    fs.writeFileSync(path.join(userData, PLUGIN_DIR_NAME, 'old.js'), v1);
    fs.mkdirSync(path.join(userData, PLUGIN_STORAGE_DIR_NAME));
    fs.writeFileSync(
        path.join(userData, PLUGIN_STORAGE_DIR_NAME, PLUGIN_STORAGE_FILE_NAME),
        JSON.stringify({ [computeHash(v1)]: { token: 't1' } }),
    );

    pluginManager.setup({
        appConfigReader: {
            getConfigByKey: (): undefined => undefined,
            onConfigUpdated: () => {},
            // appConfig 读进来的旧版 config.json 保留了未知键
            getConfig: () => ({
                'private.pluginMeta': { A: { order: 7, userVariables: { cookie: 'legacy' } } },
            }),
        } as any,
        mediaMeta: {} as any,
        musicItemProvider: {} as any,
        runtimeBridge: host,
        getCurrentMusic: () => null,
    });
    await pluginManager.whenReady();
});

after(() => {
    server.close();
    fs.rmSync(userData, { recursive: true, force: true });
});

describe('PluginManager legacy meta and hash changes', () => {
    const v1Hash = () => computeHash(pluginCode('1.0.0'));
    const v2Hash = () => computeHash(pluginCode('1.1.0'));

    it('imports order and userVariables from the old config once', async () => {
        const meta = (await invoke(IPC_GET_ALL_PLUGIN_META)) as Record<string, any>;
        assert.deepEqual(meta[v1Hash()], { order: 7, userVariables: { cookie: 'legacy' } });

        const onDisk = JSON.parse(
            fs.readFileSync(path.join(userData, PLUGIN_META_FILE_NAME), 'utf-8'),
        );
        assert.deepEqual(onDisk[v1Hash()], meta[v1Hash()]);
        // 完成标记单独存放，不混进 meta
        assert.equal(fs.existsSync(path.join(userData, '.plugin-meta-legacy-imported')), true);
    });

    it('moves meta and storage when installing over the same platform', async () => {
        const file = path.join(userData, 'v2.js');
        fs.writeFileSync(file, pluginCode('1.1.0'));
        const result = (await invoke(IPC_INSTALL_PLUGIN, file)) as { success: boolean };
        assert.equal(result.success, true);

        const meta = (await invoke(IPC_GET_ALL_PLUGIN_META)) as Record<string, any>;
        assert.equal(meta[v1Hash()], undefined);
        assert.deepEqual(meta[v2Hash()].userVariables, { cookie: 'legacy' });

        const storage = readStorageAfterFlush();
        assert.equal(storage[v1Hash()], undefined);
        assert.deepEqual(storage[v2Hash()], { token: 't1' });
    });

    it('moves meta and storage when updating from srcUrl, before the new code loads', async () => {
        updateCode = pluginCode('1.2.0');
        const result = (await invoke(IPC_UPDATE_PLUGIN, v2Hash())) as { success: boolean };
        assert.equal(result.success, true);

        const v3Hash = computeHash(updateCode);
        const meta = (await invoke(IPC_GET_ALL_PLUGIN_META)) as Record<string, any>;
        assert.equal(meta[v2Hash()], undefined);
        assert.deepEqual(meta[v3Hash].userVariables, { cookie: 'legacy' });

        const storage = readStorageAfterFlush();
        assert.equal(storage[v2Hash()], undefined);
        assert.deepEqual(storage[v3Hash], { token: 't1' });

        const info = (await callInfo(v3Hash)) as Record<string, unknown>;
        assert.equal(info.token, 't1');
        assert.equal(info.cookie, 'legacy');
    });

    it('rejects an update that turns into another installed plugin and leaves both intact', async () => {
        const v3Hash = computeHash(pluginCode('1.2.0'));
        const bCode = `require('musicfree/storage').setItem('token', 'b'); ${pluginCode('9.0.0', 'B')}`;
        const file = path.join(userData, 'b.js');
        fs.writeFileSync(file, bCode);
        assert.equal(
            ((await invoke(IPC_INSTALL_PLUGIN, file)) as { success: boolean }).success,
            true,
        );

        // 安装时只探测，写的不算；首次调用才正式加载
        assert.equal(readStorageAfterFlush()[computeHash(bCode)], undefined);
        await callInfo(computeHash(bCode));

        updateCode = bCode;
        const result = (await invoke(IPC_UPDATE_PLUGIN, v3Hash)) as { success: boolean };
        assert.equal(result.success, false);

        pluginManager.dispose();
        const storage = readStorageFile();
        assert.deepEqual(storage[v3Hash], { token: 't1' });
        assert.deepEqual(storage[computeHash(bCode)], { token: 'b' });
    });

    it('rejects an update whose platform differs and rolls back the staged state', async () => {
        const v3Hash = computeHash(pluginCode('1.2.0'));
        updateCode = pluginCode('9.0.0', 'C');
        const result = (await invoke(IPC_UPDATE_PLUGIN, v3Hash)) as {
            success: boolean;
            message?: string;
        };
        assert.equal(result.success, false);
        assert.equal(result.message, 'Plugin platform changed');

        const cHash = computeHash(updateCode);
        const meta = (await invoke(IPC_GET_ALL_PLUGIN_META)) as Record<string, any>;
        assert.equal(meta[cHash], undefined);
        assert.deepEqual(meta[v3Hash].userVariables, { cookie: 'legacy' });

        pluginManager.dispose();
        const storage = readStorageFile();
        assert.equal(storage[cHash], undefined);
        assert.deepEqual(storage[v3Hash], { token: 't1' });
    });

    it('rolls back staged state when validation throws', async () => {
        const v3Hash = computeHash(pluginCode('1.2.0'));
        // 非法版本号让 compare 抛错
        updateCode = pluginCode('latest');
        const result = (await invoke(IPC_UPDATE_PLUGIN, v3Hash)) as { success: boolean };
        assert.equal(result.success, false);

        const badHash = computeHash(updateCode);
        const meta = (await invoke(IPC_GET_ALL_PLUGIN_META)) as Record<string, any>;
        assert.equal(meta[badHash], undefined);
        pluginManager.dispose();
        assert.equal(readStorageFile()[badHash], undefined);
    });

    it('isolates a rejected candidate from the active plugin', async () => {
        const v3Hash = computeHash(pluginCode('1.2.0'));
        updateCode = `env.getUserVariables().cookie = 'changed';
            require('musicfree/storage').setItem('token', 'changed');
            ${pluginCode('9.0.0', 'C')}`;
        const result = (await invoke(IPC_UPDATE_PLUGIN, v3Hash)) as { success: boolean };
        assert.equal(result.success, false);

        const meta = (await invoke(IPC_GET_ALL_PLUGIN_META)) as Record<string, any>;
        assert.deepEqual(meta[v3Hash].userVariables, { cookie: 'legacy' });
        pluginManager.dispose();
        assert.equal(readStorageFile()[computeHash(updateCode)], undefined);
        assert.deepEqual(readStorageFile()[v3Hash], { token: 't1' });
    });

    // 提交的每一步都可能失败：都要退回旧版本，数据完整
    for (const [step, method, target] of [
        ['saving the copied data', 'writeFileSync', PLUGIN_STORAGE_FILE_NAME],
        ['placing the new file', 'renameSync', '.js.tmp'],
        ['removing the old file', 'rmSync', '.js'],
    ] as const) {
        it(`keeps the old version working when ${step} fails`, async () => {
            const v3Hash = computeHash(pluginCode('1.2.0'));
            const { path: oldPath } = (await getDelegate(v3Hash))!;
            updateCode = pluginCode('2.1.0');
            const original = fs[method] as (...args: unknown[]) => unknown;
            const isTarget = (file: string) =>
                method === 'rmSync' ? file === oldPath : file.includes(target);
            (fs as any)[method] = (file: string, ...rest: unknown[]) => {
                if (isTarget(file)) throw new Error('injected');
                return original(file, ...rest);
            };
            const result = (await invoke(IPC_UPDATE_PLUGIN, v3Hash)) as { success: boolean };
            (fs as any)[method] = original;
            assert.equal(result.success, false);

            const newHash = computeHash(updateCode);
            const meta = (await invoke(IPC_GET_ALL_PLUGIN_META)) as Record<string, any>;
            assert.equal(meta[newHash], undefined);
            assert.deepEqual(meta[v3Hash].userVariables, { cookie: 'legacy' });
            const storage = readStorageAfterFlush();
            assert.equal(storage[newHash], undefined);
            assert.deepEqual(storage[v3Hash], { token: 't1' });
            assert.ok(fs.existsSync(oldPath));
            // A(v3) 和 B，没有留下新文件和临时文件
            assert.equal(fs.readdirSync(path.join(userData, PLUGIN_DIR_NAME)).length, 2);
            assert.equal(((await callInfo(v3Hash)) as { token: string }).token, 't1');
        });
    }

    it('leaves the data to the new file when neither file can be removed', async () => {
        const v3Hash = computeHash(pluginCode('1.2.0'));
        const { path: oldPath } = (await getDelegate(v3Hash))!;
        updateCode = pluginCode('2.2.0');
        const newHash = computeHash(updateCode);
        const { rmSync } = fs;
        fs.rmSync = () => {
            throw new Error('EBUSY');
        };
        const result = (await invoke(IPC_UPDATE_PLUGIN, v3Hash)) as { success: boolean };
        fs.rmSync = rmSync;
        assert.equal(result.success, false);
        const storage = readStorageAfterFlush();
        assert.deepEqual([storage[newHash], storage[v3Hash]], [{ token: 't1' }, { token: 't1' }]);

        // 还原现场
        const dir = path.join(userData, PLUGIN_DIR_NAME);
        for (const name of fs.readdirSync(dir)) {
            const file = path.join(dir, name);
            if (file !== oldPath && computeHash(fs.readFileSync(file, 'utf-8')) === newHash) {
                fs.rmSync(file);
            }
        }
    });

    it('ignores exported fields the host does not read, even unserializable ones', async () => {
        const file = path.join(userData, 'cyclic.js');
        fs.writeFileSync(
            file,
            `${pluginCode('1.0.0', 'Cyclic')} const o = {}; o.self = o; module.exports.extra = o;
            module.exports._path = '/etc/passwd';`,
        );
        const result = (await invoke(IPC_INSTALL_PLUGIN, file)) as { success: boolean };
        assert.equal(result.success, true);
        const hash = computeHash(fs.readFileSync(file, 'utf-8'));
        const delegate = (await getDelegate(hash))!;
        assert.equal(delegate.extra, undefined);
        assert.ok(delegate.path.startsWith(path.join(userData, PLUGIN_DIR_NAME)));
        await invoke(IPC_UNINSTALL_PLUGIN, hash);
        assert.deepEqual(host.clearedCookies, ['Cyclic']);
    });

    it('clears what a rejected install wrote so other plugins can still save', async () => {
        const file = path.join(userData, 'huge.js');
        // 同平台、版本更低：被拒绝；加载时写了超过上限的数据
        fs.writeFileSync(
            file,
            `require('musicfree/storage').setItem('blob', 'x'.repeat(11 * 1024 * 1024));
            ${pluginCode('0.0.1')}`,
        );
        const result = (await invoke(IPC_INSTALL_PLUGIN, file)) as { success: boolean };
        assert.equal(result.success, false);
        assert.equal(fs.readdirSync(path.join(userData, PLUGIN_DIR_NAME)).length, 2);

        // 存储仍可正常落盘
        assert.equal(readStorageAfterFlush()[computeHash(pluginCode('1.2.0'))]?.token, 't1');
    });

    it('moves large storage without counting it twice against the size limit', async () => {
        const v3Hash = computeHash(pluginCode('1.2.0'));
        const bigCode = `const s = require('musicfree/storage');
            if (!s.getItem('big')) s.setItem('big', 'x'.repeat(6 * 1024 * 1024));
            ${pluginCode('3.0.0')}`;
        // 先装一个带 6MB 数据的版本（覆盖 v3），再更新到下一个版本
        const file = path.join(userData, 'big.js');
        fs.writeFileSync(file, bigCode);
        assert.equal(
            ((await invoke(IPC_INSTALL_PLUGIN, file)) as { success: boolean }).success,
            true,
        );
        const bigHash = computeHash(bigCode);
        await callInfo(bigHash);
        assert.equal(readStorageAfterFlush()[v3Hash], undefined);

        updateCode = `${bigCode} // 3.0.1`.replace("'3.0.0'", "'3.0.1'");
        const result = (await invoke(IPC_UPDATE_PLUGIN, bigHash)) as { success: boolean };
        assert.equal(result.success, true);
        const storage = readStorageAfterFlush();
        assert.equal(storage[bigHash], undefined);
        assert.equal(storage[computeHash(updateCode)].big.length, 6 * 1024 * 1024);
        assert.equal(storage[computeHash(updateCode)].token, 't1');
    });

    it('lets the active plugin meta win over stale meta left under the new hash', async () => {
        const current = (await invoke(IPC_GET_ALL_PLUGINS)) as Array<Record<string, any>>;
        const activeHash = current.find((p) => p.platform === 'A')!.hash as string;
        await invoke(IPC_SET_PLUGIN_META, activeHash, { enabled: false });

        const code = pluginCode('4.0.0');
        // 1.0.0 的覆盖安装不清理旧 hash 的 meta：模拟新 hash 下已有过期的 meta
        await invoke(IPC_SET_PLUGIN_META, computeHash(code), {
            order: 99,
            userVariables: {},
            sourceRedirectPlatform: 'Other',
        });

        const file = path.join(userData, 'v4.js');
        fs.writeFileSync(file, code);
        assert.equal(
            ((await invoke(IPC_INSTALL_PLUGIN, file)) as { success: boolean }).success,
            true,
        );

        const meta = (await invoke(IPC_GET_ALL_PLUGIN_META)) as Record<string, any>;
        assert.equal(meta[activeHash], undefined);
        assert.equal(meta[computeHash(code)].enabled, false);
        assert.deepEqual(meta[computeHash(code)].userVariables, { cookie: 'legacy' });
        // 正在用的插件没设的字段按默认值处理，不能被残留的 meta 补上
        assert.equal(meta[computeHash(code)].sourceRedirectPlatform, undefined);
    });

    it('keeps the data when the same new version is installed twice at once', async () => {
        const code = pluginCode('5.0.0');
        const files = ['x.js', 'y.js'].map((name) => path.join(userData, name));
        for (const file of files) fs.writeFileSync(file, code);
        const results = (await Promise.all(
            files.map((file) => invoke(IPC_INSTALL_PLUGIN, file)),
        )) as { success: boolean }[];
        assert.deepEqual(results.map((it) => it.success).sort(), [false, true]);
        const meta = (await invoke(IPC_GET_ALL_PLUGIN_META)) as Record<string, any>;
        assert.deepEqual(meta[computeHash(code)].userVariables, { cookie: 'legacy' });
        assert.equal(readStorageAfterFlush()[computeHash(code)].token, 't1');
    });
});
