'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * TU PÁGINA · el escaparate: catálogo, carrito, reservar e inscribirse
 * ══════════════════════════════════════════════════════════════════════════
 *
 * La única isla grande de la página. Llega armado del servidor (dominio/tienda.ts)
 * y aquí solo se elige: el cupo lo separa el servidor al confirmar.
 *
 *   · Producto → ficha con opciones → carrito (barra fija abajo) → datos → pedido.
 *   · Cita     → profesional (si se pide) → día → hora → datos → cita separada.
 *   · Grupo    → horario con «quedan N» → datos → cupo separado.
 *
 * Cada ítem trae su tipo (lo marcó el dueño en Mi página o sale del modo): si
 * hay de más de uno, se enseñan en secciones aparte, «Productos» y «Servicios».
 *
 * Todo termina igual: código, resumen y «Avisar por WhatsApp» con el mensaje
 * ya escrito. Lo del cliente (nombre, celular) y el carrito se recuerdan en
 * ESTE navegador, nunca en nuestra base hasta que confirma.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowDown, Check, ChevronLeft, ChevronRight, Clock, MapPin, MessageCircle, Minus, Plus, Search, ShoppingBag, Stamp, Trash2, Users, X } from 'lucide-react';
import type { TarjetaPublica } from '@/modules/tu-pagina/dominio/tarjeta';
import { cap, vocabulario } from '@/lib/panel/vocabulario';
import { fotoEnCirculo } from '@/modules/fideliza/dominio/encuadre';
import type { Disposicion } from '@/modules/tu-pagina/dominio/plantillas';
import type { AparienciaPagina } from '@/modules/tu-pagina/dominio/apariencia';
import { fotoProductoRestaurante, fotoServicioLuxury } from '@/modules/tu-pagina/dominio/fotos';
import { abreEl, agendaDeSede, horasLibres, sumarDias, sumarMin } from '@/modules/tu-pagina/dominio/agenda';
import { fechaCorta, urlWhatsApp } from '@/modules/tu-pagina/dominio/envio';
import {
  METODOS_PAGO,
  esEnlaceMaps,
  mensajePedido,
  mensajeReserva,
  soles,
  validarCliente,
  type ErroresCliente,
  type Escaparate as Datos,
  type Item,
  type LineaPedido,
  type TipoItem,
  modoDelTipo,
} from '@/modules/tu-pagina/dominio/tienda';
import { CONTRA_ENTREGA, aPagarAntes, avisoAlPedir, metodosAlPedir } from '@/modules/tu-pagina/dominio/cobroPedidos';
import { montoAdelanto, type Sede } from '@/modules/tu-pagina/dominio/adelantoCitas';
import { precioConDescuento } from '@/modules/tu-pagina/dominio/promos';
import { FIDELIZA_URL } from '@/modules/fideliza/dominio/config';
import { useGuiaEjemplo } from './GuiaEjemplo';

/**
 * El descuento con Google (tu-pagina 0041, 30-nov-2026). La vuelta de Google trae `#g=<token firmado>`:
 * se guarda en esta pestaña (sessionStorage, 2 h de validez en el servidor) y se quita de la URL.
 * El token viaja con la reserva y lo comprueba el servidor; aquí no se lee nada de él.
 */
const claveGoogle = (slug: string) => `tp_google:${slug}`;
function useGoogleDescuento(slug: string, activo: boolean): string {
  const [token, setToken] = useState('');
  useEffect(() => {
    if (!activo) return;
    try {
      const m = window.location.hash.match(/(?:^#|&)g=([A-Za-z0-9_.-]+)/);
      if (m) {
        sessionStorage.setItem(claveGoogle(slug), m[1]);
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      setToken(sessionStorage.getItem(claveGoogle(slug)) ?? '');
    } catch {
      /* sin almacenamiento: reserva igual, a precio normal */
    }
  }, [slug, activo]);
  return token;
}

/** Arriba de la reserva: «Entra con Google para tu −15 %», o que ya entró. */
function GoogleDescuento({ esc, slug, item, token }: { esc: Datos; slug: string; item: Item; token: string }) {
  if (!esc.descuentoGoogle || !esc.descuentoWeb) return null;
  if (token) return <p className="tp-google-desc tp-google-desc--ok" role="status"><Check size={16} aria-hidden="true" /> Entraste con Google: tu −{esc.descuentoWeb} % se aplica al confirmar.</p>;
  const ir = `${FIDELIZA_URL}/api/fideliza/publico/google?ir=reserva&pagina=${encodeURIComponent(slug)}&servicio=${encodeURIComponent(item.id)}`;
  return (
    <div className="tp-google-desc">
      <span><b>−{esc.descuentoWeb} % en tu primera reserva</b><small>Entra con tu cuenta de Google para aplicarlo. Sin Google puedes reservar igual, a precio normal.</small></span>
      <a className="tp-boton tp-google-desc__ir" href={ir}>Entrar con Google</a>
    </div>
  );
}
import PagoConLector, { useLectorActivo } from '@/modules/tu-pagina/publico/PagoConLector';
import InvitarTarjeta from '@/modules/tu-pagina/publico/InvitarTarjeta';

interface Props {
  esc: Datos;
  slug: string;
  whatsapp: string;
  /** Con «catalogo» se puede pedir; con «reservar», separar citas y cupos. */
  puedePedir: boolean;
  puedeReservar: boolean;
  /** Lo decide la plantilla (dominio/plantillas.ts). */
  disposicion: Disposicion;
  /** «reservas»: solo lo que se reserva (la página /reservar). */
  solo?: 'reservas';
  plantillaLuxury?: boolean;
  catalogoLuxuryDestacado?: boolean;
  vistaServiciosLuxury?: 'vertical' | 'horizontal';
  agendaEstilo?: 'agenda' | 'lista';
  agendaNombre?: string;
  servicioInicialId?: string;
  plantillaRestaurante?: boolean;
  pedidoGastronomico?: boolean;
  nombreNegocio?: string;
  apariencia?: AparienciaPagina;
  demoPedido?: boolean;
  /** La tarjeta de puntos del negocio: al terminar se ofrece crearla, con el nombre ya puesto. */
  tarjeta?: TarjetaPublica | null;
}

const ORDEN_TIPOS: TipoItem[] = ['cita', 'grupo', 'producto'];
/** Sin ítems, el vocabulario del modo del negocio. */
const modoTipo = (m: Datos['modo']): TipoItem => (m === 'ecommerce' ? 'producto' : m === 'recurring_appointment' ? 'grupo' : 'cita');
const vocabularioDe = (t: TipoItem) => vocabulario(modoDelTipo(t));

interface EnCarrito {
  item: string;
  opcion: string;
  cantidad: number;
}

interface Hecho {
  variante?: 'agenda' | 'tienda';
  titulo: string;
  codigo: string;
  mensaje: string;
  demo?: boolean;
  /** El negocio cobra antes de preparar (dominio/cobroPedidos.ts): cuánto y a dónde. */
  pago?: { monto: number; metodos: { tipo: string; numero: string; titular: string }[] };
  /**
   * Cita apartada con adelanto (dominio/adelantoCitas.ts): se paga y se sube la captura AQUÍ,
   * sin WhatsApp. `telefono` es el de la reserva: sin él no se encuentra al subir.
   */
  apartada?: { monto: number; porcentaje: number; telefono: string; metodos: { tipo: string; numero: string; titular: string }[];
    /** El precio completo: el cliente puede pagarlo todo de una vez en lugar del adelanto. */
    total?: number;
    /** Hasta cuándo queda apartada (sql/0024). Sin él, no se enseña plazo. */
    plazo?: { minutos: number; venceMs: number; vence: string } };
  /** «Antes de tu cita» (secciones.citas.indicaciones): solo en citas. */
  indicaciones?: string[];
  /** «−20 % por reservar aquí» (sql/0038): aplicado, o ya usado antes por ese celular. */
  descuento?: { pct: number; precio: number; antes: number } | { usado: true } | { sinGoogle: true };
  /** 26-nov-2026: lo que pidió y cuánto cuesta, a la vista en la pantalla final (no solo en el mensaje). */
  pidio?: { servicio: string; precio: number | null };
}

const DIAS_A_LA_VISTA = 14;
const numeroBonito = (n: string) => n.replace(/^51(?=\d{9}$)/, '').replace(/(\d{3})(?=\d)/g, '$1 ').trim();
const CLAVE_CLIENTE = 'tu_pagina:cliente';

const nuevoIdem = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

function leer<T>(clave: string, porDefecto: T): T {
  try {
    const v = localStorage.getItem(clave);
    return v ? (JSON.parse(v) as T) : porDefecto;
  } catch {
    return porDefecto;
  }
}
function guardar(clave: string, valor: unknown) {
  try {
    localStorage.setItem(clave, JSON.stringify(valor));
  } catch {
    /* sin almacenamiento: no pasa nada */
  }
}

/** El alta de Fideliza con el nombre que ya dio al reservar (lo deja escrito, no lo envía). */
function conNombre(url: string, nombre: string) {
  const limpio = nombre.trim().slice(0, 40);
  return limpio ? `${url}${url.includes('?') ? '&' : '?'}nombre=${encodeURIComponent(limpio)}` : url;
}

/** Nombre y celular del cliente, recordados en este navegador. */
export function useCliente() {
  const [cliente, setCliente] = useState({ nombre: '', telefono: '' });
  useEffect(() => setCliente(leer(CLAVE_CLIENTE, { nombre: '', telefono: '' })), []);
  const recordar = useCallback((c: { nombre: string; telefono: string }) => guardar(CLAVE_CLIENTE, c), []);
  return { cliente, setCliente, recordar };
}

const ETIQUETA_DIA = (fecha: string, hoy: string) =>
  fecha === hoy ? 'Hoy' : fecha === sumarDias(hoy, 1) ? 'Mañana' : fechaCorta(fecha).split(' ')[0];

const MENSAJE_FALLO: Record<string, string> = {
  lleno: 'Alguien acaba de tomar ese lugar. Elige otro.',
  pasada: 'Esa hora ya pasó. Elige otra.',
  demasiados: 'Ya tienes varias reservas sin confirmar. Escríbenos por WhatsApp.',
  no_existe: 'Eso ya no está disponible.',
  not_found: 'Esta página ya no recibe reservas en línea. Escríbenos por WhatsApp.',
};

export default function Escaparate({ esc: todo, slug, whatsapp, puedePedir, puedeReservar, disposicion, solo, plantillaLuxury = false, catalogoLuxuryDestacado = false, vistaServiciosLuxury = 'vertical', agendaEstilo, agendaNombre = '', servicioInicialId = '', plantillaRestaurante = false, pedidoGastronomico = false, nombreNegocio = '', apariencia, demoPedido = false, tarjeta = null }: Props) {
  const esBarberia = /barber|peluquer|sal[oó]n|estil|cabello|corte/i.test(agendaNombre);
  const esc = useMemo(
    () => {
      const items = solo === 'reservas' ? todo.items.filter((i) => i.tipo !== 'producto') : todo.items;
      return solo || plantillaLuxury || agendaEstilo ? { ...todo, items: (plantillaLuxury || agendaEstilo) ? items.map((i, indice) =>
        i.tipo !== 'producto' && !i.fotos.length ? { ...i, fotos: [agendaEstilo && !/barber|peluquer|sal[oó]n|estil|cabello|corte/i.test(agendaNombre)
          ? `/assets/negocios-ejemplo/dental-${indice % 3}.webp` : fotoServicioLuxury(i.nombre, indice)] } : i) : items } : todo;
    },
    [todo, solo, plantillaLuxury, agendaEstilo, agendaNombre],
  );
  // Los tipos que hay, en orden; con uno solo, el título es el suyo y no hay secciones.
  const tipos = ORDEN_TIPOS.filter((t) => esc.items.some((i) => i.tipo === t));
  const v = vocabularioDe(tipos[0] ?? modoTipo(esc.modo));
  const familias = useMemo(() => [...new Set(esc.items.map((i) => i.familia).filter(Boolean))], [esc.items]);
  const router = useRouter();
  const carruselProductos = useRef<HTMLDivElement>(null);
  const [familia, setFamilia] = useState('');
  const [busqueda, setBusqueda] = useState('');
  const [servicioInlineId, setServicioInlineId] = useState(servicioInicialId);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [verCarrito, setVerCarrito] = useState(false);
  const [hecho, setHecho] = useState<Hecho | null>(null);
  // Tras subir el comprobante, si ese celular no tiene tarjeta en el club (sql/0022).
  const [invitar, setInvitar] = useState(false);
  // Con el celular de cobros conectado, la cita se paga con «Ya yapeé» en vez de la captura (lector 0002).
  const lector = useLectorActivo(slug, !!hecho?.apartada && !hecho?.demo);
  const claveCarrito = `tu_pagina:carrito:${slug}`;
  const [carrito, setCarrito] = useState<EnCarrito[]>([]);

  useEffect(() => setCarrito(leer<EnCarrito[]>(claveCarrito, [])), [claveCarrito]);
  const ponerCarrito = (c: EnCarrito[]) => {
    setCarrito(c);
    guardar(claveCarrito, c);
  };

  const porId = useMemo(() => new Map(esc.items.map((i) => [i.id, i])), [esc.items]);
  // Lo que ya no existe (borrado del catálogo) sale del carrito solo.
  const lineas = carrito.filter((l) => porId.has(l.item));
  const total = lineas.reduce((s, l) => s + (porId.get(l.item)?.precio ?? 0) * l.cantidad, 0);
  const unidades = lineas.reduce((s, l) => s + l.cantidad, 0);
  const termino = busqueda.trim().toLocaleLowerCase('es');
  const visibles = esc.items.filter((i) =>
    (!familia || i.familia === familia) &&
    (!termino || `${i.nombre} ${i.descripcion} ${i.familia}`.toLocaleLowerCase('es').includes(termino)));
  const item = abierto ? porId.get(abierto) ?? null : null;
  const citaInline = (plantillaLuxury || Boolean(agendaEstilo)) && solo === 'reservas' && esc.items.some((i) => i.tipo === 'cita');
  const servicioInline = esc.items.find((i) => i.id === servicioInlineId && i.tipo === 'cita') ?? esc.items.find((i) => i.tipo === 'cita') ?? esc.items[0];
  const terminar = (h: Hecho) => {
    setAbierto(null);
    setVerCarrito(false);
    setHecho(h);
    router.refresh();
  };
  useEffect(() => {
    if (hecho) requestAnimationFrame(() => document.querySelector('.tp-hecho')?.scrollIntoView({ behavior: 'auto', block: 'start' }));
  }, [hecho]);

  if (hecho) {
    return (
      <section className={`tp-hecho${hecho.variante === 'tienda' ? ' tp-hecho--tienda' : ''}`} aria-live="polite">
        <div className="tp-hecho__marca"><Check size={36} aria-hidden="true" /></div>
        <h2 className="tp-h1">{hecho.titulo}</h2>
        <p className="tp-lead">Tu código es</p>
        <div className="tp-codigo">{hecho.codigo}</div>
        {hecho.pidio && (
          <div className="tp-hecho__pidio">
            <span>{hecho.pidio.servicio}</span>
            <b>{hecho.descuento && 'precio' in hecho.descuento
              ? <><s className="tp-precio-antes">{soles(hecho.descuento.antes)}</s> {soles(hecho.descuento.precio)}</>
              : soles(hecho.pidio.precio)}</b>
          </div>
        )}
        {hecho.descuento && ('precio' in hecho.descuento
          ? <p className="tp-descuento-hecho" role="status">¡Se aplicó tu −{hecho.descuento.pct} % por reservar aquí! Pagas {soles(hecho.descuento.precio)} en vez de {soles(hecho.descuento.antes)}.</p>
          : 'sinGoogle' in hecho.descuento
            ? <p className="tp-descuento-hecho tp-descuento-hecho--usado" role="status">El descuento por reservar aquí es entrando con Google: esta cita va a precio normal.</p>
            : <p className="tp-descuento-hecho tp-descuento-hecho--usado" role="status">Tu descuento por reservar aquí ya lo usaste antes: esta cita va a precio normal.</p>)}
        {hecho.apartada?.plazo && <PlazoApartada plazo={hecho.apartada.plazo} />}
        {hecho.apartada && (
          <ol className="tp-pago" aria-label="Cómo confirmar tu cita">
            <li>
              <b>Paga el adelanto: {soles(hecho.apartada.monto)}</b>
              {hecho.apartada.metodos[0]
                ? <span className="tp-pago__numero">{[...new Set(hecho.apartada.metodos.map((m) => (m.tipo === 'plin' ? 'Plin' : 'Yape')))].join(' o ')}: {numeroBonito(hecho.apartada.metodos[0].numero)}</span>
                : <span>Por Yape o Plin.</span>}
              {hecho.apartada.metodos[0]?.titular && <span>A nombre de {hecho.apartada.metodos[0].titular}</span>}
              <span>Es el {hecho.apartada.porcentaje} % del precio. El resto lo pagas en el local.</span>
              {(hecho.apartada.total ?? 0) > hecho.apartada.monto && (
                <span>¿Prefieres pagar todo de una vez? Paga {soles(hecho.apartada.total ?? 0)} y no pagas nada en el local.</span>
              )}
            </li>
            {lector ? (
              <>
                <li><b>Sube aquí la captura del pago</b><span>Con el monto y la hora a la vista.</span></li>
                <li><b>Se confirma sola</b><span>En cuanto tu pago nos llega, en segundos.</span></li>
              </>
            ) : (
              <>
                <li><b>Sube aquí la captura del pago</b><span>Sin la captura tu cita no se confirma.</span></li>
                <li><b>Te confirmamos</b><span>En cuanto revisemos el pago.</span></li>
              </>
            )}
          </ol>
        )}
        {hecho.apartada && !hecho.demo && <PagoConLector slug={slug} codigo={hecho.codigo} telefono={hecho.apartada.telefono} que="cita" activo={lector}
          // Un respiro para que lea «Recibimos tu comprobante» antes de la invitación. Si no se
          // sabe (sin la 0022), se invita igual: es mejor que no ofrecerla nunca.
          alSubir={({ tieneTarjeta }) => { if (tarjeta && tieneTarjeta !== true) window.setTimeout(() => setInvitar(true), 1200); }} />}
        {invitar && tarjeta && <InvitarTarjeta tarjeta={tarjeta} sedes={esc.sedes?.length ?? 0} href={conNombre(tarjeta.url, leer(CLAVE_CLIENTE, { nombre: '' }).nombre)} alCerrar={() => setInvitar(false)} />}
        {hecho.pago && (
          <ol className="tp-pago" aria-label="Cómo confirmar tu pedido">
            <li>
              <b>Paga {soles(hecho.pago.monto)}</b>
              {hecho.pago.metodos[0]
                ? <span className="tp-pago__numero">{[...new Set(hecho.pago.metodos.map((m) => (m.tipo === 'plin' ? 'Plin' : 'Yape')))].join(' o ')}: {numeroBonito(hecho.pago.metodos[0].numero)}</span>
                : <span>Por Yape o Plin. Te pasamos el número en el chat.</span>}
              {hecho.pago.metodos[0]?.titular && <span>A nombre de {hecho.pago.metodos[0].titular}</span>}
            </li>
            <li><b>Envía tu pedido y la captura por WhatsApp</b><span>Con tu código {hecho.codigo}.</span></li>
            <li><b>Preparamos tu pedido</b><span>En cuanto confirmemos el pago.</span></li>
          </ol>
        )}
        {!hecho.demo && Boolean(hecho.indicaciones?.length) && (
          <section className="tp-indicaciones" aria-labelledby="tp-indicaciones-t">
            <h3 id="tp-indicaciones-t">Antes de tu cita</h3>
            <ul>{hecho.indicaciones!.map((t) => <li key={t}>{t}</li>)}</ul>
          </section>
        )}
        {/* 26-nov-2026: a la vista, no un enlace perdido en la nota. Con el número de citas si lo hay. */}
        {!hecho.demo && hecho.apartada && (
          <a className="tp-boton tp-boton--wsp" href={urlWhatsApp(esc.whatsappCitas || whatsapp, `Hola, tengo una consulta sobre mi cita ${hecho.codigo}.`)} target="_blank" rel="noopener">
            <MessageCircle size={20} aria-hidden="true" /> Comunícate con nosotros en WhatsApp
          </a>
        )}
        <p className="tp-resumen">{hecho.mensaje.split(/(\*[^*\n]+\*)/g).map((parte, indice) => parte.startsWith('*') && parte.endsWith('*') ? <strong key={indice}>{parte.slice(1, -1)}</strong> : <span key={indice}>{parte}</span>)}</p>
        {!hecho.demo && hecho.apartada && <p className="tp-nota">{hecho.apartada.plazo ? `Tu hora queda apartada hasta las ${hecho.apartada.plazo.vence}.` : 'Tu hora queda apartada mientras pagas.'} Si no llega la captura, se libera para otra persona.</p>}
        {!hecho.demo && !hecho.apartada && <><a className="tp-boton tp-boton--wsp" href={urlWhatsApp(whatsapp, hecho.mensaje)} rel="noopener">
          <MessageCircle size={20} aria-hidden="true" /> {hecho.pago ? 'Enviar pedido por WhatsApp' : 'Avisar por WhatsApp'}
        </a><p className="tp-nota">{hecho.pago ? 'Tu pedido ya quedó guardado. Lo preparamos cuando llegue el pago.' : 'Avísanos para confirmarte. Ya quedó guardado aunque no lo envíes.'}</p></>}
        {hecho.demo && <p className="tp-nota">Es una demostración: no se guardó ni se envió ningún pedido.</p>}
        {/* Recién reservó: el mejor momento para sumarse al club. Sin pedir nada más: el nombre ya lo dio. */}
        {tarjeta && !hecho.demo && <div className="tp-hecho__club">
          <span className="tp-hecho__club-icono"><Stamp size={22} aria-hidden="true" /></span>
          <div><b>Súmate al {tarjeta.nombre}</b><span>{tarjeta.regla}</span></div>
          <a className="tp-boton" href={conNombre(tarjeta.url, leer(CLAVE_CLIENTE, { nombre: '' }).nombre)} target="_blank" rel="noopener">Crear mi tarjeta gratis</a>
        </div>}
        <button type="button" className="tp-boton tp-boton--suave" onClick={() => setHecho(null)}>
          Volver
        </button>
      </section>
    );
  }

  if (citaInline) {
    if (agendaEstilo) return <div className="tp-agenda-widget">
      <aside className="tp-agenda-widget__resumen">
        <span className="tp-agenda-widget__paso">1 · SERVICIO</span>
        <span className="tp-agenda-widget__marca" aria-hidden="true">✦</span>
        <b>{agendaNombre}</b>
        <h3>{servicioInline.nombre}</h3>
        <p>{servicioInline.descripcion}</p>
        <span><Clock size={17} aria-hidden="true" /> {servicioInline.duracion} minutos</span>
        <label htmlFor="tp-servicio-inline">Servicio</label>
        <select id="tp-servicio-inline" value={servicioInline.id} onChange={(e) => setServicioInlineId(e.target.value)}>
          {esc.items.filter((i) => i.tipo === 'cita').map((servicio) => <option key={servicio.id} value={servicio.id}>{servicio.nombre}{servicio.precio ? ` · ${soles(servicio.precio)}` : ''}</option>)}
        </select>
      </aside>
      <Reservar key={servicioInline.id} item={servicioInline} esc={esc} slug={slug} alTerminar={terminar} presentacion="agenda" esBarberia={esBarberia} />
    </div>;
    return <section className="tp-luxury-reserva-real" aria-label="Elegir cita">
      <div className="tp-luxury-reserva-real__selector">
        <span>01 / SERVICIO</span>
        <label htmlFor="tp-servicio-inline">Tu servicio</label>
        <select id="tp-servicio-inline" value={servicioInline.id} onChange={(e) => setServicioInlineId(e.target.value)}>
          {/* Solo lo que se reserva: los productos no van en «Tu servicio». */}
          {esc.items.filter((i) => i.tipo === 'cita').map((servicio) => <option key={servicio.id} value={servicio.id}>{servicio.nombre}{servicio.precio ? ` · ${soles(servicio.precio)}` : ''}</option>)}
        </select>
      </div>
      <div className="tp-luxury-reserva-real__panel">
        <Reservar key={servicioInline.id} item={servicioInline} esc={esc} slug={slug} alTerminar={terminar} presentacion="inline" esBarberia={esBarberia} />
      </div>
    </section>;
  }

  return (
    <>
      <section className={`tp-catalogo${catalogoLuxuryDestacado ? ' tp-catalogo--luxury-productos' : ''}${plantillaRestaurante ? ' tp-catalogo--restaurante' : ''}`} id="catalogo" aria-label={tipos.length > 1 ? 'Lo que ofrecemos' : cap(v.items)}>
        {(!plantillaLuxury || esc.items.length > 6) && <label className="tp-catalogo__busqueda"><Search size={19} aria-hidden="true" /><input type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder={`Buscar ${v.items}`} aria-label={`Buscar ${v.items}`} /></label>}
        <div className="tp-catalogo__layout">
        {familias.length > 1 && (
          <div className="tp-familias" role="group" aria-label="Filtrar por categoría">
            <button type="button" className="tp-chip" aria-pressed={!familia} onClick={() => setFamilia('')}>{plantillaRestaurante && <span className="tp-chip__imagen tp-chip__imagen--todo" aria-hidden="true">✦</span>}<span>Todo</span> <small>{esc.items.length}</small></button>
            {familias.map((f) => (
              <button key={f} type="button" className="tp-chip" aria-pressed={familia === f} onClick={() => setFamilia(f)}>{plantillaRestaurante && <span className="tp-chip__imagen" style={{ backgroundImage: `url("${esc.items.find((i) => i.familia === f)?.fotos[0] || fotoProductoRestaurante(f, f)}")` }} aria-hidden="true" />}<span>{f}</span> <small>{esc.items.filter((i) => i.familia === f).length}</small></button>
            ))}
          </div>
        )}
        <div className="tp-catalogo__resultados">
        {tipos.length <= 1 && !catalogoLuxuryDestacado && <div className="tp-catalogo__cabeza"><h2 className="tp-seccion">{cap(v.items)}</h2><small>{visibles.length} {visibles.length === 1 ? 'resultado' : 'resultados'}</small></div>}
        {disposicion === 'carta' ? (
          [...new Set(visibles.map((i) => i.familia))].map((f) => (
            <div key={f || '-'} className="tp-carta">
              {f && <h3 className="tp-carta__seccion">{f}</h3>}
              {visibles.filter((i) => i.familia === f).map((i) => (
                <FilaCarta key={i.id} item={i} alAbrir={() => setAbierto(i.id)} />
              ))}
            </div>
          ))
        ) : (
          <>
        {(tipos.length > 1 ? tipos : [null]).map((t) => {
          const deEste = t ? visibles.filter((i) => i.tipo === t) : visibles;
          if (t && deEste.length === 0) return null;
          return (
            <div key={t ?? 'todo'} id={catalogoLuxuryDestacado && (t ?? tipos[0]) === 'producto' ? 'catalogo-productos' : undefined} className={`tp-modulo tp-modulo--${(t ?? tipos[0]) === 'producto' ? 'tienda' : 'agenda'}${catalogoLuxuryDestacado && (t ?? tipos[0]) === 'producto' ? ' tp-modulo--luxury-productos' : ''}`}>
              {catalogoLuxuryDestacado && (t ?? tipos[0]) === 'producto' ? <div className="tp-luxury-productos__cabecera">
                <div><span>LA SELECCIÓN</span><h2 className="tp-seccion">Catálogo de productos</h2></div>
                <div className="tp-luxury-productos__controles" aria-label="Mover catálogo de productos">
                  <button type="button" aria-label="Productos anteriores" onClick={() => carruselProductos.current?.scrollBy({ left: -carruselProductos.current.clientWidth * .8, behavior: 'smooth' })}><ChevronLeft size={24} aria-hidden="true" /></button>
                  <button type="button" aria-label="Productos siguientes" onClick={() => carruselProductos.current?.scrollBy({ left: carruselProductos.current.clientWidth * .8, behavior: 'smooth' })}><ChevronRight size={24} aria-hidden="true" /></button>
                </div>
              </div> : t && <div className="tp-luxury-servicios__cabecera"><h2 className="tp-seccion">{cap(vocabularioDe(t).items)}</h2></div>}
              <div ref={catalogoLuxuryDestacado && (t ?? tipos[0]) === 'producto' ? carruselProductos : undefined} className={`tp-grid${disposicion === 'cuadricula' ? '' : ' tp-grid--lista'}${plantillaLuxury && (t ?? tipos[0]) !== 'producto' && vistaServiciosLuxury === 'horizontal' ? ' tp-grid--luxury-horizontal' : ''}`}>
                {deEste.map((i, indice) => (
                  <Tarjeta key={i.id} item={i} plantillaLuxury={plantillaLuxury} plantillaRestaurante={plantillaRestaurante} agendaEstilo={agendaEstilo} agendaNombre={agendaNombre} indice={indice} alAbrir={() => setAbierto(i.id)} />
                ))}
              </div>
            </div>
          );
        })}
          </>
        )}
        {visibles.length === 0 && <p className="tp-vacio">No encontramos {v.items} con esa búsqueda.</p>}
        </div>
        </div>
      </section>

      {lineas.length > 0 && !verCarrito && !item && (
        <button type="button" className="tp-barra" onClick={() => setVerCarrito(true)}>
          <span className="tp-barra__icono"><ShoppingBag size={20} aria-hidden="true" /><b>{unidades}</b></span>
          <span>Ver mi pedido</span>
          <b>{soles(total)}</b>
        </button>
      )}

      {item && (
        <Hoja titulo={item.nombre} variante={item.tipo === 'producto' ? 'tienda' : 'agenda'} disenoAgenda={Boolean(agendaEstilo && item.tipo !== 'producto')} alCerrar={() => setAbierto(null)}>
          {item.tipo === 'producto' ? (
            <FichaProducto
              item={item}
              respaldo={plantillaRestaurante ? fotoProductoRestaurante(item.nombre, item.familia) : undefined}
              enCarrito={lineas}
              puedePedir={puedePedir}
              whatsapp={whatsapp}
              alAnadir={(opcion, cantidad) => {
                const i = lineas.findIndex((l) => l.item === item.id && l.opcion === opcion);
                const n = [...lineas];
                if (i >= 0) n[i] = { ...n[i], cantidad: n[i].cantidad + cantidad };
                else n.push({ item: item.id, opcion, cantidad });
                ponerCarrito(n);
                setAbierto(null);
              }}
            />
          ) : !puedeReservar ? (
            <Detalle item={item}>
              <a className="tp-boton tp-boton--wsp" href={urlWhatsApp(whatsapp, `Hola, quiero información de: ${item.nombre}`)} rel="noopener">
                <MessageCircle size={20} aria-hidden="true" /> Preguntar por WhatsApp
              </a>
            </Detalle>
          ) : item.tipo === 'cita' && agendaEstilo ? (
            <Detalle item={item} respaldo={esBarberia ? fotoServicioLuxury(item.nombre, 0) : '/assets/negocios-ejemplo/dental-0.webp'}>
              <p className="tp-agenda-detalle__ayuda">Para reservar este servicio, elige un profesional, un día y una hora disponible.</p>
              <button type="button" className="tp-boton tp-agenda-detalle__accion" onClick={() => {
                const url = new URL(`${window.location.pathname.replace(/\/$/, '')}/reservar`, window.location.origin);
                url.search = window.location.search;
                url.searchParams.set('servicio', item.id);
                window.location.assign(url.toString());
              }}>Elegir horario <ChevronRight size={20} aria-hidden="true" /></button>
            </Detalle>
          ) : item.tipo === 'cita' ? (
            <Reservar item={item} esc={esc} slug={slug} alTerminar={terminar} esBarberia={esBarberia} />
          ) : (
            <Inscribir item={item} slug={slug} persona={vocabularioDe('grupo').persona} alTerminar={terminar} />
          )}
        </Hoja>
      )}

      {verCarrito && (
        <Hoja titulo="Tu pedido" variante="tienda" alCerrar={() => setVerCarrito(false)}>
          <Carrito
            lineas={lineas}
            porId={porId}
            esc={esc}
            slug={slug}
            nombreNegocio={nombreNegocio}
            apariencia={apariencia}
            pedidoGastronomico={pedidoGastronomico}
            demoPedido={demoPedido}
            alCambiar={ponerCarrito}
            alTerminar={(h) => {
              ponerCarrito([]);
              terminar({ ...h, variante: 'tienda' });
            }}
          />
        </Hoja>
      )}
    </>
  );
}

/* ═══════════════════════════════════════════════════════════════════════
   Piezas
   ═══════════════════════════════════════════════════════════════════════ */

function Tarjeta({ item, alAbrir, plantillaLuxury, plantillaRestaurante, agendaEstilo, agendaNombre, indice }: { item: Item; alAbrir: () => void; plantillaLuxury: boolean; plantillaRestaurante: boolean; agendaEstilo?: 'agenda' | 'lista'; agendaNombre: string; indice: number }) {
  const foto = item.fotos[0];
  const [fotoFallida, setFotoFallida] = useState(false);
  const respaldo = plantillaRestaurante && item.tipo === 'producto' ? fotoProductoRestaurante(item.nombre, item.familia) : (plantillaLuxury || agendaEstilo) && item.tipo !== 'producto' ? (agendaEstilo && !/barber|peluquer|sal[oó]n|estil|cabello|corte/i.test(agendaNombre)
    ? `/assets/negocios-ejemplo/dental-${indice % 3}.webp` : fotoServicioLuxury(item.nombre, indice)) : undefined;
  const agotado =
    item.tipo === 'producto' &&
    (item.opciones.length ? item.opciones.every((o) => o.quedan === 0) : item.quedan === 0);
  const sub =
    item.tipo === 'cita'
      ? `${item.duracion} min`
      : item.tipo === 'grupo'
        ? item.grupos.some((g) => g.libres === null || g.libres > 0)
          ? `${item.grupos.length} ${item.grupos.length === 1 ? 'horario' : 'horarios'}`
          : 'Sin cupos'
        : agotado
          ? 'Agotado'
          : item.opciones.length
            ? `${item.opciones.length} opciones`
            : item.quedan !== null && item.quedan <= 5
              ? `¡Quedan ${item.quedan}!`
              : '';
  return (
    <button type="button" className={`tp-tarjeta${agotado ? ' tp-tarjeta--agotado' : ''}`} onClick={alAbrir}>
      <span className="tp-tarjeta__foto" style={foto && !fotoFallida ? { backgroundImage: `url("${foto}")` } : respaldo ? { backgroundImage: `url("${respaldo}")` } : undefined} aria-hidden="true">
        {foto && respaldo && foto !== respaldo && !fotoFallida && <img src={foto} alt="" loading="lazy" onError={() => setFotoFallida(true)} onLoad={(e) => { if (e.currentTarget.naturalWidth <= 2 || e.currentTarget.naturalHeight <= 2) setFotoFallida(true); }} />}
        {!foto && !respaldo && (item.tipo === 'grupo' ? <Users size={26} /> : item.tipo === 'cita' ? <Clock size={26} /> : <ShoppingBag size={26} />)}
      </span>
      <span className="tp-tarjeta__texto">
        <b>{item.nombre}</b>
        {item.descripcion && <span className="tp-tarjeta__desc">{item.descripcion}</span>}
        <span className="tp-tarjeta__pie">
          <b>{soles(item.precio)}</b>
          {sub && <small>{sub}</small>}
        </span>
        {plantillaLuxury && item.tipo !== 'producto' && <span className="tp-tarjeta__reservar">Elegir horario <span aria-hidden="true">→</span></span>}
        {agendaEstilo && item.tipo !== 'producto' && <span className="tp-agenda-tarjeta__ver">Ver servicio <span aria-hidden="true">→</span></span>}
      </span>
    </button>
  );
}

/** Una línea de la carta: nombre … precio, la descripción debajo y, si hay, la foto al lado. */
function FilaCarta({ item, alAbrir }: { item: Item; alAbrir: () => void }) {
  const agotado = item.tipo === 'producto' && (item.opciones.length ? item.opciones.every((o) => o.quedan === 0) : item.quedan === 0);
  return (
    <button type="button" className={`tp-carta__fila${agotado ? ' tp-tarjeta--agotado' : ''}`} onClick={alAbrir}>
      <span className="tp-carta__texto">
        <span className="tp-carta__linea">
          <b>{item.nombre}</b>
          <i aria-hidden="true" />
          <b>{soles(item.precio)}</b>
        </span>
        {item.descripcion && <span className="tp-carta__desc">{item.descripcion}</span>}
        {agotado && <small>Agotado</small>}
        {item.tipo === 'cita' && <small>{item.duracion} min</small>}
      </span>
      {item.fotos[0] && <span className="tp-carta__foto" style={{ backgroundImage: `url("${item.fotos[0]}")` }} aria-hidden="true" />}
    </button>
  );
}

function Hoja({ titulo, alCerrar, children, variante, disenoAgenda = false }: { titulo: string; alCerrar: () => void; children: React.ReactNode; variante: 'agenda' | 'tienda'; disenoAgenda?: boolean }) {
  useEffect(() => {
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && alCerrar();
    window.addEventListener('keydown', esc);
    return () => {
      document.body.style.overflow = antes;
      window.removeEventListener('keydown', esc);
    };
  }, [alCerrar]);
  return (
    <div className="tp-velo" onClick={alCerrar}>
      <div className={`tp-hojita tp-hojita--${variante}${disenoAgenda ? ' tp-hojita--agenda-diseno' : ''}`} role="dialog" aria-modal="true" aria-label={titulo} onClick={(e) => e.stopPropagation()}>
        <button type="button" className="tp-hojita__cerrar" aria-label="Cerrar" onClick={alCerrar}><X size={20} /></button>
        {children}
      </div>
    </div>
  );
}

function Galeria({ fotos, nombre, respaldo }: { fotos: string[]; nombre: string; respaldo?: string }) {
  const [i, setI] = useState(0);
  const [fallida, setFallida] = useState('');
  if (!fotos.length && respaldo) return <div className="tp-galeria" role="img" aria-label={nombre} style={{ backgroundImage: `url("${respaldo}")` }} />;
  if (!fotos.length) return null;
  const fuente = fallida === fotos[i] && respaldo ? respaldo : fotos[i];
  return (
    <div className="tp-galeria" style={{ backgroundImage: `url("${fuente}")` }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img key={fuente} src={fuente} alt={nombre} onLoad={(evento) => {
        if (respaldo && (evento.currentTarget.naturalWidth <= 2 || evento.currentTarget.naturalHeight <= 2) && fuente !== respaldo) setFallida(fotos[i]);
      }} onError={(evento) => {
        if (respaldo && fuente !== respaldo) { setFallida(fotos[i]); return; }
        const imagen = evento.currentTarget;
        if (!imagen.closest('.tp[data-plantilla="luxury"]')) return;
        const fotoLuxury = fotoServicioLuxury(nombre, 0);
        if (!imagen.src.endsWith(fotoLuxury)) imagen.src = fotoLuxury;
      }} />
      {fotos.length > 1 && (
        <>
          <button type="button" className="tp-galeria__btn tp-galeria__btn--izq" aria-label="Anterior" onClick={() => setI((i - 1 + fotos.length) % fotos.length)}><ChevronLeft size={20} /></button>
          <button type="button" className="tp-galeria__btn tp-galeria__btn--der" aria-label="Siguiente" onClick={() => setI((i + 1) % fotos.length)}><ChevronRight size={20} /></button>
          <span className="tp-galeria__puntos">{fotos.map((_, k) => <i key={k} className={k === i ? 'on' : ''} />)}</span>
        </>
      )}
    </div>
  );
}

function Detalle({ item, children, respaldo }: { item: Item; children?: React.ReactNode; respaldo?: string }) {
  return (
    <>
      <Galeria fotos={item.fotos} nombre={item.nombre} respaldo={respaldo} />
      <div className="tp-ficha">
        <h2 className="tp-ficha__nombre">{item.nombre}</h2>
        <p className="tp-ficha__precio">
          {soles(item.precio)}
          {item.tipo === 'cita' && <small> · {item.duracion} min</small>}
          {item.tipo === 'grupo' && item.vigenciaMeses > 1 && <small> · {item.vigenciaMeses} meses</small>}
        </p>
        {item.descripcion && <p className="tp-ficha__desc">{item.descripcion}</p>}
        {children}
      </div>
    </>
  );
}

function Contador({ valor, max, alCambiar }: { valor: number; max: number; alCambiar: (n: number) => void }) {
  return (
    <div className="tp-contador" role="group" aria-label="Cantidad">
      <button type="button" aria-label="Uno menos" disabled={valor <= 1} onClick={() => alCambiar(Math.max(1, valor - 1))}><Minus size={18} /></button>
      <output aria-live="polite">{valor}</output>
      <button type="button" aria-label="Uno más" disabled={valor >= max} onClick={() => alCambiar(Math.min(max, valor + 1))}><Plus size={18} /></button>
    </div>
  );
}

function FichaProducto({ item, enCarrito, puedePedir, whatsapp, alAnadir, respaldo }: {
  item: Item;
  enCarrito: EnCarrito[];
  puedePedir: boolean;
  whatsapp: string;
  respaldo?: string;
  alAnadir: (opcion: string, cantidad: number) => void;
}) {
  const [opcion, setOpcion] = useState(item.opciones.find((o) => o.quedan !== 0)?.id ?? '');
  const [cantidad, setCantidad] = useState(1);
  const yaTengo = enCarrito.filter((l) => l.item === item.id && l.opcion === opcion).reduce((s, l) => s + l.cantidad, 0);
  const quedanBase = item.opciones.length ? item.opciones.find((o) => o.id === opcion)?.quedan ?? 0 : item.quedan;
  const quedan = quedanBase === null ? 99 : Math.max(0, quedanBase - yaTengo);
  const falta = item.opciones.length > 0 && !opcion;

  useEffect(() => setCantidad(1), [opcion]);

  return (
    <Detalle item={item} respaldo={respaldo}>
      {item.opciones.length > 0 && (
        <div className="tp-campo">
          <label id="tp-op-l">Elige</label>
          <div className="tp-opciones tp-opciones--chicas" role="group" aria-labelledby="tp-op-l">
            {item.opciones.map((o) => (
              <button
                key={o.id}
                type="button"
                className="tp-opcion"
                aria-pressed={opcion === o.id}
                disabled={o.quedan === 0}
                onClick={() => setOpcion(o.id)}
              >
                {o.etiqueta}
                {o.quedan === 0 ? <small>Agotado</small> : o.quedan !== null && o.quedan <= 5 ? <small>Quedan {o.quedan}</small> : null}
              </button>
            ))}
          </div>
        </div>
      )}
      {!puedePedir ? (
        <a className="tp-boton tp-boton--wsp" href={urlWhatsApp(whatsapp, `Hola, me interesa: ${item.nombre}`)} rel="noopener">
          <MessageCircle size={20} aria-hidden="true" /> Preguntar por WhatsApp
        </a>
      ) : quedan <= 0 ? (
        <p className="tp-aviso tp-aviso--suave">{yaTengo ? 'Ya tienes en tu pedido todo lo que queda.' : 'Agotado por ahora.'}</p>
      ) : (
        <>
          <div className="tp-campo">
            <label>Cantidad</label>
            <Contador valor={cantidad} max={quedan} alCambiar={setCantidad} />
          </div>
          <button type="button" className="tp-boton" disabled={falta} onClick={() => alAnadir(opcion, cantidad)}>
            Añadir al pedido · {soles(item.precio === null ? null : item.precio * cantidad)}
          </button>
        </>
      )}
    </Detalle>
  );
}

export function CamposCliente({ d, errores, alCambiar, extra }: {
  d: { nombre: string; telefono: string };
  errores: ErroresCliente;
  alCambiar: (k: 'nombre' | 'telefono', v: string) => void;
  extra?: React.ReactNode;
}) {
  return (
    <section className="tp-bloque">
      <h2>Tus datos</h2>
      <div className={`tp-campo${errores.nombre ? ' tp-campo--error' : ''}`}>
        <label htmlFor="tp-nombre">Tu nombre</label>
        <input id="tp-nombre" value={d.nombre} autoComplete="name" maxLength={80} onChange={(e) => alCambiar('nombre', e.target.value)} />
        {errores.nombre && <span className="tp-error">{errores.nombre}</span>}
      </div>
      <div className={`tp-campo${errores.telefono ? ' tp-campo--error' : ''}`}>
        <label htmlFor="tp-tel">Tu celular</label>
        <input id="tp-tel" value={d.telefono} inputMode="tel" autoComplete="tel" placeholder="987 654 321" maxLength={20} onChange={(e) => alCambiar('telefono', e.target.value)} />
        {errores.telefono && <span className="tp-error">{errores.telefono}</span>}
      </div>
      {extra}
    </section>
  );
}

function ResumenCita({ item, esc, inicio, profesional, esBarberia, sede = '', google = '' }: {
  /** El token de Google (0041): si el descuento lo pide y no entró, se enseña el precio normal. */
  google?: string;
  item: Item;
  esc: Datos;
  inicio: string;
  profesional: string;
  esBarberia: boolean;
  /** La elegida (nombre). Con sedes, sale en vez de la dirección general. */
  sede?: string;
}) {
  const laSede = (esc.sedes ?? []).find((x) => x.nombre === sede);
  const nombreProfesional = esc.agenda.equipo.find((persona) => persona.id === profesional)?.nombre
    ?? (esBarberia ? 'Cualquiera' : 'El primero libre');
  // «−20 % por reservar aquí» (sql/0038): lo que se espera pagar; la base dice al final si aplica.
  const conDescuento = Boolean(esc.descuentoWeb && item.precio && item.precio > 0 && (!esc.descuentoGoogle || google));
  const precioWeb = conDescuento ? precioConDescuento(item.precio, esc.descuentoWeb!) : item.precio;
  return (
    <section className="tp-reserva-resumen" aria-label="Resumen de tu cita">
      <span className="tp-reserva-resumen__etiqueta">RESUMEN DE TU CITA</span>
      <h4>{item.nombre}</h4>
      <dl>
        <div><dt>Fecha</dt><dd>{fechaCorta(inicio.slice(0, 10))}</dd></div>
        <div><dt>Hora</dt><dd>{inicio.slice(11, 16)} – {sumarMin(inicio, item.duracion).slice(11, 16)}</dd></div>
        <div><dt>Duración</dt><dd>{item.duracion} min</dd></div>
        {esc.pideProfesional && <div><dt>{esBarberia ? 'Barbero' : 'Profesional'}</dt><dd>{nombreProfesional}</dd></div>}
        {(esc.sedes?.length ?? 0) > 0
          ? <div className="tp-reserva-resumen__sede"><dt>Sede</dt><dd>{laSede ? <>{laSede.nombre}<small>{laSede.direccion}</small></> : <span className="tp-reserva-resumen__falta">Elige una sede arriba</span>}</dd></div>
          : esc.direccion && <div><dt>Dirección</dt><dd>{esc.direccion}</dd></div>}
        {item.precio !== null && (conDescuento
          ? <div className="tp-reserva-resumen__precio"><dt>Precio por la web (−{esc.descuentoWeb} %)</dt><dd><s className="tp-precio-antes">{soles(item.precio)}</s> {soles(precioWeb)}</dd></div>
          : <div className="tp-reserva-resumen__precio"><dt>Precio</dt><dd>{soles(item.precio)}</dd></div>)}
        {montoAdelanto(precioWeb, esc.adelantoCitas ?? 0) > 0 && <div><dt>Adelanto ({esc.adelantoCitas} %)</dt><dd>{soles(montoAdelanto(precioWeb, esc.adelantoCitas ?? 0))}</dd></div>}
      </dl>
      {conDescuento && <p className="tp-descuento-nota">El −{esc.descuentoWeb} % es para tu primera reserva por aquí. Si ya lo usaste, pagas el precio normal.</p>}
    </section>
  );
}

/**
 * Cuánto le queda para pagar una cita apartada (sql/0024), con cuenta atrás. Al vencer, lo dice:
 * la hora pudo haberse liberado. Si ya subió la captura, el plazo deja de importar (lo revisa el
 * negocio), pero esto no lo sabe: por eso habla de «pagar y subir la captura».
 */
function PlazoApartada({ plazo }: { plazo: { minutos: number; venceMs: number; vence: string } }) {
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setAhora(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const resta = Math.max(0, Math.floor((plazo.venceMs - ahora) / 1000));
  const mm = Math.floor(resta / 60);
  const ss = String(resta % 60).padStart(2, '0');
  if (!resta) return <p className="tp-plazo tp-plazo--fin" role="status"><b>Se acabó el tiempo para pagar.</b> Si ya subiste tu captura, la revisamos igual. Si no, tu hora pudo liberarse: vuelve a reservar o escríbenos.</p>;
  return (
    <p className={`tp-plazo${resta < 300 ? ' tp-plazo--poco' : ''}`} role="timer" aria-live="off">
      <Clock size={18} aria-hidden="true" />
      <span>Tienes <b>{mm}:{ss}</b> para pagar y subir tu captura <small>(hasta las {plazo.vence})</small></span>
    </p>
  );
}

/** Más de estas horas libres en un día: se eligen por franjas (ElegirHora) y no en una lista larga. */
const HORAS_SIN_SELECTOR = 6;

/** Mañana, tarde y noche. La madrugada (antes de las 6, pasada la medianoche) cuenta como noche. */
const FRANJAS_HORA = [
  { nombre: 'Mañana', hasta: 12 * 60 },
  { nombre: 'Tarde', hasta: 18 * 60 },
  { nombre: 'Noche', hasta: Infinity },
] as const;
const franjaDe = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  const min = h < 6 ? (h + 24) * 60 + m : h * 60 + m;
  return FRANJAS_HORA.findIndex((f) => min < f.hasta);
};

/**
 * Las horas de un día como un selector de calendario, pero de franjas: flechas para pasar de
 * mañana a tarde y a noche, y las horas de esa franja debajo. Empieza en la franja de la hora
 * elegida, o en la primera con horas libres.
 */
function ElegirHora({ horas, valor, alElegir, etiqueta }: {
  horas: { inicio: string; hora: string }[];
  valor: string;
  alElegir: (inicio: string) => void;
  etiqueta: string;
}) {
  const grupos = FRANJAS_HORA
    .map((f, i) => ({ nombre: f.nombre, horas: horas.filter((h) => franjaDe(h.hora) === i) }))
    .filter((g) => g.horas.length > 0);
  const [i, setI] = useState(() => Math.max(0, grupos.findIndex((g) => g.horas.some((h) => h.inicio === valor))));
  const n = Math.min(i, grupos.length - 1);
  const g = grupos[n];
  if (!g) return null;
  const libres = g.horas.length;
  return (
    <div className="tp-reloj">
      <div className="tp-reloj__cabecera">
        <button type="button" className="tp-reloj__flecha" aria-label={n > 0 ? `Ver ${grupos[n - 1].nombre.toLowerCase()}` : 'No hay horas antes'} disabled={n === 0} onClick={() => setI(n - 1)}>
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <div className="tp-reloj__titulo" aria-live="polite">
          <b>{g.nombre}</b>
          <small>{g.horas[0].hora} – {g.horas[libres - 1].hora} · {libres === 1 ? '1 hora libre' : `${libres} horas libres`}</small>
        </div>
        <button type="button" className="tp-reloj__flecha" aria-label={n < grupos.length - 1 ? `Ver ${grupos[n + 1].nombre.toLowerCase()}` : 'No hay horas después'} disabled={n >= grupos.length - 1} onClick={() => setI(n + 1)}>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
      {grupos.length > 1 && (
        <div className="tp-reloj__franjas" role="group" aria-label="Franjas del día">
          {grupos.map((x, k) => (
            <button key={x.nombre} type="button" aria-pressed={k === n} onClick={() => setI(k)}>
              {x.nombre} <small>{x.horas.length}</small>
            </button>
          ))}
        </div>
      )}
      <div className="tp-horas tp-reloj__horas" role="group" aria-labelledby={etiqueta}>
        {g.horas.map((h) => (
          <button key={h.inicio} type="button" className="tp-opcion" aria-pressed={valor === h.inicio} onClick={() => alElegir(h.inicio)}>
            {h.hora}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Dónde: con 2 o más sedes, una tarjeta por local (nombre y dirección). Obligatoria. */
function ElegirSede({ sedes, valor, alElegir }: { sedes: Sede[]; valor: string; alElegir: (nombre: string) => void }) {
  return (
    <div className="tp-campo">
      <label id="tp-sede-l">¿En qué sede?</label>
      <div className="tp-sedes-elegir" role="radiogroup" aria-labelledby="tp-sede-l">
        {sedes.map((s) => (
          <button key={s.nombre} type="button" role="radio" aria-checked={valor === s.nombre} className="tp-sede-opcion" onClick={() => alElegir(s.nombre)}>
            <MapPin size={18} aria-hidden="true" />
            <span><b>{s.nombre}</b><small>{s.direccion}</small></span>
            {valor === s.nombre && <Check size={18} aria-hidden="true" className="tp-sede-opcion__check" />}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Elegir viendo la cara. Quien no tiene foto sale con su inicial, en el mismo círculo. */
function ElegirProfesional({ equipo, valor, alElegir, esBarberia, paso }: {
  equipo: Datos['agenda']['equipo'];
  valor: string;
  alElegir: (id: string) => void;
  esBarberia: boolean;
  /** En la plantilla luxury, su número de paso («02 / BARBERO»). */
  paso?: string;
}) {
  return (
    <div className="tp-campo">
      {paso && <span className="tp-luxury-reserva-real__paso">{paso}</span>}
      <label id="tp-pro-l">{esBarberia ? 'Elige a tu barbero' : 'Elige a tu profesional'}</label>
      <div className="tp-equipo" role="group" aria-labelledby="tp-pro-l">
        <button type="button" className="tp-persona" aria-pressed={!valor} onClick={() => alElegir('')}>
          <span className="tp-persona__cara" aria-hidden="true"><Users size={26} /></span>
          <b>{esBarberia ? 'Cualquiera' : 'El primero libre'}</b>
        </button>
        {equipo.map((e) => (
          <button key={e.id} type="button" className="tp-persona" aria-pressed={valor === e.id} onClick={() => alElegir(e.id)}>
            <span className="tp-persona__cara" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {e.foto ? <img src={fotoEnCirculo(e.foto, 192)} alt="" loading="lazy" draggable={false} /> : e.nombre.trim().charAt(0).toUpperCase()}
            </span>
            <b>{e.nombre}</b>
          </button>
        ))}
      </div>
    </div>
  );
}

/** El envío al servidor con su idem: un doble toque no separa dos veces. */
export function useEnviar(ruta: string) {
  const idem = useRef(nuevoIdem());
  const [enviando, setEnviando] = useState(false);
  const enviar = async (cuerpo: Record<string, unknown>) => {
    setEnviando(true);
    try {
      const r = await fetch(ruta, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...cuerpo, idem: idem.current }),
      });
      const j = (await r.json().catch(() => ({}))) as Record<string, unknown> & { status?: string };
      if (j.status !== 'ok') idem.current = nuevoIdem();
      return j;
    } catch {
      return { status: 'sin_red' };
    } finally {
      setEnviando(false);
    }
  };
  return { enviar, enviando };
}

/**
 * La guía de la reserva (16-dic-2026, Alvaro: «aplicar la misma guía para que vaya directo al
 * siguiente paso, independientemente del flujo»). Como en /ejemplos/barberia/reservar: arriba,
 * «Paso X de N · qué toca» con «Ir a este paso»; y cada elección baja sola al paso siguiente. Los
 * pasos salen del flujo de cada negocio: sede (con 2 o más), barbero (si lo pide), día, hora, datos
 * y separar.
 */
type PasoReserva = 'sede' | 'profesional' | 'dia' | 'hora' | 'datos' | 'separar';

function GuiaReserva({ numero, total, titulo, guia, alIr }: { numero: number; total: number; titulo: string; guia: string; alIr: () => void }) {
  return (
    <div className="tp-guia-reserva">
      <div aria-live="polite">
        <small>Paso {numero} de {total} · {titulo}</small>
        <strong>{guia}</strong>
      </div>
      <button type="button" onClick={alIr}>Ir a este paso <ArrowDown size={16} aria-hidden="true" /></button>
    </div>
  );
}

function Reservar({ item, esc, slug, alTerminar, presentacion, esBarberia = false }: { item: Item; esc: Datos; slug: string; alTerminar: (h: Hecho) => void; presentacion?: 'inline' | 'agenda'; esBarberia?: boolean }) {
  const { cliente, setCliente, recordar } = useCliente();
  const googleToken = useGoogleDescuento(slug, Boolean(esc.descuentoGoogle));
  const [profesional, setProfesional] = useState<string>('');
  // Con una sola sede no se pregunta; con 2 o más, es obligatoria (sql/0023 la guarda en la cita).
  const sedes = esc.sedes ?? [];
  const [sede, setSede] = useState(sedes.length === 1 ? sedes[0].nombre : '');
  const eligeSede = sedes.length > 1;
  // «Reservar aquí» desde «Nuestras sedes» llega con ?sede=: ya elegida.
  useEffect(() => {
    if (!eligeSede) return;
    const pedida = new URLSearchParams(window.location.search).get('sede');
    if (pedida && sedes.some((x) => x.nombre === pedida)) setSede(pedida);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [tomadas, setTomadas] = useState<Set<string>>(new Set());
  const [errores, setErrores] = useState<ErroresCliente>({});
  const [fallo, setFallo] = useState('');
  const { enviar, enviando } = useEnviar('/api/tu-pagina/publico/reserva');
  // Lo que se paga antes para confirmar (0 = nada). Postgres decide si la cita nace apartada.
  const precioEstimado = esc.descuentoWeb && item.precio ? precioConDescuento(item.precio, esc.descuentoWeb) : item.precio;
  const adelanto = montoAdelanto(precioEstimado, esc.adelantoCitas ?? 0);
  const notaAntes = adelanto > 0
    ? `Para confirmar tu cita pagas un adelanto de ${soles(adelanto)} (${esc.adelantoCitas} %) por Yape y subes la captura aquí mismo.`
    : 'Después de separar tu horario, podrás avisar al negocio por WhatsApp.';

  // Cada sede con su propio aforo y sus propias citas (agendaDeSede): lo libre en una no depende de la otra.
  const sedeElegida = sedes.find((x) => x.nombre === sede);
  const agenda = useMemo(() => agendaDeSede(esc.agenda, sedeElegida), [esc.agenda, sedeElegida]);
  // Sin sede elegida (y habiendo varias) todavía no hay horarios que enseñar.
  const faltaSede = eligeSede && !sedeElegida;
  const dias = useMemo(
    () => Array.from({ length: DIAS_A_LA_VISTA }, (_, i) => sumarDias(esc.hoy, i)).filter((f) => abreEl(esc.agenda, f)),
    [esc.hoy, esc.agenda],
  );
  const horasDe = useCallback(
    (f: string) => faltaSede ? [] :
      horasLibres(agenda, f, item.duracion, profesional || null, esc.ahora).filter((h) => !tomadas.has(h.inicio)),
    [agenda, faltaSede, esc.ahora, item.duracion, profesional, tomadas],
  );
  // Los barberos de la sede elegida (agendaDeSede filtra el equipo, tu-pagina 0034).
  const equipoVisible = agenda.equipo;
  // «Reservar otra vez con Carlos» desde la tarjeta de Fideliza llega con ?barbero=<id>: ya elegido.
  // Solo si aquí se elige barbero (si no, se reservaría con él sin que el cliente lo vea). Si luego
  // se elige una sede donde no trabaja, el efecto de abajo lo quita y queda «Cualquiera».
  useEffect(() => {
    if (!esc.pideProfesional) return;
    const pedido = new URLSearchParams(window.location.search).get('barbero');
    if (pedido && esc.agenda.equipo.some((e) => e.id === pedido)) setProfesional(pedido);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (profesional && !equipoVisible.some((e) => e.id === profesional)) setProfesional('');
  }, [equipoVisible, profesional]);
  const [dia, setDia] = useState('');
  const [hora, setHora] = useState('');
  const [paginaDias, setPaginaDias] = useState(0);
  useEffect(() => {
    if (!dia || !horasDe(dia).length) setDia(dias.find((f) => horasDe(f).length > 0) ?? dias[0] ?? '');
    setHora('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profesional, sede]);
  const horas = dia ? horasDe(dia) : [];
  const diasVisibles = dias.slice(paginaDias * 6, paginaDias * 6 + 6);
  const moverDias = (pagina: number) => {
    setPaginaDias(pagina);
    setDia(dias.slice(pagina * 6, pagina * 6 + 6).find((f) => horasDe(f).length > 0) ?? '');
    setHora('');
  };
  // `hora` guarda el inicio entero: pasada la medianoche es del día siguiente.
  const inicio = dia && hora ? hora : '';

  // ── La guía: qué paso toca y el salto al siguiente ──
  const [tocados, setTocados] = useState<ReadonlySet<PasoReserva>>(() => new Set());
  const anclas = useRef<Partial<Record<PasoReserva, HTMLElement | null>>>({});
  const ancla = (p: PasoReserva) => (el: HTMLElement | null) => { anclas.current[p] = el; };
  const [salto, setSalto] = useState<{ paso: PasoReserva } | null>(null);
  const pasos: { id: PasoReserva; titulo: string; guia: string; hecho: boolean }[] = [
    ...(eligeSede ? [{ id: 'sede' as const, titulo: 'Sede', guia: 'Elige la sede donde te atiendes', hecho: !faltaSede }] : []),
    ...(esc.pideProfesional ? [{ id: 'profesional' as const, titulo: esBarberia ? 'Barbero' : 'Profesional', guia: 'Elige quién te atenderá',
      hecho: Boolean(profesional) || tocados.has('profesional') || tocados.has('dia') || Boolean(inicio) }] : []),
    { id: 'dia', titulo: 'Día', guia: 'Elige el día de tu cita', hecho: Boolean(dia) && (tocados.has('dia') || Boolean(inicio)) },
    { id: 'hora', titulo: 'Hora', guia: 'Elige una hora disponible', hecho: Boolean(inicio) },
    { id: 'datos', titulo: 'Tus datos', guia: 'Escribe tu nombre y tu celular', hecho: Boolean(inicio) && Object.keys(validarCliente(cliente)).length === 0 },
    { id: 'separar', titulo: 'Confirmar', guia: 'Revisa y separa tu cita', hecho: false },
  ];
  const actual = Math.max(0, pasos.findIndex((p) => !p.hecho));
  /** Tras elegir en `p`: se anota y se baja al paso que le sigue en este flujo. */
  const elegido = (p: PasoReserva) => {
    setTocados((t) => (t.has(p) ? t : new Set(t).add(p)));
    const siguiente = pasos[pasos.findIndex((x) => x.id === p) + 1];
    if (siguiente) setSalto({ paso: siguiente.id === 'separar' ? 'datos' : siguiente.id });
  };
  useEffect(() => {
    if (!salto) return;
    const el = anclas.current[salto.paso];
    if (!el) return;
    const reducida = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame(() => el.scrollIntoView({ behavior: reducida ? 'auto' : 'smooth', block: 'start' }));
  }, [salto]);
  const guia = (
    <GuiaReserva numero={actual + 1} total={pasos.length} titulo={pasos[actual].titulo} guia={pasos[actual].guia}
      alIr={() => setSalto({ paso: pasos[actual].id })} />
  );
  const marca = (p: PasoReserva) => <i className="tp-paso-ancla" ref={ancla(p)} aria-hidden="true" />;

  async function confirmar() {
    const e = validarCliente(cliente);
    setErrores(e);
    setFallo('');
    if (Object.keys(e).length || !inicio) return;
    if (eligeSede && !sede) {
      setFallo('Elige la sede donde quieres atenderte.');
      document.getElementById('tp-sede-l')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const j = await enviar({
      slug,
      item: item.id,
      inicio,
      sede: sede || undefined,
      profesional: profesional || undefined,
      nombre: cliente.nombre,
      telefono: cliente.telefono,
      web: '',
      ...(esc.descuentoGoogle && googleToken ? { google: googleToken } : {}),
    });
    if (j.status === 'ok' && typeof j.codigo === 'string') {
      recordar(cliente);
      const pro = esc.agenda.equipo.find((x) => x.id === profesional)?.nombre;
      // El precio de verdad lo dice la base: rebajado si aplicó el descuento, el de carta si no.
      const desc = j.descuento && typeof j.descuento === 'object' ? (j.descuento as NonNullable<Hecho['descuento']>) : undefined;
      const precioFinal = desc && 'precio' in desc ? desc.precio : item.precio;
      const adelantoFinal = montoAdelanto(precioFinal, esc.adelantoCitas ?? 0);
      const apartada = j.estado === 'pending_payment' && adelantoFinal > 0
        ? { monto: adelantoFinal, total: precioFinal ?? undefined, porcentaje: esc.adelantoCitas ?? 0, telefono: cliente.telefono, metodos: Array.isArray(j.metodos) ? (j.metodos as NonNullable<Hecho['apartada']>['metodos']) : [],
            plazo: j.plazo && typeof j.plazo === 'object' ? (j.plazo as NonNullable<Hecho['apartada']>['plazo']) : undefined }
        : undefined;
      alTerminar({
        titulo: apartada ? 'Tu cita está apartada: falta el adelanto' : '¡Tu cita está separada!',
        apartada,
        descuento: desc,
        pidio: { servicio: item.nombre, precio: precioFinal },
        indicaciones: esc.indicacionesCitas,
        codigo: j.codigo,
        mensaje: mensajeReserva(j.codigo, {
          servicio: item.nombre, precio: precioFinal, inicio, profesional: pro, beneficiario: '', nombre: cliente.nombre, esGrupo: false, sede: sede || undefined,
        }),
      });
      return;
    }
    if (j.status === 'lleno' || j.status === 'pasada') {
      setTomadas((t) => new Set(t).add(inicio));
      setHora('');
    }
    if (j.errores) setErrores(j.errores as ErroresCliente);
    setFallo(MENSAJE_FALLO[String(j.status)] ?? (j.status === 'sin_red' ? 'Sin conexión. Revisa tu internet.' : 'No pudimos separar tu cita. Inténtalo otra vez.'));
  }

  if (presentacion === 'agenda') return <>
    <GoogleDescuento esc={esc} slug={slug} item={item} token={googleToken} />
    <div className="tp-agenda-widget__calendario">
      {guia}
      <span className="tp-agenda-widget__paso">{esc.pideProfesional ? `2 · ${esBarberia ? 'BARBERO' : 'PROFESIONAL'} Y DÍA` : '2 · DÍA'}</span>
      {eligeSede && <>{marca('sede')}<ElegirSede sedes={sedes} valor={sede} alElegir={(x) => { setSede(x); setFallo(''); elegido('sede'); }} /></>}
      {esc.pideProfesional && <>{marca('profesional')}<ElegirProfesional equipo={equipoVisible} valor={profesional} alElegir={(x) => { setProfesional(x); elegido('profesional'); }} esBarberia={esBarberia} /></>}
      {faltaSede && <p className="tp-falta-sede">Elige primero la sede: cada una tiene sus propios horarios.</p>}
      {!faltaSede && <>{marca('dia')}<div className="tp-agenda-widget__cabecera"><h3>Elige un día</h3><div><button type="button" aria-label="Días anteriores" disabled={paginaDias === 0} onClick={() => moverDias(paginaDias - 1)}><ChevronLeft size={18} aria-hidden="true" /></button><button type="button" aria-label="Días siguientes" disabled={(paginaDias + 1) * 6 >= dias.length} onClick={() => moverDias(paginaDias + 1)}><ChevronRight size={18} aria-hidden="true" /></button></div></div>
      <div className="tp-agenda-widget__dias" role="group" aria-label="Días disponibles">{diasVisibles.map((f) => { const libres = horasDe(f).length; return <button key={f} type="button" disabled={!libres} aria-pressed={dia === f} onClick={() => { setDia(f); setHora(''); elegido('dia'); }}><small>{ETIQUETA_DIA(f, esc.hoy)}</small><b>{fechaCorta(f).split(' ').slice(1).join(' ')}</b></button>; })}</div>
      <p>{dia ? `Seleccionado: ${fechaCorta(dia)}` : 'Selecciona un día para ver horarios'}</p></>}
    </div>
    <div className="tp-agenda-widget__horas">
      {marca('hora')}
      <span className="tp-agenda-widget__paso">3 · HORA</span>
      <h3>Hora disponible</h3>
      {horas.length ? <div role="group" aria-label="Horas disponibles">{horas.map((h) => <button key={h.inicio} type="button" aria-pressed={hora === h.inicio} onClick={() => { setHora(h.inicio); elegido('hora'); }}>{h.hora}</button>)}</div> : <p>Elige un día con horarios disponibles.</p>}
    </div>
    {inicio && <div className="tp-agenda-widget__datos" id="tp-agenda-datos">
      {marca('datos')}
      <span className="tp-agenda-widget__paso">4 · TUS DATOS</span>
      <h3>Revisa y separa tu cita</h3>
      <CamposCliente d={cliente} errores={errores} alCambiar={(k, val) => { setCliente((c) => ({ ...c, [k]: val })); setErrores((e) => ({ ...e, [k]: undefined })); }} />
      {marca('separar')}
      <ResumenCita item={item} esc={esc} inicio={inicio} profesional={profesional} esBarberia={esBarberia} sede={sede} google={googleToken} />
      {fallo && <p className="tp-aviso" role="alert">{fallo}</p>}
      <button type="button" className="tp-boton" disabled={enviando} onClick={() => void confirmar()}>{enviando ? 'Separando…' : 'Separar mi cita'}</button>
      <p className="tp-nota">{notaAntes}</p>
    </div>}
    {!inicio && fallo && <p className="tp-aviso" role="alert">{fallo}</p>}
  </>;

  return (
    <Detalle item={item}>
      <GoogleDescuento esc={esc} slug={slug} item={item} token={googleToken} />
      {guia}
      {eligeSede && <>{marca('sede')}<ElegirSede sedes={sedes} valor={sede} alElegir={(x) => { setSede(x); setFallo(''); elegido('sede'); }} /></>}
      {esc.pideProfesional && <>{marca('profesional')}<ElegirProfesional equipo={equipoVisible} valor={profesional} alElegir={(x) => { setProfesional(x); elegido('profesional'); }} esBarberia={esBarberia}
        paso={presentacion === 'inline' ? `02 / ${esBarberia ? 'BARBERO' : 'PROFESIONAL'}` : undefined} /></>}
      {faltaSede && <p className="tp-vacio tp-falta-sede">Elige primero la sede: cada una tiene sus propios horarios.</p>}
      {!faltaSede && <>
      {marca('dia')}
      <div className="tp-campo">
        {presentacion === 'inline' && <span className="tp-luxury-reserva-real__paso">{esc.pideProfesional ? '03' : '02'} / DÍA</span>}
        <label id="tp-dia-l">{presentacion === 'inline' ? 'Elige un día' : 'Día'}</label>
        <div className="tp-dias" role="group" aria-labelledby="tp-dia-l">
          {dias.map((f) => {
            const libres = horasDe(f).length;
            return (
              <button key={f} type="button" className="tp-opcion" aria-pressed={dia === f} disabled={!libres} onClick={() => { setDia(f); setHora(''); elegido('dia'); }}>
                {ETIQUETA_DIA(f, esc.hoy)}
                <small>{libres ? fechaCorta(f).split(' ').slice(1).join(' ') : 'Lleno'}</small>
              </button>
            );
          })}
        </div>
      </div>
      {marca('hora')}
      <div className="tp-campo">
        {presentacion === 'inline' && <span className="tp-luxury-reserva-real__paso">{esc.pideProfesional ? '04' : '03'} / HORA</span>}
        <label id="tp-hora-l">{presentacion === 'inline' ? 'Escoge tu horario' : 'Hora'}</label>
        {horas.length > HORAS_SIN_SELECTOR ? (
          // Muchas horas: por franjas, como los meses de un calendario (key: vuelve a empezar al cambiar de día).
          <ElegirHora key={dia} horas={horas} valor={hora} alElegir={(x) => { setHora(x); elegido('hora'); }} etiqueta="tp-hora-l" />
        ) : horas.length ? (
          <div className="tp-horas" role="group" aria-labelledby="tp-hora-l">
            {horas.map((h) => (
              <button key={h.inicio} type="button" className="tp-opcion" aria-pressed={hora === h.inicio} onClick={() => { setHora(h.inicio); elegido('hora'); }}>
                {h.hora}
              </button>
            ))}
          </div>
        ) : (
          <p className="tp-vacio">No quedan horas este día{sedeElegida ? ` en ${sedeElegida.nombre}` : ''}. Prueba otro{eligeSede ? ' día u otra sede' : ''}.</p>
        )}
      </div>
      </>}
      {inicio && (
        <>
          {marca('datos')}
          <CamposCliente
            d={cliente}
            errores={errores}
            alCambiar={(k, val) => { setCliente((c) => ({ ...c, [k]: val })); setErrores((e) => ({ ...e, [k]: undefined })); }}
          />
          {marca('separar')}
          <ResumenCita item={item} esc={esc} inicio={inicio} profesional={profesional} esBarberia={esBarberia} sede={sede} google={googleToken} />
          {fallo && <p className="tp-aviso" role="alert">{fallo}</p>}
          <button type="button" className="tp-boton" disabled={enviando} onClick={() => void confirmar()}>
            {enviando ? 'Separando…' : 'Separar mi cita'}
          </button>
          <p className="tp-nota">{notaAntes}</p>
        </>
      )}
      {!inicio && fallo && <p className="tp-aviso" role="alert">{fallo}</p>}
    </Detalle>
  );
}

function Inscribir({ item, slug, persona, alTerminar }: { item: Item; slug: string; persona: string; alTerminar: (h: Hecho) => void }) {
  const { cliente, setCliente, recordar } = useCliente();
  const [grupo, setGrupo] = useState(item.grupos.find((g) => g.libres === null || g.libres > 0)?.id ?? '');
  const [llenos, setLlenos] = useState<Set<string>>(new Set());
  const [beneficiario, setBeneficiario] = useState('');
  const [errores, setErrores] = useState<ErroresCliente>({});
  const [fallo, setFallo] = useState('');
  const { enviar, enviando } = useEnviar('/api/tu-pagina/publico/reserva');
  const g = item.grupos.find((x) => x.id === grupo);

  async function confirmar() {
    const e = validarCliente(cliente);
    setErrores(e);
    setFallo('');
    if (Object.keys(e).length || !g) return;
    const j = await enviar({ slug, item: item.id, grupo: g.id, nombre: cliente.nombre, telefono: cliente.telefono, beneficiario, web: '' });
    if (j.status === 'ok' && typeof j.codigo === 'string') {
      recordar(cliente);
      alTerminar({
        titulo: '¡Tu cupo está separado!',
        codigo: j.codigo,
        pidio: { servicio: item.nombre, precio: item.precio },
        mensaje: mensajeReserva(j.codigo, {
          servicio: item.nombre,
          precio: item.precio,
          grupo: g.etiqueta === g.cuando ? g.cuando : `${g.etiqueta} (${g.cuando})`,
          beneficiario,
          nombre: cliente.nombre,
          esGrupo: true,
        }),
      });
      return;
    }
    if (j.status === 'lleno') {
      setLlenos((s) => new Set(s).add(g.id));
      setGrupo('');
    }
    if (j.errores) setErrores(j.errores as ErroresCliente);
    setFallo(MENSAJE_FALLO[String(j.status)] ?? (j.status === 'sin_red' ? 'Sin conexión. Revisa tu internet.' : 'No pudimos separar tu cupo. Inténtalo otra vez.'));
  }

  return (
    <Detalle item={item}>
      <div className="tp-campo">
        <label id="tp-grupo-l">Elige tu horario</label>
        <div className="tp-grupos" role="group" aria-labelledby="tp-grupo-l">
          {item.grupos.map((x) => {
            const lleno = llenos.has(x.id) || (x.libres !== null && x.libres <= 0);
            return (
              <button key={x.id} type="button" className="tp-grupo" aria-pressed={grupo === x.id} disabled={lleno} onClick={() => setGrupo(x.id)}>
                <span>
                  <b>{x.etiqueta}</b>
                  {x.etiqueta !== x.cuando && <small>{x.cuando}</small>}
                </span>
                <em className={lleno ? 'lleno' : x.libres !== null && x.libres <= 3 ? 'pocos' : ''}>
                  {lleno ? 'Lleno' : x.libres === null ? 'Hay cupos' : `Quedan ${x.libres}`}
                </em>
              </button>
            );
          })}
        </div>
      </div>
      {g && (
        <>
          <CamposCliente
            d={cliente}
            errores={errores}
            alCambiar={(k, val) => { setCliente((c) => ({ ...c, [k]: val })); setErrores((e) => ({ ...e, [k]: undefined })); }}
            extra={
              <div className="tp-campo">
                <label htmlFor="tp-alumno">Nombre del {persona} <small>(si no eres tú)</small></label>
                <input id="tp-alumno" value={beneficiario} maxLength={80} onChange={(e) => setBeneficiario(e.target.value)} />
              </div>
            }
          />
          {fallo && <p className="tp-aviso" role="alert">{fallo}</p>}
          <button type="button" className="tp-boton" disabled={enviando} onClick={() => void confirmar()}>
            {enviando ? 'Separando…' : 'Separar mi cupo'}
          </button>
        </>
      )}
      {!g && fallo && <p className="tp-aviso" role="alert">{fallo}</p>}
    </Detalle>
  );
}

function Carrito({ lineas, porId, esc, slug, alCambiar, alTerminar, nombreNegocio, apariencia, pedidoGastronomico, demoPedido }: {
  lineas: EnCarrito[];
  porId: Map<string, Item>;
  esc: Datos;
  slug: string;
  alCambiar: (c: EnCarrito[]) => void;
  alTerminar: (h: Hecho) => void;
  nombreNegocio: string;
  apariencia?: AparienciaPagina;
  pedidoGastronomico: boolean;
  demoPedido: boolean;
}) {
  const { cliente, setCliente, recordar } = useCliente();
  const conDelivery = esc.entrega !== 'pickup';
  const conRecojo = esc.entrega !== 'delivery';
  const [entrega, setEntrega] = useState<'recojo' | 'delivery'>(conDelivery ? 'delivery' : 'recojo');
  const [direccion, setDireccion] = useState('');
  const [referencia, setReferencia] = useState('');
  const [metodoPago, setMetodoPago] = useState('');
  const [nota, setNota] = useState('');
  const [ubicacion, setUbicacion] = useState('');
  const pideMetodoPago = apariencia?.pedirMetodoPago ?? pedidoGastronomico;
  const pideNota = apariencia?.pedirNotaPedido ?? pedidoGastronomico;
  const pideUbicacion = apariencia?.pedirUbicacion ?? pedidoGastronomico;
  const [errores, setErrores] = useState<ErroresCliente>({});
  const [fallo, setFallo] = useState('');
  const guiar = useGuiaEjemplo();
  const { enviar, enviando } = useEnviar('/api/tu-pagina/publico/pedido');

  const detalle = lineas.map((l) => {
    const i = porId.get(l.item)!;
    const o = i.opciones.find((x) => x.id === l.opcion);
    const quedan = i.opciones.length ? o?.quedan ?? 0 : i.quedan;
    return { ...l, i, opcion: o?.etiqueta ?? '', max: quedan === null ? 99 : quedan };
  });
  const total = detalle.reduce((s, d) => s + (d.i.precio ?? 0) * d.cantidad, 0);
  // Cómo cobra este negocio (dominio/cobroPedidos.ts): se avisa antes de pedir, no después.
  const cobro = esc.cobro ?? CONTRA_ENTREGA;
  const avisoPago = avisoAlPedir(cobro, total);
  const metodos = metodosAlPedir(cobro, METODOS_PAGO);

  const cambiar = (k: number, cantidad: number) =>
    alCambiar(cantidad <= 0 ? lineas.filter((_, j) => j !== k) : lineas.map((l, j) => (j === k ? { ...l, cantidad } : l)));

  function guiarDatos() {
    if (pideMetodoPago && !metodoPago) guiar('tp-pago');
    else {
      const pendientes = validarCliente({ ...cliente, conDelivery: false });
      guiar(pendientes.nombre ? 'tp-nombre' : pendientes.telefono ? 'tp-tel' : 'pedido-demo-confirmar');
    }
  }

  function elegirEntrega(tipo: typeof entrega) {
    setEntrega(tipo);
    if (demoPedido && tipo === 'delivery') guiar('tp-dir');
    if (demoPedido && tipo === 'recojo') guiarDatos();
  }

  function continuarEntrega() {
    const { direccion: error } = validarCliente({ ...cliente, direccion, conDelivery: entrega === 'delivery' });
    setErrores((actual) => ({ ...actual, direccion: error }));
    if (error) guiar('tp-dir');
    else guiarDatos();
  }

  const pedidoConfirmado = (codigo: string, guardadas: LineaPedido[], importe: number, pago?: Hecho['pago']) => {
    recordar(cliente);
    alTerminar({
      titulo: demoPedido ? 'Así llegaría tu pedido' : pago ? 'Pedido recibido, falta el pago' : '¡Pedido recibido!',
      codigo,
      demo: demoPedido,
      pago,
      mensaje: mensajePedido(codigo, {
        pagarAntes: pago?.monto ?? 0,
        lineas: guardadas.map((x) => ({ ...x, precio: Number(x.precio), cantidad: Number(x.cantidad) })),
        total: importe,
        entrega, direccion, referencia,
        nombre: cliente.nombre, telefono: cliente.telefono,
        negocio: nombreNegocio,
        enlace: window.location.href.split('?')[0],
        metodoPago: pideMetodoPago ? metodoPago : '',
        nota: pideNota ? nota : '',
        ubicacion: entrega === 'delivery' && pideUbicacion ? ubicacion.trim() : '',
      }, { detallado: pedidoGastronomico || Boolean(apariencia?.mensajePedidoIntro?.trim()) || pideMetodoPago || pideNota || pideUbicacion, introduccion: apariencia?.mensajePedidoIntro }),
    });
  };

  async function pedir() {
    const e = validarCliente({ ...cliente, direccion, conDelivery: entrega === 'delivery' });
    setErrores(e);
    setFallo('');
    if (Object.keys(e).length) {
      if (demoPedido) guiar(e.direccion ? 'tp-dir' : e.nombre ? 'tp-nombre' : 'tp-tel');
      return;
    }
    if (pideMetodoPago && !metodoPago) {
      setFallo('Elige cómo pagarás para completar el pedido.');
      if (demoPedido) guiar('tp-pago');
      return;
    }
    if (entrega === 'delivery' && pideUbicacion && ubicacion.trim() && !esEnlaceMaps(ubicacion.trim())) {
      setFallo('Pega un enlace válido de Google Maps o deja la ubicación vacía.');
      if (demoPedido) guiar('tp-ubicacion');
      return;
    }
    if (demoPedido) {
      const antes = aPagarAntes(cobro, total);
      pedidoConfirmado('PED-EJEMPLO', detalle.map((d) => ({ nombre: d.i.nombre, opcion: d.opcion, precio: d.i.precio ?? 0, cantidad: d.cantidad })), total, antes > 0 ? { monto: antes, metodos: [] } : undefined);
      return;
    }
    const j = await enviar({
      slug,
      nombre: cliente.nombre,
      telefono: cliente.telefono,
      entrega,
      direccion,
      referencia,
      nota: pideNota ? nota : '',
      ubicacion: entrega === 'delivery' && pideUbicacion ? ubicacion.trim() : '',
      ...(pideMetodoPago && metodoPago ? { pagaraCon: metodoPago } : {}),
      lineas: lineas.map((l) => ({ item: l.item, opcion: l.opcion, cantidad: l.cantidad })),
      web: '',
    });
    if (j.status === 'ok' && typeof j.codigo === 'string') {
      const guardadas = (Array.isArray(j.lineas) ? j.lineas : []) as LineaPedido[];
      // Lo que manda es el monto guardado en el pedido (sql/0020), no la cuenta de esta pantalla.
      const p = j.pago as { pagar?: number; metodos?: { tipo: string; numero: string; titular: string }[] } | undefined;
      pedidoConfirmado(j.codigo, guardadas, Number(j.total ?? total), Number(p?.pagar) > 0 ? { monto: Number(p?.pagar), metodos: Array.isArray(p?.metodos) ? p.metodos : [] } : undefined);
      return;
    }
    if (j.errores) setErrores(j.errores as ErroresCliente);
    setFallo(
      j.status === 'sin_stock'
        ? `De «${String(j.producto)}» solo ${Number(j.quedan) === 1 ? 'queda 1' : `quedan ${Number(j.quedan)}`}. Ajusta la cantidad.`
        : j.status === 'falta_opcion'
          ? `Elige la opción de «${String(j.producto)}».`
          : MENSAJE_FALLO[String(j.status)] ?? (j.status === 'sin_red' ? 'Sin conexión. Revisa tu internet.' : 'No pudimos guardar tu pedido. Inténtalo otra vez.'),
    );
  }

  if (!detalle.length) return <p className="tp-vacio">Tu pedido está vacío.</p>;

  return (
    <div className="tp-ficha">
      <h2 className="tp-ficha__nombre">Tu pedido</h2>
      <ul className="tp-lineas">
        {detalle.map((d, k) => (
          <li key={`${d.item}|${d.opcion}`}>
            <span className="tp-lineas__foto" style={d.i.fotos[0] ? { backgroundImage: `url("${d.i.fotos[0]}")` } : undefined} aria-hidden="true" />
            <span className="tp-lineas__texto">
              <b>{d.i.nombre}</b>
              {d.opcion && <small>{d.opcion}</small>}
              <small>{soles(d.i.precio === null ? null : d.i.precio * d.cantidad)}</small>
            </span>
            <span className="tp-lineas__cant">
              <button type="button" aria-label="Uno menos" onClick={() => cambiar(k, d.cantidad - 1)}>{d.cantidad === 1 ? <Trash2 size={16} /> : <Minus size={16} />}</button>
              <output>{d.cantidad}</output>
              <button type="button" aria-label="Uno más" disabled={d.cantidad >= d.max} onClick={() => cambiar(k, d.cantidad + 1)}><Plus size={16} /></button>
            </span>
          </li>
        ))}
      </ul>
      <p className="tp-total"><span>Total</span><b>{soles(total)}</b></p>

      <section className="tp-bloque">
        <h2>Entrega</h2>
        {conDelivery && conRecojo && (
          <div className="tp-opciones" role="group" aria-label="Entrega">
            <button type="button" className="tp-opcion" aria-pressed={entrega === 'delivery'} onClick={() => elegirEntrega('delivery')}>Delivery</button>
            <button type="button" className="tp-opcion" aria-pressed={entrega === 'recojo'} onClick={() => elegirEntrega('recojo')}>Recojo en tienda</button>
          </div>
        )}
        {entrega === 'delivery' ? (
          <>
            <div className={`tp-campo${errores.direccion ? ' tp-campo--error' : ''}`} style={{ marginTop: 12 }}>
              <label htmlFor="tp-dir">Dirección</label>
              <input id="tp-dir" value={direccion} autoComplete="street-address" maxLength={200} placeholder="Av. Primavera 123, Surco" onChange={(e) => { setDireccion(e.target.value); setErrores((x) => ({ ...x, direccion: undefined })); }} />
              {errores.direccion && <span className="tp-error">{errores.direccion}</span>}
            </div>
            <div className="tp-campo">
              <label htmlFor="tp-ref">Referencia <small>(opcional)</small></label>
              <input id="tp-ref" value={referencia} maxLength={200} placeholder="Frente al parque" onChange={(e) => setReferencia(e.target.value)} />
            </div>
          </>
        ) : (
          <p className="tp-nota" style={{ textAlign: 'left' }}>{esc.direccion ? `Lo recoges en: ${esc.direccion}` : 'Te diremos dónde recogerlo.'}</p>
        )}
        {demoPedido && entrega === 'delivery' && <button type="button" className="tp-boton tp-boton--suave" onClick={continuarEntrega}>Continuar a tus datos</button>}
      </section>

      {(pideMetodoPago || pideNota || (pideUbicacion && entrega === 'delivery')) && <section className="tp-bloque">
        <h2>Detalles para el negocio</h2>
        {pideMetodoPago && <div className="tp-campo"><label htmlFor="tp-pago">¿Cómo pagarás?</label><select id="tp-pago" value={metodoPago} onChange={(e) => { setMetodoPago(e.target.value); setFallo(''); }}><option value="">Elige una opción</option>{metodos.map((m) => <option key={m}>{m}</option>)}</select></div>}
        {pideUbicacion && entrega === 'delivery' && <div className="tp-campo"><label htmlFor="tp-ubicacion">Enlace de Google Maps <small>(opcional)</small></label><input id="tp-ubicacion" type="url" value={ubicacion} maxLength={300} placeholder="https://maps.google.com/?q=…" onChange={(e) => setUbicacion(e.target.value)} /></div>}
        {pideNota && <div className="tp-campo"><label htmlFor="tp-nota-pedido">Nota para el pedido <small>(opcional)</small></label><textarea id="tp-nota-pedido" value={nota} maxLength={300} placeholder="Ej. Sin cebolla" onChange={(e) => setNota(e.target.value)} /></div>}
        <p className="tp-nota" style={{ textAlign: 'left' }}>Estos detalles quedan guardados con tu pedido.</p>
      </section>}

      <CamposCliente d={cliente} errores={errores} alCambiar={(k, val) => { setCliente((c) => ({ ...c, [k]: val })); setErrores((e) => ({ ...e, [k]: undefined })); }} />
      {avisoPago && <p className="tp-nota tp-nota--pago">{avisoPago}</p>}
      {fallo && <p className="tp-aviso" role="alert">{fallo}</p>}
      <button type="button" className="tp-boton" id={demoPedido ? 'pedido-demo-confirmar' : undefined} disabled={enviando} onClick={() => void pedir()}>
        {enviando ? 'Guardando…' : `${demoPedido ? 'Simular pedido' : 'Hacer pedido'} · ${soles(total)}`}
      </button>
      <p className="tp-nota">{demoPedido ? 'Esta muestra no guarda pedidos ni abre WhatsApp.' : 'Guardamos tu pedido y después podrás enviar el resumen por WhatsApp.'}</p>
    </div>
  );
}
