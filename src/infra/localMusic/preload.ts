/**
 * localMusic — Preload 层
 *
 * 职责: 纯桥接，无状态。
 *  1. 通过 contextBridge 暴露异步查询 + 扫描操作
 *  2. 转发 LIBRARY_CHANGED / SCAN_PROGRESS 事件
 */

import { contextBridge, ipcRenderer } from 'electron';
import { IPC, CONTEXT_BRIDGE_KEY } from './common/constant';

const mod = {
    // ─── 全量歌曲（异步 IPC） ───
    getAllMusicItems: () => ipcRenderer.invoke(IPC.GET_ALL_MUSIC_ITEMS),

    // ─── 扫描文件夹管理（异步 IPC） ───
    getScanFolders: () => ipcRenderer.invoke(IPC.GET_SCAN_FOLDERS),
    syncScanFolders: (folderPaths: string[]) =>
        ipcRenderer.invoke(IPC.SYNC_SCAN_FOLDERS, folderPaths),
    cancelScan: (): Promise<void> => ipcRenderer.invoke(IPC.CANCEL_SCAN),

    // ─── 删除 ───
    deleteItems: (musicBases: IMedia.IMediaBase[]): Promise<void> =>
        ipcRenderer.invoke(IPC.DELETE_ITEMS, musicBases),

    // ─── 事件监听 ───
    onLibraryChanged: (cb: (patch: unknown) => void): (() => void) => {
        const handler = (_evt: Electron.IpcRendererEvent, patch: unknown) => cb(patch);
        ipcRenderer.on(IPC.LIBRARY_CHANGED, handler);
        return () => {
            ipcRenderer.removeListener(IPC.LIBRARY_CHANGED, handler);
        };
    },

    onScanProgress: (cb: (progress: unknown) => void): (() => void) => {
        const handler = (_evt: Electron.IpcRendererEvent, progress: unknown) => cb(progress);
        ipcRenderer.on(IPC.SCAN_PROGRESS, handler);
        return () => {
            ipcRenderer.removeListener(IPC.SCAN_PROGRESS, handler);
        };
    },

    // ─── 编辑元数据 ───
    updateMusicItemMetadata: (
        filePath: string,
        meta: { title: string; artist: string; album: string },
    ): Promise<{ fileTagWritten: boolean }> =>
        ipcRenderer.invoke(IPC.UPDATE_MUSIC_ITEM, filePath, meta),
    canWriteTags: (filePath: string): Promise<boolean> =>
        ipcRenderer.invoke(IPC.CAN_WRITE_TAGS, filePath),
};

contextBridge.exposeInMainWorld(CONTEXT_BRIDGE_KEY, mod);
