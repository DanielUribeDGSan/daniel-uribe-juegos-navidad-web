import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabase';
import { EV, TEAM_COLORS, channelName, formatTime, memberName, rankTeams } from '../../lib/teamgame';
import type { ActionType, GameKind, PublicState } from '../../lib/teamgame';
import DrawPad from './DrawPad';
import { FaCheck, FaCheckCircle, FaTimesCircle, FaSyncAlt, FaMobileAlt, FaTrophy, FaHourglassHalf, FaUserSecret, FaWifi } from 'react-icons/fa';
import { BsTriangleFill, BsDiamondFill, BsCircleFill, BsSquareFill } from 'react-icons/bs';

const GAMES: Record<GameKind, string> = { preguntas: 'Voodoo Trivia', mimica: 'Mímica Salvaje', dibujo: 'Dibujo Extremo' };

interface Registration { name: string; members: string[] }

const regKey = (g: string, s: string, t: number) => `tg_team_${g}_${s}_${t}`;

const readParams = () => {
  const p = new URLSearchParams(window.location.search);
  const g = p.get('g') as GameKind | null;
  const s = p.get('s');
  const t = parseInt(p.get('t') || '', 10);
  if (!g || !(g in GAMES) || !s || !(t >= 1 && t <= 4)) return null;
  return { game: g, sessionId: s, teamId: t };
};

const Screen = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => (
  <div className={`min-h-[100dvh] flex flex-col items-center justify-center p-6 text-center ${className}`}>{children}</div>
);

const Countdown = ({ value, big = false }: { value: number; big?: boolean }) => (
  <div className={`${big ? 'w-36 h-36 text-6xl' : 'w-20 h-20 text-3xl'} rounded-full border-8 border-orange-500 flex items-center justify-center font-black text-white`}>
    {value}
  </div>
);

export default function TeamPhone() {
  const [params] = useState(readParams);
  const [reg, setReg] = useState<Registration | null>(() => {
    if (!params) return null;
    try { return JSON.parse(localStorage.getItem(regKey(params.game, params.sessionId, params.teamId)) || 'null'); } catch { return null; }
  });
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<PublicState | null>(null);
  const [lastMsg, setLastMsg] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [sentSeq, setSentSeq] = useState<number | null>(null); // acción enviada en este seq
  const [chosen, setChosen] = useState<number | null>(null);

  const channelRef = useRef<RealtimeChannel | null>(null);
  const stateRef = useRef<PublicState | null>(null);
  const regRef = useRef(reg);
  regRef.current = reg;

  const send = useCallback((event: string, payload: unknown) => {
    channelRef.current?.send({ type: 'broadcast', event, payload });
  }, []);

  const sendJoin = useCallback(() => {
    if (!params || !regRef.current) return;
    send(EV.JOIN, { teamId: params.teamId, ...regRef.current });
  }, [params, send]);

  // Conexión con la pantalla principal
  useEffect(() => {
    if (!params) return;
    const ch = supabase.channel(channelName(params.game, params.sessionId), { config: { broadcast: { self: false } } });
    ch.on('broadcast', { event: EV.STATE }, ({ payload }) => {
      const s = payload as PublicState;
      stateRef.current = s;
      setState(s);
      setLastMsg(Date.now());
      const me = s.teams.find(t => t.id === params.teamId);
      if (regRef.current && me && !me.joined) sendJoin();
    });
    ch.subscribe(status => {
      if (status === 'SUBSCRIBED') {
        send(EV.HELLO, { teamId: params.teamId });
        sendJoin();
      }
    });
    channelRef.current = ch;
    const hb = setInterval(() => send(EV.HELLO, { teamId: params.teamId }), 3000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(hb); clearInterval(clock); supabase.removeChannel(ch); channelRef.current = null; };
  }, [params, send, sendJoin]);

  // Mantener la pantalla encendida
  useEffect(() => {
    let lock: any = null;
    const req = async () => { try { lock = await (navigator as any).wakeLock?.request('screen'); } catch { /* no soportado */ } };
    req();
    const onVis = () => { if (document.visibilityState === 'visible') req(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); lock?.release?.(); };
  }, []);

  // Vibrar cuando le toca al equipo o hay cambio de jugador
  const phaseKey = state ? `${state.phase}-${state.activeTeam}-${state.seq}` : '';
  useEffect(() => {
    if (!state || !params) return;
    setChosen(null);
    const mine = state.activeTeam === params.teamId;
    if (mine && (state.phase === 'prep' || state.phase === 'switch')) navigator.vibrate?.([200, 100, 200]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phaseKey]);

  /** Manda una acción y la reintenta hasta que la pantalla principal la procese. */
  const act = useCallback((type: ActionType, extra: { option?: number } = {}) => {
    const s = stateRef.current;
    if (!s || !params) return;
    const seq = s.seq;
    setSentSeq(seq);
    const payload = { teamId: params.teamId, type, seq, ...extra };
    send(EV.ACTION, payload);
    let tries = 0;
    const retry = setInterval(() => {
      tries++;
      if (stateRef.current?.seq !== seq || tries > 5) { clearInterval(retry); return; }
      send(EV.ACTION, payload);
    }, 1200);
  }, [params, send]);

  if (!params) {
    return <Screen><h1 className="text-2xl font-black">Escanea el QR de tu equipo en la pantalla principal.</h1></Screen>;
  }

  const color = TEAM_COLORS[params.teamId];

  /* ---------- Registro del equipo ---------- */
  if (!reg || editing) {
    return (
      <JoinForm
        game={params.game}
        teamId={params.teamId}
        initial={reg}
        onSave={r => {
          localStorage.setItem(regKey(params.game, params.sessionId, params.teamId), JSON.stringify(r));
          regRef.current = r;
          setReg(r);
          setEditing(false);
          send(EV.JOIN, { teamId: params.teamId, ...r });
        }}
      />
    );
  }

  const offline = !state || now - lastMsg > 6000;
  const header = (
    <div className={`fixed top-0 inset-x-0 z-20 flex items-center justify-between px-4 py-2 bg-[#191a24]/95 border-b-4 ${color.border}`}>
      <span className={`font-black uppercase ${color.text}`}>{reg.name}</span>
      <span className="text-xs font-bold text-gray-400 uppercase">{GAMES[params.game]}</span>
      <span className={`text-xs font-black flex items-center gap-1 ${offline ? 'text-red-400' : 'text-green-400'}`}>{offline ? <FaWifi className="opacity-50" /> : <FaWifi />}{offline ? 'sin conexión' : 'en línea'}</span>
    </div>
  );

  if (!state) {
    return (
      <>{header}
        <Screen>
          <div className="w-14 h-14 border-8 border-orange-500 border-t-transparent rounded-full animate-spin mb-6" />
          <h2 className="text-2xl font-black uppercase">Conectando con la pantalla…</h2>
          <p className="text-gray-400 font-bold mt-2">Asegúrate de que el juego esté abierto en la pantalla principal.</p>
        </Screen>
      </>
    );
  }

  const s = state;
  const me = s.teams.find(t => t.id === params.teamId);
  const isActive = s.activeTeam === params.teamId;
  const isValidator = s.validatorTeam === params.teamId;
  const activeTeam = s.teams.find(t => t.id === s.activeTeam);
  const already = sentSeq === s.seq;
  const otherTeamName = activeTeam?.name ?? `Equipo ${s.activeTeam}`;

  let body: React.ReactNode = null;

  switch (s.phase) {
    case 'lobby':
      body = (
        <Screen>
          <h2 className="text-3xl font-black uppercase mb-2">¡Equipo listo!</h2>
          <p className="text-gray-300 font-bold mb-6">Esperen a que empiece el juego en la pantalla principal.</p>
          <div className="w-full max-w-sm bg-[#191a24] rounded-2xl p-4 border border-white/10 mb-6">
            {reg.members.map((m, i) => (
              <div key={i} className="flex items-center gap-3 py-2 border-b border-white/5 last:border-0">
                <span className={`w-8 h-8 rounded-full ${color.bg} flex items-center justify-center font-black`}>{i + 1}</span>
                <span className="font-bold text-lg">{m}</span>
              </div>
            ))}
          </div>
          <p className="text-sm text-gray-400 font-bold mb-4">Jugarán en este orden y se irán pasando este celular.</p>
          <button onClick={() => setEditing(true)} className="bg-white/10 px-5 py-3 rounded-xl font-bold">Editar integrantes</button>
        </Screen>
      );
      break;

    case 'prep':
      body = isActive ? (
        <Screen>
          <p className="text-gray-300 font-bold uppercase mb-2">Ronda {s.round} de {s.totalRounds}</p>
          <h2 className="text-4xl font-black uppercase text-green-400 mb-4">¡Les toca!</h2>
          <p className="text-xl font-bold mb-6">Empieza <span className="text-orange-400 font-black text-2xl">{memberName(me)}</span></p>
          <Countdown value={s.countdown} big />
          <button onClick={() => act('ready')} disabled={already} className="btn-3d-green w-full max-w-sm py-4 text-2xl uppercase mt-8 disabled:opacity-50">
            ¡Listos!
          </button>
        </Screen>
      ) : (
        <Screen>
          <h2 className="text-3xl font-black uppercase mb-3">Turno de {otherTeamName}</h2>
          {isValidator ? (
            <p className="text-xl font-black text-green-400">Ustedes validan este turno: tengan el celular a la mano.</p>
          ) : (
            <p className="text-gray-400 font-bold">Esperen su turno.</p>
          )}
          <div className="mt-6"><Countdown value={s.countdown} /></div>
        </Screen>
      );
      break;

    case 'turn':
      if (s.game === 'preguntas') {
        body = isActive ? (
          <QuestionPad s={s} who={memberName(me)} chosen={chosen} locked={already} onPick={i => { setChosen(i); act('answer', { option: i }); }} />
        ) : (
          <Screen>
            <h2 className="text-2xl font-black uppercase mb-2">{otherTeamName} está contestando</h2>
            <p className="text-gray-400 font-bold mb-6">Miren la pregunta en la pantalla principal.</p>
            <Countdown value={s.countdown} />
          </Screen>
        );
      } else if (isActive) {
        body = s.game === 'dibujo' ? (
          <div className="min-h-[100dvh] flex flex-col pt-12 px-3 pb-3 gap-3">
            <div className="flex items-center justify-between">
              <div className="text-left">
                <p className="text-xs font-bold text-pink-300 uppercase">Dibuja ({memberName(me)}):</p>
                <p className="text-3xl font-black uppercase leading-tight">{s.word}</p>
              </div>
              <span className={`text-3xl font-black ${s.countdown <= 10 ? 'text-red-500 animate-pulse' : ''}`}>{s.countdown}s</span>
            </div>
            <DrawPad item={s.itemCounter} send={send} />
            <button onClick={() => act('pass')} disabled={already} className="bg-white/10 border-2 border-white/20 py-3 rounded-xl font-black uppercase disabled:opacity-40">
              Pasar (+30s)
            </button>
          </div>
        ) : (
          <Screen>
            <p className="text-gray-300 font-bold uppercase mb-1">{memberName(me)}, haz la mímica de:</p>
            <div className="bg-white/10 p-8 rounded-2xl border-4 border-orange-500 my-6 w-full max-w-sm">
              <h1 className="text-5xl font-black uppercase break-words">{s.word}</h1>
            </div>
            <p className="text-sm text-gray-400 font-bold mb-4">Sin hablar. Tu equipo adivina y el otro equipo valida.</p>
            <Countdown value={s.countdown} />
            <button onClick={() => act('pass')} disabled={already} className="w-full max-w-sm bg-white/10 border-2 border-white/20 py-4 rounded-xl text-xl font-black uppercase mt-6 disabled:opacity-40">
              Pasar (+30s)
            </button>
          </Screen>
        );
      } else if (isValidator) {
        body = (
          <Screen className="bg-green-950/40">
            <h2 className="text-xl font-black text-green-400 uppercase mb-1">Ustedes validan a {otherTeamName}</h2>
            <p className="text-sm text-gray-300 font-bold">Cuando digan esta palabra en voz alta, toquen CORRECTO:</p>
            <div className="bg-white/10 p-8 rounded-2xl border-4 border-green-500 my-6 w-full max-w-sm">
              <h1 className="text-5xl font-black uppercase break-words">{s.word}</h1>
            </div>
            <div className="flex gap-6 items-center mb-2">
              <Countdown value={s.countdown} />
              <span className="text-gray-300 font-bold">Tiempo: {formatTime(s.turnElapsed)}</span>
            </div>
            <button onClick={() => act('correct')} disabled={already} className="btn-3d-green w-full max-w-sm py-6 text-3xl uppercase mt-6 disabled:opacity-50">
              <FaCheck className="inline mr-2" /> ¡Correcto!
            </button>
            <p className="text-xs text-gray-500 font-bold mt-4 flex items-center gap-2"><FaUserSecret /> No le enseñen la palabra al otro equipo</p>
          </Screen>
        );
      } else {
        body = (
          <Screen>
            <h2 className="text-2xl font-black uppercase mb-2">{otherTeamName} está jugando</h2>
            <p className="text-gray-400 font-bold mb-6">Disfruten el show en la pantalla principal.</p>
            <Countdown value={s.countdown} />
          </Screen>
        );
      }
      break;

    case 'feedback': {
      const r = s.result;
      body = (
        <Screen className={r?.correct ? 'bg-green-950/50' : 'bg-red-950/50'}>
          <div className="text-8xl mb-4">{r?.correct ? <FaCheckCircle className="text-green-400" /> : <FaTimesCircle className="text-red-400" />}</div>
          <h2 className={`text-4xl font-black uppercase mb-2 ${r?.correct ? 'text-green-400' : 'text-red-400'}`}>
            {r?.correct ? '¡Correcto!' : r?.kind === 'timeout' ? '¡Se acabó el tiempo!' : 'Incorrecto'}
          </h2>
          {r?.correct && <p className="text-2xl font-black">+{r.points} pts</p>}
          {!r?.correct && r?.reveal && <p className="text-xl font-bold text-gray-200">La respuesta era: <b>{r.reveal}</b></p>}
          {!isActive && <p className="text-gray-400 font-bold mt-4">({otherTeamName})</p>}
        </Screen>
      );
      break;
    }

    case 'switch':
      body = isActive ? (
        <Screen className="bg-orange-950/40">
          {s.result && (
            <p className={`text-2xl font-black uppercase mb-4 ${s.result.correct ? 'text-green-400' : 'text-red-400'}`}>
              {s.result.correct ? '¡Correcto!' : s.result.kind === 'pass' ? 'Pasaron' : '¡Tiempo!'}
              {s.result.penalty > 0 && ` +${s.result.penalty}s`}
            </p>
          )}
          <div className="flex items-center gap-3 text-6xl text-orange-400 mb-4"><FaSyncAlt className="animate-spin" style={{ animationDuration: '3s' }} /><FaMobileAlt /></div>
          <h2 className="text-4xl font-black uppercase mb-3">Cambio de jugador</h2>
          <p className="text-xl font-bold mb-6">Pásale el celular a<br /><span className="text-orange-400 text-4xl font-black">{memberName(me)}</span></p>
          <Countdown value={s.countdown} big />
          <button onClick={() => act('ready')} disabled={already} className="btn-3d-green w-full max-w-sm py-4 text-2xl uppercase mt-8 disabled:opacity-50">
            Ya lo tengo
          </button>
        </Screen>
      ) : (
        <Screen>
          <h2 className="text-2xl font-black uppercase mb-2">Cambio de jugador en {otherTeamName}</h2>
          {isValidator && s.result?.correct && <p className="text-green-400 font-black text-xl mb-2">¡Validado! <FaCheck className="inline" /></p>}
          <Countdown value={s.countdown} />
        </Screen>
      );
      break;

    case 'round_end':
    case 'finished': {
      const ranked = rankTeams(s);
      const pos = ranked.findIndex(t => t.id === params.teamId) + 1;
      body = (
        <Screen>
          <h2 className="text-3xl font-black uppercase text-yellow-400 mb-2">
            {s.phase === 'finished' && pos === 1 && <FaTrophy className="inline mr-2" />}
            {s.phase === 'finished' ? (pos === 1 ? '¡GANARON!' : '¡Juego terminado!') : `Fin de la ronda ${s.round}`}
          </h2>
          <p className="text-xl font-bold mb-6">Van en el lugar #{pos}</p>
          <div className="w-full max-w-sm space-y-2">
            {ranked.map((t, i) => (
              <div key={t.id} className={`flex justify-between items-center p-3 rounded-xl bg-[#191a24] border-2 ${t.id === params.teamId ? TEAM_COLORS[t.id].border : 'border-transparent'}`}>
                <span className="font-black">{i + 1}. {t.name}</span>
                <span className="font-black">{s.game === 'preguntas' ? `${t.score} pts` : formatTime(t.timeSec)}</span>
              </div>
            ))}
          </div>
          <p className="text-gray-400 font-bold mt-6">Miren la pantalla principal.</p>
        </Screen>
      );
      break;
    }
  }

  return (
    <>
      {header}
      {offline && (
        <div className="fixed top-12 inset-x-0 z-20 bg-red-600 text-white text-center text-sm font-bold py-1">
          Reconectando con la pantalla principal…
        </div>
      )}
      {body}
    </>
  );
}

/* ---------- Pregunta en el celular ---------- */

const OPTION_STYLES = [
  { cls: 'btn-3d-red', Icon: BsTriangleFill, text: 'text-white' },
  { cls: 'btn-3d-blue', Icon: BsDiamondFill, text: 'text-white' },
  { cls: 'btn-3d-yellow', Icon: BsCircleFill, text: 'text-black' },
  { cls: 'btn-3d-green', Icon: BsSquareFill, text: 'text-white' },
];

function QuestionPad({ s, who, chosen, locked, onPick }: {
  s: PublicState; who: string; chosen: number | null; locked: boolean; onPick: (i: number) => void;
}) {
  return (
    <div className="min-h-[100dvh] flex flex-col pt-14 px-4 pb-4">
      <div className="flex items-center justify-between mb-3">
        <span className="font-bold text-gray-300">Contesta: <b className="text-orange-400 text-lg">{who}</b></span>
        <span className={`font-black text-3xl ${s.countdown <= 5 ? 'text-red-500 animate-pulse' : 'text-orange-400'} flex items-center gap-2`}><FaHourglassHalf className="text-2xl" /> {s.countdown}s</span>
      </div>
      <div className="bg-[#191a24] rounded-2xl p-4 mb-4 border border-white/10">
        <p className="text-xl font-black leading-snug">{s.question?.text}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 flex-1">
        {s.question?.options.map((opt, i) => (
          <button
            key={i}
            onClick={() => onPick(i)}
            disabled={locked}
            className={`${OPTION_STYLES[i].cls} rounded-2xl flex items-center gap-4 px-5 py-4 text-left transition-all ${chosen !== null && chosen !== i ? 'opacity-30 scale-95' : ''}`}
          >
            {(() => { const Icon = OPTION_STYLES[i].Icon; return <Icon className={`text-3xl shrink-0 ${OPTION_STYLES[i].text}`} />; })()}
            <span className={`text-xl font-black ${OPTION_STYLES[i].text}`}>{opt}</span>
          </button>
        ))}
      </div>
      {locked && <p className="text-center font-black text-gray-300 mt-3 animate-pulse">Respuesta enviada…</p>}
    </div>
  );
}

/* ---------- Registro del equipo ---------- */

function JoinForm({ game, teamId, initial, onSave }: {
  game: GameKind; teamId: number; initial: Registration | null; onSave: (r: Registration) => void;
}) {
  const [name, setName] = useState(initial?.name ?? `Equipo ${teamId}`);
  const [members, setMembers] = useState<string[]>(initial?.members?.length ? initial.members : ['', '', '', '']);
  const color = TEAM_COLORS[teamId];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = members.map((m, i) => m.trim() || `Jugador ${i + 1}`);
    onSave({ name: name.trim() || `Equipo ${teamId}`, members: clean });
  };

  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center p-6">
      <form onSubmit={submit} className={`w-full max-w-sm bg-[#191a24] p-6 rounded-2xl border-t-8 ${color.border} shadow-2xl`}>
        <p className="text-xs font-bold text-gray-400 uppercase text-center">{GAMES[game]}</p>
        <h1 className={`text-3xl font-black uppercase text-center mb-1 ${color.text}`}>Equipo {teamId}</h1>
        <p className="text-sm text-gray-400 font-bold text-center mb-5">Un solo celular para todo el equipo. Anoten a los integrantes en el orden en que van a jugar.</p>

        <label className="text-xs font-bold text-gray-400 uppercase">Nombre del equipo</label>
        <input value={name} onChange={e => setName(e.target.value)} maxLength={24}
          className="w-full bg-[#111219] border-2 border-white/10 focus:border-orange-500 rounded-xl px-4 py-3 text-xl font-black mb-4 outline-none" />

        <label className="text-xs font-bold text-gray-400 uppercase">Integrantes</label>
        <div className="space-y-2 mb-3">
          {members.map((m, i) => (
            <div key={i} className="flex gap-2 items-center">
              <span className={`w-8 h-8 shrink-0 rounded-full ${color.bg} flex items-center justify-center font-black`}>{i + 1}</span>
              <input value={m} placeholder={`Jugador ${i + 1}`} maxLength={15}
                onChange={e => setMembers(ms => ms.map((x, j) => (j === i ? e.target.value : x)))}
                className="flex-1 min-w-0 bg-[#111219] border-2 border-white/10 focus:border-orange-500 rounded-xl px-3 py-2 text-lg font-bold outline-none" />
              {members.length > 1 && (
                <button type="button" onClick={() => setMembers(ms => ms.filter((_, j) => j !== i))} className="text-red-400 font-black text-2xl px-2">×</button>
              )}
            </div>
          ))}
        </div>
        {members.length < 8 && (
          <button type="button" onClick={() => setMembers(ms => [...ms, ''])} className="w-full bg-white/5 border border-dashed border-white/20 py-2 rounded-xl font-bold text-gray-300 mb-5">
            + Agregar integrante
          </button>
        )}
        <button type="submit" className="btn-3d-green w-full py-4 text-2xl uppercase tracking-widest">Listo</button>
      </form>
    </div>
  );
}
