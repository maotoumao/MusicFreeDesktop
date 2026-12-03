import { useState, useCallback, useRef, useSyncExternalStore } from 'react';
import { Upload, Link2, Music } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import Modal from '@renderer/mainWindow/components/ui/Modal';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { Input } from '@renderer/mainWindow/components/ui/Input';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';
import pluginManager from '@infra/pluginManager/renderer';
import systemUtil from '@infra/systemUtil/renderer';
import fsUtil from '@infra/fsUtil/renderer';
import { cn } from '@common/cn';
import {
    formatBatchInstallToast,
    installPluginFiles,
    isPluginFile,
    type IPluginInstallFailure,
} from './installPluginFiles';
import './index.scss';

/**
 * 安装锁：安装会改写共享的插件数据，不并发。放在模块级而不是组件里——
 * 别的弹窗盖上来时安装弹窗会被卸载，重新挂载后仍要看到进行中的安装。
 */
let installLocked = false;
const installLockListeners = new Set<() => void>();

function setInstallLocked(locked: boolean) {
    installLocked = locked;
    installLockListeners.forEach((listener) => listener());
}

function subscribeInstallLock(listener: () => void) {
    installLockListeners.add(listener);
    return () => {
        installLockListeners.delete(listener);
    };
}

function isInstallLocked() {
    return installLocked;
}

/** 拿到锁返回 true；已有安装在进行时返回 false */
function beginInstall(): boolean {
    if (installLocked) return false;
    setInstallLocked(true);
    return true;
}

function endInstall() {
    setInstallLocked(false);
}

interface PluginInstallModalProps {
    close: () => void;
}

/**
 * PluginInstallModal — 安装插件弹窗
 *
 * 两个 Tab：本地安装 / 网络链接
 * 设计稿方案：单弹窗 + Tab 切换
 */
export default function PluginInstallModal({ close }: PluginInstallModalProps) {
    const { t } = useTranslation();
    const [tab, setTab] = useState<'local' | 'url'>('url');
    const [url, setUrl] = useState('');
    const installing = useSyncExternalStore(subscribeInstallLock, isInstallLocked);
    const [isDragOver, setIsDragOver] = useState(false);
    const dragCounterRef = useRef(0);

    // ── 通过文件路径安装（复用于选择和拖拽） ──
    /**
     * 逐个安装，汇总成一条提示（只装一个文件时沿用单个安装的提示），全部成功才关闭弹窗。
     * @param skipped 拖入时被跳过的非插件文件，计入失败
     */
    const installFromPaths = useCallback(
        async (filePaths: string[], skipped: IPluginInstallFailure[] = []) => {
            if (!beginInstall()) return;
            try {
                const result = await installPluginFiles(
                    filePaths,
                    (filePath) => pluginManager.installPlugin(filePath),
                    t('plugin.invalid_plugin'),
                    skipped,
                );
                const toast = formatBatchInstallToast(result, t, filePaths.length + skipped.length);
                showToast(toast.message, { type: toast.type });
                if (result.failures.length === 0) close();
            } finally {
                endInstall();
            }
        },
        [close, t],
    );

    // ── 本地安装（文件选择器） ──
    const handleLocalInstall = useCallback(async () => {
        try {
            const result = await systemUtil.showOpenDialog({
                title: t('plugin.choose_plugin'),
                buttonLabel: t('plugin.install'),
                filters: [
                    {
                        extensions: ['js', 'json'],
                        name: t('plugin.musicfree_plugin'),
                    },
                ],
                properties: ['openFile', 'multiSelections'],
            });
            if (result.canceled || !result.filePaths.length) return;
            await installFromPaths(result.filePaths);
        } catch (e: any) {
            showToast(
                `${t('plugin.install_failed')}: ${e?.message ?? t('plugin.invalid_plugin')}`,
                { type: 'error' },
            );
        }
    }, [installFromPaths, t]);

    // ── 拖拽事件处理 ──
    const handleDragEnter = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current++;
        setIsDragOver(true);
    }, []);

    const handleDragLeave = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        dragCounterRef.current--;
        if (dragCounterRef.current === 0) {
            setIsDragOver(false);
        }
    }, []);

    const handleDragOver = useCallback((e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
    }, []);

    const handleDrop = useCallback(
        async (e: React.DragEvent) => {
            e.preventDefault();
            e.stopPropagation();
            dragCounterRef.current = 0;
            setIsDragOver(false);
            if (isInstallLocked()) return;

            const files = Array.from(e.dataTransfer.files);
            const pluginFiles = files.filter(isPluginFile);
            if (!pluginFiles.length) {
                showToast(t('plugin.error_hint_plugin_should_end_with_js_or_json'), {
                    type: 'warn',
                });
                return;
            }
            const skipped = files
                .filter((f) => !isPluginFile(f))
                .map((f) => ({ name: f.name, reason: t('plugin.invalid_plugin') }));
            await installFromPaths(
                pluginFiles.map((f) => fsUtil.getPathForFile(f)),
                skipped,
            );
        },
        [installFromPaths, t],
    );

    // ── 网络安装 ──
    const handleUrlInstall = useCallback(async () => {
        const trimmed = url.trim();
        try {
            const { pathname } = new URL(trimmed);
            if (!pathname.endsWith('.js') && !pathname.endsWith('.json')) {
                showToast(t('plugin.error_hint_plugin_should_end_with_js_or_json'), {
                    type: 'warn',
                });
                return;
            }
        } catch {
            showToast(t('plugin.error_hint_plugin_should_end_with_js_or_json'), {
                type: 'warn',
            });
            return;
        }

        if (!beginInstall()) return;
        try {
            const result = await pluginManager.installPlugin(trimmed);
            if (result.success) {
                showToast(t('plugin.install_successfully'), { type: 'success' });
                close();
            } else {
                showToast(
                    `${t('plugin.install_failed')}: ${result.message ?? t('plugin.invalid_plugin')}`,
                    { type: 'error' },
                );
            }
        } catch (e: any) {
            showToast(
                `${t('plugin.install_failed')}: ${e?.message ?? t('plugin.invalid_plugin')}`,
                { type: 'error' },
            );
        } finally {
            endInstall();
        }
    }, [url, close, t]);

    return (
        <Modal
            open
            onClose={close}
            title={t('plugin.install_plugin')}
            size="md"
            // 安装中不能关：关掉再打开会和进行中的安装并发，且它完成时会关掉新开的弹窗
            closable={!installing}
            closeOnBackdrop={!installing}
            closeOnEscape={!installing}
            footer={
                <>
                    <Button variant="secondary" onClick={close} disabled={installing}>
                        {t('common.cancel')}
                    </Button>
                    {tab === 'url' && (
                        <Button
                            variant="primary"
                            onClick={handleUrlInstall}
                            loading={installing}
                            disabled={!url.trim()}
                        >
                            {t('plugin.install')}
                        </Button>
                    )}
                </>
            }
        >
            {/* Tab 切换 */}
            <div className="plugin-modal__tabs">
                <button
                    type="button"
                    className={cn('plugin-modal__tab', tab === 'url' && 'is-active')}
                    onClick={() => setTab('url')}
                >
                    {t('plugin.network_install')}
                </button>
                <button
                    type="button"
                    className={cn('plugin-modal__tab', tab === 'local' && 'is-active')}
                    onClick={() => setTab('local')}
                >
                    {t('plugin.local_install')}
                </button>
            </div>

            {/* 网络安装 */}
            {tab === 'url' && (
                <div className="plugin-modal__url">
                    <Input
                        prefix={<Link2 size={16} />}
                        placeholder={t('plugin.paste_plugin_url')}
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        disabled={installing}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') handleUrlInstall();
                        }}
                    />
                    <p className="plugin-modal__hint">
                        <Music size={14} />
                        {t('plugin.supported_url_hint')}
                    </p>
                </div>
            )}

            {/* 本地安装 */}
            {tab === 'local' && (
                <div className="plugin-modal__local">
                    <button
                        type="button"
                        className={cn('plugin-modal__dropzone', isDragOver && 'is-drag-over')}
                        onClick={handleLocalInstall}
                        onDragEnter={handleDragEnter}
                        onDragLeave={handleDragLeave}
                        onDragOver={handleDragOver}
                        onDrop={handleDrop}
                        disabled={installing}
                    >
                        <Upload size={24} className="plugin-modal__dropzone-icon" />
                        <span className="plugin-modal__dropzone-text">
                            {t('plugin.drag_or_select_file')}
                        </span>
                    </button>
                    <p className="plugin-modal__hint">
                        <Music size={14} />
                        {t('plugin.supported_formats')}
                    </p>
                </div>
            )}
        </Modal>
    );
}
