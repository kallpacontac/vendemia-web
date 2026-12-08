'use client';

import Image from 'next/image';
import { Pause, Play } from 'lucide-react';
import { useState } from 'react';
import { marqueeClass } from '@/lib/motion';
import './client-logo-marquee.css';

const clients = [
  { id: 'taco-chido', name: 'Taco Chido', file: 'taco-chido.webp', size: 150 },
  { id: 'the-247', name: 'The 24/7 Barber Shop', file: 'the-247.webp', size: 285 },
  { id: 'liberte', name: 'Agencia Liberté', file: 'liberte.webp', size: 145, location: 'Tucumán, Argentina' },
  { id: 'monkey', name: 'Monkey Barbershop', file: 'monkey.webp', size: 90, location: 'Tucumán, Argentina' },
  { id: 'fundexa', name: 'Fundexa', file: 'FUNDEXA-logo-completo-referencia.png', size: 183 },
  { id: 'kallpa', name: 'Academia de Natación Kallpa', file: 'kallpa.png', size: 80 },
] as const;

export default function ClientLogoMarquee() {
  const [paused, setPaused] = useState(false);
  const motion = marqueeClass('left', 54);

  return (
    <section id="clientes" aria-labelledby="negocios-vendemia" className="client-marquee bg-[var(--bg-850)] pb-10 pt-5 text-center md:pb-14">
      <div className="mx-auto mb-5 flex max-w-container items-center justify-center gap-3 px-6">
        <h2 id="negocios-vendemia" className="text-[19px] font-semibold leading-snug text-[var(--text-hi)] sm:text-[24px]">
          Algunos de los negocios que confían en Vendemia
        </h2>
        <button
          type="button"
          aria-label={paused ? 'Reanudar movimiento de logos' : 'Pausar movimiento de logos'}
          onClick={() => setPaused(!paused)}
          className="client-marquee__control inline-grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[var(--border-dark)] text-[var(--text-mid)] transition-colors hover:border-[var(--orange-500)] hover:text-white"
        >
          {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
        </button>
      </div>

      <svg aria-hidden="true" width="0" height="0" className="absolute" focusable="false">
        <defs>
          {/* Convierte el brillo del logo en opacidad de tinta crema. */}
          <filter id="vendemia-client-logo-ink" colorInterpolationFilters="sRGB">
            <feColorMatrix
              type="matrix"
              values="0 0 0 0 .96   0 0 0 0 .93   0 0 0 0 .88   1 0 0 0 0"
              result="ink"
            />
            <feComposite in="ink" in2="SourceAlpha" operator="in" />
          </filter>
        </defs>
      </svg>

      <div className="client-marquee__window marquee-mask">
        <div
          className={`${motion.className} client-marquee__track`}
          style={motion.style}
          data-paused={paused}
        >
          {[false, true].map((repeat) => (
            <ul key={String(repeat)} aria-hidden={repeat || undefined} className="client-marquee__list">
              {clients.map((client) => (
                <li key={client.id} className="client-marquee__item">
                  <div className={`client-marquee__mark client-marquee__mark--${client.id}`}>
                    <Image
                      src={`/assets/clientes/${client.file}`}
                      alt=""
                      fill
                      sizes={`${client.size}px`}
                    />
                  </div>
                  <p className="mt-3 text-[15px] font-semibold leading-snug text-[var(--text-hi)] sm:text-[16px]">{client.name}</p>
                  {'location' in client && <p className="mt-1 text-[13px] text-[var(--text-mid)]">{client.location}</p>}
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}
