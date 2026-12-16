import { useCallback, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { cn } from '@common/cn';
import { getSliderKeyValue } from '@renderer/common/sliderKeyboard';

interface BandSliderProps {
    /** 当前值（dB） */
    value: number;
    min: number;
    max: number;
    /** 读屏朗读的名称（如「1k 频段」） */
    label: string;
    /** 底部频率标签 */
    caption: string;
    disabled?: boolean;
    /** 拖动中：实时预览 */
    onChange: (value: number) => void;
    /** 松手 / 键盘调完：提交 */
    onCommit: () => void;
}

/** 拖动的取值精度（dB） */
const DRAG_PRECISION = 0.1;
const KEY_STEP = 0.5;
const KEY_LARGE_STEP = 3;

function formatDb(value: number): string {
    const rounded = Math.round(value * 10) / 10;
    return rounded > 0 ? `+${rounded}` : String(rounded);
}

/**
 * BandSlider — 均衡器的竖向频段滑块
 *
 * 填充条从 0 dB 中线伸向当前值；拖动实时 onChange，松手 onCommit；双击回到 0 dB。
 */
export function BandSlider({
    value,
    min,
    max,
    label,
    caption,
    disabled = false,
    onChange,
    onCommit,
}: BandSliderProps) {
    const trackRef = useRef<HTMLDivElement>(null);
    const draggingRef = useRef(false);

    const valueFromY = useCallback(
        (clientY: number) => {
            const rect = trackRef.current?.getBoundingClientRect();
            if (!rect || rect.height === 0) return value;
            const ratio = 1 - (clientY - rect.top) / rect.height;
            const raw = min + Math.max(0, Math.min(1, ratio)) * (max - min);
            return Math.round(raw / DRAG_PRECISION) * DRAG_PRECISION;
        },
        [min, max, value],
    );

    const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
        if (disabled || e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        e.currentTarget.focus();
        draggingRef.current = true;
        onChange(valueFromY(e.clientY));
    };

    const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
        if (!draggingRef.current) return;
        onChange(valueFromY(e.clientY));
    };

    const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
        if (!draggingRef.current) return;
        draggingRef.current = false;
        e.currentTarget.releasePointerCapture(e.pointerId);
        onCommit();
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        if (disabled) return;
        const next = getSliderKeyValue(e, value, {
            min,
            max,
            step: KEY_STEP,
            largeStep: KEY_LARGE_STEP,
        });
        if (next === null) return;
        e.preventDefault();
        onChange(next);
        onCommit();
    };

    const handleDoubleClick = () => {
        if (disabled) return;
        onChange(0);
        onCommit();
    };

    const toPct = (v: number) => ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * 100;
    const zeroPct = toPct(0);
    const valuePct = toPct(value);

    return (
        <div className={cn('p-audio-effect__band', disabled && 'is-disabled')}>
            <span className="p-audio-effect__band-value">{formatDb(value)}</span>
            <div
                className="p-audio-effect__band-slider"
                role="slider"
                tabIndex={disabled ? -1 : 0}
                aria-label={label}
                aria-orientation="vertical"
                aria-valuemin={min}
                aria-valuemax={max}
                aria-valuenow={Math.round(value * 10) / 10}
                aria-valuetext={`${formatDb(value)} dB`}
                aria-disabled={disabled}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onKeyDown={handleKeyDown}
                onDoubleClick={handleDoubleClick}
            >
                <div ref={trackRef} className="p-audio-effect__band-track">
                    <div
                        className="p-audio-effect__band-fill"
                        style={{
                            bottom: `${Math.min(zeroPct, valuePct)}%`,
                            height: `${Math.abs(valuePct - zeroPct)}%`,
                        }}
                    />
                    <div
                        className="p-audio-effect__band-thumb"
                        style={{ bottom: `${valuePct}%` }}
                    />
                </div>
            </div>
            <span className="p-audio-effect__band-caption">{caption}</span>
        </div>
    );
}
