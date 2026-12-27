/** 任务栏歌词的封面：取图并缩成小方图 */
import path from 'path';
import fsp from 'fs/promises';
import axios from 'axios';
import { ResourceName } from '@common/constant';

/** 封面在任务栏上是 40 逻辑像素，按 200% 缩放留余量 */
export const COVER_SIZE = 96;
const FETCH_TIMEOUT_MS = 5000;

async function toPixels(image: Buffer): Promise<Buffer> {
    const { default: sharp } = await import('sharp');
    return sharp(image)
        .resize(COVER_SIZE, COVER_SIZE, { fit: 'cover' })
        .ensureAlpha(1)
        .raw()
        .toBuffer();
}

export async function loadDefaultCover(): Promise<Buffer> {
    const file = path.resolve(globalContext.appPath.res, ResourceName.DEFAULT_ALBUM_COVER_IMAGE);
    return toPixels(await fsp.readFile(file));
}

/** 地址不认识、下载失败或解不开时抛错 */
export async function loadCover(src: string): Promise<Buffer> {
    if (src.startsWith('http')) {
        const { data } = await axios.get(src, {
            responseType: 'arraybuffer',
            timeout: FETCH_TIMEOUT_MS,
        });
        return toPixels(data);
    }
    const base64 = src.match(/^data:image\/[^;]+;base64,(.+)$/)?.[1];
    if (!base64) throw new Error('Unsupported cover source');
    return toPixels(Buffer.from(base64, 'base64'));
}
