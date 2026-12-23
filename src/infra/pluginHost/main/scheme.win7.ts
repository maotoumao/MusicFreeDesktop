/**
 * 在宿主窗口的 session 里提供自定义协议（Win7 兼容版本）
 *
 * Electron 22 没有 protocol.handle，用 registerBufferProtocol。
 * CI 构建 Win7 版本与 macOS 旧版时，此文件会替换 scheme.ts。
 */

import type { Session } from 'electron';
import { HOST_SCHEME } from '../common/constant';

export interface IHostAsset {
    body: string;
    headers: Record<string, string>;
}

export function serveHostScheme(session: Session, find: (url: string) => IHostAsset | null): void {
    session.protocol.registerBufferProtocol(HOST_SCHEME, ({ url }, respond) => {
        const asset = find(url);
        respond(
            asset
                ? {
                      data: Buffer.from(asset.body),
                      headers: asset.headers,
                      mimeType: asset.headers['content-type'].split(';')[0],
                  }
                : { statusCode: 404, data: Buffer.alloc(0) },
        );
    });
}
