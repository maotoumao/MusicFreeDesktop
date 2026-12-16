/**
 * effectPack — 主进程层
 *
 * 职责：把深链 `musicfree://effect/<url>` 的远程地址交给主窗口（下载、校验、确认都在主窗口完成）。
 * 主窗口渲染进程就绪前先暂存，就绪后由它取走；文件 I/O 全在 preload 层。
 */
import { ipcMain } from 'electron';
import type { IWindowManager } from '@appTypes/main/windowManager';
import { IPC } from './common/constant';

class EffectPack {
    private windowManager!: IWindowManager;
    private isSetup = false;
    private pendingUrls: string[] = [];
    /** 主窗口渲染进程是否已取走过暂存（此后直接推送） */
    private receiverReady = false;

    public setup(windowManager: IWindowManager) {
        if (this.isSetup) return;
        this.windowManager = windowManager;
        windowManager.on('close', ({ windowType }) => {
            if (windowType === 'main') this.receiverReady = false;
        });
        ipcMain.handle(IPC.TAKE_REMOTE_INSTALLS, () => {
            this.receiverReady = true;
            return this.pendingUrls.splice(0);
        });
        this.isSetup = true;
    }

    /** 请求主窗口安装远程音效包；url 须已校验为 http(s) */
    public installRemote(url: string): void {
        this.pendingUrls.push(url);
        // 主窗口已关闭时重建，新渲染进程就绪后取走暂存
        this.windowManager.showWindow('main');
        if (this.receiverReady) {
            for (const pending of this.pendingUrls.splice(0)) {
                this.windowManager.sendTo('main', IPC.REMOTE_INSTALL, pending);
            }
        }
    }
}

const effectPack = new EffectPack();
export default effectPack;
