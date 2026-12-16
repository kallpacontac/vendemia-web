import type { PaginaPublica } from '@/modules/tu-pagina/servidor/pagina';
import { esHex } from './apariencia';
import { esFotoPlantilla } from './fotos';
import { plantillaValida, tipoPagina, type TipoPagina } from './plantillas';

export type ParametrosVista = Record<string, string | undefined>;

/** Aplica la selección del panel únicamente a la vista previa. */
export function conVista(p: PaginaPublica, q?: ParametrosVista): PaginaPublica {
  if (q?.vista !== '1') return p;
  const tipo: TipoPagina = q.tipo === 'agenda' || q.tipo === 'tienda' || q.tipo === 'ambos' ? q.tipo : tipoPagina(p.secciones);
  const anterior = p.secciones.apariencia ?? {};
  return {
    ...p,
    portada_url: q.sp === '1' ? null : p.portada_url,
    color: esHex(q.color) ? q.color : p.color,
    plantilla: plantillaValida(q.plantilla) ? q.plantilla : p.plantilla,
    secciones: {
      ...p.secciones, catalogo: tipo !== 'agenda', reservar: tipo !== 'tienda',
      canchas: q.plantilla === 'canchas' && tipo !== 'tienda'
        ? { ...p.secciones.canchas, activo: true }
        : p.secciones.canchas,
      apariencia: {
        ...anterior,
        plantillaActiva: q.pa === '1',
        colorTienda: esHex(q.ct) ? q.ct : anterior.colorTienda,
        fondoAgenda: esHex(q.fa) ? q.fa : anterior.fondoAgenda,
        fondoTienda: esHex(q.ft) ? q.ft : anterior.fondoTienda,
        colorBanner: esHex(q.cb) ? q.cb : anterior.colorBanner,
        mostrarBanner: q.mb === '0' ? false : q.mb === '1' ? true : anterior.mostrarBanner,
        promocionTexto: q.promo === undefined ? anterior.promocionTexto : q.promo.slice(0, 100),
        promocionImagenUnas: q.upi === undefined ? anterior.promocionImagenUnas : q.upi.startsWith('https://') ? q.upi : undefined,
        mostrarWhatsapp: q.mw === '0' ? false : q.mw === '1' ? true : anterior.mostrarWhatsapp,
        mostrarHorario: q.mh === '0' ? false : q.mh === '1' ? true : anterior.mostrarHorario,
        catalogoLuxuryDestacado: q.lcd === '0' ? false : q.lcd === '1' ? true : anterior.catalogoLuxuryDestacado,
        segundoBannerLuxury: q.lsb === '0' ? false : q.lsb === '1' ? true : anterior.segundoBannerLuxury,
        vistaServiciosLuxury: q.vs === 'horizontal' ? 'horizontal' : q.vs === 'vertical' ? 'vertical' : anterior.vistaServiciosLuxury,
        vistaPortadaLuxury: q.vpl === 'horizontal' || q.vpl === 'vertical' ? q.vpl : anterior.vistaPortadaLuxury,
        mostrarMesero: q.lm === '0' ? false : q.lm === '1' ? true : anterior.mostrarMesero,
        mensajePedidoIntro: q.mpi === undefined ? anterior.mensajePedidoIntro : q.mpi.slice(0, 240),
        pedirMetodoPago: q.pmp === '0' ? false : q.pmp === '1' ? true : anterior.pedirMetodoPago,
        pedirNotaPedido: q.pnp === '0' ? false : q.pnp === '1' ? true : anterior.pedirNotaPedido,
        pedirUbicacion: q.pup === '0' ? false : q.pup === '1' ? true : anterior.pedirUbicacion,
        fotoPlantilla: q.fp === undefined ? anterior.fotoPlantilla : esFotoPlantilla(q.fp) ? q.fp : undefined,
        tituloSeccionUnas: q.ust === undefined ? anterior.tituloSeccionUnas : q.ust.slice(0, 90),
        textoSeccionUnas: q.ustx === undefined ? anterior.textoSeccionUnas : q.ustx.slice(0, 240),
        fotoDetalleUnas: q.usf === undefined ? anterior.fotoDetalleUnas : q.usf.startsWith('https://') ? q.usf : undefined,
        productosEnAgenda: q.pea === '0' ? false : q.pea === '1' ? true : anterior.productosEnAgenda,
        // Categorías ocultas: «co» con cada una codificada y separadas por comas; vacío = ninguna.
        categoriasOcultas: q.co === undefined ? anterior.categoriasOcultas : q.co.split(',').map((c) => { try { return decodeURIComponent(c); } catch { return ''; } }).filter(Boolean).slice(0, 60),
      },
    },
  };
}

/** Conserva solo los parámetros necesarios al abrir la reserva de una vista previa. */
export function consultaVista(q?: ParametrosVista): string {
  if (q?.vista !== '1') return '';
  const claves = ['vista', 'tipo', 'plantilla', 'pa', 'color', 'ct', 'fa', 'ft', 'cb', 'mb', 'promo', 'upi', 'mw', 'mh', 'lcd', 'lsb', 'vs', 'vpl', 'lm', 'mpi', 'pmp', 'pnp', 'pup', 'fp', 'sp', 'ust', 'ustx', 'usf', 'pea', 'co'];
  const parametros = new URLSearchParams();
  for (const clave of claves) if (q[clave] !== undefined) parametros.set(clave, q[clave]);
  return `?${parametros.toString()}`;
}
