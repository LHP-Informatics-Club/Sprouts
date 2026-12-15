/* Sound effects, synthesised with the Web Audio API (no audio files). */

let muted = storageGet('sp-mute') == '1';
let audioCtx;

/**
 * Play one tone.
 * @param freq     start frequency (Hz)
 * @param dur      duration (s)
 * @param type     oscillator type
 * @param vol      peak volume
 * @param delay    start delay (s)
 * @param freqEnd  optional end frequency (exponential glide)
 */
function playTone(freq, dur = .12, type = 'sine', vol = .15, delay = 0, freqEnd) {
  if (muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state == 'suspended') audioCtx.resume();
    const t = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator(), gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (freqEnd) osc.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.exponentialRampToValueAtTime(vol, t + .01);
    gain.gain.exponentialRampToValueAtTime(.0001, t + dur);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(t);
    osc.stop(t + dur + .05);
  } catch (e) {}
}

const SOUNDS = {
  tick:    () => playTone(880, .045, 'triangle', .08),
  ready:   () => { playTone(520, .08, 'triangle', .15); playTone(780, .1, 'triangle', .15, .07); },
  unready: () => playTone(520, .1, 'triangle', .12, 0, 330),
  cd:      () => playTone(440, .15, 'sine', .2),
  chime:   () => { playTone(784, .3, 'triangle', .18); playTone(1175, .4, 'triangle', .14, .08); },
  go:      () => [523, 659, 784, 1047].forEach((f, i) => playTone(f, .25, 'triangle', .18, i * .08)),
  move:    () => playTone(300, .18, 'sine', .2, 0, 600),
  sat:     () => {   // a move that used up a spot's last life
    playTone(300, .18, 'sine', .2, 0, 600);
    playTone(1200, .3, 'triangle', .15, .1, 1800);
    playTone(1800, .25, 'sine', .08, .18);
  },
  low:     (high) => playTone(high ? 1400 : 1000, .09, 'square', .07),
  warn:    () => { playTone(700, .15, 'sawtooth', .08); playTone(700, .15, 'sawtooth', .08, .2); },
  win:     () => [523, 659, 784, 1047, 1319].forEach((f, i) => playTone(f, .3, 'triangle', .18, i * .1)),
  lose:    () => [392, 330, 262, 196].forEach((f, i) => playTone(f, .35, 'sawtooth', .09, i * .14)),
  buzz:    () => playTone(120, .5, 'sawtooth', .15),
  bad:     () => playTone(160, .08, 'square', .06),
};

/** Play a named sound effect (see SOUNDS). */
const sound = (name, arg) => SOUNDS[name] && SOUNDS[name](arg);

function setMute(value) {
  muted = value;
  storageSet('sp-mute', value ? '1' : '0');
  $('muteBtn').textContent = value ? '🔇' : '🔊';
}
