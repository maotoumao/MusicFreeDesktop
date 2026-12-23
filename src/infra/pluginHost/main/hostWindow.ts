/**
 * 隐藏的插件宿主窗口：插件代码跑在它里面的 Worker 上，不联网，也没有 Node 与本地文件权限。
 * 窗口第一次用到时才建；渲染进程崩溃后，下次用到时重建。
 */

import { app, BrowserWindow, ipcMain, protocol, session } from 'electron';
import type { IpcMainEvent, Session } from 'electron';
import fs from 'fs';
import path from 'path';
import { HOST_ORIGIN, HOST_SCHEME, IPC } from '../common/constant';
import type { HostCommand, IWorkerOutput } from '../common/constant';
import { serveHostScheme } from './scheme';
import type { IHostAsset } from './scheme';

declare const PLUGIN_HOST_PRELOAD_WEBPACK_ENTRY: string;

interface IHostWindowOptions {
    /** 前导脚本所在目录 */
    assetDir: string;
    onMessage: (rt: number, output: IWorkerOutput) => void;
    onWorkerError: (rt: number, message: string) => void;
    /** 窗口没了，里面的 Worker 全部作废；下次用到时重建 */
    onCrash: (detail: string) => void;
    /** 应用要退出了，之后不再建窗口 */
    onClosed: () => void;
}

const PAGE = '/host.html';
/** 页面是本地的空白页，正常几十毫秒 */
const LOAD_TIMEOUT_MS = 30_000;
/** Worker 只能执行本协议下的脚本和 eval，不能发任何请求；blob Worker 也建不了 */
const WORKER_CSP = "default-src 'none'; script-src 'self' 'unsafe-eval'";
const PAGE_CSP = "default-src 'none'; worker-src 'self'";

export class HostWindow {
    private window: BrowserWindow | null = null;
    private session: Session | null = null;
    /** 页面还没就绪时先攒着，按顺序补发；null 表示已就绪 */
    private pending: HostCommand[] | null = null;
    private closed = false;

    /** 渲染进程还没起来，或页面还没加载完 */
    get isLoading(): boolean {
        return !!this.pending;
    }

    constructor(private readonly options: IHostWindowOptions) {}

    /** 协议权限要在 app ready 之前声明 */
    static declareScheme(): void {
        protocol.registerSchemesAsPrivileged([
            { scheme: HOST_SCHEME, privileges: { standard: true, secure: true } },
        ]);
    }

    /** 在任何窗口创建之前调用 */
    setup(): void {
        // 只认宿主窗口发来的
        const fromHost = (event: IpcMainEvent) => event.sender === this.window?.webContents;
        ipcMain.on(IPC.MESSAGE, (event, rt: number, output: IWorkerOutput) => {
            if (fromHost(event)) this.options.onMessage(rt, output);
        });
        ipcMain.on(IPC.WORKER_ERROR, (event, rt: number, message: string) => {
            if (fromHost(event)) this.options.onWorkerError(rt, message);
        });
        // 退出途中再建窗口，应用就退不出去了
        app.on('before-quit', () => {
            this.closed = true;
        });
        // 隐藏窗口也算窗口：别的窗口都关了就跟着关，否则 window-all-closed 不触发，应用退不出去
        if (process.platform !== 'darwin')
            app.on('browser-window-created', (_event, window) => {
                window.on('closed', () => {
                    const others = BrowserWindow.getAllWindows().filter((item) => item !== window);
                    if (others.every((item) => item === this.window)) this.destroy();
                });
            });
    }

    send(command: HostCommand): void {
        if (this.closed) return;
        this.window ??= this.create();
        if (this.pending) this.pending.push(command);
        else this.window.webContents.send(IPC.COMMAND, command);
    }

    destroy(): void {
        this.closed = true;
        if (!this.window) return;
        this.discard();
        this.options.onClosed();
    }

    private create(): BrowserWindow {
        this.pending = [];
        const window = new BrowserWindow({
            show: false,
            skipTaskbar: true,
            webPreferences: {
                preload: PLUGIN_HOST_PRELOAD_WEBPACK_ENTRY,
                session: (this.session ??= this.createSession()),
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false,
                webSecurity: true,
                backgroundThrottling: false,
                spellcheck: false,
                devTools: false,
            },
        });
        const { webContents } = window;
        webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        webContents.on('will-navigate', (event) => event.preventDefault());
        const crash = (detail: string) => {
            if (this.window !== window) return;
            this.discard();
            this.options.onCrash(detail);
        };
        webContents.on('render-process-gone', (_event, { reason }) => crash(reason));
        webContents.on('preload-error', (_event, _path, error) => crash(String(error)));
        // 应用退出时系统会先关掉全部窗口
        window.on('closed', () => {
            if (this.window === window) this.destroy();
        });
        const loadTimer = setTimeout(() => crash('page load timeout'), LOAD_TIMEOUT_MS);
        window.loadURL(HOST_ORIGIN + PAGE).then(
            () => {
                clearTimeout(loadTimer);
                if (this.window !== window) return;
                const commands = this.pending;
                this.pending = null;
                commands.forEach((command) => webContents.send(IPC.COMMAND, command));
            },
            (error) => {
                clearTimeout(loadTimer);
                crash(String(error));
            },
        );
        return window;
    }

    private discard(): void {
        const { window } = this;
        this.window = null;
        this.pending = null;
        if (!window.isDestroyed()) window.destroy();
    }

    /** 单独一个只在内存里的 session：除本协议外的请求一律拦掉，权限一律拒绝 */
    private createSession(): Session {
        const host = session.fromPartition('plugin-host', { cache: false });
        host.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
        host.setPermissionCheckHandler(() => false);
        host.webRequest.onBeforeRequest(({ url }, callback) =>
            callback({ cancel: !url.startsWith(`${HOST_ORIGIN}/`) }),
        );
        serveHostScheme(host, (url) => this.findAsset(new URL(url).pathname));
        return host;
    }

    private findAsset(pathname: string): IHostAsset | null {
        if (pathname === PAGE)
            return {
                body: '<!doctype html>',
                headers: {
                    'content-type': 'text/html; charset=utf-8',
                    'content-security-policy': PAGE_CSP,
                },
            };
        if (!/^\/[\w-]+\.js$/.test(pathname)) return null;
        try {
            return {
                body: fs.readFileSync(path.join(this.options.assetDir, pathname), 'utf-8'),
                headers: {
                    'content-type': 'text/javascript; charset=utf-8',
                    'content-security-policy': WORKER_CSP,
                },
            };
        } catch {
            return null;
        }
    }
}
