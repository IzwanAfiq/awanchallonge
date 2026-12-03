/* Referee whistle, synthesised with the Web Audio API (no sound files).
   start  = one blast
   pause  = two short blasts
   finish = one long blast + one short blast
   Browsers only allow sound after the user has tapped the page once, so call
   Whistle.unlock() from a tap/click handler before the first play. */
(function () {
  let ctx = null;
  let noise = null;
  const KEY = 'tourney-sound';

  function context() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    return ctx;
  }

  function noiseBuffer(c) {
    if (noise) return noise;
    noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return noise;
  }

  // One blast of a pea whistle: a ~3 kHz tone with the "pea" trill (fast wobble) plus breath noise.
  function blast(c, t0, dur) {
    const out = c.createGain();
    out.gain.setValueAtTime(0.0001, t0);
    out.gain.exponentialRampToValueAtTime(0.5, t0 + 0.03);
    out.gain.setValueAtTime(0.5, t0 + dur - 0.06);
    out.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    out.connect(c.destination);

    const tone = c.createOscillator();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(2950, t0);
    tone.frequency.linearRampToValueAtTime(3150, t0 + 0.08); // slight rise as breath builds

    // The trill: the pea rattling modulates pitch and volume ~30 times a second.
    const trill = c.createOscillator();
    trill.frequency.value = 31;
    const pitchDepth = c.createGain();
    pitchDepth.gain.value = 180;
    trill.connect(pitchDepth).connect(tone.frequency);
    const trem = c.createGain();
    trem.gain.value = 0.7;
    const tremDepth = c.createGain();
    tremDepth.gain.value = 0.3;
    trill.connect(tremDepth).connect(trem.gain);

    // A quieter octave adds the shrill edge.
    const edge = c.createOscillator();
    edge.type = 'triangle';
    edge.frequency.setValueAtTime(5900, t0);
    const edgeGain = c.createGain();
    edgeGain.gain.value = 0.08;
    pitchDepth.connect(edge.frequency);
    edge.connect(edgeGain).connect(trem);

    // Breath noise around the whistle pitch.
    const air = c.createBufferSource();
    air.buffer = noiseBuffer(c);
    air.loop = true;
    const band = c.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 3100;
    band.Q.value = 3;
    const airGain = c.createGain();
    airGain.gain.value = 0.25;
    air.connect(band).connect(airGain).connect(out);

    tone.connect(trem).connect(out);
    for (const n of [tone, trill, edge, air]) {
      n.start(t0);
      n.stop(t0 + dur + 0.02);
    }
  }

  const PATTERNS = {
    start: [[0, 0.65]],
    pause: [[0, 0.28], [0.42, 0.28]],
    finish: [[0, 1.3], [1.5, 0.35]],
  };

  const Whistle = {
    get enabled() {
      try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
    },
    set enabled(v) {
      try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch {}
    },
    // True once the browser has allowed sound on this page.
    get ready() {
      return !!ctx && ctx.state === 'running';
    },
    unlock() {
      const c = context();
      if (c && c.state !== 'running') c.resume().catch(() => {});
      return c;
    },
    play(kind) {
      if (!this.enabled) return;
      const c = context();
      if (!c) return;
      if (c.state !== 'running') c.resume().catch(() => {});
      const now = c.currentTime + 0.05;
      for (const [at, dur] of PATTERNS[kind] || []) blast(c, now + at, dur);
    },
  };
  window.Whistle = Whistle;
})();
