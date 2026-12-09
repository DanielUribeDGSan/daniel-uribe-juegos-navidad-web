// La Encuesta en el celular del equipo: botón (buzzer), mantener presionado para hablar,
// decidir si juegan o pasan y ver el tablero.
import { useEffect, useRef, useState } from 'react';
import { FaCheck, FaKeyboard, FaMicrophone, FaRobot, FaTimes } from 'react-icons/fa';
import { TEAM_COLORS } from '../../lib/teamgame';
import type { FeudView, PublicState } from '../../lib/teamgame';

const Img3D = ({ name, className = '', float = false }: { name: string; className?: string; float?: boolean }) => (
  <img src={`/3d/${name}.png`} alt="" aria-hidden="true" draggable={false} className={`img-3d object-contain ${float ? 'float' : ''} ${className}`} />
);

/* ---------- Micrófono ---------- */

// El permiso del micrófono se pide una vez y el stream se reutiliza (para no preguntar en cada respuesta).
let micStream: MediaStream | null = null;
async function getMic(): Promise<MediaStream> {
  if (micStream && micStream.getAudioTracks().some(t => t.readyState === 'live')) return micStream;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Este navegador no deja usar el micrófono (se necesita https).');
  micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  return micStream;
}

const pickMime = () => {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return options.find(m => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m)) || '';
};

const blobToBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(',')[1] || '');
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

const MAX_SECONDS = 8;

/** Botón grande: mientras está presionado graba; al soltar manda el audio. */
function PushToTalk({ disabled, color, onAudio }: { disabled: boolean; color: string; onAudio: (data: string, mime: string) => void }) {
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const pressing = useRef(false);
  const recRef = useRef<MediaRecorder | null>(null);
  const startedAt = useRef(0);
  const maxTimer = useRef<number | undefined>(undefined);

  const stop = () => {
    pressing.current = false;
    clearTimeout(maxTimer.current);
    if (recRef.current?.state === 'recording') recRef.current.stop();
    setRecording(false);
  };

  const start = async (e: React.PointerEvent) => {
    e.preventDefault();
    if (disabled || recording) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    pressing.current = true;
    setError('');
    try {
      const stream = await getMic();
      if (!pressing.current) { setError('Listo, micrófono activado. Ahora mantén presionado y habla.'); return; }
      const mime = pickMime();
      const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = ev => { if (ev.data.size) chunks.push(ev.data); };
      rec.onstop = async () => {
        const blob = new Blob(chunks, { type: rec.mimeType || mime || 'audio/webm' });
        if (Date.now() - startedAt.current < 500 || blob.size < 800) { setError('Mantén presionado mientras hablas.'); return; }
        onAudio(await blobToBase64(blob), blob.type);
      };
      recRef.current = rec;
      rec.start();
      startedAt.current = Date.now();
      setRecording(true);
      navigator.vibrate?.(40);
      maxTimer.current = window.setTimeout(stop, MAX_SECONDS * 1000);
    } catch (err) {
      pressing.current = false;
      setError((err as Error)?.name === 'NotAllowedError' ? 'Permite el micrófono en el navegador para contestar con voz.' : (err as Error).message || 'No se pudo usar el micrófono.');
    }
  };

  useEffect(() => () => clearTimeout(maxTimer.current), []);

  return (
    <div className="flex flex-col items-center gap-3 w-full">
      <button
        type="button"
        disabled={disabled}
        onPointerDown={start}
        onPointerUp={stop}
        onPointerCancel={stop}
        onContextMenu={e => e.preventDefault()}
        className={`ptt ${recording ? 'is-recording' : ''} ${color}`}
        aria-label="Mantén presionado y di tu respuesta"
      >
        <FaMicrophone className="text-6xl" />
        <span className="font-display font-bold text-lg leading-tight">{recording ? 'Te escucho… suelta al terminar' : 'Mantén presionado y habla'}</span>
      </button>
      {error && <p className="text-sm font-semibold text-gold text-center">{error}</p>}
    </div>
  );
}

/** Para la sala de espera: pide el permiso del micrófono antes de empezar. */
export function MicCheck() {
  const [status, setStatus] = useState<'idle' | 'ok' | 'error'>(micStream ? 'ok' : 'idle');
  const [msg, setMsg] = useState('');
  return (
    <div className="w-full max-w-sm bg-surface rounded-xl p-4 mb-4 flex flex-col gap-2 text-left">
      <p className="font-semibold flex items-center gap-2"><FaMicrophone className="text-accent-soft" /> En este juego contestan con voz</p>
      {status === 'ok' ? (
        <p className="text-ok font-semibold flex items-center gap-2"><FaCheck /> Micrófono listo</p>
      ) : (
        <button className="btn btn-ghost" onClick={async () => {
          try { await getMic(); setStatus('ok'); } catch (e) { setStatus('error'); setMsg((e as Error).message); }
        }}>Activar micrófono</button>
      )}
      {status === 'error' && <p className="text-sm text-bad font-semibold">{msg || 'No se pudo activar. Revisa los permisos del navegador.'}</p>}
    </div>
  );
}

/* ---------- Sonidos cortos ---------- */

let ctx: AudioContext | null = null;
function beep(ok: boolean) {
  try {
    ctx = ctx || new (window.AudioContext || (window as any).webkitAudioContext)();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const t = ctx.currentTime;
    o.type = ok ? 'triangle' : 'sawtooth';
    o.frequency.setValueAtTime(ok ? 880 : 150, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (ok ? 0.7 : 0.6));
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + 0.8);
  } catch { /* sin audio */ }
}

/* ---------- Piezas ---------- */

function MiniBoard({ f }: { f: FeudView }) {
  return (
    <div className="bg-surface rounded-xl p-2 grid grid-cols-1 gap-1.5">
      {f.answers.map((a, i) => (
        <div key={i} className={`flex items-center gap-3 rounded-md px-3 py-2 ${a.text !== null ? (a.team ? 'bg-[#F6EFDD] text-[#12301F]' : 'bg-[#CFC7B3] text-[#3A4A40]') : 'bg-accent-deep/70'}`}>
          <span className={`w-7 h-7 rounded-full flex items-center justify-center font-mono font-bold text-sm ${a.text !== null ? 'bg-[#12301F] text-gold' : 'bg-bg text-gold'}`}>{i + 1}</span>
          <span className="flex-1 min-w-0 truncate text-left font-display font-semibold uppercase">{a.text ?? ''}</span>
          {a.points !== null && <span className="font-mono font-bold">{a.points}</span>}
        </div>
      ))}
    </div>
  );
}

function Strikes({ n }: { n: number }) {
  return (
    <div className="flex gap-1.5">
      {[0, 1, 2].map(i => (
        <span key={i} className={`w-7 h-7 rounded-md flex items-center justify-center text-sm ${i < n ? 'bg-bad text-white' : 'bg-white/10 text-white/25'}`}><FaTimes /></span>
      ))}
    </div>
  );
}

function LastVerdict({ s, f, teamId }: { s: PublicState; f: FeudView; teamId: number }) {
  const l = f.last;
  if (!l) return null;
  const ok = l.verdict === 'correct';
  const mine = l.team === teamId;
  const who = mine ? l.speaker : s.teams.find(t => t.id === l.team)?.name;
  const label = ok ? `¡${f.answers[l.idx]?.text ?? 'Correcto'}!` : l.verdict === 'repeat' ? 'Esa ya salió' : l.verdict === 'timeout' ? 'Se acabó el tiempo' : l.verdict === 'retry' ? 'No se entendió, repitan' : 'No está en el tablero';
  return (
    <div key={l.key} className={`rounded-xl p-3 text-left flex items-center gap-3 ${ok ? 'bg-ok/15' : 'bg-bad/15'}`}>
      <span className={`w-10 h-10 rounded-full flex items-center justify-center text-xl shrink-0 ${ok ? 'bg-ok text-bg' : 'bg-bad text-white'}`}>{ok ? <FaCheck /> : <FaTimes />}</span>
      <div className="min-w-0">
        <p className="text-xs text-muted font-semibold truncate">{who}{l.heard ? ` dijo “${l.heard}”` : ''}</p>
        <p className={`font-display font-bold text-lg ${ok ? 'text-ok' : 'text-bad'}`}>{label}</p>
      </div>
    </div>
  );
}

function TypeFallback({ disabled, onSend }: { disabled: boolean; onSend: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  if (!open) {
    return <button onClick={() => setOpen(true)} className="text-sm text-muted font-semibold flex items-center gap-2 mx-auto py-2"><FaKeyboard /> ¿No funciona el micrófono? Escribir</button>;
  }
  return (
    <form className="flex gap-2 w-full" onSubmit={e => { e.preventDefault(); if (text.trim()) { onSend(text.trim()); setText(''); } }}>
      <input value={text} onChange={e => setText(e.target.value)} disabled={disabled} autoFocus placeholder="Su respuesta"
        className="flex-1 min-w-0 bg-surface rounded-full px-4 py-3 font-semibold outline-none focus:ring-2 focus:ring-accent placeholder:text-muted" />
      <button disabled={disabled || !text.trim()} className="btn btn-primary !px-5">Enviar</button>
    </form>
  );
}

/* ---------- Pantalla del celular ---------- */

export default function EncuestaPad({ s, teamId, locked, countdown, onAct, onAnswer }: {
  s: PublicState;
  teamId: number;
  locked: boolean;
  countdown: React.ReactNode;
  onAct: (type: 'buzz' | 'play' | 'cede' | 'ready') => void;
  onAnswer: (p: { data?: string; mime?: string; text?: string }) => void;
}) {
  const f = s.feud!;
  const me = s.teams.find(t => t.id === teamId);
  const color = TEAM_COLORS[teamId];
  const rivalId = teamId === 1 ? 2 : 1;
  const rival = s.teams.find(t => t.id === rivalId);
  const turnName = s.teams.find(t => t.id === f.turnTeam)?.name ?? '';
  const [sent, setSent] = useState(0); // seq en el que mandamos respuesta
  useEffect(() => {
    // Si la pantalla no la recibió (no cambió nada), dejar contestar otra vez
    if (!sent) return;
    const t = setTimeout(() => setSent(0), 7000);
    return () => clearTimeout(t);
  }, [sent]);

  // Sonido y vibración con cada respuesta
  const lastKey = f.last?.key ?? 0;
  useEffect(() => {
    const v = f.last?.verdict;
    if (!v || v === 'retry') return;
    beep(v === 'correct');
    navigator.vibrate?.(v === 'correct' ? [60, 40, 60] : [300]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastKey]);

  const header = (
    <div className="bg-surface rounded-xl p-4 flex items-center gap-3">
      <div className="flex-1 min-w-0 text-left">
        <p className="text-xs text-gold font-semibold">Tablero {f.board}/{f.boardsPerRound} · Ronda {s.round}{f.multiplier > 1 ? ` · ×${f.multiplier}` : ''}</p>
        <p className="font-display font-semibold text-lg leading-snug">{f.question}</p>
      </div>
      <div className="text-right shrink-0">
        <p className="text-[10px] text-muted font-semibold">EN JUEGO</p>
        <p className="font-mono font-bold text-2xl text-gold">{f.pot}</p>
      </div>
    </div>
  );

  const scores = (
    <div className="grid grid-cols-2 gap-2">
      {[me, rival].map(t => t && (
        <div key={t.id} className={`rounded-lg px-3 py-2 flex items-center justify-between ${TEAM_COLORS[t.id].bg} text-white ${t.id === teamId ? 'ring-2 ring-white/70' : 'opacity-85'}`}>
          <span className="font-semibold truncate text-sm">{t.id === teamId ? 'Ustedes' : t.name}</span>
          <span className="font-mono font-bold">{t.score}</span>
        </div>
      ))}
    </div>
  );

  const wrap = (children: React.ReactNode) => (
    <div className="relative z-10 min-h-[100dvh] flex flex-col pt-20 px-3 pb-4 gap-3">{children}</div>
  );

  // Presentación del tablero
  if (s.phase === 'prep') {
    return wrap(<>
      {scores}
      <div className={`tile ${color.bg} p-6 text-white text-center flex flex-col items-center gap-2`}>
        <Img3D name="bell" float className="w-20 h-20" />
        <p className="text-sm font-semibold opacity-90">Tablero {f.board} de {f.boardsPerRound} · {s.category}</p>
        <h2 className="font-display font-bold text-3xl">¡Nuevo tablero!</h2>
        <p className="font-semibold">Pasa al frente <b className="font-display text-xl">{f.reps[teamId]}</b> con este celular.</p>
      </div>
      <div className="self-center">{countdown}</div>
    </>);
  }

  // Cambio de jugador
  if (s.phase === 'switch') {
    const mine = f.control === teamId;
    return wrap(<>
      {header}
      <LastVerdict s={s} f={f} teamId={teamId} />
      {mine ? (
        <div className={`tile ${color.bg} p-6 text-white text-center flex flex-col items-center gap-3`}>
          <Img3D name="phone" float className="w-16 h-16" />
          <h2 className="font-display font-bold text-2xl">Cambio de jugador</h2>
          <p className="font-semibold opacity-90">Pásale el celular a</p>
          <p className="font-display font-bold text-4xl">{f.speaker}</p>
          {countdown}
          <button onClick={() => onAct('ready')} disabled={locked} className="btn bg-white text-bg w-full text-xl !py-3">Ya lo tengo</button>
        </div>
      ) : (
        <div className="bg-surface rounded-xl p-5 text-center">
          <p className="font-display font-bold text-xl">{rival?.name} cambia de jugador</p>
          <p className="text-muted font-semibold mt-1">Si llegan a 3 tachas, ustedes pueden robar. ¡Piensen respuestas!</p>
        </div>
      )}
      <Strikes n={f.strikes} />
      <MiniBoard f={f} />
    </>);
  }

  // Se reparten los puntos
  if (f.stage === 'reveal') {
    const won = f.winner === teamId;
    return wrap(<>
      {scores}
      <div className={`tile ${won ? 'bg-ok/90' : 'bg-surface-high'} p-5 text-white text-center`}>
        <Img3D name={won ? 'trophy' : 'snowman'} float className="w-16 h-16 mx-auto" />
        <h2 className="font-display font-bold text-3xl mt-2">{f.winner ? (won ? `¡Ganaron ${f.won} puntos!` : `${rival?.name} se lleva ${f.won}`) : 'Nadie se llevó los puntos'}</h2>
      </div>
      <p className="text-sm text-muted font-semibold">{f.question}</p>
      <MiniBoard f={f} />
    </>);
  }

  // Botón: el primero que lo toque contesta
  if (f.stage === 'buzz') {
    return wrap(<>
      {header}
      <p className="font-semibold">Al frente: <b className={`font-display text-xl ${color.text}`}>{f.reps[teamId]}</b> vs <b className={TEAM_COLORS[rivalId].text}>{f.reps[rivalId]}</b></p>
      <div className="flex-1 flex items-center justify-center py-4">
        <button
          type="button"
          disabled={locked}
          onPointerDown={e => { e.preventDefault(); if (!locked) { navigator.vibrate?.(80); onAct('buzz'); } }}
          onContextMenu={e => e.preventDefault()}
          className="buzzer"
          aria-label="Botón"
        >
          {locked ? '¡Tocado!' : '¡BOTÓN!'}
        </button>
      </div>
      <p className="text-center text-muted font-semibold">{locked ? 'Esperando…' : 'El primero en tocarlo contesta'}</p>
    </>);
  }

  // Decidir si juegan o pasan
  if (f.stage === 'decide') {
    const mine = f.control === teamId;
    return wrap(<>
      {header}
      <LastVerdict s={s} f={f} teamId={teamId} />
      {mine ? (
        <div className={`tile ${color.bg} p-6 text-white text-center flex flex-col gap-3`}>
          <h2 className="font-display font-bold text-3xl">¡Ganaron el botón!</h2>
          <p className="font-semibold opacity-90">¿Juegan este tablero o se lo pasan a {rival?.name}?</p>
          <div className="self-center">{countdown}</div>
          <button onClick={() => onAct('play')} disabled={locked} className="btn bg-white text-bg text-2xl !py-4">¡Jugamos!</button>
          <button onClick={() => onAct('cede')} disabled={locked} className="btn btn-ghost text-lg">Le pasamos</button>
        </div>
      ) : (
        <div className="bg-surface rounded-xl p-5 text-center">
          <p className="font-display font-bold text-xl">{rival?.name} ganó el botón</p>
          <p className="text-muted font-semibold mt-1">Están decidiendo si juegan o les pasan el tablero.</p>
        </div>
      )}
      <MiniBoard f={f} />
    </>);
  }

  // Contestar (mano a mano, jugando o robando)
  const myTurn = f.turnTeam === teamId;
  const waiting = f.judging || sent === s.seq;
  const send = (p: { data?: string; mime?: string; text?: string }) => { setSent(s.seq); onAnswer(p); };
  return wrap(<>
    {header}
    <div className="flex items-center justify-between gap-3">
      {f.stage === 'play' ? <Strikes n={f.strikes} /> : <span className="text-sm font-semibold text-gold">{f.stage === 'steal' ? '¡Oportunidad de robar!' : 'Mano a mano'}</span>}
      {!f.judging && countdown}
    </div>
    <LastVerdict s={s} f={f} teamId={teamId} />
    {myTurn ? (
      <div className="flex-1 flex flex-col items-center justify-center gap-4 py-2">
        <p className="text-lg font-semibold text-center">
          {f.stage === 'steal' ? 'Pónganse de acuerdo. Contesta:' : 'Contesta:'} <b className={`font-display text-2xl ${color.text}`}>{f.stage === 'steal' ? 'todo el equipo' : f.speaker}</b>
        </p>
        {waiting ? (
          <div className="flex flex-col items-center gap-3 py-8">
            <FaRobot className="text-6xl text-gold animate-pulse" />
            <p className="font-display font-bold text-2xl">La IA está revisando…</p>
          </div>
        ) : (
          <>
            <PushToTalk disabled={locked} color={color.bg} onAudio={(data, mime) => send({ data, mime })} />
            <TypeFallback disabled={waiting} onSend={text => send({ text })} />
          </>
        )}
      </div>
    ) : (
      <div className="bg-surface rounded-xl p-5 text-center">
        <p className="font-display font-bold text-xl">Contesta {f.stage === 'steal' ? turnName : `${f.speaker} (${turnName})`}</p>
        <p className="text-muted font-semibold mt-1">
          {f.judging ? 'La IA está revisando su respuesta…' : f.stage === 'play' ? 'Si llegan a 3 tachas, ustedes pueden robar.' : 'Escuchen bien.'}
        </p>
      </div>
    )}
    <MiniBoard f={f} />
  </>);
}
