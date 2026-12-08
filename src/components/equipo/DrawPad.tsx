import { useEffect, useRef, useState } from 'react';
import { FaEraser, FaTrash, FaUndo } from 'react-icons/fa';
import { EV } from '../../lib/teamgame';

type Point = { x: number; y: number };
type Stroke = { color: string; size: number; points: Point[] };

const COLORS = ['#000000', '#ef4444', '#3b82f6', '#22c55e', '#eab308', '#d946ef', '#92400e'];

/**
 * Lienzo vertical 3:4 (mismo formato que en la pantalla principal).
 * Manda los trazos en vivo; `item` identifica la palabra para que la pantalla ignore trazos viejos.
 */
export default function DrawPad({ item, send }: { item: number; send: (event: string, payload: unknown) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [color, setColor] = useState('#000000');
  const [size, setSize] = useState(0.012);
  const strokes = useRef<Stroke[]>([]);
  const current = useRef<Stroke | null>(null);
  const lastSent = useRef<Point | null>(null);
  const lastSendTime = useRef(0);
  const [count, setCount] = useState(0);

  const redraw = () => {
    const c = canvasRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    const w = c.width, h = c.height;
    for (const st of strokes.current) {
      if (!st.points.length) continue;
      ctx.beginPath();
      ctx.strokeStyle = st.color;
      ctx.lineWidth = st.size * Math.min(w, h);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.moveTo(st.points[0].x * w, st.points[0].y * h);
      if (st.points.length === 1) ctx.lineTo(st.points[0].x * w + 0.1, st.points[0].y * h);
      for (let i = 1; i < st.points.length; i++) ctx.lineTo(st.points[i].x * w, st.points[i].y * h);
      ctx.stroke();
    }
  };

  const syncAll = () => send(EV.STROKES, { item, strokes: strokes.current });

  // Palabra nueva → lienzo limpio
  useEffect(() => {
    strokes.current = [];
    current.current = null;
    setCount(0);
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  // Ajustar resolución al tamaño real
  useEffect(() => {
    const resize = () => {
      const c = canvasRef.current;
      if (!c) return;
      const dpr = window.devicePixelRatio || 1;
      c.width = c.clientWidth * dpr;
      c.height = c.clientHeight * dpr;
      redraw();
    };
    resize();
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);

  const pos = (e: React.PointerEvent): Point => {
    const r = canvasRef.current!.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    };
  };

  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    canvasRef.current?.setPointerCapture(e.pointerId);
    const p = pos(e);
    current.current = { color, size, points: [p] };
    lastSent.current = p;
    strokes.current = [...strokes.current, current.current];
    redraw();
  };

  const move = (e: React.PointerEvent) => {
    if (!current.current) return;
    const p = pos(e);
    const pts = current.current.points;
    const prev = pts[pts.length - 1];
    pts.push(p);
    const c = canvasRef.current;
    const ctx = c?.getContext('2d');
    if (c && ctx) {
      ctx.beginPath();
      ctx.strokeStyle = current.current.color;
      ctx.lineWidth = current.current.size * Math.min(c.width, c.height);
      ctx.lineCap = 'round';
      ctx.moveTo(prev.x * c.width, prev.y * c.height);
      ctx.lineTo(p.x * c.width, p.y * c.height);
      ctx.stroke();
    }
    const now = Date.now();
    if (now - lastSendTime.current > 60 && lastSent.current) {
      send(EV.DRAW, { item, p0: lastSent.current, p1: p, color: current.current.color, size: current.current.size });
      lastSent.current = p;
      lastSendTime.current = now;
    }
  };

  const up = () => {
    if (!current.current) return;
    current.current = null;
    setCount(strokes.current.length);
    syncAll(); // la versión completa corrige cualquier trazo perdido
  };

  const undo = () => {
    strokes.current = strokes.current.slice(0, -1);
    setCount(strokes.current.length);
    redraw();
    syncAll();
  };

  const clear = () => {
    strokes.current = [];
    setCount(0);
    redraw();
    send(EV.CLEAR, { item });
  };

  return (
    <div className="flex flex-col gap-2 flex-1">
      <canvas
        ref={canvasRef}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className="bg-white rounded-xl border-2 border-white/20 mx-auto max-w-full"
        style={{ aspectRatio: '3 / 4', height: 'min(62dvh, calc((100vw - 24px) * 4 / 3))', touchAction: 'none' }}
      />
      <div className="bg-[#191a24] rounded-xl p-3 border border-white/10 flex flex-col gap-3">
        <div className="flex justify-between">
          {COLORS.map(c => (
            <button key={c} onClick={() => setColor(c)} aria-label={`Color ${c}`}
              className={`w-9 h-9 rounded-full border-2 ${color === c ? 'border-white scale-110' : 'border-transparent'}`}
              style={{ backgroundColor: c }} />
          ))}
          <button onClick={() => setColor('#ffffff')} aria-label="Borrador"
            className={`w-9 h-9 rounded-full bg-white text-black flex items-center justify-center border-2 ${color === '#ffffff' ? 'border-pink-500 scale-110' : 'border-gray-300'}`}>
            <FaEraser size={14} />
          </button>
        </div>
        <div className="flex items-center gap-3">
          <input type="range" min="0.004" max="0.05" step="0.004" value={size} onChange={e => setSize(parseFloat(e.target.value))} className="flex-1" aria-label="Grosor" />
          <button onClick={undo} disabled={count === 0} className="w-11 h-11 bg-white/10 rounded-xl flex items-center justify-center disabled:opacity-30" aria-label="Deshacer"><FaUndo /></button>
          <button onClick={clear} className="w-11 h-11 bg-red-500/20 text-red-400 rounded-xl flex items-center justify-center" aria-label="Borrar todo"><FaTrash /></button>
        </div>
      </div>
    </div>
  );
}
