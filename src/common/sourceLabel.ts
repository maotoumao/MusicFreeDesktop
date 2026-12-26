import type { TFunction } from 'i18next';
import { LOCAL_PLUGIN_NAME } from './constant';

/** 来源标签的显示文字：本地歌曲的 platform 是固定值，显示时换成当前语言，其余原样返回 */
export function sourceLabel(platform: string, t: TFunction): string {
    return platform === LOCAL_PLUGIN_NAME ? t('app.nav_local') : platform;
}
