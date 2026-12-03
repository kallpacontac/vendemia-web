'use client';

/**
 * «Nuevo cliente», el mismo en la Caja y en Clientes (3-dic-2026; antes eran dos copias).
 *
 *   · Si ese celular ya tiene tarjeta, se dice de quién es ANTES de crear otra: casi siempre es la
 *     misma persona, y con dos tarjetas sus sellos se reparten. «Es otra persona» la crea igual (la
 *     mamá que saca la del hijo con su número). En la página pública eso ya no se puede.
 *   · Después, «¿Quién le recomendó?» (ui/QuienRecomendo).
 */
import { useState } from 'react';
import { useAvisar } from '@/components/panel/Avisos';
import { Qr } from '@/modules/fideliza/ui/Estados';
import QuienRecomendo from '@/modules/fideliza/ui/QuienRecomendo';
import { accion, mensaje, nuevaClave } from '@/modules/fideliza/cliente/api';
import { urlTarjeta } from '@/modules/fideliza/dominio/config';

export interface TarjetaExistente { id: string; public_code: string; alias: string | null }

export default function AltaCliente({ companyId, via, inicial, conCorreo = false, alCrear, alAnotar, abrir, alCerrar }: {
  companyId: string;
  via: 'panel' | 'caja';
  inicial?: { alias?: string; phone?: string };
  conCorreo?: boolean;
  alCrear: (codigo: string) => void;
  /** El nuevo acaba de recibir un regalo por recomendación: quien lo enseña, que lo relea. */
  alAnotar?: (codigo: string) => void;
  abrir: (t: TarjetaExistente) => void;
  alCerrar: () => void;
}) {
  const avisar = useAvisar();
  const [b, setB] = useState({ alias: inicial?.alias ?? '', phone: inicial?.phone ?? '', email: '', verificado: false });
  const [clave] = useState(nuevaClave);
  const [ocupado, setOcupado] = useState(false);
  const [enUso, setEnUso] = useState<TarjetaExistente[]>([]);
  const [hecho, setHecho] = useState<null | { id: string | null; code: string; token: string | null }>(null);

  async function crear(aunqueExista = false) {
    setOcupado(true);
    try {
      if (b.phone.trim() && !aunqueExista) {
        // Si no se puede buscar (sin permiso o sin red), se crea como siempre.
        const ya = await accion<TarjetaExistente[]>('caja.buscar', { companyId, q: b.phone.trim() }).catch(() => []);
        if (ya.length) return setEnUso(ya);
      }
      const r = await accion<{ member_id?: string; public_code: string; card_token: string | null }>('miembro.crear', {
        companyId, alias: b.alias, phone: b.phone, ...(conCorreo ? { email: b.email } : {}), verified: b.verificado, creationKey: clave, via,
      });
      setHecho({ id: r.member_id ?? null, code: r.public_code, token: r.card_token });
      alCrear(r.public_code);
    } catch (e) {
      avisar(mensaje(e), 'error');
    } finally {
      setOcupado(false);
    }
  }

  if (hecho) {
    return (
      <div className="card" style={{ marginBottom: 14, maxWidth: 560 }}>
        <b>Tarjeta creada: <span className="fz-mono">{hecho.code}</span></b>
        {hecho.token ? (
          <>
            <p className="fz-def">Que la escanee con su celular para abrirla y guardarla. Este QR solo sale ahora.</p>
            <Qr valor={urlTarjeta(hecho.token)} tam={220} />
            {via === 'panel' && <input className="input" aria-label="Enlace de su tarjeta" readOnly value={urlTarjeta(hecho.token)} onFocus={(e) => e.target.select()} style={{ marginTop: 8 }} />}
          </>
        ) : (
          <p className="fz-def">Ya estaba creada. Para dársela, ábrela y usa «Problemas con su tarjeta».</p>
        )}
        {hecho.id && b.phone.trim() && (
          <QuienRecomendo companyId={companyId} memberId={hecho.id} nombre={b.alias.trim() || 'El nuevo'} alAnotar={() => alAnotar?.(hecho.code)} />
        )}
        <button className="btn btn-ghost btn-sm" style={{ marginTop: 10 }} onClick={alCerrar}>Cerrar</button>
      </div>
    );
  }

  return (
    <div className="card" style={{ marginBottom: 14, maxWidth: 560 }}>
      <b>Nuevo cliente</b>
      <div className="fz-campo" style={{ marginTop: 10 }}>
        <label className="field-label" htmlFor="fz-alta-nombre">Nombre (opcional)</label>
        <input id="fz-alta-nombre" className="input" maxLength={40} value={b.alias} onChange={(e) => setB({ ...b, alias: e.target.value })} />
      </div>
      <div className="fz-campo">
        <label className="field-label" htmlFor="fz-alta-tel">Celular (opcional)</label>
        <input id="fz-alta-tel" className="input" inputMode="tel" maxLength={20} placeholder="987 654 321" value={b.phone} onChange={(e) => { setB({ ...b, phone: e.target.value }); setEnUso([]); }} />
        <small>Sirve para encontrarle en la Caja.</small>
      </div>
      {conCorreo && (
        <div className="fz-campo">
          <label className="field-label" htmlFor="fz-alta-correo">Correo (opcional)</label>
          <input id="fz-alta-correo" className="input" type="email" maxLength={120} value={b.email} onChange={(e) => setB({ ...b, email: e.target.value })} />
        </div>
      )}
      {(b.phone.trim() || b.email.trim()) && !enUso.length && (
        <label className="check-inline" style={{ display: 'block', marginBottom: 12 }}>
          <input type="checkbox" checked={b.verificado} onChange={(e) => setB({ ...b, verificado: e.target.checked })} /> Comprobé en persona que es suyo
        </label>
      )}
      {enUso.length > 0 ? (
        <div className="fz-enuso" role="alert">
          <b>Ese celular ya tiene tarjeta</b>
          {enUso.slice(0, 4).map((t) => (
            <button key={t.id} type="button" className="btn btn-primary" onClick={() => abrir(t)}>
              Es {t.alias?.trim() || t.public_code}: abrir su tarjeta
            </button>
          ))}
          <button type="button" className="btn btn-ghost" disabled={ocupado} onClick={() => void crear(true)}>
            Es otra persona: crear igual
          </button>
        </div>
      ) : (
        <div className="fz-fila">
          <button className="btn btn-primary" disabled={ocupado} onClick={() => void crear()}>{ocupado ? 'Creando…' : 'Crear tarjeta'}</button>
          <button className="btn btn-ghost" onClick={alCerrar}>Cancelar</button>
        </div>
      )}
    </div>
  );
}
