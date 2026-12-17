// Protocolo del juego "Foto navideña" entre la app (pantalla principal) y la web (celular de cada jugador).
// IMPORTANTE: este archivo está duplicado en
//   daniel-uribe-juegos-navidad-app/src/components/foto/fotoProtocol.ts
// Si cambias algo aquí, cópialo también allá.

export const FOTO_BUCKET = 'bucket-fotos-juegos';

export const fotoChannel = (sessionId: string) => `foto-${sessionId}`;

/** open = reciben fotos · closed = ya no se aceptan · results = la IA ya eligió */
export type FotoPhase = 'open' | 'closed' | 'results';

export interface FotoSubmission {
  id: string;     // id del jugador (lo genera su celular)
  name: string;
  path: string;   // ruta dentro del bucket
  url: string;    // URL pública
  at: number;
}

export interface FotoState {
  phase: FotoPhase;
  received: string[];                       // ids de jugadores cuya foto ya llegó
  places: { id: string; place: number }[];  // 1.º, 2.º, 3.º y 4.º (solo en results)
  removed: string[];                        // rutas de fotos que quitó el conductor (hay que tomar otra)
}

export const FOTO_EV = {
  hello: 'hello',     // celular → app: { id }
  photo: 'photo',     // celular → app: FotoSubmission
  state: 'state',     // app → todos: FotoState
} as const;
