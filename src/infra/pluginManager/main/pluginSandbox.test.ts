import { describe, it, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import axios from 'axios';
import { executePluginCode } from './pluginSandbox';
import { PluginStorage } from './pluginStorage';

let tmpDir: string;
let storage: PluginStorage;

before(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-sandbox-'));
    storage = new PluginStorage(tmpDir);
});

after(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
});

/**
 * 在沙箱里加载插件，并调用它的 probe 方法（插件以 probe 返回要检查的值）。
 * 沙箱里的字面量来自另一个 realm，先克隆成宿主对象再比较。
 */
async function probe(code: string): Promise<unknown> {
    const instance = executePluginCode(code, 'test-hash', storage, 'test.js') as any;
    assert.ok(instance, 'plugin should load');
    return structuredClone(await instance.probe?.());
}

describe('plugin env', () => {
    it('exposes read-only capabilities.structuredLyric', async () => {
        const result = await probe(`
            const before = env.capabilities && env.capabilities.structuredLyric;
            try { env.capabilities.structuredLyric = false; } catch (e) {}
            try { env.capabilities = { structuredLyric: false }; } catch (e) {}
            try { delete env.capabilities; } catch (e) {}
            try { Object.defineProperty(env, 'capabilities', { value: {} }); } catch (e) {}
            module.exports = {
                platform: 'T',
                probe: async () => [
                    before,
                    env.capabilities.structuredLyric,
                    process.env.capabilities.structuredLyric,
                    Object.keys(env).includes('capabilities'),
                    Object.isFrozen(env.capabilities),
                ],
            };
        `);
        assert.deepEqual(result, [true, true, true, true, true]);
    });

    it('does not throw on a defensive capabilities assignment in strict mode', async () => {
        const result = await probe(`
            'use strict';
            let threw = false;
            try {
                env.capabilities = env.capabilities || {};
                env.capabilities = { structuredLyric: false };
            } catch (e) {
                threw = true;
            }
            module.exports = {
                platform: 'T',
                probe: async () => [threw, env.capabilities.structuredLyric],
            };
        `);
        assert.deepEqual(result, [false, true]);
    });
});

describe('pluginPolyfill require', () => {
    it('returns null with a warning for modules outside the whitelist', async () => {
        const warn = mock.method(console, 'warn', () => {});
        try {
            const result = await probe(
                "const c = require('crypto'); module.exports = { platform: 'T', probe: async () => c };",
            );
            assert.equal(result, null);
            assert.equal(warn.mock.callCount(), 1);
        } finally {
            warn.mock.restore();
        }
    });

    it('fills .default for function modules (dayjs, big-integer)', async () => {
        const result = await probe(
            "const d = require('dayjs').default; const b = require('big-integer').default; module.exports = { platform: 'T', probe: async () => [typeof d, b(5).add(1).toString()] };",
        );
        assert.deepEqual(result, ['function', '6']);
    });

    it('supports tsc output without esModuleInterop', async () => {
        const result = await probe(
            '"use strict";Object.defineProperty(exports, "__esModule", { value: true });' +
                "const dayjs_1 = require('dayjs'); const axios_1 = require('axios');" +
                "exports.default = { platform: 'T', probe: async () => [dayjs_1.default(0).year() > 1960, typeof axios_1.default.get] };",
        );
        assert.deepEqual(result, [true, 'function']);
    });

    it('gives plugin axios a 15s default timeout without touching the shared axios', async () => {
        const original = axios.defaults.timeout;
        axios.defaults.timeout = 0;
        try {
            const result = await probe(
                "const a = require('axios'); module.exports = { platform: 'T', probe: async () => a.defaults.timeout };",
            );
            assert.equal(result, 15000);
            assert.equal(axios.defaults.timeout, 0);
        } finally {
            axios.defaults.timeout = original;
        }
    });
});

describe('pluginSandbox globals', () => {
    it('proxies every console method', async () => {
        const time = mock.method(console, 'time', () => {});
        const timeEnd = mock.method(console, 'timeEnd', () => {});
        const group = mock.method(console, 'group', () => {});
        const table = mock.method(console, 'table', () => {});
        try {
            await probe(
                "console.time('x'); console.timeEnd('x'); module.exports = { platform: 'T', probe: async () => { console.group('g'); console.table([1]); } };",
            );
            assert.equal(time.mock.callCount(), 1);
            assert.equal(timeEnd.mock.callCount(), 1);
            assert.equal(group.mock.callCount(), 1);
            assert.equal(table.mock.callCount(), 1);
        } finally {
            time.mock.restore();
            timeEnd.mock.restore();
            group.mock.restore();
            table.mock.restore();
        }
    });

    it('exposes global and globalThis as the sandbox itself', async () => {
        const result = await probe(
            "global.__flag = 1; module.exports = { platform: 'T', probe: async () => [typeof global, global === globalThis, __flag, typeof globalThis.Buffer] };",
        );
        assert.deepEqual(result, ['object', true, 1, 'function']);
    });

    it('protects global like the other injected globals', async () => {
        const result = await probe(
            "global = 1; module.exports = { platform: 'T', probe: async () => typeof global };",
        );
        assert.equal(result, 'object');
    });

    it('provides setImmediate and queueMicrotask', async () => {
        const result = await probe(
            "module.exports = { platform: 'T', probe: () => Promise.all([new Promise((r) => setImmediate(() => r(1))), new Promise((r) => queueMicrotask(() => r(2)))]) };",
        );
        assert.deepEqual(result, [1, 2]);
    });

    it('provides structuredClone, fetch classes and performance', async () => {
        const result = await probe(
            "module.exports = { platform: 'T', probe: async () => [structuredClone({ a: { b: 1 } }).a.b, typeof Headers, typeof FormData, typeof Request, typeof Response, typeof performance.now] };",
        );
        assert.deepEqual(result, [1, 'function', 'function', 'function', 'function', 'function']);
    });

    it('still loads when the host lacks fetch classes and structuredClone (Node 16)', async () => {
        const names = ['Headers', 'FormData', 'Request', 'Response', 'structuredClone'];
        const saved = names.map((name) => [
            name,
            Object.getOwnPropertyDescriptor(globalThis, name),
        ]);
        let instance: any;
        try {
            for (const name of names) delete (globalThis as any)[name];
            instance = executePluginCode(
                "globalThis.Headers = function H() {}; module.exports = { platform: 'T', probe: async () => [typeof Headers, typeof structuredClone].join() };",
                'test-hash',
                storage,
                'test.js',
            );
        } finally {
            for (const [name, desc] of saved) {
                if (desc)
                    Object.defineProperty(globalThis, name as string, desc as PropertyDescriptor);
            }
        }
        assert.ok(instance, 'plugin should load');
        // 缺的全局不注入，插件可以自己 polyfill
        assert.equal(await instance.probe(), 'function,undefined');
    });
});
