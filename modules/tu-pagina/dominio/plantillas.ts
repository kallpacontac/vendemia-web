/** La función de la página y su diseño son elecciones independientes.
 * Los valores deben coincidir con el CHECK de tu_pagina.plantilla en Postgres. */
import type { BusinessMode } from '@/lib/supabase/types';

export type TipoPagina = 'agenda' | 'tienda' | 'ambos';
export type Disposicion = 'cuadricula' | 'filas' | 'carta';
export type PlantillaGuardada = 'agenda' | 'vitrina' | 'lista' | 'carta' | 'clases' | 'envios' | 'impulso' | 'luxury' | 'restaurante' | 'canchas' | 'mesa' | 'unas' | 'turnos';

const LUXURY: { id: PlantillaGuardada; nombre: string; describe: string } =
  { id: 'luxury', nombre: 'Luxury', describe: 'Fotografía editorial y servicios para salones y barberías.' };
const CANCHAS: { id: PlantillaGuardada; nombre: string; describe: string } =
  { id: 'canchas', nombre: 'Fútbol / canchas', describe: 'Modalidades, días y horarios listos para reservar.' };
const UNAS: { id: PlantillaGuardada; nombre: string; describe: string } =
  { id: 'unas', nombre: 'Estudio de uñas', describe: 'Fotografía elegante, servicios y reserva en línea.' };
const TURNOS: { id: PlantillaGuardada; nombre: string; describe: string } =
  { id: 'turnos', nombre: 'Turnos', describe: 'Portada compacta, reserva visible y servicios en lista.' };

export const PLANTILLAS: { id: PlantillaGuardada; nombre: string; describe: string }[] = [
  { id: 'vitrina', nombre: 'Minimalista', describe: 'Fotos grandes y tarjetas limpias.' },
  { id: 'lista', nombre: 'Editorial', describe: 'Productos fáciles de comparar.' },
  { id: 'carta', nombre: 'Clásico cálido', describe: 'Categorías y precios como una carta.' },
  { id: 'agenda', nombre: 'Nocturna', describe: 'Fondo oscuro y acentos luminosos.' },
  { id: 'impulso', nombre: 'Impulso', describe: 'Tienda deportiva con portada editorial y productos protagonistas.' },
  { id: 'restaurante', nombre: 'Carta visual', describe: 'Portada, categorías con fotos y platos listos para pedir.' },
  { id: 'mesa', nombre: 'Atención en mesa', describe: 'QR por mesa: carta, llamar al mozo y pedir la cuenta, sin cambiar tu sistema de comandas.' },
];

/** Diseños para negocios que atienden con cita. */
export const PLANTILLAS_AGENDA: { id: PlantillaGuardada; nombre: string; describe: string }[] = [
  { id: 'agenda', nombre: 'Agenda clara', describe: 'Tarjetas blancas, espacio y reservas fáciles de encontrar.' },
  { id: 'lista', nombre: 'Agenda editorial', describe: 'Servicios en lista y una presentación más fotográfica.' },
  CANCHAS,
  LUXURY,
  TURNOS,
  UNAS,
];

export const PLANTILLAS_AMBOS: { id: PlantillaGuardada; nombre: string; describe: string }[] = [...PLANTILLAS, CANCHAS, LUXURY, TURNOS, UNAS];

export const plantillaValida = (valor: unknown): valor is PlantillaGuardada =>
  valor === 'vitrina' || valor === 'lista' || valor === 'carta' ||
  valor === 'agenda' || valor === 'clases' || valor === 'envios' || valor === 'impulso' || valor === 'luxury' || valor === 'restaurante' || valor === 'canchas' || valor === 'mesa' || valor === 'unas' || valor === 'turnos';

export const EXPERIENCIAS: { id: TipoPagina; nombre: string; describe: string }[] = [
  { id: 'agenda', nombre: 'Agenda', describe: 'Reservas claras, con servicios, día y hora.' },
  { id: 'tienda', nombre: 'Tienda', describe: 'Fotos protagonistas y pedidos sencillos.' },
  { id: 'ambos', nombre: 'Agenda y tienda', describe: 'Reservas primero y productos en su propia sección.' },
];

export const tipoPagina = (secciones: { catalogo?: boolean; reservar?: boolean }): TipoPagina =>
  secciones.catalogo && secciones.reservar ? 'ambos' : secciones.reservar ? 'agenda' : 'tienda';

export const tipoPorDefecto = (modo: BusinessMode | null | undefined): TipoPagina =>
  modo === 'ecommerce' ? 'tienda' : 'agenda';

/** Sugerencia inicial; cambiar la función no sobrescribe un diseño elegido. */
export const plantillaPorDefecto = (tipo: TipoPagina): PlantillaGuardada =>
  tipo === 'agenda' ? 'agenda' : tipo === 'ambos' ? 'lista' : 'vitrina';

/** Recomienda un diseño sin imponerlo cuando el dueño ya eligió otro. */
export const esNegocioGastronomico = (nombre: string): boolean =>
  /restaur|pizzer|caf[eé]|panader|pasteler|baguette|bistr[oó]|hamburgues|comida|sabor|cocina/i.test(nombre);

export const plantillaSugerida = (tipo: TipoPagina, nombre: string): PlantillaGuardada => {
  if (tipo !== 'agenda' && esNegocioGastronomico(nombre)) return 'restaurante';
  if (tipo !== 'tienda' && /uñas|u[nñ]as|nail|manicur|pedicur/i.test(nombre)) return 'unas';
  if (tipo !== 'tienda' && /cancha|f[uú]tbol|fulbito|deporplaza/i.test(nombre)) return 'canchas';
  if (tipo !== 'tienda' && /barber|peluquer|sal[oó]n|estil|cabello|spa|beauty/i.test(nombre)) return 'luxury';
  return plantillaPorDefecto(tipo);
};

/** La carta nocturna de tienda usa el ejemplo de cafetería y el pedido gastronómico. */
export const pedidoGastronomicoDe = (plantilla: PlantillaGuardada, tipo: TipoPagina): boolean =>
  plantilla === 'restaurante' || (plantilla === 'agenda' && tipo === 'tienda');

export const disposicionDe = (plantilla: PlantillaGuardada, tipo: TipoPagina): Disposicion =>
  plantilla === 'carta' ? 'carta' : plantilla === 'lista' || plantilla === 'agenda' || plantilla === 'clases' || plantilla === 'turnos'
    ? 'filas' : plantilla === 'vitrina' || plantilla === 'impulso' || plantilla === 'luxury' || plantilla === 'restaurante' || plantilla === 'mesa' || plantilla === 'unas' ? 'cuadricula' : tipo === 'agenda' ? 'filas' : 'cuadricula';
