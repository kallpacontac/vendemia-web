'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * HABLARLE A MIA · «oye, tengo esto, esto y esto»
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 19-dic-2026, Alvaro: «lo más práctico con voz, rápido», y «la voz no usaremos
 * IA». Se toca el micrófono, se habla, se toca otra vez y lo dicho se manda solo.
 *
 * Pasar la voz a texto NO usa IA: lo hace el dictado del navegador (Web Speech
 * API), gratis, y el texto va saliendo mientras se habla. Lo traen Chrome
 * (Android y PC) y Safari. La IA solo entra después, para entender lo dicho y
 * armar los post-its.
 *
 * Donde el navegador no dicta (Firefox, o el iPhone con el panel instalado, que
 * a veces no lo deja), queda el micrófono DEL TECLADO del celular: también es
 * gratis y sin IA. Entonces el botón abre la caja de texto y lo dice. Si el
 * dictado del navegador falla una vez (o dos veces no oye nada), este celular
 * se queda en «teclado» (localStorage) para no hacerle probar lo que no sirve.
 *
 * Se toca para empezar y se toca para parar, no «mantener pulsado»: en el
 * celular ese gesto falla (el dedo se mueve, se suelta sin querer).
 */
import { useCallback, useEffect, useRef, useState } from 'react';

/** Un dictado largo («tengo esto, esto y esto») cabe de sobra; más, se corta y se manda. */
const MAX_DICTADO_S = 120;
const CLAVE_MODO = 'mia:voz';

export const USA_EL_TECLADO = 'Aquí tu navegador no dicta. Toca el micrófono 🎤 de tu teclado, habla y luego envía.';

/* La Web Speech API no está en los tipos de TypeScript: lo justo para usarla. */
interface Resultado {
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

/**
 * El iPhone con el panel instalado (pantalla de inicio): ahí el dictado de Safari
 * arranca —se enciende el micrófono— pero no devuelve texto (WebKit bug 321436;
 * ya lo contaba Firtman con iOS 14.5). Se va directo al teclado.
 */
function esIphoneInstalado(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const instalado = (navigator as { standalone?: boolean }).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches;
  return ios && Boolean(instalado);
}

const usaTeclado = (): boolean => {
  if (esIphoneInstalado()) return true;
  try {
    return localStorage.getItem(CLAVE_MODO) !== null;
  } catch {
    return false;
  }
};
const quedarseEnTeclado = () => {
  try {
    localStorage.setItem(CLAVE_MODO, 'teclado');
  } catch {
    /* modo privado: se vuelve a probar la próxima vez */
  }
};

/**
 * @param alTexto  lo dicho, ya terminado: se manda a Mia.
 * @param alTeclado abrir la caja de texto para dictar con el teclado.
 */
export function useDictado(alTexto: (texto: string) => void, alTeclado: () => void) {
  const [escuchando, setEscuchando] = useState(false);
  /** Lo que se va oyendo, para enseñarlo mientras se habla. */
  const [parcial, setParcial] = useState('');
  const [aviso, setAviso] = useState<string | null>(null);

  const alTextoRef = useRef(alTexto);
  alTextoRef.current = alTexto;
  const alTecladoRef = useRef(alTeclado);
  alTecladoRef.current = alTeclado;
  const reconocedor = useRef<Reconocedor | null>(null);
  const texto = useRef('');
  const fallo = useRef(false);
  const vacios = useRef(0);
  const corte = useRef<ReturnType<typeof setTimeout> | null>(null);

  const limpiarCorte = () => {
    if (corte.current) clearTimeout(corte.current);
    corte.current = null;
  };
  const alTecladoConAviso = () => {
    setAviso(USA_EL_TECLADO);
    alTecladoRef.current();
  };

  const empezar = useCallback(() => {
    setAviso(null);
    setParcial('');
    const Ctor = ctorDelNavegador();
    if (!Ctor || usaTeclado()) return alTecladoConAviso();
    let r: Reconocedor;
    try {
      r = new Ctor();
    } catch {
      quedarseEnTeclado();
      return alTecladoConAviso();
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
      if (!e.error || e.error === 'no-speech' || e.error === 'aborted') return;
      fallo.current = true;
      if (e.error === 'not-allowed') setAviso('Activa el permiso del micrófono para hablarle a Mia, o usa el 🎤 de tu teclado.');
      else {
        quedarseEnTeclado();
        alTecladoConAviso();
      }
    };
    r.onend = () => {
      limpiarCorte();
      reconocedor.current = null;
      setEscuchando(false);
      setParcial('');
      const dicho = texto.current.trim();
      if (dicho) {
        vacios.current = 0;
        alTextoRef.current(dicho);
      } else if (!fallo.current) {
        // Dos veces sin oír nada: en este celular el dictado del navegador no sirve.
        vacios.current += 1;
        if (vacios.current >= 2) {
          quedarseEnTeclado();
          alTecladoConAviso();
        } else setAviso('No te escuché. Toca el micrófono y vuelve a intentarlo.');
      }
    };
    reconocedor.current = r;
    try {
      r.start();
      setEscuchando(true);
      corte.current = setTimeout(() => r.stop(), MAX_DICTADO_S * 1000);
    } catch {
      reconocedor.current = null;
      quedarseEnTeclado();
      alTecladoConAviso();
    }
  }, []);

  /** Para y manda lo dicho. */
  const terminar = useCallback(() => reconocedor.current?.stop(), []);

  /** Para y tira lo dicho. */
  const cancelar = useCallback(() => {
    limpiarCorte();
    texto.current = '';
    fallo.current = true;
    reconocedor.current?.abort();
    setEscuchando(false);
    setParcial('');
  }, []);

  // Al salir se corta y se tira.
  useEffect(
    () => () => {
      limpiarCorte();
      reconocedor.current?.abort();
    },
    [],
  );

  return { escuchando, parcial, aviso, quitarAviso: () => setAviso(null), empezar, terminar, cancelar };
}
