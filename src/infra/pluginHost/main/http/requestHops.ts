/**
 * 一次请求在重定向链里的每一跳：请求头清洗、Cookie、跳转规则。
 * 与手机端（MusicFree 仓库 pluginrt/RequestHops.kt）同一套，改一边要改另一边。
 */

import { isIP } from 'net';
import { getPublicSuffix } from 'tough-cookie';
import type { PluginCookieJar } from './pluginCookies';

export interface IRequestSpec {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: Buffer | null;
    maxRedirects?: number;
}

interface IHop {
    method: string;
    url: URL;
    headers: Record<string, string>;
    body: Buffer | null;
}

export class TooManyRedirectsError extends Error {}

const MAX_REDIRECTS = 20;
const REDIRECTS = new Set([300, 301, 302, 303, 307, 308]);
const KEEPS_METHOD = new Set(['GET', 'HEAD', 'PROPFIND']);

/** Node 的头按 latin1 收发；线上实际是 UTF-8 */
const toWire = (value: string) => Buffer.from(value, 'utf-8').toString('latin1');
export const fromWire = (value: string) => Buffer.from(value, 'latin1').toString('utf-8');

function parseHttpUrl(url: string, base?: URL): URL {
    const parsed = new URL(url, base);
    if (!/^https?:$/.test(parsed.protocol)) throw new TypeError(`Unsupported URL: ${url}`);
    return parsed;
}

/** 同一个可注册域名；IP、localhost 等没有的，主机名要相同 */
export function isSameSite(a: URL, b: URL): boolean {
    if (a.hostname === b.hostname) return true;
    if (isIP(a.hostname) || isIP(b.hostname)) return false;
    const site = ({ hostname }: URL) =>
        getPublicSuffix(hostname, { allowSpecialUseDomain: true, ignoreError: true });
    return !!site(a) && site(a) === site(b);
}

export class RequestHops {
    /** 手写的 Cookie；跨站后不再带 */
    private ownCookie: string | null = null;
    private next: IHop;
    private followed = 0;

    /** 地址不合法或不是 http(s) 时抛错 */
    constructor(
        private readonly source: IRequestSpec,
        private readonly jar: PluginCookieJar | null,
        userAgent: string,
    ) {
        const headers: Record<string, string> = {};
        for (const [name, value] of Object.entries(source.headers)) {
            // 头名去掉不合法的字符；换行一律去掉
            const key = name.replace(/[^\x21-\x7e]/g, '').toLowerCase();
            const text = String(value).replace(/[\r\n]/g, '');
            if (key === 'cookie') this.ownCookie = text;
            // 压缩和长度由执行器自己定
            else if (key && key !== 'accept-encoding' && key !== 'content-length')
                headers[key] = toWire(text);
        }
        headers['user-agent'] ??= userAgent;
        const { method } = source;
        this.next = {
            method,
            url: parseHttpUrl(source.url),
            headers,
            body: method === 'GET' || method === 'HEAD' ? null : source.body,
        };
    }

    /** 当前这一跳要发的请求 */
    current(): IHop {
        const cookie = this.cookieHeader();
        if (!cookie) return this.next;
        return { ...this.next, headers: { ...this.next.headers, cookie: toWire(cookie) } };
    }

    /** 记下响应种的 Cookie；要继续跟随时准备好下一跳并返回 true */
    advance(status: number, headers: Record<string, unknown>): boolean {
        const { url: from, method } = this.next;
        this.jar?.save(from.href, ((headers['set-cookie'] as string[]) ?? []).map(fromWire));
        const { maxRedirects = MAX_REDIRECTS } = this.source;
        if (maxRedirects === 0 || !REDIRECTS.has(status) || !headers.location) return false;
        let to: URL;
        try {
            to = parseHttpUrl(fromWire(String(headers.location)), from);
        } catch {
            // 地址不能跟：原样交给插件
            return false;
        }
        // 不是数字时比较恒为假，仍按上限拦
        if (this.followed >= MAX_REDIRECTS || this.followed++ >= maxRedirects)
            throw new TooManyRedirectsError();

        const next = { ...this.next, url: to, headers: { ...this.next.headers } };
        // 307 / 308 原样重发，其余的除这几个方法外都改成 GET
        if (status !== 307 && status !== 308 && !KEEPS_METHOD.has(method)) {
            next.method = 'GET';
            next.body = null;
            delete next.headers['content-type'];
        }
        // 插件手写的 Host 只属于第一跳的地址
        if (from.origin !== to.origin) delete next.headers.host;
        const sameSite = isSameSite(from, to);
        if (!sameSite) this.ownCookie = null;
        // 从 https 退到 http 时也不带，避免明文发出凭据
        if (!sameSite || (from.protocol === 'https:' && to.protocol === 'http:'))
            delete next.headers.authorization;
        this.next = next;
        return true;
    }

    /** 手写的原样在前，罐里的只补没写到的名字 */
    private cookieHeader(): string {
        const own = this.ownCookie;
        const stored = this.jar?.match(this.next.url.href) ?? [];
        const names = new Set(own?.split(';').map((pair) => pair.split('=')[0].trim()));
        return [own, ...stored.filter(({ key }) => !names.has(key)).map((c) => c.cookieString())]
            .filter(Boolean)
            .join('; ');
    }
}
