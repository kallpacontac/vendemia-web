/**
 * tienda.vendemias.com/<negocio> · la portada (o agenda.*: es la misma).
 *
 * Cabecera, los atajos (reservar, envío, WhatsApp) y el escaparate: lo que el negocio
 * vende, reserva o inscribe, sacado de su catálogo del panel. El escaparate es
 * la única isla con JavaScript; lo demás llega en HTML.
 *
 * Cómo se ve lo decide la plantilla (dominio/plantillas.ts). Con `?vista=1` el
 * panel la pinta con otra plantilla o color SIN guardar nada: es su vista previa
 * (se sirve en el dominio principal para poder ir en un iframe; no se indexa).
 */
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CalendarDays, MessageCircle, Package } from 'lucide-react';
import Marco, { Cabecera } from '@/modules/tu-pagina/publico/Marco';
import Escaparate from '@/modules/tu-pagina/publico/Escaparate';
import CatalogoEjemplo from '@/modules/tu-pagina/publico/CatalogoEjemplo';
import LlamarMesero from '@/modules/tu-pagina/publico/LlamarMesero';
import { paginaDe } from '@/modules/tu-pagina/servidor/pagina';
import { escaparateDe } from '@/modules/tu-pagina/servidor/escaparate';
import { urlWhatsApp } from '@/modules/tu-pagina/dominio/envio';
import { urlMapa } from '@/modules/tu-pagina/dominio/adelantoCitas';
import { disposicionDe, pedidoGastronomicoDe, plantillaPorDefecto, plantillaValida, tipoPagina } from '@/modules/tu-pagina/dominio/plantillas';
import { esPlantillaEjemplo } from '@/modules/tu-pagina/dominio/ejemplo';
import { fotoDePlantilla } from '@/modules/tu-pagina/dominio/fotos';
import { conVista, consultaVista } from '@/modules/tu-pagina/dominio/vista';
import { FOTOS_SERVICIOS_LUXURY } from '@/modules/tu-pagina/dominio/fotos';
import { soles } from '@/modules/tu-pagina/dominio/tienda';
import { conCanchas } from '@/modules/tu-pagina/dominio/canchas';
import AgendaPortada from '@/modules/tu-pagina/publico/AgendaPortada';
import TurnosPortada from '@/modules/tu-pagina/publico/TurnosPortada';
import { fotoEnCirculo } from '@/modules/fideliza/dominio/encuadre';
import CanchasPortada from '@/modules/tu-pagina/publico/CanchasPortada';
import EstadoHorario from '@/modules/tu-pagina/publico/EstadoHorario';
import { CartaSoloVer } from '@/modules/tu-pagina/publico/CartaMesa';
import UnasPortada from '@/modules/tu-pagina/publico/UnasPortada';
import { tarjetaDe } from '@/modules/tu-pagina/servidor/tarjeta';
import VideosNegocio from '@/modules/tu-pagina/publico/VideosNegocio';
import SedesNegocio from '@/modules/tu-pagina/publico/SedesNegocio';
import { videosDe } from '@/modules/tu-pagina/dominio/apariencia';

type Props = { params: { slug: string }; searchParams?: Record<string, string | undefined> };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const p = await paginaDe(params.slug).catch(() => null);
  if (!p) return { title: 'Vendemia', robots: { index: false } };
  const foto = p.portada_url || fotoDePlantilla(p.secciones.apariencia ?? {}, tipoPagina(p.secciones), plantillaValida(p.plantilla) ? p.plantilla : undefined);
  return {
    title: p.titulo,
    description: p.frase || `Pide, reserva o escribe a ${p.titulo}`,
    openGraph: { title: p.titulo, description: p.frase || undefined, images: foto ? [foto] : undefined },
    ...(searchParams?.vista ? { robots: { index: false, follow: false } } : {}),
  };
}

export default async function Portada({ params, searchParams }: Props) {
  const guardada = await paginaDe(params.slug);
  if (!guardada) notFound();
  const p = conVista(guardada, searchParams);
  const tipo = tipoPagina(p.secciones);
  const plantilla = plantillaValida(p.plantilla) ? p.plantilla : plantillaPorDefecto(tipo);
  const esLuxury = plantilla === 'luxury' && p.secciones.apariencia?.plantillaActiva && p.secciones.reservar;
  const esTurnos = plantilla === 'turnos' && p.secciones.apariencia?.plantillaActiva && p.secciones.reservar;
  const conEscaparate = Boolean(p.secciones.catalogo || p.secciones.reservar);
  const [escTodo, tarjeta] = await Promise.all([
    conEscaparate ? escaparateDe(p.slug, p.secciones) : Promise.resolve(null),
    tarjetaDe(p),
  ]);
  // Con canchas, las canchas se reservan en la tabla de /reservar, no una a una aquí: en la
  // portada quedan los productos y grupos, y el atajo de reservar.
  const canchas = conCanchas(p.secciones);
  const esc = escTodo && canchas ? { ...escTodo, items: escTodo.items.filter((i) => i.tipo !== 'cita') } : escTodo;
  const hayItems = Boolean(esc && esc.items.length > 0);
  const hayProductos = Boolean(esc?.items.some((item) => item.tipo === 'producto'));
  const catalogoLuxuryDestacado = Boolean(esLuxury && p.secciones.catalogo && p.secciones.apariencia?.catalogoLuxuryDestacado && hayProductos);
  // En una página de solo Agenda los productos son para mirar (dominio/tienda.ts): no cambian la portada.
  const fotoDestacada = p.secciones.catalogo ? esc?.items.find((item) => item.tipo === 'producto' && item.fotos[0])?.fotos[0] : undefined;
  const primerServicio = esc?.items.find((item) => item.tipo !== 'producto');
  const servicioDestacado = primerServicio ? {
    nombre: primerServicio.nombre,
    descripcion: primerServicio.descripcion,
    precio: primerServicio.precio == null ? undefined : soles(primerServicio.precio),
    foto: primerServicio.fotos[0] || FOTOS_SERVICIOS_LUXURY.corte,
  } : { nombre: p.titulo, descripcion: p.frase, foto: FOTOS_SERVICIOS_LUXURY.corte };
  // La página propia de Vendemia enseña un catálogo completo mientras su catálogo real
  // esté vacío. Está rotulado como demo y no ofrece pedidos ni cobros reales.
  if (p.slug === 'vendemia' && !hayItems) {
    const ejemplo = esPlantillaEjemplo(searchParams?.plantilla) ? searchParams.plantilla : esPlantillaEjemplo(plantilla) ? plantilla : 'vitrina';
    return <CatalogoEjemplo plantilla={ejemplo} incrustado reclamosHref={p.secciones.reclamos && p.secciones.proveedor?.ruc ? `./${p.slug}/reclamaciones` : undefined} />;
  }
  const envioPrimero = !conEscaparate && Boolean(p.secciones.envios);
  const estadoHorario = escTodo && p.secciones.apariencia?.mostrarHorario !== false && <EstadoHorario horario={escTodo.agenda.horario} />;
  // Lo que se reserva tiene su atajo arriba y su enlace propio (/reservar): en un
  // salón es lo primero que se busca, no algo a lo que se llega bajando.
  const reservables = p.secciones.reservar ? (escTodo?.items ?? []).filter((i) => i.tipo !== 'producto') : [];
  const soloGrupos = reservables.length > 0 && reservables.every((i) => i.tipo === 'grupo');
  const reservaGrande = !envioPrimero && tipo !== 'tienda' && !esLuxury;
  // «En video», después del catálogo (secciones.apariencia.videos). Sin videos, nada.
  // «Nuestras sedes» (secciones.citas.sedes, con 2 o más), antes de los videos.
  // Portada Luxury (16-dic-2026, como en el ejemplo): «Cómo llegar» baja a «Nuestras sedes» si hay
  // 2 o más, o abre el mapa de la única; y WhatsApp, si el negocio lo enseña.
  const listaSedes = escTodo?.sedes ?? [];
  const contactoPortada = {
    llegar: listaSedes.length >= 2 ? { href: '#sedes', detalle: `Nuestras ${listaSedes.length} sedes` }
      : listaSedes[0]?.direccion ? { href: urlMapa(listaSedes[0]), detalle: listaSedes[0].direccion } : undefined,
    whatsapp: p.whatsapp && p.secciones.apariencia?.mostrarWhatsapp !== false
      ? urlWhatsApp(p.whatsapp, `Hola, ${p.titulo}. Quisiera consultar sobre las citas.`) : undefined,
  };
  const sedes = <SedesNegocio sedes={listaSedes} club={tarjeta?.nombre} reservarHref={p.secciones.reservar ? `./${p.slug}/reservar${consultaVista(searchParams)}` : undefined} />;
  const videos = <VideosNegocio videos={videosDe(p.secciones.apariencia)} titulo={p.secciones.apariencia?.tituloVideos?.trim() || `Así se vive ${p.titulo}`} />;

  // Las demos de agenda y la página del negocio comparten ahora la misma
  // composición: portada, servicios y el selector de horarios real.
  const agendaDisenada = p.secciones.apariencia?.plantillaActiva && tipo === 'agenda' && (plantilla === 'agenda' || plantilla === 'lista');
  if (plantilla === 'unas' && p.secciones.apariencia?.plantillaActiva && p.secciones.reservar) {
    return <Marco pagina={p} portada><UnasPortada pagina={p} esc={escTodo} tarjeta={tarjeta} reservarHref={`./${p.slug}/reservar${consultaVista(searchParams)}`} /></Marco>;
  }
  if (agendaDisenada) {
    const reservarHref = `./${p.slug}/reservar${consultaVista(searchParams)}`;
    return <Marco pagina={p} portada tarjeta={tarjeta}>
      <AgendaPortada pagina={p} editorial={plantilla === 'lista'} reservarHref={reservarHref} />
      <main className="tp-agenda-contenido">
        {estadoHorario}
        {esc && hayItems && <section className="tp-agenda-servicios" aria-label="Servicios disponibles">
          <div className="tp-agenda-seccion-titulo"><span>QUÉ OFRECEMOS</span><h2>Servicios para ti</h2><p>Conoce los detalles y elige el que necesitas.</p></div>
          <Escaparate esc={esc} slug={p.slug} whatsapp={p.whatsapp} puedePedir={false} puedeReservar disposicion="cuadricula" agendaEstilo={plantilla} agendaNombre={p.titulo} tarjeta={tarjeta} />
        </section>}
        {p.secciones.apariencia?.mostrarWhatsapp !== false && <a className="tp-agenda-contacto" href={urlWhatsApp(p.whatsapp, `Hola ${p.titulo}`)} rel="noopener"><MessageCircle size={20} aria-hidden="true" /><span><b>Escríbenos por WhatsApp</b><small>Te respondemos ahí</small></span><span aria-hidden="true">→</span></a>}
      </main>
    </Marco>;
  }

  const reservar = reservables.length > 0 && (
    <a className={`tp-accion${reservaGrande ? ' tp-accion--grande' : ''}`} href={`./${p.slug}/reservar`}>
      <span className="tp-accion__icono"><CalendarDays size={22} aria-hidden="true" /></span>
      <span className="tp-accion__texto">
        <b>{canchas ? 'Reservar una cancha' : soloGrupos ? 'Separar mi cupo' : 'Reservar una cita'}</b>
        <span>{canchas ? 'Mira los horarios libres y los precios' : soloGrupos ? 'Elige tu horario y separa tu lugar' : 'Elige el servicio, el día y la hora'}</span>
      </span>
    </a>
  );

  const envio = p.secciones.envios && (
    <a className={`tp-accion${envioPrimero ? ' tp-accion--grande' : ''}`} href={`./${p.slug}/envio`}>
      <span className="tp-accion__icono"><Package size={22} aria-hidden="true" /></span>
      <span className="tp-accion__texto">
        <b>Agendar un envío</b>
        <span>Dinos qué, a dónde y cuándo lo recogemos</span>
      </span>
    </a>
  );

  const catalogo = esc && hayItems && (
    <Escaparate
      esc={esc}
      tarjeta={tarjeta}
      slug={p.slug}
      whatsapp={p.whatsapp}
      disposicion={p.secciones.apariencia?.plantillaActiva ? disposicionDe(plantilla, tipo) : tipo === 'agenda' ? 'filas' : 'cuadricula'}
      puedePedir={Boolean(p.secciones.catalogo)}
      puedeReservar={Boolean(p.secciones.reservar)}
      plantillaLuxury={Boolean(esLuxury)}
      agendaEstilo={esTurnos ? 'lista' : undefined}
      agendaNombre={p.titulo}
      catalogoLuxuryDestacado={catalogoLuxuryDestacado}
      vistaServiciosLuxury={p.secciones.apariencia?.vistaServiciosLuxury}
      plantillaRestaurante={Boolean(plantilla === 'restaurante' && p.secciones.apariencia?.plantillaActiva)}
      pedidoGastronomico={Boolean(p.secciones.apariencia?.plantillaActiva && pedidoGastronomicoDe(plantilla, tipo))}
      nombreNegocio={p.titulo}
      apariencia={p.secciones.apariencia}
    />
  );

  if (esTurnos) {
    const apariencia = p.secciones.apariencia ?? {};
    return <Marco pagina={p} portada tarjeta={tarjeta}>
      <TurnosPortada titulo={p.titulo} frase={p.frase} logo={fotoEnCirculo(p.logo_url) || undefined}
        portada={apariencia.mostrarBanner !== false ? p.portada_url || fotoDePlantilla(apariencia, tipo, plantilla) || undefined : undefined}
        reservarHref={reservables.length ? `./${p.slug}/reservar${consultaVista(searchParams)}` : undefined} conServicios={reservables.length > 0} />
      <main className="tp-turnos-contenido">
        {estadoHorario}
        {catalogo}
        {envio && <div className="tp-acciones">{envio}</div>}
        {sedes}
        {videos}
      </main>
    </Marco>;
  }

  if (canchas && plantilla === 'canchas' && p.secciones.apariencia?.plantillaActiva) return (
    <Marco pagina={p} portada tarjeta={tarjeta}>
      <CanchasPortada pagina={p} esc={escTodo}>{estadoHorario}{catalogo}</CanchasPortada>
    </Marco>
  );

  // Atención en mesa: desde aquí la carta es para mirar. Pedir y llamar al mozo son de quien
  // escanea el QR de su mesa (/<negocio>/mesa/<token>).
  if (plantilla === 'mesa' && p.secciones.apariencia?.plantillaActiva && p.secciones.catalogo) return (
    <Marco pagina={p} portada tarjeta={tarjeta}>
      <Cabecera pagina={p} fotoDestacada={fotoDestacada} servicioDestacado={servicioDestacado} catalogoDisponible={hayProductos} />
      <div className="tp-hoja">
        {estadoHorario}
        {reservar && <div className="tp-acciones">{reservar}</div>}
        {hayProductos && <CartaSoloVer items={esc!.items.filter((i) => i.tipo === 'producto')} ajustes={p.secciones.carta ?? {}} />}
        {p.secciones.apariencia?.mostrarWhatsapp !== false && <nav className="tp-acciones" aria-label="Contacto">
          <a className="tp-accion" href={urlWhatsApp(p.whatsapp, `Hola ${p.titulo}`)} rel="noopener">
            <span className="tp-accion__icono"><MessageCircle size={22} aria-hidden="true" /></span>
            <span className="tp-accion__texto"><b>Escríbenos por WhatsApp</b><span>Te respondemos ahí</span></span>
          </a>
        </nav>}
      </div>
    </Marco>
  );

  return (
    <Marco pagina={p} portada tarjeta={tarjeta}>
      <Cabecera pagina={p} fotoDestacada={fotoDestacada} servicioDestacado={servicioDestacado} catalogoDisponible={hayItems} catalogoProductosDisponible={catalogoLuxuryDestacado} vista={consultaVista(searchParams)} contacto={contactoPortada} />
      <div className="tp-hoja">
        {estadoHorario}
        {/* Enlaces relativos a propósito: valen igual en tienda o agenda (host/<negocio>) y en /tu-pagina/<negocio>. */}
        {envioPrimero && <div className="tp-acciones">{envio}</div>}
        {esLuxury && catalogo}
        {esLuxury && sedes}
        {esLuxury && videos}
        {reservaGrande && reservar && <div className="tp-acciones">{reservar}</div>}
        <nav className={`tp-acciones${hayItems || envioPrimero ? ' tp-acciones--fila' : ''}`} aria-label="Qué quieres hacer">
          {!reservaGrande && !esLuxury && reservar}
          {!envioPrimero && envio}
          {p.secciones.catalogo && p.secciones.apariencia?.mostrarMesero === true && <LlamarMesero negocio={p.titulo} whatsapp={p.whatsapp} />}
          {p.secciones.apariencia?.mostrarWhatsapp !== false && <a className="tp-accion" href={urlWhatsApp(p.whatsapp, `Hola ${p.titulo}`)} rel="noopener">
            <span className="tp-accion__icono"><MessageCircle size={22} aria-hidden="true" /></span>
            <span className="tp-accion__texto">
              <b>Escríbenos por WhatsApp</b>
              <span>Te respondemos ahí</span>
            </span>
          </a>}
        </nav>
        {!esLuxury && catalogo}
        {!esLuxury && sedes}
        {!esLuxury && videos}
      </div>
    </Marco>
  );
}
