import { stripTypeScriptTypes } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
const source = await readFile(new URL('./src/dashboard.ts', import.meta.url), 'utf8');
await writeFile(new URL('./dashboard.js', import.meta.url), stripTypeScriptTypes(source, { mode: 'strip' }));
