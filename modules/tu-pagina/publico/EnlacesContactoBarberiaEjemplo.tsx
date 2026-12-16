import { MapPin, MessageCircle } from 'lucide-react';
import type { ContactoBarberiaEjemplo } from '@/modules/tu-pagina/dominio/barberia-ejemplo';
import { urlWhatsApp } from '@/modules/tu-pagina/dominio/envio';
import './reserva-ejemplo.css';

export default function EnlacesContactoBarberiaEjemplo({ contacto, clase }: {
  contacto: ContactoBarberiaEjemplo;
  clase: string;
}) {
  const { ubicacion, direccionEjemplo, whatsapp, mensajeWhatsapp } = contacto;
  const mapa = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(ubicacion)}`;

  return <nav className={`reserva-demo-enlaces ${clase}`} aria-label="Ubicación y contacto">
    <a href={mapa} target="_blank" rel="noopener noreferrer">
      <MapPin size={18} aria-hidden="true" /><span><strong>Cómo llegar</strong><small>{direccionEjemplo ? 'Ejemplo · ' : ''}{ubicacion}</small></span>
    </a>
    <a href={urlWhatsApp(whatsapp, mensajeWhatsapp)} target="_blank" rel="noopener noreferrer">
      <MessageCircle size={18} aria-hidden="true" /><span><strong>WhatsApp</strong>{direccionEjemplo && <small>Vendemia</small>}</span>
    </a>
  </nav>;
}
