'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import gsap from 'gsap';
import { MessageSquare, ShieldCheck, CalendarCheck, BarChart3, Check, Clock, Info } from 'lucide-react';
import RevealHeading from '@/components/RevealHeading';
import { PRICING, RELATED, whatsappLink } from '@/lib/content';
import { registerGsap, prefersReducedMotion, DIRECTIONAL_CUBIC } from '@/lib/motion';
import { PLAN_SLUGS, planName } from './plan-flow';

/**
 * 8 · PRICING — dark (#000)
 *
 * Dos detalles que se pierden si no los miras de cerca:
 *  · Los botones del hero son píldoras (radius full, 40px). Estos son de 48px
 *    y radius 12. La distinción es deliberada: aquí no estás explorando,
 *    estás decidiendo.
 *  · La entrada NO sigue el orden de lectura. Va del CENTRO HACIA AFUERA: la
 *    tarjeta destacada primero, las laterales después y en paralelo.
 */

const ICONS = {
  chat: MessageSquare,
  shield: ShieldCheck,
  calendar: CalendarCheck,
  chart: BarChart3,
  check: Check,
} as const;

export default function Pricing({ startPath = '/empezar', directContact = false }: { startPath?: string; directContact?: boolean }) {
  const [currency, setCurrency] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const priceRefs = useRef<(HTMLSpanElement | null)[]>([]);

  // ── Entrada del centro hacia afuera ──────────────────────
  useEffect(() => {
    registerGsap();
    const el = root.current;
    if (!el) return;

    const ctx = gsap.context(() => {
      if (prefersReducedMotion()) {
        gsap.set('[data-plan]', { opacity: 1, y: 0 });
        return;
      }
      const cards = gsap.utils.toArray<HTMLElement>('[data-plan]');
      // orden: 1 (destacada) → 0 y 2 a la vez
      const order = [cards[1], cards[0], cards[2]].filter(Boolean);

      gsap.fromTo(
        order,
        { opacity: 0, y: 40 },
        {
          opacity: 1,
          y: 0,
          duration: 0.8,
          ease: DIRECTIONAL_CUBIC,
          stagger: 0.12,
          onStart: () => cards.forEach((c) => c.removeAttribute('data-reveal')),
          scrollTrigger: { trigger: el, start: 'top 80%', once: true },
        }
      );
    }, el);

    return () => ctx.revert();
  }, []);

  // ── Contador interpolado al cambiar de moneda ────────────
  const changeCurrency = (index: number) => {
    const from = PRICING.currencies[currency];
    const to = PRICING.currencies[index];
    setCurrency(index);

    if (prefersReducedMotion()) return;

    PRICING.plans.forEach((plan, i) => {
      const node = priceRefs.current[i];
      if (!node) return;
      const obj = { v: plan.price * from.rate };
      gsap.to(obj, {
        v: plan.price * to.rate,
        duration: 0.4,
        ease: 'power2.out',
        onUpdate: () => {
          node.textContent = `${to.symbol}${obj.v.toFixed(0)}`;
        },
      });
    });
  };

  const cur = PRICING.currencies[currency];

  return (
    <section id="pricing" className="cv-auto relative" style={{ background: 'var(--bg-900)' }}>
      <div className="mx-auto w-full max-w-container px-6 py-[64px] md:py-[120px]">
        {/* Toggle de moneda */}
        <div className="flex justify-center">
          <div
            className="flex h-[36px] items-center gap-1 rounded-full border p-1"
            style={{ borderColor: 'var(--border-dark)' }}
            role="group"
            aria-label="Moneda"
          >
            {PRICING.currencies.map((c, i) => (
              <button
                key={c.code}
                type="button"
                onClick={() => changeCurrency(i)}
                aria-pressed={currency === i}
                aria-label={`Mostrar precios en ${c.code}`}
                className="flex h-7 w-9 items-center justify-center rounded-full text-[14px] font-medium transition-colors duration-[250ms]"
                style={
                  currency === i
                    ? { background: 'var(--surface-700)', color: 'var(--text-hi)' }
                    : { color: 'var(--text-low)' }
                }
              >
                {c.symbol}
              </button>
            ))}
          </div>
        </div>

        <RevealHeading
          as="h2"
          text={PRICING.h2}
          className="mx-auto mt-8 max-w-[820px] text-center text-[32px] font-semibold leading-[1.08] tracking-[-0.02em] md:text-[40px] lg:text-h2"
        />

        {/* ⚠️ ESTE PÁRRAFO ESTABA ESCRITO EN content.ts Y NO SE PINTABA.
            Es donde se anula el riesgo —garantía, sin permanencia, sin costo de
            instalación— y en una sección de precios eso no es letra pequeña: es
            justo la objeción que frena el clic. Estaba redactado y el
            componente nunca lo leía, así que el lector veía tres cifras a
            secas. Lo mismo le pasaba a PRICING.footnote, aquí abajo. */}
        <p
          className="mx-auto mt-5 max-w-[620px] text-center text-body"
          style={{ color: 'var(--text-mid)' }}
        >
          {PRICING.subtitle}
        </p>

        <div ref={root} className={`mt-14 grid grid-cols-1 items-stretch gap-6 md:grid-cols-2 ${PRICING.plans.length === 2 ? 'mx-auto max-w-[880px]' : 'lg:grid-cols-3'}`}>
          {PRICING.plans.map((plan, i) => (
            <div
              key={plan.header}
              data-plan
              data-reveal="up"
              className={`relative flex flex-col rounded-card border p-7 ${
                plan.featured ? 'gradient-border lg:min-h-[486px]' : 'lg:min-h-[470px]'
              }`}
              style={{
                background: 'var(--surface-800)',
                borderColor: plan.featured ? 'transparent' : 'var(--border-dark)',
                boxShadow: plan.featured ? '0 0 80px -20px #FF4900' : undefined,
              }}
            >
              <p className="text-center text-[13px]" style={{ color: 'var(--text-mid)' }}>
                {plan.header}
              </p>

              {/* Precio de fundador: el de lista tachado encima, para que se lea el ahorro. */}
              {'listPrice' in plan && plan.listPrice && (
                <p className="mt-4 flex items-center justify-center gap-2 text-[13px]" style={{ color: 'var(--text-mid)' }}>
                  <s aria-label={`Precio normal ${cur.symbol}${(plan.listPrice * cur.rate).toFixed(0)}`}>
                    {cur.symbol}
                    {(plan.listPrice * cur.rate).toFixed(0)}
                  </s>
                  <span className="rounded-full border px-2 py-[2px] text-[12px] font-medium" style={{ borderColor: 'var(--orange-cta)', color: 'var(--text-hi)' }}>
                    {PRICING.etiquetaFundador}
                  </span>
                </p>
              )}
              <p className="mt-2 text-center">
                <span
                  ref={(n) => {
                    priceRefs.current[i] = n;
                  }}
                  className="text-[40px] font-semibold"
                >
                  {cur.symbol}
                  {(plan.price * cur.rate).toFixed(0)}
                </span>
                <span className="ml-1 text-[14px]" style={{ color: 'var(--text-mid)' }}>
                  {PRICING.period}
                </span>
              </p>

              <hr className="my-6 border-0 border-t" style={{ borderColor: 'var(--border-dark)' }} />

              {/* Desde Seller la lista empieza con "Todo lo de…": sin esa línea,
                  seis puntos por tarjeta parecen planes distintos y no
                  escalones, y el lector compara columnas enteras. */}
              {'incluye' in plan && plan.incluye && (
                <p className="mb-4 text-[13px] font-medium" style={{ color: 'var(--text-hi)' }}>
                  {plan.incluye}
                </p>
              )}

              <ul className="space-y-4 pb-6">
                {plan.specs.map((spec) => {
                  const Icon = ICONS[spec.icon as keyof typeof ICONS];
                  return (
                    <li key={spec.label} className="flex items-start gap-3 text-[14px] leading-[1.45]">
                      <Icon size={16} className="mt-[2px] shrink-0" style={{ color: 'var(--text-low)' }} />
                      <span style={{ color: 'var(--text-mid)' }}>{spec.label}</span>
                      {'tooltip' in spec && spec.tooltip && (
                        <span className="group relative mt-[3px] inline-flex shrink-0" tabIndex={0}>
                          <Info size={13} style={{ color: 'var(--text-low)' }} />
                          <span
                            role="tooltip"
                            className="pointer-events-none absolute bottom-full left-1/2 mb-2 w-[180px] -translate-x-1/2 rounded-icon border p-2 text-[12px] opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus:opacity-100"
                            style={{
                              background: 'var(--surface-700)',
                              borderColor: 'var(--border-dark)',
                              color: 'var(--text-mid)',
                            }}
                          >
                            {spec.tooltip}
                          </span>
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>

              {/* Lo que viene va aparte, más apagado y con su etiqueta: el
                  lector ve hacia dónde crece el plan sin confundirlo con lo
                  que recibe el primer día. */}
              {plan.pronto.length > 0 && (
                <div className="mb-8 rounded-icon border border-dashed p-4" style={{ borderColor: 'var(--border-dark)' }}>
                  <p className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.08em]" style={{ color: 'var(--text-mid)' }}>
                    <Clock size={13} aria-hidden="true" />
                    {PRICING.prontoLabel}
                  </p>
                  <ul className="mt-3 space-y-2">
                    {plan.pronto.map((item) => (
                      <li key={item} className="text-[13px] leading-[1.45]" style={{ color: 'var(--text-mid)' }}>
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <Link
                href={`${startPath}?plan=${PLAN_SLUGS[i]}&moneda=${cur.code}`}
                className="mt-auto flex h-12 items-center justify-center rounded-btn text-[15px] font-medium transition-colors duration-[250ms]"
                style={
                  plan.featured
                    ? { background: 'var(--orange-cta)', color: 'var(--on-orange)' }
                    : { border: '1px solid var(--border-dark)', color: 'var(--text-hi)' }
                }
              >
                {/* Cada plan nombra SU plan en el botón — ver la nota en
                    content.ts. PRICING.cta queda de respaldo por si algún día
                    entra un plan sin el suyo. */}
                {plan.cta ?? PRICING.cta}
              </Link>
              {directContact && (
                <a
                  {...whatsappLink(
                    `Consultar el plan ${planName(i)}`,
                    `Hola, quiero consultar por el plan ${planName(i)} de Mia (${cur.symbol}${(plan.price * cur.rate).toFixed(0)} + IGV al mes) para mi negocio.`,
                  )}
                  className="mt-3 inline-flex min-h-11 items-center justify-center rounded-btn border border-[var(--border-dark)] px-3 text-center text-[14px] font-medium text-[var(--text-hi)] hover:border-[var(--orange-cta)] hover:bg-white/5 motion-safe:transition motion-safe:active:scale-[.96]"
                >
                  Consultar por WhatsApp
                </a>
              )}
            </div>
          ))}
        </div>

        {/* --text-mid: sobre el negro de esta sección, --text-low da 3.94 y
            suspende AA. Ver la misma nota en Hero.tsx. */}
        <p className="mx-auto mt-10 max-w-[620px] text-center text-[14px]" style={{ color: 'var(--text-mid)' }}>
          {PRICING.recargas}
        </p>
        <p className="mt-3 text-center text-[13px]" style={{ color: 'var(--text-mid)' }}>
          {PRICING.footnote}
        </p>

        {/* ⚠️ LA COMPARATIVA ERA UNA SECCIÓN APARTE, Y ESTABA EN EL SITIO
            EQUIVOCADO.
            "El mismo canal. Distinto resultado." vivía DESPUÉS del FAQ, o sea
            que rebatía la objeción de precio dos pantallas más tarde que el
            momento en que aparece. La objeción de precio nace aquí, mirando
            tres cifras. Aquí es donde hay que responderla — no en una sección
            propia que además obligaba a bajar otra vez. */}
        <div className="mx-auto mt-14 grid max-w-[900px] grid-cols-1 gap-8 border-t pt-12 md:grid-cols-3"
          style={{ borderColor: 'var(--border-dark)' }}
        >
          {RELATED.cards.map((card) => (
            <div key={card.title}>
              <p className="text-[16px] font-semibold">{card.title}</p>
              <p className="mt-2 text-[14px] leading-[1.6]" style={{ color: 'var(--text-mid)' }}>
                {card.body}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
