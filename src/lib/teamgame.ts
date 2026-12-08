// Protocolo compartido entre la app (pantalla principal) y la web (un celular por equipo).
// IMPORTANTE: copia de
//   daniel-uribe-juegos-navidad-app/src/teamgame/protocol.ts
// Si cambias algo allá, cópialo aquí también.

export type GameKind = 'preguntas' | 'mimica' | 'dibujo';

export type Phase =
  | 'lobby'      // esperando que los equipos escaneen su QR
  | 'prep'       // "le toca al equipo X", cuenta regresiva
  | 'turn'       // pregunta / palabra en juego
  | 'feedback'   // (preguntas) mostrando si fue correcta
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
  score: number;         // preguntas: puntos
  timeSec: number;       // mímica/dibujo: tiempo acumulado (menos es mejor)
  correct: number;       // aciertos
}

export interface QuestionView {
  text: string;
  options: string[];
}

export type ResultKind = 'answer' | 'timeout' | 'correct' | 'pass' | 'skip';

export interface ResultView {
  kind: ResultKind;
  correct: boolean;
  chosen: number | null;     // preguntas: opción elegida
  correctIdx: number | null; // preguntas: opción correcta
  points: number;            // preguntas: puntos ganados
  penalty: number;           // mímica/dibujo: segundos de castigo
  reveal: string;            // palabra o respuesta correcta
}

/** Estado que la pantalla principal manda a los celulares cada segundo. */
export interface PublicState {
  game: GameKind;
  sessionId: string;
  seq: number;          // cambia en cada transición de fase
  phase: Phase;
  numTeams: number;
  totalRounds: number;
  itemsPerTurn: number;
  round: number;
  activeTeam: number;    // equipo que juega (0 si nadie)
  validatorTeam: number; // equipo que valida (0 si no aplica)
  itemInTurn: number;    // cuántas preguntas/palabras lleva el equipo en este turno
  itemCounter: number;   // contador global de preguntas/palabras
  countdown: number;     // segundos restantes de la fase actual
  turnElapsed: number;   // mímica/dibujo: segundos del turno actual
  teams: TeamState[];
  question: QuestionView | null;
  word: string | null;
  result: ResultView | null;
  category: string | null;
}

export const EV = {
  STATE: 'state',
  HELLO: 'hello',
  JOIN: 'join',
  ACTION: 'action',
  DRAW: 'draw',
  STROKES: 'replace_state',
  CLEAR: 'clear',
} as const;

export interface HelloPayload { teamId: number }
export interface JoinPayload { teamId: number; name: string; members: string[] }

export type ActionType = 'answer' | 'correct' | 'pass' | 'ready';
export interface ActionPayload {
  teamId: number;
  type: ActionType;
  seq: number;       // seq del estado que vio el celular (evita acciones duplicadas)
  option?: number;   // preguntas: 0..3
}

export const MAX_TEAMS = 4;

export const channelName = (game: GameKind, sessionId: string) => `tg_${game}_${sessionId}`;

/** Equipo que valida: el anterior en la rotación (juega 1 → valida 3, juega 2 → valida 1, ...). */
export const validatorFor = (activeTeam: number, numTeams: number) =>
  numTeams < 2 ? 0 : ((activeTeam - 2 + numTeams) % numTeams) + 1;

export const memberName = (team: TeamState | undefined, offset = 0): string => {
  if (!team) return '';
  const n = team.members.length;
  if (n === 0) return `Jugador ${((team.nextMember + offset) % 4) + 1}`;
  return team.members[(team.nextMember + offset) % n];
};

export const TEAM_COLORS: Record<number, { text: string; bg: string; border: string; ring: string; hex: string }> = {
  1: { text: 'text-team1-soft', bg: 'bg-team1', border: 'border-team1', ring: 'ring-team1', hex: '#E84A27' },
  2: { text: 'text-team2-soft', bg: 'bg-team2', border: 'border-team2', ring: 'ring-team2', hex: '#6D28D9' },
  3: { text: 'text-team3-soft', bg: 'bg-team3', border: 'border-team3', ring: 'ring-team3', hex: '#2563EB' },
  4: { text: 'text-team4-soft', bg: 'bg-team4', border: 'border-team4', ring: 'ring-team4', hex: '#D97706' },
};

export const formatTime = (sec: number) =>
  `${Math.floor(sec / 60)}:${(sec % 60).toString().padStart(2, '0')}`;

/** Ranking: preguntas por puntos (desc), mímica/dibujo por tiempo (asc). */
export const rankTeams = (s: PublicState): TeamState[] => {
  const teams = s.teams.slice(0, s.numTeams);
  if (s.game === 'preguntas') return [...teams].sort((a, b) => b.score - a.score);
  // Mímica/dibujo: los equipos que aún no juegan van al final (su tiempo todavía es 0:00)
  const played = (t: TeamState) => t.timeSec > 0 || t.correct > 0;
  return [...teams].sort((a, b) =>
    Number(played(b)) - Number(played(a)) || a.timeSec - b.timeSec || b.correct - a.correct,
  );
};
