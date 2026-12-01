'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * «CORREGIR» UN COBRO · Caja › Cierre del día (datos 0037)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 1-dic-2026, Alvaro (The 24/7): un cobro mal apuntado no tenía vuelta atrás. Aquí, solo dueño o
 * administrador, dos cosas:
 *   · ¿Con qué se cobró? Cambiar el método (efectivo cuando fue Yape, o al revés).
 *   · Lo que entró por esta cita, pieza por pieza, cada una con «Quitar»: un pago a cuenta, un pago
 *     web aprobado por error (vuelve a «pagos web por validar»), uno del celular de cobros (lo
 *     suelta el lector) o el «Cobrada» de lo que faltaba.
 * Si la cita deja de estar pagada entera vuelve a «Por cobrar en caja», se le devuelve el sello de
 * su tarjeta (caja.devolverCita) y, si tenía boleta o factura, se avisa que hay que anularla.
 */
import { useState } from 'react';
import { Check, Undo2, X } from 'lucide-react';
import Confirmar from '@/components/panel/Confirmar';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import { supabase } from '@/lib/supabase/client';
import { METODO_LABEL, METODOS_CITA, etiquetaMetodo, type MetodoPago } from '@/lib/panel/metodosPago';
import { accion, mensaje } from '@/modules/fideliza/cliente/api';

type Origen = 'celular' | 'web' | 'barbero' | 'caja' | 'mia';
interface Pieza { id: string; monto: number; cuando: number | null; origen: Origen }
interface Detalle {
  id: string;
  servicio: string;
  metodo: string;
  cobrada: boolean;
  total: number;
  pagado: number;
  cobrada_resto: number;
  pagos: Pieza[];
  boleta: Boleta | null;
}
interface Boleta { tipo: string; serie: string; numero: number }
interface Resultado {
  accion: string;
  descobrada: boolean;
  falta?: number;
  boleta?: Boleta | null;
  cambio?: boolean;
  /** datos 0038: su comisión ya se pagó en un cierre. */
  cierre?: { empleado: string; pagado_at: string } | null;
}

const ORIGEN: Record<Origen, string> = {
  celular: 'Pago que leyó el celular de cobros',
  web: 'Pago web (comprobante aprobado)',
  barbero: 'Cobrado por el barbero',
  caja: 'Pago apuntado en la caja',
  mia: 'Pago verificado por Mia',
};
const QUE_PASA: Record<Origen, string> = {
  celular: 'El pago vuelve a la lista del celular de cobros, para asignarlo a la cita correcta.',
  web: 'El comprobante vuelve a «Pagos web por validar», para aprobarlo bien o rechazarlo.',
  barbero: 'Se borra el pago y su foto queda libre para el cobro correcto.',
  caja: 'Se borra el pago y su foto queda libre para el cobro correcto.',
  mia: 'Se borra el pago.',
};

const s2 = (n: number) => `S/ ${Number(n || 0).toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fecha = (seg: number | null) => {
  if (!seg) return '';
  const d = new Date(seg * 1000);
  return d.toLocaleString('es-PE', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};
const faltaSql = (m: string) => /PGRST202|Could not find the function/.test(m);

type Pregunta = { tipo: 'pago'; pieza: Pieza } | { tipo: 'cobrada'; monto: number };

export default function CorregirCobro({ companyId, citaId, cliente, alCerrar, alCambiar }: {
  companyId: string;
  citaId: string;
  cliente: string;
  alCerrar: () => void;
  alCambiar: () => void;
}) {
  const avisar = useAvisar();
  const [vuelta, setVuelta] = useState(0);
  const [ocupado, setOcupado] = useState(false);
  const [pregunta, setPregunta] = useState<Pregunta | null>(null);
  /** datos 0038: toda corrección lleva su porqué, que ve el dueño en el Cierre y en su celular. */
  const [motivo, setMotivo] = useState('');
  const conMotivo = motivo.trim().length >= 3;
  const { datos, error, cargando } = useCargar(async () => {
    const { data, error } = await supabase().rpc('caja_cobro_detalle', { p_company: companyId, p_cita: citaId });
    if (error) throw new Error(error.message);
    return data as Detalle;
  }, [companyId, citaId, vuelta]);

  async function corregir(p: { p_accion: string; p_metodo?: string; p_pago?: string }): Promise<Resultado | null> {
    setOcupado(true);
    try {
      const { data, error } = await supabase().rpc('caja_corregir_cobro', { p_company: companyId, p_cita: citaId, p_motivo: motivo.trim(), ...p });
      if (error) {
        avisar(faltaSql(error.message) ? 'Falta correr las migraciones datos 0037 y 0038 en Supabase.' : error.message, 'error');
        return null;
      }
      return data as Resultado;
    } finally {
      setOcupado(false);
    }
  }

  async function cambiarMetodo(m: MetodoPago) {
    if (!datos || datos.metodo === m) return;
    if (!conMotivo) return avisar('Primero escribe por qué corriges: lo verá el dueño.', 'espera');
    const r = await corregir({ p_accion: 'metodo', p_metodo: m });
    if (!r) return;
    avisar(`Método corregido: ${etiquetaMetodo(datos.metodo)} → ${METODO_LABEL[m]}.`, 'ok');
    setVuelta((x) => x + 1);
    alCambiar();
  }

  async function quitar() {
    if (!pregunta) return;
    const r = await corregir(pregunta.tipo === 'pago' ? { p_accion: 'quitar_pago', p_pago: pregunta.pieza.id } : { p_accion: 'quitar_cobrada' });
    setPregunta(null);
    if (!r) return;
    let texto = r.descobrada
      ? `Listo: la cita vuelve a «Por cobrar»${r.falta ? ` (faltan ${s2(r.falta)})` : ''}.`
      : `Listo: se quitó el pago${r.falta ? `. Faltan ${s2(r.falta)}` : ''}.`;
    let tono: 'ok' | 'espera' = 'ok';
    if (r.descobrada) {
      // El sello de su tarjeta, fuera: lo sumó el cobro que ya no está.
      try {
        const s = await accion<{ devueltas: number }>('caja.devolverCita', { companyId, citaId });
        if (s.devueltas > 0) texto += ' Se le quitó el sello de su tarjeta.';
      } catch (e) {
        texto += ` Su tarjeta no se pudo corregir (${mensaje(e)}): resta el sello en Fideliza › Clientes.`;
        tono = 'espera';
      }
      if (r.boleta) {
        texto += ` Tenía ${r.boleta.tipo} ${r.boleta.serie}-${r.boleta.numero}: anúlala en Caja › Boletas.`;
        tono = 'espera';
      }
      if (r.cierre) {
        const dia = new Date(r.cierre.pagado_at).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' });
        texto += ` Ojo: la comisión de esta atención ya se le pagó${r.cierre.empleado ? ` a ${r.cierre.empleado}` : ''} el ${dia}. Descuéntasela en el próximo pago.`;
        tono = 'espera';
      }
    }
    avisar(texto, tono);
    setVuelta((x) => x + 1);
    alCambiar();
  }

  const cabeza = (
    <div className="corregir__cabeza">
      <b>Corregir cobro · {cliente || 'Cliente'}</b>
      <button type="button" className="q-icon" aria-label="Cerrar" onClick={alCerrar}><X size={16} /></button>
    </div>
  );

  if (cargando && !datos) return <div className="corregir">{cabeza}<p className="muted">Cargando el cobro…</p></div>;
  if (error || !datos) {
    const m = error ? String(error) : '';
    return (
      <div className="corregir">
        {cabeza}
        <p className="vacio">{faltaSql(m) ? 'Para corregir cobros falta correr la migración datos 0037 en Supabase.' : `No se pudo leer el cobro: ${m}`}</p>
      </div>
    );
  }

  const piezas = datos.pagos.length + (datos.cobrada_resto > 0 ? 1 : 0);
  return (
    <div className="corregir">
      {cabeza}
      <p className="muted corregir__sub">
        {datos.servicio || 'Atención'} · total {s2(datos.total)} · {datos.cobrada ? 'cobrada' : `por cobrar, faltan ${s2(Math.max(0, datos.total - datos.pagado))}`}
      </p>

      <label className="corregir__motivo">
        <b>¿Por qué lo corriges?</b>
        <input type="text" maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)}
          placeholder="Ej.: fue Yape, no efectivo · cobré el ticket equivocado" />
        <small className="muted">Obligatorio. Queda en el Cierre del día y le llega al dueño.</small>
      </label>

      <div className="corregir__bloque">
        <b>¿Con qué se cobró?</b>
        <div className="corregir__metodos" role="group" aria-label="Método de pago">
          {METODOS_CITA.map((m) => (
            <button key={m} type="button" className={`fpill ${datos.metodo === m ? 'active' : ''}`} disabled={ocupado || (!conMotivo && datos.metodo !== m)}
              aria-pressed={datos.metodo === m} onClick={() => void cambiarMetodo(m)}>
              {datos.metodo === m && <Check size={13} aria-hidden="true" />} {METODO_LABEL[m]}
            </button>
          ))}
        </div>
        <small className="muted">Toca el correcto y la caja del día se recalcula.</small>
      </div>

      <div className="corregir__bloque">
        <b>Lo que entró por esta cita</b>
        {piezas === 0 && <p className="muted">No tiene cobros apuntados.</p>}
        {datos.pagos.map((p) => (
          <div className="corregir__pieza" key={p.id}>
            <span>
              {ORIGEN[p.origen] ?? 'Pago'}
              <small className="muted"> · {fecha(p.cuando)}</small>
            </span>
            <b>{s2(p.monto)}</b>
            <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado || !conMotivo} onClick={() => setPregunta({ tipo: 'pago', pieza: p })}>
              <Undo2 size={14} /> Quitar
            </button>
          </div>
        ))}
        {datos.cobrada_resto > 0 && (
          <div className="corregir__pieza">
            <span>
              «Cobrada»{datos.pagos.length ? ' (lo que faltaba)' : ''}
              <small className="muted"> · {etiquetaMetodo(datos.metodo)}</small>
            </span>
            <b>{s2(datos.cobrada_resto)}</b>
            <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado || !conMotivo}
              onClick={() => setPregunta({ tipo: 'cobrada', monto: datos.cobrada_resto })}>
              <Undo2 size={14} /> Quitar
            </button>
          </div>
        )}
        {piezas > 0 && (
          <small className="muted">
            Quitar saca ese dinero de la caja. Si la cita ya no queda pagada entera, vuelve a «Por cobrar en caja», se
            le quita el sello de su tarjeta y su comisión deja de contar hasta que se vuelva a cobrar.
          </small>
        )}
      </div>

      {pregunta && (
        <Confirmar
          titulo={pregunta.tipo === 'cobrada' ? '¿Deshacer este cobro?' : '¿Quitar este pago?'}
          textoConfirmar={`Sí, quitar ${s2(pregunta.tipo === 'cobrada' ? pregunta.monto : pregunta.pieza.monto)}`}
          peligro
          ocupado={ocupado}
          alCerrar={() => setPregunta(null)}
          alConfirmar={() => void quitar()}
          detalle={<>
            <p><b>{cliente || 'Cliente'}</b> · {datos.servicio || 'Atención'}</p>
            <p>
              {pregunta.tipo === 'cobrada'
                ? 'La cita vuelve a «Por cobrar en caja», como si no se hubiera cobrado. Cóbrala de nuevo cuando corresponda.'
                : QUE_PASA[pregunta.pieza.origen]}
            </p>
            <p className="muted">Motivo: «{motivo.trim()}»</p>
            {datos.boleta && <p>Tiene {datos.boleta.tipo} {datos.boleta.serie}-{datos.boleta.numero}: si la cita deja de estar cobrada, anúlala en Caja › Boletas.</p>}
          </>}
        />
      )}
    </div>
  );
}
