import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, it } from 'node:test';
import electron from 'electron';
import type {
    EffectPackImportSource,
    IEffectEngineSupport,
    IEffectPackImportPreview,
} from '@appTypes/infra/effectPack';
import { writeZip } from './zipWriter';

const support: IEffectEngineSupport = { chainVersion: 1, builtins: [] };

let dir: string;
let wavPath: string;
let prepareImport: (
    source: EffectPackImportSource,
    support: IEffectEngineSupport,
) => Promise<IEffectPackImportPreview>;

/** 单声道 PCM16 WAV，刚超过 4 秒 */
function overlengthWav(): Buffer {
    const sampleRate = 8000;
    const size = (4 * sampleRate + 1) * 2;
    const wav = Buffer.alloc(44 + size);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + size, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(sampleRate, 24);
    wav.writeUInt32LE(sampleRate * 2, 28);
    wav.writeUInt16LE(2, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(size, 40);
    return wav;
}

before(async () => {
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'mfeffect-duration-'));
    globalThis.globalContext.appPath.temp = dir;
    globalThis.globalContext.appPath.userData = dir;
    wavPath = path.join(dir, 'long.wav');
    await fsp.writeFile(wavPath, overlengthWav());
    Object.assign(electron, {
        contextBridge: {
            exposeInMainWorld(_key: string, mod: { prepareImport: typeof prepareImport }) {
                prepareImport = mod.prepareImport;
            },
        },
    });
    await import('./main');
});

after(() => fsp.rm(dir, { recursive: true, force: true }));

it('只含超时长 IR 的音效包返回时长错误和丢弃原因', async () => {
    const file = path.join(dir, 'long.mfeffect');
    await writeZip(file, [
        {
            name: 'manifest.json',
            text: JSON.stringify({
                format: 1,
                id: 'duration',
                name: 'Duration',
                presets: [
                    {
                        id: 'long',
                        name: 'Long',
                        kind: 'effect',
                        nodes: [{ id: 'c', type: 'convolver', ir: 'ir/long.wav' }],
                    },
                ],
            }),
        },
        { name: 'ir/long.wav', path: wavPath },
    ]);
    assert.deepEqual(await prepareImport({ path: file }, support), {
        ok: false,
        error: 'irTooLong',
        dropped: [{ index: -1, id: 'long', name: 'Long', reason: 'irTooLong' }],
    });
});
