'use client';

import { useEffect, useRef } from 'react';
import { ArrowDown, ArrowRight, CalendarDays, ChevronLeft, ChevronRight, MapPin, MessageCircle } from 'lucide-react';
import { FOTOS_SERVICIOS_LUXURY } from '@/modules/tu-pagina/dominio/fotos';
import type { ContactoBarberiaEjemplo } from '@/modules/tu-pagina/dominio/barberia-ejemplo';
import EnlacesContactoBarberiaEjemplo from './EnlacesContactoBarberiaEjemplo';
import FotoPortada from './FotoPortada';

const PORTADA_LUXURY = '/assets/luxury-ejemplo/portada.webp';

type ServicioDestacado = { nombre: string; descripcion?: string; precio?: string; foto?: string };

type Props = {
  titulo: string;
  frase?: string;
  etiqueta?: string;
  logo?: string;
  portada?: string;
  portadaSecundaria?: string;
  segundoBanner?: boolean;
  portadaMovil?: string;
  vistaPortada?: 'vertical' | 'horizontal';
  servicio?: ServicioDestacado;
  inicioHref: string;
  reservarHref: string;
  catalogoDisponible: boolean;
  catalogoProductosDisponible?: boolean;
  contactoEjemplo?: ContactoBarberiaEjemplo;
  /** Página real (16-dic-2026): «Cómo llegar» (a «Nuestras sedes» con 2 o más, o al mapa de la
   *  única) y WhatsApp, con los datos del negocio. Lo arma Portada. */
  contacto?: ContactoPortada;
};

export type ContactoPortada = { llegar?: { href: string; detalle?: string }; whatsapp?: string };

export default function LuxuryPortada({ titulo, frase, etiqueta, logo, portada = PORTADA_LUXURY, portadaSecundaria, segundoBanner = true, portadaMovil, vistaPortada = 'vertical', servicio, inicioHref, reservarHref, catalogoDisponible, catalogoProductosDisponible = false, contactoEjemplo, contacto }: Props) {
  const zona = useRef<HTMLDivElement>(null);
  const ventana = useRef<HTMLDivElement>(null);
  const carril = useRef<HTMLDivElement>(null);
  const principal = useRef<HTMLHeadingElement>(null);
  const destacado = useRef<HTMLHeadingElement>(null);
  const horizontal = segundoBanner && vistaPortada === 'horizontal';

  useEffect(() => {
    const marco = zona.current;
    const fijo = ventana.current;
    const pista = carril.current;
    if (!horizontal || !marco || !fijo || !pista) return;

    const reducida = window.matchMedia('(prefers-reduced-motion: reduce)');
    let cuadro = 0;
    const actualizar = () => {
      cuadro = 0;
      if (reducida.matches) {
        pista.style.removeProperty('transform');
        return;
      }
      const alto = fijo.offsetHeight;
      const inicio = Math.min(0, window.innerHeight - alto);
      const recorrido = Math.max(1, marco.offsetHeight - alto);
      const avance = Math.max(0, Math.min(1, (inicio - marco.getBoundingClientRect().top) / recorrido));
      marco.style.setProperty('--tp-luxury-fijo-top', `${inicio}px`);
      pista.style.transform = `translate3d(${-avance * fijo.clientWidth}px, 0, 0)`;
    };
    function programar() {
      if (!cuadro) cuadro = requestAnimationFrame(actualizar);
    }

    const tamano = new ResizeObserver(programar);
    tamano.observe(fijo);
    actualizar();
    window.addEventListener('scroll', programar, { passive: true });
    window.addEventListener('resize', programar);
    reducida.addEventListener('change', programar);
    return () => {
      cancelAnimationFrame(cuadro);
      tamano.disconnect();
      window.removeEventListener('scroll', programar);
      window.removeEventListener('resize', programar);
      reducida.removeEventListener('change', programar);
    };
  }, [horizontal]);

  function mostrarBanner(siguiente: boolean) {
    const marco = zona.current;
    const fijo = ventana.current;
    const destino = (siguiente ? destacado : principal).current;
    if (!marco || !fijo || !destino) return;
    destino.focus({ preventScroll: true });
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      destino.scrollIntoView();
      return;
    }
    const inicio = Math.max(0, fijo.offsetHeight - window.innerHeight);
    const recorrido = marco.offsetHeight - fijo.offsetHeight;
    window.scrollTo({ top: window.scrollY + marco.getBoundingClientRect().top + inicio + (siguiente ? recorrido : 0), behavior: 'smooth' });
  }

  return <div className="tp-luxury-banners" data-orientacion={horizontal ? 'horizontal' : 'vertical'} ref={zona}>
    <div className="tp-luxury-banners__ventana" ref={ventana}>
    <div className="tp-luxury-banners__pista" ref={carril}>
    <section className={`tp-luxury-hero${portada === PORTADA_LUXURY ? ' tp-luxury-hero--foto-ejemplo' : ''}${portadaMovil ? ' tp-luxury-hero--con-movil' : ''}`} aria-label={`Bienvenidos a ${titulo}`}>
      <FotoPortada className="tp-luxury-hero__foto" src={portada} movil={portadaMovil} respaldo={PORTADA_LUXURY} prioritaria />
      <nav className="tp-luxury-nav" aria-label="Navegación de la página">
        <a className="tp-luxury-brand" href={inicioHref} aria-label={`${titulo}, inicio`}>
          {logo && <span className="tp-luxury-brand__logo" style={{ backgroundImage: `url("${logo}")` }} aria-hidden="true" />}
          <span>{titulo}</span>
        </a>
        {catalogoDisponible && <a className="tp-luxury-nav__enlace" href="#catalogo">Servicios</a>}
        {catalogoProductosDisponible && <a className="tp-luxury-nav__enlace" href="#catalogo-productos">Catálogo</a>}
        {horizontal && <button type="button" className="tp-luxury-hero__flecha" aria-label="Siguiente panel" onClick={() => mostrarBanner(true)}><ChevronRight size={23} aria-hidden="true" /></button>}
      </nav>
      <div className="tp-luxury-hero__contenido">
        {etiqueta && <span className="tp-luxury-hero__etiqueta">{etiqueta}</span>}
        <h1 tabIndex={-1} ref={principal}>{titulo}</h1>
        {frase && <p>{frase}</p>}
        <div className="tp-luxury-hero__acciones">
          <a className="tp-luxury-hero__cta" href={reservarHref}><CalendarDays size={21} aria-hidden="true" /> Reservar una cita</a>
          {catalogoDisponible && <a className="tp-luxury-hero__cta tp-luxury-hero__cta--secundario" href="#catalogo">Ver servicios <ArrowDown size={19} aria-hidden="true" /></a>}
        </div>
        {contactoEjemplo ? <EnlacesContactoBarberiaEjemplo contacto={contactoEjemplo} clase="tp-luxury-hero__contacto" />
          : contacto && (contacto.llegar || contacto.whatsapp) && <nav className="reserva-demo-enlaces tp-luxury-hero__contacto" aria-label="Ubicación y contacto">
            {contacto.llegar && <a href={contacto.llegar.href} {...(contacto.llegar.href.startsWith('http') ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
              <MapPin size={18} aria-hidden="true" /><span><strong>Cómo llegar</strong>{contacto.llegar.detalle && <small>{contacto.llegar.detalle}</small>}</span>
            </a>}
            {contacto.whatsapp && <a href={contacto.whatsapp} target="_blank" rel="noopener noreferrer">
              <MessageCircle size={18} aria-hidden="true" /><span><strong>WhatsApp</strong></span>
            </a>}
          </nav>}
      </div>
      {horizontal && <p className="tp-luxury-hero__guia"><ArrowDown size={16} aria-hidden="true" /> Desliza hacia abajo para explorar</p>}
    </section>
    {horizontal && <section className="tp-luxury-hero tp-luxury-hero--servicio" aria-labelledby="tp-luxury-destacado">
      <FotoPortada className="tp-luxury-hero__foto" src={portadaSecundaria || servicio?.foto || FOTOS_SERVICIOS_LUXURY.corte} respaldo={FOTOS_SERVICIOS_LUXURY.corte} />
      <button type="button" className="tp-luxury-hero__flecha" aria-label="Panel anterior" onClick={() => mostrarBanner(false)}><ChevronLeft size={23} aria-hidden="true" /></button>
      <div className="tp-luxury-hero__panel">
        {servicio && <span className="tp-luxury-hero__etiqueta">Servicio destacado</span>}
        <h2 id="tp-luxury-destacado" tabIndex={-1} ref={destacado}>{servicio?.nombre || titulo}</h2>
        {servicio?.descripcion && <p>{servicio.descripcion}</p>}
        {servicio?.precio && <strong className="tp-luxury-hero__precio">{servicio.precio}</strong>}
        <div className="tp-luxury-hero__acciones">
          <a className="tp-luxury-hero__cta" href={reservarHref}>Elegir horario <ArrowRight size={19} aria-hidden="true" /></a>
        </div>
      </div>
    </section>}
    </div>
    </div>
  </div>;
}
