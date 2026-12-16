'use client';

import { useState, type FormEvent } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock3 } from 'lucide-react';
import ContactoReservaEjemplo, { whatsappPeruValido } from './ContactoReservaEjemplo';
import { useGuiaEjemplo } from './GuiaEjemplo';

const horas = ['09:00', '10:30', '12:00', '15:00', '16:30', '18:00'];
const serviciosPorDefecto = ['Manicure clásico', 'Esmaltado semipermanente', 'Diseño de uñas'];
const fechaLarga = new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const diaCorto = new Intl.DateTimeFormat('es-PE', { weekday: 'short', timeZone: 'UTC' });
const controlesPorPaso = { dia: 'un-demo-dias', hora: 'un-demo-horas', datos: 'un-demo-formulario' } as const;
type Paso = keyof typeof controlesPorPaso;

export default function UnasReservaDemo({ servicios, hoy, servicioInicial }: { servicios: string[]; hoy: string; servicioInicial?: string }) {
  const opciones = servicios.length ? servicios : serviciosPorDefecto;
  const dias = Array.from({ length: 21 }, (_, indice) => {
    const fecha = new Date(`${hoy}T12:00:00Z`);
    fecha.setUTCDate(fecha.getUTCDate() + indice);
    return fecha;
  });
  const [servicio, setServicio] = useState(servicioInicial ?? opciones[0]);
  const [dia, setDia] = useState<number | null>(null);
  const [hora, setHora] = useState('');
  const [pagina, setPagina] = useState(0);
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [confirmada, setConfirmada] = useState(false);
  const [pasoGuiado, setPasoGuiado] = useState<Paso | null>(servicioInicial ? 'dia' : null);
  const guiar = useGuiaEjemplo();
  const fechaTexto = dia === null ? '' : fechaLarga.format(dias[dia]);

  function avanzar(paso: Paso) {
    setPasoGuiado(paso);
    guiar(`un-demo-${paso}`, controlesPorPaso[paso]);
  }

  function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (dia === null || !hora || !nombre.trim() || !whatsappPeruValido(telefono)) return;
    setConfirmada(true);
    setPasoGuiado(null);
    guiar('un-demo-confirmada');
  }

  return <div className="tp-agenda-widget un-demo-widget">
      <div className="tp-agenda-widget__resumen">
        <span className="tp-agenda-widget__paso">1 · TU SERVICIO</span>
        <span className="tp-agenda-widget__marca"><CalendarDays size={22} aria-hidden="true" /></span>
        <h3>Tu cita comienza aquí</h3>
        <label htmlFor="un-demo-servicio">Servicio</label>
        <select className="demo-guia-destino" id="un-demo-servicio" value={servicio} onChange={(e) => {
          setServicio(e.target.value); setHora(''); setConfirmada(false); avanzar('dia');
        }}>{opciones.map((item) => <option key={item}>{item}</option>)}</select>
      </div>
      <div className="tp-agenda-widget__calendario" data-guia-activa={pasoGuiado === 'dia' || undefined}>
        <span className="tp-agenda-widget__paso">2 · ELIGE UN DÍA</span>
        <div className="tp-agenda-widget__cabecera">
          <h3 className="demo-guia-destino" id="un-demo-dia" tabIndex={-1}>Tu día especial</h3>
          <div><button type="button" aria-label="Días anteriores" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}><ChevronLeft size={17} /></button>
            <button type="button" aria-label="Días siguientes" disabled={pagina === 2} onClick={() => setPagina(pagina + 1)}><ChevronRight size={17} /></button></div>
        </div>
        <div className="tp-agenda-widget__dias" id="un-demo-dias" role="group" aria-label="Días disponibles">
          {dias.slice(pagina * 7, pagina * 7 + 7).map((fecha, indice) => {
            const posicion = pagina * 7 + indice;
            return <button key={fecha.toISOString()} type="button" aria-label={fechaLarga.format(fecha)} aria-pressed={dia === posicion} onClick={() => {
              if (posicion !== dia) { setHora(''); setConfirmada(false); }
              setDia(posicion); avanzar('hora');
            }}><small>{diaCorto.format(fecha)}</small><b>{fecha.getUTCDate()}</b></button>;
          })}
        </div>
        <p>{fechaTexto || 'Escoge un día para ver los horarios.'}</p>
      </div>
      <div className="tp-agenda-widget__horas" data-guia-activa={pasoGuiado === 'hora' || undefined}>
        <span className="tp-agenda-widget__paso">3 · ELIGE UNA HORA</span>
        <h3 className="demo-guia-destino" id="un-demo-hora" tabIndex={-1}>Elige una hora</h3>
        {dia === null ? <p>Primero selecciona un día.</p> : <div id="un-demo-horas" role="group" aria-label="Horarios disponibles">
          {horas.map((valor) => <button key={valor} type="button" aria-pressed={hora === valor} onClick={() => {
            setHora(valor); setConfirmada(false); avanzar('datos');
          }}>{valor}</button>)}
        </div>}
      </div>
      {hora && <div className="tp-agenda-widget__datos" data-guia-activa={pasoGuiado === 'datos' || undefined}>
        <span className="tp-agenda-widget__paso">4 · TUS DATOS</span>
        <h3 className="demo-guia-destino" id="un-demo-datos" tabIndex={-1}>Completa tus datos</h3>
        <p className="un-demo-widget__resumen"><Clock3 size={15} aria-hidden="true" /> {servicio} · {fechaTexto} · {hora}</p>
        <form id="un-demo-formulario" onSubmit={confirmar}>
          <ContactoReservaEjemplo id="un-demo-contacto" nombre={nombre} whatsapp={telefono}
            alCambiarNombre={(valor) => { setNombre(valor); setConfirmada(false); }}
            alCambiarWhatsapp={(valor) => { setTelefono(valor); setConfirmada(false); }} />
          <button type="submit" className="un-demo-widget__boton">Probar reserva</button>
        </form>
        {confirmada && <p className="un-demo-widget__nota demo-guia-destino" id="un-demo-confirmada" role="status" tabIndex={-1}><Check size={16} /> Reserva de ejemplo lista.</p>}
      </div>}
  </div>;
}
