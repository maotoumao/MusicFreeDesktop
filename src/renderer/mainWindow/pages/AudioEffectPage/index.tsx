import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react';
import audioEffect from '@renderer/mainWindow/core/audioEffect';
import { useEffectEngine } from '@renderer/mainWindow/core/audioEffect/hooks';
import { EqExportButton } from './components/EqExportButton';
import { EqualizerCard } from './components/EqualizerCard';
import { EffectCard } from './components/EffectCard';
import { PackCard } from './components/PackCard';
import './index.scss';

/**
 * AudioEffectPage — 音效页面
 *
 * 顶部标题 + 导出当前均衡，下方独立滚动：均衡器、音效、音效包三张卡片。
 * 没有总开关：均衡选「原声」、音效选「无」、音量提升归 0 即关闭音效。
 * 桌面端的均衡器也跑在引擎里（没有引擎时整条链直通），所以引擎不可用时三块一并停用，只保留删除已安装的包。
 */
export default function AudioEffectPage() {
    const { t } = useTranslation();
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
                <EqExportButton disabled={unavailable} />
            </div>

            <section className="p-audio-effect__body">
                <div className="p-audio-effect__content">
                    {unavailable && (
                        <div className="p-audio-effect__notice" role="status">
                            <TriangleAlert width={16} height={16} />
                            <span>{t('audio_effect.engine_unavailable')}</span>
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
