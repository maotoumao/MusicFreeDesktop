import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { IAppConfig } from '@appTypes/infra/appConfig';
import { setupReduceEffects, REDUCE_EFFECTS_CLASS } from './reduceEffects';

function fakeRoot() {
    const classes = new Set<string>();
    return {
        classes,
        classList: {
            toggle(name: string, force?: boolean) {
                if (force) classes.add(name);
                else classes.delete(name);
                return !!force;
            },
        } as unknown as DOMTokenList,
    };
}

function fakeConfig(initial: IAppConfig) {
    const callbacks: Array<(patch: IAppConfig) => void> = [];
    return {
        getConfigByKey: (key: 'normal.reduceEffects') => initial[key],
        onConfigUpdated: (cb: (patch: IAppConfig) => void) => {
            callbacks.push(cb);
        },
        emit: (patch: IAppConfig) => callbacks.forEach((cb) => cb(patch)),
    };
}

describe('setupReduceEffects', () => {
    it('applies the saved setting at startup', () => {
        const root = fakeRoot();
        setupReduceEffects(root, fakeConfig({ 'normal.reduceEffects': true }));
        assert.equal(root.classes.has(REDUCE_EFFECTS_CLASS), true);

        const off = fakeRoot();
        setupReduceEffects(off, fakeConfig({}));
        assert.equal(off.classes.has(REDUCE_EFFECTS_CLASS), false);
    });

    it('follows later changes and ignores unrelated keys', () => {
        const root = fakeRoot();
        const config = fakeConfig({});
        setupReduceEffects(root, config);

        config.emit({ 'normal.reduceEffects': true });
        assert.equal(root.classes.has(REDUCE_EFFECTS_CLASS), true);

        config.emit({ 'normal.language': 'en-US' });
        assert.equal(root.classes.has(REDUCE_EFFECTS_CLASS), true);

        config.emit({ 'normal.reduceEffects': false });
        assert.equal(root.classes.has(REDUCE_EFFECTS_CLASS), false);
    });
});
