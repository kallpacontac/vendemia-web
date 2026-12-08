'use client';

/**
 * CRM: «Recordatorios de mantenimiento · N para hoy» (datos 0046, modo «con un toque»).
 * Plegado de serie para no abrumar; al abrirlo, cada cliente con su servicio, cuándo vino y el
 * mensaje editable. «Enviar» lo manda por WhatsApp (send_message, sin duplicar) y lo marca;
 * «Omitir» lo saca de la lista sin mandar nada. Solo dueño o administrador; sin la 0046, nada.
 */
import { useState } from 'react';
import { BellRing, ChevronDown, ChevronUp } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import { useEnviarMensaje } from '@/components/panel/useEnviarMensaje';
import { telefono } from '@/lib/panel/format';
import {
  haceCuanto,
  leerAjustesRecordatorio,
  marcarRecordatorio,
  recordatoriosDeHoy,
  type RecordatorioDeHoy,
} from '@/lib/panel/recordatorios';
import './recordatorios.css';

const clave = (r: RecordatorioDeHoy) => `${r.appointment_id}:${r.catalog_id}`;
const VISIBLES = 20;

export default function RecordatoriosDeHoy({ companyId }: { companyId: string }) {
  const avisar = useAvisar();
  const { enviar, enviando } = useEnviarMensaje();
  const [abierto, setAbierto] = useState(false);
  const [textos, setTextos] = useState<Record<string, string>>({});
  const [hechos, setHechos] = useState<Set<string>>(new Set());
  const [ocupado, setOcupado] = useState<string | null>(null);

  const { datos } = useCargar(async () => {
    const a = await leerAjustesRecordatorio(companyId);
    if (!a || !a.puede || a.modo !== 'toque' || a.pendientes === 0) return [];
    return recordatoriosDeHoy(companyId);
  }, [companyId]);

  const lista = (datos ?? []).filter((r) => !hechos.has(clave(r)));
  if (lista.length === 0) return null;

  const quitar = (r: RecordatorioDeHoy) => setHechos((h) => new Set(h).add(clave(r)));

  async function mandar(r: RecordatorioDeHoy) {
    const texto = (textos[clave(r)] ?? r.texto).trim();
    if (!texto) return avisar('Escribe el mensaje.', 'error');
    setOcupado(clave(r));
    try {
      const res = await enviar({ lead_id: r.lead_id }, texto, null, `Recordatorio enviado a ${r.nombre || telefono(r.telefono)}`);
      if (!res) return;
      await marcarRecordatorio(companyId, r, 'enviado', texto);
      quitar(r);
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo marcar.', 'error');
    } finally {
      setOcupado(null);
    }
  }

  async function omitir(r: RecordatorioDeHoy) {
    setOcupado(clave(r));
    try {
      await marcarRecordatorio(companyId, r, 'omitido');
      quitar(r);
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo omitir.', 'error');
    } finally {
      setOcupado(null);
    }
  }

  return (
    <section className="rdh" aria-label="Recordatorios de mantenimiento">
      <button type="button" className="rdh__cab" onClick={() => setAbierto((a) => !a)} aria-expanded={abierto}>
        <BellRing size={18} />
        <span>
          <b>Recordatorios de mantenimiento</b>
          <small>Clientes a los que ya les toca volver. Revisa el mensaje y envíalo.</small>
        </span>
        <span className="rdh__num">{lista.length}</span>
        {abierto ? <ChevronUp size={18} /> : <ChevronDown size={18} />}
      </button>
      {abierto && (
        <>
          <ul className="rdh__lista">
            {lista.slice(0, VISIBLES).map((r) => {
              const k = clave(r);
              return (
                <li key={k} className="rdh__item">
                  <div className="rdh__quien">
                    <b>{r.nombre || telefono(r.telefono)}</b>
                    <small>{r.servicio} · vino {haceCuanto(r.visita)}</small>
                  </div>
                  <textarea className="input rdh__texto" rows={3} maxLength={1000} value={textos[k] ?? r.texto}
                    onChange={(e) => setTextos((t) => ({ ...t, [k]: e.target.value }))} aria-label={`Mensaje para ${r.nombre}`} />
                  <div className="rdh__botones">
                    <button type="button" className="btn" disabled={ocupado === k} onClick={() => void omitir(r)}>Omitir</button>
                    <button type="button" className="btn btn-primary" disabled={ocupado === k || enviando} onClick={() => void mandar(r)}>
                      {ocupado === k && enviando ? 'Enviando…' : 'Enviar por WhatsApp'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {lista.length > VISIBLES && <p className="rdh__mas">Y {lista.length - VISIBLES} más: aparecen al ir enviando estos.</p>}
        </>
      )}
    </section>
  );
}
