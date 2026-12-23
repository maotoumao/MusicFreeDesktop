import fs from 'fs';

/** 先写同目录的临时文件再改名：中途被杀时原文件还是完整的 */
export function writeFileAtomicSync(filePath: string, content: string): void {
    const tempPath = `${filePath}.tmp`;
    fs.writeFileSync(tempPath, content, 'utf-8');
    fs.renameSync(tempPath, filePath);
}
