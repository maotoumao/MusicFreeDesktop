/** 列出文件夹里的音频文件（递归），边列边交给回调 */

import type { Dirent } from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { SUPPORTED_AUDIO_EXTS } from '@common/constant';
import type TaskPool from './taskPool';

interface IFoundFile {
    filePath: string;
    size: number;
    mtime: number;
}

/**
 * @returns 判断一个没找到的文件是否真的不在了。读取失败（没有权限、设备断开）的目录和文件不算，
 * 列目录时还在、随后取不到信息的也不算（硬盘中途掉线时就是这样，真删掉的下次扫描会移除），
 * 否则硬盘临时掉线会清空整个歌曲库
 */
async function discoverAudioFiles(
    root: string,
    excludedPaths: string[],
    pool: TaskPool,
    onFile: (file: IFoundFile) => void,
): Promise<(filePath: string) => boolean> {
    const excluded = excludedPaths.map((item) => path.normalize(item).toLowerCase());
    const unreadableDirs: string[] = [];
    const unreadableFiles = new Set<string>();

    const isExcluded = (dir: string) => {
        const normalized = path.normalize(dir).toLowerCase();
        return excluded.some(
            (item) => normalized === item || normalized.startsWith(item + path.sep),
        );
    };

    const visitFile = async (filePath: string) => {
        try {
            const stat = await fsp.stat(filePath);
            onFile({ filePath, size: stat.size, mtime: Math.floor(stat.mtimeMs) });
        } catch {
            unreadableFiles.add(filePath);
        }
    };

    const visitDir = async (dir: string) => {
        let entries: Dirent[];
        try {
            entries = await fsp.readdir(dir, { withFileTypes: true });
        } catch {
            unreadableDirs.push(dir);
            return;
        }
        for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (!isExcluded(fullPath)) pool.add(() => visitDir(fullPath));
            } else if (SUPPORTED_AUDIO_EXTS.has(path.extname(entry.name).toLowerCase())) {
                pool.add(() => visitFile(fullPath));
            }
        }
    };

    pool.add(() => visitDir(root));
    await pool.idle();

    return (filePath) =>
        !unreadableFiles.has(filePath) &&
        // 盘根目录（D:\）本身就以分隔符结尾
        !unreadableDirs.some((dir) =>
            filePath.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep),
        );
}

export { discoverAudioFiles };
export type { IFoundFile };
