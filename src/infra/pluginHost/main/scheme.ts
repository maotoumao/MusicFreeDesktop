/** 在宿主窗口的 session 里提供自定义协议 */

import type { Session } from 'electron';
import { HOST_SCHEME } from '../common/constant';

export interface IHostAsset {
    body: string;
    headers: Record<string, string>;
}

export function serveHostScheme(session: Session, find: (url: string) => IHostAsset | null): void {
    session.protocol.handle(HOST_SCHEME, ({ url }) => {
        const asset = find(url);
        return asset
            ? new Response(asset.body, { headers: asset.headers })
            : new Response(null, { status: 404 });
    });
}
