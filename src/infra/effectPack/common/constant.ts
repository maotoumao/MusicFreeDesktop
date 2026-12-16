/** IPC 通道 */
export const IPC = {
    /** 主进程 → 主窗口：深链请求安装远程音效包（参数为 http(s) 地址） */
    REMOTE_INSTALL: '@infra/effect-pack/remote-install',
    /** 主窗口就绪后取走就绪前暂存的深链地址 */
    TAKE_REMOTE_INSTALLS: '@infra/effect-pack/take-remote-installs',
} as const;

/** contextBridge key */
export const CONTEXT_BRIDGE_KEY = '@infra/effect-pack';
