/**
 * pluginManager — 插件专用的 axios 客户端（旧版兼容）
 *
 * 旧版插件依赖 15 秒的默认超时。默认值只设在这个客户端上，主进程共用的 axios 不受插件影响；
 * 代理仍跟随应用设置：httpAgent / httpsAgent 每次请求时读取共享 axios 的当前值（由 proxyManager 维护）。
 */
import axios, { type AxiosInstance, type AxiosStatic } from 'axios';

/** 插件 axios 的默认超时（毫秒），与旧版一致 */
const PLUGIN_AXIOS_TIMEOUT = 15000;

let client: AxiosStatic | null = null;

/** 所有插件共用的 axios 客户端（与旧版一样，插件之间共享 defaults） */
export function getPluginAxios(): AxiosStatic {
    if (!client) client = createPluginAxios();
    return client;
}

function createPluginAxios(): AxiosStatic {
    const instance: AxiosInstance = axios.create({ timeout: PLUGIN_AXIOS_TIMEOUT });
    for (const key of ['httpAgent', 'httpsAgent'] as const) {
        Object.defineProperty(instance.defaults, key, {
            configurable: true,
            enumerable: true,
            get: () => axios.defaults[key],
            // 插件自己设置时以插件的为准
            set: (value) => {
                Object.defineProperty(instance.defaults, key, {
                    configurable: true,
                    enumerable: true,
                    writable: true,
                    value,
                });
            },
        });
    }
    // 补上 axios 默认导出才有的静态成员（CancelToken、isAxiosError 等），插件按 axios 本身来用
    for (const key of Object.keys(axios) as Array<keyof AxiosStatic>) {
        if (!(key in instance)) (instance as any)[key] = axios[key];
    }
    const result = instance as AxiosStatic;
    (result as any).default = result;
    return result;
}
