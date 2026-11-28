import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { loadAssets } from './assets.mjs';

const root = import.meta.url;
const [source, assets] = await Promise.all([
  readFile(new URL('worker.mjs', root), 'utf8'),
  loadAssets(),
]);
const code = source + '\nexport default createWorker(' + JSON.stringify(assets) + ');\n';
const artifact = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
if (typeof artifact.default?.fetch !== 'function') throw new Error('Invalid Worker build.');
await mkdir(new URL('dist/server/', root), { recursive: true });
await writeFile(new URL('dist/server/index.js', root), code);
