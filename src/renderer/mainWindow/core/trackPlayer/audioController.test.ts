/**
 * 音效共用余量施加在 <audio>.volume 上：audio.volume = 用户音量 × 10^(−3/20)，volumeChange 只报用户音量
 */
import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Module from 'module';
import type { IAudioController } from './audioController';

class FakeAudio {
    preload = '';
    controls = true;
    src = '';
    paused = true;
    onvolumechange: (() => void) | null = null;
    private _volume = 1;

    get volume(): number {
        return this._volume;
    }

    set volume(value: number) {
        if (!Number.isFinite(value) || value < 0 || value > 1) throw new RangeError('volume');
        if (value === this._volume) return;
        this._volume = value;
        // 与浏览器一致：volumechange 排进任务队列异步派发
        setImmediate(() => this.onvolumechange?.());
    }

    addEventListener() {}
}

function stubModule(request: string, exports: unknown): void {
    const filename = require.resolve(request);
    const mod = new Module(filename);
    mod.filename = filename;
    mod.loaded = true;
    mod.exports = exports;
    require.cache[filename] = mod;
}

let audios: FakeAudio[] = [];

/** 等异步派发的 volumechange */
const flush = () => new Promise((resolve) => setImmediate(resolve));

before(() => {
    Object.assign(globalThis, {
        Audio: class extends FakeAudio {
            constructor() {
                super();
                audios.push(this);
            }
        },
        location: { href: 'file:///app/main_window/index.html' },
    });
    stubModule('hls.js', { __esModule: true, default: class {} });
    stubModule('@infra/requestForwarder/renderer', {
        __esModule: true,
        default: {
            buildProxyUrl: (url: string) => url,
            isProxyRequired: () => false,
            whenReady: async () => {},
        },
    });
});

async function create(): Promise<{ controller: IAudioController; audio: FakeAudio }> {
    audios = [];
    const { createAudioController } = await import('./audioController');
    const controller = createAudioController();
    // 构造时设的初始音量也会派发一次 volumechange，先放掉
    await flush();
    return { controller, audio: audios[0]! };
}

const HEADROOM = 10 ** (-3 / 20);

describe('WebAudioController 音量', () => {
    it('创建时就压 3 dB：audio.volume ≈ 0.708', async () => {
        const { audio } = await create();
        assert.ok(Math.abs(audio.volume - HEADROOM) < 1e-12);
    });

    it('setVolume(1) → audio.volume ≈ 0.708，volumeChange 报 1', async () => {
        const { controller, audio } = await create();
        const reported: number[] = [];
        controller.on('volumeChange', (v) => reported.push(v));
        controller.setVolume(0.5);
        await flush();
        controller.setVolume(1);
        await flush();
        assert.ok(Math.abs(audio.volume - 0.708) < 0.001);
        assert.deepEqual(reported, [0.5, 1]);
    });

    it('setVolume(0.4) 回报精确的 0.4（不从 audio.volume 除回去）', async () => {
        const { controller, audio } = await create();
        const reported: number[] = [];
        controller.on('volumeChange', (v) => reported.push(v));
        controller.setVolume(0.4);
        await flush();
        assert.equal(audio.volume, 0.4 * HEADROOM);
        assert.deepEqual(reported, [0.4]);
    });

    it('越界夹到 0..1', async () => {
        const { controller, audio } = await create();
        const reported: number[] = [];
        controller.on('volumeChange', (v) => reported.push(v));
        controller.setVolume(-1);
        await flush();
        controller.setVolume(2);
        await flush();
        assert.deepEqual(reported, [0, 1]);
        assert.ok(Math.abs(audio.volume - HEADROOM) < 1e-12);
    });
});
