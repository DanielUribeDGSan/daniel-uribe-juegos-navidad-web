// Sonidos y voz en el celular del equipo: "¡muy bien!", "¡uy, incorrecto!", aviso de que se acaba
// el tiempo, de quién es el turno, pujas, premios...
// Los celulares solo dejan sonar audio después de que la persona toca la pantalla, así que
// el audio se activa con el primer toque (por ejemplo al tocar «Listo» al registrarse).
import { useEffect, useRef } from 'react';
import { isSimultaneous, roundStat, type PublicState } from '../../lib/teamgame';
import FRASES from './voz.json';

/* ---------- Audio ---------- */

let ctx: AudioContext | null = null;
let unlocked = false;
let voice: SpeechSynthesisVoice | null = null;

const pickVoice = () => {
  const all = window.speechSynthesis?.getVoices() ?? [];
  voice = all.find(v => v.lang === 'es-MX') ?? all.find(v => v.lang.startsWith('es-US')) ?? all.find(v => v.lang.startsWith('es')) ?? null;
};

/** Activa el audio con el primer toque en la pantalla. */
export function installAudioUnlock() {
  if (typeof window === 'undefined') return;
  if (window.speechSynthesis) { pickVoice(); window.speechSynthesis.onvoiceschanged = pickVoice; }
  const unlock = () => {
    try {
      ctx = ctx || new (window.AudioContext || (window as any).webkitAudioContext)();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      if (!unlocked && window.speechSynthesis) {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        window.speechSynthesis.speak(u); // iOS: la voz se habilita dentro de un toque
      }
      unlocked = true;
    } catch { /* sin audio */ }
  };
  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock);
  return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); };
}

function tone(freq: number, start: number, dur: number, type: OscillatorType = 'sine', gain = 0.25, slideTo?: number) {
  if (!ctx) return;
  const t0 = ctx.currentTime + start;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(gain, t0 + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.05);
}

const safe = (fn: () => void) => () => { try { fn(); } catch { /* sin audio */ } };

export const sfx = {
  correct: safe(() => { tone(880, 0, 0.7, 'triangle', 0.3); tone(1320, 0.1, 0.7, 'sine', 0.15); }),
  wrong: safe(() => { tone(150, 0, 0.6, 'sawtooth', 0.22); }),
  warn: safe(() => { tone(988, 0, 0.16, 'square', 0.12); tone(988, 0.2, 0.16, 'square', 0.12); }),
  tick: safe(() => { tone(1320, 0, 0.08, 'square', 0.1); }),
  timeUp: safe(() => { tone(440, 0, 0.8, 'sawtooth', 0.18, 220); }),
  turn: safe(() => { tone(660, 0, 0.15, 'triangle', 0.22); tone(990, 0.14, 0.3, 'triangle', 0.22); }),
  fanfare: safe(() => { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.4, 'triangle', 0.22)); }),
  outbid: safe(() => { tone(700, 0, 0.12, 'square', 0.15, 400); tone(500, 0.13, 0.2, 'square', 0.15, 300); }),
};

export type Frase = keyof typeof FRASES;

/* Frases pregrabadas (public/voz/<clave>.mp3) con la misma voz del presentador. */
const buffers = new Map<Frase, Promise<AudioBuffer>>();
const load = (k: Frase) => {
  let p = buffers.get(k);
  if (!p) {
    p = fetch(`/voz/${k}.mp3`).then(r => { if (!r.ok) throw new Error(); return r.arrayBuffer(); }).then(b => ctx!.decodeAudioData(b));
    p.catch(() => buffers.delete(k));
    buffers.set(k, p);
  }
  return p;
};

let current: AudioBufferSourceNode | null = null;
let gen = 0;

const speakSystem = (text: string) => {
  const synth = window.speechSynthesis;
  if (!synth) return;
  const u = new SpeechSynthesisUtterance(text);
  if (voice) u.voice = voice;
  u.lang = voice?.lang ?? 'es-MX';
  synth.speak(u);
};

/** Dice una frase. Corta la anterior para que siempre se escuche lo más reciente. */
export function say(k: Frase) {
  if (!unlocked || !ctx) return;
  const my = ++gen;
  try { current?.stop(); } catch { /* ya terminó */ }
  load(k).then(buf => {
    if (my !== gen || !ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    current = src;
    src.start();
  }).catch(() => { if (my === gen) speakSystem(FRASES[k]); });
}

const PRAISE: Frase[] = ['bien1', 'bien2', 'bien3', 'bien4'];
const OOPS: Frase[] = ['mal1', 'mal2', 'mal3'];
const pick = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];

/* ---------- Narración del celular ---------- */

function narrate(p: PublicState, s: PublicState, teamId: number) {
  const entered = s.seq !== p.seq;
  const me = s.teams.find(t => t.id === teamId);
  const simul = isSimultaneous(s.game);
  const mine = simul || s.activeTeam === teamId;
  const f = s.feud, pf = p.feud;

  // Tiempo: aviso a los 10 s y pitidos al final, solo si nos toca jugar
  const myClock = s.phase === 'turn' && (
    s.game === 'encuesta' ? (f?.stage === 'play' || f?.stage === 'steal') && f.turnTeam === teamId
      : s.game === 'subasta' ? false
      : mine && !(simul && s.answered?.includes(teamId)));
  if (myClock && !entered && s.countdown !== p.countdown) {
    if (s.countdown === 10) { sfx.warn(); say('diez'); }
    else if (s.countdown <= 5 && s.countdown >= 1) sfx.tick();
    else if (s.countdown === 0) sfx.timeUp();
  }

  // Premio
  const n = s.prize?.draws?.[teamId] ?? 0;
  if (n > 0 && (p.prize?.draws?.[teamId] ?? 0) !== n) { sfx.fanfare(); say('paquete'); }

  if (!entered) {
    // Subasta: alguien les ganó la puja
    if (s.game === 'subasta' && s.phase === 'turn' && s.auction && p.auction && s.auction.highBid !== p.auction.highBid) {
      if (s.auction.highTeam === teamId) sfx.turn();
      else if (p.auction.highTeam === teamId) { sfx.outbid(); say('superada'); }
      else sfx.tick();
    }
    // Encuesta: respuesta revisada
    if (f?.last && f.last.key !== pf?.last?.key && f.last.team === teamId) {
      if (f.last.verdict === 'correct') say(pick(PRAISE));
      else if (f.last.verdict === 'wrong') say('noTablero');
      else if (f.last.verdict === 'timeout') say('tiempo');
    }
    if (f && pf && f.stage === 'play' && pf.stage === 'buzz') {
      if (f.control === teamId) { sfx.correct(); say('boton'); }
      else { sfx.wrong(); say('botonPerdido'); }
    }
    if (f && pf && f.stage === 'steal' && pf.stage !== 'steal' && f.turnTeam === teamId) {
      sfx.turn(); say('robar');
    }
    return;
  }

  switch (s.phase) {
    case 'prep':
      if (s.game === 'subasta') { sfx.turn(); say('almacen'); }
      else if (s.game === 'encuesta') { sfx.turn(); say('tablero'); }
      else if (mine) { sfx.turn(); say(simul ? 'todos' : 'lesToca'); }
      else say('otroEquipo');
      break;
    case 'turn':
      if (s.game === 'subasta' && p.phase === 'prep') { sfx.turn(); say('aPujar'); }
      else if ((s.game === 'mimica' || s.game === 'dibujo') && mine && s.result && p.phase === 'turn') {
        if (s.result.correct) { sfx.correct(); say(pick(PRAISE)); } else { sfx.wrong(); }
      } else if (s.game === 'mimica' || s.game === 'dibujo') {
        if (s.validatorTeam === teamId && p.phase !== 'turn') say('validan');
      }
      break;
    case 'feedback': {
      if (s.game === 'subasta') {
        const a = s.auction;
        if (a?.highTeam === teamId) {
          const profit = s.result?.points ?? 0;
          if (profit >= 0) { sfx.fanfare(); say('compraGana'); }
          else { sfx.wrong(); say('compraPierde'); }
        }
        break;
      }
      if (s.game === 'encuesta') {
        if (f?.winner === teamId) { sfx.fanfare(); say('tableroGanado'); }
        else if (f?.winner) sfx.wrong();
        break;
      }
      const r = simul ? s.results?.[teamId] : s.activeTeam === teamId ? s.result : null;
      if (!r) break;
      if (s.game === 'precio') {
        if (r.points >= 700) { sfx.correct(); say('muyCerca'); }
        else if (r.guess == null) { sfx.wrong(); say('sinPrecio'); }
        else { sfx.wrong(); say('lejos'); }
      } else if (r.correct) { sfx.correct(); say(pick(PRAISE)); }
      else { sfx.wrong(); say(r.kind === 'timeout' ? 'tiempo' : pick(OOPS)); }
      break;
    }
    case 'switch':
      if (s.game === 'encuesta') { if (f?.control === teamId) say('pasaCel'); }
      else if (mine) say('pasaCel');
      break;
    case 'round_end': {
      const w = s.prize?.winners ?? [];
      if (w.includes(teamId)) { sfx.fanfare(); say('rondaGanada'); }
      else say(s.game === 'subasta' && !roundStat(me, s.round).correct ? 'sinCompra' : 'rondaFin');
      break;
    }
    case 'finished': {
      const w = s.prize?.winners ?? [];
      sfx.fanfare();
      say(w.includes(teamId) ? 'ganaron' : 'fin');
      break;
    }
  }
}

/** Narra en el celular lo que le importa al equipo. */
export function usePhoneNarrator(s: PublicState | null, teamId: number) {
  const prev = useRef<PublicState | null>(null);
  useEffect(() => installAudioUnlock(), []);
  useEffect(() => {
    if (!s) return;
    const p = prev.current;
    prev.current = s;
    if (!p || p.sessionId !== s.sessionId) return;
    try { narrate(p, s, teamId); } catch { /* que el audio nunca rompa el juego */ }
  }, [s, teamId]);
}
