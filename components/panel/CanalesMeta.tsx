'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * CANALES DE META · WhatsApp oficial, Instagram y Messenger
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Solo para el dueño o el administrador. El dueño conecta él mismo, en la
 * ventana de Meta, con su cuenta de Facebook:
 *   · WhatsApp: Embedded Signup en modo coexistencia. Sigue usando la app
 *     WhatsApp Business en su celular, y el asesor contesta por la API oficial.
 *     Al terminar, Meta pide escanear un QR DESDE LA APP del negocio: es Meta
 *     quien lo muestra, no nosotros (la regla «no hay QR en el panel» sigue).
 *   · Instagram y Messenger: elige su página de Facebook; el Instagram
 *     profesional vinculado a ella entra con la misma página.
 *
 * Lo del servidor está en modules/canales-meta; la base, en su sql/0001.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Instagram, MessageCircle, RefreshCw, Unplug } from 'lucide-react';
import { useSesion } from './Sesion';
import { useAvisar } from './Avisos';
import { supabase } from '@/lib/supabase/client';

type Canal = 'whatsapp' | 'instagram' | 'messenger';

interface FilaCanal {
  canal: Canal;
  nombre: string | null;
  coexistencia: boolean;
  estado: 'conectado' | 'error';
  error: string | null;
  conectado_at: string;
  ultimo_evento: string | null;
  detalle: { plantillas?: Record<string, string> } & Record<string, unknown>;
}

interface Plantilla {
  nombre: string;
  para: string;
  estado: string;
  categoria: string;
  motivo: string | null;
}

interface PaginaFb {
  id: string;
  nombre: string;
  instagram: { id: string; usuario: string | null } | null;
}

interface Conversacion {
  canal: 'instagram' | 'messenger';
  cliente: string;
  ultimo: string;
  mensajes: Array<{ id: number; at: string; mio: boolean; texto: string | null; adjuntos: string[] }>;
}

const ADJUNTO: Record<string, string> = {
  image: 'una foto', video: 'un video', audio: 'un audio', file: 'un archivo', sticker: 'un sticker',
  story_mention: 'una mención en su historia', share: 'una publicación', reel: 'un reel',
};

interface RespuestaFb {
  authResponse?: { code?: string } | null;
  status?: string;
}

interface Fb {
  init(o: Record<string, unknown>): void;
  login(cb: (r: RespuestaFb) => void, o: Record<string, unknown>): void;
}

declare global {
  interface Window {
    FB?: Fb;
    fbAsyncInit?: () => void;
  }
}

const APP_ID = process.env.NEXT_PUBLIC_META_APP_ID ?? '';
const CONFIG_WA = process.env.NEXT_PUBLIC_META_CONFIG_WHATSAPP ?? '';
const CONFIG_PAGINAS = process.env.NEXT_PUBLIC_META_CONFIG_PAGINAS ?? '';
const VERSION = process.env.NEXT_PUBLIC_META_GRAPH_VERSION || 'v27.0';

const ESTADO_PLANTILLA: Record<string, string> = {
  APPROVED: '✅ Aprobada',
  PENDING: '⏳ En revisión',
  IN_APPEAL: '⏳ En apelación',
  REJECTED: '❌ Rechazada',
  PAUSED: '⏸️ Pausada por Meta',
  DISABLED: '❌ Desactivada',
  SIN_PEDIR: 'Sin pedir',
  ERROR: '⚠️ No se pudo pedir',
};

let sdk: Promise<Fb> | null = null;
function cargarSdk(): Promise<Fb> {
  if (sdk) return sdk;
  sdk = new Promise<Fb>((resolve, reject) => {
    if (window.FB) {
      window.FB.init({ appId: APP_ID, autoLogAppEvents: true, xfbml: false, version: VERSION });
      return resolve(window.FB);
    }
    window.fbAsyncInit = () => {
      window.FB!.init({ appId: APP_ID, autoLogAppEvents: true, xfbml: false, version: VERSION });
      resolve(window.FB!);
    };
    const s = document.createElement('script');
    s.src = 'https://connect.facebook.net/es_LA/sdk.js';
    s.async = true;
    s.defer = true;
    s.crossOrigin = 'anonymous';
    s.onerror = () => {
      sdk = null;
      reject(new Error('sdk'));
    };
    document.body.appendChild(s);
  });
  return sdk;
}

async function llamar<T>(accion: string, datos: Record<string, unknown>): Promise<T & { error?: string }> {
  const { data } = await supabase().auth.getSession();
  const jwt = data.session?.access_token;
  if (!jwt) return { error: 'Vuelve a entrar al panel.' } as T & { error?: string };
  const r = await fetch(`/api/meta/${accion}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` },
    body: JSON.stringify(datos),
  }).catch(() => null);
  if (!r) return { error: 'Sin conexión. Revisa tu internet.' } as T & { error?: string };
  return (await r.json().catch(() => ({ error: 'Respuesta inesperada.' }))) as T & { error?: string };
}

const fecha = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('es-PE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : null;

export default function CanalesMeta() {
  const { companyId } = useSesion();
  const avisar = useAvisar();
  const [canales, setCanales] = useState<FilaCanal[] | null>(null);
  const [falta, setFalta] = useState('');
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [plantillas, setPlantillas] = useState<Plantilla[] | null>(null);
  const [paginas, setPaginas] = useState<{ sello: string; lista: PaginaFb[] } | null>(null);
  const [elegida, setElegida] = useState('');
  const [conMessenger, setConMessenger] = useState(true);
  const [conInstagram, setConInstagram] = useState(true);
  const [numeroNuevo, setNumeroNuevo] = useState(false);
  const [pruebaPara, setPruebaPara] = useState('');
  const [pruebaTexto, setPruebaTexto] = useState('Hola, este es un mensaje de prueba de Vendemia.');
  const [pruebaPlantilla, setPruebaPlantilla] = useState(false);
  const [bandeja, setBandeja] = useState<Conversacion[] | null>(null);
  const [bandejaAbierta, setBandejaAbierta] = useState(false);
  const [respuestas, setRespuestas] = useState<Record<string, string>>({});
  const sesionWa = useRef<{ event?: string; data?: { waba_id?: string; phone_number_id?: string; current_step?: string; error_message?: string } } | null>(null);

  const leer = useCallback(async () => {
    if (!companyId) return;
    const { data, error } = await supabase().rpc('meta_panel', { p_company: companyId });
    if (error) {
      setFalta(/meta_panel|schema cache|could not find/i.test(error.message) ? 'Falta aplicar modules/canales-meta/sql/0001_canales_meta.sql en la base.' : error.message);
      return;
    }
    setFalta('');
    setCanales(((data as { canales?: FilaCanal[] })?.canales ?? []) as FilaCanal[]);
  }, [companyId]);

  useEffect(() => {
    void leer();
  }, [leer]);

  // La ventana de Meta avisa por postMessage qué cuenta y qué número se eligieron.
  useEffect(() => {
    const escuchar = (ev: MessageEvent) => {
      if (!/^https:\/\/([a-z0-9-]+\.)?facebook\.com$/.test(ev.origin)) return;
      try {
        const d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
        if (d?.type === 'WA_EMBEDDED_SIGNUP') sesionWa.current = d;
      } catch {
        /* otros mensajes del SDK */
      }
    };
    window.addEventListener('message', escuchar);
    return () => window.removeEventListener('message', escuchar);
  }, []);

  const wa = canales?.find((c) => c.canal === 'whatsapp');
  const ig = canales?.find((c) => c.canal === 'instagram');
  const ms = canales?.find((c) => c.canal === 'messenger');

  const verPlantillas = useCallback(
    async (pedir: boolean) => {
      if (!companyId) return;
      setOcupado(pedir ? 'plantillas' : null);
      const r = await llamar<{ plantillas?: Plantilla[] }>('plantillas', { companyId, pedir });
      setOcupado(null);
      if (r.error) return avisar(r.error, 'error');
      setPlantillas(r.plantillas ?? []);
      if (pedir) avisar('Plantillas enviadas a revisión de Meta. Suele tardar de minutos a 24 h.');
    },
    [companyId, avisar],
  );

  useEffect(() => {
    if (wa) void verPlantillas(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wa?.conectado_at]);

  async function conectarWhatsapp() {
    if (!companyId) return;
    setOcupado('whatsapp');
    sesionWa.current = null;
    let fb: Fb;
    try {
      fb = await cargarSdk();
    } catch {
      setOcupado(null);
      return avisar('No cargó la ventana de Meta. Revisa que no la bloquee el navegador.', 'error');
    }
    const extras: Record<string, unknown> = { setup: {}, sessionInfoVersion: '3' };
    if (!numeroNuevo) extras.featureType = 'whatsapp_business_app_onboarding';
    fb.login(
      (r) => {
        void (async () => {
          const code = r.authResponse?.code;
          if (!code) {
            setOcupado(null);
            return avisar('No se conectó: cerraste la ventana de Meta antes de terminar.', 'error');
          }
          // El postMessage suele llegar antes que esta respuesta; si no, se le da un momento.
          for (let i = 0; i < 20 && !sesionWa.current?.data?.waba_id; i++) await new Promise((ok) => setTimeout(ok, 150));
          const s = sesionWa.current;
          if (s?.event === 'CANCEL' || s?.event === 'ERROR') {
            setOcupado(null);
            return avisar(s.data?.error_message ? `Meta: ${s.data.error_message}` : 'No se terminó la conexión en la ventana de Meta.', 'error');
          }
          const res = await llamar<{ ok?: boolean; numero?: string | null; plantillas?: Plantilla[] | null }>('whatsapp', {
            companyId,
            code,
            wabaId: s?.data?.waba_id,
            phoneNumberId: s?.data?.phone_number_id,
            coexistencia: s?.event ? s.event === 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING' : !numeroNuevo,
          });
          setOcupado(null);
          if (!res.ok) return avisar(res.error ?? 'No se pudo conectar el WhatsApp.', 'error');
          avisar(`WhatsApp ${res.numero ?? ''} conectado por la API oficial.`.replace('  ', ' '));
          if (res.plantillas) setPlantillas(res.plantillas);
          void leer();
        })();
      },
      { config_id: CONFIG_WA, response_type: 'code', override_default_response_type: true, extras },
    );
  }

  async function conectarPaginas() {
    if (!companyId) return;
    setOcupado('paginas');
    let fb: Fb;
    try {
      fb = await cargarSdk();
    } catch {
      setOcupado(null);
      return avisar('No cargó la ventana de Meta. Revisa que no la bloquee el navegador.', 'error');
    }
    fb.login(
      (r) => {
        void (async () => {
          const code = r.authResponse?.code;
          if (!code) {
            setOcupado(null);
            return avisar('No se conectó: cerraste la ventana de Meta antes de terminar.', 'error');
          }
          const res = await llamar<{ sello?: string; paginas?: PaginaFb[] }>('paginas', { companyId, code });
          setOcupado(null);
          if (!res.sello || !res.paginas) return avisar(res.error ?? 'No se pudieron leer tus páginas.', 'error');
          setPaginas({ sello: res.sello, lista: res.paginas });
          setElegida(res.paginas.length === 1 ? res.paginas[0].id : '');
        })();
      },
      { config_id: CONFIG_PAGINAS, response_type: 'code', override_default_response_type: true },
    );
  }

  async function elegirPagina() {
    if (!companyId || !paginas || !elegida) return;
    setOcupado('elegir');
    const res = await llamar<{ ok?: boolean; conectados?: string[]; sinInstagram?: boolean }>('elegir', {
      companyId, sello: paginas.sello, pageId: elegida, messenger: conMessenger, instagram: conInstagram,
    });
    setOcupado(null);
    if (!res.ok) return avisar(res.error ?? 'No se pudo conectar.', 'error');
    setPaginas(null);
    avisar(
      res.sinInstagram
        ? 'Messenger conectado. Esa página no tiene un Instagram profesional vinculado: vincúlalo en Meta Business Suite y vuelve a conectar.'
        : 'Conectado. Los mensajes ya entran a tu bandeja.',
      res.sinInstagram ? 'error' : 'ok',
    );
    void leer();
  }

  async function enviarPrueba() {
    if (!companyId) return;
    setOcupado('probar');
    const r = await llamar<{ ok?: boolean }>('probar', { companyId, para: pruebaPara, texto: pruebaTexto, plantilla: pruebaPlantilla });
    setOcupado(null);
    if (!r.ok) return avisar(r.error ?? 'No se pudo enviar.', 'error');
    avisar('Enviado por la API oficial. Revisa ese WhatsApp.');
  }

  const verBandeja = useCallback(async () => {
    if (!companyId) return;
    const r = await llamar<{ conversaciones?: Conversacion[] }>('mensajes', { companyId });
    if (r.error) return avisar(r.error, 'error');
    setBandeja(r.conversaciones ?? []);
  }, [companyId, avisar]);

  // Abierta, se refresca sola cada 25 s mientras la pestaña está a la vista.
  const hayPaginas = Boolean(ig || ms);
  useEffect(() => {
    if (!bandejaAbierta || !hayPaginas) return;
    void verBandeja();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') void verBandeja();
    }, 25_000);
    return () => window.clearInterval(t);
  }, [bandejaAbierta, hayPaginas, verBandeja]);

  async function responder(c: Conversacion) {
    const k = `${c.canal}:${c.cliente}`;
    const texto = (respuestas[k] ?? '').trim();
    if (!companyId || !texto) return;
    setOcupado(`resp-${k}`);
    const r = await llamar<{ ok?: boolean }>('responder', { companyId, canal: c.canal, para: c.cliente, texto });
    setOcupado(null);
    if (!r.ok) return avisar(r.error ?? 'No se pudo enviar.', 'error');
    setRespuestas((x) => ({ ...x, [k]: '' }));
    // Se ve al momento; cuando Meta mande el eco, la lectura siguiente lo trae de la base.
    setBandeja((b) =>
      (b ?? []).map((x) =>
        x === c ? { ...x, mensajes: [...x.mensajes, { id: -Date.now(), at: new Date().toISOString(), mio: true, texto, adjuntos: [] }] } : x,
      ),
    );
    window.setTimeout(() => void verBandeja(), 4000);
  }

  async function desconectar(canal: Canal, etiqueta: string) {
    if (!companyId || !window.confirm(`¿Desconectar ${etiqueta}? Los mensajes nuevos dejarán de entrar a Vendemia.`)) return;
    setOcupado(`fuera-${canal}`);
    const r = await llamar<{ ok?: boolean }>('desconectar', { companyId, canal });
    setOcupado(null);
    if (!r.ok) return avisar(r.error ?? 'No se pudo desconectar.', 'error');
    avisar(`${etiqueta} desconectado.`);
    if (canal === 'whatsapp') setPlantillas(null);
    void leer();
  }

  const sinApp = !APP_ID;

  return (
    <section className="card" id="canales-meta" style={{ marginTop: 16 }}>
      <div className="card-mini-head">
        <h3>WhatsApp oficial, Instagram y Messenger</h3>
      </div>
      <p className="muted" style={{ fontSize: 13.5, margin: '4px 0 12px' }}>
        Conecta tus canales con Meta. Tu asistente responde por la API oficial y todo entra a la misma bandeja. Puedes seguir usando WhatsApp Business en tu celular.
      </p>

      {falta ? (
        <p className="muted" style={{ fontSize: 13 }}>{falta}</p>
      ) : sinApp ? (
        <p className="muted" style={{ fontSize: 13 }}>Todavía no está disponible en tu cuenta. Escríbenos y lo activamos.</p>
      ) : !canales ? (
        <p className="muted" style={{ fontSize: 13 }}>Cargando…</p>
      ) : (
        <div style={{ display: 'grid', gap: 14 }}>
          {/* ── WhatsApp ── */}
          <div className="sec" style={{ margin: 0 }}>
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <MessageCircle size={16} /> WhatsApp
            </h4>
            {wa ? (
              <>
                <p style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
                  <CheckCircle2 size={18} /> Conectado{wa.nombre ? <> · <b>{wa.nombre}</b></> : ''}
                  {wa.coexistencia ? <span className="muted" style={{ fontSize: 12.5 }}>(sigues usando la app en tu celular)</span> : null}
                </p>
                {wa.error && (
                  <p role="alert" style={{ marginTop: 8, padding: '8px 10px', borderRadius: 10, background: '#FFF1EC', color: '#9A2E12', fontSize: 13 }}>{wa.error}</p>
                )}
                {wa.ultimo_evento && <p className="muted" style={{ fontSize: 12, marginTop: 4 }}>Último mensaje recibido: {fecha(wa.ultimo_evento)}</p>}
                <div style={{ marginTop: 10 }}>
                  <b style={{ fontSize: 13 }}>Mensajes automáticos aprobados por Meta</b>
                  <p className="muted" style={{ fontSize: 12.5, margin: '2px 0 6px' }}>
                    Para escribirle a un cliente que no te escribió en las últimas 24 h (recordatorios, confirmaciones), Meta exige mensajes aprobados.
                  </p>
                  {plantillas ? (
                    <ul style={{ fontSize: 13, display: 'grid', gap: 4, paddingLeft: 0, listStyle: 'none' }}>
                      {plantillas.map((p) => (
                        <li key={p.nombre}>
                          {ESTADO_PLANTILLA[p.estado] ?? p.estado} · {p.para}
                          {p.categoria === 'MARKETING' ? <span className="muted"> (Meta la clasificó como promoción)</span> : null}
                          {p.motivo ? <span className="muted"> — {p.motivo}</span> : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted" style={{ fontSize: 13 }}>Cargando…</p>
                  )}
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  {plantillas?.some((p) => p.estado === 'SIN_PEDIR' || p.estado === 'ERROR') && (
                    <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(ocupado)} onClick={() => void verPlantillas(true)}>
                      {ocupado === 'plantillas' ? 'Enviando…' : 'Pedir aprobación'}
                    </button>
                  )}
                  <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(ocupado)} onClick={() => void desconectar('whatsapp', 'WhatsApp')}>
                    <Unplug size={15} /> Desconectar
                  </button>
                </div>
                <details style={{ marginTop: 12 }}>
                  <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Enviar un mensaje de prueba</summary>
                  <div style={{ display: 'grid', gap: 8, marginTop: 8, maxWidth: 420 }}>
                    <label style={{ fontSize: 13 }}>
                      A este WhatsApp (con código de país)
                      <input className="input" inputMode="numeric" placeholder="51987654321" value={pruebaPara} onChange={(e) => setPruebaPara(e.target.value)} />
                    </label>
                    <label className="check-inline">
                      <input type="radio" name="prueba-tipo" checked={!pruebaPlantilla} onChange={() => setPruebaPlantilla(false)} />
                      Mi texto <span className="muted" style={{ fontSize: 12.5 }}>(llega si ese número te escribió en las últimas 24 h)</span>
                    </label>
                    <label className="check-inline">
                      <input type="radio" name="prueba-tipo" checked={pruebaPlantilla} onChange={() => setPruebaPlantilla(true)} />
                      Saludo de Meta «hello_world» <span className="muted" style={{ fontSize: 12.5 }}>(llega siempre, en inglés)</span>
                    </label>
                    {!pruebaPlantilla && (
                      <textarea className="input" rows={2} maxLength={1000} value={pruebaTexto} onChange={(e) => setPruebaTexto(e.target.value)} />
                    )}
                    <div>
                      <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(ocupado) || pruebaPara.replace(/\D/g, '').length < 8} onClick={() => void enviarPrueba()}>
                        {ocupado === 'probar' ? 'Enviando…' : 'Enviar'}
                      </button>
                    </div>
                  </div>
                </details>
              </>
            ) : (
              <>
                <p className="muted" style={{ fontSize: 13 }}>
                  Al pulsar, se abre la ventana de Meta: entra con el Facebook del negocio, elige tu WhatsApp Business y, al final, escanea con la app WhatsApp Business el código que te muestra Meta.
                </p>
                <label className="check-inline" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={numeroNuevo} onChange={(e) => setNumeroNuevo(e.target.checked)} />
                  Es un número nuevo que no usaré en la app WhatsApp Business
                </label>
                <div style={{ marginTop: 10 }}>
                  <button type="button" className="btn btn-primary btn-sm" disabled={Boolean(ocupado) || !CONFIG_WA} onClick={() => void conectarWhatsapp()}>
                    {ocupado === 'whatsapp' ? 'Conectando…' : 'Conectar WhatsApp'}
                  </button>
                </div>
              </>
            )}
          </div>

          {/* ── Instagram y Messenger ── */}
          <div className="sec" style={{ margin: 0 }}>
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Instagram size={16} /> Instagram y Messenger
            </h4>
            {(ig || ms) && (
              <ul style={{ fontSize: 14, display: 'grid', gap: 6, paddingLeft: 0, listStyle: 'none' }}>
                {[ms && { c: ms, etiqueta: 'Messenger' }, ig && { c: ig, etiqueta: 'Instagram' }]
                  .filter((x): x is { c: FilaCanal; etiqueta: string } => Boolean(x))
                  .map(({ c, etiqueta }) => (
                    <li key={c.canal} style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <CheckCircle2 size={16} /> {etiqueta}{c.nombre ? <> · <b>{c.nombre}</b></> : ''}
                      {c.error ? <span style={{ color: '#9A2E12', fontSize: 12.5 }}>{c.error}</span> : null}
                      <button type="button" className="btn btn-ghost btn-sm" disabled={Boolean(ocupado)} onClick={() => void desconectar(c.canal, etiqueta)}>
                        <Unplug size={14} /> Desconectar
                      </button>
                    </li>
                  ))}
              </ul>
            )}
            {(ig || ms) && (
              <details style={{ marginTop: 10 }} open={bandejaAbierta} onToggle={(e) => setBandejaAbierta((e.target as HTMLDetailsElement).open)}>
                <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600 }}>Mensajes de Instagram y Messenger</summary>
                <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className="muted" style={{ fontSize: 12.5 }}>Lo último que te escribieron. Se actualiza solo.</span>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => void verBandeja()} aria-label="Actualizar">
                      <RefreshCw size={14} />
                    </button>
                  </div>
                  {!bandeja ? (
                    <p className="muted" style={{ fontSize: 13 }}>Cargando…</p>
                  ) : bandeja.length === 0 ? (
                    <p className="muted" style={{ fontSize: 13 }}>Todavía no entró ningún mensaje. Escríbele a tu página o a tu Instagram desde otra cuenta para probar.</p>
                  ) : (
                    bandeja.map((c) => {
                      const k = `${c.canal}:${c.cliente}`;
                      return (
                        <div key={k} style={{ border: '1px solid var(--line, #E6E2DA)', borderRadius: 10, padding: 10, display: 'grid', gap: 6, minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                            {c.canal === 'instagram' ? <Instagram size={14} /> : <MessageCircle size={14} />}
                            <b>{c.canal === 'instagram' ? 'Instagram' : 'Messenger'}</b>
                            <span className="muted">· Cliente ···{c.cliente.slice(-4)} · {fecha(c.ultimo)}</span>
                          </div>
                          <div style={{ display: 'grid', gap: 4 }}>
                            {c.mensajes.map((m) => (
                              <p
                                key={m.id}
                                style={{
                                  margin: 0, fontSize: 13.5, padding: '6px 9px', borderRadius: 9, maxWidth: '85%', overflowWrap: 'anywhere',
                                  justifySelf: m.mio ? 'end' : 'start', background: m.mio ? '#EEF3EC' : '#F4F2EE',
                                }}
                              >
                                {m.texto || (m.adjuntos.length ? `Envió ${m.adjuntos.map((a) => ADJUNTO[a] ?? 'un adjunto').join(', ')}` : '…')}
                              </p>
                            ))}
                          </div>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
                            <textarea
                              className="input"
                              rows={1}
                              maxLength={1000}
                              placeholder="Escribe tu respuesta"
                              style={{ flex: 1, minWidth: 0 }}
                              value={respuestas[k] ?? ''}
                              onChange={(e) => setRespuestas((x) => ({ ...x, [k]: e.target.value }))}
                            />
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              disabled={Boolean(ocupado) || !(respuestas[k] ?? '').trim()}
                              onClick={() => void responder(c)}
                            >
                              {ocupado === `resp-${k}` ? 'Enviando…' : 'Responder'}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <p className="muted" style={{ fontSize: 12 }}>Meta deja contestar hasta 24 horas después del último mensaje del cliente.</p>
                </div>
              </details>
            )}
            {paginas ? (
              <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
                <b style={{ fontSize: 13 }}>¿Cuál es la página del negocio?</b>
                {paginas.lista.map((p) => (
                  <label key={p.id} className="check-inline">
                    <input type="radio" name="pagina-fb" checked={elegida === p.id} onChange={() => setElegida(p.id)} />
                    {p.nombre}
                    <span className="muted" style={{ fontSize: 12.5 }}>{p.instagram ? ` · Instagram @${p.instagram.usuario ?? p.instagram.id}` : ' · sin Instagram vinculado'}</span>
                  </label>
                ))}
                <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap' }}>
                  <label className="check-inline">
                    <input type="checkbox" checked={conMessenger} onChange={(e) => setConMessenger(e.target.checked)} /> Messenger
                  </label>
                  <label className="check-inline">
                    <input type="checkbox" checked={conInstagram} onChange={(e) => setConInstagram(e.target.checked)} /> Instagram
                  </label>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-primary btn-sm" disabled={!elegida || (!conMessenger && !conInstagram) || Boolean(ocupado)} onClick={() => void elegirPagina()}>
                    {ocupado === 'elegir' ? 'Conectando…' : 'Conectar'}
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPaginas(null)}>Cancelar</button>
                </div>
              </div>
            ) : (
              <>
                {!(ig && ms) && (
                  <p className="muted" style={{ fontSize: 13 }}>
                    Entra con el Facebook que administra la página del negocio. El Instagram debe ser profesional y estar vinculado a esa página.
                  </p>
                )}
                <div style={{ marginTop: 8 }}>
                  <button type="button" className={`btn btn-sm ${ig && ms ? 'btn-ghost' : 'btn-primary'}`} disabled={Boolean(ocupado) || !CONFIG_PAGINAS} onClick={() => void conectarPaginas()}>
                    {ocupado === 'paginas' ? 'Abriendo Meta…' : ig || ms ? 'Cambiar o añadir' : 'Conectar Instagram y Messenger'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
