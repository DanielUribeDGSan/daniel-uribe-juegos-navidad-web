// Celular de cada jugador en "Foto navideña": escribe su nombre, toma la foto con la cámara
// (no se puede subir desde la galería) y la manda a la pantalla principal.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { FaCamera, FaCheckCircle, FaRedo, FaSyncAlt, FaPaperPlane } from 'react-icons/fa';
import { supabase } from '../../lib/supabase';
import { FOTO_BUCKET, FOTO_EV, fotoChannel } from '../../lib/foto';
import type { FotoState, FotoSubmission } from '../../lib/foto';

type Saved = { id: string; name: string; sent?: FotoSubmission };
type Step = 'name' | 'camera' | 'preview' | 'sending' | 'sent';

const MAX_SIDE = 1600;   // la foto se reduce a 1600 px por lado (~300-600 KB)
const QUALITY = 0.85;

const storeKey = (s: string) => `foto_${s}`;
const readSaved = (s: string): Saved | null => {
  try { return JSON.parse(localStorage.getItem(storeKey(s)) || 'null'); } catch { return null; }
};
const writeSaved = (s: string, v: Saved) => { try { localStorage.setItem(storeKey(s), JSON.stringify(v)); } catch { /* sin almacenamiento */ } };
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);

const Screen = ({ children }: { children: React.ReactNode }) => (
  <div className="relative z-10 min-h-[100dvh] flex flex-col items-center justify-center p-6 text-center">{children}</div>
);
const Img3D = ({ name, className = '' }: { name: string; className?: string }) => (
  <img src={`/3d/${name}.png`} alt="" aria-hidden="true" draggable={false} className={`img-3d object-contain ${className}`} />
);
const PLACE_LABEL = ['', '¡Primer lugar!', '¡Segundo lugar!', '¡Tercer lugar!', '¡Cuarto lugar!'];

export default function FotoPhone() {
  const sessionId = new URLSearchParams(window.location.search).get('s') || '';
  const [saved, setSaved] = useState<Saved>(() => readSaved(sessionId) ?? { id: newId(), name: '' });
  const [step, setStep] = useState<Step>(() => (readSaved(sessionId)?.sent ? 'sent' : 'name'));
  const [name, setName] = useState(saved.name);
  const [host, setHost] = useState<FotoState | null>(null);
  const [error, setError] = useState('');
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [shot, setShot] = useState<{ blob: Blob; url: string } | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chRef = useRef<RealtimeChannel | null>(null);
  const savedRef = useRef(saved);
  savedRef.current = saved;

  useEffect(() => writeSaved(sessionId, saved), [sessionId, saved]);

  // Canal en tiempo real con la pantalla principal
  useEffect(() => {
    if (!sessionId) return;
    const ch = supabase.channel(fotoChannel(sessionId), { config: { broadcast: { self: false } } });
    ch.on('broadcast', { event: FOTO_EV.state }, ({ payload }) => setHost(payload as FotoState));
    ch.subscribe(status => {
      if (status !== 'SUBSCRIBED') return;
      ch.send({ type: 'broadcast', event: FOTO_EV.hello, payload: { id: savedRef.current.id } });
      // Si ya la había mandado, se vuelve a avisar por si la pantalla se reinició
      if (savedRef.current.sent) ch.send({ type: 'broadcast', event: FOTO_EV.photo, payload: savedRef.current.sent });
    });
    chRef.current = ch;
    return () => { supabase.removeChannel(ch); chRef.current = null; };
  }, [sessionId]);

  const received = !!host?.received.includes(saved.id);
  const removed = !!(saved.sent && host?.removed.includes(saved.sent.path));
  useEffect(() => {
    if (!host || !saved.sent) return;
    if (removed) {
      // El conductor quitó su foto: tiene que tomar otra
      setSaved(s => ({ ...s, sent: undefined }));
      setError('Tu foto se quitó de la pantalla. Toma otra, por favor.');
      setStep('name');
    } else if (host.phase === 'open' && step === 'sent' && !received) {
      // Reenviar por si se perdió el mensaje
      chRef.current?.send({ type: 'broadcast', event: FOTO_EV.photo, payload: saved.sent });
    }
  }, [host, step, saved.sent, received, removed]);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
  }, []);

  const startCamera = useCallback(async (mode: 'environment' | 'user') => {
    setError('');
    stopCamera();
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('La cámara solo funciona si abres la página con https.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: mode }, width: { ideal: 1920 }, height: { ideal: 1920 } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
    } catch (e) {
      const n = (e as DOMException)?.name;
      setError(n === 'NotAllowedError'
        ? 'No diste permiso para usar la cámara. Actívalo en la configuración del navegador y vuelve a intentar.'
        : 'No se pudo abrir la cámara. Cierra otras apps que la estén usando y vuelve a intentar.');
    }
  }, [stopCamera]);

  useEffect(() => {
    if (step === 'camera') startCamera(facing);
    else stopCamera();
  }, [step, facing, startCamera, stopCamera]);
  useEffect(() => () => stopCamera(), [stopCamera]);

  const takePhoto = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    const scale = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * scale), h = Math.round(v.videoHeight * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d')!;
    if (facing === 'user') { g.translate(w, 0); g.scale(-1, 1); } // la selfie se guarda como se ve en pantalla
    g.drawImage(v, 0, 0, w, h);
    c.toBlob(blob => {
      if (!blob) return;
      setShot({ blob, url: URL.createObjectURL(blob) });
      setStep('preview');
    }, 'image/jpeg', QUALITY);
  };

  const retake = () => {
    if (shot) URL.revokeObjectURL(shot.url);
    setShot(null);
    setStep('camera');
  };

  const send = async () => {
    if (!shot) return;
    setStep('sending');
    setError('');
    const path = `${sessionId}/${saved.id}-${Date.now()}.jpg`;
    const { error: upErr } = await supabase.storage.from(FOTO_BUCKET).upload(path, shot.blob, { contentType: 'image/jpeg', upsert: false });
    if (upErr) {
      setError('No se pudo subir la foto. Revisa tu internet y vuelve a intentar.');
      setStep('preview');
      return;
    }
    const url = supabase.storage.from(FOTO_BUCKET).getPublicUrl(path).data.publicUrl;
    const sub: FotoSubmission = { id: saved.id, name: saved.name, path, url, at: Date.now() };
    chRef.current?.send({ type: 'broadcast', event: FOTO_EV.photo, payload: sub });
    setSaved(s => ({ ...s, sent: sub }));
    URL.revokeObjectURL(shot.url);
    setShot(null);
    setStep('sent');
  };

  if (!sessionId) {
    return (
      <Screen>
        <Img3D name="snowman" className="w-24 h-24 mb-4" />
        <h1 className="font-display font-bold text-2xl">Falta el código del juego</h1>
        <p className="text-muted font-semibold mt-2">Escanea el QR de la pantalla principal.</p>
      </Screen>
    );
  }

  const phase = host?.phase ?? 'open';
  const place = host?.places.find(p => p.id === saved.id)?.place;

  // Resultados
  if (phase === 'results') {
    return (
      <Screen>
        <Img3D name={place ? 'trophy' : 'sparkles'} className="w-28 h-28 mb-4 float" />
        <h1 className="font-display font-bold text-3xl">{place ? PLACE_LABEL[place] : '¡Gracias por participar!'}</h1>
        <p className="text-muted font-semibold mt-2">{place ? 'La IA eligió tu foto. ¡Felicidades!' : 'Mira los ganadores en la pantalla principal.'}</p>
        {saved.sent && <img src={saved.sent.url} alt="Tu foto" className="mt-6 w-full max-w-xs rounded-xl shadow-2xl" />}
      </Screen>
    );
  }

  // Ya no se aceptan fotos
  if (phase === 'closed' && step !== 'sent') {
    return (
      <Screen>
        <Img3D name="timer" className="w-24 h-24 mb-4" />
        <h1 className="font-display font-bold text-2xl">Ya se cerró la recepción de fotos</h1>
        <p className="text-muted font-semibold mt-2">La IA está por elegir las mejores. ¡Mira la pantalla!</p>
      </Screen>
    );
  }

  if (step === 'name') {
    return (
      <Screen>
        <div className="tile bg-cat-red w-full max-w-sm p-6 pr-28 text-left text-white mb-6">
          <Img3D name="sparkles" className="absolute right-3 top-1/2 -translate-y-1/2 w-24 h-24 float" />
          <h1 className="font-display font-bold text-2xl">Foto navideña</h1>
          <p className="font-semibold opacity-90 mt-1">Toma la foto más bonita. La IA elige el podio.</p>
        </div>
        <form className="w-full max-w-sm flex flex-col gap-3"
          onSubmit={e => { e.preventDefault(); const n = name.trim(); if (!n) return; setSaved(s => ({ ...s, name: n })); setStep('camera'); }}>
          {error && <p className="text-left font-semibold text-bad">{error}</p>}
          <label className="text-left text-sm font-semibold text-muted" htmlFor="nombre">¿Cómo te llamas?</label>
          <input id="nombre" value={name} onChange={e => setName(e.target.value)} maxLength={30} autoComplete="given-name"
            placeholder="Tu nombre" className="w-full rounded-md bg-surface-high px-4 py-3.5 text-lg font-semibold outline-none focus:ring-2 focus:ring-gold" />
          <button type="submit" disabled={!name.trim()} className="btn btn-primary text-lg !py-3.5 mt-2">
            <FaCamera /> Abrir cámara
          </button>
        </form>
      </Screen>
    );
  }

  if (step === 'camera') {
    return (
      <div className="fixed inset-0 z-20 bg-black flex flex-col">
        <video ref={videoRef} playsInline muted autoPlay
          className="flex-1 min-h-0 w-full object-contain" style={facing === 'user' ? { transform: 'scaleX(-1)' } : undefined} />
        {error && (
          <div className="absolute inset-x-4 top-1/3 bg-surface rounded-xl p-5 text-center">
            <p className="font-semibold">{error}</p>
            <button onClick={() => startCamera(facing)} className="btn btn-primary mt-4"><FaRedo /> Reintentar</button>
          </div>
        )}
        <div className="shrink-0 flex items-center justify-around px-6 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] bg-black">
          <button onClick={() => setStep('name')} className="w-14 text-sm font-semibold text-white/80">Atrás</button>
          <button onClick={takePhoto} aria-label="Tomar foto"
            className="w-20 h-20 rounded-full bg-white border-[5px] border-white/40 bg-clip-padding active:scale-95 transition-transform" />
          <button onClick={() => setFacing(f => (f === 'user' ? 'environment' : 'user'))} aria-label="Cambiar cámara"
            className="w-14 h-14 rounded-full bg-white/15 text-white flex items-center justify-center text-xl">
            <FaSyncAlt />
          </button>
        </div>
      </div>
    );
  }

  if ((step === 'preview' || step === 'sending') && shot) {
    return (
      <div className="fixed inset-0 z-20 bg-black flex flex-col">
        <img src={shot.url} alt="Tu foto" className="flex-1 min-h-0 w-full object-contain" />
        {error && <p className="px-6 py-3 text-center font-semibold text-bad bg-black">{error}</p>}
        <div className="shrink-0 flex gap-3 px-5 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] bg-black">
          <button onClick={retake} disabled={step === 'sending'} className="btn btn-ghost flex-1 !py-3.5"><FaRedo /> Otra vez</button>
          <button onClick={send} disabled={step === 'sending'} className="btn btn-primary flex-1 !py-3.5">
            <FaPaperPlane /> {step === 'sending' ? 'Enviando…' : 'Enviar'}
          </button>
        </div>
      </div>
    );
  }

  // Enviada
  return (
    <Screen>
      <FaCheckCircle className="text-ok text-5xl mb-4" />
      <h1 className="font-display font-bold text-2xl">¡Listo, {saved.name}!</h1>
      <p className="text-muted font-semibold mt-2">
        {received || !host ? 'Tu foto ya está en la pantalla principal.' : 'Enviando tu foto a la pantalla…'}
      </p>
      {saved.sent && <img src={saved.sent.url} alt="Tu foto" className="mt-6 w-full max-w-xs rounded-xl shadow-2xl" />}
      {phase === 'open' && (
        <button onClick={() => setStep('camera')} className="btn btn-ghost mt-6"><FaCamera /> Tomar otra</button>
      )}
    </Screen>
  );
}
