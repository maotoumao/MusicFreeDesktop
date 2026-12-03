/**
 * 批量安装本地插件文件（选择多个文件或拖入多个文件时用），并汇总成一条提示。
 * 不依赖 React 和 IPC，便于单测。
 */

import type { TFunction } from 'i18next';
import type { IInstallPluginResult } from '@appTypes/infra/pluginManager';

export interface IPluginInstallFailure {
    /** 文件名（不含目录） */
    name: string;
    reason: string;
    /** 这个文件里失败的插件数（插件列表 .json 可能不止一个），默认 1 */
    count?: number;
}

export interface IPluginBatchResult {
    /** 安装成功的插件数（插件列表 .json 按其中实际装上的插件计） */
    installed: number;
    failures: IPluginInstallFailure[];
}

type InstallFn = (filePath: string) => Promise<IInstallPluginResult>;

/** 取路径里的文件名（兼容 Windows 和 POSIX 分隔符） */
export function fileNameOf(filePath: string): string {
    return filePath.split(/[\\/]/).pop() || filePath;
}

/** 插件文件：按 MIME 或扩展名判断（Windows 上 .js 的 MIME 可能为空） */
export function isPluginFile(file: { name: string; type: string }): boolean {
    const validMimeTypes = [
        'text/javascript',
        'application/javascript',
        'application/x-javascript',
        'application/json',
    ];
    return validMimeTypes.includes(file.type) || /\.(js|json)$/i.test(file.name);
}

/**
 * 逐个安装（插件安装会改写共享的 meta 和存储，不并发），失败的记下原因继续装下一个。
 * 已是最新的不算安装也不算失败；全部都是已是最新时按失败报出（和单个安装时的提示一致）。
 */
export async function installPluginFiles(
    filePaths: string[],
    install: InstallFn,
    fallbackReason: string,
    /** 安装前已判定失败的文件（如拖入的非插件文件），计入结果 */
    skipped: IPluginInstallFailure[] = [],
): Promise<IPluginBatchResult> {
    const result: IPluginBatchResult = { installed: 0, failures: [...skipped] };
    const upToDate: IPluginInstallFailure[] = [];
    for (const filePath of filePaths) {
        const name = fileNameOf(filePath);
        try {
            const res = await install(filePath);
            result.installed += res.installed ?? (res.success ? 1 : 0);
            if (res.failed) {
                // 插件列表部分失败时 success 仍为 true，按 failed 记失败
                result.failures.push({
                    name,
                    reason: res.message || fallbackReason,
                    count: res.failed,
                });
            } else if (!res.success) {
                (res.upToDate ? upToDate : result.failures).push({
                    name,
                    reason: res.message || fallbackReason,
                });
            }
        } catch (e: any) {
            result.failures.push({ name, reason: e?.message || fallbackReason });
        }
    }
    if (result.installed === 0 && result.failures.length === 0) {
        result.failures.push(...upToDate);
    }
    return result;
}

/**
 * 汇总提示：全部成功为 success，部分失败为 warn，全部失败为 error。
 * 只装了一个插件文件、结果也只涉及一个插件时，沿用单个安装的提示。
 */
export function formatBatchInstallToast(
    result: IPluginBatchResult,
    t: TFunction,
    fileCount: number,
): { type: 'success' | 'warn' | 'error'; message: string } {
    if (fileCount === 1) {
        const [failure, ...rest] = result.failures;
        if (!failure && result.installed <= 1) {
            return { type: 'success', message: t('plugin.install_successfully') };
        }
        if (failure && !rest.length && !failure.count && result.installed === 0) {
            return { type: 'error', message: `${t('plugin.install_failed')}: ${failure.reason}` };
        }
    }
    if (result.failures.length === 0) {
        return {
            type: 'success',
            message: t('plugin.install_batch_success', { count: result.installed }),
        };
    }
    const details = result.failures
        .map((f) => t('plugin.install_batch_detail', { name: f.name, reason: f.reason }))
        .join(t('plugin.install_batch_separator'));
    return {
        type: result.installed === 0 ? 'error' : 'warn',
        message: t('plugin.install_batch_result', {
            installed: result.installed,
            failed: result.failures.reduce((sum, f) => sum + (f.count ?? 1), 0),
            details,
        }),
    };
}
