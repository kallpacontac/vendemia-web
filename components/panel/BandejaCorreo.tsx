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
 */
import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, Link2, Mail, RefreshCw, Send, Unplug } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { useAvisar } from '@/components/panel/Avisos';
import { colorDe, cuando, iniciales } from '@/lib/panel/format';
import { PROVEEDORES, esCorreo, proveedor, type Proveedor } from '@/lib/bandeja-correo/proveedores';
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
}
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
  const [r, setR] = useState<{ disponible: boolean; pendientes: number }>({ disponible: false, pendientes: 0 });
  useEffect(() => {
    if (!companyId) return;
    let vivo = true;
    const leer = async () => {
      const { data, error } = await supabase().rpc('correo_hilos', { p_company: companyId });
      if (!vivo) return;
      if (error) {
        // Sin la 0041 se enseña igual (para ver qué falta); sin permiso, no.
        const falta = error.code === 'PGRST202' || /correo_hilos/.test(error.message ?? '');
        setR({ disponible: falta, pendientes: 0 });
        return;
      }
      setR({ disponible: true, pendientes: ((data ?? []) as Hilo[]).filter((h) => h.espera).length });
    };
    void leer();
    const t = setInterval(() => document.visibilityState === 'visible' && void leer(), 60_000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [companyId]);
  return r;
}

export default function BandejaCorreo({
  companyId,
  conmutador,
  enChat,
  setEnChat,
}: {
  companyId: string;
  conmutador: React.ReactNode;
  enChat: boolean;
  setEnChat: (v: boolean) => void;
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
  const visibles = q ? hilos.filter((h) => h.nombre.toLowerCase().includes(q) || h.contacto.includes(q) || h.asunto.toLowerCase().includes(q)) : hilos;
  const hilo = hilos.find((h) => h.contacto === activo) ?? null;

  return (
    <>
      {/* ── LISTA ── */}
      <div className="list bco">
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
                <input placeholder="Buscar correo…" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
              </div>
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
            <p className="vacio">{hilos.length ? 'Sin resultados.' : 'Todavía no hay correos. Los nuevos aparecen aquí en unos minutos.'}</p>
          )}
          {conectado &&
            visibles.map((h) => (
              <div
                key={h.contacto}
                className={`citem ${activo === h.contacto ? 'active' : ''}`}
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
                  {h.espera && <div className="bco__espera">● Espera tu respuesta</div>}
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
              {hilo?.lead_id && (
                <a className="btn btn-ghost btn-sm" href={`/panel/mensajes?lead=${hilo.lead_id}`} title="Este correo es de un contacto de WhatsApp">
                  <Link2 size={14} /> WhatsApp
                </a>
              )}
            </div>
            <div className="msgs">
              {!activo && <p className="vacio">Elige un correo de la lista para leerlo y responder.</p>}
              {activo && cargandoHilo && <p className="vacio">Cargando…</p>}
              {activo && !cargandoHilo && correos.map((c, i) => (
                <div key={c.id} className={`msg ${c.direccion === 'entrada' ? 'user' : 'agent'} bco__msg`}>
                  {(i === 0 || c.asunto !== correos[i - 1].asunto) && c.asunto && <span className="tag">{c.asunto}</span>}
                  <div className="bco__texto">{c.texto || '(sin texto)'}</div>
                  <span className="bco__cuando">{c.direccion === 'salida' ? 'Tú · ' : ''}{cuando(fecha(c.fecha))}</span>
                </div>
              ))}
            </div>
            {activo && (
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
      <div className="info-pane bco">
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
              Llega lo que te escriben personas. Los boletines y los avisos automáticos («no-reply») no entran.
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
