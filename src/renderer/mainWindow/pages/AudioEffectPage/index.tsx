import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import audioEffect from '@renderer/mainWindow/core/audioEffect';
import {
    useAudioEffectEnabled,
    useEffectEngine,
} from '@renderer/mainWindow/core/audioEffect/hooks';
import { Toggle } from '@renderer/mainWindow/components/ui/Toggle';
import { EqualizerCard } from './components/EqualizerCard';
import { EffectCard } from './components/EffectCard';
import { PackCard } from './components/PackCard';
import './index.scss';

/**
 * AudioEffectPage — 音效页面
 *
 * 顶部标题 + 总开关，下方独立滚动：均衡器、音效、音效包三张卡片。
 * 桌面端的均衡器也跑在引擎里（没有引擎时整条链直通），所以引擎不可用时三块一并停用，只保留删除已安装的包。
 */
export default function AudioEffectPage() {
    const { t } = useTranslation();
    const enabled = useAudioEffectEnabled();
    const engine = useEffectEngine();
    const unavailable = engine.status === 'unavailable';

    // 引擎懒加载：打开音效页时加载（列出内置音效、判断能否导入）
    useEffect(() => {
        audioEffect.loadEngine().catch(() => {});
    }, []);

    return (
        <div className="p-audio-effect">
            <div className="p-audio-effect__header">
                <h2 className="p-audio-effect__title">{t('audio_effect.title')}</h2>
                <div className="p-audio-effect__switch">
                    <span className="p-audio-effect__switch-label">
                        {t('audio_effect.enabled')}
                    </span>
                    <Toggle
                        checked={enabled}
                        disabled={unavailable && !enabled}
                        aria-label={t('audio_effect.enabled')}
                        onChange={(checked) => audioEffect.setEnabled(checked)}
                    />
                </div>
            </div>

            <section className="p-audio-effect__body">
                <div className="p-audio-effect__content">
                    {unavailable && (
                        <div className="p-audio-effect__notice" role="status">
                            <TriangleAlert width={16} height={16} />
                            <span>
                                {t(
                                    enabled
                                        ? 'audio_effect.engine_unavailable_playing_dry'
                                        : 'audio_effect.engine_unavailable',
                                )}
                            </span>
                        </div>
                    )}
                    <EqualizerCard disabled={unavailable} />
                    <EffectCard disabled={unavailable} />
                    <PackCard disabled={unavailable} />
                </div>
            </section>
        </div>
    );
}
