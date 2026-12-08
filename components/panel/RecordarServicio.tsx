'use client';

/**
 * En la ficha de un servicio del catálogo: «Recordar a los…» (datos 0046, 8-dic-2026).
 * Usa el general · 15 días · 30 días · 6 semanas · 60 días · Otro… · No recordar.
 * Se guarda al tocar, aparte del botón Guardar de la ficha: el catálogo es del bot y esto no.
 * Sin la 0046 no sale.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import { DIAS_SERVICIO, guardarPlazoServicio, leerPlazoServicio, textoDias } from '@/lib/panel/recordatorios';
import './recordatorios.css';

export default function RecordarServicio({ companyId, catalogId }: { companyId: string; catalogId: string }) {
  const avisar = useAvisar();
  const { datos, releer } = useCargar(() => leerPlazoServicio(companyId, catalogId), [companyId, catalogId]);
  const [otro, setOtro] = useState(false);
  const [dias, setDias] = useState('');
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!datos) return;
    setOtro(datos.dias != null && !DIAS_SERVICIO.includes(datos.dias));
    setDias(datos.dias != null ? String(datos.dias) : '');
  }, [datos]);

  if (!datos) return null;
  const puede = datos.puede && !guardando;

  async function poner(d: number | null, apagado: boolean) {
    setGuardando(true);
    try {
      await guardarPlazoServicio(companyId, catalogId, d, apagado);
      avisar(apagado ? 'Este servicio no tendrá recordatorio.' : d == null ? 'Usa el plazo general.' : `Recordatorio a los ${textoDias(d)}.`, 'ok');
      releer();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo guardar.', 'error');
    } finally {
      setGuardando(false);
    }
  }

  const usaGeneral = !datos.apagado && datos.dias == null && !otro;
  return (
    <div className="rec-srv">
      <label className="field-label">Recordatorio de mantenimiento</label>
      <div className="rec-srv__fila">
        <button type="button" className={`fpill ${usaGeneral ? 'active' : ''}`} disabled={!puede} onClick={() => { setOtro(false); void poner(null, false); }}>
          El general ({textoDias(datos.general_dias)})
        </button>
        {DIAS_SERVICIO.map((d) => (
          <button key={d} type="button" className={`fpill ${!datos.apagado && !otro && datos.dias === d ? 'active' : ''}`} disabled={!puede}
            onClick={() => { setOtro(false); void poner(d, false); }}>
            {textoDias(d)}
          </button>
        ))}
        <button type="button" className={`fpill ${otro && !datos.apagado ? 'active' : ''}`} disabled={!puede} onClick={() => setOtro(true)}>Otro…</button>
        {otro && !datos.apagado && (
          <span className="rec__otro">
            <input className="input" type="number" min={1} max={730} value={dias} disabled={!puede} aria-label="Días"
              onChange={(e) => setDias(e.target.value)}
              onBlur={() => { const n = Number(dias); if (n >= 1 && n <= 730 && n !== datos.dias) void poner(n, false); }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
            días
          </span>
        )}
        <button type="button" className={`fpill ${datos.apagado ? 'active' : ''}`} disabled={!puede} onClick={() => { setOtro(false); void poner(null, true); }}>
          No recordar
        </button>
      </div>
      <small className="rec-srv__ayuda">
        {datos.modo === 'apagado' ? (
          <>Los recordatorios están apagados. Enciéndelos en <Link href="/panel/configuracion#recordatorios">Ajustes</Link>.</>
        ) : (
          <>Días desde la última visita del cliente con este servicio. Se guarda al tocar.</>
        )}
      </small>
    </div>
  );
}
