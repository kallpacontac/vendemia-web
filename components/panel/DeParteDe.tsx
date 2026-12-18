'use client';

/**
 * ══════════════════════════════════════════════════════════════════════════
 * «VIENE DE PARTE DE…» EN COBRAR (18-dic-2026, Alvaro)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Mucho cliente nuevo llega de boca en boca, sin el enlace del vale. En «Cobrar», con un cliente
 * NUEVO puesto, un enlace discreto abre el mismo buscador para elegir quién lo recomendó. Al cobrar
 * cuenta solo para ese cliente («Regala una visita», fideliza 0033), sin más pasos ni avisos en la Caja:
 *
 *   1 · Su tarjeta, por su celular. Si no tiene, se crea ahí con ese celular (via 'caja').
 *   2 · amigos.anotar (loyalty_amigo_anotar_panel): queda anotado quién lo recomendó. La base mira
 *       que de verdad sea nuevo y que no sea la misma persona.
 *   3 · El sello de siempre (selloDeCita.ts), que es lo que hace contar al amigo y avisa a quien
 *       lo recomendó. Por eso el paso 2 va ANTES: con un sello ya puesto, ya no es «nuevo».
 *
 * Tarjeta creada aquí: su enlace solo existe en esta respuesta. En «Último» salen «Enviar por
 * WhatsApp» (a su número) y su QR para que la abra y la guarde (?nueva=1: el paso «Guarda tu tarjeta»).
 * Si no se le manda, la tarjeta sigue sumando por su celular; después se le pasa desde su ficha.
 */
import { useEffect, useState } from 'react';
import { MessageCircle, QrCode, Search, Users } from 'lucide-react';
import { accion, mensaje, nuevaClave } from '@/modules/fideliza/cliente/api';
import { urlTarjeta } from '@/modules/fideliza/dominio/config';
import { Qr } from '@/modules/fideliza/ui/Estados';

export interface Recomendador { id: string; nombre: string }
interface Fila { id: string; public_code: string; alias: string | null; phone?: string | null }

const soloDigitos = (s: string) => s.replace(/\D/g, '');
const buscarTarjetas = (companyId: string, q: string) =>
  accion<{ rows: Fila[] }>('miembro.buscar', { companyId, q, status: 'active', limit: 6 }).then((r) => r.rows).catch(() => [] as Fila[]);

/** ¿Está prendido «Regala una visita»? Sin Fideliza, sin permiso o sin red: no. */
export function useAmigosVivo(companyId: string) {
  const [vivo, setVivo] = useState(false);
  useEffect(() => {
    let vigente = true;
    accion<{ vivo?: boolean }>('amigos.leer', { companyId })
      .then((r) => vigente && setVivo(r.vivo === true))
      .catch(() => {});
    return () => { vigente = false; };
  }, [companyId]);
  return vivo;
}

/** ¿Ese celular ya tiene una tarjeta con visitas? Entonces no es nuevo y la opción no sale. */
export function useYaCliente(companyId: string, tel: string, activo: boolean) {
  const [ya, setYa] = useState(false);
  useEffect(() => {
    setYa(false);
    if (!activo || tel.length < 9) return;
    let vigente = true;
    const espera = window.setTimeout(() => {
      accion<{ ops_count?: number; balance?: number }[]>('caja.buscar', { companyId, q: tel })
        .then((l) => vigente && setYa(l.some((m) => (m.ops_count ?? 0) > 0 || (m.balance ?? 0) > 0)))
        .catch(() => {});
    }, 300);
    return () => { vigente = false; window.clearTimeout(espera); };
  }, [companyId, tel, activo]);
  return ya;
}

export default function DeParteDe({ companyId, cliente, telCliente, valor, alCambiar, buscar = (q) => buscarTarjetas(companyId, q) }: {
  companyId: string;
  /** Nombre del cliente que se cobra, para la pregunta. */
  cliente: string;
  telCliente: string;
  valor: Recomendador | null;
  alCambiar: (r: Recomendador | null) => void;
  /** Para la demo local; por defecto, las tarjetas del negocio. */
  buscar?: (q: string) => Promise<Fila[]>;
}) {
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState('');
  const [filas, setFilas] = useState<Fila[]>([]);

  useEffect(() => {
    const t = q.trim();
    if (!abierto || t.length < 2 || (/^\d+$/.test(t) && t.length < 4)) return setFilas([]);
    let vigente = true;
    const espera = window.setTimeout(() => {
      void buscar(t).then((l) => {
        // Nunca él mismo.
        if (vigente) setFilas(l.filter((f) => !telCliente || soloDigitos(f.phone ?? '').slice(-9) !== telCliente).slice(0, 5));
      });
    }, 250);
    return () => { vigente = false; window.clearTimeout(espera); };
  }, [q, abierto, telCliente]); // eslint-disable-line react-hooks/exhaustive-deps

  const primero = cliente.trim().split(' ')[0] || 'el cliente';

  if (valor) {
    return (
      <div className="nc-elegido departe-elegido">
        <Users size={15} aria-hidden="true" />
        <span>De parte de <b>{valor.nombre}</b></span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => alCambiar(null)}>Quitar</button>
      </div>
    );
  }
  if (!abierto) {
    return (
      <button type="button" className="nc-link" onClick={() => setAbierto(true)}>
        <Users size={14} /> Viene de parte de alguien
      </button>
    );
  }
  return (
    <div className="departe">
      <span className="ticket-rotulo">¿De parte de quién viene {primero}?</span>
      <div className="search nc-buscar">
        <Search size={16} />
        <input placeholder="Nombre o celular de quien lo recomendó" value={q} onChange={(e) => setQ(e.target.value)}
          aria-label="Buscar a quien lo recomendó" autoComplete="off" autoFocus />
      </div>
      {filas.map((f) => (
        <button type="button" key={f.id} className="buscador-res"
          onClick={() => { alCambiar({ id: f.id, nombre: f.alias?.trim() || f.public_code }); setAbierto(false); setQ(''); }}>
          <b>{f.alias?.trim() || 'Sin nombre'}</b>
          <span className="muted">{f.phone ? `${soloDigitos(f.phone).slice(-9)} · ` : ''}con tarjeta</span>
        </button>
      ))}
      {q.trim().length >= 2 && filas.length === 0 && <small className="muted">Nadie con tarjeta con «{q.trim()}».</small>}
      <button type="button" className="nc-link" onClick={() => { setAbierto(false); setQ(''); }}>Cancelar</button>
    </div>
  );
}

const MOTIVO: Record<string, string> = {
  ya_cliente: 'ya era cliente',
  mismo: 'es la misma persona',
  sin_celular: 'falta su celular',
  apagado: '«Regala una visita» está apagado',
  invalido: 'quien lo recomendó ya no tiene tarjeta',
};

/**
 * Pasos 1 y 2, al cobrar (antes del sello). `token`: la tarjeta se acaba de crear y ese es su enlace.
 * `motivo`: por qué no contó (null = anotado). Nunca tumba el cobro.
 */
export async function anotarDeParte(companyId: string, tel: string, nombre: string, invitadorId: string): Promise<{ token: string | null; motivo: string | null }> {
  try {
    const ya = await accion<{ id: string }[]>('caja.buscar', { companyId, q: tel });
    if (ya.length > 1) return { token: null, motivo: 'su celular tiene más de una tarjeta' };
    let memberId = ya[0]?.id ?? '';
    let token: string | null = null;
    if (!memberId) {
      const r = await accion<{ member_id?: string; card_token: string | null }>('miembro.crear', {
        companyId, ...(nombre ? { alias: nombre.slice(0, 40) } : {}), phone: tel, verified: false, creationKey: nuevaClave(), via: 'caja',
      });
      if (!r.member_id) return { token: null, motivo: 'no se pudo crear su tarjeta' };
      memberId = r.member_id;
      token = r.card_token;
    }
    const a = await accion<{ status: string }>('amigos.anotar', { companyId, memberId, invitadorId });
    return { token, motivo: a.status === 'anotado' ? null : MOTIVO[a.status] ?? 'no se pudo anotar' };
  } catch (e) {
    return { token: null, motivo: mensaje(e) };
  }
}

/** La tarjeta recién creada, para su celular: por WhatsApp a su número o con su QR ahí mismo. */
export function TarjetaParaSuCelular({ token, nombre, tel }: { token: string; nombre: string; tel: string }) {
  const [qr, setQr] = useState(false);
  const enlace = `${urlTarjeta(token)}?nueva=1`;
  const primero = nombre.trim().split(' ')[0];
  const texto = `Hola${primero ? ` ${primero}` : ''} 👋 Aquí tienes tu tarjeta de cliente, ya con tu primera visita. Ábrela y guárdala en tu celular 👉 ${enlace}`;
  return (
    <div className="departe-tarjeta">
      <b>Tarjeta nueva{primero ? ` de ${primero}` : ''}: que la guarde en su celular</b>
      <div className="departe-tarjeta__botones">
        {/^9\d{8}$/.test(tel) && (
          <a className="btn btn-primary btn-sm" href={`https://wa.me/51${tel}?text=${encodeURIComponent(texto)}`} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={15} /> Enviar por WhatsApp
          </a>
        )}
        <button type="button" className="btn btn-ghost btn-sm" aria-expanded={qr} onClick={() => setQr(!qr)}>
          <QrCode size={15} /> {qr ? 'Ocultar QR' : 'Mostrar QR'}
        </button>
      </div>
      {qr && <div className="departe-tarjeta__qr"><Qr valor={enlace} tam={180} /><small>Que lo escanee con la cámara de su celular.</small></div>}
      <small className="muted">Este enlace solo sale ahora. Después, desde su ficha: «Pasar a su celular».</small>
    </div>
  );
}
