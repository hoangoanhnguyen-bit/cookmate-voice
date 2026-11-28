import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cooking, formatTime } from './cooking.mjs';
import { loadAssets } from './assets.mjs';
import { createWorker } from './worker.mjs';

const assets = await loadAssets();
const recipe = JSON.parse(assets['/recipe.json']);

test('hands-free step commands stay in order and repeat without advancing', () => {
  const meal = cooking(recipe.steps);
  assert.equal(meal.execute({ action: 'repeat' }).stepNumber, 1);
  assert.equal(meal.execute({ action: 'preview' }).preview.title, 'Heat the oil');
  assert.equal(meal.execute({ action: 'preview', step: 4 }).preview.title, 'Scramble the eggs');
  assert.equal(meal.snapshot().index, 0);
  assert.equal(meal.execute({ action: 'next' }).title, 'Heat the oil');
  assert.equal(meal.execute({ action: 'repeat' }).stepNumber, 2);
  assert.equal(meal.execute({ action: 'previous' }).stepNumber, 1);
  assert.ok(meal.execute({ action: 'jump', step: 0 }).error);
  assert.equal(meal.execute({ action: 'jump', step: recipe.steps.length }).recipeComplete, false);
  assert.equal(meal.execute({ action: 'preview' }).message, 'This is the last step.');
  assert.equal(meal.execute({ action: 'next' }).recipeComplete, true);
  assert.equal(meal.execute({ action: 'previous' }).recipeComplete, false);
});

test('timers use step defaults and expire independently of recipe navigation', () => {
  let now = 20000;
  const meal = cooking(recipe.steps, () => now);
  assert.ok(meal.execute({ action: 'start_timer' }).error);
  meal.execute({ action: 'next' });
  assert.equal(meal.execute({ action: 'start_timer' }).timerRemainingSeconds, 60);
  assert.ok(meal.execute({ action: 'start_timer', seconds: 3 }).error);
  now += 12000;
  assert.equal(meal.execute({ action: 'next' }).timerRemainingSeconds, 48);
  now += 50000;
  assert.equal(meal.snapshot().remaining, 0);
  assert.equal(meal.execute({ action: 'start_timer', seconds: 3 }).timerRemainingSeconds, 3);
  assert.equal(meal.execute({ action: 'replace_timer', seconds: 16 }).timerRemainingSeconds, 16);
  assert.equal(meal.execute({ action: 'cancel_timer' }).timerRemainingSeconds, null);
  assert.equal(formatTime(65), '1:05');
});

test('session endpoint requires a passcode and grants only an ephemeral credential', async (t) => {
  const worker = createWorker(assets);
  const env = { OPENAI_API_KEY: 'server-only-test-key', CHEF_PASSCODE: 'demo' };
  const url = 'https://cookmate.example/api/session';
  const start = (passcode, origin = new URL(url).origin) => worker.fetch(new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ passcode, provider: 'openai' }),
  }), env);
  const upstream = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.openai.com/v1/realtime/client_secrets');
    assert.equal(options.headers.Authorization, 'Bearer ' + env.OPENAI_API_KEY);
    const { session, expires_after: expiresAfter } = JSON.parse(options.body);
    assert.equal(expiresAfter.seconds, 60);
    assert.match(session.instructions, /Easy Egg Fried Rice/);
    assert.equal(session.tools[0].name, 'cooking_control');
    assert.equal(session.audio.input.turn_detection.type, 'semantic_vad');
    assert.equal(session.audio.input.turn_detection.interrupt_response, true);
    assert.equal(session.audio.input.noise_reduction.type, 'far_field');
    return Response.json({ value: 'ephemeral-test-token' });
  });

  assert.equal((await start('incorrect')).status, 401);
  assert.equal((await start('demo', 'https://other.example')).status, 403);
  assert.equal(upstream.mock.callCount(), 0);
  assert.deepEqual(await (await start('demo')).json(), {
    token: 'ephemeral-test-token',
    url: 'https://api.openai.com/v1/realtime/calls',
  });
  assert.equal(upstream.mock.callCount(), 1);
  assert.equal((await worker.fetch(new Request('https://cookmate.example/.env.local'), env)).status, 404);
});

test('entry point and browser assets are served without provider credentials', async () => {
  const worker = createWorker(assets);
  const origin = 'https://cookmate.example';
  for (const path of ['/', '/recipes/fried-rice', '/style.css', '/app.mjs', '/realtime.mjs', '/cooking.mjs', '/recipe.json']) {
    assert.equal((await worker.fetch(new Request(origin + path))).status, 200, path);
  }
  const config = await worker.fetch(new Request(origin + '/api/config'));
  assert.deepEqual(await config.json(), { openai: false, inworld: false });
});
