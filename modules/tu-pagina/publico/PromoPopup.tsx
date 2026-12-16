'use client';

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { clavePopup } from '@/modules/tu-pagina/dominio/promos';
import { foto } from '@/modules/tu-pagina/dominio/tienda';

export default function PromoPopup({ slug, titulo, texto, imagen, accion }: {
  slug: string;
  titulo: string;
  texto: string;
  imagen: string;
  accion: { href: string; etiqueta: string } | null;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const fotoRef = useRef<HTMLImageElement>(null);
  const clave = clavePopup(slug, { titulo, texto });
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

  useEffect(() => {
    const modal = dialogo.current;
    if (!modal) return;
    try {
      if (localStorage.getItem(clave) === hoy) return;
    } catch {
      // El aviso también funciona cuando el navegador bloquea el almacenamiento.
    }

    const img = fotoRef.current;
    let esperaCumplida = false;
    let abierta = false;
    function abrir() {
      if (abierta || !modal) return;
      abierta = true;
      if (img) img.hidden = !img.complete || img.naturalWidth === 0;
      modal.showModal();
    }
    function revisarImagen() {
      if (esperaCumplida && (!img || img.complete)) abrir();
    }
    // El navegador encuentra la imagen en el HTML inicial. Damos tiempo a verla
    // antes de abrir, con un límite para que una red lenta no bloquee la promoción.
    const inicio = window.setTimeout(() => { esperaCumplida = true; revisarImagen(); }, 600);
    const limite = window.setTimeout(abrir, 1600);
    img?.addEventListener('load', revisarImagen);
    img?.addEventListener('error', revisarImagen);
    return () => {
      window.clearTimeout(inicio);
      window.clearTimeout(limite);
      img?.removeEventListener('load', revisarImagen);
      img?.removeEventListener('error', revisarImagen);
      modal.close();
    };
  }, [clave, hoy, imagen]);

  function cerrar() {
    dialogo.current?.close();
    try {
      localStorage.setItem(clave, hoy);
    } catch {
      // Se puede cerrar aunque el navegador bloquee el almacenamiento.
    }
  }

  return <dialog ref={dialogo} className="tp-popup" aria-labelledby={titulo ? 'tp-popup-t' : undefined} aria-label={titulo ? undefined : 'Promoción'}
    onCancel={(e) => { e.preventDefault(); cerrar(); }} onClick={(e) => { if (e.target === e.currentTarget) cerrar(); }}>
    <div className="tp-popup__caja">
      <button type="button" className="tp-popup__cerrar" onClick={cerrar} aria-label="Cerrar"><X size={20} aria-hidden="true" /></button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {imagen && <img ref={fotoRef} className="tp-popup__foto" src={foto(imagen, 860) || imagen} alt="" hidden loading="eager" decoding="async" />}
      <div className="tp-popup__cuerpo">
        {titulo && <h2 id="tp-popup-t">{titulo}</h2>}
        {texto && <p>{texto}</p>}
        {accion ? (
          <a className="tp-boton tp-popup__boton" href={accion.href} onClick={cerrar} rel={accion.href.startsWith('http') ? 'noopener' : undefined}>{accion.etiqueta}</a>
        ) : (
          <button type="button" className="tp-boton tp-popup__boton" onClick={cerrar}>Entendido</button>
        )}
      </div>
    </div>
  </dialog>;
}
