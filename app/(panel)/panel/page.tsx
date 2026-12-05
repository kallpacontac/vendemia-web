'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  CalendarDays,
  ChevronRight,
  Scissors,
  User,
} from 'lucide-react';
import Topbar from '@/components/panel/Topbar';
import ResumenNegocio from '@/components/panel/ResumenNegocio';
import Pendientes, { porAtender } from '@/components/panel/Pendientes';
import { useSesion } from '@/components/panel/Sesion';
import { useCargar } from '@/components/panel/useCargar';
import { useSondeo } from '@/components/panel/useSondeo';
import { cuando, hora, iniciales, intent, isoLocal, nombreEnLista, soles } from '@/lib/panel/format';
import { esAppointmentFamily } from '@/lib/panel/modo';
import { quienDeCita, quienEnUnaLinea } from '@/lib/panel/ficha';
import { anterior, rangoDe } from '@/lib/panel/serie';
import { cap, vocabulario } from '@/lib/panel/vocabulario';
import {
  getCitasDeHoy,
  getCompania,
  getConversaciones,
  getNombresDeLeads,
  getIngresosPorProducto,
  getMetricasDiarias,
  getPendientesDePago,
  getSerie,
} from '@/lib/supabase/queries';
import type { GranoSerie } from '@/lib/supabase/types';

const SONDEO_DASHBOARD_MS = 60000;

/**
 * Rendimiento (21-nov-2026). Cada minuto el inicio pedía las 500 citas y las 500 conversaciones
 * más recientes, con todas sus columnas, para enseñar las citas de hoy, cuatro conversaciones y
 * los nombres. Ahora las citas son solo las de hoy, los nombres solo los de esas citas, y las
 * conversaciones (que no cambian con el periodo ni hacen falta al minuto) se reutilizan durante
 * 5 minutos. «Reintentar» las vuelve a pedir.
 */
const CONVERSACIONES_CADA_MS = 5 * 60_000;
const conversacionesCache = new Map<string, { at: number; v: ReturnType<typeof getConversaciones> }>();
function conversaciones(companyId: string, forzar = false) {
  const c = conversacionesCache.get(companyId);
  if (!forzar && c && Date.now() - c.at < CONVERSACIONES_CADA_MS) return c.v;
  const v = getConversaciones(companyId, 500);
  // Si falla, que la próxima vuelta lo intente otra vez en vez de guardar el error 5 min.
  v.catch(() => conversacionesCache.delete(companyId));
  conversacionesCache.set(companyId, { at: Date.now(), v });
  return v;
}
const COLORES_SERVICIO = ['#FF5A1F', '#1F8A83', '#E7A62A', '#4F7CFF', '#8B63E6'];
const ICONOS_CITA = [
  ['#FFF0E8', '#D8430B', Scissors],
  ['#EAF7F5', '#14756F', CalendarDays],
  ['#F1EDFF', '#7654D8', User],
] as const;

type ClavePeriodo = 'hoy' | 'semana' | 'mes' | 'anio';

const PERIODOS: Record<ClavePeriodo, { label: string; dias: number; grano: GranoSerie; frase: string }> = {
  hoy: { label: 'Hoy', dias: 1, grano: 'day', frase: 'hoy' },
  semana: { label: 'Semana', dias: 7, grano: 'day', frase: 'en los últimos 7 días' },
  mes: { label: 'Mes', dias: 30, grano: 'day', frase: 'en los últimos 30 días' },
  anio: { label: 'Año', dias: 365, grano: 'month', frase: 'en los últimos 12 meses' },
};

function saludo() {
  const h = new Date().getHours();
  if (h < 12) return 'Buenos días';
  if (h < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

export default function Dashboard() {
  const { companyId, compania, canchas } = useSesion();
  const [periodo, setPeriodo] = useState<ClavePeriodo>('semana');
  const seleccion = PERIODOS[periodo];
  const [forzar, setForzar] = useState(0);
  // «Reintentar» pide las conversaciones de nuevo UNA vez; las vueltas siguientes vuelven a la caché.
  const forzarConversaciones = useRef(false);

  const { datos, cargando, error, releer } = useCargar(async () => {
    if (!companyId) return null;
    const actual = rangoDe(seleccion.dias);
    const previo = anterior(seleccion.dias);
    const hoy = isoLocal(new Date());

    const [metricas, serie, serieAnterior, citas, leads, productos, empresa] = await Promise.all([
      getMetricasDiarias(companyId, hoy, hoy),
      getSerie(companyId, actual.desde, actual.hasta, seleccion.grano),
      getSerie(companyId, previo.desde, previo.hasta, seleccion.grano),
      getCitasDeHoy(companyId, hoy),
      conversaciones(companyId, forzarConversaciones.current),
      getIngresosPorProducto(companyId, actual.desde, actual.hasta).catch(() => null),
      getCompania(companyId),
    ]);
    forzarConversaciones.current = false;
    const [porPagar, nombres] = await Promise.all([
      getPendientesDePago(companyId, esAppointmentFamily(empresa?.business_mode)),
      // Los nombres de las citas de hoy; si falla, la fila enseña el teléfono o «Cliente».
      getNombresDeLeads(companyId, citas.map((c) => c.lead_id)).catch(() => new Map<string, string>()),
    ]);
    return { metricas, serie, serieAnterior, citas, leads, productos, empresa, porPagar, nombres };
  }, [companyId, periodo, forzar]);
  const reintentar = () => {
    forzarConversaciones.current = true;
    setForzar((n) => n + 1);
  };

  useSondeo(releer, SONDEO_DASHBOARD_MS, !!companyId);

  // Quién espera respuesta (lib/panel/atender): la misma lista que el aviso de arriba, cada 30 s.
  const { datos: esperan, releer: releerEsperan } = useCargar(
    async () => (companyId ? porAtender(companyId) : []),
    [companyId],
  );
  useSondeo(releerEsperan, 30_000, !!companyId);

  const hoy = isoLocal(new Date());
  const modo = compania?.business_mode ?? datos?.empresa?.business_mode;
  const v = vocabulario(modo, { canchas });
  const conCitas = esAppointmentFamily(modo);
  const serie = datos?.serie ?? [];
  const serieAnterior = datos?.serieAnterior ?? [];
  const metricaHoy = datos?.metricas[0];
  const pendientes = metricaHoy?.escalations_pending ?? 0;
  const porPagar = datos?.porPagar ?? 0;

  const agendaHoy = useMemo(
    () =>
      (datos?.citas ?? [])
        .filter((c) => c.inicio && isoLocal(c.inicio) === hoy && c.status !== 'cancelled')
        .sort((a, b) => (a.inicio?.getTime() ?? 0) - (b.inicio?.getTime() ?? 0)),
    [datos, hoy],
  );

  const nombrePorLead = datos?.nombres ?? new Map<string, string>();

  const recientes = (datos?.leads ?? []).filter((l) => l.ultimoMensaje).slice(0, 4);
  const productos = (datos?.productos ?? []).slice(0, 5);
  const maxProducto = Math.max(...productos.map((p) => p.revenue), 1);
  const fechaLarga = new Date().toLocaleDateString('es-PE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  if (cargando && !datos) {
    return (
      <main className="main main--dashboard">
        <div className="cargando">
          <div className="spin" />
          Preparando el resumen…
        </div>
      </main>
    );
  }


  return (
    <main className="main main--dashboard">
      <div className="wrap dashboard-v2">
        <Topbar
          titulo={`${saludo()}, ${compania?.nombre ?? 'bienvenido'}`}
          sub={`${fechaLarga.charAt(0).toUpperCase()}${fechaLarga.slice(1)} · Esto es lo importante del negocio`}
          accionesTitulo={
          <div className="period-switch" role="group" aria-label="Cambiar periodo">
            {(Object.entries(PERIODOS) as [ClavePeriodo, (typeof PERIODOS)[ClavePeriodo]][]).map(([clave, p]) => (
              <button
                key={clave}
                type="button"
                className={periodo === clave ? 'active' : ''}
                aria-pressed={periodo === clave}
                onClick={() => setPeriodo(clave)}
              >
                {p.label}
              </button>
            ))}
          </div>
          }
        />

        {error && <div className="dashboard-error" role="alert">No se pudo actualizar el resumen. {datos ? 'Mostramos la última lectura disponible.' : 'Reintenta para consultar las cifras.'}<button type="button" onClick={reintentar}>Reintentar</button></div>}

        {datos && <>
        <ResumenNegocio
          serie={serie}
          anterior={serieAnterior}
          grano={seleccion.grano}
          periodo={seleccion.frase}
          reservas={cap(v.reservas)}
          conCitas={conCitas}
          academia={v.sesion === 'clase'}
          pendientes={pendientes}
          porPagar={porPagar}
        />

        {/* Lo que necesita atención (por cobrar, sin marcar, por pagar…), debajo de ingresos y
            citas, con la estética de las demás tarjetas. También en la campana de arriba. */}
        <Pendientes companyId={companyId} />

        <section className="dash-lower-grid">
          <article className="card dash-agenda-card">
            <div className="dash-section-head">
              <div>
                <span className="dash-eyebrow">Operación</span>
                <h3>{conCitas ? `${cap(v.agenda)} de hoy` : 'Pedidos del negocio'}</h3>
              </div>
              <Link className="round-link" href={conCitas ? '/panel/agenda' : '/panel/pedidos'} aria-label={`Abrir ${conCitas ? v.agenda.toLowerCase() : 'pedidos'}`}>
                <ChevronRight size={17} />
              </Link>
            </div>

            {conCitas && agendaHoy.length > 0 ? (
              <div className="today-list">
                {agendaHoy.slice(0, 5).map((c, i) => {
                  const [fondo, color, Icono] = ICONOS_CITA[i % ICONOS_CITA.length];
                  return (
                    <div className="today-row" key={c.id}>
                      <div className="today-row__time">{c.inicio ? hora(c.inicio) : '—'}</div>
                      <div className="today-row__icon" style={{ background: fondo, color }}><Icono size={17} /></div>
                      <div className="today-row__info">
                        <b>{c.service || cap(v.sesion)}</b>
                        <span>{quienEnUnaLinea(quienDeCita(c, nombrePorLead.get(c.lead_id), cap(v.persona)))}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="dash-empty">
                <span><CalendarDays size={22} /></span>
                <b>{v.sesion === 'clase' ? 'Tus clases viven en el calendario' : conCitas ? `No hay ${v.reservas} para hoy` : 'Gestiona los pedidos del negocio'}</b>
                <p>{v.sesion === 'clase' ? 'Revisa grupos, horarios y cupos desde Clases.' : 'Puedes aprovechar el espacio para contactar clientes pendientes.'}</p>
              </div>
            )}
            <Link className="dash-card-link" href={conCitas ? '/panel/agenda' : '/panel/pedidos'}>
              Ver {conCitas ? v.agenda.toLowerCase() : 'pedidos'} <ChevronRight size={14} />
            </Link>
          </article>
          <article className="card dash-services-card">
            <div className="dash-section-head">
              <div>
                <span className="dash-eyebrow">Preferencias</span>
                <h3>{cap(v.items)} más vendid{v.aItem}s</h3>
              </div>
              <Link className="round-link" href="/panel/catalogo" aria-label="Abrir catálogo"><ChevronRight size={17} /></Link>
            </div>
            {datos.productos === null ? (
              <div className="dash-empty dash-empty--small" role="status"><p>No se pudo cargar el detalle de ventas.</p><button className="dash-text-link" type="button" onClick={reintentar}>Reintentar</button></div>
            ) : productos.length === 0 ? (
              <div className="dash-empty dash-empty--small"><p>Sin ventas registradas en este período.</p></div>
            ) : (
              <div className="service-list">
                {productos.map((p, i) => (
                  <div className="service-row" key={p.name}>
                    <span className="service-row__rank">{String(i + 1).padStart(2, '0')}</span>
                    <div><b>{p.name}</b><small>{p.units} ventas · {soles(p.revenue)}</small></div>
                    <span className="service-row__bar"><i style={{ width: `${(p.revenue / maxProducto) * 100}%`, background: COLORES_SERVICIO[i % COLORES_SERVICIO.length] }} /></span>
                  </div>
                ))}
              </div>
            )}
          </article>


          <article className="card dash-conversations-card">
            <div className="dash-section-head">
              <div>
                <span className="dash-eyebrow">Clientes</span>
                <h3>{esperan?.length ? 'Te toca contestar' : 'Conversaciones recientes'}</h3>
              </div>
              <Link className="dash-text-link" href={esperan?.length ? '/panel/mensajes?filtro=atender' : '/panel/mensajes'}>
                {esperan?.length ? `Ver los ${esperan.length}` : 'Ver todas'}
              </Link>
            </div>
            {/* Primero quien espera respuesta, el que más lleva esperando arriba, con el porqué.
                Si nadie espera, las últimas conversaciones, como antes. */}
            {esperan?.length ? (
              <div className="conversation-grid">
                {esperan.slice(0, 6).map((c) => (
                  // Si nos pasaron un contacto, el clic abre ya el mensaje para escribirle (lib/panel/atender).
                  <Link
                    key={c.id}
                    href={`/panel/mensajes?lead=${c.id}${c.contacto ? `&contacto=${c.contacto.escalacionId}` : ''}`}
                    className="conversation-row"
                  >
                    <span className="conversation-avatar" style={{ background: '#FF5A1F' }}>{iniciales(c.nombre, c.phone)}</span>
                    <span className="conversation-info"><b>{c.nombre}</b><small>{c.motivo}</small></span>
                    <span className="conversation-meta">
                      {c.contacto && <em className="badge-pill">Escribirle</em>}
                      <small>{cuando(c.ultimoAt)}</small>
                    </span>
                  </Link>
                ))}
              </div>
            ) : recientes.length === 0 ? (
              <div className="dash-empty dash-empty--small"><p>Todavía no hay conversaciones.</p></div>
            ) : (
              <div className="conversation-grid">
                {recientes.map((l) => {
                  const it = intent(l.intent);
                  return (
                    <Link key={l.id} href={`/panel/mensajes?lead=${l.id}`} className="conversation-row">
                      <span className="conversation-avatar" style={{ background: it.color }}>{iniciales(nombreEnLista(l), l.phone)}</span>
                      <span className="conversation-info"><b>{nombreEnLista(l) || l.phone}</b><small>{l.ultimoMensaje}</small></span>
                      <span className="conversation-meta"><em className={`badge-pill ${it.cls}`}>{it.short}</em><small>{cuando(l.ultimoAt)}</small></span>
                    </Link>
                  );
                })}
              </div>
            )}
          </article>
        </section>
        </>}
      </div>
    </main>
  );
}
