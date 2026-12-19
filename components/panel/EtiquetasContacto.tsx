'use client';

/**
 * Las etiquetas de un contacto, las mismas en WhatsApp, en el correo y en el CRM (datos 0043).
 * Se guardan solas al tocar. «+ Etiqueta» ofrece las comunes, las que ya usa el negocio y «Otro…».
 * Ver lib/panel/bandeja.ts.
 */
import { useEffect, useRef, useState } from 'react';
import { Plus, Tag, X } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import { ETIQUETAS_COMUNES, leerContacto, marcarContacto, type DelContacto } from '@/lib/panel/bandeja';
import './etiquetas-contacto.css';

export default function EtiquetasContacto({
  companyId,
  clave,
  inicial,
  cargado,
  alCambiar,
  alTocar,
}: {
  companyId: string;
  clave: string;
  /** Tocar el nombre de una etiqueta: quien lo usa muestra los contactos que la llevan. */
  alTocar?: (etiqueta: string) => void;
  /** Si ya se tienen (de la lista), para no esperar a la base. */
  inicial?: string[];
  alCambiar?: (etiquetas: string[]) => void;
  /** Si quien lo usa ya leyó el contacto (BarraContacto): null mientras carga. Sin esto, lo lee solo. */
  cargado?: DelContacto | null;
}) {
  const avisar = useAvisar();
  const [etiquetas, setEtiquetas] = useState<string[]>(inicial ?? []);
  const [usadas, setUsadas] = useState<string[]>([]);
  const [abierto, setAbierto] = useState(false);
  const [otra, setOtra] = useState('');
  const [escribiendo, setEscribiendo] = useState(false);
  const caja = useRef<HTMLDivElement>(null);

  const deFuera = cargado !== undefined;
  useEffect(() => {
    if (!deFuera || !cargado) return;
    setEtiquetas(cargado.etiquetas);
    setUsadas(cargado.usadas);
  }, [deFuera, cargado]);

  useEffect(() => {
    let vivo = true;
    setEtiquetas(inicial ?? []);
    if (deFuera) return;
    void leerContacto(companyId, clave).then((d) => {
      if (!vivo || !d) return;
      setEtiquetas(d.etiquetas);
      setUsadas(d.usadas);
    });
    return () => {
      vivo = false;
    };
    // `inicial` cambia de referencia en cada carga de la lista: solo importa al cambiar de contacto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, clave, deFuera]);

  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: PointerEvent) => {
      if (!caja.current?.contains(e.target as Node)) cerrar();
    };
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && cerrar();
    document.addEventListener('pointerdown', fuera);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('pointerdown', fuera);
      document.removeEventListener('keydown', tecla);
    };
  }, [abierto]);

  function cerrar() {
    setAbierto(false);
    setEscribiendo(false);
    setOtra('');
  }

  async function guardar(nuevas: string[]) {
    const antes = etiquetas;
    setEtiquetas(nuevas);
    alCambiar?.(nuevas);
    const error = await marcarContacto(companyId, clave, { etiquetas: nuevas });
    if (error) {
      setEtiquetas(antes);
      alCambiar?.(antes);
      avisar(error, 'error');
    } else if (nuevas.length > antes.length) {
      const puesta = nuevas[nuevas.length - 1];
      setUsadas((u) => (u.some((x) => x.toLowerCase() === puesta.toLowerCase()) ? u : [...u, puesta]));
    }
  }

  const tiene = (e: string) => etiquetas.some((x) => x.toLowerCase() === e.toLowerCase());
  const poner = (e: string) => {
    const limpia = e.replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!limpia || tiene(limpia)) return cerrar();
    if (etiquetas.length >= 8) {
      avisar('Como mucho 8 etiquetas por contacto.', 'error');
      return cerrar();
    }
    cerrar();
    void guardar([...etiquetas, limpia]);
  };
  const opciones = [...ETIQUETAS_COMUNES, ...usadas.filter((u) => !ETIQUETAS_COMUNES.some((c) => c.toLowerCase() === u.toLowerCase()))]
    .filter((e) => !tiene(e));

  return (
    <div className="etq" ref={caja}>
      <Tag size={13} className="etq__icono" aria-hidden />
      {etiquetas.map((e) => (
        <span key={e} className="etq__chip">
          {alTocar ? (
            <button type="button" className="etq__ver" title={`Ver los contactos con «${e}»`} onClick={() => alTocar(e)}>{e}</button>
          ) : (
            e
          )}
          <button type="button" aria-label={`Quitar «${e}»`} onClick={() => void guardar(etiquetas.filter((x) => x !== e))}>
            <X size={12} />
          </button>
        </span>
      ))}
      <button type="button" className="etq__mas" aria-expanded={abierto} onClick={() => (abierto ? cerrar() : setAbierto(true))}>
        <Plus size={13} /> Etiqueta
      </button>
      {abierto && (
        <div className="etq__menu" role="menu" aria-label="Poner etiqueta">
          {opciones.map((e) => (
            <button key={e} type="button" role="menuitem" onClick={() => poner(e)}>{e}</button>
          ))}
          {escribiendo ? (
            <form
              className="etq__otra"
              onSubmit={(ev) => {
                ev.preventDefault();
                poner(otra);
              }}
            >
              <input className="input" autoFocus maxLength={30} placeholder="Escribe la etiqueta" value={otra} onChange={(ev) => setOtra(ev.target.value)} />
              <button type="submit" className="btn btn-primary btn-sm" disabled={!otra.trim()}>Poner</button>
            </form>
          ) : (
            <button type="button" role="menuitem" className="etq__otro" onClick={() => setEscribiendo(true)}>Otro…</button>
          )}
        </div>
      )}
    </div>
  );
}
