/**
 * 音效门面没有总开关：均衡「原声」+ 音效「无」→ 下发空链（直通）、不算生效；选了预设或音效 → 非空链。
 * 外部依赖（appConfig / effectPack / 音效图）换成替身，引擎用真实 wasm（内置音效清单要靠它）。
 */
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import Module from 'module';
import { getDefaultStore } from 'jotai';
import type { EffectChain } from '@common/audioEffect/types';
import type { IAppConfig } from '@appTypes/infra/appConfig';

type Facade = (typeof import('./index'))['default'];

const WASM_PATH = path.resolve(__dirname, '../../native_modules/AudioFx/AudioFx.wasm');
const wasmBytes = fs.readFileSync(WASM_PATH);

/** 当前这份门面的替身状态（每次 loadFacade 重置） */
let config: IAppConfig = {};
let updates: EffectChain[] = [];
let attachCount = 0;

class FakeEffectGraph {
    update(chain: EffectChain) {
        updates.push(chain);
    }
    destroy() {}
    async takeStats(): Promise<null> {
        return null;
    }
}

function stubModule(request: string, exports: unknown): void {
    const filename = require.resolve(request);
    const mod = new Module(filename);
    mod.filename = filename;
    mod.loaded = true;
    mod.exports = exports;
    require.cache[filename] = mod;
}

function installStubs(): void {
    Object.assign(globalThis, {
        location: { href: 'file:///app/main_window/index.html' },
        fetch: async () => ({ ok: true, arrayBuffer: async () => wasmBytes }),
    });
    stubModule(WASM_PATH, { __esModule: true, default: 'AudioFx.wasm' });
    stubModule('@infra/appConfig/renderer', {
        __esModule: true,
        default: {
            getConfigByKey: (key: keyof IAppConfig) => config[key],
            setConfig: (patch: IAppConfig) => Object.assign(config, patch),
        },
    });
    stubModule('@infra/effectPack/renderer', {
        __esModule: true,
        default: {
            receiveRemoteInstalls: () => {},
            checkIndex: async () => true,
            loadInstalledPacks: async (): Promise<never[]> => [],
            readIr: async (): Promise<null> => null,
        },
    });
    stubModule('./effectGraph', { EffectGraph: FakeEffectGraph });
}

/** 按给定设置新建一份门面（清掉门面与 atoms 的模块缓存，单例与 atoms 都是新的）并 setup */
async function loadFacade(initial: IAppConfig): Promise<{ facade: Facade; active: () => boolean }> {
    for (const name of ['./index', './store', './packLibrary', './hooks']) {
        delete require.cache[require.resolve(name)];
    }
    config = { ...initial };
    updates = [];
    attachCount = 0;
    const facade = (await import('./index')).default;
    const { activeAtom } = await import('./store');
    facade.setup({
        host: {
            isAttached: false,
            attach: () => {
                attachCount++;
                return { context: {}, source: {}, destination: {} } as never;
            },
            onDispose: () => {},
        },
    });
    return { facade, active: () => getDefaultStore().get(activeAtom) };
}

/** 等到条件成立（最多约 5 s）：引擎加载是异步的 */
async function waitFor(cond: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !cond(); i++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
}

function lastChain(): EffectChain | undefined {
    return updates[updates.length - 1];
}

before(installStubs);

describe('没有总开关：原声 + 无 = 关闭', () => {
    it('启动时原声 + 无：不接入播放器、不算生效', async () => {
        const { active } = await loadFacade({});
        assert.equal(attachCount, 0);
        assert.equal(updates.length, 0);
        assert.equal(active(), false);
    });

    it('选均衡预设 → 接入并下发非空链；切回原声 → 下发空链', async () => {
        const { facade, active } = await loadFacade({});
        facade.selectEqPreset('builtin/pop');
        assert.equal(attachCount, 1);
        assert.ok((lastChain()?.nodes.length ?? 0) > 0);
        assert.equal(active(), true);

        facade.selectEqPreset('builtin/flat');
        assert.deepEqual(lastChain()?.nodes, []);
        assert.equal(active(), false);
    });

    it('自定义曲线拉动某段 → 非空链；拉回 0 → 空链', async () => {
        const { facade, active } = await loadFacade({});
        facade.setEqBandGain(3, 4);
        assert.ok((lastChain()?.nodes.length ?? 0) > 0);
        assert.equal(active(), true);

        facade.setEqBandGain(3, 0);
        assert.deepEqual(lastChain()?.nodes, []);
        assert.equal(active(), false);
    });

    it('选内置音效 → 非空链；选「无」→ 空链', async () => {
        const { facade, active } = await loadFacade({});
        const engine = await facade.loadEngine();
        const builtin = engine?.builtins[0];
        assert.ok(builtin, '引擎应提供内置音效');
        facade.selectEffect(`builtin/fx.${builtin.id}`);
        assert.ok((lastChain()?.nodes.length ?? 0) > 0);
        assert.equal(active(), true);

        facade.selectEffect(null);
        assert.deepEqual(lastChain()?.nodes, []);
        assert.equal(active(), false);
        // 选择照常落库，不写总开关
        assert.equal('audioEffect.enabled' in config, false);
    });

    it('启动时原声 + 内置音效：自行加载引擎，随后下发非空链', async () => {
        const probe = await loadFacade({});
        const id = (await probe.facade.loadEngine())?.builtins[0]?.id;
        assert.ok(id);

        const { active } = await loadFacade({
            'audioEffect.effect': { presetId: `builtin/fx.${id}`, knobs: {} },
        });
        // 引擎就绪前编排不出内置音效：链为空、未接入；setup 自己去加载引擎（这里不调 loadEngine）
        assert.equal(attachCount, 0);
        await waitFor(() => attachCount > 0);
        assert.equal(attachCount, 1);
        assert.ok((lastChain()?.nodes.length ?? 0) > 0);
        assert.equal(active(), true);
    });
});
