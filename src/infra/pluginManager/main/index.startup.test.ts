/** 启动时读取已安装的插件：代码没变的不执行，重复的留一份，坏的不影响别的 */
import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ipcMain } from 'electron';
import { PluginHostStub } from '../../../../scripts/test/pluginHostStub';
import {
    IPC_CALL_PLUGIN_METHOD,
    IPC_GET_ALL_PLUGINS,
    PLUGIN_CACHE_FILE_NAME,
    PLUGIN_DIR_NAME,
    PLUGIN_META_FILE_NAME,
    PLUGIN_STORAGE_DIR_NAME,
    PLUGIN_STORAGE_FILE_NAME,
} from '../common/constant';
import { computeHash } from './loadedPlugin';

type Handler = (...args: unknown[]) => unknown;
const ipcHandlers = new Map<string, Handler>();
(ipcMain as unknown as { handle: (channel: string, fn: Handler) => void }).handle = (channel, fn) =>
    ipcHandlers.set(channel, fn);
const invoke = (channel: string, ...args: unknown[]) => ipcHandlers.get(channel)!({}, ...args);

const code = (platform: string, version?: string) =>
    `module.exports = { platform: '${platform}', version: ${JSON.stringify(version)},
        getMusicInfo: () => ({ version: ${JSON.stringify(version)} }) };`;

let userData: string;
const pluginDir = () => path.join(userData, PLUGIN_DIR_NAME);
const write = (name: string, text: string) => fs.writeFileSync(path.join(pluginDir(), name), text);

/** 等于重启一次 App：每次都用新的 PluginManager */
async function start() {
    const file = require.resolve('./index');
    delete require.cache[file];
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { default: pluginManager } = require('./index');
    const host = new PluginHostStub();
    pluginManager.setup({
        appConfigReader: {
            getConfigByKey: (): undefined => undefined,
            getConfig: (): object => ({}),
            onConfigUpdated: (): void => {},
        },
        mediaMeta: {},
        musicItemProvider: {},
        runtimeBridge: host,
        getCurrentMusic: (): null => null,
    });
    pluginManager.registerBuiltinPlugin({ platform: '本地', _path: '' }, 'local');
    const plugins = (await invoke(IPC_GET_ALL_PLUGINS)) as IPlugin.IPluginDelegate[];
    pluginManager.dispose();
    return { host, plugins, names: plugins.map((it) => `${it.platform}@${it.version}`).sort() };
}

before(() => {
    userData = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-plugin-startup-'));
    globalContext.appPath.userData = userData;
    fs.mkdirSync(pluginDir());
});

after(() => fs.rmSync(userData, { recursive: true, force: true }));

describe('PluginManager startup', () => {
    it('probes new files once and runs nothing on the next start', async () => {
        write('a.js', code('A', '1.0.0'));
        write('copy.js', code('A', '1.0.0'));
        write('b.js', code('B', '1.0.0'));
        write('bad.js', 'throw new Error("bad")');
        write('local.js', code('本地', '9.0.0'));
        write('half.js.tmp', 'module.exp');
        const first = await start();
        assert.deepEqual(first.names, ['A@1.0.0', 'B@1.0.0', '本地@undefined']);
        assert.equal(first.host.loads.length, 4);
        assert.equal(fs.existsSync(path.join(pluginDir(), 'half.js.tmp')), false);
        assert.equal(fs.existsSync(path.join(pluginDir(), 'bad.js')), true);

        for (const name of ['copy.js', 'bad.js', 'local.js']) {
            fs.rmSync(path.join(pluginDir(), name));
        }
        const second = await start();
        assert.deepEqual(second.names, first.names);
        assert.deepEqual(second.host.loads, []);
        // 内容相同的两个文件，先读完的那个被认下来，路径可能不同
        const withoutPath = (it: IPlugin.IPluginDelegate) => ({ ...it, path: '' });
        assert.deepEqual(second.plugins.map(withoutPath), first.plugins.map(withoutPath));

        // 缓存命中的插件首次调用时加载
        const { hash } = second.plugins.find((it) => it.platform === 'A')!;
        const params = { hash, method: 'getMusicInfo', args: [{ id: '1' }] };
        const info = (await invoke(IPC_CALL_PLUGIN_METHOD, params)) as { version: string };
        assert.equal(info.version, '1.0.0');
        assert.equal(second.host.loads.length, 1);
    });

    it('probes everything again when the cache is unusable or from an older format', async () => {
        const cache = path.join(userData, PLUGIN_CACHE_FILE_NAME);
        const { plugins, probes } = JSON.parse(fs.readFileSync(cache, 'utf-8'));
        for (const text of ['{', 'null', JSON.stringify({ version: '0.9.0', plugins, probes })]) {
            fs.writeFileSync(cache, text);
            assert.equal((await start()).host.loads.length, 2);
        }
    });

    it('keeps one copy after an interrupted update, with its data', async () => {
        const [old, next, same] = [code('A', '1.0.0'), code('A', '1.1.0'), code('B', '1.0.0')];
        const sameButNew = `${same}\n`;
        write('a2.js', next);
        write('b2.js', sameButNew);
        const storageFile = path.join(userData, PLUGIN_STORAGE_DIR_NAME, PLUGIN_STORAGE_FILE_NAME);
        const metaFile = path.join(userData, PLUGIN_META_FILE_NAME);
        const hashes = [old, next, same, sameButNew].map(computeHash);
        const data = Object.fromEntries(hashes.map((hash) => [hash, { k: hash }]));
        fs.mkdirSync(path.dirname(storageFile), { recursive: true });
        fs.writeFileSync(storageFile, JSON.stringify(data));
        fs.writeFileSync(
            metaFile,
            JSON.stringify(Object.fromEntries(hashes.map((hash, order) => [hash, { order }]))),
        );

        const { plugins, names } = await start();
        assert.deepEqual(names, ['A@1.1.0', 'B@1.0.0', '本地@undefined']);
        // 版本高的赢；分不出高低时留缓存里已有的
        const kept = [computeHash(next), computeHash(same)].sort();
        assert.deepEqual(
            plugins
                .map((it) => it.hash)
                .filter((it) => it !== 'local')
                .sort(),
            kept,
        );
        const storage = JSON.parse(fs.readFileSync(storageFile, 'utf-8'));
        assert.deepEqual(Object.keys(storage).sort(), kept);
        const files = fs.readdirSync(pluginDir()).map((name) => {
            return computeHash(fs.readFileSync(path.join(pluginDir(), name), 'utf-8'));
        });
        assert.deepEqual([...new Set(files)].sort(), kept);
    });

    describe('duplicates and unreadable data', () => {
        const storageFile = () =>
            path.join(userData, PLUGIN_STORAGE_DIR_NAME, PLUGIN_STORAGE_FILE_NAME);
        const metaFile = () => path.join(userData, PLUGIN_META_FILE_NAME);
        const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf-8'));
        const [v1, v2] = [code('D', '1.0.0'), code('D', '2.0.0')];
        const [h1, h2] = [v1, v2].map(computeHash);

        beforeEach(() => {
            fs.rmSync(userData, { recursive: true, force: true });
            fs.mkdirSync(pluginDir(), { recursive: true });
            fs.mkdirSync(path.dirname(storageFile()));
            write('v1.js', v1);
            fs.writeFileSync(storageFile(), JSON.stringify({ [h1]: { token: 't' } }));
            fs.writeFileSync(metaFile(), JSON.stringify({ [h1]: { userVariables: { a: '1' } } }));
        });

        it('hands the data over when the newer copy has none', async () => {
            write('v2.js', v2);
            assert.deepEqual((await start()).names, ['D@2.0.0', '本地@undefined']);
            assert.deepEqual(readJson(storageFile()), { [h2]: { token: 't' } });
            assert.deepEqual(readJson(metaFile())[h2].userVariables, { a: '1' });
            assert.deepEqual(fs.readdirSync(pluginDir()), ['v2.js']);
        });

        it('keeps both copies of the data while the older file cannot be removed', async (t) => {
            write('v2.js', v2);
            t.mock.method(console, 'error', () => {});
            const rmSync = fs.rmSync;
            t.mock.method(fs, 'rmSync', (file: string, options: object) => {
                if (file.endsWith('v1.js')) throw new Error('EBUSY');
                rmSync(file, options);
            });
            assert.deepEqual((await start()).names, ['D@2.0.0', '本地@undefined']);
            assert.deepEqual(readJson(storageFile()), {
                [h1]: { token: 't' },
                [h2]: { token: 't' },
            });
        });

        it('hands over settings on their own, keeping what the newer copy already has', async () => {
            write('v2.js', v2);
            fs.writeFileSync(storageFile(), JSON.stringify({ [h1]: { a: '1' }, [h2]: { b: '2' } }));
            const old = { order: 9, enabled: false, sourceRedirectPlatform: 'X' };
            const oldMeta = { ...old, userVariables: { a: '1' } };
            const metas = { [h1]: oldMeta, [h2]: { order: 3, userVariables: {} } };
            fs.writeFileSync(metaFile(), JSON.stringify(metas));
            await start();
            assert.deepEqual(readJson(storageFile()), { [h2]: { b: '2' } });
            assert.deepEqual(readJson(metaFile()), { [h2]: { ...oldMeta, order: 3 } });
        });

        for (const unreadable of ['storage', 'meta']) {
            it(`keeps both copies while the ${unreadable} cannot be read`, async (t) => {
                write('v2.js', v2);
                t.mock.method(console, 'error', () => {});
                const target = unreadable === 'meta' ? metaFile() : storageFile();
                const { readFileSync } = fs;
                const blocked = t.mock.method(fs, 'readFileSync', ((file: string, ...rest: []) => {
                    if (file === target) throw new Error('EBUSY');
                    return readFileSync(file, ...rest);
                }) as typeof fs.readFileSync);
                await start();
                blocked.mock.restore();
                assert.equal(fs.readdirSync(pluginDir()).length, 2);

                await start();
                assert.deepEqual(readJson(storageFile()), { [h2]: { token: 't' } });
                assert.deepEqual(readJson(metaFile())[h2].userVariables, { a: '1' });
                assert.deepEqual(fs.readdirSync(pluginDir()), ['v2.js']);
            });
        }

        it('never overwrites data it failed to read', async (t) => {
            t.mock.method(console, 'error', () => {});
            const before = [storageFile(), metaFile()].map((it) => fs.readFileSync(it, 'utf-8'));
            const readFileSync = fs.readFileSync;
            const blocked = t.mock.method(fs, 'readFileSync', ((file: string, ...rest: []) => {
                if (file === storageFile() || file === metaFile()) throw new Error('EBUSY');
                return readFileSync(file, ...rest);
            }) as typeof fs.readFileSync);
            assert.deepEqual((await start()).names, ['D@1.0.0', '本地@undefined']);
            blocked.mock.restore();
            const after = [storageFile(), metaFile()].map((it) => fs.readFileSync(it, 'utf-8'));
            assert.deepEqual(after, before);
        });

        it('sets a broken data file aside and starts over', async (t) => {
            t.mock.method(console, 'error', () => {});
            fs.writeFileSync(storageFile(), '{"a');
            assert.deepEqual((await start()).names, ['D@1.0.0', '本地@undefined']);
            assert.equal(fs.readFileSync(`${storageFile()}.broken`, 'utf-8'), '{"a');
        });

        it('refuses to run a file that changed after it was registered', async (t) => {
            t.mock.method(console, 'error', () => {});
            const { host } = await start();
            write('v1.js', v2);
            const params = { hash: h1, method: 'getMusicInfo', args: [{ id: '1' }] };
            await assert.rejects(async () => invoke(IPC_CALL_PLUGIN_METHOD, params));
            assert.deepEqual(host.loads, [v1]);
        });

        it('tells the list why a plugin is unavailable until it is updated', async () => {
            fs.rmSync(path.join(pluginDir(), 'v1.js'));
            // 探测时正常，正式加载时（有用户变量）才抛错
            const text = `if (env.getUserVariables().a) throw new Error('bad');\n${v1}`;
            const hash = computeHash(text);
            write('v1.js', text);
            fs.writeFileSync(metaFile(), JSON.stringify({ [hash]: { userVariables: { a: '1' } } }));
            const { plugins } = await start();
            assert.ok(plugins.every((it) => !it.unavailable));
            const params = { hash, method: 'getMusicInfo', args: [{ id: '1' }] };
            await assert.rejects(async () => invoke(IPC_CALL_PLUGIN_METHOD, params));
            const after = (await invoke(IPC_GET_ALL_PLUGINS)) as IPlugin.IPluginDelegate[];
            assert.equal(after.find((it) => it.platform === 'D')!.unavailable, 'parseError');
            const cache = readJson(path.join(userData, PLUGIN_CACHE_FILE_NAME));
            assert.ok(cache.plugins.every((it: IPlugin.IPluginDelegate) => !it.unavailable));
        });
    });
});
