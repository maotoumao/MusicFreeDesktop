import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { detectAudioExtByMagic } from './downloadTask';

function withTempFile(bytes: Buffer, fn: (filePath: string) => Promise<void>): Promise<void> {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mf-ext-'));
    const file = path.join(dir, 'sample.bin');
    fs.writeFileSync(file, bytes);
    return fn(file).finally(() => {
        fs.rmSync(dir, { recursive: true, force: true });
    });
}

describe('detectAudioExtByMagic', () => {
    it('detects Bilibili DASH fragmented MP4 as .m4s', async () => {
        // 真实 Bilibili DASH 音频流头部：ftypiso5 + avc1/iso5/dsms/msix/dash
        const header = Buffer.from(
            '000000246674797069736F35000000016176633169736F3564736D736D73697864617368',
            'hex',
        );
        await withTempFile(header, async (file) => {
            assert.equal(await detectAudioExtByMagic(file), '.m4s');
        });
    });

    it('detects standard MP4/M4A ftyp as .m4a', async () => {
        const header = Buffer.from(
            '00000020667479704D3441200000000069736F6D69736F324D34412000000000',
            'hex',
        );
        await withTempFile(header, async (file) => {
            assert.equal(await detectAudioExtByMagic(file), '.m4a');
        });
    });

    it('detects FLAC, Ogg, WAV and returns null for unknown headers', async () => {
        await withTempFile(Buffer.from('fLaC000000000000'), async (file) => {
            assert.equal(await detectAudioExtByMagic(file), '.flac');
        });
        await withTempFile(Buffer.from('OggS000000000000'), async (file) => {
            assert.equal(await detectAudioExtByMagic(file), '.ogg');
        });
        await withTempFile(Buffer.from('RIFF1234WAVEfmt '), async (file) => {
            assert.equal(await detectAudioExtByMagic(file), '.wav');
        });
        await withTempFile(Buffer.from('random-unknown-bytes'), async (file) => {
            assert.equal(await detectAudioExtByMagic(file), null);
        });
    });
});
