/**
 * ProxyManager — 代理管理器
 *
 * 监听 appConfig 中 network.proxy.* 变更，
 * 将代理配置统一分发到所有网络出口：
 *   1. Electron Session（渲染进程请求）
 *   2. 全局 axios defaults（downloadManager / pluginManager / 插件沙箱）
 *   3. RequestForwarder Worker（音频流转发）
 */

import { app, session } from 'electron';
import axios from 'axios';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import type { IAppConfigReader, IAppConfig } from '@appTypes/infra/appConfig';
import { parseProxyHost } from './legacyProxyHost';

const PROXY_CONFIG_KEYS: Array<keyof IAppConfig> = [
    'network.proxy.enabled',
    'network.proxy.host',
    'network.proxy.port',
    'network.proxy.username',
    'network.proxy.password',
];

interface IProxyConfig {
    proxyUrl: string;
    /** 代理服务器自身的协议（http / https） */
    scheme: 'http' | 'https';
    host: string;
    port: string;
}

type IProxySettings = Partial<
    Pick<
        IAppConfig,
        | 'network.proxy.enabled'
        | 'network.proxy.host'
        | 'network.proxy.port'
        | 'network.proxy.username'
        | 'network.proxy.password'
    >
>;

/**
 * 由代理设置构建代理信息；未启用、缺项或地址无效时返回 null（直连）。
 * 主机一栏兼容旧版的完整 URL 写法（见 legacyProxyHost）。
 */
export function buildProxyConfig(settings: IProxySettings): IProxyConfig | null {
    const rawHost = settings['network.proxy.host']?.trim();
    if (!settings['network.proxy.enabled'] || !rawHost) return null;

    const portField = settings['network.proxy.port']?.toString().trim() ?? '';
    const target = parseProxyHost(rawHost, portField);
    if (!target) return null;
    const { scheme, host, port } = target;
    if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) return null;

    const user = settings['network.proxy.username'];
    const pass = settings['network.proxy.password'];
    const auth = user ? `${encodeURIComponent(user)}:${encodeURIComponent(pass ?? '')}@` : '';

    return { proxyUrl: `${scheme}://${auth}${host}:${port}`, scheme, host, port };
}

class ProxyManager {
    private appConfig: IAppConfigReader | null = null;
    private updateWorkerProxy: ((proxyUrl: string | null) => void) | null = null;

    async setup(opts: {
        appConfig: IAppConfigReader;
        updateWorkerProxy: (proxyUrl: string | null) => void;
    }) {
        this.appConfig = opts.appConfig;
        this.updateWorkerProxy = opts.updateWorkerProxy;

        // 处理认证代理（login 事件在 app 对象上）
        app.on('login', (event, _webContents, _details, authInfo, callback) => {
            if (authInfo.isProxy && this.appConfig) {
                const user = this.appConfig.getConfigByKey('network.proxy.username');
                if (user) {
                    event.preventDefault();
                    const pass = this.appConfig.getConfigByKey('network.proxy.password');
                    callback(user, pass ?? '');
                }
            }
        });

        await this.apply();

        this.appConfig.onConfigUpdated((patch) => {
            if (PROXY_CONFIG_KEYS.some((k) => k in patch)) {
                this.apply();
            }
        });
    }

    /** 将代理配置应用到所有网络出口；配置有问题时退回直连，不影响启动 */
    private async apply() {
        try {
            await this.applyConfig(this.readProxyConfig());
        } catch (err) {
            console.error('[ProxyManager] Failed to apply proxy, falling back to direct:', err);
            await this.applyConfig(null);
        }
    }

    /** 根据当前配置构建代理信息，未启用时返回 null */
    private readProxyConfig(): IProxyConfig | null {
        if (!this.appConfig) return null;
        return buildProxyConfig(
            Object.fromEntries(
                PROXY_CONFIG_KEYS.map((k) => [k, this.appConfig!.getConfigByKey(k)]),
            ),
        );
    }

    private async applyConfig(config: IProxyConfig | null) {
        // 1) Electron Session — 影响渲染进程所有网络请求
        if (config) {
            await session.defaultSession.setProxy({
                proxyRules: `${config.scheme}://${config.host}:${config.port}`,
            });
        } else {
            await session.defaultSession.setProxy({ mode: 'direct' });
        }

        // 2) 全局 axios defaults — 覆盖 downloadManager / pluginManager / 插件沙箱
        if (config) {
            axios.defaults.httpAgent = new HttpProxyAgent(config.proxyUrl);
            axios.defaults.httpsAgent = new HttpsProxyAgent(config.proxyUrl);
        } else {
            axios.defaults.httpAgent = undefined;
            axios.defaults.httpsAgent = undefined;
        }

        // 3) RequestForwarder Worker — 通过 IPC 传递代理地址
        this.updateWorkerProxy?.(config?.proxyUrl ?? null);

        console.log(
            '[ProxyManager] Applied proxy:',
            config ? `${config.scheme}://${config.host}:${config.port}` : 'direct',
        );
    }
}

const proxyManager = new ProxyManager();
export default proxyManager;
