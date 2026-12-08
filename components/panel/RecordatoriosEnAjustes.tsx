'use client';

/**
 * Ajustes › «Servicios y horario»: dónde están los recordatorios de mantenimiento (8-dic-2026).
 *
 * Con club de Fideliza viven en Fideliza › Promociones › «Para que vuelvan», junto a los avisos
 * de la tarjeta (Alvaro: «centralizarlo ahí»): aquí solo queda el enlace. Sin club, Promociones no
 * existe (secciones.ts, SOLO_CLUB), así que la tarjeta sigue aquí para no dejar a nadie sin ella.
 */
import Link from 'next/link';
import { BellRing, ExternalLink } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { useCargar } from '@/components/panel/useCargar';
import RecordatoriosAjustes from '@/components/panel/RecordatoriosAjustes';
import './recordatorios.css';

async function tieneClub(companyId: string): Promise<boolean> {
  const { data, error } = await supabase()
    .from('loyalty_programs')
    .select('id')
    .eq('company_id', companyId)
    .is('parent_program_id', null)
    .in('status', ['active', 'paused'])
    .limit(1);
  return !error && (data?.length ?? 0) > 0;
}

export default function RecordatoriosEnAjustes({ companyId, negocio }: { companyId: string; negocio: string }) {
  const { datos: club, cargando } = useCargar(() => tieneClub(companyId), [companyId]);
  if (cargando && club == null) return null;
  if (!club) return <RecordatoriosAjustes companyId={companyId} negocio={negocio} />;
  return (
    <div className="card panel active rec">
      <div className="sec">
        <h4>
          <BellRing /> Recordatorios de mantenimiento
        </h4>
        <small className="muted rec__intro">
          Ahora están en Fideliza › Promociones, en «Para que vuelvan», junto a los avisos de la tarjeta: así ves en un solo lugar todo
          lo que le llega al cliente para que vuelva, y no le llega dos veces.
        </small>
        <Link className="btn btn-ghost rec__ir" href="/panel/fideliza/campanas#recordatorios">
          <ExternalLink size={15} /> Ir a los recordatorios
        </Link>
      </div>
    </div>
  );
}
