'use client';

/**
 * PRIMEROS PASOS · lo que conecta Primeros.tsx con la base y las rutas de IA.
 *
 * Guarda con encolar(), como el Catálogo y Ajustes: un negocio creado desde la
 * web nace «en la nube» (trigger v2_alta_en_nube), así que update_company y
 * upsert_catalog_item van directo a las cfg_* y quedan al instante, sin bot.
 */
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase/client';
import { encolar } from '@/lib/supabase/commands';
import { useSesion } from '@/components/panel/Sesion';
import type { Entendido, Modo } from '@/lib/panel/empezar/entender';
import type { Turno } from '@/lib/panel/empezar/probar';
import { itemsDe, patchDe, reglasJuntas, type Existente, type NegocioActual } from '@/lib/panel/empezar/guardar';
import Primeros, { type Acciones, type Donde, type Paso } from './Primeros';

const MODOS: Modo[] = ['appointment', 'recurring_appointment', 'ecommerce'];
const txt = (v: unknown) => (typeof v === 'string' ? v : '');

async function llamar<T>(ruta: string, cuerpo: Record<string, unknown>): Promise<({ status?: string } & Partial<T>) | null> {
  try {
    const jwt = (await supabase().auth.getSession()).data.session?.access_token ?? '';
    const r = await fetch(ruta, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` },
      body: JSON.stringify(cuerpo),
    });
    return (await r.json().catch(() => null)) as ({ status?: string } & Partial<T>) | null;
  } catch {
    return null;
  }
}

async function leer(companyId: string): Promise<{ negocio: NegocioActual; existentes: Existente[] }> {
  const sb = supabase();
  const [n, c] = await Promise.all([
    sb
      .from('companies')
      .select('name, business_mode, bot_name, business_description, custom_rules, schedule, payment_methods')
      .eq('id', companyId)
      .maybeSingle(),
    sb.from('catalog').select('id, name, price').eq('company_id', companyId).limit(300),
  ]);
  if (n.error) throw n.error;
  const d = (n.data ?? {}) as Record<string, unknown>;
  return {
    negocio: {
      nombre: txt(d.name) || companyId,
      modo: MODOS.includes(d.business_mode as Modo) ? (d.business_mode as Modo) : null,
      botName: txt(d.bot_name),
      descripcion: txt(d.business_description),
      reglas: txt(d.custom_rules),
      horario: txt(d.schedule),
      pagos: txt(d.payment_methods),
    },
    existentes: ((c.data ?? []) as { id: string; name: string; price: number | null }[]).map((x) => ({
      id: x.id,
      nombre: x.name,
      precio: x.price ?? 0,
    })),
  };
}

const enPalabras = (e: unknown) => (e instanceof Error && e.message ? e.message : 'No se pudo guardar. Vuelve a intentarlo.');

export default function Empezar() {
  const { companyId } = useSesion();
  const [datos, setDatos] = useState<{ negocio: NegocioActual; existentes: Existente[] } | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!companyId) return;
    let vivo = true;
    leer(companyId)
      .then((d) => vivo && setDatos(d))
      .catch(() => vivo && setError(true));
    return () => {
      vivo = false;
    };
  }, [companyId]);

  const entender = useCallback<Acciones['entender']>(
    async (texto) => {
      const r = await llamar<Entendido>('/api/empezar/entender', { company_id: companyId, texto });
      if (r?.status === 'demasiados') return 'demasiados';
      return r?.status === 'ok' ? (r as Entendido) : null;
    },
    [companyId],
  );

  const responder = useCallback<Acciones['responder']>(
    async (turnos: Turno[]) => {
      const r = await llamar<{ texto: string }>('/api/empezar/probar', { company_id: companyId, turnos });
      if (r?.status === 'demasiados') return 'demasiados';
      return r?.status === 'ok' && r.texto ? r.texto : null;
    },
    [companyId],
  );

  const corregir = useCallback<Acciones['corregir']>(
    async (turnos, respuesta, nota) => {
      const r = await llamar<{ regla: string; donde: Donde | null }>('/api/empezar/probar', { company_id: companyId, turnos, respuesta, nota });
      return r?.status === 'ok' ? { regla: r.regla ?? '', donde: r.donde ?? null } : null;
    },
    [companyId],
  );

  const guardar = useCallback<Acciones['guardar']>(
    async (b) => {
      if (!companyId) return 'Sin negocio elegido.';
      try {
        // Se relee justo antes: las reglas y los pagos se SUMAN a lo que haya.
        const { negocio } = await leer(companyId);
        await encolar(companyId, 'update_company', { patch: patchDe(b, negocio) });
        for (const item of itemsDe(b)) await encolar(companyId, 'upsert_catalog_item', { item });
        return null;
      } catch (e) {
        return enPalabras(e);
      }
    },
    [companyId],
  );

  const guardarRegla = useCallback<Acciones['guardarRegla']>(
    async (regla) => {
      if (!companyId) return 'Sin negocio elegido.';
      try {
        const { negocio } = await leer(companyId);
        const reglas = reglasJuntas(negocio.reglas, [regla]);
        if (reglas !== negocio.reglas.trim()) await encolar(companyId, 'update_company', { patch: { custom_rules: reglas } });
        return null;
      } catch (e) {
        return enPalabras(e);
      }
    },
    [companyId],
  );

  if (error) return <p className="emp-cargando">No pude abrir tu negocio. Recarga la página.</p>;
  if (!datos) return <p className="emp-cargando">Cargando…</p>;

  const pedido = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('paso') : null;
  const pasoInicial: Paso = datos.existentes.length && pedido !== 'vender' ? 'probar' : 'vender';

  return (
    <Primeros
      negocio={datos.negocio}
      existentes={datos.existentes}
      pasoInicial={pasoInicial}
      acciones={{ entender, responder, corregir, guardar, guardarRegla, salir: () => window.location.assign('/panel') }}
    />
  );
}
