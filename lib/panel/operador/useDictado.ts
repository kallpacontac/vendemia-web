'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * HABLARLE A MIA · «oye, tengo esto, esto y esto»
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 19-dic-2026, Alvaro: «lo más práctico con voz, rápido». Se toca el
 * micrófono, se habla, se toca otra vez y lo dicho se manda solo.
 *
 * Dos caminos, y se elige el primero que sirva:
 *
 *   1. EL DICTADO DEL NAVEGADOR (Web Speech API). Gratis, sin IA y el texto va
 *      saliendo mientras se habla. Lo traen Chrome (Android y PC) y Safari.
 *   2. GRABAR Y TRANSCRIBIR EN LA WEB (/api/asistente/voz). Para donde el
 *      dictado no está o falla: Firefox y, sobre todo, el iPhone con el panel
 *      instalado como app, donde Safari a veces no deja dictar. No pasa por el
 *      bot: Mia no depende de él (decisión del 19-dic).
 *
 * Si el dictado del navegador falla (permiso del servicio, red) o dos veces
 * seguidas no oye nada, este celular se queda en «grabar» (localStorage): no se
 * le vuelve a hacer probar lo que ya no le funcionó.
 *
 * Se toca para empezar y se toca para parar, no «mantener pulsado»: en el
 * celular ese gesto falla (ver useGrabadora).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useGrabadora } from '@/components/panel/asistente/useGrabadora';
import { supabase } from '@/lib/supabase/client';

/** Un dictado largo («tengo esto, esto y esto») cabe de sobra; más, se corta y se manda. */
const MAX_DICTADO_S = 120;
const CLAVE_MODO = 'mia:voz';

type Estado = 'reposo' | 'escuchando' | 'grabando' | 'transcribiendo';

/* La Web Speech API no está en los tipos de TypeScript: lo justo para usarla. */
interface Resultado {
  isFinal: boolean;
  0: { transcript: string };
}
interface EventoResultado {
  results: ArrayLike<Resultado>;
}
interface Reconocedor {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: EventoResultado) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
}
type CtorReconocedor = new () => Reconocedor;

function ctorDelNavegador(): CtorReconocedor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: CtorReconocedor; webkitSpeechRecognition?: CtorReconocedor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const leerModo = (): 'navegador' | 'grabar' => {
  try {
    return localStorage.getItem(CLAVE_MODO) === 'grabar' ? 'grabar' : 'navegador';
  } catch {
    return 'navegador';
  }
};
const quedarseEnGrabar = () => {
  try {
    localStorage.setItem(CLAVE_MODO, 'grabar');
  } catch {
    /* modo privado: da igual, se vuelve a probar la próxima vez */
  }
};

/** Lo que devuelve la ruta de voz. */
const ERRORES_VOZ: Record<string, string> = {
  sin_voz: 'Aquí no puedo pasar tu voz a texto todavía. Escríbelo, por favor.',
  demasiados: 'Muchos audios seguidos. Espera unos minutos.',
  muy_largo: 'El audio es muy largo. Prueba en partes más cortas.',
  vacio: 'No te escuché. Toca el micrófono y vuelve a intentarlo.',
};

export function useDictado(companyId: string, alTexto: (texto: string) => void) {
  const [estado, setEstado] = useState<Estado>('reposo');
  /** Lo que se va oyendo, para enseñarlo mientras se habla. */
  const [parcial, setParcial] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);
  const [haySoporte, setHaySoporte] = useState(false);

  const alTextoRef = useRef(alTexto);
  alTextoRef.current = alTexto;
  const reconocedor = useRef<Reconocedor | null>(null);
  const texto = useRef('');
  const fallo = useRef(false);
  const vacios = useRef(0);
  const corte = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Camino 2: grabar y transcribir en la web.
  const grabadora = useGrabadora((audio) => {
    void (async () => {
      setEstado('transcribiendo');
      try {
        const { data } = await supabase().auth.getSession();
        const res = await fetch(`/api/asistente/voz?company_id=${encodeURIComponent(companyId)}`, {
          method: 'POST',
          headers: { 'content-type': audio.type || 'audio/webm', authorization: `Bearer ${data.session?.access_token ?? ''}` },
          body: audio,
        });
        const r = (await res.json().catch(() => ({ status: `http_${res.status}` }))) as { status: string; texto?: string };
        if (r.status === 'ok' && r.texto?.trim()) alTextoRef.current(r.texto.trim());
        else setAviso(ERRORES_VOZ[r.status] ?? 'No pude pasar tu voz a texto. Inténtalo otra vez o escríbelo.');
      } catch {
        setAviso('Sin conexión. Revisa tu internet e inténtalo otra vez.');
      } finally {
        setEstado('reposo');
      }
    })();
  });

  useEffect(() => {
    setHaySoporte(Boolean(ctorDelNavegador()) || grabadora.disponible);
  }, [grabadora.disponible]);

  const limpiarCorte = () => {
    if (corte.current) clearTimeout(corte.current);
    corte.current = null;
  };

  const empezar = useCallback(() => {
    setAviso(null);
    setParcial('');
    const Ctor = ctorDelNavegador();
    if (!Ctor || leerModo() === 'grabar') {
      setEstado('grabando');
      void grabadora.empezar();
      return;
    }
    let r: Reconocedor;
    try {
      r = new Ctor();
    } catch {
      quedarseEnGrabar();
      setEstado('grabando');
      void grabadora.empezar();
      return;
    }
    r.lang = 'es-PE';
    r.continuous = true;
    r.interimResults = true;
    texto.current = '';
    fallo.current = false;
    r.onresult = (e) => {
      // En Chrome de Android, en modo continuo, cada resultado puede traer TODO lo
      // dicho hasta ahí: si empieza por lo ya juntado, lo reemplaza en vez de sumarse.
      let todo = '';
      for (const x of Array.from(e.results)) {
        const t = (x[0]?.transcript ?? '').replace(/\s+/g, ' ').trim();
        if (!t) continue;
        todo = todo && t.toLowerCase().startsWith(todo.toLowerCase()) ? t : `${todo} ${t}`.trim();
      }
      texto.current = todo;
      setParcial(todo);
    };
    r.onerror = (e) => {
      // 'no-speech' y 'aborted' no son fallos del dictado: solo no se habló.
      if (e.error && e.error !== 'no-speech' && e.error !== 'aborted') {
        fallo.current = true;
        if (e.error === 'not-allowed' && !grabadora.disponible) setAviso('Activa el permiso del micrófono para hablarle a Mia.');
        else {
          quedarseEnGrabar();
          setAviso('Aquí el dictado del navegador no funciona. Toca el micrófono otra vez: grabaré tu voz.');
        }
      }
    };
    r.onend = () => {
      limpiarCorte();
      reconocedor.current = null;
      setEstado('reposo');
      setParcial('');
      const dicho = texto.current.trim();
      if (dicho) {
        vacios.current = 0;
        alTextoRef.current(dicho);
      } else if (!fallo.current) {
        // Dos veces sin oír nada: en este celular el dictado no sirve.
        vacios.current += 1;
        if (vacios.current >= 2) {
          quedarseEnGrabar();
          setAviso('No te escuché. Toca el micrófono otra vez: grabaré tu voz.');
        } else setAviso('No te escuché. Toca el micrófono y vuelve a intentarlo.');
      }
    };
    reconocedor.current = r;
    try {
      r.start();
      setEstado('escuchando');
      corte.current = setTimeout(() => r.stop(), MAX_DICTADO_S * 1000);
    } catch {
      reconocedor.current = null;
      quedarseEnGrabar();
      setEstado('grabando');
      void grabadora.empezar();
    }
  }, [grabadora]);

  /** Para y manda lo dicho. */
  const terminar = useCallback(() => {
    if (reconocedor.current) reconocedor.current.stop();
    else grabadora.terminar();
  }, [grabadora]);

  /** Para y tira lo dicho. */
  const cancelar = useCallback(() => {
    limpiarCorte();
    if (reconocedor.current) {
      texto.current = '';
      fallo.current = true;
      reconocedor.current.abort();
    } else grabadora.cancelar();
    setEstado('reposo');
    setParcial('');
  }, [grabadora]);

  // Al salir se corta y se tira.
  useEffect(
    () => () => {
      limpiarCorte();
      reconocedor.current?.abort();
    },
    [],
  );

  // La grabadora avisa cuando de verdad empezó o si no pudo (permiso denegado).
  const enCurso = estado === 'escuchando' || (estado === 'grabando' && grabadora.estado !== 'reposo');
  useEffect(() => {
    if (estado === 'grabando' && grabadora.estado === 'reposo' && !grabadora.disponible) {
      setEstado('reposo');
      setAviso('Activa el permiso del micrófono para hablarle a Mia.');
    }
  }, [estado, grabadora.estado, grabadora.disponible]);

  return {
    /** Hay alguna forma de hablar en este navegador. */
    disponible: haySoporte,
    estado,
    enCurso,
    parcial,
    segundos: grabadora.segundos,
    aviso,
    quitarAviso: () => setAviso(null),
    empezar,
    terminar,
    cancelar,
  };
}
