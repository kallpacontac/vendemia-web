'use client';

/**
 * «Quedó: …» arriba del chat (datos 0053): en qué quedó la conversación, ya resumido, para no
 * tener que leerla entera. Se vuelve a pedir cuando llega un mensaje. Ver lib/panel/quedo.
 */
import { useEffect, useRef, useState } from 'react';
import { Pin } from 'lucide-react';
import { olvidarQuedo, quedoDe, quienMueve, type Quedo } from '@/lib/panel/quedo';
import './lo-que-quedo.css';

const MES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'set', 'oct', 'nov', 'dic'];
function cuando(a: NonNullable<Quedo['acordado']>): string {
  const [, m, d] = a.fecha.split('-').map(Number);
  let h = '';
  if (a.hora) {
    const [hh, mm] = a.hora.split(':').map(Number);
    h = ` ${hh % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${hh < 12 ? 'am' : 'pm'}`;
  }
  return `${d}-${MES[m - 1]}${h}`;
}

export default function LoQueQuedo({ companyId, leadId, ultimoAt }: { companyId: string; leadId: string; ultimoAt: Date | null }) {
  const [q, setQ] = useState<Quedo | null>(null);
  const [cargando, setCargando] = useState(false);
  const marca = ultimoAt?.getTime() ?? 0;
  /** El chat que ya se resumió una vez: los siguientes cambios esperan un poco. */
  const primera = useRef<string | null>(null);

  // Al cambiar de chat, enseguida y sin lo del anterior.
  useEffect(() => setQ(null), [companyId, leadId]);

  useEffect(() => {
    let vivo = true;
    setCargando(true);
    // Un mensaje nuevo cambia lo que quedó. Con el chat en marcha llegan varios seguidos: se
    // espera a que se calme para resumir una sola vez.
    const t = setTimeout(() => {
      olvidarQuedo(companyId, leadId);
      void quedoDe(companyId, [leadId]).then((m) => {
        if (!vivo) return;
        setQ(m.get(leadId) ?? null);
        setCargando(false);
      });
    }, primera.current === leadId ? 5000 : 0);
    primera.current = leadId;
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [companyId, leadId, marca]);

  if (!q) return cargando ? <div className="quedo quedo--cargando">Resumiendo en qué quedó…</div> : null;
  return (
    <div className={`quedo quedo--${q.pendiente_de}`}>
      <Pin size={14} className="quedo__icono" aria-hidden />
      <p>
        <b>Quedó:</b> {q.quedo}
        {q.acordado && <span className="quedo__acordado"> Acordado: {q.acordado.que} el {cuando(q.acordado)}.</span>}
      </p>
      <span className="quedo__chip">{quienMueve(q)}</span>
    </div>
  );
}
