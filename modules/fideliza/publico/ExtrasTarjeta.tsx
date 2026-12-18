'use client';

/**
 * Lo que la tarjeta del cliente enseña aparte (sql/0028), en su propia llamada (`extras`):
 *
 *   · «Regálale a un amigo» (RegalaVisita.tsx): su vale y el botón para mandarlo por WhatsApp. El
 *     enlace (/n/<slug>/unirse?de=<código>) no abre esta tarjeta: solo dice quién regala.
 *   · «Guardar con Google»: para recuperarla si cambia de celular. Solo si el servidor tiene
 *     Google configurado. Dentro de Instagram/Facebook, Google no deja entrar: se avisa.
 *
 * Sin la 0028 (o apagado por el negocio), no pinta nada. Los nodos van sueltos (fragmento)
 * porque la tarjeta ordena sus cajas con `order` de flex (estilos/tarjeta.css).
 */
import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import RegalaVisita, { fotoDelVale, mensajeRegalo, regaloDe, type Amigos } from './RegalaVisita';

export interface Extras {
  status: string;
  slug?: string;
  google?: boolean;
  google_disponible?: boolean;
  amigos?: Amigos | null;
}

/** Leído al cargar el módulo: la tarjeta limpia la URL y puede volver a montarse (ver Tarjeta.tsx). */
const GOOGLE_AL_CARGAR = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('google') : null;

const VUELTA: Record<string, { texto: string; bien: boolean }> = {
  ok: { texto: 'Listo: tu tarjeta quedó guardada con Google. Si cambias de celular, la recuperas desde la página del negocio.', bien: true },
  recuperada: { texto: '¡Recuperaste tu tarjeta! El enlace anterior ya no funciona: usa esta.', bien: true },
  cancelado: { texto: 'No se guardó con Google.', bien: false },
  error: { texto: 'No se pudo con Google. Inténtalo otra vez.', bien: false },
};

const dentroDeApp = () => typeof navigator !== 'undefined' && /Instagram|FBAN|FBAV|FB_IAB|Line\//.test(navigator.userAgent);

export default function ExtrasTarjeta({ muestra, token, negocio, activa, logo, marca, quien, alListo }: {
  /** Vista previa de Mi club: lo que enseñar, sin pedirlo al servidor. */
  muestra?: Extras | null;
  token: string; negocio: string; activa: boolean; logo: string | null; marca: string;
  /** Nombre de pila de quien tiene la tarjeta, como sale en su vale. */
  quien: string;
  /** 17-dic-2026: y la foto del vale, para que la celebración también lo mande como foto. */
  alListo?: (r: { mensaje: string; regalo: string | null; foto: string | null } | null) => void;
}) {
  const [x, setX] = useState<Extras | null>(null);
  const [vuelta, setVuelta] = useState<string | null>(null);
  const [yendo, setYendo] = useState(false);
  const [enApp, setEnApp] = useState(false);

  useEffect(() => {
    if (muestra !== undefined) return setX(muestra);
    setEnApp(dentroDeApp());
    if (GOOGLE_AL_CARGAR && VUELTA[GOOGLE_AL_CARGAR]) {
      setVuelta(GOOGLE_AL_CARGAR);
      try {
        const u = new URL(window.location.href);
        u.searchParams.delete('google');
        window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash);
      } catch {
        /* sin limpiar: no pasa nada */
      }
    }
    let vivo = true;
    void fetch('/api/fideliza/publico/tarjeta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'extras', token }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: Extras | null) => {
        if (vivo && j?.status === 'ok') setX(j);
      })
      .catch(() => {});
    return () => {
      vivo = false;
    };
  }, [token, muestra]);

  async function guardarConGoogle() {
    setYendo(true);
    try {
      const r = await fetch('/api/fideliza/publico/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'guardar', token }),
      });
      const j = (await r.json().catch(() => ({}))) as { url?: string };
      if (r.ok && j.url) {
        window.location.href = j.url;
        return;
      }
      setVuelta('error');
    } catch {
      setVuelta('error');
    }
    setYendo(false);
  }

  const a = activa ? x?.amigos : null;
  const enlace = a && x?.slug ? `${window.location.origin}/n/${x.slug}/unirse?de=${a.codigo}` : '';
  // La celebración de la tarjeta (ganó o canjeó un premio) ofrece regalar: es cuando más ganas hay.
  const aviso = a && enlace ? mensajeRegalo(a, negocio, enlace) : null;
  const foto = a && enlace ? fotoDelVale(a, enlace, negocio, quien, marca) : null;
  useEffect(() => { alListo?.(aviso ? { mensaje: aviso, regalo: regaloDe(a!), foto } : null); }, [aviso, foto]); // eslint-disable-line react-hooks/exhaustive-deps
  const v = vuelta ? VUELTA[vuelta] : null;

  return (
    <>
      {v && (
        <div className={`fz-caja ${v.bien ? 'fz-ok' : 'fz-alerta'}`} role="status">
          {v.texto}
        </div>
      )}

      {a && enlace && <RegalaVisita a={a} enlace={enlace} negocio={negocio} logo={logo} marca={marca} quien={quien} />}

      {activa && x?.google_disponible && !x.google && (
        <section className="fz-caja fz-caja--flujo fz-google-caja" aria-label="Guardar con Google">
          <p className="fz-nota"><b>¿Y si cambias de celular?</b> Guarda tu tarjeta con Google y la recuperas en cualquier teléfono. Solo te reconocemos: no vemos tu correo ni tus datos.</p>
          {enApp ? (
            <p className="fz-mini">Para usar Google, abre tu tarjeta en Chrome o Safari (menú ··· › Abrir en el navegador).</p>
          ) : (
            <button type="button" className="fz-btn fz-google-btn" onClick={() => void guardarConGoogle()} disabled={yendo}>
              {yendo ? 'Abriendo Google…' : 'Guardar con Google'}
            </button>
          )}
        </section>
      )}
      {activa && x?.google && vuelta !== 'ok' && (
        <p className="fz-mini fz-google-lista"><Check size={14} aria-hidden="true" /> Tu tarjeta está guardada con Google.</p>
      )}
    </>
  );
}
