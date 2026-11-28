export function formatTime(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

export function cooking(steps, now = Date.now) {
  let index = 0;
  let complete = false;
  let deadline = null;

  function remaining() {
    return deadline === null ? null : Math.max(0, Math.ceil((deadline - now()) / 1000));
  }

  function snapshot() {
    return { index, complete, step: steps[index], totalSteps: steps.length, remaining: remaining() };
  }

  function execute({ action, step, seconds } = {}) {
    switch (action) {
      case 'current':
      case 'repeat':
      case 'timer_status':
        break;
      case 'next':
        if (index === steps.length - 1) complete = true;
        else index++;
        break;
      case 'previous':
        if (!complete) index = Math.max(0, index - 1);
        complete = false;
        break;
      case 'jump':
        if (!Number.isInteger(step) || step < 1 || step > steps.length) {
          return { error: 'Choose a step from 1 to ' + steps.length + '.' };
        }
        index = step - 1;
        complete = false;
        break;
      case 'preview': {
        const target = step ?? index + 2;
        if (step === undefined && target > steps.length) {
          return { stepNumber: index + 1, message: 'This is the last step.' };
        }
        if (!Number.isInteger(target) || target < 1 || target > steps.length) {
          return { error: 'Choose a step from 1 to ' + steps.length + '.' };
        }
        return { previewStepNumber: target, stepNumber: index + 1, preview: steps[target - 1] };
      }
      case 'start_timer':
      case 'replace_timer': {
        const duration = seconds ?? (action === 'start_timer' ? steps[index].timerSeconds : undefined);
        if (duration === undefined) return { error: 'How long should I set the timer for?' };
        if (!Number.isInteger(duration) || duration < 1 || duration > 3600) {
          return { error: 'Choose a timer from 1 second to 1 hour.' };
        }
        if (action === 'start_timer' && remaining() > 0) {
          return { error: 'A timer is already running.', remainingSeconds: remaining() };
        }
        deadline = now() + duration * 1000;
        break;
      }
      case 'cancel_timer':
        deadline = null;
        break;
      case 'end':
        return { ending: true, message: 'Say a brief goodbye. The microphone will then disconnect.' };
      default:
        return { error: 'Unknown cooking action.' };
    }
    return {
      stepNumber: index + 1,
      totalSteps: steps.length,
      title: steps[index].title,
      instruction: steps[index].instruction,
      recipeComplete: complete,
      timerRemainingSeconds: remaining(),
    };
  }

  return { execute, snapshot };
}
