'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, Clock3, MapPin, Users } from 'lucide-react';
import { BARBEROS_EJEMPLO, diasDeReservaEjemplo, HORAS_BARBERIA, HORAS_POR_BARBERO, SERVICIOS_BARBERIA } from '@/modules/tu-pagina/dominio/barberia-ejemplo';
import ContactoReservaEjemplo, { whatsappPeruValido } from './ContactoReservaEjemplo';
import HorasReservaEjemplo from './HorasReservaEjemplo';

const clave = (fecha: Date) => fecha.toISOString().slice(0, 10);
const fechaLarga = new Intl.DateTimeFormat('es-PE', { dateStyle: 'full', timeZone: 'UTC' });
const fechaCorta = new Intl.DateTimeFormat('es-PE', { weekday: 'short', month: 'short', timeZone: 'UTC' });
const pasos = [
  { id: 'barbero', titulo: 'Barbero', guia: 'Elige quién te atenderá' },
  { id: 'dia', titulo: 'Día', guia: 'Elige el día de tu cita' },
  { id: 'hora', titulo: 'Hora', guia: 'Elige una hora disponible' },
  { id: 'contacto', titulo: 'Contacto', guia: 'Completa tu nombre y WhatsApp' },
  { id: 'revision', titulo: 'Revisión', guia: 'Revisa los datos y confirma la cita' },
] as const;
type Paso = typeof pasos[number]['id'] | 'confirmado';

type Props = {
  hoy: string;
  inicial: number;
  barberoInicial: number | null;
  negocio: { titulo: string; ubicacion: string; portadaHref: string };
};

export default function LuxuryReservaEjemplo({ hoy, inicial, barberoInicial, negocio }: Props) {
  const [servicio, setServicio] = useState(inicial);
  const [barbero, setBarbero] = useState(barberoInicial);
  const [semana, setSemana] = useState(0);
  const [fecha, setFecha] = useState('');
  const [hora, setHora] = useState('');
  const [nombre, setNombre] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [revision, setRevision] = useState(false);
  const [confirmado, setConfirmado] = useState(false);
  const [salto, setSalto] = useState<{ paso: Paso }>();
  const titulos = useRef<Partial<Record<Paso, HTMLHeadingElement | null>>>({});
  const dias = useMemo(() => diasDeReservaEjemplo(hoy, 12), [hoy]);
  const actual = SERVICIOS_BARBERIA[servicio];
  const horas = barbero === null || barbero === -1 ? HORAS_BARBERIA : HORAS_POR_BARBERO[barbero];
  const profesional = barbero === null || barbero === -1 ? 'Primer barbero disponible' : BARBEROS_EJEMPLO[barbero].nombre;
  const diaElegido = dias.find((dia) => clave(dia) === fecha);
  const siguiente = [barbero === null, !diaElegido, !hora, !revision, true].findIndex(Boolean);

  useEffect(() => {
    if (!salto) return;
    const titulo = titulos.current[salto.paso];
    titulo?.focus({ preventScroll: true });
    titulo?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [salto]);

  function guiar(paso: Paso) {
    setSalto({ paso });
  }

  function cambiarBarbero(indice: number) {
    if (indice !== barbero) {
      setHora('');
      setRevision(false);
    }
    setBarbero(indice);
    guiar('dia');
  }

  function cambiarDia(dia: string) {
    if (dia !== fecha) {
      setHora('');
      setRevision(false);
    }
    setFecha(dia);
    guiar('hora');
  }

  function revisar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!nombre.trim() || !whatsappPeruValido(whatsapp)) return;
    setRevision(true);
    guiar('revision');
  }

  return <main className="tp lx-reserva lx-reserva--guiada" data-diseno="agenda" data-plantilla="luxury" style={{ '--tp-color': '#D0AB75', '--tp-tinta': '#171717' } as React.CSSProperties}>
    <header className="lx-reserva__nav"><a href={negocio.portadaHref}><ArrowLeft size={18} aria-hidden="true" /> Volver a la barbería</a><span>{negocio.titulo}</span><small>VISTA DE EJEMPLO</small></header>
    <div className="lx-reserva__intro"><h1>Reserva tu cita</h1><p>{negocio.titulo} · {negocio.ubicacion}</p></div>

    {!confirmado && <div className="lx-reserva__guia">
      <div className="lx-reserva__guia-texto" aria-live="polite">
        <small>Paso {siguiente + 1} de {pasos.length} · {pasos[siguiente].titulo}</small>
        <strong>{pasos[siguiente].guia}</strong>
      </div>
      <button type="button" onClick={() => guiar(pasos[siguiente].id)}>Ir a este paso <ArrowDown size={16} aria-hidden="true" /></button>
    </div>}

    <section className="lx-reserva__panel" aria-label="Agenda de ejemplo">
      <aside className="lx-reserva__servicio">
        <div className="lx-reserva__foto" style={{ backgroundImage: `url("${actual.foto}")` }} aria-hidden="true" />
        <div className="lx-reserva__servicio-info">
          <label htmlFor="lx-servicio">Tu servicio</label>
          <select id="lx-servicio" value={servicio} disabled={confirmado} onChange={(e) => {
            setServicio(Number(e.target.value));
            setFecha('');
            setHora('');
            setRevision(false);
            guiar(barbero === null ? 'barbero' : 'dia');
          }}>
            {SERVICIOS_BARBERIA.map((opcion, indice) => <option value={indice} key={opcion.nombre}>{opcion.nombre}</option>)}
          </select>
          <p>{actual.descripcion}</p>
          <div className="lx-reserva__detalle"><span><Clock3 size={16} aria-hidden="true" /> {actual.duracion} min</span><strong>S/ {actual.precio}</strong></div>
          <span className="lx-reserva__direccion"><MapPin size={15} aria-hidden="true" /> {negocio.ubicacion}</span>
        </div>
      </aside>

      <div className="lx-reserva__calendario">
        {confirmado ? <section className="lx-reserva__paso">
          <h2 tabIndex={-1} ref={(elemento) => { titulos.current.confirmado = elemento; }}>Cita de prueba confirmada</h2>
          <p role="status">{actual.nombre} con {profesional} · {diaElegido && fechaLarga.format(diaElegido)}, {hora}.</p>
          <p>Confirmación de ejemplo. Puedes volver a la barbería y empezar otra reserva.</p>
        </section> : <>
          <section className="lx-reserva__paso">
            <h2 tabIndex={-1} ref={(elemento) => { titulos.current.barbero = elemento; }}>¿Con quién te atiendes?</h2>
            <div className="lx-reserva__barberos" role="group" aria-label="Barberos de ejemplo">
              <button type="button" aria-pressed={barbero === -1} onClick={() => cambiarBarbero(-1)}><span className="lx-reserva__barbero-foto"><Users size={27} aria-hidden="true" /></span><b>Cualquiera</b><small>Primer turno libre</small></button>
              {BARBEROS_EJEMPLO.map((persona, indice) => <button type="button" key={persona.nombre} aria-pressed={barbero === indice} onClick={() => cambiarBarbero(indice)}>
                <span className="lx-reserva__barbero-foto"><img src={persona.foto} alt="" loading="lazy" /></span><b>{persona.nombre}</b><small>{persona.especialidad}</small>
              </button>)}
            </div>
          </section>

          {barbero !== null && <section className="lx-reserva__paso">
            <div className="lx-reserva__paso-cabecera">
              <h2 tabIndex={-1} ref={(elemento) => { titulos.current.dia = elemento; }}>¿Qué día te queda bien?</h2>
              <div className="lx-reserva__flechas">
                <button type="button" aria-label="Días anteriores" disabled={semana === 0} onClick={() => setSemana(0)}><ChevronLeft size={20} aria-hidden="true" /></button>
                <button type="button" aria-label="Días siguientes" disabled={semana === 1} onClick={() => setSemana(1)}><ChevronRight size={20} aria-hidden="true" /></button>
              </div>
            </div>
            <div className="lx-reserva__dias" role="group" aria-label="Días disponibles">
              {dias.slice(semana * 6, semana * 6 + 6).map((dia) => <button type="button" key={clave(dia)} aria-label={fechaLarga.format(dia)} aria-pressed={fecha === clave(dia)} onClick={() => cambiarDia(clave(dia))}>
                <small>{fechaCorta.format(dia)}</small><b>{dia.getUTCDate()}</b>
              </button>)}
            </div>
          </section>}

          {diaElegido && <section className="lx-reserva__paso">
            <h2 tabIndex={-1} ref={(elemento) => { titulos.current.hora = elemento; }}>¿A qué hora?</h2>
            <p>{fechaLarga.format(diaElegido)}</p>
            <HorasReservaEjemplo key={fecha + '-' + barbero} horas={horas} elegida={hora} alElegir={(opcion) => {
              if (opcion !== hora) setRevision(false);
              setHora(opcion);
              guiar('contacto');
            }} />
          </section>}

          {hora && <section className="lx-reserva__paso">
            <h2 tabIndex={-1} ref={(elemento) => { titulos.current.contacto = elemento; }}>Datos de contacto</h2>
            <p>Completa los dos campos con datos de prueba.</p>
            <form onSubmit={revisar}>
              <ContactoReservaEjemplo id="luxury-contacto" nombre={nombre} whatsapp={whatsapp}
                alCambiarNombre={(valor) => { setNombre(valor); setRevision(false); }}
                alCambiarWhatsapp={(valor) => { setWhatsapp(valor); setRevision(false); }} />
              <button type="submit" className="lx-reserva__confirmar">Revisar mi cita <ArrowRight size={18} aria-hidden="true" /></button>
            </form>
          </section>}

          {revision && diaElegido && <section className="lx-reserva__paso">
            <h2 tabIndex={-1} ref={(elemento) => { titulos.current.revision = elemento; }}>Revisa tu cita</h2>
            <dl className="lx-reserva__datos-elegidos">
              <div><dt>Servicio</dt><dd>{actual.nombre} · S/ {actual.precio}</dd></div>
              <div><dt>Barbero</dt><dd>{profesional}</dd></div>
              <div><dt>Fecha y hora</dt><dd>{fechaLarga.format(diaElegido)}, {hora}</dd></div>
              <div><dt>Contacto</dt><dd>{nombre.trim()} · +51 {whatsapp}</dd></div>
            </dl>
            <button type="button" className="lx-reserva__confirmar" onClick={() => { setConfirmado(true); guiar('confirmado'); }}>
              Confirmar cita de prueba <Check size={18} aria-hidden="true" />
            </button>
          </section>}
        </>}
      </div>
    </section>
    <p className="lx-reserva__pie">Precios, personas y horarios de ejemplo · Hecho con <a href="https://vendemias.com/?utm_source=tu-pagina">Vendemia</a></p>
  </main>;
}
