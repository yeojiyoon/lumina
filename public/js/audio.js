// =============================================================
// audio.js — 배경음악(BGM)과 효과음(SFX)
//
//  - 음원 파일 없이 브라우저의 Web Audio로 실시간 합성한다.
//    → 다운로드 용량 0, 저작권 걱정 없음, 매번 조금씩 다르게 흘러가는 "생성형" 음악.
//  - 곡마다 조성·빠르기·악기 구성을 정해 두고, 스케줄러가 박자에 맞춰 음을 만든다.
//  - 장소(지역)·화면·전투 상황에 따라 곡이 자동으로 바뀌며, 2~3초에 걸쳐 자연스럽게 넘어간다.
//  - 브라우저 정책상 소리는 사용자가 화면을 한 번 누른 뒤부터 난다.
// =============================================================
import * as store from './store.js';

const A = { ctx: null, master: null, bgm: null, sfx: null, rev: null, noise: null, cur: null, scene: '', timer: null, unlocked: false };
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export function audioSettings() {
  return { on: true, master: 0.8, bgm: 0.45, sfx: 0.7, track: 'auto', ...(store.settings().audio || {}) };
}

// ---------- 오디오 그래프 ----------
/** 출력 경로 만들기: 각 버스 → 마스터 → 컴프레서(갑자기 큰 소리 방지) → 스피커, 잔향(리버브) */
function build(ctx) {
  A.ctx = ctx;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.01; comp.release.value = 0.25;
  A.master = ctx.createGain(); A.master.connect(comp); comp.connect(ctx.destination);
  A.bgm = ctx.createGain(); A.bgm.connect(A.master);
  A.sfx = ctx.createGain(); A.sfx.connect(A.master);
  // 잔향: 무작위 잡음이 서서히 사라지는 임펄스로 만든 홀 리버브 (성당·석조 회랑 느낌)
  A.rev = ctx.createConvolver();
  A.rev.buffer = impulse(ctx, 3.6, 2.4);
  A.revOut = ctx.createGain(); A.revOut.gain.value = 0.9;
  A.rev.connect(A.revOut); A.revOut.connect(A.master);
  const len = ctx.sampleRate * 2;
  A.noise = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = A.noise.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
}
function ensure() {
  if (!A.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    build(new AC());
    applyVolumes();
  }
  if (A.ctx.state === 'suspended' && document.visibilityState === 'visible') A.ctx.resume().catch(() => {});
  return A.ctx;
}
function impulse(ctx, sec, decay) {
  const len = Math.floor(ctx.sampleRate * sec);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}
export function applyVolumes() {
  if (!A.ctx) return;
  const s = audioSettings();
  const t = A.ctx.currentTime;
  A.master.gain.setTargetAtTime(s.on ? s.master : 0, t, 0.05);
  A.bgm.gain.setTargetAtTime(s.bgm, t, 0.1);
  A.sfx.gain.setTargetAtTime(s.sfx, t, 0.05);
}

// ---------- 악기 (합성 음색) ----------
/** 출력 + 잔향 보내기 */
function out(dest, wet = 0.3) {
  const g = A.ctx.createGain();
  g.connect(dest);
  if (wet > 0) { const s = A.ctx.createGain(); s.gain.value = wet; g.connect(s); s.connect(A.rev); }
  return g;
}
function env(param, t, a, peak, hold, rel) {
  param.cancelScheduledValues(t);
  param.setValueAtTime(0.0001, t);
  param.linearRampToValueAtTime(peak, t + a);
  param.setValueAtTime(peak, t + a + hold);
  param.exponentialRampToValueAtTime(0.0001, t + a + hold + rel);
}
function osc(type, f, t, end, dest, detune = 0) {
  const o = A.ctx.createOscillator();
  o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = detune;
  o.connect(dest); o.start(t); o.stop(end);
  return o;
}
function noiseSrc(t, end, dest) {
  const s = A.ctx.createBufferSource();
  s.buffer = A.noise; s.loop = true;
  s.connect(dest); s.start(t, Math.random()); s.stop(end);
  return s;
}

const I = {
  /** 따뜻한 패드: 살짝 어긋난 톱니파 두 개 + 저역통과 */
  pad(t, notes, dur, dest, { gain = 0.05, bright = 0.4, wet = 0.5 } = {}) {
    const g = out(dest, wet);
    const f = A.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 350 + bright * 1600; f.Q.value = 0.6;
    f.connect(g);
    const a = Math.min(2.5, dur * 0.35), rel = Math.min(3, dur * 0.5);
    env(g.gain, t, a, gain, Math.max(0, dur - a), rel);
    for (const n of notes) { osc('sawtooth', mtof(n), t, t + dur + rel + 0.1, f, -7); osc('sawtooth', mtof(n), t, t + dur + rel + 0.1, f, 7); }
  },
  /** 낮게 깔리는 지속음 */
  drone(t, n, dur, dest, { gain = 0.07, wet = 0.3 } = {}) {
    const g = out(dest, wet);
    env(g.gain, t, Math.min(3, dur * 0.4), gain, dur * 0.4, Math.min(4, dur * 0.6));
    const end = t + dur * 1.5 + 0.2;
    osc('sine', mtof(n), t, end, g); osc('triangle', mtof(n + 12), t, end, g, 4);
    const lfo = A.ctx.createOscillator(); lfo.frequency.value = rnd(0.08, 0.2);
    const lg = A.ctx.createGain(); lg.gain.value = 6; lfo.connect(lg);
    const o = osc('sine', mtof(n - 12), t, end, g); lg.connect(o.detune); lfo.start(t); lfo.stop(end);
  },
  /** 종소리 (FM 합성) */
  bell(t, n, dest, { gain = 0.06, decay = 3.2, wet = 0.6, ratio = 3.5 } = {}) {
    const g = out(dest, wet);
    env(g.gain, t, 0.005, gain, 0, decay);
    const car = A.ctx.createOscillator(); car.type = 'sine'; car.frequency.value = mtof(n);
    const mod = A.ctx.createOscillator(); mod.frequency.value = mtof(n) * ratio;
    const mg = A.ctx.createGain(); mg.gain.setValueAtTime(mtof(n) * 2.2, t); mg.gain.exponentialRampToValueAtTime(1, t + decay * 0.7);
    mod.connect(mg); mg.connect(car.frequency); car.connect(g);
    car.start(t); mod.start(t); car.stop(t + decay + 0.1); mod.stop(t + decay + 0.1);
  },
  /** 하프·류트처럼 튕기는 소리 */
  pluck(t, n, dest, { gain = 0.07, decay = 1.4, bright = 0.6, wet = 0.35 } = {}) {
    const g = out(dest, wet);
    const f = A.ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(800 + bright * 5000, t); f.frequency.exponentialRampToValueAtTime(400, t + decay * 0.8);
    f.connect(g);
    env(g.gain, t, 0.004, gain, 0, decay);
    osc('triangle', mtof(n), t, t + decay + 0.1, f); osc('sawtooth', mtof(n), t, t + decay + 0.1, f, 3);
  },
  /** 성가대 '아—' (모음 포먼트 필터) */
  choir(t, notes, dur, dest, { gain = 0.04, wet = 0.7 } = {}) {
    const g = out(dest, wet);
    env(g.gain, t, Math.min(2, dur * 0.4), gain, dur * 0.4, Math.min(3, dur * 0.6));
    const end = t + dur * 1.6 + 0.2;
    for (const fq of [700, 1150, 2600]) {
      const bp = A.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = fq; bp.Q.value = fq > 2000 ? 8 : 5;
      const bg = A.ctx.createGain(); bg.gain.value = fq > 2000 ? 0.35 : 1; bp.connect(bg); bg.connect(g);
      for (const n of notes) {
        const o = osc('sawtooth', mtof(n), t, end, bp, rnd(-8, 8));
        const v = A.ctx.createOscillator(); v.frequency.value = rnd(4.5, 5.5); const vg = A.ctx.createGain(); vg.gain.value = 9;
        v.connect(vg); vg.connect(o.detune); v.start(t); v.stop(end);
      }
    }
  },
  /** 파이프 오르간 (배음 합성) */
  organ(t, notes, dur, dest, { gain = 0.035, wet = 0.6 } = {}) {
    const g = out(dest, wet);
    env(g.gain, t, 0.25, gain, dur, 1.6);
    for (const n of notes) [[1, 1], [2, 0.5], [3, 0.25], [4, 0.2], [6, 0.08]].forEach(([h, a]) => {
      const og = A.ctx.createGain(); og.gain.value = a; og.connect(g);
      osc('sine', mtof(n) * h, t, t + dur + 1.8, og);
    });
  },
  /** 현악 (짧게 끊으면 오스티나토) */
  strings(t, n, dur, dest, { gain = 0.05, wet = 0.35, cutoff = 2200 } = {}) {
    const g = out(dest, wet);
    const f = A.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; f.connect(g);
    env(g.gain, t, Math.min(0.08, dur * 0.3), gain, dur * 0.5, Math.max(0.12, dur * 0.6));
    osc('sawtooth', mtof(n), t, t + dur * 1.2 + 0.3, f, -5); osc('sawtooth', mtof(n), t, t + dur * 1.2 + 0.3, f, 6);
  },
  /** 금관 (필터가 열렸다 닫힘) */
  brass(t, notes, dur, dest, { gain = 0.045, wet = 0.4 } = {}) {
    const g = out(dest, wet);
    const f = A.ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 2;
    f.frequency.setValueAtTime(300, t); f.frequency.linearRampToValueAtTime(2400, t + 0.12); f.frequency.exponentialRampToValueAtTime(700, t + dur);
    f.connect(g);
    env(g.gain, t, 0.06, gain, dur * 0.6, 0.5);
    for (const n of notes) { osc('sawtooth', mtof(n), t, t + dur + 0.6, f); osc('square', mtof(n), t, t + dur + 0.6, f, 8); }
  },
  /** 큰북 (타이코) */
  taiko(t, dest, { gain = 0.5, pitch = 72, wet = 0.25 } = {}) {
    const g = out(dest, wet);
    env(g.gain, t, 0.003, gain, 0, 0.55);
    const o = A.ctx.createOscillator(); o.frequency.setValueAtTime(pitch * 1.6, t); o.frequency.exponentialRampToValueAtTime(pitch * 0.55, t + 0.35);
    o.connect(g); o.start(t); o.stop(t + 0.7);
    const ng = A.ctx.createGain(); env(ng.gain, t, 0.002, gain * 0.5, 0, 0.12);
    const lp = A.ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
    lp.connect(ng); ng.connect(g); noiseSrc(t, t + 0.2, lp);
  },
  /** 프레임 드럼·탬버린 */
  frame(t, dest, { gain = 0.18, wet = 0.2 } = {}) {
    const g = out(dest, wet);
    env(g.gain, t, 0.002, gain, 0, 0.18);
    const bp = A.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = rnd(1800, 2600); bp.Q.value = 1.5;
    bp.connect(g); noiseSrc(t, t + 0.25, bp);
    const o = A.ctx.createOscillator(); o.frequency.setValueAtTime(220, t); o.frequency.exponentialRampToValueAtTime(110, t + 0.1);
    const og = A.ctx.createGain(); og.gain.value = 0.5; o.connect(og); og.connect(g); o.start(t); o.stop(t + 0.2);
  },
  hat(t, dest, { gain = 0.05 } = {}) {
    const g = out(dest, 0.1);
    env(g.gain, t, 0.001, gain, 0, 0.05);
    const hp = A.ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000;
    hp.connect(g); noiseSrc(t, t + 0.08, hp);
  },
  /** 바람 소리 (잡음 + 천천히 움직이는 필터) */
  wind(t, dur, dest, { gain = 0.03, center = 600 } = {}) {
    const g = out(dest, 0.4);
    env(g.gain, t, dur * 0.4, gain, dur * 0.2, dur * 0.4);
    const bp = A.ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 3;
    bp.frequency.setValueAtTime(center * 0.6, t); bp.frequency.linearRampToValueAtTime(center * 1.6, t + dur * 0.5); bp.frequency.linearRampToValueAtTime(center * 0.7, t + dur);
    bp.connect(g); noiseSrc(t, t + dur + 0.1, bp);
  },
};

// ---------- 곡 정의 ----------
// 음계 (반음 간격)
const M = {
  aeolian: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10],
  harmonic: [0, 2, 3, 5, 7, 8, 11], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10], locrian: [0, 1, 3, 5, 6, 8, 10],
};
/**
 * 곡: bpm, root(MIDI), mode, prog(화음의 음계 도수), bars(화음당 마디 수), layers(악기 층)
 *  layers: drone/pad/choir/organ/arp/melody/bell/ostinato/drums/brass/wind
 */
export const TRACKS = {
  title: { name: '황혼의 서곡', bpm: 56, root: 50, mode: 'aeolian', prog: [0, 5, 3, 4], bars: 2,
    layers: { drone: { gain: 0.06 }, pad: { gain: 0.04, bright: 0.3 }, choir: { gain: 0.025, every: 2 }, bell: { gain: 0.045, prob: 0.18, oct: 2 } } },
  lumenhold: { name: '등대도시 루멘홀드', bpm: 78, root: 57, mode: 'dorian', prog: [0, 6, 3, 4], bars: 2,
    layers: { pad: { gain: 0.03, bright: 0.45 }, arp: { inst: 'pluck', gain: 0.05, rate: 2, pattern: [0, 1, 2, 1, 3, 2, 1, 2], oct: 1 }, melody: { inst: 'bell', gain: 0.035, prob: 0.22, oct: 2 }, drone: { gain: 0.035 } } },
  academy: { name: '아스트라리움의 회랑', bpm: 66, root: 52, mode: 'aeolian', prog: [0, 3, 5, 4], bars: 2,
    layers: { organ: { gain: 0.03 }, arp: { inst: 'pluck', gain: 0.04, rate: 2, pattern: [0, 2, 1, 2], oct: 1, bright: 0.4 }, bell: { gain: 0.04, prob: 0.15, oct: 2 }, drone: { gain: 0.03 } } },
  mistwood: { name: '안개 숲', bpm: 60, root: 55, mode: 'dorian', prog: [0, 3, 0, 6], bars: 2,
    layers: { drone: { gain: 0.05 }, pad: { gain: 0.03, bright: 0.25 }, wind: { gain: 0.025, center: 900 }, melody: { inst: 'pluck', gain: 0.045, prob: 0.25, oct: 1, bright: 0.3, decay: 2.2 }, bell: { gain: 0.025, prob: 0.06, oct: 3 } } },
  saltroad: { name: '소금길 여관', bpm: 104, root: 55, mode: 'mixolydian', prog: [0, 6, 3, 4], bars: 1,
    layers: { arp: { inst: 'pluck', gain: 0.055, rate: 2, pattern: [0, 2, 1, 2, 0, 2, 1, 3], oct: 1, bright: 0.7, decay: 0.8 }, melody: { inst: 'pluck', gain: 0.045, prob: 0.5, oct: 2, rate: 2, decay: 0.6 },
      drums: { frame: [1, 0, 0, 1, 0, 0, 1, 0], hat: [0, 1, 0, 1, 0, 1, 0, 1], gain: 0.8 }, drone: { gain: 0.03 } } },
  ashfen: { name: '재의 늪', bpm: 48, root: 47, mode: 'locrian', prog: [0, 1, 0, 4], bars: 2,
    layers: { drone: { gain: 0.07 }, wind: { gain: 0.035, center: 400 }, bell: { gain: 0.04, prob: 0.1, oct: 1, ratio: 2.7 }, pad: { gain: 0.02, bright: 0.1 } } },
  grayhold: { name: '무너진 서약', bpm: 58, root: 48, mode: 'harmonic', prog: [0, 5, 4, 0], bars: 2,
    layers: { drone: { gain: 0.06 }, strings: { gain: 0.03, long: true }, choir: { gain: 0.02, every: 2 }, drums: { taiko: [1, 0, 0, 0, 0, 0, 0, 0], gain: 0.45 }, wind: { gain: 0.02, center: 500 } } },
  cathedral: { name: '침몰한 대성당', bpm: 50, root: 50, mode: 'dorian', prog: [0, 3, 5, 4], bars: 2,
    layers: { choir: { gain: 0.035, every: 1 }, organ: { gain: 0.02 }, bell: { gain: 0.04, prob: 0.12, oct: 2 }, drone: { gain: 0.04 } } },
  starfall: { name: '별이 떨어진 계곡', bpm: 64, root: 53, mode: 'lydian', prog: [0, 1, 5, 4], bars: 2,
    layers: { pad: { gain: 0.035, bright: 0.6 }, arp: { inst: 'bell', gain: 0.03, rate: 2, pattern: [0, 2, 3, 2, 1, 2], oct: 2 }, drone: { gain: 0.035 }, choir: { gain: 0.015, every: 2 } } },
  valerion: { name: '꺼진 등불의 왕도', bpm: 70, root: 46, mode: 'aeolian', prog: [0, 5, 2, 6], bars: 2,
    layers: { brass: { gain: 0.025, every: 2 }, strings: { gain: 0.03, long: true }, drums: { taiko: [1, 0, 0, 0, 1, 0, 0, 0], gain: 0.35 }, drone: { gain: 0.05 }, bell: { gain: 0.03, prob: 0.1, oct: 2 } } },
  spire: { name: '소등의 첨탑', bpm: 54, root: 45, mode: 'phrygian', prog: [0, 1, 0, 6], bars: 2,
    layers: { choir: { gain: 0.035, every: 1 }, drone: { gain: 0.07 }, drums: { taiko: [1, 0, 0, 0, 0, 0, 1, 0], gain: 0.4 }, wind: { gain: 0.03, center: 300 }, bell: { gain: 0.03, prob: 0.08, oct: 1, ratio: 2.7 } } },
  map: { name: '여정의 지도', bpm: 88, root: 52, mode: 'dorian', prog: [0, 3, 6, 4], bars: 2,
    layers: { ostinato: { gain: 0.035, rate: 2, pattern: [0, 0, 2, 0, 1, 0, 2, 1], oct: 0 }, pad: { gain: 0.03, bright: 0.4 }, drums: { frame: [1, 0, 0, 0, 1, 0, 0, 0], gain: 0.6 }, melody: { inst: 'bell', gain: 0.03, prob: 0.15, oct: 2 } } },
  shop: { name: '잔불 상점', bpm: 96, root: 57, mode: 'dorian', prog: [0, 3, 0, 4], bars: 1,
    layers: { arp: { inst: 'pluck', gain: 0.05, rate: 2, pattern: [0, 1, 2, 3, 2, 1], oct: 1, bright: 0.6, decay: 0.9 }, bell: { gain: 0.03, prob: 0.2, oct: 2 }, drums: { hat: [0, 0, 1, 0, 0, 0, 1, 0], gain: 0.7 }, drone: { gain: 0.025 } } },
  night: { name: '별빛 회랑', bpm: 62, root: 53, mode: 'lydian', prog: [0, 4, 5, 3], bars: 2,
    layers: { pad: { gain: 0.035, bright: 0.5 }, arp: { inst: 'pluck', gain: 0.035, rate: 1, pattern: [0, 1, 2, 3], oct: 1, bright: 0.35, decay: 2 }, bell: { gain: 0.03, prob: 0.12, oct: 2 } } },
  codex: { name: '고서의 침묵', bpm: 52, root: 50, mode: 'dorian', prog: [0, 3], bars: 4,
    layers: { drone: { gain: 0.04 }, pad: { gain: 0.025, bright: 0.2 }, bell: { gain: 0.03, prob: 0.08, oct: 2 } } },
  battle: { name: '전투 — 잿빛 칼날', bpm: 132, root: 50, mode: 'phrygian', prog: [0, 1, 0, 6], bars: 1,
    layers: { ostinato: { gain: 0.045, rate: 4, pattern: [0, 0, 0, 1, 0, 0, 2, 0], oct: -1, cutoff: 1800 }, drums: { taiko: [1, 0, 0, 1, 0, 0, 1, 0], frame: [0, 0, 1, 0, 0, 1, 0, 1], hat: [1, 1, 1, 1, 1, 1, 1, 1], gain: 0.9 },
      brass: { gain: 0.035, every: 2 }, drone: { gain: 0.04 } } },
  boss: { name: '왕좌의 그림자', bpm: 140, root: 48, mode: 'harmonic', prog: [0, 1, 5, 4], bars: 1,
    layers: { ostinato: { gain: 0.045, rate: 4, pattern: [0, 2, 0, 1, 0, 2, 0, 3], oct: -1, cutoff: 2000 }, drums: { taiko: [1, 0, 1, 0, 1, 0, 1, 1], frame: [0, 1, 0, 1, 0, 1, 0, 1], gain: 1 },
      choir: { gain: 0.035, every: 1 }, brass: { gain: 0.04, every: 1 }, drone: { gain: 0.05 } } },
};

// ---------- 스케줄러 ----------
function chordNotes(tr, degree, oct = 0) {
  const sc = M[tr.mode];
  return [0, 2, 4].map((k) => {
    const i = degree + k;
    return tr.root + sc[i % 7] + 12 * (Math.floor(i / 7) + oct);
  });
}
function scaleNote(tr, idx, oct = 0) {
  const sc = M[tr.mode];
  const i = ((idx % 7) + 7) % 7;
  return tr.root + sc[i] + 12 * (Math.floor(idx / 7) + oct);
}

class Player {
  constructor(key) {
    this.key = key; this.tr = TRACKS[key];
    this.gain = A.ctx.createGain(); this.gain.gain.value = 0.0001; this.gain.connect(A.bgm);
    this.step = 0; this.next = A.ctx.currentTime + 0.15; this.mel = 7; this.alive = true;
  }
  fadeIn(sec = 2.5) { const t = A.ctx.currentTime; this.gain.gain.setValueAtTime(0.0001, t); this.gain.gain.exponentialRampToValueAtTime(1, t + sec); }
  fadeOut(sec = 2.5) {
    const t = A.ctx.currentTime;
    this.gain.gain.cancelScheduledValues(t); this.gain.gain.setValueAtTime(Math.max(0.0001, this.gain.gain.value), t);
    this.gain.gain.exponentialRampToValueAtTime(0.0001, t + sec);
    this.alive = false;
    setTimeout(() => { try { this.gain.disconnect(); } catch { /* */ } }, sec * 1000 + 6000);
  }
  /** 16분음표 단위로 앞으로 0.25초 분량을 미리 예약 */
  tick() {
    if (!this.alive) return;
    const sixteenth = 60 / this.tr.bpm / 4;
    while (this.next < A.ctx.currentTime + 0.3) { this.play(this.step, this.next, sixteenth); this.step++; this.next += sixteenth; }
  }
  play(step, t, s16) {
    const tr = this.tr, L = tr.layers, dest = this.gain;
    const bar = Math.floor(step / 16), pos = step % 16;
    const chordIdx = Math.floor(bar / tr.bars) % tr.prog.length;
    const deg = tr.prog[chordIdx];
    const chordStart = pos === 0 && bar % tr.bars === 0;
    const chordDur = s16 * 16 * tr.bars;
    const notes = chordNotes(tr, deg);
    if (chordStart) {
      if (L.drone) I.drone(t, tr.root - 12 + M[tr.mode][deg % 7] * (deg ? 1 : 0), chordDur, dest, L.drone);
      if (L.pad) I.pad(t, notes.map((n) => n + 12 * (L.pad.oct || 0)), chordDur, dest, L.pad);
      if (L.organ) I.organ(t, [notes[0] - 12, ...notes], chordDur * 0.92, dest, L.organ);
      if (L.strings?.long) notes.forEach((n) => I.strings(t, n, chordDur * 0.95, dest, { ...L.strings, cutoff: 1200, gain: L.strings.gain * 0.7 }));
      if (L.choir && (Math.floor(bar / tr.bars) % (L.choir.every || 1) === 0)) I.choir(t, notes.slice(0, 2).map((n) => n + 12), chordDur, dest, L.choir);
      if (L.brass && (Math.floor(bar / tr.bars) % (L.brass.every || 1) === 0)) I.brass(t, notes.map((n) => n - 12), s16 * 6, dest, L.brass);
      if (L.wind && Math.random() < 0.6) I.wind(t, chordDur, dest, L.wind);
    }
    // 아르페지오·오스티나토
    for (const k of ['arp', 'ostinato']) {
      const a = L[k]; if (!a) continue;
      const every = 4 / (a.rate || 2);
      if (pos % every !== 0) continue;
      const i = Math.floor(step / every) % a.pattern.length;
      const ci = a.pattern[i];
      const n = notes[ci % 3] + 12 * (Math.floor(ci / 3) + (a.oct || 0));
      if (k === 'ostinato') I.strings(t, n, s16 * every * 0.7, dest, a);
      else if (a.inst === 'bell') I.bell(t, n, dest, { gain: a.gain, decay: 2.2 });
      else I.pluck(t, n, dest, a);
    }
    // 즉흥 선율 (음계 위를 천천히 걷기)
    if (L.melody) {
      const every = 4 / (L.melody.rate || 1);
      if (pos % every === 0 && Math.random() < L.melody.prob) {
        this.mel += pick([-2, -1, -1, 1, 1, 2, 0]);
        this.mel = Math.max(0, Math.min(11, this.mel));
        const n = scaleNote(tr, this.mel, L.melody.oct || 1);
        if (L.melody.inst === 'bell') I.bell(t, n, dest, { gain: L.melody.gain, decay: 2.6 });
        else I.pluck(t, n, dest, { gain: L.melody.gain, decay: L.melody.decay || 1.4, bright: L.melody.bright ?? 0.5 });
      }
    }
    if (L.bell && pos % 4 === 0 && Math.random() < L.bell.prob) I.bell(t, pick(notes) + 12 * (L.bell.oct || 1), dest, L.bell);
    // 타악기 (한 마디 = 8칸, 8분음표)
    if (L.drums && pos % 2 === 0) {
      const i = pos / 2, D = L.drums, g = D.gain || 1;
      if (D.taiko?.[i]) I.taiko(t, dest, { gain: 0.42 * g, pitch: i === 0 ? 64 : 82 });
      if (D.frame?.[i]) I.frame(t, dest, { gain: 0.14 * g });
      if (D.hat?.[i]) I.hat(t, dest, { gain: 0.035 * g });
    }
  }
}

function loop() {
  if (!A.ctx) return;
  A.cur?.tick();
}

/** 지금 재생할 곡 지정 (같은 곡이면 그대로) */
export function playTrack(key) {
  const s = audioSettings();
  if (s.track && s.track !== 'auto' && TRACKS[s.track]) key = s.track;
  if (s.track === 'off') key = null;
  if (!A.ctx || !A.unlocked) { A.pending = key; return; }
  if (A.cur?.key === key) return;
  A.cur?.fadeOut(2.5);
  A.cur = null;
  if (key && TRACKS[key]) { A.cur = new Player(key); A.cur.fadeIn(3); }
  if (!A.timer) A.timer = setInterval(loop, 60);
}
export const currentTrack = () => A.cur?.key || A.pending || null;
/** 미리 듣기: 설정의 고정 곡 선택과 상관없이 이 곡 재생 */
export function previewTrack(key) {
  ensure(); A.unlocked = true;
  if (A.cur?.key === key) return;
  A.cur?.fadeOut(1.5); A.cur = new Player(key); A.cur.fadeIn(1.5);
  if (!A.timer) A.timer = setInterval(loop, 60);
}

/**
 * 화면·장소에 맞는 곡 고르기
 * @param {string} scene  'home'|'chat'|'map'|'shop'|'battle'|'boss'|'people'|'hero'|'codex'|'settings'
 * @param {object} ctx    { region }
 */
const REGION_TRACK = { lumenhold: 'lumenhold', mistwood: 'mistwood', saltroad: 'saltroad', ashfen: 'ashfen', grayhold: 'grayhold', cathedral: 'cathedral', starfall: 'starfall', valerion: 'valerion', spire: 'spire' };
export function setScene(scene, { region } = {}) {
  A.scene = scene;
  const night = (() => { const h = new Date().getHours(); return h >= 23 || h < 5; })();
  const key = scene === 'battle' ? 'battle' : scene === 'boss' ? 'boss' : scene === 'map' ? 'map' : scene === 'shop' ? 'shop'
    : scene === 'codex' ? 'codex' : scene === 'home' ? 'title'
    : scene === 'people' || scene === 'hero' ? (night ? 'night' : 'academy')
    : scene === 'chat' ? (REGION_TRACK[region] || 'lumenhold')
    : (A.cur?.key || 'title');
  playTrack(key);
}

// ---------- 효과음 ----------
let lastSfx = {};
/**
 * 효과음 재생
 * 이름: click, open, close, tab, send, receive, tick, swipe, coin, buy, gift, affUp, affDown, skill, levelUp,
 *       item, travel, battleStart, hit, crit, miss, magic, heal, guard, enemyHit, victory, defeat, error, notify,
 *       sync, chapter, page, equip, unlock
 */
export function sfx(name) {
  if (!audioSettings().on || !A.ctx || !A.unlocked) return;
  const now = A.ctx.currentTime;
  if (lastSfx[name] && now - lastSfx[name] < (name === 'tick' ? 0.07 : 0.04)) return; // 너무 잦은 반복 방지
  lastSfx[name] = now;
  const t = now + 0.005, d = A.sfx;
  const f = SFX[name];
  if (f) try { f(t, d); } catch (e) { console.warn('sfx', name, e); }
}
const SFX = {
  click: (t, d) => I.pluck(t, 84, d, { gain: 0.035, decay: 0.12, bright: 0.9, wet: 0.05 }),
  tab: (t, d) => { I.pluck(t, 79, d, { gain: 0.04, decay: 0.2, wet: 0.1 }); I.pluck(t + 0.05, 86, d, { gain: 0.03, decay: 0.25, wet: 0.1 }); },
  open: (t, d) => { I.wind(t, 0.35, d, { gain: 0.05, center: 1400 }); I.bell(t + 0.05, 88, d, { gain: 0.025, decay: 0.9 }); },
  close: (t, d) => I.wind(t, 0.25, d, { gain: 0.04, center: 700 }),
  page: (t, d) => I.wind(t, 0.22, d, { gain: 0.06, center: 2600 }),
  send: (t, d) => { I.pluck(t, 76, d, { gain: 0.05, decay: 0.3, wet: 0.2 }); I.pluck(t + 0.06, 83, d, { gain: 0.04, decay: 0.4, wet: 0.2 }); },
  receive: (t, d) => { I.bell(t, 81, d, { gain: 0.035, decay: 1.4, wet: 0.5 }); I.bell(t + 0.12, 88, d, { gain: 0.025, decay: 1.6, wet: 0.5 }); },
  tick: (t, d) => I.pluck(t, pick([91, 93, 96]), d, { gain: 0.008, decay: 0.05, bright: 1, wet: 0 }),
  swipe: (t, d) => I.wind(t, 0.18, d, { gain: 0.05, center: 1800 }),
  coin: (t, d) => { I.bell(t, 96, d, { gain: 0.05, decay: 0.5, ratio: 5.1, wet: 0.2 }); I.bell(t + 0.07, 101, d, { gain: 0.045, decay: 0.7, ratio: 5.1, wet: 0.2 }); },
  buy: (t, d) => { [96, 100, 103].forEach((n, i) => I.bell(t + i * 0.06, n, d, { gain: 0.04, decay: 0.6, ratio: 5.1, wet: 0.2 })); I.frame(t, d, { gain: 0.08 }); },
  gift: (t, d) => [79, 83, 86, 91].forEach((n, i) => I.pluck(t + i * 0.08, n, d, { gain: 0.045, decay: 0.9, wet: 0.4 })),
  affUp: (t, d) => [72, 76, 79, 84].forEach((n, i) => I.bell(t + i * 0.09, n + 5, d, { gain: 0.035, decay: 1.6, wet: 0.6 })),
  affDown: (t, d) => [76, 72, 69].forEach((n, i) => I.pluck(t + i * 0.12, n, d, { gain: 0.045, decay: 0.9, bright: 0.3, wet: 0.4 })),
  skill: (t, d) => { I.choir(t, [67, 74], 1.4, d, { gain: 0.05 }); [79, 83, 86, 91, 95].forEach((n, i) => I.bell(t + 0.1 + i * 0.07, n, d, { gain: 0.03, decay: 2 })); },
  levelUp: (t, d) => { I.brass(t, [60, 67, 72], 0.5, d, { gain: 0.05 }); I.brass(t + 0.35, [65, 69, 77], 0.9, d, { gain: 0.05 }); I.taiko(t, d, { gain: 0.3 }); },
  item: (t, d) => { I.bell(t, 84, d, { gain: 0.04, decay: 1 }); I.bell(t + 0.1, 91, d, { gain: 0.035, decay: 1.4 }); },
  equip: (t, d) => { I.frame(t, d, { gain: 0.12 }); I.pluck(t + 0.02, 55, d, { gain: 0.06, decay: 0.3, bright: 0.2 }); },
  travel: (t, d) => { I.wind(t, 1.2, d, { gain: 0.06, center: 800 }); I.taiko(t + 0.05, d, { gain: 0.25, pitch: 60 }); I.bell(t + 0.4, 74, d, { gain: 0.03, decay: 2 }); },
  battleStart: (t, d) => { I.taiko(t, d, { gain: 0.5, pitch: 60 }); I.taiko(t + 0.22, d, { gain: 0.45, pitch: 70 }); I.brass(t + 0.1, [50, 57, 62], 0.8, d, { gain: 0.06 }); },
  hit: (t, d) => { I.taiko(t, d, { gain: 0.35, pitch: 110, wet: 0.1 }); I.hat(t, d, { gain: 0.12 }); },
  crit: (t, d) => { I.taiko(t, d, { gain: 0.5, pitch: 90 }); I.wind(t, 0.25, d, { gain: 0.08, center: 3000 }); I.bell(t + 0.02, 98, d, { gain: 0.04, decay: 0.6, ratio: 6.3 }); },
  miss: (t, d) => I.wind(t, 0.28, d, { gain: 0.06, center: 2200 }),
  magic: (t, d) => { I.choir(t, [74, 81], 0.8, d, { gain: 0.04 }); [86, 90, 93, 98].forEach((n, i) => I.bell(t + i * 0.05, n, d, { gain: 0.025, decay: 1.2 })); I.wind(t, 0.6, d, { gain: 0.04, center: 2000 }); },
  heal: (t, d) => { I.pad(t, [72, 76, 79], 1.2, d, { gain: 0.05, bright: 0.7 }); I.bell(t + 0.2, 91, d, { gain: 0.03, decay: 1.8 }); },
  guard: (t, d) => { I.bell(t, 62, d, { gain: 0.06, decay: 0.8, ratio: 1.41, wet: 0.3 }); I.frame(t, d, { gain: 0.1 }); },
  enemyHit: (t, d) => { I.taiko(t, d, { gain: 0.45, pitch: 55 }); I.pluck(t, 40, d, { gain: 0.06, decay: 0.3, bright: 0.1 }); },
  victory: (t, d) => { [[62, 69, 74], [65, 72, 77], [67, 74, 79]].forEach((c, i) => I.brass(t + i * 0.28, c, i === 2 ? 1.6 : 0.3, d, { gain: 0.05 })); I.taiko(t + 0.56, d, { gain: 0.4 }); },
  defeat: (t, d) => { I.choir(t, [50, 53], 2.4, d, { gain: 0.05 }); I.bell(t, 38, d, { gain: 0.06, decay: 4, ratio: 2.7 }); },
  error: (t, d) => { I.pluck(t, 52, d, { gain: 0.06, decay: 0.25, bright: 0.2 }); I.pluck(t + 0.1, 51, d, { gain: 0.06, decay: 0.35, bright: 0.2 }); },
  notify: (t, d) => I.bell(t, 86, d, { gain: 0.03, decay: 1.2 }),
  sync: (t, d) => [84, 91].forEach((n, i) => I.pluck(t + i * 0.07, n, d, { gain: 0.03, decay: 0.5 })),
  chapter: (t, d) => { I.choir(t, [62, 69, 74], 3, d, { gain: 0.05 }); I.bell(t, 50, d, { gain: 0.06, decay: 5, ratio: 2 }); I.taiko(t, d, { gain: 0.5, pitch: 50 }); },
  unlock: (t, d) => { I.bell(t, 79, d, { gain: 0.04, decay: 1.2 }); I.bell(t + 0.15, 86, d, { gain: 0.04, decay: 1.8 }); },
};
export const SFX_NAMES = Object.keys(SFX);

// ---------- 시작 ----------
/** 앱 시작 시 한 번: 첫 터치/클릭에 소리 켜기, 버튼 클릭음, 화면 숨김 시 일시정지 */
export function initAudio() {
  const unlock = () => {
    if (!ensure()) return;
    A.unlocked = true;
    if (A.pending !== undefined) { const k = A.pending; A.pending = undefined; playTrack(k); }
  };
  ['pointerdown', 'keydown', 'touchend'].forEach((ev) => window.addEventListener(ev, unlock, { capture: true, passive: true }));
  // 버튼 클릭음 (전용 효과음이 있는 버튼은 data-sfx로 지정, data-sfx="" 은 무음)
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button, .btn, a.tab, [role=button]');
    if (!b || b.disabled) return;
    const name = b.dataset.sfx ?? (b.closest('.tabbar, nav') ? 'tab' : 'click');
    if (name) sfx(name);
  }, true);
  document.addEventListener('visibilitychange', () => {
    if (!A.ctx) return;
    if (document.visibilityState === 'hidden') A.ctx.suspend().catch(() => {});
    else if (A.unlocked) A.ctx.resume().catch(() => {});
  });
}

/**
 * 테스트용: 곡이나 효과음을 소리 없이(오프라인) 만들어 보고 최대 음량·평균 음량을 잰다.
 * @returns { peak, rms, errors }
 */
export async function _renderOffline(kind, key, sec = 8) {
  const saved = { ...A };
  const ctx = new OfflineAudioContext(2, Math.floor(44100 * sec), 44100);
  build(ctx);
  A.master.gain.value = 0.8; A.bgm.gain.value = 0.45; A.sfx.gain.value = 0.7;
  let errors = 0;
  try {
    if (kind === 'track') {
      const p = new Player(key); p.gain.gain.value = 1; p.next = 0.05;
      const s16 = 60 / p.tr.bpm / 4;
      while (p.next < sec - 0.5) { p.play(p.step, p.next, s16); p.step++; p.next += s16; }
    } else { SFX[key](0.05, A.sfx); }
  } catch (e) { errors++; console.error(e); }
  Object.assign(A, saved); // 예약은 끝났으니 바로 원래 소리 경로로 되돌림 (실행 중인 음악과 섞이지 않게)
  const buf = await ctx.startRendering();
  let peak = 0, sum = 0;
  for (let c = 0; c < 2; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sum += v * v; } }
  return { peak, rms: Math.sqrt(sum / (buf.length * 2)), errors };
}
export function _debug() { return { cur: A.cur?.key || null, unlocked: A.unlocked, scene: A.scene, state: A.ctx?.state || null }; }
