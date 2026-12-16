'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, Search, Users } from 'lucide-react';
import { BARBEROS_EJEMPLO, diasDeReservaEjemplo, HORAS_BARBERIA, HORAS_POR_BARBERO, SERVICIOS_BARBERIA, type ContactoBarberiaEjemplo } from '@/modules/tu-pagina/dominio/barberia-ejemplo';
import ContactoReservaEjemplo, { whatsappPeruValido } from './ContactoReservaEjemplo';
import EnlacesContactoBarberiaEjemplo from './EnlacesContactoBarberiaEjemplo';
import HorasReservaEjemplo from './HorasReservaEjemplo';
import './turnos-ejemplo.css';

const pasos = [
  { nombre: 'Servicio', titulo: '¿Qué servicio buscas?' },
  { nombre: 'Barbero', titulo: '¿Quién te atiende?' },
  { nombre: 'Horario', titulo: 'Elige día y hora' },
  { nombre: 'Tus datos', titulo: 'Datos de contacto' },
  { nombre: 'Confirmar', titulo: 'Revisa tu cita' },
] as const;

const fechaCorta = new Intl.DateTimeFormat('es-PE', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fechaLarga = new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const moneda = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' });

function normalizar(texto: string) {
  return texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().trim();
}

function mostrarPaso(titulo: HTMLHeadingElement | null, destino: HTMLElement | null) {
  titulo?.focus({ preventScroll: true });
  const reducirMovimiento = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  destino?.scrollIntoView({ block: 'start', behavior: reducirMovimiento ? 'instant' : 'smooth' });
}

type Negocio = {
  titulo: string;
  portada: string;
  portadaMovil?: string;
  logo?: string;
};

export default function TurnosReservaEjemplo({ negocio, contacto, hoy, hrefEjemplos }: {
  negocio: Negocio;
  contacto: ContactoBarberiaEjemplo;
  hoy: string;
  hrefEjemplos: string;
}) {
  const [paso, setPaso] = useState(0);
  const [busqueda, setBusqueda] = useState('');
  const [servicio, setServicio] = useState<number | null>(null);
  const [barbero, setBarbero] = useState<number | null>(null);
  const [dia, setDia] = useState('');
  const [hora, setHora] = useState('');
  const [nombre, setNombre] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [confirmado, setConfirmado] = useState(false);
  const panelPaso = useRef<HTMLElement>(null);
  const cabeceraPaso = useRef<HTMLHeadingElement>(null);
  const cabeceraHoras = useRef<HTMLHeadingElement>(null);
  const navegacionIniciada = useRef(false);
  const mostrarHorasAlElegirDia = useRef(false);
  const dias = diasDeReservaEjemplo(hoy, 6);
  const fecha = dias.find((opcion) => opcion.toISOString() === dia);
  const eleccion = servicio === null ? undefined : SERVICIOS_BARBERIA[servicio];
  const profesional = barbero === -1 ? 'Primer barbero disponible' : barbero === null ? undefined : BARBEROS_EJEMPLO[barbero].nombre;
  const horas = barbero === null || barbero === -1 ? HORAS_BARBERIA : HORAS_POR_BARBERO[barbero];
  const enRevision = paso === pasos.length - 1;
  const completados = [servicio !== null, barbero !== null, Boolean(fecha && hora), Boolean(nombre.trim() && whatsappPeruValido(whatsapp)), confirmado];
  const ultimoDisponible = completados.findIndex((completo) => !completo);
  const serviciosVisibles = SERVICIOS_BARBERIA
    .map((opcion, indice) => ({ opcion, indice }))
    .filter(({ opcion }) => normalizar(`${opcion.nombre} ${opcion.descripcion}`).includes(normalizar(busqueda)));

  useEffect(() => {
    if (navegacionIniciada.current) mostrarPaso(cabeceraPaso.current, panelPaso.current);
  }, [paso, confirmado]);

  useEffect(() => {
    if (!mostrarHorasAlElegirDia.current) return;
    mostrarHorasAlElegirDia.current = false;
    mostrarPaso(cabeceraHoras.current, cabeceraHoras.current);
  }, [dia]);

  function irA(siguiente: number) {
    navegacionIniciada.current = true;
    setPaso(siguiente);
  }

  function elegirServicio(indice: number) {
    if (indice !== servicio) setHora('');
    setServicio(indice);
    irA(1);
  }

  function elegirBarbero(indice: number) {
    if (indice !== barbero) setHora('');
    setBarbero(indice);
    irA(2);
  }

  function elegirDia(opcion: string) {
    if (opcion === dia) {
      mostrarPaso(cabeceraHoras.current, cabeceraHoras.current);
      return;
    }
    mostrarHorasAlElegirDia.current = true;
    setDia(opcion);
    setHora('');
  }

  function avanzar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (ultimoDisponible < pasos.length - 1) return;
    if (enRevision) setConfirmado(true);
    else if (paso === 3) irA(4);
  }

  function reiniciar() {
    setBusqueda('');
    setServicio(null);
    setBarbero(null);
    setDia('');
    setHora('');
    setNombre('');
    setWhatsapp('');
    setConfirmado(false);
    irA(0);
  }

  const detalleCita = eleccion ? <dl className="turnos-demo__detalle">
    <div><dt>Servicio</dt><dd>{eleccion.nombre}</dd></div>
    <div><dt>Duración</dt><dd>{eleccion.duracion} min</dd></div>
    {profesional && <div><dt>Barbero</dt><dd>{profesional}</dd></div>}
    {fecha && <div><dt>Horario</dt><dd>{fechaLarga.format(fecha)}{hora && `, ${hora}`}</dd></div>}
    {enRevision && <>
      <div><dt>A nombre de</dt><dd>{nombre.trim()}</dd></div>
      <div><dt>WhatsApp</dt><dd>+51 {whatsapp}</dd></div>
    </>}
    <div className="turnos-demo__total"><dt>Total</dt><dd>{moneda.format(eleccion.precio)}</dd></div>
  </dl> : <p>Elige un servicio para ver cuánto cuesta y cuánto tiempo toma.</p>;

  return <main className="turnos-demo">
    <header className="turnos-demo__cabecera">
      <div className="turnos-demo__identidad">
        <div className="turnos-demo__identidad-meta">
          {negocio.logo && <img className="turnos-demo__logo" src={negocio.logo} width={36} height={36} alt="" />}
          <span className="turnos-demo__etiqueta">Agenda de ejemplo</span>
        </div>
        <h1>{negocio.titulo}</h1>
      </div>
      <picture className={`turnos-demo__portada${negocio.portadaMovil ? ' turnos-demo__portada--con-movil' : ''}`}>
        {negocio.portadaMovil && <source media="(max-width: 760px)" srcSet={negocio.portadaMovil} />}
        <img src={negocio.portada} alt="" fetchPriority="high" />
      </picture>
      <EnlacesContactoBarberiaEjemplo contacto={contacto} clase="turnos-demo__enlaces" />
    </header>

    <div className={`turnos-demo__cuerpo${enRevision ? ' turnos-demo__cuerpo--revision' : ''}`}>
      <section className="turnos-demo__flujo" ref={panelPaso} aria-labelledby="turnos-paso">
        <ol className="turnos-demo__pasos" aria-label="Progreso de la reserva">
          {pasos.map(({ nombre: etiqueta }, indice) => <li key={etiqueta} aria-current={!confirmado && paso === indice ? 'step' : undefined}>
            <button type="button" aria-label={`Ir a ${etiqueta}`} disabled={confirmado || indice === paso || indice > ultimoDisponible} onClick={() => irA(indice)}>
              <span className="turnos-demo__paso-numero">{completados[indice] && (confirmado || paso !== indice) ? <Check size={14} aria-hidden="true" /> : indice + 1}</span>
              <span>{etiqueta}</span>
            </button>
          </li>)}
        </ol>
        <h2 id="turnos-paso" tabIndex={-1} ref={cabeceraPaso}>{confirmado ? 'Cita de prueba confirmada' : pasos[paso].titulo}</h2>
        {confirmado ? <>
          <p role="status">Reserva de ejemplo completada.</p>
          <div className="turnos-demo__revision">{detalleCita}</div>
          <button className="turnos-demo__principal" type="button" onClick={reiniciar}>Empezar otra reserva <ArrowRight size={18} aria-hidden="true" /></button>
        </> : <form onSubmit={avanzar}>
          {paso === 0 && <>
            <p className="turnos-demo__guia">Toca el servicio que quieres reservar para elegir a tu barbero.</p>
            <label className="turnos-demo__busqueda"><Search size={18} aria-hidden="true" />
              <input type="search" placeholder="Buscar un servicio" aria-label="Buscar un servicio" value={busqueda} onChange={(evento) => setBusqueda(evento.target.value)} />
            </label>
            <div className="turnos-demo__opciones" role="group" aria-label="Servicios">
              {serviciosVisibles.map(({ opcion, indice }) => <button className="turnos-demo__servicio" type="button" aria-pressed={servicio === indice} key={opcion.nombre} onClick={() => elegirServicio(indice)}>
                <img src={opcion.foto} alt="" width={64} height={64} />
                <span><strong>{opcion.nombre}</strong><small>{opcion.descripcion}</small></span>
                <span className="turnos-demo__tarifa"><strong>{moneda.format(opcion.precio)}</strong><small><Clock3 size={14} aria-hidden="true" /> {opcion.duracion} min</small></span>
              </button>)}
              {serviciosVisibles.length === 0 && <p role="status">No hay servicios para esa búsqueda.</p>}
            </div>
          </>}
          {paso === 1 && <>
            {eleccion && <p className="turnos-demo__seleccion"><Check size={16} aria-hidden="true" /> {eleccion.nombre} · {moneda.format(eleccion.precio)}</p>}
            <p className="turnos-demo__guia">Elige a tu barbero o marca «Cualquiera» para ver todos los horarios libres.</p>
            <div className="turnos-demo__equipo" role="group" aria-label="Barberos de ejemplo">
              <button type="button" aria-pressed={barbero === -1} onClick={() => elegirBarbero(-1)}><Users size={34} aria-hidden="true" /><strong>Cualquiera</strong><small>Primer turno libre</small></button>
              {BARBEROS_EJEMPLO.map((persona, indice) => <button type="button" key={persona.nombre} aria-pressed={barbero === indice} onClick={() => elegirBarbero(indice)}>
                <img src={persona.foto} alt="" width={58} height={58} /><strong>{persona.nombre}</strong><small>{persona.especialidad}</small>
              </button>)}
            </div>
          </>}
          {paso === 2 && <>
            <div className="turnos-demo__horas" role="group" aria-label="Días disponibles">
              {dias.map((opcion) => <button type="button" key={opcion.toISOString()} aria-pressed={dia === opcion.toISOString()} onClick={() => elegirDia(opcion.toISOString())}>{fechaCorta.format(opcion)}</button>)}
            </div>
            {fecha ? <>
              <h3 className="turnos-demo__titulo-horas" ref={cabeceraHoras} tabIndex={-1}>Elige una hora</h3>
              <HorasReservaEjemplo key={dia} horas={horas} elegida={hora} alElegir={(opcion) => { setHora(opcion); irA(3); }} />
            </> : <p className="turnos-demo__ayuda">Selecciona un día para ver sus horarios.</p>}
          </>}
          {paso === 3 && <><p className="turnos-demo__ayuda">Usa un nombre y un WhatsApp de prueba para simular la reserva.</p>
            <ContactoReservaEjemplo id="turnos-contacto" nombre={nombre} whatsapp={whatsapp} alCambiarNombre={setNombre} alCambiarWhatsapp={setWhatsapp} />
          </>}
          {enRevision && <>
            <p>Comprueba tu horario y tus datos antes de confirmar.</p>
            <div className="turnos-demo__revision">{detalleCita}</div>
          </>}
          {paso > 0 && <div className="turnos-demo__acciones">
            {paso >= 3 && <button className="turnos-demo__principal" type="submit">{enRevision ? 'Confirmar cita de prueba' : 'Revisar reserva'} <ArrowRight size={18} aria-hidden="true" /></button>}
            <button className="turnos-demo__volver" type="button" onClick={() => irA(paso - 1)}><ArrowLeft size={17} aria-hidden="true" /> Volver</button>
          </div>}
        </form>}
      </section>

      {!enRevision && <aside className="turnos-demo__resumen" aria-labelledby="turnos-resumen">
        <CalendarDays size={25} aria-hidden="true" />
        <h2 id="turnos-resumen">Tu cita</h2>
        <div aria-live="polite">{detalleCita}</div>
      </aside>}
    </div>
    <footer className="turnos-demo__pie"><a href={hrefEjemplos}>Ver ejemplo Luxury</a><span>Servicios y horarios ilustrativos · Vendemia</span></footer>
  </main>;
}
