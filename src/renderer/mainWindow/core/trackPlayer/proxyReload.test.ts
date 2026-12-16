import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reloadAt } from './proxyReload';

class FakeAudio {
    src = 'http://cdn.example/a.mp3';
    currentTime = 42;
    paused = false;
    plays = 0;
    private listeners: Array<() => void> = [];
    addEventListener(_type: string, cb: () => void) {
        this.listeners.push(cb);
    }
    async play() {
        this.plays++;
        this.paused = false;
    }
    /** 模拟换地址后元数据就绪 */
    loaded() {
        this.currentTime = 0;
        this.listeners.splice(0).forEach((cb) => cb());
    }
}

describe('reloadAt', () => {
    it('换成代理地址：恢复位置与播放意图', () => {
        const audio = new FakeAudio();
        reloadAt(audio as unknown as HTMLAudioElement, 'http://127.0.0.1:1/?url=a', () => true);
        assert.equal(audio.src, 'http://127.0.0.1:1/?url=a');
        assert.equal(audio.plays, 1);
        audio.loaded();
        assert.equal(audio.currentTime, 42);
    });

    it('暂停中：只换地址不播放', () => {
        const audio = new FakeAudio();
        audio.paused = true;
        reloadAt(audio as unknown as HTMLAudioElement, 'proxy', () => true);
        assert.equal(audio.plays, 0);
    });

    it('元数据就绪前已换曲：过期的重载不改新音源的位置', () => {
        const audio = new FakeAudio();
        let current = true;
        reloadAt(audio as unknown as HTMLAudioElement, 'proxy', () => current);
        current = false;
        audio.loaded();
        assert.equal(audio.currentTime, 0);
    });
});
