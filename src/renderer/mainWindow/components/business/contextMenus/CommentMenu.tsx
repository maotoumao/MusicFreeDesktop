import { Copy, TextSelect } from 'lucide-react';
import type { ContextMenuEntry } from '../../ui/ContextMenu';
import { showToast } from '../../ui/Toast';
import i18n from '@infra/i18n/renderer';

export interface CommentMenuContext {
    /** 整条评论的正文 */
    text: string;
    /** 右键时这条评论里选中的文字；没有选中时为空串 */
    selection: string;
}

function copyToClipboard(text: string): void {
    navigator.clipboard.writeText(text).then(
        () => showToast(i18n.t('common.copied'), { type: 'success' }),
        () => showToast(i18n.t('media.copy_failed'), { type: 'error' }),
    );
}

/** 评论右键菜单：选中了文字时先给「复制选中内容」，总有「复制整条评论」 */
export function CommentMenu(ctx: CommentMenuContext): ContextMenuEntry[] {
    const entries: ContextMenuEntry[] = [];
    if (ctx.selection) {
        entries.push({
            id: 'copy-selection',
            label: i18n.t('comment.copy_selection'),
            icon: <TextSelect />,
            onClick: () => copyToClipboard(ctx.selection),
        });
    }
    entries.push({
        id: 'copy-comment',
        label: i18n.t('comment.copy_entire'),
        icon: <Copy />,
        onClick: () => copyToClipboard(ctx.text),
    });
    return entries;
}
