'use client';

/**
 * Cómo verá el CLIENTE su tarjeta mientras el dueño la configura.
 *
 * 7-dic-2026: ya no es un dibujo aparte (se quedaba atrás de la tarjeta real cada vez que
 * esta cambiaba). Es la tarjeta DE VERDAD (publico/Tarjeta.tsx en modo muestra) dentro de un
 * marco: /vista/tarjeta (publico/PaginaVista.tsx), con datos de ejemplo que se le mandan por
 * postMessage y a escala de un celular de 360 px. Así lleva su orden, sus textos y su diseño.
 *
 * Cuando el dueño está en un campo, la parte de la tarjeta a la que afecta se resalta y se trae
 * a la vista. Lo que no sale en la tarjeta (descripción, regla, días, ayuda) o está apagado se
 * dice debajo del celular, resaltado igual. Los números son de ejemplo (3 de N) y lo dice.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { fraseRegla, soles, type TipoRegla } from '@/modules/fideliza/dominio/formato';
import type { Estilo } from '@/modules/fideliza/dominio/estilo';
import type { DatosTarjeta } from '@/modules/fideliza/publico/Tarjeta';
import type { Extras } from '@/modules/fideliza/publico/ExtrasTarjeta';
import type { MensajeVista } from '@/modules/fideliza/publico/VistaReal';
import type { Amigos } from '@/modules/fideliza/publico/RegalaVisita';
import { useFideliza } from '@/modules/fideliza/ui/Contexto';
import { accion } from '@/modules/fideliza/cliente/api';
import { leer as leerAmigos, textoRegalo, type Leido } from '@/modules/fideliza/ui/TraeUnAmigo';

export interface DatosVista {
  negocio: string;
  frase: string;
  color: string;
  estilo?: Partial<Estilo> | null;
  logo: string;
  programa: string;
  descripcion: string;
  tipo: TipoRegla | undefined;
  umbral: number | undefined;
  premio: string;
  sellosPorCompra?: number;
  puntosPorUnidad?: number;
  unidadCentimos?: number;
  minimoCentimos?: number;
  diasPremio?: number | null;
  ayuda: string;
  /**
   * 26-nov-2026: lo que se prende o apaga en Mi club, para verlo al momento. Sin ellos vale lo
   * guardado en `estilo` (y, si tampoco, lo de siempre: Wallet y avisos a la vista).
   */
  wallet?: boolean;
  avisos?: boolean;
  visita?: { art: 'un' | 'una'; una: string; titulo: string };
}

/** El ancho del celular de la vista: un Android corriente. */
const ANCHO = 360;
const DIA = 24 * 3600 * 1000;

function datosDeEjemplo(d: DatosVista): DatosTarjeta {
  const tipo = d.tipo ?? 'stamps';
  const umbral = d.umbral && d.umbral > 0 ? d.umbral : 10;
  const ejemplo = Math.min(3, Math.max(umbral - 1, 0));
  const style: Partial<Estilo> = { ...(d.estilo ?? {}) };
  if (d.wallet !== undefined) style.wallet = d.wallet;
  if (d.avisos !== undefined) style.avisos = d.avisos;
  if (d.visita) {
    // La tarjeta saca el nombre de las visitas del estilo: se le da tal cual lo ve el dueño.
    style.visitas = 'otro';
    style.visita_una = d.visita.una;
    style.visita_varias = d.visita.titulo.replace(/^Tus (últimos|últimas) /, '');
  }
  const ahora = Date.now();
  const visita = { servicio: d.visita?.una ?? null, barbero: 'Carlos', barbero_id: null, sede: null };
  return {
    status: 'ok',
    member: { public_code: 'VDM-A7K9P2', alias: 'Ana', status: 'active', balance: ejemplo, rewards_available: 0, qr_token: 'vista' },
    brand: {
      slug: 'tu-negocio',
      display_name: d.negocio || 'Tu negocio',
      tagline: d.frase,
      logo_url: d.logo || null,
      bg_color: d.color,
      support_url: d.ayuda || null,
      style,
    },
    program: { name: d.programa || 'Tu programa', description: d.descripcion, status: 'active', rule_type: tipo, threshold: umbral, reward: d.premio || null, period: 'none' },
    rewards: [],
    movements: Array.from({ length: Math.min(ejemplo, tipo === 'stamps' ? ejemplo : 2) }, (_, i) => ({
      kind: 'earn',
      units: tipo === 'stamps' ? d.sellosPorCompra || 1 : 25,
      at: new Date(ahora - [0.1, 9, 23][i] * DIA).toISOString(),
      visit: visita,
    })),
    reservar_slug: null,
    wallet: null,
    push: { consent: false, devices: 0 },
    contacts: [],
  };
}

export default function VistaTarjeta({ d, foco }: { d: DatosVista; foco: string | null }) {
  const { companyId } = useFideliza();
  const marco = useRef<HTMLIFrameElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const pantalla = useRef<HTMLDivElement>(null);
  const [lista, setLista] = useState(false);
  const [alto, setAlto] = useState(1100);
  const [escala, setEscala] = useState(280 / ANCHO);
  const [amigos, setAmigos] = useState<Amigos | null>(null);
  const escalaRef = useRef(escala);
  escalaRef.current = escala;

  // «Regálale a un amigo» sale en la tarjeta si el club lo tiene prendido: con su premio y su regalo.
  useEffect(() => {
    let vivo = true;
    accion<Leido>('amigos.leer', { companyId })
      .then((x) => {
        if (!vivo || !x?.activo) return;
        const c = leerAmigos(x);
        setAmigos({
          codigo: 'ANA3K9', cada: c.cada, premio: c.premio || 'un premio', regalo: c.regalo_tipo === 'sello',
          invitados: 0, vinieron: 0, avance: 0, ganados: 0, lista: [],
          regalo_texto: textoRegalo(c, x.sello_posible ?? true), regalo_dias: c.regalo_dias, sello_amigo: c.sello_amigo, vale_color: c.vale_color,
        });
      })
      .catch(() => {}); // sin la 0028, o en modo demo: la tarjeta sin el bloque
    return () => { vivo = false; };
  }, [companyId]);

  const mensaje = useMemo<MensajeVista>(() => {
    const extras: Extras = { status: 'ok', slug: 'tu-negocio', google: false, google_disponible: false, amigos };
    return { tipo: 'fz-vista', datos: datosDeEjemplo(d), extras, wallet: true, foco };
  }, [d, amigos, foco]);
  const clave = JSON.stringify({ ...mensaje, datos: { ...mensaje.datos, movements: mensaje.datos.movements.length } });

  useEffect(() => {
    if (lista) marco.current?.contentWindow?.postMessage(mensaje, window.location.origin);
  }, [lista, clave]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const alMensaje = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== marco.current?.contentWindow) return;
      const m = e.data as { tipo?: string; alto?: number; arriba?: number };
      if (m.tipo === 'fz-vista-lista') setLista(true);
      else if (m.tipo === 'fz-vista-alto' && m.alto) setAlto(Math.ceil(m.alto));
      else if (m.tipo === 'fz-vista-foco' && typeof m.arriba === 'number' && pantalla.current) {
        // Lo resaltado puede quedar abajo en el celular: se desliza su pantalla hasta ello.
        const p = pantalla.current;
        const y = m.arriba * escalaRef.current;
        if (y < p.scrollTop + 20 || y > p.scrollTop + p.clientHeight - 60) p.scrollTo({ top: Math.max(0, y - p.clientHeight / 3), behavior: 'smooth' });
      }
    };
    window.addEventListener('message', alMensaje);
    return () => window.removeEventListener('message', alMensaje);
  }, []);

  useEffect(() => {
    if (!caja.current) return;
    const ro = new ResizeObserver(([e]) => setEscala(Math.min(1, e.contentRect.width / ANCHO)));
    ro.observe(caja.current);
    return () => ro.disconnect();
  }, []);

  // Lo que no sale en la tarjeta, o está apagado: se dice debajo, resaltado.
  const tipo = d.tipo ?? 'stamps';
  const fuera: Record<string, string | null> = {
    frase: d.frase ? `Sale en la página para sacar la tarjeta: «${d.frase}»` : 'Sale en la página para sacar la tarjeta.',
    descripcion: d.descripcion ? `Sale en la página para sacar la tarjeta: «${d.descripcion}»` : 'Sale en la página para sacar la tarjeta.',
    regla: d.premio && d.umbral
      ? fraseRegla({ rule_type: tipo, threshold: d.umbral, reward: d.premio, stamps_per_purchase: d.sellosPorCompra, points_per_unit: d.puntosPorUnidad, unit_cents: d.unidadCentimos, min_purchase_cents: d.minimoCentimos })
      : null,
    minimo: d.minimoCentimos ? `Suman las compras desde ${soles(d.minimoCentimos)}.` : 'Toda compra suma.',
    vence: d.diasPremio ? `Cuando lo gana, el premio se puede usar durante ${d.diasPremio} días.` : 'El premio no vence.',
    ayuda: d.ayuda ? `Ayuda: ${d.ayuda.replace(/^https?:\/\//, '').slice(0, 40)}` : null,
    wallet: d.wallet === false ? 'Sin botón de Google Wallet' : null,
    avisos: d.avisos === false ? 'Sin la casilla de avisos. El aviso de abajo para activarlos sigue saliendo.' : null,
  };
  const nota = foco ? fuera[foco] : null;

  return (
    <div>
      <div className="fz-movil fz-movil--real">
        {/* La pantalla del celular se desliza sola, como en el teléfono: la columna no crece. */}
        <div ref={pantalla} className="fz-movil__pantalla">
        <div ref={caja} className="fz-movil__marco" style={{ height: Math.ceil(alto * escala) }}>
          <iframe
            ref={marco}
            src="/vista/tarjeta"
            title="Vista previa de la tarjeta del cliente"
            tabIndex={-1}
            scrolling="no"
            style={{ width: ANCHO, height: alto, transform: `scale(${escala})` }}
          />
        </div>
        </div>
      </div>
      {nota && <p className="fz-movil__apagado fz-zona fz-zona--foco">{nota}</p>}
      <small className="fz-def" style={{ textAlign: 'center', display: 'block' }}>
        Así verá el cliente su tarjeta (con datos de ejemplo). Lo resaltado es lo que estás editando.
      </small>
    </div>
  );
}
