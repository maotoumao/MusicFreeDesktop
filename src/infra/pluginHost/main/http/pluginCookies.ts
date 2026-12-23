/** 每个插件一个 Cookie 罐：带过期时间的落盘，会话 Cookie 只在内存；规则与手机端相同 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Cookie, CookieJar, MemoryCookieStore } from 'tough-cookie';

const MAX_COOKIES = 500;

/** 插件 id 是插件自己声明的任意字符串，不能直接当文件名 */
const fileName = (pluginId: string) =>
    `${crypto.createHash('sha256').update(pluginId).digest('hex')}.json`;

export class PluginCookies {
    private readonly jars = new Map<string, PluginCookieJar>();

    constructor(
        private readonly directory: string,
        private readonly saveDelayMs = 2000,
    ) {}

    jar(pluginId: string): PluginCookieJar {
        let jar = this.jars.get(pluginId);
        if (!jar) {
            jar = new PluginCookieJar(
                path.join(this.directory, fileName(pluginId)),
                this.saveDelayMs,
            );
            this.jars.set(pluginId, jar);
        }
        return jar;
    }

    /** 卸载插件：待写的一并作废，不会删完又写回来 */
    clear(pluginId: string): void {
        this.jar(pluginId).discard();
        this.jars.delete(pluginId);
    }

    /** 退出前把还没写的写完 */
    flush(): void {
        this.jars.forEach((jar) => jar.flush());
    }
}

export class PluginCookieJar {
    private readonly store = new MemoryCookieStore();
    private readonly jar = new CookieJar(this.store, {
        // 与 OkHttp 一致：不检查名字前缀，localhost 也不例外
        prefixSecurity: 'unsafe-disabled',
        allowSecureOnLocal: false,
    });
    private discarded = false;
    private saveTimer: ReturnType<typeof setTimeout> | null = null;

    constructor(
        private readonly file: string,
        private readonly saveDelayMs: number,
    ) {
        this.load();
    }

    /** 路径长的在前，与浏览器一致 */
    match(url: string): Cookie[] {
        return this.jar.getCookiesSync(url);
    }

    save(url: string, received: string[]): void {
        if (this.discarded) return;
        const persistentCount = () => this.all().filter((cookie) => cookie.isPersistent()).length;
        const before = persistentCount();
        let changed = false;
        for (const text of received) {
            const cookie = this.jar.setCookieSync(text, url, { ignoreError: true });
            changed ||= !!cookie?.isPersistent();
        }
        const all = this.all();
        for (const { domain, path, key } of all.slice(0, Math.max(0, all.length - MAX_COOKIES)))
            void this.store.removeCookie(domain, path, key);
        // 落盘的那些被会话 Cookie 顶掉或挤出去时也要写
        if (changed || persistentCount() < before)
            this.saveTimer ??= setTimeout(() => this.flush(), this.saveDelayMs);
    }

    discard(): void {
        this.discarded = true;
        this.cancelSave();
        fs.rmSync(this.file, { force: true });
    }

    flush(): void {
        if (!this.saveTimer) return;
        this.cancelSave();
        const now = Date.now();
        const cookies = this.all().filter(
            (cookie) => cookie.isPersistent() && cookie.expiryTime() > now,
        );
        try {
            fs.mkdirSync(path.dirname(this.file), { recursive: true });
            fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(cookies));
            fs.renameSync(`${this.file}.tmp`, this.file);
        } catch (error) {
            // 写不进去就只留在内存，下次变化时再试
            console.warn('[PluginCookies] Failed to save cookies:', error);
        }
    }

    private cancelSave(): void {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
    }

    private all(): Cookie[] {
        let cookies: Cookie[] = [];
        // 内存存储的回调是同步的；按创建先后排
        this.store.getAllCookies((_error, found) => (cookies = found ?? []));
        return cookies;
    }

    private load(): void {
        try {
            const now = Date.now();
            for (const item of JSON.parse(fs.readFileSync(this.file, 'utf-8'))) {
                const cookie = Cookie.fromJSON(item);
                if (cookie && cookie.expiryTime() > now) void this.store.putCookie(cookie);
            }
        } catch {
            // 没有文件或已损坏：从空的开始
        }
    }
}
