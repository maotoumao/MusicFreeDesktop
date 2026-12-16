import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { format, resolveConfig } from 'prettier';

const desktop = resolve(import.meta.dirname, '../src/common/audioEffect');
const fallback = resolve(import.meta.dirname, '../../MusicFree/src/core/audioEffect/spec');
const mobile = process.argv[2] ?? fallback;
const specs = (dir) => readdirSync(dir).filter((name) => name.endsWith('.ts'));
const files = new Set([...specs(desktop), ...specs(mobile)]);
for (const file of files) {
    const filepath = join(desktop, file);
    const source = join(mobile, file);
    const options = { ...(await resolveConfig(filepath)), filepath };
    const expected = existsSync(source) && (await format(readFileSync(source, 'utf8'), options));
    if (!existsSync(filepath) || readFileSync(filepath, 'utf8') !== expected) {
        console.error(`Spec mismatch: ${file}`);
        process.exitCode = 1;
    }
}
if (!process.exitCode) console.log(`Audio effect specs match (${files.size} files).`);
