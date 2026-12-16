/**
 * 把 <audio> 当前音源换成另一个地址（本机代理）并接着播：
 * 记下位置与播放意图 → 换地址 → 元数据就绪后恢复位置。
 * isCurrent 在恢复时为 false（期间已换曲）就作废，不改新音源的位置
 */
export function reloadAt(audio: HTMLAudioElement, src: string, isCurrent: () => boolean): void {
    const position = audio.currentTime;
    const wasPlaying = !audio.paused;
    audio.src = src;
    if (position > 0) {
        audio.addEventListener(
            'loadedmetadata',
            () => {
                if (isCurrent()) audio.currentTime = position;
            },
            { once: true },
        );
    }
    if (wasPlaying) audio.play().catch(() => {});
}
