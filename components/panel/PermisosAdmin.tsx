'use client';

/**
 * «Lo que puede hacer el administrador» · Configuración › Equipo (datos 0038, 1-dic-2026).
 *
 * Alvaro (The 24/7): «el admin puede ser otra persona a la que se le delegue: que por defecto lo
 * pueda hacer, pero con una opción para que no». Hoy: corregir o quitar cobros en la Caja. Lo
 * cambia solo el dueño; se guarda al tocar. Sin la 0038 no sale.
 */
import { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';

export default function PermisosAdmin({ companyId, esDueno }: { companyId: string; esDueno: boolean }) {
  const avisar = useAvisar();
  const [guardando, setGuardando] = useState(false);
  const { datos, releer } = useCargar(async () => {
    const { data, error } = await supabase().rpc('admin_permisos', { p_company: companyId });
    return error ? null : (data as { corregir_cobros: boolean });
  }, [companyId]);
  if (!datos) return null;

  async function cambiar(si: boolean) {
    if (si === datos?.corregir_cobros) return;
    setGuardando(true);
    const { error } = await supabase().rpc('admin_permisos_guardar', { p_company: companyId, p_corregir_cobros: si });
    setGuardando(false);
    if (error) return avisar(error.message, 'error');
    avisar(si ? 'Guardado: el administrador puede corregir cobros.' : 'Guardado: solo tú corriges cobros.', 'ok');
    releer();
  }

  return (
    <div className="sec">
      <h4>
        <ShieldCheck /> Lo que puede hacer el administrador
      </h4>
      <b style={{ display: 'block', fontSize: 14 }}>Corregir o quitar cobros en la Caja</b>
      <small className="muted" style={{ display: 'block', margin: '2px 0 8px' }}>
        Cambiar con qué se cobró, quitar un pago o deshacer un cobro (Caja › Cierre del día › Corregir). Cada corrección pide un
        motivo, sale en «Correcciones del día» y te llega al celular. Tú siempre puedes.
      </small>
      {!esDueno && <p className="muted" style={{ fontSize: 12.5, marginBottom: 8 }}>Lo decide el dueño.</p>}
      <div className="opciones" role="radiogroup" aria-label="El administrador corrige cobros">
        <button type="button" className={`opcion ${datos.corregir_cobros ? 'on' : ''}`} role="radio" aria-checked={datos.corregir_cobros}
          disabled={!esDueno || guardando} onClick={() => void cambiar(true)}>
          <b>Sí, puede</b>
          <small>Para cuando le delegas la caja.</small>
          <span className="opcion__def">por defecto</span>
        </button>
        <button type="button" className={`opcion ${!datos.corregir_cobros ? 'on' : ''}`} role="radio" aria-checked={!datos.corregir_cobros}
          disabled={!esDueno || guardando} onClick={() => void cambiar(false)}>
          <b>No, solo yo</b>
          <small>El administrador ve los cobros pero no los toca.</small>
        </button>
      </div>
      <small className="muted" style={{ display: 'block', marginTop: 6 }}>Se guarda al tocar.</small>
    </div>
  );
}
