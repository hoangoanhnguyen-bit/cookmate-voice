import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { loadAssets } from './assets.mjs';
import { createWorker } from './worker.mjs';

const port = Number(process.env.PORT || 3001);
const origin = 'http://localhost:' + port;
const envFile = new URL('./.env.local', import.meta.url);

async function loadEnv() {
  try { return parseEnv(await readFile(envFile, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

createServer(async (incoming, outgoing) => {
  try {
    const init = { method: incoming.method, headers: incoming.headers };
    if (init.method !== 'GET' && init.method !== 'HEAD') {
      init.body = Readable.toWeb(incoming);
      init.duplex = 'half';
    }
    if (!['localhost:' + port, '127.0.0.1:' + port].includes(incoming.headers.host)) {
      outgoing.writeHead(403).end();
      return;
    }
    const request = new Request('http://' + incoming.headers.host + incoming.url, init);
    const [assets, env] = await Promise.all([loadAssets(), loadEnv()]);
    const response = await createWorker(assets).fetch(request, env);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch {
    if (!outgoing.headersSent) outgoing.writeHead(500, { 'content-type': 'text/plain' });
    outgoing.end('Local server error');
  }
}).listen(port, '127.0.0.1', () => console.log('CookMate Voice Chef is ready at ' + origin));
