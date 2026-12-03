'use client';

/**
 * «Problemas con su tarjeta» (3-dic-2026, sql/0033), en la Caja y en la ficha del cliente. Alvaro:
 * «cuando ingresas un número ya registrado le da la opción de apropiarse; eso debería hacerlo desde
 * caja, y en la ficha una opción para resetear, liberar o borrar».
 *
 * Tres casos con las palabras de quien atiende, uno por fila. Se toca el que pasó, se lee qué hace y
 * se confirma ahí mismo (window.confirm no abre en la app del celular):
 *   · Cambió de celular o la perdió → pasarla: enlace, QR, Google, avisos y Wallet de antes dejan de
 *     servir, y los sellos se quedan. Se entrega por WhatsApp AL NÚMERO REGISTRADO (solo le llega a
 *     su dueño) o con un QR si está delante. Al celular de antes le llega un aviso.
 *   · El número lo puso otra persona → se quita de esa tarjeta y queda libre.
 *   · Empezar de cero → borrar la tarjeta (solo quien puede: el dueño).
 */
import { useState } from 'react';
import { Check, ChevronRight, Copy, LifeBuoy, MessageCircle, Phone, Smartphone, Trash2 } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import { useFideliza } from '@/modules/fideliza/ui/Contexto';
import { Qr } from '@/modules/fideliza/ui/Estados';
import { accion, mensaje } from '@/modules/fideliza/cliente/api';
import { urlTarjeta } from '@/modules/fideliza/dominio/config';
import type { Estilo } from '@/modules/fideliza/dominio/estilo';

type Caso = 'pasar' | 'liberar' | 'borrar';

interface Props {
  companyId: string;
  memberId: string;
  nombre: string;
  negocio: string;
  activa: boolean;
  /** undefined = la pantalla no lo sabe (Caja): se ofrece y la base dice si no tiene. */
  conCelular?: boolean;
  /** Tras pasarla o liberar el número. */
  alCambiar?: () => void;
  /** Tras borrarla: la pantalla se va a otro sitio. */
  alBorrar?: () => void;
}

export default function ProblemasTarjeta(p: Props) {
  const { puede, rol, ajustes } = useFideliza();
  const avisar = useAvisar();
  const [abierto, setAbierto] = useState(false);
  const [caso, setCaso] = useState<Caso | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [nueva, setNueva] = useState<null | { url: string; phone: string | null }>(null);
  const [libre, setLibre] = useState(false);
  const [copiado, setCopiado] = useState(false);

  // Con «el equipo solo suma con el QR», esto lo hace el dueño o un encargado (la base lo exige igual).
  const soloQr = rol === 'cashier' && (ajustes?.page_style as Partial<Estilo> | null)?.caja_solo_qr === true;
  const puedePasar = puede('members.create') && !soloQr;
  const puedeBorrar = puede('members.delete') && Boolean(p.alBorrar);
  if (!puedePasar && !puedeBorrar) return null;

  const casos: { id: Caso; icono: JSX.Element; titulo: string; que: string; aviso: string; boton: string; peligro?: boolean }[] = [
    ...(puedePasar && p.activa ? [{
      id: 'pasar' as const, icono: <Smartphone size={19} aria-hidden="true" />,
      titulo: 'Cambió de celular o la perdió',
      que: 'Se la pasas al que tiene ahora.',
      aviso: `${p.nombre} conserva sus sellos y premios. La tarjeta del celular de antes deja de funcionar y allí sale un aviso. Antes, pregúntale con qué nombre y celular se registró.`,
      boton: 'Pasar a su celular',
    }] : []),
    ...(puedePasar && p.conCelular !== false ? [{
      id: 'liberar' as const, icono: <Phone size={19} aria-hidden="true" />,
      titulo: 'Ese celular es de otra persona',
      que: 'Lo quitas de esta tarjeta y queda libre.',
      aviso: 'La tarjeta sigue igual, sin celular. El dueño del número ya puede crear la suya.',
      boton: 'Liberar el celular',
    }] : []),
    ...(puedeBorrar ? [{
      id: 'borrar' as const, icono: <Trash2 size={19} aria-hidden="true" />,
      titulo: 'Empezar de cero',
      que: 'Borras la tarjeta con todo.',
      aviso: `Se borra la tarjeta de ${p.nombre}: sellos, visitas, premios y avisos. No se puede deshacer. Podrá unirse otra vez con el mismo celular.`,
      boton: 'Sí, borrar la tarjeta', peligro: true,
    }] : []),
  ];

  async function hacer(id: Caso) {
    setOcupado(true);
    try {
      const quien = { companyId: p.companyId, memberId: p.memberId };
      if (id === 'pasar') {
        const r = await accion<{ card_token: string; phone?: string | null }>('miembro.rotar', quien);
        setNueva({ url: urlTarjeta(r.card_token), phone: r.phone?.replace(/\D/g, '') || null });
        p.alCambiar?.();
      } else if (id === 'liberar') {
        await accion('miembro.liberar', quien);
        setLibre(true);
        p.alCambiar?.();
      } else {
        await accion('miembro.eliminar', quien);
        avisar('Tarjeta borrada');
        p.alBorrar?.();
      }
      setCaso(null);
    } catch (e) {
      avisar(mensaje(e), 'error');
    } finally {
      setOcupado(false);
    }
  }

  async function copiar(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2500);
    } catch {
      avisar('No se pudo copiar. Que escanee el QR.', 'error');
    }
  }

  if (!abierto) {
    return (
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(true)}>
        <LifeBuoy size={14} /> Problemas con su tarjeta
      </button>
    );
  }

  return (
    <section className="fz-prob" aria-label="Problemas con su tarjeta">
      <div className="fz-prob__cab">
        <b>{nueva ? 'Dale su tarjeta' : libre ? 'Celular libre' : '¿Qué le pasó?'}</b>
        <button type="button" className="nc-link" disabled={ocupado} onClick={() => { setAbierto(false); setCaso(null); setNueva(null); setLibre(false); }}>Cerrar</button>
      </div>

      {nueva ? (
        <div className="fz-prob__listo" role="status">
          {nueva.phone && (
            <>
              <a
                className="btn btn-primary"
                target="_blank"
                rel="noopener noreferrer"
                href={`https://wa.me/${nueva.phone}?text=${encodeURIComponent(`Hola, aquí está tu tarjeta de ${p.negocio}. Ábrela en este celular y guárdala: ${nueva.url}`)}`}
              >
                <MessageCircle size={17} /> Mandársela por WhatsApp
              </a>
              <p className="fz-def">Va al celular con el que se registró. ¿Cambió también de número? Que escanee este QR.</p>
            </>
          )}
          {!nueva.phone && <p className="fz-def">Que escanee este QR con su celular.</p>}
          <Qr valor={nueva.url} tam={200} />
          <button type="button" className="nc-link" onClick={() => void copiar(nueva.url)}>
            {copiado ? <><Check size={13} /> Copiado</> : <><Copy size={13} /> Copiar el enlace</>}
          </button>
        </div>
      ) : libre ? (
        <p className="fz-def" role="status">Listo. El dueño de ese número ya puede crear su tarjeta.</p>
      ) : (
        <ul className="fz-prob__lista">
          {casos.map((c) => (
            <li key={c.id} className={caso === c.id ? 'fz-prob--abierto' : ''}>
              <button type="button" className="fz-prob__op" aria-expanded={caso === c.id} disabled={ocupado} onClick={() => setCaso(caso === c.id ? null : c.id)}>
                {c.icono}
                <span><b>{c.titulo}</b><small>{c.que}</small></span>
                <ChevronRight size={17} aria-hidden="true" className="fz-prob__flecha" />
              </button>
              {caso === c.id && (
                <div className="fz-prob__confirma">
                  <p>{c.aviso}</p>
                  <button type="button" className={`btn ${c.peligro ? 'fz-prob__peligro' : 'btn-primary'}`} disabled={ocupado} onClick={() => void hacer(c.id)}>
                    {ocupado ? 'Un momento…' : c.boton}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
