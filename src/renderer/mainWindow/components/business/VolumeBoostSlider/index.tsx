import { useTranslation } from 'react-i18next';
import { cn } from '@common/cn';
import { VOLUME_BOOST } from '@common/audioEffect/limits';
import audioEffect from '@renderer/mainWindow/core/audioEffect';
import { useVolumeBoost } from '@renderer/mainWindow/core/audioEffect/hooks';
import { ProgressBar } from '@renderer/mainWindow/components/ui/ProgressBar';
import './index.scss';

export interface VolumeBoostSliderProps {
    /** 引擎不可用：不可操作 */
    disabled?: boolean;
    className?: string;
}

/** ProgressBar 的值域是 0–100，一格对应的百分比 */
const STEP_PERCENT = (VOLUME_BOOST.step / VOLUME_BOOST.max) * 100;

/** VolumeBoostSlider — 「音量提升」一行：名称、滑块、当前值；音效页与音效快捷面板共用。拖动实时生效，松手落库 */
export function VolumeBoostSlider({ disabled = false, className }: VolumeBoostSliderProps) {
    const { t } = useTranslation();
    const boost = useVolumeBoost();
    const label = t('audio_effect.volume_boost');
    const valueText = boost > 0 ? `+${boost} dB` : t('audio_effect.volume_boost_off');
    const setPercent = (percent: number) =>
        audioEffect.setVolumeBoost((percent / 100) * VOLUME_BOOST.max);

    return (
        <div className={cn('volume-boost-slider', className)}>
            <span className="volume-boost-slider__label">{label}</span>
            <ProgressBar
                className="volume-boost-slider__bar"
                value={(boost / VOLUME_BOOST.max) * 100}
                step={STEP_PERCENT}
                largeStep={STEP_PERCENT * 2}
                interactive={!disabled}
                aria-label={label}
                valueText={valueText}
                onChange={setPercent}
                onDragEnd={(percent) => {
                    setPercent(percent);
                    audioEffect.commitVolumeBoost();
                }}
            />
            <span className="volume-boost-slider__value">{valueText}</span>
        </div>
    );
}
