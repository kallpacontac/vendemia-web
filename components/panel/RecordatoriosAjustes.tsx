'use client';

/**
 * «Recordatorios de mantenimiento» (datos 0046 + 0047 + 0048, 8-dic-2026). Vive en Fideliza ›
 * Promociones › «Para que vuelvan» (enFideliza) junto a «¿Te toca volver?», que ya no le llega a
 * quien recibe este (fideliza 0034). Sin club de Fideliza, en Ajustes (RecordatoriosEnAjustes).
 *
 * En pasos, como se piensa: 1 cómo se envían · 2 cuándo · 3 qué dice · 4 y si no reserva (datos
 * 0050: hasta 1, 2, 3 o hasta que reserve, cada tantos días, con su texto) · 5 por dónde le llega
 * (datos 0049: su tarjeta, su correo o WhatsApp, el primero que tenga) · 6 a qué hora y cuántos
 * por WhatsApp (solo automático; la tarjeta y el correo no tienen tope). Abajo, en una frase,
 * cómo queda, y a quién le toca hoy. El plazo de cada
 * servicio va en el catálogo (RecordarServicio). Lo cambian el dueño y el administrador.
 * Sin la 0046 no sale; sin la 0047 no se elige la hora (sale a las 9).
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BellRing, ChevronDown, ChevronUp } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import {
  CADA_DIAS,
  CANALES_RECORDATORIO,
  REPETIR,
  TEXTO_CANAL,
  guardarCanalesRecordatorio,
  guardarSucesivosRecordatorio,
  ordinal,
  textoRepetir,
  type CanalesRecordatorio,
  DIAS_GENERALES,
  HORAS,
  HORAS_POSIBLES,
  horaFueraDeAtencion,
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
  textoMinutos,
  type ModoRecordatorio,
  type RecordatorioDeHoy,
} from '@/lib/panel/recordatorios';
import './recordatorios.css';

export default function RecordatoriosAjustes({
  companyId, negocio, enFideliza = false,
}: { companyId: string; negocio: string; enFideliza?: boolean }) {
  const avisar = useAvisar();
  const { datos, releer } = useCargar(() => leerAjustesRecordatorio(companyId), [companyId]);
  const [modo, setModo] = useState<ModoRecordatorio>('apagado');
  const [dias, setDias] = useState(45);
  const [otroDias, setOtroDias] = useState(false);
  const [mensaje, setMensaje] = useState('');
  const [tope, setTope] = useState(30);
  const [otroTope, setOtroTope] = useState(false);
  const [hora, setHora] = useState<number | null>(9);
  const [otraHora, setOtraHora] = useState(false);
  /** null = falta la 0049: todo por WhatsApp y no se enseña el paso. */
  const [canales, setCanales] = useState<CanalesRecordatorio | null>(null);
  /** Sucesivos (0050). repetir null = falta la 0050 y no se enseña el paso. */
  const [repetir, setRepetir] = useState<number | null>(null);
  const [cada, setCada] = useState(7);
  const [otroCada, setOtroCada] = useState(false);
  const [mensajeOtra, setMensajeOtra] = useState('');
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
    // undefined = falta la 0047 (las 9); null = al abrir (0048).
    const h = datos.hora === undefined ? 9 : datos.hora;
    setHora(h);
    setOtraHora(h != null && !HORAS.includes(h));
    setCanales(datos.canales ?? null);
    setRepetir(datos.repetir ?? null);
    setCada(datos.cada_dias ?? 7);
    setOtroCada(datos.cada_dias != null && !CADA_DIAS.includes(datos.cada_dias));
    setMensajeOtra(datos.mensaje_otra || datos.mensaje_otra_serie || '');
    setLista(null);
    setVerLista(false);
  }, [datos]);

  // Llegando con #recordatorios (desde el catálogo o Ajustes), se baja hasta aquí al cargar.
  useEffect(() => {
    if (datos && window.location.hash === '#recordatorios') {
      document.getElementById('recordatorios')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [datos]);

  const conHora = datos != null && datos.hora !== undefined;
  /** Con la 0048 se puede elegir «Al abrir», según el horario de atención. */
  const conAbrir = datos != null && datos.abre !== undefined;
  const canalesCambiados =
    datos?.canales != null && canales != null && CANALES_RECORDATORIO.some((c) => canales[c] !== datos.canales![c]);
  const sucesivosCambiados =
    datos?.repetir != null && repetir != null &&
    (repetir !== datos.repetir || cada !== datos.cada_dias ||
      (mensajeOtra.trim() === datos.mensaje_otra_serie ? '' : mensajeOtra.trim()) !== (datos.mensaje_otra ?? ''));
  const cambiado = useMemo(() => {
    if (!datos) return false;
    const msg = mensaje.trim() === datos.mensaje_serie ? '' : mensaje.trim();
    return (
      modo !== datos.modo || dias !== datos.dias || msg !== datos.mensaje || tope !== datos.tope_diario || (conHora && hora !== datos.hora) ||
      canalesCambiados || sucesivosCambiados
    );
  }, [datos, modo, dias, mensaje, tope, hora, conHora, canalesCambiados, sucesivosCambiados]);
  /** Sin la 0049, todo sale por WhatsApp. */
  const porWhatsapp = canales == null || canales.whatsapp;

  const ejemplo = useMemo(
    () =>
      (mensaje.trim() || datos?.mensaje_serie || '')
        .replaceAll('{nombre}', 'María')
        .replaceAll('{servicio}', 'extensiones')
        .replaceAll('{negocio}', negocio || 'tu negocio'),
    [mensaje, datos, negocio],
  );

  const ejemploOtra = (mensajeOtra.trim() || datos?.mensaje_otra_serie || '')
    .replaceAll('{nombre}', 'María')
    .replaceAll('{servicio}', 'extensiones')
    .replaceAll('{negocio}', negocio || 'tu negocio');

  if (!datos) return null;
  const puede = datos.puede;
  const maxSinTope = datos.max_sin_tope ?? 6;

  async function guardar() {
    if (!dias || dias < 1 || dias > 730) return avisar('Los días van de 1 a 730.', 'error');
    if (!tope || tope < 1 || tope > 500) return avisar('El máximo al día va de 1 a 500 mensajes.', 'error');
    if (!mensaje.trim()) return avisar('Escribe el mensaje o usa el de serie.', 'error');
    if (canales && !CANALES_RECORDATORIO.some((c) => canales[c])) return avisar('Deja al menos un canal prendido.', 'error');
    if (repetir != null && repetir !== 1) {
      if (!cada || cada < 1 || cada > 60) return avisar('Entre uno y otro van de 1 a 60 días.', 'error');
      if (!mensajeOtra.trim()) return avisar('Escribe el mensaje de los siguientes o usa el de serie.', 'error');
    }
    setGuardando(true);
    try {
      if (canalesCambiados && canales) await guardarCanalesRecordatorio(companyId, canales);
      if (sucesivosCambiados && repetir != null) {
        await guardarSucesivosRecordatorio(companyId, { repetir, cada_dias: cada, mensaje_otra: mensajeOtra.trim() });
      }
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
            : `Listo: salen solos ${hora == null ? 'cada día que abres, al abrir' : `cada día a las ${textoHora(conHora ? hora : 9)}`}.`,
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
  const ponerMarcaOtra = (m: string) => setMensajeOtra((t) => (t.endsWith(' ') || !t ? t + m : `${t} ${m}`));
  const conSucesivos = repetir != null;
  const pasoCanales = conSucesivos ? 5 : 4;
  const pasoHora = (canales ? pasoCanales + 1 : pasoCanales);
  /** «Si no reserva, otro a la semana, hasta 3 en total.» */
  const insiste =
    repetir == null || repetir === 1
      ? ''
      : ` Si no reserva, le llega otro ${cada % 7 === 0 ? `cada ${textoDias(cada)}` : `a los ${cada} días`}, ${repetir === 0 ? `hasta que reserve (máximo ${maxSinTope})` : `hasta ${repetir} en total`}.`;
  const horaFinal = conHora ? hora : 9;
  const conHorario = datos.abre != null && datos.cierra != null;
  const cuando =
    horaFinal == null
      ? conHorario
        ? 'Cada día que abres, apenas abres y mientras sigas abierto'
        : 'Cada día, desde las 9 a. m.'
      : `Cada día, desde las ${textoHora(horaFinal)}`;

  const prendidos = canales ? CANALES_RECORDATORIO.filter((c) => canales[c]) : (['whatsapp'] as const);
  const nombreCanal = (c: (typeof CANALES_RECORDATORIO)[number]) =>
    c === 'tarjeta' ? 'a su tarjeta' : c === 'correo' ? 'a su correo' : 'por WhatsApp';
  const porDonde =
    prendidos.length === 1
      ? nombreCanal(prendidos[0])
      : prendidos.map((c, i) => (i === 0 ? nombreCanal(c) : `${i > 1 ? 'si tampoco' : prendidos[0] === 'tarjeta' ? 'si no la tiene' : 'si no lo tiene'}, ${nombreCanal(c)}`)).join('; ');

  const resumen =
    modo === 'apagado'
      ? 'No se le escribe a nadie.'
      : modo === 'toque'
        ? `Cada día, en el CRM, verás a quién le toca volver (a los ${textoDias(dias)} de su última visita, o el plazo de su servicio).${insiste} Tú revisas el mensaje y lo envías.`
        : `${cuando}, le escribimos solos ${porDonde} a quien le toca volver (a los ${textoDias(dias)} de su última visita, o el plazo de su servicio).${insiste}${porWhatsapp ? ` Por WhatsApp, hasta ${tope} al día; los demás salen al día siguiente.` : ''}`;

  return (
    <div className={enFideliza ? 'rec rec--fz' : 'card panel active rec'}>
      <div className="sec">
        <h4>
          <BellRing /> Recordatorios de mantenimiento
        </h4>
        <small className="muted rec__intro">
          Le escribimos al cliente cuando le toca volver: el mantenimiento de extensiones, el retoque de color…{' '}
          {conSucesivos ? 'Si no reserva, le insistimos las veces que elijas' : 'Uno solo por visita'}, y nada si ya tiene otra cita.
          {enFideliza && ' A quien le llega este ya no le llega además «¿Te toca volver?».'}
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

            {conSucesivos && (
              <>
                <p className="rec__titulo"><span className="rec__paso">4</span> ¿Y si no reserva?</p>
                <div className="rec__chips" role="radiogroup" aria-label="Cuántos recordatorios">
                  {REPETIR.map((n) => (
                    <button key={n} type="button" className={`fpill ${repetir === n ? 'active' : ''}`} disabled={!puede}
                      onClick={() => setRepetir(n)}>
                      {textoRepetir(n, maxSinTope)}
                    </button>
                  ))}
                </div>
                {repetir !== 1 && (
                  <>
                    <div className="rec__chips" role="radiogroup" aria-label="Días entre uno y otro" style={{ marginTop: 10 }}>
                      <span className="rec__prefijo">El siguiente a los</span>
                      {CADA_DIAS.map((d) => (
                        <button key={d} type="button" className={`fpill ${!otroCada && cada === d ? 'active' : ''}`} disabled={!puede}
                          onClick={() => { setOtroCada(false); setCada(d); }}>
                          {textoDias(d)}
                        </button>
                      ))}
                      <button type="button" className={`fpill ${otroCada ? 'active' : ''}`} disabled={!puede} onClick={() => setOtroCada(true)}>Otro…</button>
                      {otroCada && (
                        <label className="rec__otro">
                          <input className="input" type="number" min={1} max={60} value={cada || ''} disabled={!puede} autoFocus
                            onChange={(e) => setCada(Number(e.target.value))} aria-label="Días entre uno y otro" />
                          días
                        </label>
                      )}
                    </div>
                    <textarea className="input rec__mensaje" rows={2} maxLength={1000} value={mensajeOtra} disabled={!puede}
                      onChange={(e) => setMensajeOtra(e.target.value)} aria-label="Mensaje de los siguientes" style={{ marginTop: 10 }} />
                    <div className="rec__chips">
                      <span className="rec__prefijo">Agregar:</span>
                      {MARCAS_MENSAJE.map((m) => (
                        <button key={m} type="button" className="fpill" disabled={!puede} onClick={() => ponerMarcaOtra(m)}>
                          {m === '{nombre}' ? 'su nombre' : m === '{servicio}' ? 'el servicio' : 'tu negocio'}
                        </button>
                      ))}
                      {datos.mensaje_otra_serie && mensajeOtra.trim() !== datos.mensaje_otra_serie && (
                        <button type="button" className="fpill" disabled={!puede} onClick={() => setMensajeOtra(datos.mensaje_otra_serie!)}>Volver al de serie</button>
                      )}
                    </div>
                    <div className="rec__ejemplo">
                      <span>El 2.º y los siguientes:</span>
                      {ejemploOtra}
                    </div>
                  </>
                )}
                <small className="muted rec__ayuda">
                  Apenas reserva, no le llega ninguno más. En el CRM, «Omitir» también deja de insistirle por esa visita.
                </small>
              </>
            )}

            {canales && (
              <>
                <p className="rec__titulo"><span className="rec__paso">{pasoCanales}</span> ¿Por dónde le llega?</p>
                <div className="opciones opciones--3" role="group" aria-label="Por dónde le llega">
                  {CANALES_RECORDATORIO.map((c, i) => (
                    <button key={c} type="button" className={`opcion ${canales[c] ? 'on' : ''}`} aria-pressed={canales[c]}
                      disabled={!puede || guardando} onClick={() => setCanales((x) => (x ? { ...x, [c]: !x[c] } : x))}>
                      <b>{i + 1}. {TEXTO_CANAL[c].titulo}</b>
                      <small>{TEXTO_CANAL[c].detalle}</small>
                    </button>
                  ))}
                </div>
                <small className="muted rec__ayuda">
                  A cada cliente le llega por uno solo: el primero de estos que tenga. La tarjeta y el correo no cuestan;
                  apaga el que no quieras usar.
                  {datos.con_reserva === false &&
                    ' Si publicas tu página de reservas, el aviso y el correo llevan el botón «Reservar».'}
                </small>
              </>
            )}

            {modo === 'automatico' && (
              <>
                <p className="rec__titulo"><span className="rec__paso">{pasoHora}</span> {porWhatsapp ? '¿A qué hora y cuántos al día?' : '¿A qué hora?'}</p>
                {conHora && (
                  <div className="rec__chips" role="radiogroup" aria-label="Hora del envío">
                    <span className="rec__prefijo">Salen</span>
                    {conAbrir && (
                      <button type="button" className={`fpill ${!otraHora && hora == null ? 'active' : ''}`} disabled={!puede}
                        onClick={() => { setOtraHora(false); setHora(null); }}>
                        Al abrir
                      </button>
                    )}
                    {HORAS.map((h) => (
                      <button key={h} type="button" className={`fpill ${!otraHora && hora === h ? 'active' : ''}`} disabled={!puede}
                        onClick={() => { setOtraHora(false); setHora(h); }}>
                        A las {textoHora(h)}
                      </button>
                    ))}
                    <button type="button" className={`fpill ${otraHora ? 'active' : ''}`} disabled={!puede}
                      onClick={() => { setOtraHora(true); setHora((h) => h ?? 9); }}>Otra hora…</button>
                    {otraHora && (
                      <select className="input rec__hora" value={hora ?? 9} disabled={!puede} onChange={(e) => setHora(Number(e.target.value))} aria-label="Hora">
                        {HORAS_POSIBLES.map((h) => <option key={h} value={h}>{textoHora(h)}</option>)}
                      </select>
                    )}
                  </div>
                )}
                {conHora && hora == null && (
                  <small className="muted rec__ayuda">
                    {conHorario
                      ? `Según tu horario de atención (de ${textoMinutos(datos.abre!)} a ${textoMinutos(datos.cierra!)}): salen cuando abres y solo mientras estás abierto. Los días que cierras, no sale nada.`
                      : enFideliza
                        ? <>Aún no tienes tu horario de atención: mientras tanto salen a las 9 a. m. Cárgalo en <Link href="/panel/configuracion#recordatorios">Ajustes › Horario de atención</Link>.</>
                        : 'Aún no tienes tu horario de atención: mientras tanto salen a las 9 a. m. Cárgalo en «Horario de atención», en esta misma pestaña.'}
                  </small>
                )}
                {conHora && hora != null && horaFueraDeAtencion(hora, datos.abre, datos.cierra) && (
                  <p className="rec__noche" role="note">
                    🌙 {conHorario ? `A las ${textoHora(hora)} tu negocio está cerrado.` : hora >= 19 ? `A las ${textoHora(hora)} ya es de noche.` : `A las ${textoHora(hora)} todavía es muy temprano.`}{' '}
                    Algunos clientes lo pueden tomar como invasivo. Si a tu negocio le funciona (un bar, una licorería), adelante; si no,
                    te recomendamos «{conAbrir ? 'Al abrir' : 'A las 9 a. m.'}».
                  </p>
                )}
                {porWhatsapp && (<>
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
                  <span className="rec__prefijo">{canales ? 'por WhatsApp al día' : 'mensajes al día'}</span>
                </div>
                <small className="muted rec__ayuda">
                  {canales ? 'Solo cuenta los de WhatsApp, que salen por el número del negocio' : 'Salen por el WhatsApp del negocio'}. El máximo
                  cuida tu número: enviar muchos de golpe puede hacer que WhatsApp lo bloquee.
                </small>
                </>)}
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
              {datos.enviados_7d > 0 && datos.por_canal_7d && Object.keys(datos.por_canal_7d).length > 1 && (
                <>
                  {' ('}
                  {CANALES_RECORDATORIO.filter((c) => datos.por_canal_7d?.[c])
                    .map((c) => `${datos.por_canal_7d![c]} por ${TEXTO_CANAL[c].corto}`)
                    .join(' · ')}
                  {')'}
                </>
              )}
            </p>
            {verLista && (
              <ul className="rec__lista">
                {lista === null ? (
                  <li className="muted">Cargando…</li>
                ) : (
                  lista.map((r) => (
                    <li key={`${r.appointment_id}:${r.catalog_id}`}>
                      <b>{r.nombre || r.telefono}</b> · {r.servicio} · vino {haceCuanto(r.visita)}
                      {r.intento != null && r.intento > 1 && <> · {ordinal(r.intento)} recordatorio</>}
                      {r.canal !== undefined && <> · {r.canal ? `por ${TEXTO_CANAL[r.canal].corto}` : 'sin canal'}</>}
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
