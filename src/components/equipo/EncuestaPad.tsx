// La Encuesta en el celular del equipo: botón (buzzer), escribir la respuesta y ver el tablero.
import { useEffect, useRef, useState } from 'react';
import { FaCheck, FaPaperPlane, FaRobot, FaTimes } from 'react-icons/fa';
import { TEAM_COLORS } from '../../lib/teamgame';
import type { FeudView, PublicState } from '../../lib/teamgame';

const Img3D = ({ name, className = '', float = false }: { name: string; className?: string; float?: boolean }) => (
  <img src={`/3d/${name}.png`} alt="" aria-hidden="true" draggable={false} className={`img-3d object-contain ${float ? 'float' : ''} ${className}`} />
);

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
  const label = ok ? `¡${f.answers[l.idx]?.text ?? 'Correcto'}!` : l.verdict === 'repeat' ? 'Esa ya salió' : l.verdict === 'timeout' ? 'Se acabó el tiempo' : l.verdict === 'retry' ? 'Vuelvan a mandarla' : 'No está en el tablero';
  return (
    <div key={l.key} className={`rounded-xl p-3 text-left flex items-center gap-3 ${ok ? 'bg-ok/15' : 'bg-bad/15'}`}>
      <span className={`w-10 h-10 rounded-full flex items-center justify-center text-xl shrink-0 ${ok ? 'bg-ok text-bg' : 'bg-bad text-white'}`}>{ok ? <FaCheck /> : <FaTimes />}</span>
      <div className="min-w-0">
        <p className="text-xs text-muted font-semibold truncate">{who}{l.heard ? ` escribió “${l.heard}”` : ''}</p>
        <p className={`font-display font-bold text-lg ${ok ? 'text-ok' : 'text-bad'}`}>{label}</p>
      </div>
    </div>
  );
}

/** Cuadro para escribir la respuesta (se manda con Enter o con el botón). */
function AnswerBox({ disabled, color, onSend }: { disabled: boolean; color: string; onSend: (text: string) => void }) {
  const [text, setText] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!disabled) ref.current?.focus(); }, [disabled]);
  return (
    <form className="w-full flex flex-col gap-3" onSubmit={e => { e.preventDefault(); if (text.trim() && !disabled) { onSend(text.trim()); setText(''); } }}>
      <input ref={ref} value={text} onChange={e => setText(e.target.value)} disabled={disabled} maxLength={60}
        autoComplete="off" autoCorrect="off" enterKeyHint="send" placeholder="Escriban su respuesta"
        className="w-full bg-surface rounded-xl px-4 py-4 text-2xl font-display font-semibold text-center outline-none focus:ring-4 focus:ring-gold placeholder:text-muted disabled:opacity-50" />
      <button disabled={disabled || !text.trim()} className={`btn ${color} text-white w-full text-2xl !py-4 disabled:opacity-40`}>
        <FaPaperPlane /> Enviar respuesta
      </button>
    </form>
  );
}

/* ---------- Pantalla del celular ---------- */

export default function EncuestaPad({ s, teamId, locked, countdown, onAct, onAnswer }: {
  s: PublicState;
  teamId: number;
  locked: boolean;
  countdown: React.ReactNode;
  onAct: (type: 'buzz' | 'ready') => void;
  onAnswer: (p: { text: string }) => void;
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
        <p className="font-semibold">Pasa al frente <b className="font-display text-xl">{f.reps[teamId]}</b> con este celular. El primero en tocar el botón se queda con el tablero.</p>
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
      <p className="text-center text-muted font-semibold">{locked ? 'Esperando…' : 'El primero en tocarlo se queda con el tablero'}</p>
    </>);
  }

  // Contestar (jugando o robando)
  const myTurn = f.turnTeam === teamId;
  const waiting = f.judging || sent === s.seq;
  const send = (text: string) => { setSent(s.seq); onAnswer({ text }); };
  return wrap(<>
    {header}
    <div className="flex items-center justify-between gap-3">
      {f.stage === 'play' ? <Strikes n={f.strikes} /> : <span className="text-sm font-semibold text-gold">¡Oportunidad de robar!</span>}
      {!f.judging && countdown}
    </div>
    <LastVerdict s={s} f={f} teamId={teamId} />
    {myTurn ? (
      <div className="flex-1 flex flex-col items-center justify-center gap-4 py-2">
        <p className="text-lg font-semibold text-center">
          {f.stage === 'steal' ? 'Una sola oportunidad. Pónganse de acuerdo:' : 'Escribe la respuesta:'} <b className={`font-display text-2xl ${color.text}`}>{f.stage === 'steal' ? 'todo el equipo' : f.speaker}</b>
        </p>
        {waiting ? (
          <div className="flex flex-col items-center gap-3 py-8">
            <FaRobot className="text-6xl text-gold animate-pulse" />
            <p className="font-display font-bold text-2xl">La IA está revisando…</p>
          </div>
        ) : (
          <AnswerBox disabled={waiting} color={color.bg} onSend={send} />
        )}
      </div>
    ) : (
      <div className="bg-surface rounded-xl p-5 text-center">
        <p className="font-display font-bold text-xl">Contesta {f.stage === 'steal' ? turnName : `${f.speaker} (${turnName})`}</p>
        <p className="text-muted font-semibold mt-1">
          {f.judging ? 'La IA está revisando su respuesta…' : f.stage === 'play' ? 'Si llegan a 3 tachas, ustedes tienen una oportunidad de robar. ¡Piensen respuestas!' : 'Si no atinan, ustedes se quedan con los puntos.'}
        </p>
      </div>
    )}
    <MiniBoard f={f} />
  </>);
}
