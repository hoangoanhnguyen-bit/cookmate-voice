import { readFile } from 'node:fs/promises';

const sourceRoot = import.meta.url;
const files = ['index.html', 'app.mjs', 'realtime.mjs', 'cooking.mjs', 'style.css', 'recipe.json', 'chef.txt'];

export async function loadAssets() {
  return Object.fromEntries(await Promise.all(files.map(async (name) => [
    name === 'index.html' ? '/' : '/' + name,
    await readFile(new URL(name, sourceRoot), 'utf8'),
  ])));
}
