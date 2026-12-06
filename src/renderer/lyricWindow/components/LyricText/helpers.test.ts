import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dimColor, resolveDoubleLineSlot, type IDoubleLineSlot } from './helpers';

/** 依次喂入（当前句行号, 下一句行号），返回每一步当前句是否在上行 */
function play(steps: Array<[number | undefined, number | undefined]>): boolean[] {
    let slot: IDoubleLineSlot | null = null;
    return steps.map(([index, nextIndex]) => {
        slot = resolveDoubleLineSlot(slot, index, nextIndex);
        return slot.currentOnTop;
    });
}

describe('resolveDoubleLineSlot', () => {
    it('matches index parity for plain lyrics, including the lead-in and seeks', () => {
        const steps: Array<[number | undefined, number | undefined]> = [
            [undefined, 0],
            [0, 1],
            [1, 2],
            [2, 3],
            [3, 4],
            // 跳到后面，再跳回前面
            [9, 10],
            [10, 11],
            [4, 5],
            [5, undefined],
        ];
        assert.deepEqual(
            play(steps),
            steps.map(([index]) => (index ?? 0) % 2 === 0),
        );
    });

    it('keeps alternating when background lines sit between main lines', () => {
        // 行号：0 主、1 背景、2 主、3 主、4 背景、5 背景、6 主
        const result = play([
            [0, 2],
            [2, 3],
            [3, 6],
            [6, undefined],
        ]);
        assert.deepEqual(result, [true, false, true, false]);
    });

    it('does not flip when the same line is reported again', () => {
        assert.deepEqual(
            play([
                [0, 2],
                [2, 3],
                [2, 3],
                [2, 3],
            ]),
            [true, false, false, false],
        );
    });

    it('puts the current text on top when there is no current line', () => {
        assert.deepEqual(play([[undefined, undefined]]), [true]);
        // 换歌：先回到没有当前句，再从头按行号奇偶开始
        assert.deepEqual(
            play([
                [0, 2],
                [2, 3],
                [undefined, 1],
                [1, 2],
            ]),
            [true, false, true, false],
        );
    });
});

describe('dimColor', () => {
    it('appends alpha to 6-digit and 3-digit hex colors', () => {
        assert.equal(dimColor('#ffffff', 0.4), '#ffffff66');
        assert.equal(dimColor('#F5C542', 1), '#F5C542ff');
        assert.equal(dimColor('#abc', 0), '#aabbcc00');
    });

    it('clamps alpha', () => {
        assert.equal(dimColor('#000000', 2), '#000000ff');
        assert.equal(dimColor('#000000', -1), '#00000000');
    });

    it('returns other notations unchanged', () => {
        assert.equal(dimColor('rgb(1, 2, 3)', 0.4), 'rgb(1, 2, 3)');
        assert.equal(dimColor('red', 0.4), 'red');
        assert.equal(dimColor('#ffffff80', 0.4), '#ffffff80');
        assert.equal(dimColor(undefined as any, 0.4), undefined);
    });
});
