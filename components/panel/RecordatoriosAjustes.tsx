'use client';

/**
 * Ajustes › Tu panel › Oferta: «Recordatorios de mantenimiento» (datos 0046, 8-dic-2026).
 * El modo, el plazo general, el mensaje y el tope diario. El plazo de cada servicio va en el
 * catálogo (RecordarServicio). Lo cambian el dueño y el administrador. Sin la 0046 no sale.
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BellRing } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import {
  DIAS_GENERALES,
  MARCAS_MENSAJE,
  MODOS_RECORDATORIO,
  TEXTO_MODO_RECORDATORIO,
  TOPES,
  guardarAjustesRecordatorio,
  leerAjustesRecordatorio,
  textoDias,
  type ModoRecordatorio,
} from '@/lib/panel/recordatorios';
import './recordatorios.css';

export default function RecordatoriosAjustes({ companyId, negocio }: { companyId: string; negocio: string }) {
  const avisar = useAvisar();
  const { datos, releer } = useCargar(() => leerAjustesRecordatorio(companyId), [companyId]);
  const [modo, setModo] = useState<ModoRecordatorio>('apagado');
  const [dias, setDias] = useState(45);
  const [otroDias, setOtroDias] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [tope, setTope] = useState(30);
  const [otroTope, setOtroTope] = useState(false);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!datos) return;
    setModo(datos.modo);
    setDias(datos.dias);
    setOtroDias(!DIAS_GENERALES.includes(datos.dias));
    setMensaje(datos.mensaje || datos.mensaje_serie);
    setTope(datos.tope_diario);
    setOtroTope(!TOPES.includes(datos.tope_diario));
  }, [datos]);

  const cambiado = useMemo(() => {
    if (!datos) return false;
    const msg = mensaje.trim() === datos.mensaje_serie ? '' : mensaje.trim();
    return modo !== datos.modo || dias !== datos.dias || msg !== datos.mensaje || tope !== datos.tope_diario;
  }, [datos, modo, dias, mensaje, tope]);

  const ejemplo = useMemo(
    () =>
      (mensaje.trim() || datos?.mensaje_serie || '')
        .replaceAll('{nombre}', 'María')
        .replaceAll('{servicio}', 'extensiones')
        .replaceAll('{negocio}', negocio || 'tu negocio'),
    [mensaje, datos, negocio],
  );

  if (!datos) return null;
  const puede = datos.puede;

  async function guardar() {
    if (!dias || dias < 1 || dias > 730) return avisar('El plazo va de 1 a 730 días.', 'error');
    if (!tope || tope < 1 || tope > 500) return avisar('El tope diario va de 1 a 500 mensajes.', 'error');
    if (!mensaje.trim()) return avisar('Escribe el mensaje o usa el de serie.', 'error');
    setGuardando(true);
    try {
      await guardarAjustesRecordatorio(companyId, { modo, dias, mensaje: mensaje.trim(), tope_diario: tope });
      avisar(
        modo === 'apagado'
          ? 'Recordatorios apagados.'
          : modo === 'toque'
            ? 'Recordatorios con un toque: los verás cada día en el CRM.'
            : 'Recordatorios automáticos: salen cada mañana a tu nombre.',
        'ok',
      );
      releer();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo guardar.', 'error');
    } finally {
      setGuardando(false);
    }
  }

  function ponerMarca(m: string) {
    setMensaje((t) => (t.endsWith(' ') || !t ? t + m : `${t} ${m}`));
  }

  return (
    <div className="card panel active rec">
      <div className="sec">
        <h4>
          <BellRing /> Recordatorios de mantenimiento
        </h4>
        <small className="muted rec__intro">
          Pasado el plazo desde su última visita, le escribimos al cliente para que vuelva: el mantenimiento de extensiones, el
          retoque de color… Uno solo por tratamiento, y nada si ya tiene otra cita.
        </small>
        {!puede && <p className="muted rec__nota">Lo cambia el dueño o el administrador.</p>}

        <div className="opciones opciones--3" role="radiogroup" aria-label="Cómo se envían">
          {MODOS_RECORDATORIO.map((m) => (
            <button key={m} type="button" className={`opcion ${modo === m ? 'on' : ''}`} role="radio" aria-checked={modo === m}
              disabled={!puede || guardando} onClick={() => setModo(m)}>
              <b>{TEXTO_MODO_RECORDATORIO[m].titulo}</b>
              <small>{TEXTO_MODO_RECORDATORIO[m].detalle}</small>
            </button>
          ))}
        </div>

        {modo !== 'apagado' && (
          <>
            <p className="rec__titulo">¿A los cuántos días de la visita?</p>
            <div className="rec__chips">
              {DIAS_GENERALES.map((d) => (
                <button key={d} type="button" className={`fpill ${!otroDias && dias === d ? 'active' : ''}`} disabled={!puede}
                  onClick={() => { setOtroDias(false); setDias(d); }}>
                  {textoDias(d)}
                </button>
              ))}
              <button type="button" className={`fpill ${otroDias ? 'active' : ''}`} disabled={!puede} onClick={() => setOtroDias(true)}>Otro…</button>
              {otroDias && (
                <label className="rec__otro">
                  <input className="input" type="number" min={1} max={730} value={dias || ''} disabled={!puede}
                    onChange={(e) => setDias(Number(e.target.value))} aria-label="Días" />
                  días
                </label>
              )}
            </div>
            <small className="muted rec__ayuda">
              Es el plazo de todos los servicios. Si uno necesita otro (por ejemplo, extensiones a las 6 semanas), cámbialo en su
              ficha del <Link href="/panel/catalogo">Catálogo</Link>, donde también puedes dejarlo sin recordatorio.
            </small>

            <p className="rec__titulo">El mensaje</p>
            <textarea className="input rec__mensaje" rows={3} maxLength={1000} value={mensaje} disabled={!puede}
              onChange={(e) => setMensaje(e.target.value)} />
            <div className="rec__chips">
              {MARCAS_MENSAJE.map((m) => (
                <button key={m} type="button" className="fpill" disabled={!puede} onClick={() => ponerMarca(m)}>+ {m}</button>
              ))}
              {mensaje.trim() !== datos.mensaje_serie && (
                <button type="button" className="fpill" disabled={!puede} onClick={() => setMensaje(datos.mensaje_serie)}>Usar el de serie</button>
              )}
            </div>
            <div className="rec__ejemplo">
              <span>Así le llega:</span>
              {ejemplo}
            </div>

            {modo === 'automatico' && (
              <>
                <p className="rec__titulo">¿Cuántos como máximo al día?</p>
                <div className="rec__chips">
                  {TOPES.map((t) => (
                    <button key={t} type="button" className={`fpill ${!otroTope && tope === t ? 'active' : ''}`} disabled={!puede}
                      onClick={() => { setOtroTope(false); setTope(t); }}>
                      {t}
                    </button>
                  ))}
                  <button type="button" className={`fpill ${otroTope ? 'active' : ''}`} disabled={!puede} onClick={() => setOtroTope(true)}>Otro…</button>
                  {otroTope && (
                    <label className="rec__otro">
                      <input className="input" type="number" min={1} max={500} value={tope || ''} disabled={!puede}
                        onChange={(e) => setTope(Number(e.target.value))} aria-label="Mensajes al día" />
                      al día
                    </label>
                  )}
                </div>
                <small className="muted rec__ayuda">
                  Salen cada mañana a las 9:00 por el WhatsApp del negocio, a nombre de quien los deja en automático. Lo que pase
                  del tope sale al día siguiente.
                </small>
              </>
            )}
          </>
        )}

        {datos.modo !== 'apagado' && !cambiado && (
          <p className="rec__estado">
            {datos.modo === 'toque' ? (
              datos.pendientes > 0 ? (
                <>Hoy tocan <b>{datos.pendientes}</b>. <Link href="/panel/crm">Mandarlos desde el CRM</Link></>
              ) : (
                <>Hoy no le toca a nadie.</>
              )
            ) : (
              <>Por salir: <b>{datos.pendientes}</b></>
            )}
            {' · '}Enviados en los últimos 7 días: <b>{datos.enviados_7d}</b>
          </p>
        )}

        {puede && (
          <div className="rec__acciones">
            <button type="button" className="btn btn-primary" disabled={!cambiado || guardando} onClick={() => void guardar()}>
              {guardando ? 'Guardando…' : 'Guardar recordatorios'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
