import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { EFFECT_PACK_EXT } from '@common/constant';
import systemUtil from '@infra/systemUtil/renderer';
import { showToast } from '@renderer/mainWindow/components/ui/Toast';

/** 文件名里不能出现的字符 */
const INVALID_FILENAME_CHARS = /[\\/:*?"<>|]/g;

/** 从保存路径取文件名（去掉 .mfeffect）当包名 */
function packNameFromPath(filePath: string): string {
    const base = filePath.slice(
        Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\')) + 1,
    );
    return base.toLowerCase().endsWith(EFFECT_PACK_EXT)
        ? base.slice(0, -EFFECT_PACK_EXT.length)
        : base;
}

/**
 * 导出为 .mfeffect：弹保存对话框，文件名（不含扩展名）就是包名；结果用 toast 提示
 * run 由调用方决定导出什么（当前均衡 / 当前音效 / 某个预设）
 */
export function useExportEffectPack() {
    const { t } = useTranslation();

    return useCallback(
        async (defaultName: string, run: (destPath: string, name: string) => Promise<void>) => {
            const fileName = defaultName.replace(INVALID_FILENAME_CHARS, '_') || 'effect';
            const result = await systemUtil.showSaveDialog({
                title: t('audio_effect.export'),
                defaultPath: `${fileName}${EFFECT_PACK_EXT}`,
                filters: [
                    { name: t('audio_effect.pack_file'), extensions: [EFFECT_PACK_EXT.slice(1)] },
                ],
            });
            if (result.canceled || !result.filePath) return;
            const destPath = result.filePath.toLowerCase().endsWith(EFFECT_PACK_EXT)
                ? result.filePath
                : result.filePath + EFFECT_PACK_EXT;
            try {
                await run(destPath, packNameFromPath(destPath).trim() || defaultName);
                showToast(t('audio_effect.export_success'), { type: 'success' });
            } catch {
                showToast(t('audio_effect.export_failed'), { type: 'error' });
            }
        },
        [t],
    );
}
