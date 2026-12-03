'use client';

/**
 * En la Caja de Fideliza, con un premio por usar: «Cobrar con su premio» lleva a Caja › Cobrar con este
 * cliente ya puesto, donde el descuento baja solo del ticket (datos 0039). Solo si el negocio cobra en
 * el panel y quien mira lleva la caja; en un negocio solo de Fideliza no sale y se entrega aquí mismo.
 */
import Link from 'next/link';
import { Receipt } from 'lucide-react';
import { useSesion } from '@/components/panel/Sesion';
import { useCargar } from '@/components/panel/useCargar';
import { supabase } from '@/lib/supabase/client';
import { puedeVer } from '@/lib/panel/roles';

export default function CobrarConPremio({ companyId, codigo }: { companyId: string; codigo: string }) {
  const { rol } = useSesion();
  const lleva = puedeVer(rol, 'caja.ver');
  const { datos: cobraAqui } = useCargar(async () => {
    if (!lleva) return false;
    const [nube, premios] = await Promise.all([
      supabase().rpc('agenda_en_nube', { p_company: companyId }),
      supabase().rpc('caja_premios', { p_company: companyId, p_citas: [], p_tel: null }),
    ]);
    return nube.data === true && !premios.error;
  }, [companyId, lleva]);
  if (!cobraAqui) return null;
  return (
    <Link className="btn btn-sm btn-primary" href={`/panel/caja?tarjeta=${encodeURIComponent(codigo)}`}>
      <Receipt size={15} /> Cobrar con su premio
    </Link>
  );
}
