'use client';

/**
 * Ajustes › Tu panel › Oferta: «Recordatorios de mantenimiento» (datos 0046 + 0047, 8-dic-2026).
 *
 * En pasos, como se piensa: 1 cómo se envían · 2 cuándo · 3 qué dice · 4 a qué hora y cuántos
 * (solo automático). Abajo, en una frase, cómo queda, y a quién le toca hoy. El plazo de cada
 * servicio va en el catálogo (RecordarServicio). Lo cambian el dueño y el administrador.
 * Sin la 0046 no sale; sin la 0047 no se elige la hora (sale a las 9).
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BellRing, ChevronDown, ChevronUp } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import {
  DIAS_GENERALES,
  HORAS,
  HORAS_POSIBLES,
  esHoraDeNoche,
  MARCAS_MENSAJE,
  MODOS_RECORDATORIO,
  TEXTO_MODO_RECORDATORIO,
  TOPES,
  guardarAjustesRecordatorio,
  haceCuanto,
  leerAjustesRecordatorio,
  recordatoriosDeHoy,
  textoDias,
  textoHora,
  type ModoRecordatorio,
  type RecordatorioDeHoy,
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
  const [hora, setHora] = useState(9);
  const [otraHora, setOtraHora] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [verLista, setVerLista] = useState(false);
  const [lista, setLista] = useState<RecordatorioDeHoy[] | null>(null);

  useEffect(() => {
    if (!datos) return;
    setModo(datos.modo);
    setDias(datos.dias);
    setOtroDias(!DIAS_GENERALES.includes(datos.dias));
    setMensaje(datos.mensaje || datos.mensaje_serie);
    setTope(datos.tope_diario);
    setOtroTope(!TOPES.includes(datos.tope_diario));
    setHora(datos.hora ?? 9);
    setOtraHora(!HORAS.includes(datos.hora ?? 9));
    setLista(null);
    setVerLista(false);
  }, [datos]);

  const conHora = datos?.hora != null;
  const cambiado = useMemo(() => {
    if (!datos) return false;
    const msg = mensaje.trim() === datos.mensaje_serie ? '' : mensaje.trim();
    return (
      modo !== datos.modo || dias !== datos.dias || msg !== datos.mensaje || tope !== datos.tope_diario || (conHora && hora !== datos.hora)
    );
  }, [datos, modo, dias, mensaje, tope, hora, conHora]);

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
    if (!dias || dias < 1 || dias > 730) return avisar('Los días van de 1 a 730.', 'error');
    if (!tope || tope < 1 || tope > 500) return avisar('El máximo al día va de 1 a 500 mensajes.', 'error');
    if (!mensaje.trim()) return avisar('Escribe el mensaje o usa el de serie.', 'error');
    setGuardando(true);
    try {
      await guardarAjustesRecordatorio(companyId, {
        modo,
        dias,
        mensaje: mensaje.trim(),
        tope_diario: tope,
        ...(conHora ? { hora } : {}),
      });
      avisar(
        modo === 'apagado'
          ? 'Recordatorios apagados.'
          : modo === 'toque'
            ? 'Listo: cada día verás en el CRM a quién le toca.'
            : `Listo: salen solos cada día a las ${textoHora(conHora ? hora : 9)}.`,
        'ok',
      );
      releer();
    } catch (e) {
      avisar(e instanceof Error ? e.message : 'No se pudo guardar.', 'error');
    } finally {
      setGuardando(false);
    }
  }

  async function abrirLista() {
    const abrir = !verLista;
    setVerLista(abrir);
    if (abrir && lista === null) {
      try {
        setLista(await recordatoriosDeHoy(companyId));
      } catch (e) {
        avisar(e instanceof Error ? e.message : 'No se pudo cargar la lista.', 'error');
        setVerLista(false);
      }
    }
  }

  const ponerMarca = (m: string) => setMensaje((t) => (t.endsWith(' ') || !t ? t + m : `${t} ${m}`));
  const horaFinal = conHora ? hora : 9;

  const resumen =
    modo === 'apagado'
      ? 'No se le escribe a nadie.'
      : modo === 'toque'
        ? `Cada día, en el CRM, verás a quién le toca volver (a los ${textoDias(dias)} de su última visita, o el plazo de su servicio). Tú revisas el mensaje y lo envías.`
        : `Cada día, desde las ${textoHora(horaFinal)}, le escribimos solos por WhatsApp a quien le toca volver (a los ${textoDias(dias)} de su última visita, o el plazo de su servicio). Hasta ${tope} mensajes al día; los demás salen al día siguiente.`;

  return (
    <div className="card panel active rec">
      <div className="sec">
        <h4>
          <BellRing /> Recordatorios de mantenimiento
        </h4>
        <small className="muted rec__intro">
          Le escribimos al cliente cuando le toca volver: el mantenimiento de extensiones, el retoque de color… Uno solo por visita, y
          nada si ya tiene otra cita.
        </small>
        {!puede && <p className="muted rec__nota">Lo cambia el dueño o el administrador.</p>}

        <p className="rec__titulo"><span className="rec__paso">1</span> ¿Cómo se envían?</p>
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
            <p className="rec__titulo"><span className="rec__paso">2</span> ¿Cuándo le escribimos?</p>
            <div className="rec__chips" role="radiogroup" aria-label="Días después de la visita">
              <span className="rec__prefijo">A los</span>
              {DIAS_GENERALES.map((d) => (
                <button key={d} type="button" className={`fpill ${!otroDias && dias === d ? 'active' : ''}`} disabled={!puede}
                  onClick={() => { setOtroDias(false); setDias(d); }}>
                  {textoDias(d)}
                </button>
              ))}
              <button type="button" className={`fpill ${otroDias ? 'active' : ''}`} disabled={!puede} onClick={() => setOtroDias(true)}>Otro…</button>
              {otroDias && (
                <label className="rec__otro">
                  <input className="input" type="number" min={1} max={730} value={dias || ''} disabled={!puede} autoFocus
                    onChange={(e) => setDias(Number(e.target.value))} aria-label="Días" />
                  días
                </label>
              )}
            </div>
            <small className="muted rec__ayuda">
              De su última visita. Vale para todos los servicios; si uno necesita otro plazo (extensiones a las 6 semanas, por
              ejemplo) o ninguno, cámbialo en su ficha del <Link href="/panel/catalogo">Catálogo</Link>.
            </small>

            <p className="rec__titulo"><span className="rec__paso">3</span> ¿Qué le decimos?</p>
            <textarea className="input rec__mensaje" rows={3} maxLength={1000} value={mensaje} disabled={!puede}
              onChange={(e) => setMensaje(e.target.value)} aria-label="Mensaje del recordatorio" />
            <div className="rec__chips">
              <span className="rec__prefijo">Agregar:</span>
              {MARCAS_MENSAJE.map((m) => (
                <button key={m} type="button" className="fpill" disabled={!puede} onClick={() => ponerMarca(m)}>
                  {m === '{nombre}' ? 'su nombre' : m === '{servicio}' ? 'el servicio' : 'tu negocio'}
                </button>
              ))}
              {mensaje.trim() !== datos.mensaje_serie && (
                <button type="button" className="fpill" disabled={!puede} onClick={() => setMensaje(datos.mensaje_serie)}>Volver al de serie</button>
              )}
            </div>
            <div className="rec__ejemplo">
              <span>Así le llega a una clienta:</span>
              {ejemplo}
            </div>

            {modo === 'automatico' && (
              <>
                <p className="rec__titulo"><span className="rec__paso">4</span> ¿A qué hora y cuántos al día?</p>
                {conHora && (
                  <div className="rec__chips" role="radiogroup" aria-label="Hora del envío">
                    <span className="rec__prefijo">Desde las</span>
                    {HORAS.map((h) => (
                      <button key={h} type="button" className={`fpill ${!otraHora && hora === h ? 'active' : ''}`} disabled={!puede}
                        onClick={() => { setOtraHora(false); setHora(h); }}>
                        {textoHora(h)}
                      </button>
                    ))}
                    <button type="button" className={`fpill ${otraHora ? 'active' : ''}`} disabled={!puede} onClick={() => setOtraHora(true)}>Otra…</button>
                    {otraHora && (
                      <select className="input rec__hora" value={hora} disabled={!puede} onChange={(e) => setHora(Number(e.target.value))} aria-label="Hora">
                        {HORAS_POSIBLES.map((h) => <option key={h} value={h}>{textoHora(h)}</option>)}
                      </select>
                    )}
                  </div>
                )}
                {conHora && esHoraDeNoche(hora) && (
                  <p className="rec__noche" role="note">
                    🌙 A las {textoHora(hora)} algunos clientes lo pueden tomar como invasivo. Si tu negocio atiende a esa hora
                    (un bar, una licorería), está bien; si no, te recomendamos de día, entre 8 a. m. y 6 p. m.
                  </p>
                )}
                <div className="rec__chips" role="radiogroup" aria-label="Máximo al día" style={{ marginTop: conHora ? 10 : 0 }}>
                  <span className="rec__prefijo">Hasta</span>
                  {TOPES.map((t) => (
                    <button key={t} type="button" className={`fpill ${!otroTope && tope === t ? 'active' : ''}`} disabled={!puede}
                      onClick={() => { setOtroTope(false); setTope(t); }}>
                      {t}
                    </button>
                  ))}
                  <button type="button" className={`fpill ${otroTope ? 'active' : ''}`} disabled={!puede} onClick={() => setOtroTope(true)}>Otro…</button>
                  {otroTope && (
                    <label className="rec__otro">
                      <input className="input" type="number" min={1} max={500} value={tope || ''} disabled={!puede} autoFocus
                        onChange={(e) => setTope(Number(e.target.value))} aria-label="Mensajes al día" />
                    </label>
                  )}
                  <span className="rec__prefijo">mensajes al día</span>
                </div>
                <small className="muted rec__ayuda">
                  Salen por el WhatsApp del negocio. El máximo cuida tu número: enviar muchos de golpe puede hacer
                  que WhatsApp lo bloquee.
                </small>
              </>
            )}
          </>
        )}

        <div className={`rec__resumen ${modo === 'apagado' ? 'rec__resumen--off' : ''}`}>
          <b>Así queda:</b> {resumen}
        </div>

        {datos.modo !== 'apagado' && !cambiado && (
          <div className="rec__hoy">
            <p className="rec__estado">
              {datos.pendientes > 0 ? (
                <>
                  {datos.modo === 'toque' ? 'Hoy les toca a ' : 'Por salir hoy: '}
                  <b>{datos.pendientes}</b> {datos.pendientes === 1 ? 'cliente' : 'clientes'} ·{' '}
                  <button type="button" className="rec__link" onClick={() => void abrirLista()}>
                    {verLista ? 'Ocultar' : 'Ver quiénes'} {verLista ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  </button>
                  {datos.modo === 'toque' && <> · <Link href="/panel/crm">Enviarlos desde el CRM</Link></>}
                </>
              ) : (
                <>Hoy no le toca a nadie.</>
              )}
              {datos.enviados_hoy != null && datos.enviados_hoy > 0 && <> · Enviados hoy: <b>{datos.enviados_hoy}</b></>}
              {' · '}En los últimos 7 días: <b>{datos.enviados_7d}</b>
            </p>
            {verLista && (
              <ul className="rec__lista">
                {lista === null ? (
                  <li className="muted">Cargando…</li>
                ) : (
                  lista.map((r) => (
                    <li key={`${r.appointment_id}:${r.catalog_id}`}>
                      <b>{r.nombre || r.telefono}</b> · {r.servicio} · vino {haceCuanto(r.visita)}
                    </li>
                  ))
                )}
              </ul>
            )}
          </div>
        )}

        {puede && (
          <div className="rec__acciones">
            {cambiado && <span className="rec__sin-guardar">Tienes cambios sin guardar</span>}
            <button type="button" className="btn btn-primary" disabled={!cambiado || guardando} onClick={() => void guardar()}>
              {guardando ? 'Guardando…' : 'Guardar recordatorios'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
