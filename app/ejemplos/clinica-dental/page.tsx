import type { Metadata } from 'next';
import ClinicaDentalEjemplo from '@/modules/tu-pagina/publico/ClinicaDentalEjemplo';

export const metadata: Metadata = {
  title: 'Clínica Sonrisa Norte · Ejemplos de agenda | Vendemia',
  description: 'Dos plantillas de agenda y una vista de servicios para una clínica dental de ejemplo.',
};

export default function PaginaClinica({ searchParams }: { searchParams?: { diseno?: string; servicio?: string } }) {
  const diseno = searchParams?.diseno === 'editorial' || searchParams?.diseno === 'tienda' ? searchParams.diseno : 'clara';
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const servicio = Number(searchParams?.servicio);
  return <ClinicaDentalEjemplo diseno={diseno} hoy={hoy} servicioInicial={Number.isInteger(servicio) && servicio >= 0 && servicio <= 2 ? servicio : 0} />;
}
