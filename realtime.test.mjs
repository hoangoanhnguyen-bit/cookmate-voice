import assert from 'node:assert/strict';
import { test } from 'node:test';
import { realtime } from './realtime.mjs';
import { cooking } from './cooking.mjs';

test('the voice connection forwards unrestricted questions and applies only finished tool calls', async (t) => {
  const originalPeer = globalThis.RTCPeerConnection;
  const events = [];
  const channel = {
    readyState: 'open',
    send: (message) => events.push(JSON.parse(message)),
    close() {},
  };
  globalThis.RTCPeerConnection = class {
    createDataChannel() { return channel; }
    addTransceiver() {}
    createOffer() { return { sdp: 'fake-offer' }; }
    setLocalDescription(offer) { this.localDescription = offer; }
    setRemoteDescription() { channel.onopen(); }
    close() {}
  };
  t.after(() => {
    if (originalPeer) globalThis.RTCPeerConnection = originalPeer;
    else delete globalThis.RTCPeerConnection;
  });
  t.mock.method(globalThis, 'fetch', async () => new Response('fake-answer'));
  const meal = cooking([
    { title: 'Chop', instruction: 'Chop the onions.' },
    { title: 'Cook', instruction: 'Heat the oil.' },
  ]);
  const voice = realtime({
    provider: 'openai',
    audio: {},
    onCaption() {},
    onState() {},
    onError: (message) => assert.fail(message),
    onTool: meal.execute,
  });
  t.after(() => voice.stop());
  await voice.start(async () => ({ token: 'fake-token', url: 'https://example.test' }), { mic: false });
  const receive = (event) => channel.onmessage({ data: JSON.stringify(event) });
  receive({ type: 'response.done', response: { status: 'completed' } });

  for (const question of ['What do you mean by whisking?', 'How much whisking is enough?', 'Is it supposed to have a lot of bubbles?']) {
    voice.sendLine(question);
    assert.equal(events.at(-2).item.content[0].text, question);
    receive({ type: 'response.done', response: { status: 'completed' } });
    assert.equal(meal.snapshot().index, 0);
  }

  const call = { name: 'cooking_control', arguments: '{"action":"next"}', call_id: 'move-one' };
  receive({ type: 'response.function_call_arguments.done', ...call });
  assert.equal(meal.snapshot().index, 0);
  receive({ type: 'response.done', response: { status: 'cancelled' } });
  assert.equal(meal.snapshot().index, 0);

  receive({ type: 'response.function_call_arguments.done', ...call });
  receive({ type: 'response.done', response: { status: 'completed', output: [{ type: 'function_call', ...call }] } });
  assert.equal(meal.snapshot().index, 1);
  assert.equal(JSON.parse(events.at(-2).item.output).title, 'Cook');
  assert.equal(events.at(-1).type, 'response.create');
});
