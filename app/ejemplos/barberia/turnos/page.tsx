import type { Metadata } from 'next';
import TurnosReservaEjemplo from '@/modules/tu-pagina/publico/TurnosReservaEjemplo';
import { CONTACTO_BARBERIA_EJEMPLO } from '@/modules/tu-pagina/dominio/barberia-ejemplo';

type Props = { searchParams?: { negocio?: string } };

const esThe247 = (negocio?: string) => process.env.NODE_ENV === 'development' && negocio === 'the247';

export function generateMetadata({ searchParams }: Props): Metadata {
  const titulo = esThe247(searchParams?.negocio) ? 'The 24/7 Barber Shop' : 'Atelier Norte';
  return { title: `${titulo} · Reserva Turnos | Vendemia` };
}

export default function TurnosEjemplo({ searchParams }: Props) {
  const the247 = esThe247(searchParams?.negocio);
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const negocio = the247
    ? {
      titulo: 'The 24/7 Barber Shop',
      portada: '/assets/the247/portada.webp',
      portadaMovil: '/assets/the247/portada-movil.webp',
      logo: '/assets/the247/logo.webp',
    }
    : {
      titulo: 'Atelier Norte',
      portada: '/assets/luxury-ejemplo/portada.webp',
    };

  return <TurnosReservaEjemplo negocio={negocio} contacto={CONTACTO_BARBERIA_EJEMPLO[the247 ? 'the247' : 'atelier']}
    hoy={hoy} hrefEjemplos={the247 ? '/ejemplos/barberia?negocio=the247' : '/ejemplos/barberia'} />;
}
