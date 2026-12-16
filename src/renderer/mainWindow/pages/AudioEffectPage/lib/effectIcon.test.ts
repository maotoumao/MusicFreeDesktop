/**
 * 音效图标映射：认识的内置音效各有图标；音效包里同名的、不认识的、原型上的键都落到通用图标；「无」单独一个
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { effectIconOf } from './effectIcon';

describe('effectIconOf', () => {
    it('内置音效按 nameKey 取各自的图标，彼此不重复', () => {
        const keys = [
            'bassBoost',
            'vocalBoost',
            'clarity',
            'wideStereo',
            'crossfeed',
            'nightMode',
            'concert',
            'studio',
            'ktv',
            'hall',
            'surround',
        ];
        const icons = keys.map((name) => effectIconOf({ name }));
        assert.equal(new Set(icons).size, keys.length);
        assert.ok(!icons.includes(effectIconOf({ name: 'unknownFuture' })));
        assert.ok(!icons.includes(effectIconOf(null)));
    });

    it('音效包里的预设即使同名也用通用图标', () => {
        assert.equal(
            effectIconOf({ name: 'ktv', packId: 'p1' }),
            effectIconOf({ name: 'whatever' }),
        );
    });

    it('原型上的键不当成认识的内置音效', () => {
        assert.equal(effectIconOf({ name: 'constructor' }), effectIconOf({ name: 'whatever' }));
        assert.equal(effectIconOf({ name: '__proto__' }), effectIconOf({ name: 'whatever' }));
    });

    it('「无」与通用图标不同', () => {
        assert.notEqual(effectIconOf(null), effectIconOf({ name: 'whatever' }));
    });
});
