import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { KARAOKE_PROGRESS_VAR, KaraokePainter } from './painter';

/** 只实现绘制器用到的那部分 DOM 接口，并记录每次写入 */
class FakeElement {
    dataset: Record<string, string>;
    writes: string[] = [];
    classes = new Set<string>();
    style = {
        setProperty: (name: string, value: string) => {
            assert.equal(name, KARAOKE_PROGRESS_VAR);
            this.writes.push(value);
        },
    };
    classList = {
        toggle: (name: string, on: boolean) => {
            if (on) this.classes.add(name);
            else this.classes.delete(name);
        },
        remove: (name: string) => {
            this.classes.delete(name);
        },
    };

    constructor(dataset: Record<string, string>) {
        this.dataset = dataset;
    }

    get progress() {
        return this.writes[this.writes.length - 1];
    }
}

const segment = (time: unknown, end: unknown) =>
    new FakeElement({ karaokeTime: String(time), karaokeEnd: String(end) });
const range = (start: unknown, end: unknown) =>
    new FakeElement({ karaokeRangeStart: String(start), karaokeRangeEnd: String(end) });

function rootOf(segments: FakeElement[], ranges: FakeElement[] = []) {
    return {
        querySelectorAll: (selector: string) => (selector.includes('range') ? ranges : segments),
    } as unknown as ParentNode;
}

describe('KaraokePainter', () => {
    it('writes each segment progress and marks sung / current / unsung', () => {
        const els = [segment(1, 2), segment(2, 4), segment(4, 5)];
        const painter = new KaraokePainter();
        painter.bind(rootOf(els));
        painter.paint(3);
        assert.deepEqual(
            els.map((el) => el.progress),
            ['1', '0.5', '0'],
        );
    });

    it('only touches segments whose progress changed', () => {
        const els = [segment(1, 2), segment(2, 4), segment(4, 5)];
        const painter = new KaraokePainter();
        painter.bind(rootOf(els));
        painter.paint(3);
        painter.paint(3.2);
        painter.paint(3.2);
        assert.deepEqual(
            els.map((el) => el.writes.length),
            [1, 2, 1],
        );
        assert.equal(els[1].progress, '0.6');
    });

    it('repaints everything after rebinding', () => {
        const els = [segment(1, 2)];
        const painter = new KaraokePainter();
        painter.bind(rootOf(els));
        painter.paint(5);
        painter.bind(rootOf(els));
        painter.paint(5);
        assert.deepEqual(els[0].writes, ['1', '1']);
    });

    it('goes back when the position moves backwards', () => {
        const els = [segment(1, 2)];
        const painter = new KaraokePainter();
        painter.bind(rootOf(els));
        painter.paint(5);
        painter.paint(0);
        assert.equal(els[0].progress, '0');
    });

    it('never writes NaN for broken timing or an unknown position', () => {
        const els = [segment('oops', 'nope'), segment(3, 1), segment(2, 'Infinity')];
        const painter = new KaraokePainter();
        painter.bind(rootOf(els));
        for (const position of [NaN, -1, 2.5, 1e9]) {
            painter.paint(position);
        }
        for (const el of els) {
            for (const value of el.writes) {
                assert.ok(Number.isFinite(Number(value)), `wrote ${value}`);
            }
        }
        // 位置未知时全部按未唱处理
        painter.bind(rootOf(els));
        painter.paint(NaN);
        assert.deepEqual(
            els.map((el) => el.progress),
            ['0', '0', '0'],
        );
    });

    it('toggles is-active on ranges by their own time', () => {
        const bg = range(10, 12);
        const open = range(20, 'Infinity');
        const painter = new KaraokePainter();
        painter.bind(rootOf([], [bg, open]));

        painter.paint(9);
        assert.equal(bg.classes.has('is-active'), false);
        painter.paint(10);
        assert.equal(bg.classes.has('is-active'), true);
        painter.paint(12);
        assert.equal(bg.classes.has('is-active'), false);
        painter.paint(1e6);
        assert.equal(open.classes.has('is-active'), true);
    });

    it('clears the active state of ranges it stops tracking', () => {
        const bg = range(10, 12);
        const painter = new KaraokePainter();
        painter.bind(rootOf([], [bg]));
        painter.paint(11);
        assert.equal(bg.classes.has('is-active'), true);

        painter.bind(rootOf([]));
        assert.equal(bg.classes.has('is-active'), false);
        assert.equal(painter.isEmpty, true);
    });

    it('is empty until something is bound', () => {
        const painter = new KaraokePainter();
        assert.equal(painter.isEmpty, true);
        painter.paint(1);
        painter.bind(rootOf([segment(1, 2)]));
        assert.equal(painter.isEmpty, false);
        painter.bind(null);
        assert.equal(painter.isEmpty, true);
    });
});
