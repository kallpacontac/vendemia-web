'use client';

import { useState } from 'react';
import './reserva-ejemplo.css';

export const whatsappPeruValido = (numero: string) => /^9[0-9]{8}$/.test(numero);

export default function ContactoReservaEjemplo({ id, nombre, whatsapp, alCambiarNombre, alCambiarWhatsapp }: {
  id: string;
  nombre: string;
  whatsapp: string;
  alCambiarNombre: (valor: string) => void;
  alCambiarWhatsapp: (valor: string) => void;
}) {
  const [revisarNombre, setRevisarNombre] = useState(false);
  const [revisarWhatsApp, setRevisarWhatsApp] = useState(false);
  const nombreInvalido = revisarNombre && !nombre.trim();
  const whatsappInvalido = revisarWhatsApp && !whatsappPeruValido(whatsapp);

  return <div className="reserva-demo-contacto">
    <div>
      <label htmlFor={`${id}-nombre`}>Tu nombre completo</label>
      <input id={`${id}-nombre`} required pattern=".*\S.*" type="text" value={nombre} onChange={(e) => alCambiarNombre(e.target.value)}
        onBlur={() => setRevisarNombre(true)} onInvalid={() => setRevisarNombre(true)} placeholder="Ej. Alex Pérez" maxLength={80} autoComplete="off"
        aria-invalid={nombreInvalido || undefined} aria-describedby={nombreInvalido ? `${id}-nombre-error` : undefined} />
      {nombreInvalido && <small id={`${id}-nombre-error`} role="alert">Escribe tu nombre completo.</small>}
    </div>
    <div>
      <label htmlFor={`${id}-whatsapp`}>Tu WhatsApp</label>
      <div className="reserva-demo-contacto__telefono">
        <span aria-hidden="true">+51</span>
        <input id={`${id}-whatsapp`} required type="tel" inputMode="numeric" autoComplete="off" placeholder="9 dígitos" pattern="9[0-9]{8}" value={whatsapp}
          onChange={(e) => {
            const digitos = e.target.value.replace(/\D/g, '');
            alCambiarWhatsapp(digitos.length === 11 && digitos.startsWith('51') ? digitos.slice(2) : digitos);
          }}
          onBlur={() => setRevisarWhatsApp(true)} onInvalid={() => setRevisarWhatsApp(true)}
          aria-invalid={whatsappInvalido || undefined} aria-describedby={`${id}-whatsapp-ayuda`} />
      </div>
      <small id={`${id}-whatsapp-ayuda`} role={whatsappInvalido ? 'alert' : undefined}>
        {whatsappInvalido ? 'Ingresa 9 dígitos y empieza con 9.' : 'Escribe el número sin el +51.'}
      </small>
    </div>
  </div>;
}
