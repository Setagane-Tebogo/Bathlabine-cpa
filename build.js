import { stripTypeScriptTypes } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
const source = await readFile(new URL('./src/dashboard.ts', import.meta.url), 'utf8');
const output = stripTypeScriptTypes(source, { mode: 'strip' }).replace(/^[\t ]+$/gm, '');
await writeFile(new URL('./dashboard.js', import.meta.url), output);
