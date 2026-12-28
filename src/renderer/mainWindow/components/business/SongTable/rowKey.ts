/** 行的唯一标识。同一首歌可能有多个本地文件，带路径才能分清 */
export function rowKey(item: IMedia.IMediaBase): string {
    return JSON.stringify([item.platform, String(item.id), item.localPath ?? '']);
}
