/**
 * 音源规整：响度元数据校验（边界、getter、原型链、__proto__）、只构造协议字段、userAgent 优先级、
 * quality 校验、maxAge 的 Infinity，以及内嵌 source[q] 的规整
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    legacyCacheControlToMaxAge,
    normalizeEmbeddedSources,
    normalizeMediaSource,
    omitInvalidLoudness,
} from './mediaSource';

describe('omitInvalidLoudness', () => {
    it('keeps loudness within −70..0 inclusive', () => {
        for (const loudness of [-70, -14.2, 0]) {
            assert.deepEqual(omitInvalidLoudness({ loudness }), { loudness });
        }
    });

    it('drops loudness outside the range or not a finite number', () => {
        for (const loudness of [-70.01, 0.01, NaN, Infinity, -Infinity, '-9', null]) {
            assert.deepEqual(omitInvalidLoudness({ url: 'u', loudness }), { url: 'u' });
        }
    });

    it('keeps peak within −60..+6 inclusive (0 is full scale, not unknown)', () => {
        for (const peak of [-60, -0.3, 0, 6]) {
            assert.deepEqual(omitInvalidLoudness({ peak }), { peak });
        }
    });

    it('drops peak outside the range or not a finite number', () => {
        for (const peak of [-60.01, 6.01, NaN, Infinity, '0', undefined]) {
            assert.deepEqual(omitInvalidLoudness({ url: 'u', peak }), { url: 'u' });
        }
    });

    it('judges the two fields independently', () => {
        assert.deepEqual(omitInvalidLoudness({ loudness: 3, peak: -1 }), { peak: -1 });
        assert.deepEqual(omitInvalidLoudness({ loudness: -9, peak: 7 }), { loudness: -9 });
    });

    it('returns the same object when nothing needs removing', () => {
        const source = { url: 'u', loudness: -9 };
        assert.equal(omitInvalidLoudness(source), source);
    });

    it('treats a getter as invalid without calling it, even if it would change value', () => {
        let reads = 0;
        const source = {
            url: 'u',
            get loudness() {
                reads++;
                return reads === 1 ? -9 : 99;
            },
        };
        assert.deepEqual(omitInvalidLoudness(source), { url: 'u' });
        assert.equal(reads, 0);
    });

    it('does not call a throwing getter', () => {
        const source = Object.defineProperty({ url: 'u' }, 'peak', {
            get() {
                throw new Error('boom');
            },
            enumerable: true,
        });
        assert.deepEqual(omitInvalidLoudness(source), { url: 'u' });
    });

    it('ignores values on the prototype chain', () => {
        const source = Object.create({ loudness: -9, peak: -1 });
        source.url = 'u';
        const out = omitInvalidLoudness(source);
        assert.equal(Object.getOwnPropertyDescriptor(out, 'loudness'), undefined);
        assert.equal(Object.getOwnPropertyDescriptor(out, 'peak'), undefined);
        assert.deepEqual(normalizeMediaSource(source, 'standard'), {
            url: 'u',
            quality: 'standard',
        });
    });

    it('copies an own __proto__ key without touching the prototype', () => {
        const source = JSON.parse('{"url":"u","loudness":5,"__proto__":{"polluted":true}}');
        const out = omitInvalidLoudness(source) as Record<string, unknown>;
        assert.equal(Object.getPrototypeOf(out), Object.prototype);
        assert.equal(out.polluted, undefined);
        assert.deepEqual(Object.getOwnPropertyDescriptor(out, '__proto__')?.value, {
            polluted: true,
        });
        assert.equal('loudness' in out, false);
    });
});

describe('normalizeMediaSource', () => {
    it('returns null without a usable url', () => {
        for (const raw of [
            null,
            undefined,
            'https://a',
            {},
            { url: '' },
            { url: '   ' },
            { url: 1 },
        ]) {
            assert.equal(normalizeMediaSource(raw, 'standard'), null);
        }
    });

    it('builds only the protocol fields', () => {
        const result = normalizeMediaSource(
            {
                url: ' https://a/1.mp3 ',
                headers: { Referer: 'r', bad: 1 },
                quality: 'high',
                size: 1234,
                maxAge: 60,
                loudness: -9.4,
                peak: -0.3,
                extra: 'x',
                fn: () => 1,
            },
            'standard',
        );
        assert.deepEqual(result, {
            url: 'https://a/1.mp3',
            headers: { Referer: 'r' },
            quality: 'high',
            size: 1234,
            maxAge: 60,
            loudness: -9.4,
            peak: -0.3,
        });
    });

    it('is safe to structuredClone and JSON-serialize even if the plugin object is not', () => {
        const raw: Record<string, unknown> = { url: 'u', headers: { a: 'b' }, toString: () => '' };
        raw.self = raw;
        (raw.headers as Record<string, unknown>).fn = () => 1;
        const result = normalizeMediaSource(raw, 'low');
        assert.deepEqual(structuredClone(result), {
            url: 'u',
            headers: { a: 'b' },
            quality: 'low',
        });
        assert.deepEqual(JSON.parse(JSON.stringify(result)), structuredClone(result));
    });

    it('falls back to the requested quality when quality is not one of the four', () => {
        for (const quality of [undefined, 'lossless', { a: 1 }, 1]) {
            assert.equal(normalizeMediaSource({ url: 'u', quality }, 'super')?.quality, 'super');
        }
    });

    it('records maxAge Infinity as -1 and drops non-number maxAge / size', () => {
        assert.equal(normalizeMediaSource({ url: 'u', maxAge: Infinity }, 'low')?.maxAge, -1);
        const out = normalizeMediaSource({ url: 'u', maxAge: '60', size: NaN }, 'low');
        assert.deepEqual(out, { url: 'u', quality: 'low' });
    });

    it('keeps the plugin-supplied userAgent when headers have none', () => {
        const result = normalizeMediaSource({ url: 'u', userAgent: 'UA-plugin' }, 'standard');
        assert.equal(result?.userAgent, 'UA-plugin');
    });

    it('lets the User-Agent header win over userAgent, case-insensitively', () => {
        for (const key of ['user-agent', 'User-Agent', 'USER-AGENT']) {
            const result = normalizeMediaSource(
                { url: 'u', headers: { [key]: 'UA-header' }, userAgent: 'UA-plugin' },
                'standard',
            );
            assert.equal(result?.userAgent, 'UA-header');
            assert.deepEqual(result?.headers, { [key]: 'UA-header' });
        }
    });

    it('does not apply userAgent when the header key exists but is empty', () => {
        const result = normalizeMediaSource(
            { url: 'u', headers: { 'user-agent': '' }, userAgent: 'UA-plugin' },
            'standard',
        );
        assert.equal(result && 'userAgent' in result, false);
    });

    it('drops a non-string or empty userAgent', () => {
        assert.equal(
            'userAgent' in normalizeMediaSource({ url: 'u', userAgent: 1 }, 'low')!,
            false,
        );
        assert.equal(
            'userAgent' in normalizeMediaSource({ url: 'u', userAgent: '' }, 'low')!,
            false,
        );
    });
});

describe('legacyCacheControlToMaxAge', () => {
    it('maps cache → permanent, no-store → 0, others → default', () => {
        assert.equal(legacyCacheControlToMaxAge('cache'), -1);
        assert.equal(legacyCacheControlToMaxAge('no-store'), 0);
        assert.equal(legacyCacheControlToMaxAge('no-cache'), undefined);
        assert.equal(legacyCacheControlToMaxAge(undefined), undefined);
    });
});

describe('normalizeEmbeddedSources', () => {
    it('cleans the four quality slots and keeps other keys untouched', () => {
        const item = {
            id: '1',
            source: {
                standard: { url: 'a', loudness: -9.6, peak: 9 },
                super: { url: 'b', loudness: NaN, peak: -0.3, maxAge: Infinity },
                high: 'not-an-object',
                channel: { loudness: 99 },
            },
        };
        normalizeEmbeddedSources(item);
        assert.deepEqual(item.source, {
            standard: { url: 'a', loudness: -9.6 },
            super: { url: 'b', peak: -0.3, maxAge: -1 },
            high: 'not-an-object',
            channel: { loudness: 99 },
        });
    });

    it('leaves source alone when nothing needs changing', () => {
        const source = { low: { url: 'a', loudness: -9 }, channel: 'x' };
        const item = { id: '1', source };
        normalizeEmbeddedSources(item);
        assert.equal(item.source, source);
    });

    it('does not read accessor slots', () => {
        let reads = 0;
        const source = {
            get standard() {
                reads++;
                return { url: 'a', loudness: 5 };
            },
            low: { url: 'b', loudness: 5 },
        };
        const item = { id: '1', source };
        normalizeEmbeddedSources(item);
        assert.equal(reads, 0);
        assert.deepEqual(Object.getOwnPropertyDescriptor(item.source, 'low')?.value, { url: 'b' });
        assert.equal(
            typeof Object.getOwnPropertyDescriptor(item.source, 'standard')?.get,
            'function',
        );
    });

    it('ignores items without an own source object', () => {
        assert.deepEqual(normalizeEmbeddedSources({ id: '1' }), { id: '1' });
        assert.equal(normalizeEmbeddedSources(null), null);
    });
});
