import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { buildProxyConfig } from './index';

const settings = (host: string, port = '7890', extra = {}) => ({
    'network.proxy.enabled': true,
    'network.proxy.host': host,
    'network.proxy.port': port,
    ...extra,
});

describe('buildProxyConfig', () => {
    it('accepts the full URLs that old settings stored in the host field', () => {
        assert.equal(
            buildProxyConfig(settings('http://127.0.0.1'))?.proxyUrl,
            'http://127.0.0.1:7890',
        );
        // 主机一栏带了端口：以端口一栏为准，不能拼出两个端口
        assert.equal(
            buildProxyConfig(settings('http://127.0.0.1:7890/'))?.proxyUrl,
            'http://127.0.0.1:7890',
        );
        assert.equal(buildProxyConfig(settings('127.0.0.1'))?.proxyUrl, 'http://127.0.0.1:7890');
    });

    it('keeps an explicit https proxy scheme', () => {
        const config = buildProxyConfig(settings('https://proxy.local/', '443'));
        assert.equal(config?.scheme, 'https');
        assert.equal(config?.proxyUrl, 'https://proxy.local:443');
    });

    it('falls back to the URL port or the scheme default when the port field is blank', () => {
        assert.equal(
            buildProxyConfig(settings('https://proxy.local', ''))?.proxyUrl,
            'https://proxy.local:443',
        );
        assert.equal(
            buildProxyConfig(settings('http://127.0.0.1:7890', ''))?.proxyUrl,
            'http://127.0.0.1:7890',
        );
        // 只写了主机名时仍要求填端口
        assert.equal(buildProxyConfig(settings('127.0.0.1', '')), null);
    });

    it('encodes credentials', () => {
        const config = buildProxyConfig(
            settings('127.0.0.1', '8080', {
                'network.proxy.username': 'u@x',
                'network.proxy.password': 'p:w',
            }),
        );
        assert.equal(config?.proxyUrl, 'http://u%40x:p%3Aw@127.0.0.1:8080');
    });

    it('returns null (direct) for disabled or invalid settings', () => {
        assert.equal(
            buildProxyConfig({ ...settings('127.0.0.1'), 'network.proxy.enabled': false }),
            null,
        );
        assert.equal(buildProxyConfig(settings('')), null);
        assert.equal(buildProxyConfig(settings('127.0.0.1', '')), null);
        assert.equal(buildProxyConfig(settings('127.0.0.1', '99999')), null);
        assert.equal(buildProxyConfig(settings('http://')), null);
    });

    it('produces URLs the proxy agents accept', () => {
        for (const host of ['http://127.0.0.1:7890', 'https://proxy.local', '[::1]', 'localhost']) {
            const config = buildProxyConfig(settings(host));
            assert.ok(config, host);
            assert.doesNotThrow(() => new HttpProxyAgent(config.proxyUrl));
            assert.doesNotThrow(() => new HttpsProxyAgent(config.proxyUrl));
        }
    });
});
