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
import { writeFileAtomicSync } from './writeFileAtomic';

/** 存储格式：{ [pluginHash]: { [key]: value } } */
type StorageData = Record<string, Record<string, string>>;

const DEBOUNCE_MS = 500;

export class PluginStorage {
    private data: StorageData = {};
    private filePath: string;
    private dirty = false;
    private writeTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(userDataPath: string) {
        const dir = path.join(userDataPath, PLUGIN_STORAGE_DIR_NAME);
        this.filePath = path.join(dir, PLUGIN_STORAGE_FILE_NAME);

        // 确保目录存在
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }

        // 同步加载现有数据
        this.loadSync();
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

    /** 把 fromHash 的数据整份复制给 toHash，toHash 原有的丢弃（插件换 hash 时用） */
    replaceNamespace(fromHash: string, toHash: string): void {
        delete this.data[toHash];
        const from = this.data[fromHash];
        if (from) this.data[toHash] = { ...from };
        this.scheduleSave();
    }

    /** 立即写入，返回是否都已落盘 */
    flush(): boolean {
        if (this.writeTimer) {
            clearTimeout(this.writeTimer);
            this.writeTimer = null;
        }
        if (this.dirty) {
            this.saveSync();
        }
        return !this.dirty;
    }

    /** 同步加载数据 */
    private loadSync(): void {
        try {
            if (fs.existsSync(this.filePath)) {
                const raw = fs.readFileSync(this.filePath, 'utf-8');
                this.data = JSON.parse(raw) ?? {};
            }
        } catch (err) {
            console.error('[PluginStorage] Failed to load storage:', err);
            this.data = {};
        }
    }

    /** 同步保存数据 */
    private saveSync(): void {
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
