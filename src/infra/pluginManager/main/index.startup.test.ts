/** 启动时读取已安装的插件：代码没变的不执行，重复的留一份，坏的不影响别的 */
import { after, before, describe, it } from 'node:test';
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
        assert.deepEqual(second.plugins, first.plugins);

        // 缓存命中的插件首次调用时加载
        const { hash } = second.plugins.find((it) => it.platform === 'A')!;
        const params = { hash, method: 'getMusicInfo', args: [{ id: '1' }] };
        const info = (await invoke(IPC_CALL_PLUGIN_METHOD, params)) as { version: string };
        assert.equal(info.version, '1.0.0');
        assert.equal(second.host.loads.length, 1);
    });

    it('probes everything again when the cache is unusable or from an older format', async () => {
        const cache = path.join(userData, PLUGIN_CACHE_FILE_NAME);
        const { plugins } = JSON.parse(fs.readFileSync(cache, 'utf-8'));
        for (const text of ['{', 'null', JSON.stringify({ plugins })]) {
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
});
