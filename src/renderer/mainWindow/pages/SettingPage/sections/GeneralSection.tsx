import { useState, useCallback, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsCard } from '../components/SettingsCard';
import { SettingRow } from '../components/SettingRow';
import { Toggle } from '@renderer/mainWindow/components/ui/Toggle';
import { Select } from '@renderer/mainWindow/components/ui/Select';
import { CheckboxGroup } from '@renderer/mainWindow/components/ui/CheckboxGroup';
import { Button } from '@renderer/mainWindow/components/ui/Button';
import { useConfigValue } from '@renderer/common/hooks/useConfigValue';
import i18n, { useLangNames } from '@infra/i18n/renderer';
import systemUtil from '@infra/systemUtil/renderer';
import formatFileSize from '@common/formatFileSize';
import { clearSearchHistory, truncateSearchHistory } from '../../../common/searchHistory';

/**
 * 常规设置
 *
 * 配置项：checkUpdate、closeBehavior、launchAtLogin、language、maxHistoryLength、
 *         taskbarThumb、musicListHideColumns、reduceEffects、
 *         playMusic.caseSensitiveInSearch（歌单内搜索）、缓存
 */
export function GeneralSection() {
    const { t } = useTranslation();
    const [checkUpdate, setCheckUpdate] = useConfigValue('normal.checkUpdate');
    const [closeBehavior, setCloseBehavior] = useConfigValue('normal.closeBehavior');
    const [language, setLanguage] = useConfigValue('normal.language');
    const [maxHistory, setMaxHistory] = useConfigValue('normal.maxHistoryLength');
    const [taskbarThumb, setTaskbarThumb] = useConfigValue('normal.taskbarThumb');
    const [columnsHidden, setColumnsHidden] = useConfigValue('normal.musicListHideColumns');
    const [useCustomTrayMenu, setUseCustomTrayMenu] = useConfigValue('normal.useCustomTrayMenu');
    const [launchAtLogin, setLaunchAtLogin] = useConfigValue('normal.launchAtLogin');
    const [reduceEffects, setReduceEffects] = useConfigValue('normal.reduceEffects');
    const [caseSensitive, setCaseSensitive] = useConfigValue('playMusic.caseSensitiveInSearch');
    const supportsLaunchAtLogin =
        window.globalContext.platform === 'win32' || window.globalContext.platform === 'darwin';

    const langNames = useLangNames();
    const [cacheSize, setCacheSize] = useState('--');

    useEffect(() => {
        systemUtil.getCacheSize().then((bytes) => {
            setCacheSize(formatFileSize(bytes));
        });
    }, []);

    const handleChangeLanguage = useCallback(
        (lang: string) => {
            setLanguage(lang);
            i18n.changeLanguage(lang);
        },
        [setLanguage],
    );

    const handleClearCache = useCallback(() => {
        systemUtil.clearCache();
        setCacheSize('0 B');
    }, []);

    const languageOptions = useMemo(
        () =>
            langNames.map((lang) => ({
                value: lang,
                label: t(`settings.language_name.${lang}`, lang),
            })),
        [langNames, t],
    );

    return (
        <>
            <SettingsCard title={t('settings.general.group_startup')}>
                {supportsLaunchAtLogin && (
                    <SettingRow
                        label={t('settings.general.launch_at_login_label')}
                        description={t('settings.general.launch_at_login_desc')}
                        control={
                            <Toggle checked={launchAtLogin ?? false} onChange={setLaunchAtLogin} />
                        }
                    />
                )}
                {/* macOS 关窗按系统习惯只隐藏，不提供此项（见 main/core/windowChrome.ts） */}
                {window.globalContext.platform !== 'darwin' && (
                    <SettingRow
                        label={t('settings.general.close_behavior_label')}
                        description={t('settings.general.close_behavior_desc')}
                        control={
                            <Select
                                value={closeBehavior ?? 'minimize'}
                                onChange={setCloseBehavior}
                                options={[
                                    { value: 'exit_app', label: t('settings.general.exit_app') },
                                    {
                                        value: 'minimize',
                                        label: t('settings.general.minimize_to_tray'),
                                    },
                                ]}
                            />
                        }
                    />
                )}
                <SettingRow
                    label={t('settings.general.check_update_label')}
                    description={t('settings.general.check_update_desc')}
                    control={<Toggle checked={checkUpdate ?? true} onChange={setCheckUpdate} />}
                />
            </SettingsCard>
            <SettingsCard title={t('settings.general.group_appearance')}>
                <SettingRow
                    label={t('settings.general.language_label')}
                    description={t('settings.general.language_desc')}
                    control={
                        <Select
                            value={language ?? 'zh-CN'}
                            onChange={handleChangeLanguage}
                            options={languageOptions}
                        />
                    }
                />
                <SettingRow
                    label={t('settings.general.reduce_effects_label')}
                    description={t('settings.general.reduce_effects_desc')}
                    control={
                        <Toggle checked={reduceEffects ?? false} onChange={setReduceEffects} />
                    }
                />
                <SettingRow
                    label={t('settings.general.hide_columns_label')}
                    description={t('settings.general.hide_columns_desc')}
                    control={
                        <CheckboxGroup
                            value={columnsHidden ?? []}
                            options={[
                                { value: 'duration', label: t('settings.general.col_duration') },
                                { value: 'platform', label: t('settings.general.col_platform') },
                                { value: 'quality', label: t('settings.general.col_quality') },
                            ]}
                            onChange={setColumnsHidden}
                        />
                    }
                />
                {window.globalContext.platform === 'win32' && (
                    <SettingRow
                        label={t('settings.general.taskbar_thumb_label')}
                        description={t('settings.general.taskbar_thumb_desc')}
                        control={
                            <Select
                                value={taskbarThumb ?? 'window'}
                                onChange={setTaskbarThumb}
                                options={[
                                    {
                                        value: 'window',
                                        label: t('settings.general.taskbar_window'),
                                    },
                                    {
                                        value: 'artwork',
                                        label: t('settings.general.taskbar_artwork'),
                                    },
                                ]}
                            />
                        }
                    />
                )}
                {window.globalContext.isWin10OrAbove && (
                    <SettingRow
                        label={t('settings.general.custom_tray_menu_label')}
                        description={t('settings.general.custom_tray_menu_desc')}
                        control={
                            <Toggle
                                checked={useCustomTrayMenu ?? true}
                                onChange={setUseCustomTrayMenu}
                            />
                        }
                    />
                )}
            </SettingsCard>
            <SettingsCard title={t('settings.general.group_search_cache')}>
                <SettingRow
                    label={t('settings.general.max_history_label')}
                    description={t('settings.general.max_history_desc')}
                    control={
                        <Select
                            value={String(maxHistory ?? 30)}
                            onChange={(val) => {
                                const num = Number(val);
                                setMaxHistory(num);
                                if (num <= 0) {
                                    clearSearchHistory();
                                } else {
                                    truncateSearchHistory(num);
                                }
                            }}
                            options={[
                                {
                                    value: '0',
                                    label: t('settings.general.history_disabled'),
                                },
                                {
                                    value: '15',
                                    label: t('settings.general.history_count', { count: 15 }),
                                },
                                {
                                    value: '30',
                                    label: t('settings.general.history_count', { count: 30 }),
                                },
                                {
                                    value: '45',
                                    label: t('settings.general.history_count', { count: 45 }),
                                },
                                {
                                    value: '60',
                                    label: t('settings.general.history_count', { count: 60 }),
                                },
                                {
                                    value: '100',
                                    label: t('settings.general.history_count', { count: 100 }),
                                },
                                {
                                    value: '200',
                                    label: t('settings.general.history_count', { count: 200 }),
                                },
                                {
                                    value: '300',
                                    label: t('settings.general.history_count', { count: 300 }),
                                },
                            ]}
                        />
                    }
                />
                <SettingRow
                    label={t('settings.playback.case_sensitive_label')}
                    description={t('settings.playback.case_sensitive_desc')}
                    control={
                        <Select
                            value={caseSensitive ? 'true' : 'false'}
                            onChange={(val) => setCaseSensitive(val === 'true')}
                            options={[
                                { value: 'false', label: t('settings.playback.case_insensitive') },
                                { value: 'true', label: t('settings.playback.case_sensitive') },
                            ]}
                        />
                    }
                />
                <SettingRow
                    label={t('settings.general.cache_label')}
                    description={t('settings.general.cache_desc')}
                    control={
                        <div className="p-setting__cache-row">
                            <span className="p-setting__cache-size">{cacheSize}</span>
                            <Button variant="secondary" size="sm" onClick={handleClearCache}>
                                {t('settings.general.clear_cache')}
                            </Button>
                        </div>
                    }
                />
            </SettingsCard>
        </>
    );
}
