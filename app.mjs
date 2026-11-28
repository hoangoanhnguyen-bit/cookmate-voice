import { realtime } from './realtime.mjs';
import { cooking, formatTime } from './cooking.mjs';

const byId = (id) => document.getElementById(id);
const [recipe, config] = await Promise.all([
  fetch('/recipe.json').then((response) => response.json()),
  fetch('/api/config').then((response) => response.json()).catch(() => ({})),
]);

const model = cooking(recipe.steps);
const audio = byId('audio');
const providers = { openai: 'OpenAI', inworld: 'Inworld' };
const allowed = Object.keys(providers).filter((key) => config[key]);
const labels = {
  connecting: 'Connecting voice…',
  ready: 'Listening for you',
  you: 'Hearing you…',
  thinking: 'Chef is thinking…',
  tutor: 'Chef is speaking',
  guide: 'Spoken recipe guide',
};
let connection;
let guide = false;
let mic = false;
let muted = false;
let ending = false;
let sessionTimeout;
let stopTimeout;
let previousTime = null;
let userCaptionId;
let chefCaptionId;

byId('dish').textContent = recipe.name;
byId('summary').textContent = recipe.prepMinutes + ' min prep · ' + recipe.cookMinutes + ' min cook · Serves ' + recipe.servings;
byId('source').href = recipe.source;
byId('provider').replaceChildren(...allowed.map((key) => new Option(providers[key], key)));
byId('providerLabel').hidden = allowed.length < 2;
byId('voiceUnavailable').hidden = allowed.length > 0;
byId('voicePrivacy').hidden = allowed.length === 0;

for (const [name, items] of [['ingredientList', recipe.ingredients], ['equipmentList', recipe.equipment]]) {
  byId(name).replaceChildren(...items.map((item) => {
    const listItem = document.createElement('li');
    listItem.textContent = item;
    return listItem;
  }));
}
const segments = recipe.steps.map(() => document.createElement('span'));
byId('progress').replaceChildren(...segments);

function showNotice(text = '') {
  byId('notice').hidden = !text;
  byId('notice').textContent = text;
}

function renderSession() {
  const active = !!connection || guide;
  byId('setup').hidden = active || !allowed.length;
  byId('connected').hidden = !active;
  byId('guide').hidden = active;
  byId('chat').hidden = guide;
  byId('mute').hidden = guide || !mic;
  byId('end').textContent = guide ? 'End guide' : 'End voice';
}

function setStatus(state) {
  byId('status').dataset.state = state === 'tutor' ? 'chef' : state;
  byId('statusText').textContent = state === 'ready' && (!mic || muted)
    ? (mic ? 'Microphone muted' : 'Ready for a message')
    : labels[state];
  byId('message').disabled = state === 'connecting' || ending;
  byId('chat').querySelector('button').disabled = state === 'connecting' || ending;
  byId('mute').disabled = state === 'connecting' || ending;
  if (state === 'ready' && ending) stopSession('Voice session ended.');
}

function speak(text) {
  if (!('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const line = new SpeechSynthesisUtterance(text);
  line.lang = 'en';
  line.rate = 0.93;
  speechSynthesis.speak(line);
}

function updateTimer() {
  const { remaining, complete, step } = model.snapshot();
  byId('startTimer').hidden = complete || !step.timerSeconds || remaining > 0;
  byId('timer').hidden = remaining === null;
  byId('timer').dataset.expired = String(remaining === 0);
  byId('timerLabel').textContent = remaining === 0 ? 'Time’s up' : 'Kitchen timer';
  byId('timerTime').textContent = formatTime(remaining ?? 0);
  byId('cancelTimer').textContent = remaining === 0 ? 'Dismiss' : 'Cancel';
  if (remaining === 0 && previousTime > 0) {
    showNotice('Timer done. Check the food when you’re ready.');
    speak('Your timer is done. Check the food when you’re ready.');
  }
  previousTime = remaining;
}

function renderStep() {
  const { index, complete, step, totalSteps } = model.snapshot();
  byId('stepCount').textContent = complete ? 'Recipe complete' : 'Step ' + (index + 1) + ' of ' + totalSteps;
  byId('stepTitle').textContent = complete ? 'Time to eat' : step.title;
  byId('instruction').textContent = complete ? 'Your dish is ready to serve.' : step.instruction;
  byId('previous').disabled = index === 0 && !complete;
  byId('next').disabled = complete;
  byId('next').textContent = index === totalSteps - 1 ? 'Finish recipe' : 'Next step';
  byId('repeat').disabled = complete;
  byId('startTimer').textContent = step.timerSeconds ? 'Start ' + formatTime(step.timerSeconds) + ' timer' : '';
  for (const [number, segment] of segments.entries()) {
    segment.dataset.progress = complete || number < index ? 'done' : number === index ? 'current' : 'upcoming';
  }
  updateTimer();
}

function clearCaptions() {
  userCaptionId = undefined;
  chefCaptionId = undefined;
  byId('youCaption').hidden = true;
  byId('youCaption').textContent = '';
  byId('chefCaption').textContent = 'Your chef will speak first.';
}

function showCaption({ id, speaker, text, final }) {
  const fromCook = speaker === 'you';
  const element = byId(fromCook ? 'youCaption' : 'chefCaption');
  const priorId = fromCook ? userCaptionId : chefCaptionId;
  element.hidden = false;
  element.textContent = !final && id === priorId ? element.textContent + text : text;
  if (fromCook) userCaptionId = id;
  else chefCaptionId = id;
  byId('captions').scrollTop = byId('captions').scrollHeight;
}

function stopSession(message = '') {
  const active = connection;
  connection = undefined;
  active?.stop();
  clearTimeout(sessionTimeout);
  clearTimeout(stopTimeout);
  guide = false;
  ending = false;
  window.speechSynthesis?.cancel();
  clearCaptions();
  renderSession();
  showNotice(message);
}

function execute(args) {
  const result = model.execute(args);
  if (result.ending) {
    ending = true;
    stopTimeout = setTimeout(() => stopSession('Voice session ended.'), 7000);
  }
  renderStep();
  return result;
}

function onScreenControl(args) {
  showNotice();
  const result = execute(args);
  if (result.error) {
    showNotice(result.error);
    return;
  }
  const sayStep = ['next', 'previous', 'repeat'].includes(args.action);
  if (sayStep) {
    const line = result.recipeComplete
      ? 'Recipe complete. Time to eat!'
      : 'Step ' + result.stepNumber + '. ' + result.instruction;
    if (guide) {
      byId('chefCaption').textContent = line;
      speak(line);
    } else if (!connection && args.action === 'repeat') {
      speak(line);
    }
  }
  connection?.updateStep(result, sayStep);
}

async function startVoice(useMic) {
  if (connection || !byId('setup').reportValidity()) return;
  const passcode = byId('passcode').value;
  const provider = byId('provider').value;
  mic = useMic;
  muted = false;
  ending = false;
  byId('mute').textContent = 'Mute mic';
  byId('enableAudio').hidden = true;
  showNotice();
  clearCaptions();
  const session = realtime({
    provider,
    audio,
    onCaption: showCaption,
    onState: setStatus,
    onTool: execute,
    onError: showNotice,
    onAudioBlocked: () => { byId('enableAudio').hidden = false; },
    onDisconnect: () => {
      if (connection === session) stopSession('Voice disconnected. Start it again to continue cooking.');
    },
  });
  connection = session;
  renderSession();
  setStatus('connecting');
  try {
    await session.start(async (signal, sdp) => {
      const response = await fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode, provider, sdp }),
        signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      return data;
    }, { mic: useMic, cookingState: model.snapshot() });
    if (connection === session) {
      sessionTimeout = setTimeout(() => stopSession('The 25-minute voice session ended. You can start it again.'), 25 * 60 * 1000);
    }
  } catch (error) {
    if (connection === session) stopSession(error.message);
  }
}

byId('setup').addEventListener('submit', (event) => {
  event.preventDefault();
  void startVoice(true);
});
byId('startTyped').addEventListener('click', () => void startVoice(false));
byId('enableAudio').addEventListener('click', async () => {
  try {
    await audio.play();
    byId('enableAudio').hidden = true;
  } catch {
    showNotice('The browser blocked audio. You can read the captions.');
  }
});
byId('end').addEventListener('click', () => stopSession());
byId('guide').addEventListener('click', () => {
  guide = true;
  showNotice();
  renderSession();
  setStatus('guide');
  onScreenControl({ action: 'repeat' });
});
byId('mute').addEventListener('click', () => {
  if (!connection) return;
  muted = !muted;
  connection.setMuted(muted);
  byId('mute').textContent = muted ? 'Unmute mic' : 'Mute mic';
  setStatus('ready');
});
byId('chat').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = byId('message');
  const text = input.value.trim();
  if (!text || !connection || ending) return;
  try {
    connection.sendLine(text);
    showCaption({ speaker: 'you', text, final: true });
    input.value = '';
    showNotice();
  } catch (error) {
    showNotice(error.message);
  }
});
for (const [id, action] of [
  ['next', 'next'], ['previous', 'previous'], ['repeat', 'repeat'], ['startTimer', 'start_timer'], ['cancelTimer', 'cancel_timer'],
]) {
  byId(id).addEventListener('click', () => onScreenControl({ action }));
}

setInterval(() => {
  const { remaining } = model.snapshot();
  if (remaining !== previousTime) updateTimer();
}, 250);
window.addEventListener('pagehide', () => stopSession());
renderSession();
renderStep();
