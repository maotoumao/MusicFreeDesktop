import fs from 'fs';

/** 先写同目录的临时文件再改名：中途被杀时原文件还是完整的 */
export function writeFileAtomicSync(filePath: string, content: string): void {
    const tempPath = `${filePath}.tmp`;
    fs.writeFileSync(tempPath, content, 'utf-8');
    fs.renameSync(tempPath, filePath);
}

/**
 * 读 { 键: 值 } 形式的 JSON 文件，没有文件时为空。内容坏了的挪到一旁，从空的开始；
 * 读不出来时返回 null：原来的数据还在，这次启动不能往这个文件写
 */
export function readRecordSync<T>(filePath: string): Record<string, T> | null {
    try {
        const text = fs.readFileSync(filePath, 'utf-8');
        const data = parseRecord<T>(text);
        if (data) return data;
        console.error(`[PluginManager] ${filePath} is broken`);
        fs.renameSync(filePath, `${filePath}.broken`);
        return {};
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {};
        console.error(`[PluginManager] Failed to read ${filePath}:`, err);
        return null;
    }
}

function parseRecord<T>(text: string): Record<string, T> | null {
    try {
        const data = JSON.parse(text);
        return typeof data === 'object' && !Array.isArray(data) ? data : null;
    } catch {
        return null;
    }
}
