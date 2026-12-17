// Protocolo compartido entre la app (pantalla principal) y la web (un celular por equipo).
// IMPORTANTE: copia de
//   daniel-uribe-juegos-navidad-app/src/teamgame/protocol.ts
// Si cambias algo allá, cópialo aquí también.

export type GameKind = 'preguntas' | 'mimica' | 'dibujo' | 'precio' | 'subasta' | 'encuesta';

export type Phase =
  | 'lobby'      // esperando que los equipos escaneen su QR
  | 'prep'       // "le toca al equipo X", cuenta regresiva
  | 'turn'       // pregunta / palabra / producto en juego
  | 'feedback'   // (preguntas/precio) mostrando el resultado
  | 'switch'     // cambio de jugador: pasar el celular
  | 'round_end'  // terminó la ronda (todos los equipos jugaron)
  | 'finished';  // terminó el juego

export interface TeamState {
  id: number;            // 1..4
  name: string;
  members: string[];
  joined: boolean;       // el celular del equipo ya registró integrantes
  connected: boolean;    // el celular está mandando señal
  nextMember: number;    // índice del integrante en turno (rota)
  score: number;         // preguntas/precio: puntos
  timeSec: number;       // mímica/dibujo: tiempo acumulado (menos es mejor)
  correct: number;       // aciertos (encuesta: tableros ganados · subasta: almacenes comprados)
  cash: number;          // subasta: dinero que les queda para pujar
  rounds?: RoundStat[];  // marcador de cada ronda (índice = ronda - 1)
}

/**
 * Premio de la ronda: el equipo que la ganó sortea un paquete (número al azar)
 * y va por él a la mesa. `draws[teamId]` = número que le tocó (0 = sin premio).
 */
export interface PrizeView {
  round: number;
  winners: number[];
  draws: Record<number, number>;
  left: number; // paquetes que quedan en la mesa
}

/** Lo que hizo un equipo en una ronda. */
export interface RoundStat {
  time: number;     // mímica/dibujo: segundos del turno · preguntas: segundos que tardaron en contestar
  correct: number;  // aciertos
  points: number;   // preguntas/precio/encuesta: puntos · subasta: ganancia (o pérdida) del almacén
}

export const emptyRound = (): RoundStat => ({ time: 0, correct: 0, points: 0 });

/** Redondea a décimas de segundo (preguntas y precio miden el tiempo con décimas). */
export const tenths = (n: number) => Math.round(n * 10) / 10;

export const roundStat = (t: TeamState | undefined, round: number): RoundStat =>
  ({ ...emptyRound(), ...(t?.rounds?.[round - 1] || {}) });

/** Suma `d` al marcador de la ronda `round` del equipo. */
export const addRound = (t: TeamState, round: number, d: Partial<RoundStat>): TeamState => {
  const rounds = Array.from({ length: Math.max(round, t.rounds?.length || 0) }, (_, i) => ({ ...emptyRound(), ...(t.rounds?.[i] || {}) }));
  const r = rounds[round - 1];
  rounds[round - 1] = { time: tenths(r.time + (d.time || 0)), correct: r.correct + (d.correct || 0), points: r.points + (d.points || 0) };
  return { ...t, rounds };
};

/** Subasta: ganancia total (lo que valía lo que compraron menos lo que pagaron). */
export const teamProfit = (t: TeamState) => (t.rounds || []).reduce((a, r) => a + (r?.points || 0), 0);

export interface QuestionView {
  text: string;
  options: string[];
}

/** Atínale al precio: producto en juego (la foto solo sale en la pantalla principal). */
export interface PriceView {
  name: string;
  unit: string;
}

/** Subasta: artículo de un almacén. `value` es null hasta que se revela. */
export interface AuctionItemView {
  name: string;
  note: string;          // detalle que se descubre al revelar ("no prende", "de colección")
  value: number | null;
}

export interface AuctionView {
  unit: string;                 // nombre del almacén
  hint: string;                 // pista
  visible: AuctionItemView[];   // lo que se alcanza a ver
  hidden: number;               // cajas cerradas
  items: AuctionItemView[] | null; // todo el contenido (solo al revelar)
  total: number | null;         // valor total (solo al revelar)
  openingBid: number;
  highBid: number;
  highTeam: number;             // 0 = nadie ha pujado
  bids: { team: number; amount: number }[]; // últimas pujas, la más reciente primero
}

/* ---------- La Encuesta (tablero de respuestas) ---------- */

/**
 * Etapas de un tablero:
 *  buzz    → los dos equipos ven el botón; el primero que lo toca se queda con el tablero
 *  play    → ese equipo escribe respuestas (un integrante a la vez); con 3 tachas pierde el control
 *  steal   → el otro equipo tiene UNA oportunidad de robarse los puntos
 *  reveal  → se reparten los puntos y se destapan las respuestas que faltaron
 */
export type FeudStage = 'buzz' | 'play' | 'steal' | 'reveal';

export interface FeudAnswerView {
  text: string | null;    // null = sigue tapada
  points: number | null;  // null = sigue tapada
  team: number;           // equipo que la descubrió (0 = la destapó el conductor al final)
}

export type FeudVerdict = 'correct' | 'wrong' | 'repeat' | 'timeout' | 'retry';

export interface FeudLast {
  key: number;            // cambia en cada respuesta (para sonidos/animaciones)
  team: number;
  speaker: string;
  heard: string;          // lo que escribieron
  idx: number;            // respuesta del tablero (-1 = no está)
  verdict: FeudVerdict;
  reason: string;
}

export interface FeudView {
  board: number;          // tablero dentro de la ronda (1..boardsPerRound)
  boardsPerRound: number;
  multiplier: number;     // puntos sencillos, dobles...
  question: string;
  answers: FeudAnswerView[];
  stage: FeudStage;
  answerTime: number;     // segundos para contestar
  pot: number;            // puntos acumulados en el tablero (sin multiplicar)
  strikes: number;        // tachas del equipo con el control
  control: number;        // equipo con el control del tablero (0 = nadie todavía)
  turnTeam: number;       // equipo cuyo celular puede contestar ahora (0 = nadie)
  speaker: string;        // quién contesta
  reps: Record<number, string>; // botón: quién pasa al frente por cada equipo
  buzzTeam: number;       // quién ganó el botón
  judging: boolean;       // la IA está revisando la respuesta
  last: FeudLast | null;
  winner: number;         // equipo que se llevó los puntos del tablero
  won: number;            // puntos que se llevó (ya multiplicados)
}

/** Respuesta de La Encuesta: texto que escribe el equipo en su celular. */
export interface AudioPayload { teamId: number; seq: number; text?: string }

export type ResultKind = 'answer' | 'timeout' | 'correct' | 'pass' | 'skip' | 'guess';

export interface ResultView {
  kind: ResultKind;
  correct: boolean;
  chosen: number | null;     // preguntas: opción elegida
  correctIdx: number | null; // preguntas: opción correcta
  points: number;            // preguntas/precio: puntos ganados
  penalty: number;           // mímica/dibujo: segundos de castigo
  reveal: string;            // palabra o respuesta correcta
  guess: number | null;      // precio: lo que dijo el equipo
  actual: number | null;     // precio: precio real
}

/** Estado que la pantalla principal manda a los celulares cada segundo. */
export interface PublicState {
  game: GameKind;
  sessionId: string;
  seq: number;          // cambia en cada transición de fase
  phase: Phase;
  numTeams: number;
  totalRounds: number;
  itemsPerTurn: number;  // total del turno del equipo (siempre 4 × perPlayer, se reparte entre los que haya)
  perPlayer: number;     // preguntas/palabras por integrante si el equipo es de 4 (base del total)
  playerItem: number;    // cuántas lleva el integrante en turno
  roundCategories: string[]; // categoría de cada ronda
  round: number;
  activeTeam: number;    // equipo que juega (0 si nadie)
  validatorTeam: number; // equipo que valida (0 si no aplica)
  itemInTurn: number;    // cuántas lleva el equipo en este turno
  itemCounter: number;   // contador global de preguntas/palabras
  countdown: number;     // segundos restantes de la fase actual
  turnElapsed: number;   // mímica/dibujo: segundos del turno actual
  teams: TeamState[];
  question: QuestionView | null;
  word: string | null;
  price: PriceView | null;
  auction: AuctionView | null;
  result: ResultView | null;
  category: string | null; // categoría de la ronda actual
  feud?: FeudView | null;  // la encuesta: tablero en juego
  prize?: PrizeView | null; // premio de la ronda que acaba de terminar
  answered?: number[];      // preguntas/precio (todos a la vez): equipos que ya contestaron / ya están listos
  results?: Record<number, ResultView> | null; // preguntas/precio (todos a la vez): resultado de cada equipo
}

/** Preguntas y Atínale al precio: todos los equipos juegan la misma pregunta al mismo tiempo. */
export const isSimultaneous = (g: GameKind) => g === 'preguntas' || g === 'precio';

export const EV = {
  STATE: 'state',
  HELLO: 'hello',
  JOIN: 'join',
  ACTION: 'action',
  DRAW: 'draw',
  STROKES: 'replace_state',
  CLEAR: 'clear',
  AUDIO: 'audio',
} as const;

export interface HelloPayload { teamId: number }
export interface JoinPayload { teamId: number; name: string; members: string[] }

export type ActionType = 'answer' | 'correct' | 'pass' | 'ready' | 'guess' | 'bid' | 'buzz' | 'play' | 'cede' | 'draw';
export interface ActionPayload {
  teamId: number;
  type: ActionType;
  seq: number;       // seq del estado que vio el celular (evita acciones duplicadas)
  option?: number;   // preguntas: 0..3
  guess?: number;    // precio: pesos
  amount?: number;   // subasta: nueva puja total en pesos
}

export const MAX_TEAMS = 4;

export const channelName = (game: GameKind, sessionId: string) => `tg_${game}_${sessionId}`;

/** Equipo que valida: el anterior en la rotación (juega 1 → valida 3, juega 2 → valida 1, ...). */
export const validatorFor = (activeTeam: number, numTeams: number) =>
  numTeams < 2 ? 0 : ((activeTeam - 2 + numTeams) % numTeams) + 1;

/** Integrantes del equipo (si no anotaron nombres, cuenta como 4). */
export const memberCount = (team: TeamState | undefined) => Math.max(1, team?.members.length || 4);

/** Integrantes de referencia: el total de cada equipo es siempre como si fueran 4. */
export const BASE_MEMBERS = 4;
export const turnTotal = (perPlayer: number) => Math.max(1, perPlayer) * BASE_MEMBERS;

/**
 * El total del turno se reparte parejo entre los integrantes que haya: con 20 y 5 integrantes,
 * 4 cada uno; con 3, 7/7/6 (los primeros en pasar llevan una más). Así todos los equipos juegan
 * lo mismo aunque tengan distinto número de personas.
 * Regresa en qué bloque va `itemsDone`, cuántas lleva ese integrante y cuántas le tocan.
 */
export const memberSlot = (total: number, members: number, itemsDone: number) => {
  const n = Math.max(1, members);
  const base = Math.floor(total / n);
  const rem = total % n;
  let start = 0;
  for (let k = 0; ; k++) {
    const quota = base + (k < rem ? 1 : 0);
    if (quota <= 0 || itemsDone < start + quota || start + quota >= total) return { block: k, done: itemsDone - start, quota };
    start += quota;
  }
};

/** Progreso del integrante en turno de `team`: "n de quota" (n empieza en 1). */
export const memberProgress = (s: PublicState, team: TeamState | undefined) => {
  const idx = s.phase === 'feedback' || s.phase === 'switch' ? Math.max(0, s.itemInTurn - 1) : s.itemInTurn;
  const sl = memberSlot(s.itemsPerTurn, memberCount(team), idx);
  return { n: Math.min(sl.done + 1, sl.quota), quota: sl.quota };
};

/** Cuántas le tocan al integrante que está por empezar (en prep o cambio de jugador). */
export const nextQuota = (s: PublicState, team: TeamState | undefined) =>
  memberSlot(s.itemsPerTurn, memberCount(team), s.itemInTurn).quota;

/** En el cambio de jugador: ¿este equipo sí pasa el celular? (todos a la vez, no todos cambian juntos) */
export const switchesNow = (s: PublicState, team: TeamState | undefined) =>
  s.itemInTurn > 0 && memberSlot(s.itemsPerTurn, memberCount(team), s.itemInTurn).done === 0;

/** "2 de 4": en cuál va el integrante en turno (del equipo activo si no se indica). */
export const progressText = (s: PublicState, team?: TeamState) => {
  const p = memberProgress(s, team ?? s.teams.find(t => t.id === s.activeTeam));
  return `${p.n} de ${p.quota}`;
};

/** Cómo se reparte el total entre `members` integrantes: "4 c/u" o "7, 7 y 6". */
export const splitText = (perPlayer: number, members: number) => {
  const total = turnTotal(perPlayer);
  const n = Math.max(1, members);
  const base = Math.floor(total / n), rem = total % n;
  if (!rem) return `${base} c/u`;
  if (!base) return `${total} de ${n} juegan 1 (rotan cada ronda)`;
  return `${rem} juegan ${base + 1} y ${n - rem} juegan ${base}`;
};

export const memberName = (team: TeamState | undefined, offset = 0): string => {
  if (!team) return '';
  const n = team.members.length;
  if (n === 0) return `Jugador ${((team.nextMember + offset) % 4) + 1}`;
  return team.members[(team.nextMember + offset) % n];
};

export const TEAM_COLORS: Record<number, { text: string; bg: string; border: string; ring: string; hex: string }> = {
  1: { text: 'text-team1-soft', bg: 'bg-team1', border: 'border-team1', ring: 'ring-team1', hex: '#C8302F' },
  2: { text: 'text-team2-soft', bg: 'bg-team2', border: 'border-team2', ring: 'ring-team2', hex: '#1F8452' },
  3: { text: 'text-team3-soft', bg: 'bg-team3', border: 'border-team3', ring: 'ring-team3', hex: '#C88A1C' },
  4: { text: 'text-team4-soft', bg: 'bg-team4', border: 'border-team4', ring: 'ring-team4', hex: '#2F6FC4' },
};

/** Juegos que se ganan por puntos o dinero (los demás por tiempo). */
export const isScored = (g: GameKind) => g === 'preguntas' || g === 'precio' || g === 'subasta' || g === 'encuesta';

/** Subasta: dinero que les queda + valor de lo que ganaron. */
export const teamWorth = (t: TeamState) => (t.cash || 0) + t.score;

/** Marcador de un equipo como texto. */
export const scoreLabel = (game: GameKind, t: TeamState) =>
  game === 'subasta' ? signedMoney(teamProfit(t))
    : game === 'preguntas' ? `${t.correct} ✓`
    : game === 'encuesta' ? `${t.correct} 🏆 · ${t.score} pts`
    : isScored(game) ? `${t.score} pts`
    : `${t.correct} ✓ · ${formatTime(t.timeSec)}`;

/** Dinero con signo: +$1,200 / -$300. */
export const signedMoney = (n: number) => `${n > 0 ? '+' : n < 0 ? '-' : ''}${formatMoney(Math.abs(n))}`;

export const formatMoney = (n: number) =>
  `$${n.toLocaleString('es-MX', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

export const formatTime = (sec: number) =>
  `${Math.floor(sec / 60)}:${(sec % 60).toString().padStart(2, '0')}`;

/**
 * Comparador del ranking (negativo = `a` va antes):
 *  - subasta: más dinero (lo que les sobró + lo que vale lo que compraron)
 *  - preguntas: más correctas; empate → menos tiempo en contestar
 *  - precio: más puntos (más cerca del precio); empate → menos tiempo en contestar
 *  - encuesta: más tableros ganados; empate → más puntos
 *  - mímica/dibujo: más adivinadas; empate → menos tiempo. Los que aún no juegan van al final.
 */
export const compareTeams = (game: GameKind) => (a: TeamState, b: TeamState): number => {
  if (game === 'subasta') return teamWorth(b) - teamWorth(a);
  if (game === 'preguntas') return b.correct - a.correct || a.timeSec - b.timeSec;
  if (game === 'precio') return b.score - a.score || a.timeSec - b.timeSec;
  if (game === 'encuesta') return b.correct - a.correct || b.score - a.score;
  if (isScored(game)) return b.score - a.score;
  const played = (t: TeamState) => t.timeSec > 0 || t.correct > 0;
  return Number(played(b)) - Number(played(a)) || b.correct - a.correct || a.timeSec - b.timeSec;
};

export const rankTeams = (s: PublicState): TeamState[] =>
  [...s.teams.slice(0, s.numTeams)].sort(compareTeams(s.game));

/** Equipos en primer lugar (más de uno = empate). */
export const winnersOf = (s: PublicState): TeamState[] => {
  const ranked = rankTeams(s);
  const cmp = compareTeams(s.game);
  return ranked.filter(t => cmp(t, ranked[0]) === 0);
};

/** Puntos de Atínale al precio: 1000 si queda a 5% o menos, baja mientras más lejos. */
export const pricePoints = (guess: number, actual: number) => {
  if (!(actual > 0) || !(guess >= 0)) return 0;
  const err = Math.abs(guess - actual) / actual;
  if (err <= 0.05) return 1000;
  if (err >= 1) return 0;
  return Math.round(1000 * (1 - err) ** 2);
};
