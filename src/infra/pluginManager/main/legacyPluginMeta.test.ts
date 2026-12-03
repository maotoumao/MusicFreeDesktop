import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { IPluginMetaAll } from '@appTypes/infra/pluginManager';
import { mergeLegacyPluginMeta, pickLegacyPluginMeta } from './legacyPluginMeta';

describe('pickLegacyPluginMeta', () => {
    it('picks private.pluginMeta from the loaded config and returns null when it is absent', () => {
        assert.equal(pickLegacyPluginMeta(undefined), null);
        assert.equal(pickLegacyPluginMeta({ other: 1 }), null);
        assert.equal(pickLegacyPluginMeta({ 'private.pluginMeta': 'bad' }), null);
        assert.deepEqual(
            pickLegacyPluginMeta({ 'private.pluginMeta': { A: { order: 2 } }, other: 1 }),
            { A: { order: 2 } },
        );
    });
});

describe('mergeLegacyPluginMeta', () => {
    it('fills order and userVariables by platform', () => {
        const meta: IPluginMetaAll = {};
        const changed = mergeLegacyPluginMeta(
            { A: { order: 3, userVariables: { cookie: 'c' } }, Gone: { order: 0 } },
            [{ hash: 'h-a', platform: 'A' }],
            meta,
        );
        assert.equal(changed, true);
        assert.deepEqual(meta, { 'h-a': { order: 3, userVariables: { cookie: 'c' } } });
    });

    it('keeps values the new version already has', () => {
        // 1.0.0 已给每个插件分配过顺序：旧版顺序不再导入，用户变量照常补齐
        const meta: IPluginMetaAll = {
            'h-a': { order: 0, userVariables: { cookie: 'new' }, enabled: false },
            'h-b': { order: 1, userVariables: {} },
        };
        const changed = mergeLegacyPluginMeta(
            {
                A: { order: 5, userVariables: { cookie: 'old' } },
                B: { order: 6, userVariables: { token: 't' } },
            },
            [
                { hash: 'h-a', platform: 'A' },
                { hash: 'h-b', platform: 'B' },
            ],
            meta,
        );
        assert.equal(changed, true);
        assert.deepEqual(meta['h-a'], {
            order: 0,
            userVariables: { cookie: 'new' },
            enabled: false,
        });
        // 空的用户变量视为缺失，用旧值补上
        assert.deepEqual(meta['h-b'], { order: 1, userVariables: { token: 't' } });
    });

    it('skips legacy order when some plugins already have one, to avoid collisions', () => {
        // 1.0.0 加载失败的插件没有 meta，现在能加载了：不能给它旧版的 0 号，和已有的 0 号撞
        const meta: IPluginMetaAll = { 'h-a': { order: 0 } };
        mergeLegacyPluginMeta(
            { A: { order: 1 }, B: { order: 0, userVariables: { k: 'v' } } },
            [
                { hash: 'h-a', platform: 'A' },
                { hash: 'h-b', platform: 'B' },
            ],
            meta,
        );
        assert.deepEqual(meta, { 'h-a': { order: 0 }, 'h-b': { userVariables: { k: 'v' } } });
    });

    it('reports no change when nothing matches', () => {
        const meta: IPluginMetaAll = { 'h-a': { order: 0 } };
        const changed = mergeLegacyPluginMeta(
            { A: { order: 3 } },
            [{ hash: 'h-a', platform: 'A' }],
            meta,
        );
        assert.equal(changed, false);
        assert.deepEqual(meta, { 'h-a': { order: 0 } });
    });
});
