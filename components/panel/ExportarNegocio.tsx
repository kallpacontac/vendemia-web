'use client';

/**
 * «Exportar a Excel» de Métricas: ventas, otros ingresos, gastos y clientes en un solo archivo
 * (lib/panel/exportar.ts). Solo dueño y admin: es todo el dinero del negocio.
 *
 * En Métricas y no en la Caja (7-dic, Alvaro): la Caja es la pantalla del día y del cajero;
 * sacar el periodo entero para el contador es un reporte.
 *
 * El periodo, con lo más común en botones y «Otro…» para elegir fechas (regla 3-dic).
 */
import { useEffect, useRef, useState } from 'react';
import { Download, X } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import { isoLocal } from '@/lib/panel/format';
import { armarLibro, leerParaExportar } from '@/lib/panel/exportar';
import { descargarXlsx } from '@/lib/panel/xlsx';
import './exportar-negocio.css';

type Periodo = 'mes' | 'pasado' | 'tres' | 'anio' | 'otro';

export function rangoDe(p: Exclude<Periodo, 'otro'>, hoy = new Date()): [string, string] {
  const y = hoy.getFullYear();
  const m = hoy.getMonth();
  if (p === 'mes') return [isoLocal(new Date(y, m, 1)), isoLocal(hoy)];
  if (p === 'pasado') return [isoLocal(new Date(y, m - 1, 1)), isoLocal(new Date(y, m, 0))];
  if (p === 'tres') return [isoLocal(new Date(y, m - 2, 1)), isoLocal(hoy)];
  return [isoLocal(new Date(y, 0, 1)), isoLocal(hoy)];
}

const OPCIONES: { id: Periodo; label: string }[] = [
  { id: 'mes', label: 'Este mes' },
  { id: 'pasado', label: 'Mes pasado' },
  { id: 'tres', label: 'Últimos 3 meses' },
  { id: 'anio', label: 'Este año' },
  { id: 'otro', label: 'Otro…' },
];

export default function ExportarNegocio({ companyId, negocio }: { companyId: string; negocio: string }) {
  const avisar = useAvisar();
  const [abierto, setAbierto] = useState(false);
  const [periodo, setPeriodo] = useState<Periodo>('mes');
  const [desde, setDesde] = useState(() => rangoDe('mes')[0]);
  const [hasta, setHasta] = useState(() => isoLocal(new Date()));
  const [trabajando, setTrabajando] = useState(false);
  const caja = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => {
      if (caja.current && !caja.current.contains(e.target as Node)) setAbierto(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAbierto(false);
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', fuera);
      document.removeEventListener('keydown', esc);
    };
  }, [abierto]);

  const [d, h] = periodo === 'otro' ? [desde, hasta] : rangoDe(periodo);
  const valido = !!d && !!h && d <= h;

  async function exportar() {
    if (!valido || trabajando) return;
    setTrabajando(true);
    try {
      const datos = await leerParaExportar(companyId, d, h);
      const archivo = `${negocio || 'negocio'}-${d}-a-${h}`.replace(/[^\p{L}\p{N}-]+/gu, '-').toLowerCase();
      descargarXlsx(archivo, armarLibro(datos, negocio));
      avisar(`Listo: ${datos.movimientos.length} ventas, ${datos.gastos.length} gastos y ${datos.clientes.length} clientes.`, 'ok');
      setAbierto(false);
    } catch {
      avisar('No se pudo exportar. Prueba otra vez en un momento.', 'error');
    } finally {
      setTrabajando(false);
    }
  }

  return (
    <div className="exn" ref={caja}>
      <button type="button" className="btn btn-ghost exn__boton" aria-expanded={abierto} onClick={() => setAbierto((a) => !a)}>
        <Download size={16} /> <span className="exn__largo">Exportar a Excel</span><span className="exn__corto">Exportar</span>
      </button>
      {abierto && (
        <div className="exn__menu" role="dialog" aria-label="Exportar a Excel">
          <div className="exn__cabeza">
            <strong>Exportar a Excel</strong>
            <button type="button" className="exn__cerrar" aria-label="Cerrar" onClick={() => setAbierto(false)}>
              <X size={16} />
            </button>
          </div>
          <p className="exn__ayuda">Un archivo con el resumen, las ventas, otros ingresos, gastos y todos tus clientes.</p>
          <div className="exn__chips" role="radiogroup" aria-label="Periodo">
            {OPCIONES.map((o) => (
              <button key={o.id} type="button" role="radio" aria-checked={periodo === o.id}
                className={`exn__chip${periodo === o.id ? ' exn__chip--on' : ''}`} onClick={() => setPeriodo(o.id)}>
                {o.label}
              </button>
            ))}
          </div>
          {periodo === 'otro' && (
            <div className="exn__fechas">
              <label>Desde<input type="date" value={desde} max={hasta} onChange={(e) => setDesde(e.target.value)} /></label>
              <label>Hasta<input type="date" value={hasta} min={desde} onChange={(e) => setHasta(e.target.value)} /></label>
            </div>
          )}
          <p className="exn__rango">{valido ? `Del ${d} al ${h}` : 'Elige un rango de fechas válido.'}</p>
          <button type="button" className="btn btn-primary exn__ir" disabled={!valido || trabajando} onClick={() => void exportar()}>
            {trabajando ? 'Preparando…' : 'Descargar'}
          </button>
        </div>
      )}
    </div>
  );
}
