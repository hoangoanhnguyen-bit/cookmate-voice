const encoder = new TextEncoder();
const MAX_BODY_BYTES = 32 * 1024;
const OPENAI_BASE = 'https://api.openai.com/v1/realtime';
const INWORLD_BASE = 'https://api.inworld.ai/v1/realtime';
const contentTypes = {
  '/': 'text/html; charset=utf-8',
  '/app.mjs': 'text/javascript; charset=utf-8',
  '/realtime.mjs': 'text/javascript; charset=utf-8',
  '/cooking.mjs': 'text/javascript; charset=utf-8',
  '/style.css': 'text/css; charset=utf-8',
  '/recipe.json': 'application/json; charset=utf-8',
};

const control = {
  type: 'function',
  name: 'cooking_control',
  description: 'Act on cooking intent expressed in any words. Read or change the current step, preview steps without moving, and manage the visible countdown.',
  parameters: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['current', 'next', 'previous', 'repeat', 'jump', 'preview', 'start_timer', 'replace_timer', 'timer_status', 'cancel_timer', 'end'],
      },
      step: { type: 'integer', description: 'One-based step number for jump or preview. Omit for a preview of the following step.' },
      seconds: { type: 'integer', description: 'Requested full timer duration in seconds. Convert spoken amounts such as half a minute to 30. For start_timer, omit to use the current step’s suggested timer.' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
}

async function readBody(request) {
  if (!request.body || !request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new TypeError('Expected a JSON request.');
  }
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new RangeError('Request is too large.');
    }
    text += decoder.decode(value, { stream: true });
  }
  const body = JSON.parse(text + decoder.decode());
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new TypeError('Expected a JSON object.');
  return body;
}

async function matchesPasscode(given, expected) {
  if (typeof given !== 'string' || given.length > 256) return false;
  const [a, b] = await Promise.all([given, expected].map(async (value) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))),
  ));
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function openAI(env, instructions) {
  if (!env.OPENAI_API_KEY) return json({ error: 'OpenAI voice is not configured.' }, 503);
  const upstream = await fetch(OPENAI_BASE + '/client_secrets', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expires_after: { anchor: 'created_at', seconds: 60 },
      session: {
        type: 'realtime',
        model: env.OPENAI_REALTIME_MODEL || 'gpt-realtime-2.1',
        reasoning: { effort: 'minimal' },
        tracing: null,
        instructions,
        tools: [control],
        max_output_tokens: 512,
        audio: {
          input: {
            noise_reduction: { type: 'far_field' },
            transcription: { model: 'gpt-realtime-whisper', delay: 'low', language: 'en' },
            turn_detection: { type: 'semantic_vad', eagerness: 'medium', create_response: true, interrupt_response: true },
          },
          output: { voice: 'marin' },
        },
      },
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!upstream.ok) return json({ error: 'OpenAI could not start the voice session (' + upstream.status + ').' }, 502);
  const { value } = await upstream.json();
  if (typeof value !== 'string' || !value) return json({ error: 'OpenAI returned an incomplete session.' }, 502);
  return json({ token: value, url: OPENAI_BASE + '/calls' });
}

async function inworld(env, instructions, recipe, sdp) {
  if (!env.INWORLD_API_KEY) return json({ error: 'Inworld voice is not configured.' }, 503);
  const headers = { Authorization: 'Basic ' + env.INWORLD_API_KEY };
  if (sdp === undefined) {
    const response = await fetch(INWORLD_BASE + '/ice-servers', { headers, signal: AbortSignal.timeout(8000) });
    if (!response.ok) return json({ error: 'Inworld could not prepare the connection (' + response.status + ').' }, 502);
    const { ice_servers: iceServers } = await response.json();
    return json({ iceServers: Array.isArray(iceServers) ? iceServers : [] });
  }
  if (typeof sdp !== 'string' || sdp.length > 28000 || !sdp.startsWith('v=0')) {
    return json({ error: 'Invalid WebRTC offer.' }, 400);
  }
  const response = await fetch(INWORLD_BASE + '/calls', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sdp,
      session: {
        type: 'realtime',
        instructions,
        tools: [control],
        output_modalities: ['audio', 'text'],
        max_output_tokens: 384,
        audio: {
          input: {
            transcription: { model: 'inworld/inworld-stt-1' },
            turn_detection: { type: 'semantic_vad', eagerness: 'medium', create_response: true, interrupt_response: true },
          },
          output: { voice: 'Clive', model: 'inworld-tts-2-flash' },
        },
        providerData: { auto_tool_response: false, memory: { enabled: false }, backchannel: { enabled: false } },
      },
    }),
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) return json({ error: 'Inworld could not start the voice session (' + response.status + ').' }, 502);
  const { sdp: answer } = await response.json();
  if (typeof answer !== 'string' || !answer.startsWith('v=0')) {
    return json({ error: 'Inworld returned an incomplete session.' }, 502);
  }
  return json({ sdp: answer, openingLine: 'Let’s cook ' + recipe.name + '. Step one. ' + recipe.steps[0].instruction + ' Say next when you’re ready.' });
}

export function createWorker(assets) {
  const recipe = JSON.parse(assets['/recipe.json']);
  const instructions = assets['/chef.txt'].trim() + '\n\nRecipe data:\n' + JSON.stringify(recipe);
  return {
    async fetch(request, env = {}) {
      const url = new URL(request.url);
      const path = url.pathname === '/recipes/' + recipe.id ? '/' : url.pathname;
      if (request.method === 'GET' && path === '/api/config') {
        return json({
          openai: !!(env.CHEF_PASSCODE && env.OPENAI_API_KEY),
          inworld: !!(env.CHEF_PASSCODE && env.INWORLD_API_KEY),
        });
      }
      if (request.method === 'POST' && path === '/api/session') {
        if (request.headers.has('origin') && request.headers.get('origin') !== url.origin) {
          return json({ error: 'Invalid request origin.' }, 403);
        }
        if (!env.CHEF_PASSCODE) return json({ error: 'Set CHEF_PASSCODE on the server to enable AI voice.' }, 503);
        let body;
        try {
          body = await readBody(request);
        } catch (error) {
          return json({ error: 'Invalid session request.' }, error instanceof RangeError ? 413 : 400);
        }
        if (!await matchesPasscode(body.passcode, env.CHEF_PASSCODE)) {
          return json({ error: 'That access code didn’t match.' }, 401);
        }
        try {
          if (body.provider === 'openai') return await openAI(env, instructions);
          if (body.provider === 'inworld') return await inworld(env, instructions, recipe, body.sdp);
          return json({ error: 'Choose a supported voice provider.' }, 400);
        } catch {
          return json({ error: 'Couldn’t reach the voice provider. Try again or use the recipe guide.' }, 502);
        }
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') return json({ error: 'Method not allowed.' }, 405);
      if (!Object.hasOwn(contentTypes, path)) return new Response('Not found', { status: 404 });
      return new Response(request.method === 'HEAD' ? null : assets[path], {
        headers: {
          'content-type': contentTypes[path],
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'referrer-policy': 'strict-origin-when-cross-origin',
        },
      });
    },
  };
}
