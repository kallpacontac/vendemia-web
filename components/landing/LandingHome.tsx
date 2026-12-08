'use client';

import { useEffect, useRef, useState } from 'react';
import { CalendarCheck, Sparkles } from 'lucide-react';
import { siWhatsapp } from 'simple-icons';
import Navbar from '@/components/Navbar';
import BentoA from '@/components/sections/BentoA';
import Faq from '@/components/sections/Faq';
import FinalCta from '@/components/sections/FinalCta';
import Footer from '@/components/sections/Footer';
import { NAV_LINKS, whatsappLink } from '@/lib/content';
import ClientLogoMarquee from './ClientLogoMarquee';
import InteractiveChatDemo, { type BookingDemoScenario } from './InteractiveChatDemo';
import MiPaginaTeaser from './MiPaginaTeaser';
import ParticleBackground from './ParticleBackground';
import Pricing from './PricingDemo';
import SocialLogos from './SocialLogos';
import Wordmark from './Wordmark';
import './ambient.css';

const CONTACT = 'Pedir demo por WhatsApp';
const MESSAGE = 'Hola, quiero ver cómo Vendemia puede ayudar a mi negocio. ¿Podemos ver una demo?';
const links = NAV_LINKS.map((link) => link.href === '#bento-a' ? { ...link, href: '#demo' } : link);
const bookingScenarios = [
  {
    label: 'Barbería',
    nombre: 'Barbería El Corte',
    priceReply: 'El corte clásico cuesta S/35. Mañana tenemos espacio a las 5:00 p. m. con Diego.',
    availabilityReply: 'Mañana Diego tiene espacio a las 5:00 p. m. para un corte. ¿Te reservo ese horario?',
    booking: 'Sí, mañana a las 5.',
    confirmation: 'Alex, tu corte con Diego quedó reservado para mañana a las 5:00 p. m. Te enviaré un recordatorio por aquí.',
  },
  {
    label: 'Salón de belleza',
    nombre: 'Luna Estudio',
    priceReply: 'La manicura semipermanente cuesta S/55. Tengo un turno el viernes a las 4:00 p. m.',
    availabilityReply: 'El viernes tenemos un turno a las 4:00 p. m. para manicura semipermanente. ¿Te sirve?',
    booking: 'Sí, el viernes a las 4.',
    confirmation: 'Alex, te esperamos el viernes a las 4:00 p. m. para tu manicura semipermanente. Te enviaré un recordatorio.',
  },
  {
    label: 'Academia',
    nombre: 'Academia de Natación Horizonte',
    priceReply: 'La clase de prueba cuesta S/35. Hay cupo el sábado a las 9:00 a. m. en el grupo de adultos.',
    availabilityReply: 'El sábado a las 9:00 a. m. hay cupo en la clase de prueba de natación para adultos. ¿Quieres reservarlo?',
    booking: 'Sí, el sábado a las 9.',
    confirmation: 'Alex, tienes un cupo en la clase de prueba de adultos el sábado a las 9:00 a. m. Te enviaré un recordatorio.',
  },
] satisfies readonly BookingDemoScenario[];

export default function LandingHome() {
  const contactRow = useRef<HTMLDivElement>(null);
  const [showFloatingContact, setShowFloatingContact] = useState(false);

  useEffect(() => {
    const row = contactRow.current;
    if (!row) return;

    const observer = new IntersectionObserver(([entry]) => {
      setShowFloatingContact(entry.boundingClientRect.bottom <= 0);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="pb-[calc(70px+env(safe-area-inset-bottom))] md:pb-0">
      <Navbar wordmark={<Wordmark />} links={links} contactLabel="Pedir demo" contactMessage={MESSAGE} />

      <main>
        <section id="hero" className="relative isolate overflow-hidden bg-[var(--bg-850)]">
          <ParticleBackground />
          <div className="relative z-10 mx-auto w-full max-w-container px-6 pb-8 pt-[calc(var(--navbar-h)+40px)] text-center md:pb-10">
            <span className="inline-flex min-h-[34px] items-center justify-center gap-[7px] rounded-full border border-[var(--border-dark)] bg-[var(--surface-800)] px-4 text-badge text-[var(--text-mid)]">
              <Sparkles aria-hidden="true" size={14} className="shrink-0 text-[var(--orange-500)]" />
              Para salones, barberías y academias
            </span>
            <h1 className="mx-auto mt-6 max-w-hero text-[34px] font-semibold leading-[1.05] tracking-[-0.02em] sm:text-[40px] md:text-[48px] lg:text-h1">
              Atiende y agenda por WhatsApp
            </h1>
            <p className="mx-auto mt-6 max-w-[600px] text-body text-[var(--text-mid)]">
              Mia, tu vendedor digital, responde con tus precios, ofrece horarios libres y confirma citas mientras tú atiendes tu negocio.
            </p>

            <div ref={contactRow} className="mt-8 flex flex-col items-stretch gap-3 sm:flex-row sm:items-center sm:justify-center">
              <a {...whatsappLink(CONTACT, MESSAGE)} className="flex h-12 items-center justify-center gap-2 rounded-full bg-[var(--orange-cta)] px-6 text-[14px] font-semibold text-[var(--on-orange)] hover:bg-[var(--orange-cta-hover)] motion-safe:transition motion-safe:active:scale-[.96] md:h-10">
                <WhatsappMark />
                {CONTACT}
              </a>
              <a href="#demo" className="flex h-12 items-center justify-center rounded-full border border-[var(--border-dark)] px-6 text-[14px] font-medium transition-colors hover:bg-white/5 md:h-10">
                Ver cómo funciona
              </a>
            </div>
            <p className="mt-4 text-[13px] text-[var(--text-mid)]">Te mostramos Mia con un ejemplo de tu rubro.</p>

            <div className="mx-auto mt-8 grid max-w-[640px] gap-3 rounded-card border border-[var(--border-dark)] bg-[var(--surface-800)] p-4 text-left sm:grid-cols-[1.6fr_1fr] sm:items-center sm:gap-5 sm:p-5">
              <div className="space-y-2">
                <p className="ml-auto w-fit rounded-icon rounded-br-sm bg-[var(--surface-700)] px-3 py-2 text-[14px]">¿Tienen espacio mañana para un corte?</p>
                <p className="w-fit rounded-icon rounded-bl-sm bg-[var(--bg-cream)] px-3 py-2 text-[14px] text-[var(--text-dark)]">Sí, Diego tiene libre a las 5. ¿Te reservo?</p>
                <p className="ml-auto w-fit rounded-icon rounded-br-sm bg-[var(--surface-700)] px-3 py-2 text-[14px]">Sí, a las 5.</p>
              </div>
              <div className="flex items-center gap-3 border-t border-[var(--border-dark)] pt-3 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
                <CalendarCheck aria-hidden="true" size={24} className="shrink-0 text-[var(--orange-500)]" />
                <div>
                  <p className="text-[14px] font-semibold">Cita registrada en agenda</p>
                  <p className="mt-1 text-[13px] text-[var(--text-mid)]">Corte con Diego · 5:00 p. m.</p>
                  <p className="mt-1 text-[12px] text-[var(--text-mid)]">Ejemplo de reserva</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <ClientLogoMarquee />
        <InteractiveChatDemo bookingScenarios={bookingScenarios} />

        <div className="relative">
          <BentoA />
        </div>
        <MiPaginaTeaser
          title="Tu propia página para pedidos y reservas."
          description="Comparte tu catálogo o carta QR, recibe pedidos y deja que tus clientes elijan un horario. Con Fideliza, también puedes premiar sus visitas con una tarjeta digital de sellos."
        />
        <Pricing directContact />
        <Faq />
        <FinalCta contactLabel={CONTACT} contactMessage={MESSAGE} />
      </main>

      <Footer wordmark={<Wordmark />} socialLogos={<SocialLogos />} hidePaymentAssets compactBottom />

      {showFloatingContact && (
        <a
          {...whatsappLink('Contacto flotante de la landing', MESSAGE)}
          id="contacto-flotante"
          aria-label="Pedir demo por WhatsApp"
          title="Pedir demo por WhatsApp"
          className="fixed bottom-[calc(14px+env(safe-area-inset-bottom))] right-4 z-40 grid size-14 place-items-center rounded-full border border-black/10 bg-[var(--orange-cta)] text-[var(--on-orange)] shadow-lg hover:bg-[var(--orange-cta-hover)] motion-safe:transition motion-safe:active:scale-95 md:bottom-6 md:right-6"
        >
          <WhatsappMark size={27} />
        </a>
      )}
    </div>
  );
}

function WhatsappMark({ size = 18 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d={siWhatsapp.path} />
    </svg>
  );
}
