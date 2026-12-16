/** yazl 只用到的几个 API（不引入 @types/yazl） */
declare module 'yazl' {
    import type { EventEmitter } from 'events';
    import type { Readable } from 'stream';

    /** addFile 的源文件读不到时发 'error' */
    export class ZipFile extends EventEmitter {
        readonly outputStream: Readable;
        addFile(realPath: string, metadataPath: string): void;
        addBuffer(buffer: Buffer, metadataPath: string): void;
        end(): void;
    }
}
