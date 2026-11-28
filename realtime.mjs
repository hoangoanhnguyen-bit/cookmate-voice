const transcriptEvents = new Map([
  ['response.output_audio_transcript.delta', ['tutor', false, 'delta']],
  ['response.output_audio_transcript.done', ['tutor', true, 'transcript']],
  ['response.audio_transcript.delta', ['tutor', false, 'delta']],
  ['response.audio_transcript.done', ['tutor', true, 'transcript']],
  ['conversation.item.input_audio_transcription.delta', ['you', false, 'delta']],
  ['conversation.item.input_audio_transcription.completed', ['you', true, 'transcript']],
]);

const inworldTextEvents = new Map([
  ['response.output_text.delta', ['tutor', false, 'delta']],
  ['response.output_text.done', ['tutor', true, 'text']],
]);

function waitForIce(peer, signal) {
  if (peer.iceGatheringState === 'complete' || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    function finish() {
      clearTimeout(timeout);
      peer.removeEventListener('icegatheringstatechange', changed);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    function changed() {
      if (peer.iceGatheringState === 'complete') finish();
    }
    const timeout = setTimeout(finish, 1200);
    peer.addEventListener('icegatheringstatechange', changed);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export function realtime({ provider, audio, onCaption, onState, onError, onAudioBlocked, onDisconnect, onTool }) {
  const controller = new AbortController();
  const pending = [];
  const toolCalls = new Map();
  let peer;
  let channel;
  let stream;
  let stopped = false;
  let responding = false;
  let playing = false;
  let disconnectTimer;
  const serverSignaling = provider === 'inworld';

  function send(event) {
    if (channel?.readyState !== 'open') throw new Error('The voice connection is closed.');
    channel.send(JSON.stringify(event));
  }

  function respond() {
    responding = true;
    onState('thinking');
    send({ type: 'response.create' });
  }

  function deliverNext() {
    if (responding || playing || !pending.length) return;
    const item = pending.shift();
    send({ type: 'conversation.item.create', item });
    respond();
  }

  function onEvent(event) {
    if (typeof event?.type !== 'string') return;
    const transcript = serverSignaling && event.type.startsWith('response.')
      ? inworldTextEvents.get(event.type)
      : transcriptEvents.get(event.type);
    if (transcript && typeof event[transcript[2]] === 'string') {
      const [speaker, final, field] = transcript;
      const id = event.item_id ?? event.response_id ?? speaker;
      if (speaker === 'tutor' && !final) onState('tutor');
      onCaption({ id, speaker, text: event[field], final });
    }

    switch (event.type) {
      case 'input_audio_buffer.speech_started':
        onState('you');
        break;
      case 'input_audio_buffer.speech_stopped':
        onState('thinking');
        break;
      case 'output_audio_buffer.started':
        playing = true;
        onState('tutor');
        break;
      case 'output_audio_buffer.stopped':
      case 'output_audio_buffer.cleared':
        playing = false;
        if (!responding) onState('ready');
        deliverNext();
        break;
      case 'response.created':
        responding = true;
        break;
      case 'response.function_call_arguments.done':
        if (event.call_id) toolCalls.set(event.call_id, event);
        break;
      case 'response.done': {
        responding = false;
        const status = event.response?.status;
        for (const item of event.response?.output ?? []) {
          if (item.type === 'function_call' && item.call_id && !toolCalls.has(item.call_id)) {
            toolCalls.set(item.call_id, item);
          }
        }
        if (toolCalls.size && (status === 'completed' || status === undefined)) {
          for (const call of toolCalls.values()) {
            let result;
            try {
              result = call.name === 'cooking_control'
                ? onTool(JSON.parse(call.arguments))
                : { error: 'Unknown cooking tool.' };
            } catch {
              result = { error: 'Invalid cooking command.' };
            }
            send({
              type: 'conversation.item.create',
              item: { type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) },
            });
          }
          toolCalls.clear();
          respond();
          break;
        }
        toolCalls.clear();
        if (!playing) onState('ready');
        if (status === 'failed') onError('The chef couldn’t answer that turn. Try again.');
        deliverNext();
        break;
      }
      case 'error':
        if (event.error?.code === 'token_expired') onDisconnect();
        else onError('The voice service reported an error. Try again or restart voice.');
        break;
    }
  }

  function stop() {
    stopped = true;
    clearTimeout(disconnectTimer);
    controller.abort();
    pending.length = 0;
    channel?.close();
    peer?.close();
    stream?.getTracks().forEach((track) => track.stop());
    audio.srcObject = null;
  }

  return {
    async start(getCredentials, { mic = true, muted = false, cookingState } = {}) {
      try {
        if (mic) {
          if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access needs a secure browser tab. You can type instead.');
          stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true },
          });
        }
        if (stopped) throw new Error('Session ended.');
        const credentials = await getCredentials(controller.signal);
        if (stopped) throw new Error('Session ended.');
        peer = new RTCPeerConnection({ iceServers: credentials.iceServers ?? [] });
        if (stream) {
          const track = stream.getAudioTracks()[0];
          track.enabled = !muted;
          peer.addTrack(track, stream);
        } else {
          peer.addTransceiver('audio', { direction: serverSignaling ? 'sendrecv' : 'recvonly' });
        }

        peer.ontrack = (event) => {
          if (stopped) return;
          audio.srcObject = event.streams[0] || new MediaStream([event.track]);
          audio.play().catch(() => { if (!stopped) onAudioBlocked(); });
        };
        peer.onconnectionstatechange = () => {
          clearTimeout(disconnectTimer);
          if (stopped) return;
          if (peer.connectionState === 'failed') onDisconnect();
          if (peer.connectionState === 'disconnected') disconnectTimer = setTimeout(onDisconnect, 5000);
        };
        channel = peer.createDataChannel('oai-events');
        channel.onmessage = ({ data }) => {
          if (stopped) return;
          let event;
          try { event = JSON.parse(data); } catch { return; }
          onEvent(event);
        };

        const connected = new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('The voice connection timed out.')), 12000);
          channel.onopen = () => { clearTimeout(timeout); resolve(); };
          channel.onclose = () => {
            clearTimeout(timeout);
            reject(new Error('The voice connection closed.'));
            if (!stopped) onDisconnect();
          };
        });
        connected.catch(() => {});
        const offer = await peer.createOffer();
        await peer.setLocalDescription(offer);
        let answer;
        let openingLine;
        if (serverSignaling) {
          await waitForIce(peer, controller.signal);
          const negotiated = await getCredentials(controller.signal, peer.localDescription.sdp);
          answer = negotiated.sdp;
          openingLine = negotiated.openingLine;
        } else {
          const response = await fetch(credentials.url, {
            method: 'POST',
            body: peer.localDescription.sdp,
            headers: { Authorization: 'Bearer ' + credentials.token, 'Content-Type': 'application/sdp' },
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
          });
          if (!response.ok) throw new Error('The voice provider rejected the connection (' + response.status + ').');
          answer = await response.text();
        }
        await peer.setRemoteDescription({ type: 'answer', sdp: answer });
        await connected;
        if (stopped) throw new Error('Session ended.');
        const resumed = cookingState && (cookingState.index > 0 || cookingState.complete || cookingState.remaining !== null);
        if (resumed) {
          send({
            type: 'conversation.item.create',
            item: {
              type: 'message',
              role: 'system',
              content: [{ type: 'input_text', text: 'This is a resumed session. Greet briefly and start at this state instead of step 1: ' + JSON.stringify(cookingState) }],
            },
          });
        }
        if (serverSignaling && !resumed) {
          responding = true;
          onState('thinking');
          send({ type: 'response.speak', text: openingLine });
        } else {
          respond();
        }
      } catch (error) {
        stop();
        if (error.name === 'NotAllowedError') throw new Error('Microphone access was denied. Allow it or type instead.');
        if (error.name === 'NotFoundError') throw new Error('No microphone was found. You can type instead.');
        throw error;
      }
    },
    stop,
    setMuted(muted) {
      stream?.getAudioTracks().forEach((track) => { track.enabled = !muted; });
    },
    updateStep(state, speakStep) {
      if (channel?.readyState !== 'open') return;
      const item = {
        type: 'message',
        role: 'system',
        content: [{
          type: 'input_text',
          text: 'The cook used a screen control. Current cooking state: ' + JSON.stringify(state)
            + (speakStep ? ' Speak this instruction, or congratulate them if the recipe is complete. Do not call the cooking tool again for this screen action.' : ''),
        }],
      };
      if (speakStep) {
        pending.push(item);
        deliverNext();
      } else {
        send({ type: 'conversation.item.create', item });
      }
    },
    sendLine(text) {
      if (channel?.readyState !== 'open') throw new Error('The voice connection is closed.');
      if (pending.length >= 3) throw new Error('Give the tutor a moment to reply.');
      pending.push({ type: 'message', role: 'user', content: [{ type: 'input_text', text }] });
      deliverNext();
    },
  };
}
