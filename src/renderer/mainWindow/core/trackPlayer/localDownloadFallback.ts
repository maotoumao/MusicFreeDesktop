/**
 * 本地已下载文件播放出错：回退在线播放，并在能确认是文件本身的问题时清掉下载记录
 * - 只认真的在播下载文件：音源地址就是这首歌下载记录里的路径（插件也可能给别的 file: 地址）
 * - 每次加载只接手一次：回退后再挂上下载文件（插件给了同一个 file: 地址）也不再标记，
 *   再出错走原来的换相似歌 / 播放失败流程
 * - 只清「文件还在但播不了」的记录：文件不在（用户删了、外接盘没挂上）只回退、不清，交给启动巡检。
 *   文件完好但解码不了（如 ALAC）也会被清，接受：留着也播不了
 */

/** 回退用到的外部能力（播放器装配时注入，测试时替换） */
export interface ILocalDownloadFallbackDeps {
    /** 这首歌的下载记录 */
    getDownloaded(item: { platform: string; id: string }): { path: string } | null;
    /** 本地路径 → 播放用的 file: 地址（与取本地音源时一致） */
    toFileUrl(filePath: string): string;
    isFile(filePath: string): Promise<boolean>;
    /** 清下载记录、不删文件 */
    removeRecord(platform: string, musicId: string): Promise<void>;
}

export class LocalDownloadFallback {
    /** 正在播下载文件的那次加载序号，-1 表示当前音源不是下载文件 */
    private markedLoadSeq = -1;
    private markedPath = '';
    /** 已回退过的加载序号：同一次加载不再接手 */
    private handledLoadSeq = -1;

    constructor(private readonly deps: ILocalDownloadFallbackDeps) {}

    /** 每次挂上音源时调用，记下这次加载是否在播这首歌的下载文件 */
    mark(loadSeq: number, url: string, item: { platform: string; id: string }): void {
        const downloaded = loadSeq === this.handledLoadSeq ? null : this.deps.getDownloaded(item);
        if (downloaded && url === this.deps.toFileUrl(downloaded.path)) {
            this.markedLoadSeq = loadSeq;
            this.markedPath = downloaded.path;
        } else {
            this.markedLoadSeq = -1;
        }
    }

    /** 播放出错时调用：返回 true 表示已接手（发起在线回退），false 由调用方按原流程处理 */
    handle(
        item: { platform: string; id: string } | null,
        loadSeq: number,
        fallback: () => void,
    ): boolean {
        if (!item || loadSeq !== this.markedLoadSeq) return false;
        this.markedLoadSeq = -1;
        this.handledLoadSeq = loadSeq;
        void this.dropRecord(item, this.markedPath);
        fallback();
        return true;
    }

    /** 下载文件坏了：文件还在、记录仍指向它时清掉记录（不删文件） */
    private async dropRecord(
        item: { platform: string; id: string },
        filePath: string,
    ): Promise<void> {
        try {
            if (!(await this.deps.isFile(filePath))) return;
            if (this.deps.getDownloaded(item)?.path !== filePath) return;
            await this.deps.removeRecord(item.platform, String(item.id));
        } catch {
            // 清不掉就留着，下次播放出错再试
        }
    }
}
