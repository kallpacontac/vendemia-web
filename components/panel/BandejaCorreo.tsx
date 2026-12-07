'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * EL CORREO EN LA BANDEJA · el canal «Correo» de Mensajes (datos 0041)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 5-dic-2026, Alvaro: correo y WhatsApp en un solo sitio, como Kommo/HighLevel. En Mensajes, el
 * selector «WhatsApp | Correo» de arriba de la lista cambia de canal; este componente pinta las
 * mismas tres partes que el de WhatsApp (.list, .chat, .info-pane) dentro de la misma rejilla,
 * así que en el celular funciona igual: la lista, y al tocar un correo, el hilo.
 *
 * Leer: RPC correo_estado / correo_hilos / correo_hilo (solo dueño y administrador).
 * Conectar, revisar y responder: /api/correo/<accion> (lib/bandeja-correo).
 * Sin conectar, el panel explica y ofrece los proveedores comunes + «Otro».
 *
 * ORDENADA (datos 0043, 7-dic: «un filtro de promociones, tenemos un montón… cómo la clasificamos
 * de forma ordenada»). Como Gmail, tres pestañas: Personas (lo que se atiende) · Promociones ·
 * Avisos. En Personas, como Front o Help Scout: Por responder · Abiertos · Hechos, y etiquetas.
 * «Hecho» saca el hilo hasta que vuelva a escribir. «Es una persona» / «Es promoción» vale para
 * ese remitente desde ya y para lo que venga. Las etiquetas son del CONTACTO: las mismas que en
 * WhatsApp y en el CRM (lib/panel/bandeja.ts).
 *
 * DATOS 0044 («dale con todas»). Encima del hilo, la barra del contacto (BarraContacto: etiquetas,
 * próximo paso, responsable, notas). Y quien escribe por primera vez llega como en Kommo:
 * «Contacto nuevo» con Agregar · Es el mismo que… (lo une a su WhatsApp) · Descartar (a Avisos).
 * En «Todo» (Mensajes con los dos canales en una lista) este componente pinta solo el hilo
 * (`soloHilo`): la lista es la de Mensajes.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronLeft, Link2, Mail, Megaphone, RefreshCw, RotateCcw, Send, Trash2, Unplug, User, UserPlus } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { useAvisar } from '@/components/panel/Avisos';
import { colorDe, cuando, iniciales } from '@/lib/panel/format';
import { PROVEEDORES, esCorreo, proveedor, type Proveedor } from '@/lib/bandeja-correo/proveedores';
import { cuandoPaso, marcarContacto, ponerTipoCorreo, vincularCorreo, type TipoCorreo } from '@/lib/panel/bandeja';
import BarraContacto from '@/components/panel/BarraContacto';
import './bandeja-correo.css';

interface Estado {
  conectado: boolean;
  email?: string;
  proveedor?: string;
  estado?: 'ok' | 'error';
  error?: string;
  revisado_at?: string | null;
}
interface Hilo {
  contacto: string;
  nombre: string;
  lead_id: string | null;
  asunto: string;
  resumen: string;
  espera: boolean;
  fecha: string;
  /** Desde la 0043. Sin ella no vienen: todo cuenta como persona, sin etiquetas. */
  clave?: string;
  tipo?: TipoCorreo;
  etiquetas?: string[];
  hecho?: boolean;
  /** Desde la 0044. */
  revisado?: boolean;
  paso?: string | null;
  paso_vence?: string | null;
  primero?: string;
}

/** Un contacto de WhatsApp, para «Es el mismo que…». */
export interface ContactoWa {
  id: string;
  nombre: string;
  telefono: string;
}

const tipoDe = (h: Hilo): TipoCorreo => h.tipo ?? 'persona';
/** Lo que pide respuesta: de una persona, último mensaje suyo, y no marcado «Hecho». */
export const porResponder = (h: Hilo) => tipoDe(h) === 'persona' && h.espera && !h.hecho;
/** Escribió por primera vez y nadie lo ha tocado (datos 0044; sin ella, nadie). */
export const porRevisar = (h: Hilo) => tipoDe(h) === 'persona' && h.revisado === false && !h.lead_id;
export type HiloCorreo = Hilo;

type Estado3 = 'nuevos' | 'responder' | 'abiertos' | 'hechos';
const PESTANAS: { id: TipoCorreo; titulo: string }[] = [
  { id: 'persona', titulo: 'Personas' },
  { id: 'promocion', titulo: 'Promociones' },
  { id: 'aviso', titulo: 'Avisos' },
];
interface Correo {
  id: string;
  direccion: 'entrada' | 'salida';
  asunto: string;
  texto: string;
  fecha: string;
}

type Carga = 'cargando' | 'falta_sql' | 'sin_permiso' | Estado;
interface Resp { status?: string; error?: string; nuevos?: number; sql?: string; codigo?: string }

/** Lo que no salió bien, en palabras, con el código al final para poder rastrearlo. */
const fallo = (r: Resp, base: string) =>
  r.status === 'falta_sql' ? `Falta preparar la base para el correo (datos ${r.sql ?? '0041'}).`
  : r.status === 'demasiados' ? 'Demasiados intentos seguidos. Espera unos minutos.'
  : `${base} (${r.codigo ?? r.status ?? 'sin respuesta'})`;

async function llamar(accion: string, cuerpo: Record<string, unknown>): Promise<Resp> {
  const { data } = await supabase().auth.getSession();
  const res = await fetch(`/api/correo/${accion}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify(cuerpo),
  });
  return (await res.json().catch(() => ({ status: `http_${res.status}` }))) as Resp;
}

const fecha = (s: string | null | undefined) => (s ? new Date(s) : null);

/** Para el selector de canal: ¿se puede usar el correo aquí y cuántos esperan respuesta? */
export function usePendientesCorreo(companyId: string | null) {
  const [r, setR] = useState<{ disponible: boolean; pendientes: number; hilos: Hilo[] }>({ disponible: false, pendientes: 0, hilos: [] });
  const [vuelta, setVuelta] = useState(0);
  useEffect(() => {
    if (!companyId) return;
    let vivo = true;
    const leer = async () => {
      const { data, error } = await supabase().rpc('correo_hilos', { p_company: companyId });
      if (!vivo) return;
      if (error) {
        // Sin la 0041 se enseña igual (para ver qué falta); sin permiso, no.
        const falta = error.code === 'PGRST202' || /correo_hilos/.test(error.message ?? '');
        setR({ disponible: falta, pendientes: 0, hilos: [] });
        return;
      }
      const hilos = (data ?? []) as Hilo[];
      setR({ disponible: true, pendientes: hilos.filter(porResponder).length, hilos });
    };
    void leer();
    const t = setInterval(() => document.visibilityState === 'visible' && void leer(), 60_000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [companyId, vuelta]);
  return { ...r, releer: useCallback(() => setVuelta((v) => v + 1), []) };
}

export default function BandejaCorreo({
  companyId,
  conmutador,
  enChat,
  setEnChat,
  abrir,
  soloHilo = false,
  contactosWa = [],
  alCambiar,
}: {
  companyId: string;
  conmutador: React.ReactNode;
  enChat: boolean;
  setEnChat: (v: boolean) => void;
  /** ?correo=<dirección>: el CRM abre directo ese hilo. */
  abrir?: string | null;
  /** En «Todo»: solo el hilo; la lista es la de Mensajes. */
  soloHilo?: boolean;
  /** Para «Es el mismo que…». */
  contactosWa?: ContactoWa[];
  /** Algo cambió (hecho, tipo, vincular): que la lista de fuera relea. */
  alCambiar?: () => void;
}) {
  const avisar = useAvisar();
  const [carga, setCarga] = useState<Carga>('cargando');
  const [hilos, setHilos] = useState<Hilo[]>([]);
  const [activo, setActivo] = useState<string | null>(null);
  const [correos, setCorreos] = useState<Correo[]>([]);
  const [cargandoHilo, setCargandoHilo] = useState(false);
  const [borrador, setBorrador] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [revisando, setRevisando] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [pestana, setPestana] = useState<TipoCorreo>('persona');
  const [estado3, setEstado3] = useState<Estado3>('abiertos');
  const [conEtiqueta, setConEtiqueta] = useState<string | null>(null);

  // Del CRM con ?correo=: ese hilo, en su pestaña.
  useEffect(() => {
    if (!abrir) return;
    setActivo(abrir.trim().toLowerCase());
    setEnChat(true);
  }, [abrir, setEnChat]);

  const leer = useCallback(async () => {
    const sb = supabase();
    const est = await sb.rpc('correo_estado', { p_company: companyId });
    if (est.error) {
      const falta = est.error.code === 'PGRST202' || /correo_estado/.test(est.error.message ?? '');
      setCarga(falta ? 'falta_sql' : 'sin_permiso');
      return;
    }
    setCarga(est.data as Estado);
    if (!(est.data as Estado).conectado) return;
    const h = await sb.rpc('correo_hilos', { p_company: companyId });
    if (!h.error) setHilos((h.data ?? []) as Hilo[]);
  }, [companyId]);

  const leerHilo = useCallback(
    async (contacto: string, silencioso = false) => {
      if (!silencioso) setCargandoHilo(true);
      const { data, error } = await supabase().rpc('correo_hilo', { p_company: companyId, p_contacto: contacto });
      if (!silencioso) setCargandoHilo(false);
      if (!error) setCorreos((data ?? []) as Correo[]);
    },
    [companyId],
  );

  useEffect(() => {
    void leer();
    const t = setInterval(() => document.visibilityState === 'visible' && void leer(), 30_000);
    return () => clearInterval(t);
  }, [leer]);

  useEffect(() => {
    if (activo) void leerHilo(activo);
    else setCorreos([]);
  }, [activo, leerHilo]);

  async function revisarAhora() {
    setRevisando(true);
    const r = await llamar('revisar', { company_id: companyId });
    setRevisando(false);
    if (r.status === 'ok') {
      avisar(r.nuevos ? `${r.nuevos} correo${r.nuevos === 1 ? '' : 's'} nuevo${r.nuevos === 1 ? '' : 's'}` : 'No hay correos nuevos', 'ok');
      await leer();
      if (activo) await leerHilo(activo, true);
    } else {
      avisar(fallo(r, 'No se pudo revisar el correo'), 'error');
      await leer();
    }
  }

  async function responder() {
    const texto = borrador.trim();
    if (!activo || !texto || enviando) return;
    setEnviando(true);
    const r = await llamar('enviar', { company_id: companyId, contacto: activo, texto });
    setEnviando(false);
    if (r.status === 'ok') {
      setBorrador('');
      avisar('Correo enviado', 'ok');
      await Promise.all([leer(), leerHilo(activo, true)]);
    } else {
      avisar(r.error || fallo(r, 'No se pudo enviar el correo'), 'error');
    }
  }

  async function desconectar() {
    if (!window.confirm('¿Desconectar el correo? Los correos que ya están aquí se quedan; los nuevos dejan de llegar.')) return;
    const r = await llamar('desconectar', { company_id: companyId });
    if (r.status === 'ok') {
      avisar('Correo desconectado', 'ok');
      setActivo(null);
      setHilos([]);
      await leer();
    } else avisar(fallo(r, 'No se pudo desconectar'), 'error');
  }

  const estado = typeof carga === 'object' ? carga : null;
  const conectado = !!estado?.conectado;
  const q = busqueda.trim().toLowerCase();
  const hilo = hilos.find((h) => h.contacto === activo) ?? null;

  // Al abrir un hilo desde fuera (el CRM), su pestaña.
  useEffect(() => {
    if (hilo && abrir && hilo.contacto === abrir.trim().toLowerCase()) setPestana(tipoDe(hilo));
  }, [hilo, abrir]);

  const cuenta = useMemo(() => {
    const deGente = hilos.filter((h) => tipoDe(h) === 'persona');
    return {
      nuevos: deGente.filter(porRevisar).length,
      persona: hilos.filter(porResponder).length,
      promocion: hilos.filter((h) => tipoDe(h) === 'promocion').length,
      aviso: hilos.filter((h) => tipoDe(h) === 'aviso').length,
      responder: deGente.filter(porResponder).length,
      abiertos: deGente.filter((h) => !h.hecho).length,
      hechos: deGente.filter((h) => h.hecho).length,
    };
  }, [hilos]);
  /** Las etiquetas que hay en Personas, para filtrar por ellas. */
  const etiquetasEnUso = useMemo(
    () => Array.from(new Set(hilos.filter((h) => tipoDe(h) === 'persona').flatMap((h) => h.etiquetas ?? []))).sort(),
    [hilos],
  );

  const visibles = hilos
    .filter((h) => tipoDe(h) === pestana)
    .filter((h) => pestana !== 'persona' || (estado3 === 'nuevos' ? porRevisar(h) : estado3 === 'responder' ? porResponder(h) : estado3 === 'hechos' ? h.hecho : !h.hecho))
    .filter((h) => pestana !== 'persona' || !conEtiqueta || (h.etiquetas ?? []).includes(conEtiqueta))
    .filter((h) => !q || h.nombre.toLowerCase().includes(q) || h.contacto.includes(q) || h.asunto.toLowerCase().includes(q)
      || (h.etiquetas ?? []).some((e) => e.toLowerCase().includes(q)))
    // En Abiertos, lo que espera respuesta arriba.
    .sort((a, b) => (pestana === 'persona' && estado3 === 'abiertos' ? Number(porResponder(b)) - Number(porResponder(a)) : 0));

  /** Cambia algo de un hilo en la lista ya, sin esperar a releer. */
  const tocarHilo = (contacto: string, cambio: Partial<Hilo>) =>
    setHilos((hs) => hs.map((h) => (h.contacto === contacto ? { ...h, ...cambio } : h)));

  async function hecho(h: Hilo, valor: boolean) {
    if (!h.clave) return avisar('Falta preparar la base para esto (datos 0043). Avísanos y lo activamos.', 'error');
    tocarHilo(h.contacto, { hecho: valor });
    const error = await marcarContacto(companyId, h.clave, { hecho: valor });
    if (error) {
      tocarHilo(h.contacto, { hecho: !valor });
      return avisar(error, 'error');
    }
    avisar(valor ? `${h.nombre}: hecho. Vuelve si te escribe otra vez.` : `${h.nombre}: abierto otra vez`, 'ok');
    alCambiar?.();
    if (valor && !soloHilo) {
      // Al siguiente que espera respuesta, como en una lista de tareas.
      const siguiente = visibles.find((x) => x.contacto !== h.contacto && porResponder(x));
      setActivo(siguiente?.contacto ?? null);
      if (!siguiente) setEnChat(false);
    }
  }

  async function cambiarTipo(h: Hilo, tipo: TipoCorreo) {
    const antes = tipoDe(h);
    tocarHilo(h.contacto, { tipo });
    const error = await ponerTipoCorreo(companyId, h.contacto, tipo);
    if (error) {
      tocarHilo(h.contacto, { tipo: antes });
      return avisar(error, 'error');
    }
    const a = PESTANAS.find((x) => x.id === tipo)?.titulo ?? '';
    avisar(`Lo de ${h.contacto} irá siempre a ${a}`, 'ok');
    alCambiar?.();
    if (!soloHilo) setPestana(tipo);
  }

  /** Nuevo por revisar → «Agregar»: queda como cliente de correo, en el CRM. */
  async function agregar(h: Hilo) {
    if (!h.clave) return;
    tocarHilo(h.contacto, { revisado: true });
    const error = await marcarContacto(companyId, h.clave, { revisado: true });
    if (error) {
      tocarHilo(h.contacto, { revisado: false });
      return avisar(error, 'error');
    }
    avisar(`${h.nombre}: agregado a tus clientes`, 'ok');
    alCambiar?.();
  }

  /** «Es el mismo que…»: su correo va a la ficha de ese contacto de WhatsApp. */
  async function vincular(h: Hilo, c: ContactoWa) {
    const error = await vincularCorreo(companyId, h.contacto, c.id);
    if (error) return avisar(error, 'error');
    avisar(`Listo: ${h.contacto} es ${c.nombre}. Ya es una sola tarjeta en el CRM.`, 'ok');
    await leer();
    alCambiar?.();
  }

  return (
    <>
      {/* ── LISTA ── */}
      <div className={`list bco ${soloHilo ? 'bco--fuera' : ''}`}>
        <div className="list__head">
          <div className="t">
            <h2>Mensajes</h2>
            {conectado && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void revisarAhora()} disabled={revisando} title="Traer los correos nuevos ahora">
                <RefreshCw size={14} className={revisando ? 'bco__gira' : ''} /> {revisando ? 'Revisando…' : 'Revisar'}
              </button>
            )}
          </div>
          {conmutador}
          {conectado && (
            <>
              <p className={`bco__cuenta ${estado?.estado === 'error' ? 'bco__cuenta--error' : ''}`}>
                <Mail size={13} /> <span>{estado?.email}</span>
                {estado?.estado === 'error' ? ' · no se pudo leer' : estado?.revisado_at ? ` · ${cuando(fecha(estado.revisado_at))}` : ''}
              </p>
              <div className="search">
                <input placeholder="Buscar correo o etiqueta…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
              </div>
              <div className="bco__tipos" role="tablist" aria-label="Tipo de correo">
                {PESTANAS.map((t) => (
                  <button key={t.id} type="button" role="tab" aria-selected={pestana === t.id}
                    title={t.id === 'persona' ? 'Lo que te escriben personas' : t.id === 'promocion' ? 'Boletines y ofertas' : 'Avisos de sistemas, bancos, redes'}
                    onClick={() => { setPestana(t.id); setConEtiqueta(null); }}>
                    <span>{t.titulo}</span>
                    {t.id === 'persona'
                      ? cuenta.persona > 0 && <b className="canal__n">{cuenta.persona}</b>
                      : <small>{cuenta[t.id]}</small>}
                  </button>
                ))}
              </div>
              {pestana === 'persona' ? (
                <div className="filters bco__estados">
                  {([
                    ...(cuenta.nuevos || estado3 === 'nuevos' ? ([['nuevos', 'Nuevos', cuenta.nuevos]] as const) : []),
                    ['responder', 'Por responder', cuenta.responder], ['abiertos', 'Abiertos', cuenta.abiertos], ['hechos', 'Hechos', cuenta.hechos],
                  ] as const).map(([id, txt, n]) => (
                    <button key={id} type="button" className={`fpill ${estado3 === id ? 'active' : ''}`} onClick={() => setEstado3(id)}>
                      {txt} <span className="fpill__n">{n}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="bco__nota">
                  {pestana === 'promocion' ? 'Boletines y ofertas. No esperan respuesta.' : 'Avisos de bancos, redes y sistemas. No esperan respuesta.'}
                  {' '}Si alguno es de una persona, ábrelo y toca «Es una persona».
                </p>
              )}
              {pestana === 'persona' && etiquetasEnUso.length > 0 && (
                <div className="bco__etqs" aria-label="Filtrar por etiqueta">
                  {etiquetasEnUso.map((e) => (
                    <button key={e} type="button" aria-pressed={conEtiqueta === e} onClick={() => setConEtiqueta((x) => (x === e ? null : e))}>{e}</button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
        <div className="convos">
          {carga === 'cargando' && <p className="vacio">Cargando…</p>}
          {carga === 'falta_sql' && <p className="vacio">Falta preparar la base para el correo (datos 0041). Avísanos y lo activamos.</p>}
          {carga === 'sin_permiso' && <p className="vacio">El correo del negocio lo ven el dueño y el administrador.</p>}
          {estado && !conectado && (
            <div className="bco__explica">
              <p><b>Tus correos y tus WhatsApp, en el mismo sitio.</b> Conecta el correo del negocio y aquí verás lo que te escriben; respondes desde aquí y sale desde tu dirección.</p>
              <button type="button" className="btn btn-primary" onClick={() => setEnChat(true)}>Conectar mi correo</button>
            </div>
          )}
          {conectado && visibles.length === 0 && (
            <p className="vacio">
              {!hilos.length ? 'Todavía no hay correos. Los nuevos aparecen aquí en unos minutos.'
                : q || conEtiqueta ? 'Sin resultados.'
                : pestana !== 'persona' ? 'Nada por aquí.'
                : estado3 === 'nuevos' ? 'No hay contactos nuevos por revisar.'
                : estado3 === 'responder' ? 'Nadie espera respuesta. 👌'
                : estado3 === 'hechos' ? 'Todavía no marcaste nada como hecho.'
                : 'No hay conversaciones abiertas.'}
            </p>
          )}
          {conectado &&
            visibles.map((h) => (
              <div
                key={h.contacto}
                className={`citem ${activo === h.contacto ? 'active' : ''} ${tipoDe(h) !== 'persona' || h.hecho ? 'bco__item--quieto' : ''}`}
                onClick={() => {
                  setActivo(h.contacto);
                  setEnChat(true);
                }}
              >
                <div className="ava-ini" style={{ background: colorDe(h.contacto) }}>{iniciales(h.nombre, h.contacto)}</div>
                <div className="info">
                  <div className="top">
                    <b>{h.nombre}</b>
                    <span className="time">{cuando(fecha(h.fecha))}</span>
                  </div>
                  {h.asunto && <div className="bco__asunto">{h.asunto}</div>}
                  <div className="prev">{h.resumen}</div>
                  {porResponder(h) && <div className="bco__espera">● Espera tu respuesta</div>}
                  {porRevisar(h) && <span className="bco__nuevo">Nuevo · por revisar</span>}
                  {tipoDe(h) === 'persona' && h.paso && h.paso_vence && (
                    <span className={`bco__paso bco__paso--${cuandoPaso(h.paso_vence).tono}`}>→ {h.paso} · {cuandoPaso(h.paso_vence).texto}</span>
                  )}
                  {tipoDe(h) === 'persona' && !!h.etiquetas?.length && (
                    <div className="bco__item-etqs">{h.etiquetas.map((e) => <span key={e}>{e}</span>)}</div>
                  )}
                </div>
              </div>
            ))}
        </div>
      </div>

      {/* ── HILO (o el formulario para conectar) ── */}
      <div className="chat bco">
        {estado && !conectado ? (
          <ConectarCorreo companyId={companyId} alVolver={() => setEnChat(false)} alConectar={async () => { setEnChat(false); await leer(); }} />
        ) : (
          <>
            <div className="chat__bar">
              <div className="chat__who">
                <button type="button" className="chat__volver" onClick={() => setEnChat(false)} aria-label="Volver a la lista de correos">
                  <ChevronLeft size={20} />
                </button>
                <div className="ava-ini" style={{ background: hilo ? colorDe(hilo.contacto) : '#ccc' }}>
                  {hilo ? iniciales(hilo.nombre, hilo.contacto) : <Mail size={16} />}
                </div>
                <div style={{ minWidth: 0 }}>
                  <b className="bco__nombre">{hilo?.nombre ?? 'Correo'}</b>
                  <small className="bco__dir">{hilo?.contacto ?? 'Elige un correo de la lista'}</small>
                </div>
              </div>
              <div className="bco__acciones">
                {hilo?.lead_id && (
                  <a className="btn btn-ghost btn-sm bco__solo-icono" href={`/panel/mensajes?lead=${hilo.lead_id}`}
                    title="Es un contacto de WhatsApp: ver su chat" aria-label="Ver su chat de WhatsApp">
                    <Link2 size={14} /> <span>WhatsApp</span>
                  </a>
                )}
                {hilo && tipoDe(hilo) !== 'persona' && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void cambiarTipo(hilo, 'persona')} title="Lo de este remitente irá a Personas">
                    <User size={14} /> <span>Es una persona</span>
                  </button>
                )}
                {hilo && tipoDe(hilo) === 'persona' && (hilo.hecho ? (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void hecho(hilo, false)} title="Volver a ponerlo en Abiertos">
                    <RotateCcw size={14} /> <span>Reabrir</span>
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void hecho(hilo, true)} title="Ya está atendido: sale de la lista hasta que vuelva a escribir">
                    <Check size={14} /> <span>Hecho</span>
                  </button>
                ))}
              </div>
            </div>
            {hilo && porRevisar(hilo) && (
              <NuevoPorRevisar
                hilo={hilo}
                contactosWa={contactosWa}
                alAgregar={() => void agregar(hilo)}
                alVincular={(c) => void vincular(hilo, c)}
                alDescartar={() => void cambiarTipo(hilo, 'aviso')}
              />
            )}
            {hilo && tipoDe(hilo) === 'persona' && (
              <div className="bco__etq-barra">
                {hilo.clave ? (
                  <BarraContacto
                    companyId={companyId}
                    clave={hilo.clave}
                    inicialEtiquetas={hilo.etiquetas}
                    alCambiar={(c) => {
                      // Hacer algo con el contacto lo da por revisado (datos 0044).
                      tocarHilo(hilo.contacto, { revisado: true });
                      if (c.etiquetas) tocarHilo(hilo.contacto, { etiquetas: c.etiquetas, revisado: true });
                      if (c.paso !== undefined) tocarHilo(hilo.contacto, { paso: c.paso?.texto ?? null, paso_vence: c.paso?.vence ?? null, revisado: true });
                    }}
                  >
                    <button type="button" className="bco__a-promo" onClick={() => void cambiarTipo(hilo, 'promocion')} title="Lo de este remitente irá a Promociones, desde ya y lo que venga">
                      <Megaphone size={13} /> Es promoción
                    </button>
                  </BarraContacto>
                ) : (
                  <button type="button" className="bco__a-promo" onClick={() => void cambiarTipo(hilo, 'promocion')} title="Lo de este remitente irá a Promociones, desde ya y lo que venga">
                    <Megaphone size={13} /> Es promoción
                  </button>
                )}
              </div>
            )}
            <div className="msgs">
              {!activo && <p className="vacio">Elige un correo de la lista para leerlo y responder.</p>}
              {activo && cargandoHilo && <p className="vacio">Cargando…</p>}
              {activo && !cargandoHilo && correos.map((c, i) => (
                <div key={c.id} className={`msg ${c.direccion === 'entrada' ? 'user' : 'agent'} bco__msg`}>
                  {(i === 0 || c.asunto !== correos[i - 1].asunto) && c.asunto && <span className="tag">{c.asunto}</span>}
                  <div className="bco__texto">
                    {c.texto || (hilo && tipoDe(hilo) !== 'persona' ? 'De las promociones y avisos guardamos solo el asunto. Si lo necesitas, ábrelo en tu correo.' : '(sin texto)')}
                  </div>
                  <span className="bco__cuando">{c.direccion === 'salida' ? 'Tú · ' : ''}{cuando(fecha(c.fecha))}</span>
                </div>
              ))}
            </div>
            {activo && (!hilo || tipoDe(hilo) === 'persona') && (
              <div className="bco__responder">
                <textarea
                  className="textarea"
                  rows={3}
                  placeholder={`Responder a ${hilo?.nombre ?? activo}…`}
                  value={borrador}
                  disabled={enviando}
                  onChange={(e) => setBorrador(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void responder();
                  }}
                />
                <button type="button" className="send" onClick={() => void responder()} disabled={enviando || !borrador.trim()} aria-label="Enviar correo">
                  {enviando ? <div className="spin spin--sm" /> : <Send size={16} />}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* ── LA CUENTA ── */}
      <div className={`info-pane bco ${soloHilo ? 'bco--fuera' : ''}`}>
        <h4 style={{ margin: 0 }}>Correo del negocio</h4>
        {conectado ? (
          <>
            <div className="kv" style={{ marginTop: 10 }}>
              <span>Cuenta</span><b style={{ overflowWrap: 'anywhere' }}>{estado?.email}</b>
              <span>Proveedor</span><b>{proveedor(estado?.proveedor ?? 'otro').nombre}</b>
              <span>Última revisión</span><b>{estado?.revisado_at ? cuando(fecha(estado.revisado_at)) : 'Todavía no'}</b>
            </div>
            {estado?.estado === 'error' && <p className="bco__error">{estado.error}</p>}
            <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>
              Lo que te escriben personas va a <b>Personas</b>. Los boletines van a <b>Promociones</b> y lo que manda un sistema
              («no-reply», bancos, redes) a <b>Avisos</b>: en Gmail, igual que en tu Gmail. Si alguno cae donde no va, ábrelo y cámbialo.
            </p>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void desconectar()}>
              <Unplug size={14} /> Desconectar
            </button>
          </>
        ) : (
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.5, marginTop: 10 }}>
            Sin conectar. Necesitas una «contraseña de aplicación» de tu correo: te decimos dónde sacarla.
          </p>
        )}
      </div>
    </>
  );
}

/** Kommo, «Incoming leads»: quien escribe por primera vez, con tres salidas. */
function NuevoPorRevisar({
  hilo,
  contactosWa,
  alAgregar,
  alVincular,
  alDescartar,
}: {
  hilo: Hilo;
  contactosWa: ContactoWa[];
  alAgregar: () => void;
  alVincular: (c: ContactoWa) => void;
  alDescartar: () => void;
}) {
  const [buscando, setBuscando] = useState(false);
  const [q, setQ] = useState('');
  useEffect(() => {
    setBuscando(false);
    setQ('');
  }, [hilo.contacto]);
  const t = q.trim().toLowerCase();
  const digitos = t.replace(/\D/g, '');
  const halla = contactosWa
    .filter((c) => !t || c.nombre.toLowerCase().includes(t) || (digitos.length >= 3 && c.telefono.includes(digitos)))
    .slice(0, 8);
  return (
    <div className="bco__nuevo-caja" role="region" aria-label="Contacto nuevo">
      <p><b>Contacto nuevo.</b> Es la primera vez que te escribe {hilo.nombre !== hilo.contacto ? hilo.nombre : 'esta persona'}. ¿Qué hacemos?</p>
      <div className="bco__nuevo-botones">
        <button type="button" className="btn btn-primary btn-sm" onClick={alAgregar} title="Queda en tus clientes, en el CRM">
          <UserPlus size={14} /> Agregar como cliente
        </button>
        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={buscando} onClick={() => setBuscando((v) => !v)}
          title="Ya te escribe por WhatsApp: une su correo a ese contacto">
          <Link2 size={14} /> Es el mismo que…
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={alDescartar} title="No es un cliente: va a Avisos, con lo que mande después">
          <Trash2 size={14} /> Descartar
        </button>
      </div>
      {buscando && (
        <div className="bco__vincular">
          <input className="input" autoFocus placeholder="Busca su nombre o su número de WhatsApp" value={q} onChange={(e) => setQ(e.target.value)} />
          {halla.length === 0 ? (
            <p className="bco__nota">{contactosWa.length ? 'Nadie con ese nombre o número.' : 'Todavía no hay contactos de WhatsApp.'}</p>
          ) : (
            <ul>
              {halla.map((c) => (
                <li key={c.id}>
                  <button type="button" onClick={() => alVincular(c)}>
                    <b>{c.nombre}</b> <small>+{c.telefono}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function ConectarCorreo({ companyId, alVolver, alConectar }: { companyId: string; alVolver: () => void; alConectar: () => Promise<void> }) {
  const avisar = useAvisar();
  const [prov, setProv] = useState<Proveedor>('gmail');
  const [email, setEmail] = useState('');
  const [clave, setClave] = useState('');
  const [imapHost, setImapHost] = useState('');
  const [imapPort, setImapPort] = useState('993');
  const [smtpHost, setSmtpHost] = useState('');
  const [smtpPort, setSmtpPort] = useState('465');
  const [probando, setProbando] = useState(false);
  const [error, setError] = useState('');
  const p = proveedor(prov);
  const otro = prov === 'otro';
  const listo = esCorreo(email) && clave.trim().length > 3 && (!otro || (imapHost.trim() && smtpHost.trim()));

  async function conectar() {
    if (!listo || probando) return;
    setProbando(true);
    setError('');
    const r = await llamar('conectar', {
      company_id: companyId, proveedor: prov, email, clave,
      ...(otro ? { imap_host: imapHost, imap_port: Number(imapPort), smtp_host: smtpHost, smtp_port: Number(smtpPort) } : {}),
    });
    setProbando(false);
    if (r.status === 'ok') {
      setClave('');
      avisar(`Correo conectado${r.nuevos ? ` · ${r.nuevos} correo${r.nuevos === 1 ? '' : 's'} de los últimos días` : ''}`, 'ok');
      await alConectar();
    } else if (r.status === 'no_entra') setError(r.error || 'No se pudo entrar con esos datos.');
    else if (r.status === 'sin_permiso') setError('Solo el dueño o el administrador conectan el correo.');
    else setError(fallo(r, 'No se pudo conectar. Prueba otra vez'));
  }

  return (
    <div className="bco__conectar">
      <div className="chat__bar">
        <div className="chat__who">
          <button type="button" className="chat__volver" onClick={alVolver} aria-label="Volver"><ChevronLeft size={20} /></button>
          <b>Conectar el correo del negocio</b>
        </div>
      </div>
      <div className="bco__form">
        <p className="field-label">¿Dónde tienes tu correo?</p>
        <div className="bco__provs" role="radiogroup" aria-label="Proveedor de correo">
          {PROVEEDORES.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={prov === x.id}
              className={`fpill ${prov === x.id ? 'active' : ''}`} onClick={() => setProv(x.id)}>
              {x.id === 'otro' ? 'Otro…' : x.nombre}
            </button>
          ))}
        </div>
        <p className="bco__ayuda">{p.ayuda}</p>

        <label className="field-label">Tu correo
          <input className="input" type="email" autoComplete="email" placeholder="tu@negocio.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="field-label">Contraseña de aplicación
          <input className="input" type="password" autoComplete="new-password" placeholder="La de aplicación, no la de siempre" value={clave} onChange={(e) => setClave(e.target.value)} />
        </label>

        {otro && (
          <div className="bco__servidores">
            <label className="field-label">Servidor IMAP (leer)
              <input className="input" placeholder="imap.tudominio.com" value={imapHost} onChange={(e) => setImapHost(e.target.value)} />
            </label>
            <label className="field-label">Puerto
              <input className="input" inputMode="numeric" value={imapPort} onChange={(e) => setImapPort(e.target.value.replace(/\D/g, ''))} />
            </label>
            <label className="field-label">Servidor SMTP (enviar)
              <input className="input" placeholder="smtp.tudominio.com" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} />
            </label>
            <label className="field-label">Puerto
              <input className="input" inputMode="numeric" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value.replace(/\D/g, ''))} />
            </label>
          </div>
        )}

        {error && <p className="bco__error">{error}</p>}
        <button type="button" className="btn btn-primary" disabled={!listo || probando} onClick={() => void conectar()}>
          {probando ? 'Probando la conexión…' : 'Conectar y probar'}
        </button>
        <p className="muted" style={{ fontSize: 12, lineHeight: 1.5 }}>
          La contraseña se guarda cifrada y no se muestra nunca más. Puedes desconectarlo cuando quieras.
        </p>
      </div>
    </div>
  );
}
