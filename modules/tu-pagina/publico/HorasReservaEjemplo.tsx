'use client';

import { useState } from 'react';
import './reserva-ejemplo.css';

const franjas = [
  { nombre: 'Mañana', desde: '00:00', hasta: '12:00' },
  { nombre: 'Tarde', desde: '12:00', hasta: '18:00' },
  { nombre: 'Noche', desde: '18:00', hasta: '24:00' },
];

export default function HorasReservaEjemplo({ horas, elegida, alElegir }: {
  horas: readonly string[];
  elegida: string;
  alElegir: (hora: string) => void;
}) {
  const [franja, setFranja] = useState<string>();
  const grupos = franjas.map(({ nombre, desde, hasta }) => ({ nombre, horas: horas.filter((hora) => hora >= desde && hora < hasta) }));
  const activa = grupos.find((grupo) => grupo.nombre === franja) ??
    grupos.find((grupo) => grupo.horas.includes(elegida)) ?? grupos.find((grupo) => grupo.horas.length > 0);

  if (horas.length === 0) return <p role="status">Este día se llenó. Elige otra fecha.</p>;

  return <div className="reserva-demo-horas">
    <p className="reserva-demo-horas__total">{horas.length} {horas.length === 1 ? 'hora disponible' : 'horas disponibles'}</p>
    <div className="reserva-demo-horas__franjas" role="group" aria-label="Momento del día">
      {grupos.map((grupo) => <button type="button" key={grupo.nombre} aria-pressed={activa === grupo} onClick={() => setFranja(grupo.nombre)}>
        <strong>{grupo.nombre}</strong><small>{grupo.horas.length} {grupo.horas.length === 1 ? 'hora' : 'horas'}</small>
      </button>)}
    </div>
    {activa && (activa.horas.length > 0 ?
      <div className="reserva-demo-horas__opciones" role="group" aria-label={`Horas de la ${activa.nombre.toLowerCase()}`}>
        {activa.horas.map((hora) => <button type="button" key={hora} aria-pressed={elegida === hora} onClick={() => alElegir(hora)}>{hora}</button>)}
      </div> : <p role="status">No hay horas en este turno. Prueba otro momento del día.</p>)}
    {elegida && <p className="reserva-demo-horas__elegida" aria-live="polite">Hora elegida <strong>{elegida}</strong></p>}
  </div>;
}
