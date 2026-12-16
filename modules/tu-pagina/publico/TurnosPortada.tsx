import { ArrowDown, ArrowRight, CalendarDays } from 'lucide-react';
import FotoPortada from './FotoPortada';
import './turnos.css';

export default function TurnosPortada({ titulo, frase, logo, portada, reservarHref, conServicios }: {
  titulo: string; frase?: string; logo?: string; portada?: string;
  reservarHref?: string; conServicios: boolean;
}) {
  return <header className={`tp-turnos-portada${portada ? '' : ' tp-turnos-portada--sin-foto'}`}>
    <div className="tp-turnos-portada__texto">
      {logo && <img className="tp-turnos-portada__logo" src={logo} alt="" width={64} height={64} />}
      <h1>{titulo}</h1>
      {frase && <p>{frase}</p>}
      <div className="tp-turnos-portada__acciones">
        {reservarHref && <a className="tp-turnos-reservar" href={reservarHref}><CalendarDays size={21} aria-hidden="true" /> Reservar cita <ArrowRight size={19} aria-hidden="true" /></a>}
        {conServicios && <a className="tp-turnos-servicios" href="#catalogo">Ver servicios <ArrowDown size={17} aria-hidden="true" /></a>}
      </div>
    </div>
    {portada && <FotoPortada className="tp-turnos-portada__foto" src={portada} prioritaria />}
  </header>;
}
