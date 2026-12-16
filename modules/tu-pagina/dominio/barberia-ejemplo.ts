import { FOTOS_SERVICIOS_LUXURY } from './fotos';

export type ContactoBarberiaEjemplo = {
  ubicacion: string;
  direccionEjemplo?: boolean;
  whatsapp: string;
  mensajeWhatsapp: string;
};

export const CONTACTO_BARBERIA_EJEMPLO: Record<'the247' | 'atelier', ContactoBarberiaEjemplo> = {
  the247: {
    ubicacion: 'Jr. Huallaga 625, Iquitos',
    whatsapp: '51914440960',
    mensajeWhatsapp: 'Hola, The 24/7. Quisiera consultar sobre las citas.',
  },
  atelier: {
    ubicacion: 'Av. José Larco 345, Miraflores, Lima',
    direccionEjemplo: true,
    whatsapp: '51947144701',
    mensajeWhatsapp: 'Hola, Vendemia. Quisiera consultar sobre la demo de agenda.',
  },
};

export const SERVICIOS_BARBERIA = [
  { nombre: 'Corte de autor', descripcion: 'Un corte pensado para tu estilo, con acabado a detalle.', precio: 65, duracion: 45, foto: FOTOS_SERVICIOS_LUXURY.corte },
  { nombre: 'Perfilado de barba', descripcion: 'Diseño preciso, toalla tibia y cuidado de la piel.', precio: 45, duracion: 30, foto: FOTOS_SERVICIOS_LUXURY.barba },
  { nombre: 'Peinado de ocasión', descripcion: 'Textura, movimiento y un acabado hecho para durar.', precio: 75, duracion: 50, foto: FOTOS_SERVICIOS_LUXURY.peinado },
] as const;

export const HORAS_BARBERIA = [
  '09:00', '09:30', '10:00', '10:30', '11:00', '11:30',
  '12:00', '12:30', '13:00', '13:30', '14:00', '14:30',
  '15:00', '15:30', '16:00', '16:30', '17:00', '17:30',
  '18:00', '18:30', '19:00', '19:30', '20:00', '20:30',
] as const;

export function diasDeReservaEjemplo(hoy: string, cantidad: number) {
  const dias: Date[] = [];
  const fecha = new Date(`${hoy}T12:00:00Z`);
  while (dias.length < cantidad) {
    fecha.setUTCDate(fecha.getUTCDate() + 1);
    if (fecha.getUTCDay() !== 0) dias.push(new Date(fecha));
  }
  return dias;
}

/** Personas y fotografías ilustrativas: no representan empleados de Atelier Norte. */
export const BARBEROS_EJEMPLO = [
  { nombre: 'Andrés', especialidad: 'Cortes clásicos', foto: '/assets/barberos-fotos/12946033.jpg' },
  { nombre: 'Mateo', especialidad: 'Barba y precisión', foto: '/assets/barberos-fotos/18483774.jpg' },
  { nombre: 'Diego', especialidad: 'Estilo contemporáneo', foto: '/assets/barberos-fotos/20302333.jpg' },
] as const;

export const HORAS_POR_BARBERO: readonly (readonly string[])[] = [
  ['09:00', '10:30', '15:00', '18:30'],
  ['10:30', '12:00', '16:30', '19:00'],
  ['09:00', '12:00', '15:00', '16:30', '20:00'],
];
