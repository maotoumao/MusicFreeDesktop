import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import axios from 'axios';
import { getPluginAxios } from './legacyPluginAxios';

describe('getPluginAxios', () => {
    it('follows the shared proxy agents until the plugin sets its own', () => {
        const pluginAxios = getPluginAxios();
        const original = axios.defaults.httpAgent;
        const shared = new http.Agent();
        const own = new http.Agent();
        try {
            axios.defaults.httpAgent = shared;
            assert.equal(pluginAxios.defaults.httpAgent, shared);
            // 插件自建的实例也带上当时的代理
            assert.equal(pluginAxios.create().defaults.httpAgent, shared);
            axios.defaults.httpAgent = undefined;
            assert.equal(pluginAxios.defaults.httpAgent, undefined);

            pluginAxios.defaults.httpAgent = own;
            axios.defaults.httpAgent = shared;
            assert.equal(pluginAxios.defaults.httpAgent, own);
        } finally {
            axios.defaults.httpAgent = original;
        }
    });

    it('keeps the static helpers plugins use and its own defaults', () => {
        const pluginAxios = getPluginAxios();
        assert.equal((pluginAxios as any).default, pluginAxios);
        assert.equal(pluginAxios.CancelToken, axios.CancelToken);
        assert.equal(typeof pluginAxios.isAxiosError, 'function');
        assert.equal(pluginAxios.defaults.timeout, 15000);
        assert.notEqual(pluginAxios.defaults.headers, axios.defaults.headers);
    });
});
