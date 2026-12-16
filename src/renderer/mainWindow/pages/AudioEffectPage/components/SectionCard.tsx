import type { ReactNode } from 'react';

interface SectionCardProps {
    title: string;
    /** 标题下的说明 */
    subtitle?: string;
    /** 标题右侧的操作按钮 */
    actions?: ReactNode;
    children?: ReactNode;
}

/** SectionCard — 音效页的分区卡片（与设置页卡片同一观感） */
export function SectionCard({ title, subtitle, actions, children }: SectionCardProps) {
    return (
        <div className="p-audio-effect__card">
            <div className="p-audio-effect__card-header">
                <div>
                    <div className="p-audio-effect__card-title">{title}</div>
                    {subtitle && <div className="p-audio-effect__card-subtitle">{subtitle}</div>}
                </div>
                {actions && <div className="p-audio-effect__card-actions">{actions}</div>}
            </div>
            <div className="p-audio-effect__card-body">{children}</div>
        </div>
    );
}
