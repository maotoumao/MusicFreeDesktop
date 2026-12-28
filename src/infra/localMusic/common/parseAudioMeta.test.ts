import test, { after, before, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import fsp from 'fs/promises';
import os from 'os';
import path from 'path';
import { parseAudioMeta } from './parseAudioMeta';

let dir: string;
before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mfd-meta-'));
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function write(name: string, ...parts: Buffer[]): string {
    const filePath = path.join(dir, name);
    fs.writeFileSync(filePath, Buffer.concat(parts));
    return filePath;
}

/** MPEG-1 Layer III 44.1 kHz 立体声帧；bitrateIndex 9 = 128 kbps，14 = 320 kbps */
function mp3Frame(bitrateIndex: number): Buffer {
    const kbps = { 9: 128, 14: 320 }[bitrateIndex]!;
    const frame = Buffer.alloc(Math.floor((144 * kbps * 1000) / 44100));
    frame.set([0xff, 0xfb, bitrateIndex << 4, 0x00]);
    return frame;
}

function mp3Frames(count: number, bitrateIndexOf: (index: number) => number): Buffer {
    return Buffer.concat(Array.from({ length: count }, (_, i) => mp3Frame(bitrateIndexOf(i))));
}

function id3v2(title: string): Buffer {
    const text = Buffer.from(title, 'utf8');
    const frame = Buffer.concat([Buffer.from('TIT2'), Buffer.alloc(6), Buffer.from([3]), text]);
    frame.writeUInt32BE(text.length + 1, 4);
    const head = Buffer.from([
        0x49,
        0x44,
        0x33,
        3,
        0,
        0,
        0,
        0,
        frame.length >> 7,
        frame.length & 0x7f,
    ]);
    return Buffer.concat([head, frame]);
}

/** 44.1 kHz 16 bit 立体声、2 秒的 FLAC 头（只有 STREAMINFO） */
function flacHeader(): Buffer {
    const info = Buffer.alloc(34);
    info.writeUInt16BE(4096, 0);
    info.writeUInt16BE(4096, 2);
    const packed = (44100n << 44n) | (1n << 41n) | (15n << 36n) | 88200n;
    info.writeBigUInt64BE(packed, 10);
    return Buffer.concat([Buffer.from('fLaC'), Buffer.from([0x80, 0, 0, 34]), info]);
}

/** ffmpeg 生成的分段 MP4：3 秒静音 AAC，标题「分段」，每段 1 秒 */
const FRAGMENTED_MP4 = Buffer.from(
    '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',
    'base64',
);

const FRAME_SECONDS = 1152 / 44100;

test('没有写总帧数的固定码率 MP3：时长按码率得出', async () => {
    const file = write(
        'cbr.mp3',
        id3v2('固定码率'),
        mp3Frames(1000, () => 9),
    );
    const meta = await parseAudioMeta(file);
    assert.equal(meta.title, '固定码率');
    assert.ok(Math.abs(meta.duration! - 1000 * FRAME_SECONDS) < 0.1);
});

test('开头几帧码率相同的可变码率 MP3 不会当成固定码率', async () => {
    const file = write(
        'vbr.mp3',
        id3v2('可变码率'),
        mp3Frames(2000, (i) => (i < 200 ? 14 : 9)),
    );
    const { duration } = await parseAudioMeta(file);
    assert.ok(Math.abs(duration! - 2000 * FRAME_SECONDS) < 0.1);
});

test('可变码率的短 MP3 不会因为取样漏掉开头而算短', async () => {
    const file = write(
        'intro.mp3',
        mp3Frames(3000, (i) => (i < 150 ? 9 : 14)),
    );
    const { duration } = await parseAudioMeta(file);
    assert.ok(Math.abs(duration! - 3000 * FRAME_SECONDS) < 0.1);
});

test('文件打不开与内容损坏能区分开', async () => {
    assert.deepEqual(await parseAudioMeta(path.join(dir, 'missing.mp3')), { isUnreadable: true });
});

/** 让之后打开的文件用 read 代替真正的读取 */
function mockRead(
    t: TestContext,
    read: (original: () => Promise<{ bytesRead: number }>, args: number[]) => Promise<unknown>,
) {
    const open = fsp.open;
    t.mock.method(fsp, 'open', async (...args: Parameters<typeof open>) => {
        const handle = await open(...args);
        const original = handle.read.bind(handle) as (...params: unknown[]) => never;
        handle.read = ((buffer: Buffer, offset: number, length: number, position: number) => {
            const limited = Math.min(length, 100_000);
            return read(() => original(buffer, offset, limited, position), [position]);
        }) as never;
        return handle;
    });
}

test('一次读不满时接着读，时长不受影响', async (t) => {
    const file = write(
        'short-read.mp3',
        mp3Frames(3000, (i) => (i % 2 ? 9 : 14)),
    );
    mockRead(t, (original) => original());
    const { duration } = await parseAudioMeta(file);
    assert.ok(Math.abs(duration! - 3000 * FRAME_SECONDS) < 0.1);
});

test('读到一半出错时整个文件按读不了处理，不给出算了一半的时长', async (t) => {
    const file = write(
        'eio.mp3',
        mp3Frames(3000, (i) => (i % 2 ? 9 : 14)),
    );
    mockRead(t, (original, [position]) =>
        position > 1_000_000
            ? Promise.reject(Object.assign(new Error('EIO'), { code: 'EIO', syscall: 'read' }))
            : original(),
    );
    assert.deepEqual(await parseAudioMeta(file), { isUnreadable: true });
});

test('延后计算时长：先给出标签并标记 needsDuration', async () => {
    const file = write(
        'defer.mp3',
        id3v2('先出标签'),
        mp3Frames(1000, () => 9),
    );
    const meta = await parseAudioMeta(file, { deferDuration: true });
    assert.equal(meta.title, '先出标签');
    assert.equal(meta.needsDuration, true);
    assert.equal(meta.duration, undefined);
});

test('按内容而不是扩展名识别格式', async () => {
    const meta = await parseAudioMeta(write('flac-named.mp3', flacHeader()));
    assert.equal(meta.audio?.codec, 'FLAC');
    assert.equal(meta.audio?.lossless, true);
    assert.equal(meta.duration, 2);
});

test('分段 MP4 的时长取自最后一段，扩展名写成 .mp3 也一样', async () => {
    for (const name of ['video.m4s', 'mislabeled.mp3']) {
        const meta = await parseAudioMeta(write(name, FRAGMENTED_MP4));
        assert.equal(meta.title, '分段');
        assert.equal(meta.audio?.codec, 'AAC');
        assert.ok(Math.abs(meta.duration! - 3) < 0.3, `${name}: ${meta.duration}`);
    }
});

test('空文件和损坏的文件不抛错', async () => {
    for (const name of ['empty.mp3', 'empty.flac', 'empty.m4s']) {
        assert.equal((await parseAudioMeta(write(name))).title, undefined);
    }
    const garbage = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 251));
    for (const ext of ['mp3', 'm4a', 'ogg', 'webm', 'ape', 'wma']) {
        assert.equal((await parseAudioMeta(write(`bad.${ext}`, garbage))).title, undefined);
    }
});
