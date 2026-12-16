import type { Metadata } from 'next';
import LuxuryReservaEjemplo from '@/modules/tu-pagina/publico/LuxuryReservaEjemplo';
import { BARBEROS_EJEMPLO, CONTACTO_BARBERIA_EJEMPLO, SERVICIOS_BARBERIA } from '@/modules/tu-pagina/dominio/barberia-ejemplo';
import '@/modules/tu-pagina/estilos/publica.css';

type Props = { searchParams?: { servicio?: string; barbero?: string; negocio?: string; portada?: string } };

function datosNegocio(searchParams: Props['searchParams']) {
  const the247 = process.env.NODE_ENV === 'development' && searchParams?.negocio === 'the247';
  const params = new URLSearchParams();
  if (the247) params.set('negocio', 'the247');
  if (searchParams?.portada === 'horizontal') params.set('portada', 'horizontal');
  return {
    titulo: the247 ? 'The 24/7 Barber Shop' : 'Atelier Norte',
    ubicacion: CONTACTO_BARBERIA_EJEMPLO[the247 ? 'the247' : 'atelier'].ubicacion,
    portadaHref: '/ejemplos/barberia' + (params.size ? `?${params}` : ''),
  };
}

export function generateMetadata({ searchParams }: Props): Metadata {
  return { title: `Reserva de ejemplo · ${datosNegocio(searchParams).titulo} | Vendemia` };
}

export default function ReservaEjemplo({ searchParams }: Props) {
  const indice = Number(searchParams?.servicio);
  const barbero = Number(searchParams?.barbero);
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return <LuxuryReservaEjemplo hoy={hoy} negocio={datosNegocio(searchParams)}
    inicial={Number.isInteger(indice) && indice >= 0 && indice < SERVICIOS_BARBERIA.length ? indice : 0}
    barberoInicial={Number.isInteger(barbero) && barbero >= -1 && barbero < BARBEROS_EJEMPLO.length ? barbero : null} />;
}
