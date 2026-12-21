let ctx;
const AC = () => ctx || (ctx = new (window.AudioContext || window.webkitAudioContext)());

function tone(f, d, { type = "sine", v = .3, at = 0, to } = {}) {
  const c = AC(), t = c.currentTime + at, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + d);
  g.gain.setValueAtTime(.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(.0002, v * sound.volume), t + .005);
  g.gain.exponentialRampToValueAtTime(.0001, t + d);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + d + .05);
}
function noise(d, { v = .3, f = 1200, at = 0 } = {}) {
  const c = AC(), t = c.currentTime + at, n = Math.floor(c.sampleRate * d);
  const b = c.createBuffer(1, n, c.sampleRate), a = b.getChannelData(0);
  for (let i = 0; i < n; i++) a[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = c.createBufferSource(); s.buffer = b;
  const fl = c.createBiquadFilter(); fl.type = "bandpass"; fl.frequency.value = f;
  const g = c.createGain(); g.gain.value = v * sound.volume;
  s.connect(fl).connect(g).connect(c.destination); s.start(t);
}
const SFX = {
  move()    { tone(220, .09, { to: 90, v: .6 }); noise(.05, { v: .5, f: 900 }); },
  capture() { tone(180, .14, { to: 60, v: .8 }); noise(.12, { v: .9, f: 1500 }); },
  check()   { tone(180, .12, { to: 70, v: .7 }); noise(.08, { v: .7, f: 1200 }); tone(880, .15, { at: .08, v: .25, type: "triangle" }); },
  start()   { [523, 659, 784].forEach((f, i) => tone(f, .18, { at: i * .09, v: .3, type: "triangle" })); },
  end()     { [784, 659, 523, 392].forEach((f, i) => tone(f, .25, { at: i * .12, v: .3, type: "triangle" })); },
  notify()  { tone(880, .12, { v: .3 }); tone(1175, .18, { at: .1, v: .3 }); },
  click()   { tone(600, .04, { v: .2 }); }
};
export const sound = {
  enabled: true, volume: .6,
  play(n) { if (!this.enabled) return; try { AC().resume(); SFX[n]?.(); } catch (e) {} }
};
