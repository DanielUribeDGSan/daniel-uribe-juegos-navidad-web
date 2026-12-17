import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { supabase } from '../../lib/supabase';
import { EV, TEAM_COLORS, channelName, formatMoney, formatTime, isSimultaneous, memberName, nextQuota, progressText, rankTeams, switchesNow, roundStat, scoreLabel, signedMoney, winnersOf } from '../../lib/teamgame';
import type { ActionType, GameKind, PrizeView, PublicState } from '../../lib/teamgame';
import DrawPad from './DrawPad';
import EncuestaPad from './EncuestaPad';
import { say, usePhoneNarrator } from './phoneAudio';
import { FaCheck, FaCheckCircle, FaTimesCircle, FaSyncAlt, FaUserSecret, FaWifi, FaTimes, FaPlus, FaBackspace } from 'react-icons/fa';
import { BsTriangleFill, BsDiamondFill, BsCircleFill, BsSquareFill } from 'react-icons/bs';

const GAMES: Record<GameKind, string> = { preguntas: 'Preguntas', mimica: 'Mímica', dibujo: 'Dibujo', precio: 'Atínale al precio', subasta: 'Subasta de almacenes', encuesta: 'La Encuesta' };
const GAME_TILE: Record<GameKind, string> = { preguntas: 'bg-cat-red', mimica: 'bg-cat-purple', dibujo: 'bg-cat-blue', precio: 'bg-cat-amber', subasta: 'bg-cat-cocoa', encuesta: 'bg-cat-red' };

interface Registration { name: string; members: string[] }

const regKey = (g: string, s: string, t: number) => `tg_team_${g}_${s}_${t}`;
/** Último equipo registrado en este celular: se reutiliza en los demás juegos. */
const LAST_REG = 'tg_team_last';
const LAST_REG_TTL = 12 * 60 * 60 * 1000;

const loadReg = (g: string, s: string, t: number): Registration | null => {
  try {
    const own = JSON.parse(localStorage.getItem(regKey(g, s, t)) || 'null');
    if (own) return own;
    const last = JSON.parse(localStorage.getItem(LAST_REG) || 'null') as (Registration & { at?: number }) | null;
    const fresh = last?.at && Date.now() - last.at < LAST_REG_TTL; // solo la misma noche
    if (last && fresh && Array.isArray(last.members) && last.members.length) {
      localStorage.setItem(regKey(g, s, t), JSON.stringify({ name: last.name, members: last.members }));
      return { name: last.name, members: last.members };
    }
  } catch { /* sin almacenamiento */ }
  return null;
};

const readParams = () => {
  const p = new URLSearchParams(window.location.search);
  const g = p.get('g') as GameKind | null;
  const s = p.get('s');
  const t = parseInt(p.get('t') || '', 10);
  if (!g || !(g in GAMES) || !s || !(t >= 1 && t <= 4)) return null;
  return { game: g, sessionId: s, teamId: t };
};

const Screen = ({ children, className = '' }: { children: React.ReactNode; className?: string }) => (
  <div className={`relative z-10 min-h-[100dvh] flex flex-col items-center justify-center p-6 pt-20 text-center ${className}`}>{children}</div>
);

/** Anillo de cuenta regresiva (mismo estilo que la pantalla principal). */
const Countdown = ({ value, big = false, stroke = '#F6C453' }: { value: number; big?: boolean; stroke?: string }) => {
  // El máximo es el primer valor de la fase (se reinicia con `key`).
  const maxRef = useRef(value);
  if (value > maxRef.current) maxRef.current = value;
  const size = big ? 144 : 84;
  const r = 44;
  const c = 2 * Math.PI * r;
  const top = Math.max(maxRef.current, 1);
  const pct = Math.max(0, Math.min(1, value / top));
  return (
    <div className="relative flex items-center justify-center shrink-0" style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={r} stroke="rgba(255,255,255,0.14)" strokeWidth="7" fill="none" />
        <circle cx="50" cy="50" r={r} stroke={value <= 5 ? '#FF7A6B' : stroke} strokeWidth="7" strokeLinecap="round" fill="none"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} style={{ transition: 'stroke-dashoffset 900ms linear' }} />
      </svg>
      <span className="font-mono font-bold tabular-nums" style={{ fontSize: size * 0.36 }}>{value}</span>
    </div>
  );
};

/** Imagen 3D navideña (public/3d). */
const Img3D = ({ name, className = '', float = false }: { name: string; className?: string; float?: boolean }) => (
  <img src={`/3d/${name}.png`} alt="" aria-hidden="true" draggable={false} className={`img-3d object-contain ${float ? 'float' : ''} ${className}`} />
);

/** Tarjeta grande con la palabra secreta. */
const WordCard = ({ word, tile }: { word: string | null; tile: string }) => (
  <div className={`tile ${tile} w-full max-w-sm px-6 py-10 my-6 text-white`}>
    <h1 className="font-display font-bold text-5xl break-words">{word}</h1>
  </div>
);

export default function TeamPhone() {
  const [params] = useState(readParams);
  const [reg, setReg] = useState<Registration | null>(() => (params ? loadReg(params.game, params.sessionId, params.teamId) : null));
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
  const act = useCallback((type: ActionType, extra: { option?: number; guess?: number; amount?: number } = {}) => {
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

  /** La Encuesta: manda la respuesta escrita a la pantalla principal para que la revise la IA. */
  const answer = useCallback((p: { text: string }) => {
    const s = stateRef.current;
    if (!s || !params) return;
    const seq = s.seq;
    const payload = { teamId: params.teamId, seq, ...p };
    send(EV.AUDIO, payload);
    // Un reintento si la pantalla no reaccionó
    setTimeout(() => { if (stateRef.current?.seq === seq) send(EV.AUDIO, payload); }, 2500);
  }, [params, send]);

  usePhoneNarrator(state, params?.teamId ?? 0);

  if (!params) {
    return (
      <Screen>
        <h1 className="font-display font-bold text-2xl">Escanea el QR de tu equipo en la pantalla principal.</h1>
      </Screen>
    );
  }

  const color = TEAM_COLORS[params.teamId];
  const tile = GAME_TILE[params.game];

  /* ---------- Registro del equipo ---------- */
  if (!reg || editing) {
    return (
      <JoinForm
        game={params.game}
        teamId={params.teamId}
        initial={reg}
        onSave={r => {
          try {
            localStorage.setItem(regKey(params.game, params.sessionId, params.teamId), JSON.stringify(r));
            localStorage.setItem(LAST_REG, JSON.stringify({ ...r, at: Date.now() }));
          } catch { /* sin almacenamiento */ }
          say('listos');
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
    <div className="fixed top-0 inset-x-0 z-20 px-3 pt-3">
      <div className="flex items-center gap-3 rounded-lg bg-surface/95 backdrop-blur px-3 py-2">
        <span className={`w-8 h-8 rounded-md ${color.bg} flex items-center justify-center font-display font-bold text-white`}>{params.teamId}</span>
        <div className="flex-1 min-w-0 leading-tight">
          <p className="font-display font-semibold truncate">{reg.name}</p>
          <p className="text-xs text-muted font-semibold">{GAMES[params.game]}</p>
        </div>
        <span className={`text-xs font-semibold flex items-center gap-1.5 px-2.5 py-1 rounded-full ${offline ? 'bg-bad/15 text-bad' : 'bg-ok/15 text-ok'}`}>
          <FaWifi className={offline ? 'opacity-50' : ''} />{offline ? 'Sin conexión' : 'En línea'}
        </span>
      </div>
    </div>
  );

  if (!state) {
    return (
      <>{header}
        <Screen>
          <Img3D name="snowflake" className="w-20 h-20 mb-6 animate-spin [animation-duration:6s]" />
          <h2 className="font-display font-bold text-2xl">Conectando con la pantalla…</h2>
          <p className="text-muted font-semibold mt-2">Asegúrate de que el juego esté abierto en la pantalla principal.</p>
        </Screen>
      </>
    );
  }

  const s = state;
  const me = s.teams.find(t => t.id === params.teamId);
  const simul = isSimultaneous(s.game);
  const isActive = simul || s.activeTeam === params.teamId;
  const doneHere = !!s.answered?.includes(params.teamId); // todos a la vez: ya contestaron / ya están listos
  const myResult = simul ? s.results?.[params.teamId] ?? null : s.result;
  const isValidator = s.validatorTeam === params.teamId;
  const activeTeam = s.teams.find(t => t.id === s.activeTeam);
  const already = sentSeq === s.seq || (simul && doneHere);
  const otherTeamName = activeTeam?.name ?? `Equipo ${s.activeTeam}`;
  const cd = (big = false) => <Countdown key={phaseKey} value={s.countdown} big={big} />;
  const Kicker = ({ children }: { children: React.ReactNode }) => (
    <p className="text-sm font-semibold text-accent-soft mb-2">{children}</p>
  );

  let body: React.ReactNode = null;

  if (s.game === 'encuesta' && s.feud && (s.phase === 'prep' || s.phase === 'turn' || s.phase === 'switch' || s.phase === 'feedback')) {
    body = <EncuestaPad s={s} teamId={params.teamId} locked={already} countdown={cd()} onAct={type => act(type)} onAnswer={answer} />;
  } else if (s.game === 'subasta' && s.auction && (s.phase === 'prep' || s.phase === 'turn' || s.phase === 'feedback')) {
    body = <AuctionPad s={s} teamId={params.teamId} locked={already} countdown={cd()} onBid={amount => act('bid', { amount })} />;
  } else switch (s.phase) {
    case 'lobby':
      body = (
        <Screen>
          <div className={`tile ${color.bg} w-full max-w-sm p-6 pr-28 mb-5 text-white text-left`}>
            <Img3D name="gift" float className="absolute right-3 top-1/2 -translate-y-1/2 w-24 h-24" />
            <p className="text-sm font-semibold opacity-90">¡Equipo listo!</p>
            <h2 className="font-display font-bold text-3xl">{reg.name}</h2>
            <p className="text-sm font-semibold opacity-90 mt-1">Esperen a que empiece el juego en la pantalla principal.</p>
          </div>
          <div className="w-full max-w-sm bg-surface rounded-xl p-2 mb-4">
            {reg.members.map((m, i) => (
              <div key={i} className="flex items-center gap-3 p-2">
                <span className={`w-9 h-9 rounded-md ${color.bg} flex items-center justify-center font-display font-bold text-white`}>{i + 1}</span>
                <span className="font-semibold text-lg">{m}</span>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted font-semibold mb-4">Jugarán en este orden y se irán pasando este celular.</p>
          <button onClick={() => setEditing(true)} className="btn btn-ghost">Editar integrantes</button>
        </Screen>
      );
      break;

    case 'prep':
      body = isActive ? (
        <Screen>
          <Img3D name="bell" float className="w-24 h-24 mb-3" />
          <Kicker>Ronda {s.round} de {s.totalRounds}{s.category ? ` · ${s.category}` : ''}</Kicker>
          <h2 className="font-display font-bold text-4xl text-gold mb-3">{simul ? '¡Todos los equipos a la vez!' : '¡Les toca!'}</h2>
          <p className="text-xl font-semibold mb-1">Empieza <span className={`font-display font-bold text-2xl ${color.text}`}>{memberName(me)}</span></p>
          <p className="text-muted font-semibold mb-6">Le tocan {nextQuota(s, me)} seguidas y luego pasa el celular.</p>
          {cd(true)}
          <button onClick={() => act('ready')} disabled={already} className="btn btn-ok w-full max-w-sm text-2xl !py-4 mt-8">{already && simul ? 'Esperando a los demás…' : '¡Listos!'}</button>
        </Screen>
      ) : (
        <Screen>
          <Img3D name="snowman" float className="w-28 h-28 mb-4" />
          <h2 className="font-display font-bold text-3xl mb-3">Turno de {otherTeamName}</h2>
          {isValidator ? (
            <p className="text-lg font-semibold text-ok">Ustedes validan este turno: tengan el celular a la mano.</p>
          ) : (
            <p className="text-muted font-semibold">Esperen su turno.</p>
          )}
          <div className="mt-6">{cd()}</div>
        </Screen>
      );
      break;

    case 'turn':
      if (s.game === 'preguntas') {
        body = isActive ? (
          <QuestionPad s={s} who={memberName(me)} whoClass={color.text} chosen={chosen} locked={already} waitingOthers={simul && doneHere} countdown={cd()}
            onPick={i => { setChosen(i); act('answer', { option: i }); }} />
        ) : (
          <Screen>
            <Img3D name="tree" float className="w-28 h-28 mb-4" />
            <h2 className="font-display font-bold text-2xl mb-2">{otherTeamName} está contestando</h2>
            <p className="text-muted font-semibold mb-6">Miren la pregunta en la pantalla principal.</p>
            {cd()}
          </Screen>
        );
      } else if (s.game === 'precio') {
        body = isActive ? (
          <PricePad key={s.seq} s={s} progress={progressText(s, me)} who={memberName(me)} whoClass={color.text} locked={already} waitingOthers={simul && doneHere} countdown={cd()}
            onSend={g => act('guess', { guess: g })} />
        ) : (
          <Screen>
            <Img3D name="moneybag" float className="w-28 h-28 mb-4" />
            <h2 className="font-display font-bold text-2xl mb-2">{otherTeamName} está adivinando</h2>
            <p className="text-muted font-semibold mb-1">{s.price?.name} · {s.price?.unit}</p>
            <p className="text-muted font-semibold mb-6">¿Ustedes cuánto dirían? Miren la foto en la pantalla.</p>
            {cd()}
          </Screen>
        );
      } else if (isActive) {
        body = s.game === 'dibujo' ? (
          <div className="relative z-10 min-h-[100dvh] flex flex-col pt-20 px-3 pb-3 gap-3">
            <div className={`tile ${tile} flex items-center justify-between gap-3 p-4 text-white`}>
              <div className="text-left min-w-0">
                <p className="text-xs font-semibold opacity-90">Dibuja ({memberName(me)} · {progressText(s, me)}):</p>
                <p className="font-display font-bold text-3xl leading-tight break-words">{s.word}</p>
              </div>
              <span className={`font-mono font-bold text-3xl tabular-nums ${s.countdown <= 10 ? 'animate-pulse' : ''}`}>{s.countdown}s</span>
            </div>
            <DrawPad item={s.itemCounter} send={send} />
            <button onClick={() => act('pass')} disabled={already} className="btn btn-ghost w-full">Pasar (+20s)</button>
          </div>
        ) : (
          <Screen>
            <Kicker>{memberName(me)}, haz la mímica de ({progressText(s, me)}):</Kicker>
            <WordCard word={s.word} tile={tile} />
            <p className="text-sm text-muted font-semibold mb-4">Sin hablar. Tu equipo adivina y el otro equipo valida.</p>
            {cd()}
            <button onClick={() => act('pass')} disabled={already} className="btn btn-ghost w-full max-w-sm text-lg !py-4 mt-6">Pasar (+20s)</button>
          </Screen>
        );
      } else if (isValidator) {
        body = (
          <Screen>
            <Img3D name="star" float className="w-20 h-20 mb-3" />
            <span className="px-3 py-1 rounded-full bg-ok/15 text-ok text-sm font-semibold mb-3">Ustedes validan a {otherTeamName}</span>
            <p className="text-muted font-semibold">Cuando digan esta palabra en voz alta, toquen Correcto:</p>
            <WordCard word={s.word} tile="bg-surface-high" />
            <div className="flex gap-5 items-center mb-2">
              {cd()}
              <span className="text-muted font-semibold">Tiempo <span className="font-mono font-bold text-on-surface">{formatTime(s.turnElapsed)}</span></span>
            </div>
            <button onClick={() => act('correct')} disabled={already} className="btn btn-ok w-full max-w-sm text-3xl !py-5 mt-6">
              <FaCheck /> ¡Correcto!
            </button>
            <p className="text-xs text-muted font-semibold mt-4 flex items-center gap-2"><FaUserSecret /> No le enseñen la palabra al otro equipo</p>
          </Screen>
        );
      } else {
        body = (
          <Screen>
            <Img3D name="deer" float className="w-28 h-28 mb-4" />
            <h2 className="font-display font-bold text-2xl mb-2">{otherTeamName} está jugando</h2>
            <p className="text-muted font-semibold mb-6">Disfruten el show en la pantalla principal.</p>
            {cd()}
          </Screen>
        );
      }
      break;

    case 'feedback': {
      const r = myResult;
      if (s.game === 'precio') {
        body = (
          <Screen>
            <Img3D name="moneybag" float className="w-24 h-24 mb-3" />
            <p className="text-muted font-semibold">{s.price?.name} · {s.price?.unit}</p>
            <p className="text-sm text-muted font-semibold mt-4">Precio aproximado</p>
            <p className="font-mono font-bold text-5xl text-gold mb-4">{r?.actual != null ? formatMoney(r.actual) : '—'}</p>
            <p className="text-lg font-semibold">Dijeron: <b className="font-mono">{r?.guess != null ? formatMoney(r.guess) : 'nada'}</b></p>
            <p className={`font-display font-bold text-3xl mt-3 ${r?.correct ? 'text-ok' : r && r.points > 0 ? 'text-gold' : 'text-bad'}`}>+{r?.points ?? 0} pts</p>
          </Screen>
        );
        break;
      }
      body = (
        <Screen>
          <div className={`w-28 h-28 rounded-full flex items-center justify-center text-6xl mb-5 ${r?.correct ? 'bg-ok/15 text-ok' : 'bg-bad/15 text-bad'}`}>
            {r?.correct ? <FaCheckCircle /> : <FaTimesCircle />}
          </div>
          <h2 className={`font-display font-bold text-4xl mb-2 ${r?.correct ? 'text-ok' : 'text-bad'}`}>
            {r?.correct ? '¡Correcto!' : r?.kind === 'timeout' ? '¡Se acabó el tiempo!' : 'Incorrecto'}
          </h2>
          {r?.correct && !simul && <p className="font-mono font-bold text-2xl">+{r.points} pts</p>}
          {!r?.correct && r?.reveal && <p className="text-lg font-semibold text-muted">La respuesta era: <b className="text-on-surface">{r.reveal}</b></p>}
          {!isActive && <p className="text-muted font-semibold mt-4">({otherTeamName})</p>}
          {simul && <p className="text-muted font-semibold mt-4">Llevan {roundStat(me, s.round).correct} correctas en esta ronda</p>}
        </Screen>
      );
      break;
    }

    case 'switch':
      body = simul && !switchesNow(s, me) ? (
        <Screen>
          <Img3D name="sled" float className="w-28 h-28 mb-4" />
          <h2 className="font-display font-bold text-3xl mb-2">Sigue {memberName(me)}</h2>
          <p className="text-muted font-semibold mb-6">Los otros equipos están cambiando de jugador. Ustedes no pasan el celular todavía.</p>
          {cd()}
        </Screen>
      ) : isActive ? (
        <Screen>
          {myResult && (
            <span className={`px-4 py-1.5 rounded-full font-display font-semibold text-lg mb-5 ${myResult.correct ? 'bg-ok/15 text-ok' : 'bg-bad/15 text-bad'}`}>
              {s.game === 'precio' ? `+${myResult.points} pts` : myResult.correct ? '¡Correcto!' : myResult.kind === 'pass' ? 'Pasaron' : myResult.kind === 'timeout' ? '¡Tiempo!' : 'Incorrecto'}
              {myResult.penalty > 0 && ` +${myResult.penalty}s`}
            </span>
          )}
          <div className={`tile ${color.bg} w-full max-w-sm p-5 text-white flex items-center gap-4 mb-6`}>
            <div className="relative shrink-0">
              <Img3D name="phone" className="w-20 h-20" />
              <FaSyncAlt className="absolute -right-2 -top-1 text-xl text-gold animate-spin" style={{ animationDuration: '3s' }} />
            </div>
            <div className="text-left">
              <h2 className="font-display font-bold text-2xl">Cambio de jugador</h2>
              <p className="font-semibold opacity-90">Pásale el celular a</p>
            </div>
          </div>
          <p className="font-display font-bold text-4xl mb-6">{memberName(me)}</p>
          {cd(true)}
          <button onClick={() => act('ready')} disabled={already} className="btn btn-ok w-full max-w-sm text-2xl !py-4 mt-8">{already && simul ? 'Esperando a los demás…' : 'Ya lo tengo'}</button>
        </Screen>
      ) : (
        <Screen>
          <Img3D name="sled" float className="w-28 h-28 mb-4" />
          <h2 className="font-display font-bold text-2xl mb-3">Cambio de jugador en {otherTeamName}</h2>
          {isValidator && s.result?.correct && <p className="text-ok font-semibold text-xl mb-3 flex items-center gap-2">¡Validado! <FaCheck /></p>}
          {cd()}
        </Screen>
      );
      break;

    case 'round_end':
    case 'finished': {
      const ranked = rankTeams(s);
      const pos = ranked.findIndex(t => t.id === params.teamId) + 1;
      const winners = winnersOf(s);
      const top = winners.some(t => t.id === params.teamId);
      const won = s.phase === 'finished' && top;
      const tie = winners.length > 1;
      const mine = roundStat(me, s.round);
      const roundText = s.game === 'mimica' || s.game === 'dibujo' ? `Tardaron ${formatTime(mine.time)} · ${mine.correct} adivinadas`
        : s.game === 'preguntas' ? `${mine.correct} correctas · contestaron en ${mine.time} s`
        : s.game === 'subasta' ? (mine.correct ? `Ganancia: ${signedMoney(mine.points)}` : 'No compraron almacén')
        : s.game === 'encuesta' ? `${mine.correct} tableros ganados · ${mine.points} puntos`
        : `${mine.points} puntos`;
      body = (
        <Screen>
          <Img3D name={won ? 'trophy' : s.phase === 'finished' ? 'popper' : 'star'} float className="w-28 h-28 mb-4" />
          <h2 className={`font-display font-bold text-3xl mb-1 ${won ? 'text-gold' : ''}`}>
            {s.phase === 'finished' ? (won ? (tie ? '¡Empate en primer lugar!' : '¡Ganaron!') : `¡Ganó ${winners.map(w => w.name).join(' y ')}!`) : `Fin de la ronda ${s.round}`}
          </h2>
          <p className="text-lg text-muted font-semibold mb-1">{s.phase === 'finished' ? (top ? (tie ? 'Comparten el primer lugar' : 'Primer lugar') : `Quedaron en el lugar #${pos}`) : `Van en el lugar #${top && tie ? '1 (empatados)' : pos}`}</p>
          {s.phase === 'round_end' && <p className="text-sm font-semibold text-gold mb-5">Esta ronda: {roundText}</p>}
          {s.phase === 'finished' && <div className="mb-5" />}
          <div className="w-full max-w-sm flex flex-col gap-2">
            {ranked.map((t, i) => (
              <div key={t.id} className={`flex items-center gap-3 p-3 rounded-lg bg-surface ${t.id === params.teamId ? 'ring-2 ring-accent' : ''}`}>
                <span className={`w-9 h-9 rounded-md ${TEAM_COLORS[t.id].bg} flex items-center justify-center font-display font-bold text-white`}>{i + 1}</span>
                <span className="flex-1 text-left font-semibold truncate">{t.name}</span>
                <span className="font-mono font-bold tabular-nums">{scoreLabel(s.game, t)}</span>
              </div>
            ))}
          </div>
          <p className="text-muted font-semibold mt-6">Miren la pantalla principal.</p>
        </Screen>
      );
      break;
    }
  }

  return (
    <>
      {header}
      {offline && (
        <div className="fixed top-[68px] inset-x-3 z-20 bg-bad text-white text-center text-sm font-semibold py-1.5 rounded-md">
          Reconectando con la pantalla principal…
        </div>
      )}
      {body}
      {s.prize && s.prize.winners.includes(params.teamId) && (
        <PrizeSheet key={`${s.game}-${s.prize.round}`} prize={s.prize} teamId={params.teamId} word="esta ronda" onDraw={() => act('draw')} />
      )}
    </>
  );
}

/* ---------- Premio: el equipo que ganó la ronda sortea un paquete ---------- */

function PrizeSheet({ prize, teamId, word, onDraw }: { prize: PrizeView; teamId: number; word: string; onDraw: () => void }) {
  const [tapped, setTapped] = useState(false);
  const n = prize.draws[teamId];
  useEffect(() => { if (n > 0) navigator.vibrate?.([120, 60, 120, 60, 300]); }, [n]);
  useEffect(() => { if (!tapped) return; const t = setTimeout(() => setTapped(false), 8000); return () => clearTimeout(t); }, [tapped]);
  if (n === 0 || (n === undefined && prize.left === 0)) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="pop-in max-w-sm mx-auto rounded-xl bg-surface ring-2 ring-gold shadow-2xl shadow-black/50 p-5 flex flex-col items-center gap-3 text-center">
        {n > 0 ? (
          <>
            <p className="text-sm font-semibold text-muted">¡Les tocó el paquete!</p>
            <p className="font-display font-bold text-gold leading-none text-8xl">#{n}</p>
            <p className="font-display font-semibold text-lg">Vayan por el paquete {n} a la mesa</p>
          </>
        ) : (
          <>
            <Img3D name="gift" float className="w-16 h-16" />
            <p className="font-display font-bold text-2xl">¡Ganaron {word}!</p>
            <p className="text-sm text-muted font-semibold">Toquen el botón y la suerte les dará un número de los {prize.left} paquetes que quedan en la mesa.</p>
            <button disabled={tapped} onClick={() => { setTapped(true); onDraw(); }}
              className="btn btn-primary w-full text-xl !py-4 disabled:opacity-60">
              {tapped ? 'Sorteando…' : '🎁 ¡Sortear premio!'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/* ---------- Pregunta en el celular ---------- */

// Mismos colores que las opciones en la pantalla principal
const OPTION_STYLES = [
  { bg: 'bg-cat-red', Icon: BsTriangleFill },
  { bg: 'bg-cat-purple', Icon: BsDiamondFill },
  { bg: 'bg-cat-blue', Icon: BsCircleFill },
  { bg: 'bg-cat-amber', Icon: BsSquareFill },
];

function QuestionPad({ s, who, whoClass, chosen, locked, waitingOthers, countdown, onPick }: {
  s: PublicState; who: string; whoClass: string; chosen: number | null; locked: boolean; waitingOthers: boolean; countdown: React.ReactNode; onPick: (i: number) => void;
}) {
  return (
    <div className="relative z-10 min-h-[100dvh] flex flex-col pt-20 px-3 pb-4 gap-3">
      <div className="bg-surface rounded-xl p-4 flex items-center gap-4">
        <div className="flex-1 min-w-0">
          <p className="text-sm text-muted font-semibold">Contesta <b className={`font-display text-base ${whoClass}`}>{who}</b></p>
          <p className="font-display font-semibold text-xl leading-snug mt-1">{s.question?.text}</p>
        </div>
        {countdown}
      </div>
      <div className="grid grid-cols-1 gap-3 flex-1">
        {s.question?.options.map((opt, i) => {
          const { bg, Icon } = OPTION_STYLES[i];
          return (
            <button
              key={i}
              onClick={() => onPick(i)}
              disabled={locked}
              className={`tile ${bg} flex items-center gap-4 px-4 py-4 text-left text-white transition-all active:scale-[0.98] ${chosen !== null && chosen !== i ? 'opacity-30 scale-95' : ''} ${chosen === i ? 'ring-4 ring-white' : ''}`}
            >
              <span className="w-11 h-11 rounded-full bg-white text-bg flex items-center justify-center shrink-0"><Icon /></span>
              <span className="font-display font-semibold text-xl">{opt}</span>
            </button>
          );
        })}
      </div>
      {locked && <p className="text-center font-semibold text-muted animate-pulse">{waitingOthers ? 'Respuesta enviada · esperando a los demás equipos…' : 'Respuesta enviada…'}</p>}
    </div>
  );
}

/* ---------- Subasta de almacenes ---------- */

const FIRST_BIDS = [500, 1000, 2000, 5000];
const RAISES = [100, 500, 1000, 5000];

function AuctionPad({ s, teamId, locked, countdown, onBid }: {
  s: PublicState; teamId: number; locked: boolean; countdown: React.ReactNode; onBid: (amount: number) => void;
}) {
  const a = s.auction!;
  const me = s.teams.find(t => t.id === teamId);
  const cash = me?.cash ?? 0;
  const color = TEAM_COLORS[teamId];
  const leading = a.highTeam === teamId;
  const leader = s.teams.find(t => t.id === a.highTeam);
  const options = a.highTeam ? RAISES.map(r => a.highBid + r) : FIRST_BIDS.map(b => Math.max(b, a.openingBid));
  const minNext = a.highTeam ? a.highBid + 100 : a.openingBid;
  const r = s.result;
  const bought = roundStat(me, s.round).correct > 0; // ya compraron un almacén en esta ronda

  if (s.phase === 'feedback') {
    const won = a.highTeam === teamId;
    return (
      <div className="relative z-10 min-h-[100dvh] flex flex-col pt-20 px-3 pb-4 gap-3">
        <div className="tile bg-cat-cocoa p-5 text-white text-center">
          <p className="text-sm font-semibold opacity-90">{a.unit}</p>
          <p className="text-xs font-semibold opacity-90 mt-2">Valor total</p>
          <p className="font-mono font-bold text-5xl">{formatMoney(a.total ?? 0)}</p>
        </div>
        <div className="bg-surface rounded-xl p-2">
          {(a.items ?? []).map((it, i) => (
            <div key={i} className="flex items-center gap-3 p-2 text-left">
              <Img3D name="package" className="w-9 h-9 shrink-0" />
              <div className="flex-1 min-w-0">
                <p className="font-semibold truncate">{it.name}</p>
                <p className="text-xs text-muted truncate">{it.note}</p>
              </div>
              <span className={`font-mono font-bold ${(it.value ?? 0) >= 3000 ? 'text-gold' : ''}`}>{formatMoney(it.value ?? 0)}</span>
            </div>
          ))}
        </div>
        <div className="bg-surface rounded-xl p-4 text-center">
          {r?.guess != null ? (
            won ? (
              <p className={`font-display font-bold text-2xl ${r.points >= 0 ? 'text-ok' : 'text-bad'}`}>
                {r.points >= 0 ? `¡Ganaron ${formatMoney(r.points)}!` : `Perdieron ${formatMoney(-r.points)}`}
              </p>
            ) : (
              <p className="font-semibold">Lo compró <b className={TEAM_COLORS[a.highTeam]?.text}>{leader?.name}</b> por {formatMoney(r.guess)}</p>
            )
          ) : <p className="font-semibold">Nadie lo compró.</p>}
          <p className="text-muted font-semibold mt-2">Les quedan {formatMoney(cash)} para pujar</p>
        </div>
      </div>
    );
  }

  return (
    <div className="relative z-10 min-h-[100dvh] flex flex-col pt-20 px-3 pb-4 gap-3">
      <div className="bg-surface rounded-xl p-4 flex items-center gap-4">
        <div className="flex-1 min-w-0 text-left">
          <p className="text-sm text-muted font-semibold">Ronda {s.round} de {s.totalRounds} · Almacén {s.itemInTurn} de {s.itemsPerTurn}</p>
          <p className="font-display font-semibold text-xl leading-snug">{a.unit}</p>
          <p className="text-xs text-muted font-semibold">{a.hint}</p>
        </div>
        {countdown}
      </div>

      <div className="bg-surface rounded-xl p-3 text-left">
        <p className="text-xs text-muted font-semibold mb-1">Se alcanza a ver (mírenlo en la pantalla):</p>
        <p className="font-semibold">{a.visible.map(v => v.name).join(' · ')}</p>
        <p className="text-sm text-accent-soft font-semibold mt-1">+ {a.hidden} cajas cerradas</p>
      </div>

      {bought && s.phase !== 'prep' ? (
        <div className="bg-surface rounded-xl p-5 text-center">
          <p className="font-display font-bold text-xl">Ya compraron un almacén en esta ronda</p>
          <p className="text-muted font-semibold mt-1">Solo se puede comprar uno por ronda. Esperen al siguiente.</p>
          <p className="font-semibold mt-3">Su dinero: <span className="font-mono font-bold text-gold">{formatMoney(cash)}</span></p>
        </div>
      ) : s.phase === 'prep' ? (
        <div className={`tile ${color.bg} p-5 text-white text-center`}>
          <p className="font-display font-bold text-2xl">¡Se abre el almacén!</p>
          <p className="font-semibold opacity-90">La subasta empieza en unos segundos.</p>
          <p className="text-sm font-semibold opacity-90 mt-2">Tienen {formatMoney(cash)}{bought ? ' · ya compraron en esta ronda' : ''}</p>
        </div>
      ) : (
        <>
          <div className={`tile ${leading ? 'bg-ok/90' : 'bg-cat-cocoa'} p-4 text-white text-center`}>
            <p className="text-xs font-semibold opacity-90">{a.highTeam ? 'Puja más alta' : 'Precio de salida'}</p>
            <p key={a.highBid} className="font-mono font-bold text-5xl bid-flash">{formatMoney(a.highTeam ? a.highBid : a.openingBid)}</p>
            <p className="font-semibold">{leading ? '¡Van ganando ustedes!' : leader ? `Va ganando ${leader.name}` : 'Nadie ha pujado'}</p>
          </div>
          <p className="text-center font-semibold">Su dinero: <span className="font-mono font-bold text-gold">{formatMoney(cash)}</span></p>
          <div className="grid grid-cols-2 gap-2 flex-1">
            {options.map(v => (
              <button key={v} onClick={() => onBid(v)} disabled={locked || leading || v > cash}
                className="bg-surface-high rounded-lg py-4 flex flex-col items-center justify-center active:scale-95 transition-transform disabled:opacity-35">
                <span className="text-xs text-muted font-semibold">{a.highTeam ? `+${formatMoney(v - a.highBid)}` : 'Pujar'}</span>
                <span className="font-mono font-bold text-2xl">{formatMoney(v)}</span>
              </button>
            ))}
          </div>
          {cash >= minNext && cash > options[options.length - 1] && (
            <button onClick={() => onBid(cash)} disabled={locked || leading} className="btn btn-primary w-full !py-3">
              ¡Todo nuestro dinero! {formatMoney(cash)}
            </button>
          )}
          {cash < minNext && !leading && <p className="text-center text-bad font-semibold">Ya no les alcanza para subir la puja.</p>}
        </>
      )}
    </div>
  );
}

/* ---------- Atínale al precio: teclado numérico ---------- */

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];

function PricePad({ s, progress, who, whoClass, locked, waitingOthers, countdown, onSend }: {
  s: PublicState; progress: string; who: string; whoClass: string; locked: boolean; waitingOthers: boolean; countdown: React.ReactNode; onSend: (g: number) => void;
}) {
  const [digits, setDigits] = useState('');
  const press = (k: string) => {
    if (locked) return;
    setDigits(d => {
      if (k === 'back') return d.slice(0, -1);
      if (k === '.') return d.includes('.') || !d ? d : d + '.';
      if (d.includes('.') && d.split('.')[1].length >= 2) return d;
      if (d.replace('.', '').length >= 8) return d;
      return d === '0' ? k : d + k;
    });
  };
  const value = Number(digits);
  const [int, dec] = digits.split('.');
  const shown = digits ? `$${Number(int).toLocaleString('es-MX')}${dec !== undefined ? '.' + dec : ''}` : '$0';
  return (
    <div className="relative z-10 min-h-[100dvh] flex flex-col pt-20 px-3 pb-4 gap-3">
      <div className="bg-surface rounded-xl p-4 flex items-center gap-4">
        <div className="flex-1 min-w-0 text-left">
          <p className="text-sm text-muted font-semibold">Adivina <b className={`font-display text-base ${whoClass}`}>{who}</b> · {progress}</p>
          <p className="font-display font-semibold text-xl leading-snug mt-1">{s.price?.name}</p>
          <p className="text-sm font-semibold text-accent-soft">{s.price?.unit}</p>
        </div>
        {countdown}
      </div>
      <div className="tile bg-cat-amber p-5 text-white text-center">
        <p className="text-xs font-semibold opacity-90">¿Cuánto cuesta en pesos?</p>
        <p className="font-mono font-bold text-5xl tabular-nums break-all">{shown}</p>
      </div>
      <div className="grid grid-cols-3 gap-2 flex-1">
        {KEYS.map(k => (
          <button key={k} type="button" onClick={() => press(k)} disabled={locked} aria-label={k === 'back' ? 'Borrar' : k}
            className="bg-surface-high rounded-lg font-mono font-bold text-3xl py-3 flex items-center justify-center active:scale-95 active:bg-surface-highest transition-transform disabled:opacity-40">
            {k === 'back' ? <FaBackspace /> : k}
          </button>
        ))}
      </div>
      <button onClick={() => onSend(value)} disabled={locked || !digits || !(value > 0)} className="btn btn-ok w-full text-2xl !py-4">
        {waitingOthers ? 'Enviado · esperando a los demás…' : locked ? 'Enviado…' : 'Enviar precio'}
      </button>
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

  const input = 'w-full bg-surface-high rounded-md px-4 outline-none focus:ring-2 focus:ring-accent placeholder:text-outline';

  return (
    <div className="relative z-10 min-h-[100dvh] flex flex-col items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm flex flex-col gap-4">
        <div className={`tile ${color.bg} p-6 pr-32 text-white`}>
          <Img3D name="santa" float className="absolute right-2 top-1/2 -translate-y-1/2 w-28 h-28" />
          <p className="text-sm font-semibold opacity-90">{GAMES[game]}</p>
          <h1 className="font-display font-bold text-4xl">Equipo {teamId}</h1>
          <p className="text-sm font-semibold opacity-90 mt-2">Un solo celular para todo el equipo. Anoten a los integrantes en el orden en que van a jugar.</p>
        </div>

        <div className="bg-surface rounded-xl p-5 flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold text-muted">Nombre del equipo</span>
            <input value={name} onChange={e => setName(e.target.value)} maxLength={24} className={`${input} py-3 text-xl font-display font-semibold`} />
          </label>

          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold text-muted">Integrantes</span>
            {members.map((m, i) => (
              <div key={i} className="flex gap-2 items-center">
                <span className={`w-9 h-9 shrink-0 rounded-md ${color.bg} flex items-center justify-center font-display font-bold text-white`}>{i + 1}</span>
                <input value={m} placeholder={`Jugador ${i + 1}`} maxLength={15}
                  onChange={e => setMembers(ms => ms.map((x, j) => (j === i ? e.target.value : x)))}
                  className={`${input} flex-1 min-w-0 py-2 text-lg font-semibold`} />
                {members.length > 1 && (
                  <button type="button" aria-label="Quitar" onClick={() => setMembers(ms => ms.filter((_, j) => j !== i))}
                    className="w-9 h-9 rounded-md text-bad hover:bg-bad/15 flex items-center justify-center"><FaTimes /></button>
                )}
              </div>
            ))}
            {members.length < 8 && (
              <button type="button" onClick={() => setMembers(ms => [...ms, ''])}
                className="w-full border border-dashed border-outline/60 py-2 rounded-md font-semibold text-muted hover:text-on-surface flex items-center justify-center gap-2">
                <FaPlus className="text-xs" /> Agregar integrante
              </button>
            )}
          </div>
        </div>

        <button type="submit" className="btn btn-primary w-full text-xl !py-4">Listo</button>
      </form>
    </div>
  );
}
