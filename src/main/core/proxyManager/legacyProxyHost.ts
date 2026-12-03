/**
 * 旧版代理设置兼容：旧版的主机一栏要求写完整 URL（`http://127.0.0.1`，甚至带端口
 * `http://127.0.0.1:7890`），新版只要主机名。
 *
 * 按 URL 解析出协议和主机名，端口以端口一栏为准；端口一栏为空时，完整 URL 沿用其中的端口
 * 或协议默认端口（与旧版一致）。只认 http / https 代理，其他写法按 http 处理。
 * 新版的纯主机名原样通过（协议为 http，端口取端口一栏）。地址无效时返回 null。
 */
export function parseProxyHost(
    rawHost: string,
    portField: string,
): { scheme: 'http' | 'https'; host: string; port: string } | null {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(rawHost);
    let parsed: URL;
    try {
        parsed = new URL(hasScheme ? rawHost : `http://${rawHost}`);
    } catch {
        return null;
    }
    const scheme = parsed.protocol === 'https:' ? 'https' : 'http';
    const host = parsed.hostname;
    if (!host) return null;

    const port = portField || (hasScheme ? parsed.port || (scheme === 'https' ? '443' : '80') : '');
    return { scheme, host, port };
}
