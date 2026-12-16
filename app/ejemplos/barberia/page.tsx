import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import LuxuryPortada from '@/modules/tu-pagina/publico/LuxuryPortada';
import TurnosPortada from '@/modules/tu-pagina/publico/TurnosPortada';
import AnimacionesPlantilla from '@/modules/tu-pagina/publico/AnimacionesPlantilla';
import LuxuryCatalogoEjemplo from '@/modules/tu-pagina/publico/LuxuryCatalogoEjemplo';
import LuxuryServiciosEjemplo from '@/modules/tu-pagina/publico/LuxuryServiciosEjemplo';
import LuxuryEquipoEjemplo from '@/modules/tu-pagina/publico/LuxuryEquipoEjemplo';
import EjemplosNav from '@/modules/tu-pagina/publico/EjemplosNav';
import BotonWhatsApp from '@/modules/tu-pagina/publico/BotonWhatsApp';
import PromoPopup from '@/modules/tu-pagina/publico/PromoPopup';
import { CONTACTO_BARBERIA_EJEMPLO, SERVICIOS_BARBERIA } from '@/modules/tu-pagina/dominio/barberia-ejemplo';
import '@/modules/tu-pagina/estilos/publica.css';

type Props = { searchParams?: { tipo?: string; servicios?: string; portada?: string; diseno?: string; negocio?: string } };
const esVistaThe247 = (negocio?: string) => process.env.NODE_ENV === 'development' && negocio === 'the247';
const fotos247 = '/assets/the247';

export function generateMetadata({ searchParams }: Props): Metadata {
  const negocio = esVistaThe247(searchParams?.negocio) ? 'The 24/7 Barber Shop' : 'Atelier Norte';
  return {
    title: `${negocio} · ${searchParams?.diseno === 'turnos' ? 'Turnos' : 'Luxury'} | Vendemia`,
    description: 'Ejemplo de catálogo y agenda para una barbería.',
  };
}

export default function BarberiaLuxuryEjemplo({ searchParams }: Props) {
  const conProductos = searchParams?.tipo === 'ambos';
  const turnos = searchParams?.diseno === 'turnos';
  const vistaPortada = searchParams?.portada === 'horizontal' ? 'horizontal' : 'vertical';
  const vistaServicios = searchParams?.servicios === 'horizontal' ? 'horizontal' : 'vertical';
  const vistaThe247 = esVistaThe247(searchParams?.negocio);
  const turnosEjemplo = vistaThe247 ? '/ejemplos/barberia/turnos?negocio=the247' : '/ejemplos/barberia/turnos';
  if (turnos && !conProductos) redirect(turnosEjemplo);
  const titulo = vistaThe247 ? 'The 24/7 Barber Shop' : 'Atelier Norte';
  const frase = vistaThe247 ? 'Dos sedes en Jr. Huallaga, Iquitos. Separa tu cita en línea.' : 'El buen estilo empieza con tiempo para ti.';
  const portada = vistaThe247 ? `${fotos247}/portada.webp` : '/assets/luxury-ejemplo/portada.webp';
  const logo = vistaThe247 ? `${fotos247}/logo.webp` : undefined;
  const servicio = SERVICIOS_BARBERIA[0];
  const parametrosReserva = new URLSearchParams();
  if (vistaThe247) parametrosReserva.set('negocio', 'the247');
  if (vistaPortada === 'horizontal') parametrosReserva.set('portada', 'horizontal');
  function reservarEjemplo(indice?: number) {
    const params = new URLSearchParams(parametrosReserva);
    if (indice !== undefined) params.set('servicio', String(indice));
    return '/ejemplos/barberia/reservar' + (params.size ? `?${params}` : '');
  }
  return <div className="tp" data-diseno={conProductos ? 'ambos' : 'agenda'} data-plantilla={turnos ? 'turnos' : 'luxury'} style={{ '--tp-color': turnos && !vistaThe247 ? '#D5ECC0' : '#D0AB75', '--tp-tinta': '#171717' } as React.CSSProperties}>
    <AnimacionesPlantilla />
    {!vistaThe247 && <EjemplosNav actual="barberia" />}
    {turnos ? <TurnosPortada titulo={titulo} frase={frase} logo={logo}
      portada={portada} reservarHref={reservarEjemplo()} conServicios /> : <LuxuryPortada
      titulo={titulo}
      frase={frase}
      etiqueta={vistaThe247 ? 'TU ESTILO, A TODA HORA' : 'BARBERÍA · LIMA'}
      logo={logo}
      portada={portada}
      portadaMovil={vistaThe247 ? `${fotos247}/portada-movil.webp` : undefined}
      portadaSecundaria={vistaThe247 ? `${fotos247}/portada-2.webp` : undefined}
      servicio={{ ...servicio, nombre: vistaThe247 ? '24/7 Premium · Corte fade, mascarilla dorada y lavado de cabello' : servicio.nombre, precio: `S/ ${servicio.precio}` }}
      vistaPortada={vistaPortada}
      inicioHref={vistaThe247 ? `?negocio=the247&portada=${vistaPortada}` : `/ejemplos/barberia?portada=${vistaPortada}`}
      reservarHref={reservarEjemplo(0)}
      catalogoDisponible
      catalogoProductosDisponible={conProductos}
      contactoEjemplo={CONTACTO_BARBERIA_EJEMPLO[vistaThe247 ? 'the247' : 'atelier']}
    />}
    <main className={turnos ? 'tp-turnos-contenido' : 'tp-hoja'}>
      {!turnos && !vistaThe247 && <LuxuryEquipoEjemplo />}
      <LuxuryServiciosEjemplo vista={turnos ? 'filas' : vistaServicios} titulo={titulo} enlaceReserva={reservarEjemplo} />
      {conProductos && <LuxuryCatalogoEjemplo />}
    </main>
    {vistaThe247 && <nav aria-label="Variantes de la vista local" className="tp-acciones tp-acciones--fila tp-hoja">
      <a className="tp-accion" href="?negocio=the247" aria-current={!turnos && vistaPortada === 'vertical' ? 'page' : undefined}>Luxury vertical</a>
      <a className="tp-accion" href="?negocio=the247&portada=horizontal" aria-current={!turnos && vistaPortada === 'horizontal' ? 'page' : undefined}>Luxury horizontal</a>
      <a className="tp-accion" href={turnosEjemplo}>Turnos</a>
    </nav>}
    {vistaThe247 && <>
      <BotonWhatsApp negocio={titulo} numero={CONTACTO_BARBERIA_EJEMPLO.the247.whatsapp} />
      {!turnos && <PromoPopup
        slug="the247-vista-local"
        titulo="15 % en el primer corte al reservar en línea"
        texto="Elige tu barbero y horario. Promoción de ejemplo."
        imagen={`${fotos247}/invitacion.webp`}
        accion={{ href: reservarEjemplo(), etiqueta: 'Reservar ahora' }}
      />}
    </>}
    <p className="tp-pie">{vistaThe247 ? 'Vista local con servicios y horarios de ejemplo' : 'Ejemplo de plantilla'} · Hecho con <a href="https://vendemias.com/?utm_source=tu-pagina">Vendemia</a></p>
  </div>;
}
