'use client';

/**
 * «¿Quién le recomendó?» (3-dic-2026, sql/0033), al crear la tarjeta de alguien en el local. Muchos
 * vienen de boca en boca, sin enlace: aquí se anota a quién agradecerle. Se escribe el nombre o el
 * celular, se toca y listo; el nuevo recibe su regalo en la tarjeta y quien lo recomendó suma cuando
 * le pongan el primer sello. Opcional: si no se toca, no pasa nada.
 * Solo sale con «Regala una visita» prendido.
 */
import { useEffect, useState } from 'react';
import { Check, UserRound } from 'lucide-react';
import { useCargar } from '@/components/panel/useCargar';
import { accion, mensaje } from '@/modules/fideliza/cliente/api';

interface Fila { id: string; public_code: string; alias: string | null; phone?: string | null }

const MOTIVO: Record<string, string> = {
  ya_cliente: 'No se anotó: ese celular ya era cliente.',
  mismo: 'No se anotó: es la misma persona.',
  sin_celular: 'Para anotarlo, ponle su celular al nuevo.',
  apagado: '«Regala una visita» está apagado.',
};

export default function QuienRecomendo({ companyId, memberId, nombre, alAnotar }: {
  companyId: string; memberId: string; nombre: string; alAnotar?: () => void;
}) {
  const { datos: vivo } = useCargar(async () => {
    try {
      return (await accion<{ vivo?: boolean }>('amigos.leer', { companyId })).vivo === true;
    } catch {
      return false;
    }
  }, [companyId]);
  const [q, setQ] = useState('');
  const [filas, setFilas] = useState<Fila[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const [hecho, setHecho] = useState<{ bien: boolean; texto: string } | null>(null);

  useEffect(() => {
    const t = q.trim();
    if (!vivo || t.length < 2 || (/^\d+$/.test(t) && t.length < 4)) return setFilas([]);
    let vigente = true;
    const espera = setTimeout(() => {
      void accion<{ rows: Fila[] }>('miembro.buscar', { companyId, q: t, status: 'active', limit: 6 })
        .then((r) => vigente && setFilas(r.rows.filter((x) => x.id !== memberId).slice(0, 5)))
        .catch(() => vigente && setFilas([]));
    }, 250);
    return () => {
      vigente = false;
      clearTimeout(espera);
    };
  }, [q, companyId, memberId, vivo]);

  if (!vivo) return null;

  async function anotar(f: Fila) {
    setOcupado(true);
    try {
      const r = await accion<{ status: string; regalo_texto?: string | null }>('amigos.anotar', { companyId, memberId, invitadorId: f.id });
      const quien = f.alias?.trim() || f.public_code;
      setHecho(r.status === 'anotado'
        ? { bien: true, texto: `Anotado: ${quien}.${r.regalo_texto ? ` ${nombre} ya tiene su regalo: ${r.regalo_texto}.` : ''}` }
        : { bien: false, texto: MOTIVO[r.status] ?? 'No se pudo anotar.' });
      if (r.status === 'anotado') alAnotar?.();
    } catch (e) {
      setHecho({ bien: false, texto: mensaje(e) });
    } finally {
      setOcupado(false);
      setFilas([]);
      setQ('');
    }
  }

  if (hecho?.bien) return <p className="fz-recomendo__ok" role="status"><Check size={16} /> {hecho.texto}</p>;
  return (
    <div className="fz-campo fz-recomendo">
      <label className="field-label" htmlFor="fz-recomendo">¿Quién le recomendó? (opcional)</label>
      <input id="fz-recomendo" className="input" placeholder="Nombre o celular de quien lo recomendó" autoComplete="off" disabled={ocupado} value={q} onChange={(e) => { setQ(e.target.value); setHecho(null); }} />
      {hecho && <small role="alert">{hecho.texto}</small>}
      {filas.length > 0 && (
        <ul className="fz-sugeridos" aria-label="Clientes que coinciden">
          {filas.map((f) => (
            <li key={f.id}>
              <button type="button" disabled={ocupado} onClick={() => void anotar(f)}>
                <UserRound size={18} aria-hidden="true" />
                <span><b>{f.alias?.trim() || 'Sin nombre'}</b><small>{f.phone ? `${f.phone} · ` : ''}<span className="fz-mono">{f.public_code}</span></small></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
