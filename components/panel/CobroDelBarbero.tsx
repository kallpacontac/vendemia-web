'use client';

import { useState } from 'react';
import { Check, X } from 'lucide-react';
import FotoDelPago from '@/components/panel/FotoDelPago';
import YapesQueLlegaron, { type LectorCobro, type YapeLlegado } from '@/components/panel/YapesQueLlegaron';
import { useAvisar } from '@/components/panel/Avisos';
import { supabase } from '@/lib/supabase/client';
import { fotoParaCobro, type FotoPago } from '@/lib/panel/fotoPago';
import { soles } from '@/lib/panel/format';
import { sumarSelloDeCobro } from '@/components/panel/selloDeCita';

export default function CobroDelBarbero({ companyId, citaId, falta, alCerrar, alListo }: {
  companyId: string;
  citaId: string;
  falta: number;
  alCerrar: () => void;
  alListo: () => void;
}) {
  const avisar = useAvisar();
  const [foto, setFoto] = useState<FotoPago | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [lector, setLector] = useState<LectorCobro | null>();
  const [pago, setPago] = useState<YapeLlegado | null>(null);
  const [noLlego, setNoLlego] = useState(false);
  const recibido = pago ? pago.centimos / 100 : null;
  const deMas = pago !== null && pago.centimos > Math.round(falta * 100);
  const pideFoto = noLlego || lector?.foto === 'obligatoria';
  const evidencia = fotoParaCobro(foto) ?? null;
  const listo = !!lector && !leyendo && !enviando && !!(noLlego || pago) && (!pideFoto || !!evidencia);
  const otroMonto = recibido !== null && foto?.monto != null && Math.abs(foto.monto - recibido) >= 0.01;

  function elegir(p: YapeLlegado | null) {
    setPago(p);
    setFoto(null);
  }

  async function confirmar() {
    if (!listo) return;
    setEnviando(true);
    const { data, error } = noLlego
      ? await supabase().rpc('lector_dejar_por_aprobar', { p_company: companyId, p_cita: citaId, p_foto: evidencia })
      : await supabase().rpc('lector_cobrar_con', { p_company: companyId, p_cita: citaId, p_aviso: pago!.id, p_foto: evidencia });
    setEnviando(false);
    if (error) return avisar(error.message, 'error');
    const r = (data ?? {}) as { resultado?: string; cobrado?: number };
    if (r.resultado === 'por_aprobar') {
      avisar(noLlego ? 'Comprobante guardado. Queda pendiente hasta que llegue el pago o lo confirme Caja.'
        : 'Pagó de más. Caja debe aprobar el cobro.', 'ok');
    } else {
      avisar(`Pago confirmado: ${soles(Number(r.cobrado ?? falta))}`, 'ok');
      // 17-dic-2026 (datos 0051): el sello de su tarjeta, como en la Caja. Solo si la cita quedó
      // cobrada entera (la base lo mira); una vez por cita aunque la Caja también la toque.
      const sello = await sumarSelloDeCobro(companyId, citaId);
      if (sello) avisar(sello.texto, sello.tono);
    }
    alListo();
  }

  const boton = noLlego ? 'Dejar por aprobar' : deMas ? 'Mandar a aprobar'
    : recibido !== null && recibido < falta ? `Confirmar ${soles(recibido)} a cuenta` : 'Confirmar pago';

  return (
    <div className="mag-cobro" role="group" aria-label="Confirmar pago del lector">
      <div className="mag-cobro__cab">
        <b>Saldo pendiente {soles(falta)}</b>
        <button type="button" className="btn btn-ghost btn-sm" disabled={enviando} onClick={alCerrar} aria-label="Cerrar">
          <X size={14} />
        </button>
      </div>
      {!noLlego && <YapesQueLlegaron companyId={companyId} citaId={citaId} elegido={pago} alElegir={elegir} alInfo={setLector} />}
      {lector === null && <small>El lector no está activo. Confirma el cobro en Caja.</small>}
      {deMas && recibido !== null && <small className="mag-cobro__ojo">El cliente pagó {soles(recibido)}. Caja debe aprobar los {soles(recibido - falta)} de más.</small>}
      {noLlego && <small>Adjunta el comprobante para que Caja pueda revisarlo si el pago no llega al lector.</small>}
      {(noLlego || pago) && <FotoDelPago companyId={companyId} foto={foto} obligatoria={pideFoto} alFoto={setFoto} alLeyendo={setLeyendo} />}
      {otroMonto && <small className="mag-cobro__ojo">La foto dice {soles(foto?.monto ?? 0)}. El lector recibió {soles(recibido)}. Revisa cuál es el pago de tu cliente.</small>}
      {lector && (
        <div className="mia-acciones" style={{ justifyContent: 'flex-start' }}>
          {(pago || noLlego) && <button type="button" className="btn btn-primary btn-sm" disabled={!listo} onClick={() => void confirmar()}>
            <Check size={14} /> {enviando ? 'Guardando…' : boton}
          </button>}
          {!pago && <button type="button" className="btn btn-ghost btn-sm" disabled={enviando || leyendo}
            onClick={() => { setNoLlego(!noLlego); setFoto(null); }}>
            {noLlego ? 'Ver los pagos' : 'No llegó el pago'}
          </button>}
        </div>
      )}
    </div>
  );
}
