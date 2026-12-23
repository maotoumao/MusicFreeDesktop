/**
 * pluginManager — 插件持久化存储
 *
 * 为每个插件提供独立的 KV 存储命名空间。
 * 数据保存在 userData/musicfree-plugin-storage/chunk.json 中。
 * 写入操作使用防抖（500ms），避免频繁磁盘 IO。
 * 每个插件的容量上限由运行时池把关（见 pluginHost 的 pluginData）。
 */

import fs from 'fs';
import path from 'path';
import { PLUGIN_STORAGE_DIR_NAME, PLUGIN_STORAGE_FILE_NAME } from '../common/constant';
import { readRecordSync, writeFileAtomicSync } from './dataFile';

/** 存储格式：{ [pluginHash]: { [key]: value } } */
type StorageData = Record<string, Record<string, string>>;

const DEBOUNCE_MS = 500;

export class PluginStorage {
    private data: StorageData = {};
    private filePath: string;
    /** 原有数据没读出来时不能写，否则会盖掉全部插件的数据 */
    private canSave: boolean;
    private dirty = false;
    private writeTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(userDataPath: string) {
        const dir = path.join(userDataPath, PLUGIN_STORAGE_DIR_NAME);
        this.filePath = path.join(dir, PLUGIN_STORAGE_FILE_NAME);

        // 确保目录存在
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        const data = readRecordSync<Record<string, string>>(this.filePath);
        this.data = data ?? {};
        this.canSave = data !== null;
    }

    /** 插件的全部数据；旧版没有拦非字符串的值，转成 JSON 文本 */
    getAll(pluginHash: string): Record<string, string> {
        return Object.fromEntries(
            Object.entries(this.data[pluginHash] ?? {}).map(([key, value]) => [
                key,
                typeof value === 'string' ? value : JSON.stringify(value),
            ]),
        );
    }

    /** 设置存储项 */
    setItem(pluginHash: string, key: string, value: string): void {
        if (!this.data[pluginHash]) {
            this.data[pluginHash] = {};
        }
        this.data[pluginHash][key] = value;
        this.scheduleSave();
    }

    /** 删除存储项 */
    removeItem(pluginHash: string, key: string): void {
        if (this.data[pluginHash]) {
            delete this.data[pluginHash][key];
            this.scheduleSave();
        }
    }

    /** 清除指定插件的所有存储 */
    clearPlugin(pluginHash: string): void {
        delete this.data[pluginHash];
        this.scheduleSave();
    }

    /** 把 fromHash 的数据复制给 toHash，两边都有的键以 toHash 为准（插件换 hash 时用） */
    mergeNamespace(fromHash: string, toHash: string): void {
        const from = this.data[fromHash];
        if (!from) return;
        this.data[toHash] = { ...from, ...this.data[toHash] };
        this.scheduleSave();
    }

    /** 立即写入，返回磁盘上是否就是现在的内容 */
    flush(): boolean {
        if (this.writeTimer) {
            clearTimeout(this.writeTimer);
            this.writeTimer = null;
        }
        if (this.dirty) {
            this.saveSync();
        }
        return this.canSave && !this.dirty;
    }

    /** 同步保存数据 */
    private saveSync(): void {
        if (!this.canSave) return;
        try {
            writeFileAtomicSync(this.filePath, JSON.stringify(this.data));
            this.dirty = false;
        } catch (err) {
            console.error('[PluginStorage] Failed to save storage:', err);
        }
    }

    /** 防抖保存 */
    private scheduleSave(): void {
        this.dirty = true;

        if (this.writeTimer) {
            clearTimeout(this.writeTimer);
        }

        this.writeTimer = setTimeout(() => {
            this.writeTimer = null;
            this.saveSync();
        }, DEBOUNCE_MS);
    }
}
