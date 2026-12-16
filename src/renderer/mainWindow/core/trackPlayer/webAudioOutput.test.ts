/**
 * WebAudioOutput 首次接入的顺序（故障注入）：出口建不起来时不接管 <audio>；接管后先接干声直连
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { WebAudioOutput } from './webAudioOutput';

interface IFakeOptions {
    /** Chromium 110+：有 AudioContext.setSinkId */
    supportsSink: boolean;
    failStreamDestination?: boolean;
}

const log: string[] = [];

function installFakes(opts: IFakeOptions) {
    log.length = 0;
    class FakeNode {
        connect(node: { name: string }) {
            log.push(`connect:${(this as unknown as { name: string }).name}->${node.name}`);
        }
    }
    class FakeContext {
        destination = Object.assign(new FakeNode(), { name: 'destination' });
        createMediaStreamDestination() {
            if (opts.failStreamDestination) throw new Error('injected');
            return Object.assign(new FakeNode(), { name: 'stream', stream: {} });
        }
        createMediaElementSource() {
            log.push('createMediaElementSource');
            return Object.assign(new FakeNode(), { name: 'source' });
        }
        async close() {
            log.push('close');
        }
    }
    if (opts.supportsSink) {
        (FakeContext.prototype as unknown as { setSinkId: unknown }).setSinkId = async () => {};
    }
    class FakeAudio {
        paused = true;
        srcObject: unknown = null;
        async play() {
            this.paused = false;
        }
        pause() {
            this.paused = true;
        }
        async setSinkId(id: string) {
            log.push(`sink:${id}`);
            if (id === 'gone') throw new Error('NotFoundError');
        }
        addEventListener() {}
    }
    Object.assign(globalThis, { AudioContext: FakeContext, Audio: FakeAudio });
    return new FakeAudio() as unknown as HTMLAudioElement;
}

describe('WebAudioOutput.attach', () => {
    it('Electron 22 流出口建不起来：不接管 <audio>、关掉 context，下次还能再试', () => {
        const audio = installFakes({ supportsSink: false, failStreamDestination: true });
        const output = new WebAudioOutput(audio);
        assert.throws(() => output.attach());
        assert.equal(log.includes('createMediaElementSource'), false);
        assert.ok(log.includes('close'));
        assert.equal(output.isAttached, false);
    });

    it('接管后第一条连接是干声直通 source → 出口', () => {
        const audio = installFakes({ supportsSink: false });
        const output = new WebAudioOutput(audio);
        output.attach();
        assert.deepEqual(log, ['createMediaElementSource', 'connect:source->stream']);
        assert.equal(output.isAttached, true);
    });

    it('Chromium 110+：直通到 context.destination；销毁时通知音效模块', () => {
        const audio = installFakes({ supportsSink: true });
        const output = new WebAudioOutput(audio);
        let disposed = 0;
        output.onDispose(() => disposed++);
        output.attach();
        assert.deepEqual(log, ['createMediaElementSource', 'connect:source->destination']);
        output.dispose();
        assert.equal(disposed, 1);
        assert.equal(output.isAttached, false);
    });
});

describe('WebAudioOutput.setSinkId（Electron 22 流出口）', () => {
    it('切到不可用的设备失败：抛错，并立即退回系统默认（Chromium 108 失败后会一直无声）', async () => {
        const audio = installFakes({ supportsSink: false });
        const output = new WebAudioOutput(audio);
        output.attach();
        await new Promise((r) => setTimeout(r, 0));
        log.length = 0;
        await assert.rejects(output.setSinkId('gone'));
        assert.deepEqual(log, ['sink:gone', 'sink:']);
        // 退回默认已生效：再选「系统默认」不重复设置
        log.length = 0;
        await output.setSinkId('');
        assert.deepEqual(log, []);
    });
});
