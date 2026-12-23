/**
 * pluginManager — 旧版插件 meta 一次性导入
 *
 * 旧版（0.x）把插件排序和用户变量存在 userData/config.json 的
 * `private.pluginMeta[platform] = { order, userVariables }` 里；
 * 新版按插件 hash 存在 .plugin-meta.json。升级后首次加载完插件时按 platform 对应导入一次。
 */

import fs from 'fs';
import path from 'path';
import type { IAppConfigReader } from '@appTypes/infra/appConfig';
import type { IPluginMetaAll } from '@appTypes/infra/pluginManager';

/** 导入完成标记（userData 下的空文件）：有它就不再导入 */
const IMPORTED_MARKER_FILE = '.plugin-meta-legacy-imported';

/** 旧版 config.json 里的插件 meta：platform → meta */
export type ILegacyPluginMeta = Record<string, IPlugin.IPluginMeta>;

/**
 * 从 appConfig 读到的整份配置里取出旧版的 `private.pluginMeta`（appConfig 加载时保留了未知键）。
 * 字段不存在时返回 null。
 */
export function pickLegacyPluginMeta(config: unknown): ILegacyPluginMeta | null {
    const legacy = (config as Record<string, unknown> | null | undefined)?.['private.pluginMeta'];
    return legacy && typeof legacy === 'object' ? (legacy as ILegacyPluginMeta) : null;
}

function isEmptyVariables(variables: Record<string, string> | undefined): boolean {
    return !variables || Object.keys(variables).length === 0;
}

/**
 * 把旧版 meta 合入新 meta（原地修改 meta）。
 * - userVariables：只补新 meta 里缺的（没有或为空）
 * - order：只在所有插件都还没有顺序时导入（直接从旧版升级上来）；
 *   新版已经排过顺序时不动，避免和已有顺序撞号
 *
 * @returns 是否有改动
 */
export function mergeLegacyPluginMeta(
    legacy: ILegacyPluginMeta,
    plugins: Array<{ hash: string; platform: string }>,
    meta: IPluginMetaAll,
): boolean {
    const importOrder = plugins.every(({ hash }) => meta[hash]?.order === undefined);
    let changed = false;
    for (const { hash, platform } of plugins) {
        const old = legacy[platform];
        if (!old || typeof old !== 'object') continue;

        const current = meta[hash] ?? {};
        const next = { ...current };
        if (importOrder && typeof old.order === 'number') {
            next.order = old.order;
        }
        if (
            isEmptyVariables(current.userVariables) &&
            old.userVariables &&
            typeof old.userVariables === 'object' &&
            !isEmptyVariables(old.userVariables)
        ) {
            next.userVariables = { ...old.userVariables };
        }

        if (next.order !== current.order || next.userVariables !== current.userVariables) {
            meta[hash] = next;
            changed = true;
        }
    }
    return changed;
}

/**
 * 插件加载完后调用：一次性导入旧版 config.json 里的插件 meta（按 platform 对应到已加载的插件），
 * 在新版给剩下的插件分配默认顺序之前。config.json 由 appConfig 读取，这里只取其中的旧字段；
 * 读到旧字段且 meta 落盘成功后写完成标记，之后不再执行；这次有插件没探测出来（isComplete 为 false）也不写。
 */
export function importLegacyMeta(
    meta: IPluginMetaAll,
    loaded: Iterable<{ hash: string; instance: { platform: string } }>,
    saveMeta: () => boolean,
    appConfig: IAppConfigReader | null,
    isComplete: boolean,
): void {
    const markerPath = path.join(globalContext.appPath.userData, IMPORTED_MARKER_FILE);
    if (fs.existsSync(markerPath)) return;

    // 没读到旧字段（没有旧数据，或 appConfig 这次没读出 config.json）不写完成标记，下次启动再看
    const legacy = pickLegacyPluginMeta(appConfig?.getConfig());
    if (!legacy) return;
    const plugins = [...loaded].map(({ hash, instance }) => ({
        hash,
        platform: instance.platform,
    }));
    // meta 没写进去就不写完成标记，下次启动再导入
    if (mergeLegacyPluginMeta(legacy, plugins, meta) && !saveMeta()) return;
    if (!isComplete) return;
    try {
        fs.writeFileSync(markerPath, '');
    } catch (err) {
        console.error('[PluginManager] Failed to mark legacy plugin meta imported:', err);
    }
}
