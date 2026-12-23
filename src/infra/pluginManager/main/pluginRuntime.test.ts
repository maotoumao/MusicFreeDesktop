import { it } from 'node:test';
import assert from 'node:assert/strict';
import { withStatus } from './pluginRuntime';

it('reports a failure streak only while the plugin is still usable', () => {
    const delegate = { platform: 'A', hash: 'h' } as IPlugin.IPluginDelegate;
    const status = (refusal: string | undefined, failureStreak: number) =>
        withStatus(delegate, {
            refusalOf: () => refusal,
            failureStreakOf: () => failureStreak,
        } as unknown as Parameters<typeof withStatus>[1]);
    assert.equal(status(undefined, 0), delegate);
    assert.deepEqual(status(undefined, 3), { ...delegate, failureStreak: 3 });
    assert.deepEqual(status('LOAD_TIMEOUT', 3), { ...delegate, unavailable: 'loadFailed' });
    assert.deepEqual(status('SOURCE_ERROR', 0), { ...delegate, unavailable: 'parseError' });
});
