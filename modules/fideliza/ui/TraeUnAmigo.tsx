'use client';

/**
 * «Regala una visita» (antes «Trae a un amigo») en Promociones › «Para atraer clientes nuevos»
 * (sql/0028 y 0033). 3-dic-2026, Alvaro: «configurable, si le quiere agregar un regalo o descuento, el
 * monto… la foto del cupón con la paleta de colores… súper fácil para el dueño».
 *
 *   · El vale arriba, como le llega al amigo: cambia mientras se elige.
 *   · Tres preguntas: qué le regalas al amigo, qué gana quien lo trae, de qué color.
 *   · Botones con lo más común y «Otro…» para escribirlo.
 *   · Una frase al final con lo que va a pasar y, si hay precios en el catálogo, lo que cuesta.
 * Se guarda sola, aparte de «Guardar y publicar». Sin la 0028 no sale; sin la 0033, solo lo de antes
 * (nada o 1 sello, sin colores).
 */
import { useEffect, useState } from 'react';
import { Check, Minus, Pencil, Plus } from 'lucide-react';
import { useAvisar } from '@/components/panel/Avisos';
import { useCargar } from '@/components/panel/useCargar';
import { useFideliza } from '@/modules/fideliza/ui/Contexto';
import { accion, mensaje } from '@/modules/fideliza/cliente/api';
import { fotoEnCirculo } from '@/modules/fideliza/dominio/encuadre';
import { colorValido } from '@/modules/fideliza/dominio/estilo';
import { COLORES_VALE, ValeWeb, colorValeValido, paletaVale, plazo } from '@/modules/fideliza/dominio/vale';
import { getCatalogo } from '@/lib/supabase/queries';

type Tipo = 'nada' | 'sello' | 'monto' | 'porcentaje' | 'item' | 'otro';

interface Config {
  activo: boolean;
  cada: number;
  premio: string;
  catalogo_id: string | null;
  regalo: boolean;
  regalo_tipo: Tipo;
  regalo_valor: number | null;
  regalo_texto: string;
  regalo_catalogo_id: string | null;
  regalo_dias: number;
  sello_amigo: boolean;
  vale_color: string;
}
export interface Leido extends Partial<Config> {
  activo: boolean;
  cada: number;
  premio: string;
  /** 0033: la tarjeta es de sellos sin niveles del mes. */
  sello_posible?: boolean;
}
interface Item {
  id: string;
  nombre: string;
  precio: number | null;
}

const MONTOS = [5, 10, 15];
const PORCENTAJES = [10, 20, 50];
/** Sin catálogo (negocio solo de Fideliza) no hay lista: lo más común, y «Otro…». */
const PREMIOS = ['S/ 10 de descuento', '20 % de descuento', '50 % de descuento'];
const DIAS = [{ n: 15, label: '15 días' }, { n: 30, label: '1 mes' }, { n: 60, label: '2 meses' }];

export const leer = (d: Leido): Config => ({
  activo: d.activo,
  cada: d.cada || 2,
  premio: d.premio ?? '',
  catalogo_id: d.catalogo_id ?? null,
  regalo: Boolean(d.regalo),
  regalo_tipo: d.regalo_tipo ?? (d.regalo ? 'sello' : 'nada'),
  regalo_valor: d.regalo_valor ?? null,
  regalo_texto: d.regalo_texto ?? '',
  regalo_catalogo_id: d.regalo_catalogo_id ?? null,
  regalo_dias: d.regalo_dias ?? 30,
  sello_amigo: Boolean(d.sello_amigo),
  vale_color: colorValeValido(d.vale_color),
});

const soles = (n: number) => `S/ ${Number.isInteger(n) ? n : n.toFixed(2)}`;

/** Igual que loyalty_regalo_de en la base. null = nada (o falta completarlo). */
export function textoRegalo(c: Config, selloPosible: boolean): string | null {
  if (c.regalo_tipo === 'sello') return selloPosible ? '1 sello para empezar' : null;
  if (c.regalo_tipo === 'monto') return c.regalo_valor ? `${soles(c.regalo_valor)} de descuento` : null;
  if (c.regalo_tipo === 'porcentaje') return c.regalo_valor ? `${c.regalo_valor} % de descuento` : null;
  if (c.regalo_tipo === 'item' || c.regalo_tipo === 'otro') return c.regalo_texto.trim().length >= 2 ? c.regalo_texto.trim() : null;
  return null;
}

/** Lo que falta para poder guardar, en palabras. null = listo. */
function falta(c: Config): string | null {
  if (c.regalo_tipo === 'monto' && !(c.regalo_valor && c.regalo_valor >= 1 && c.regalo_valor <= 1000)) return 'Pon de cuánto es el descuento (S/ 1 a S/ 1000).';
  if (c.regalo_tipo === 'porcentaje' && !(c.regalo_valor && Number.isInteger(c.regalo_valor) && c.regalo_valor >= 1 && c.regalo_valor <= 100)) return 'Pon el porcentaje (1 a 100).';
  if (c.regalo_tipo === 'item' && c.regalo_texto.trim().length < 2) return 'Elige qué le regalas.';
  if (c.regalo_tipo === 'otro' && c.regalo_texto.trim().length < 2) return 'Escribe qué le regalas.';
  if (c.premio.trim().length < 2) return 'Elige qué gana tu cliente.';
  return null;
}

export default function TraeUnAmigo({ companyId, editable }: { companyId: string; editable: boolean }) {
  const avisar = useAvisar();
  const { ajustes } = useFideliza();
  const { datos, releer } = useCargar(async () => {
    try {
      return await accion<Leido>('amigos.leer', { companyId });
    } catch {
      return null; // sin la 0028
    }
  }, [companyId]);
  const [catalogo, setCatalogo] = useState<Item[]>([]);
  const [b, setB] = useState<Config | null>(null);
  const [abierto, setAbierto] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  /** Qué «Otro…» está abierto, con lo escrito. */
  const [otroValor, setOtroValor] = useState<string | null>(null);
  const [otrosDias, setOtrosDias] = useState<string | null>(null);
  const [otroPremio, setOtroPremio] = useState(false);

  useEffect(() => {
    let vivo = true;
    getCatalogo(companyId)
      .then((xs) => {
        if (vivo) setCatalogo(xs.filter((x) => x.activo && x.name?.trim()).map((x) => ({ id: String(x.id), nombre: x.name.trim().slice(0, 60), precio: Number(x.price) > 0 ? Number(x.price) : null })));
      })
      .catch(() => {}); // negocio solo de Fideliza: sin catálogo
    return () => {
      vivo = false;
    };
  }, [companyId]);

  const con33 = datos?.regalo_tipo !== undefined;
  const selloPosible = datos?.sello_posible ?? true;

  useEffect(() => {
    if (!datos) return;
    const c = leer(datos);
    // Nunca lo ha configurado: se propone el regalo más barato. Nada se guarda hasta que lo prenda.
    const nuevo = datos.regalo_tipo !== undefined && !c.activo && !c.premio && c.regalo_tipo === 'nada';
    setB(nuevo ? { ...c, regalo_tipo: datos.sello_posible ? 'sello' : 'monto', regalo_valor: datos.sello_posible ? null : 5, sello_amigo: Boolean(datos.sello_posible) } : c);
    setOtroValor(null);
    setOtrosDias(null);
    setOtroPremio(false);
  }, [datos]);

  if (!datos || !b) return null;
  const guardado = leer(datos);
  const cambios = JSON.stringify({ ...b, premio: b.premio.trim(), regalo_texto: b.regalo_texto.trim() }) !== JSON.stringify(guardado);
  const regalo = textoRegalo(b, selloPosible);
  const pendiente = falta(b);
  const conPlazo = b.regalo_tipo !== 'nada' && b.regalo_tipo !== 'sello';

  async function guardar(c: Config, ok: string) {
    const f = falta(c);
    if (c.activo && f) {
      setAbierto(true);
      return avisar(f, 'error');
    }
    setOcupado(true);
    try {
      const limpio = { ...c, premio: c.premio.trim(), regalo_texto: c.regalo_texto.trim(), regalo: c.regalo_tipo === 'sello' };
      const { activo, cada, premio, catalogo_id, regalo: sello } = limpio;
      await accion('amigos.guardar', { companyId, datos: con33 ? limpio : { activo, cada, premio, catalogo_id, regalo: sello } });
      avisar(ok, 'ok');
      releer();
    } catch (e) {
      avisar(mensaje(e), 'error');
    } finally {
      setOcupado(false);
    }
  }

  const cambiar = (x: Partial<Config>) => setB({ ...b, ...x });
  function elegirTipo(t: Tipo) {
    setOtroValor(null);
    const it = t === 'item' ? catalogo.find((x) => x.id === b!.regalo_catalogo_id) ?? null : null;
    cambiar({
      regalo_tipo: t,
      regalo_valor: t === 'monto' ? 5 : t === 'porcentaje' ? 20 : null,
      regalo_catalogo_id: it?.id ?? null,
      regalo_texto: it?.nombre ?? '',
    });
  }

  const chip = (clave: string, label: string, si: boolean, alTocar: () => void) => (
    <button key={clave} type="button" role="radio" aria-checked={si} disabled={!editable} className={`btn btn-sm ${si ? 'btn-primary' : 'btn-ghost'}`} onClick={alTocar}>{label}</button>
  );

  return (
    <li className={`fz-avisos__fila${guardado.activo ? '' : ' fz-avisos__fila--off'}`}>
      <div className="fz-avisos__cab">
        <div>
          <b>Regala una visita</b>
          <small>Tus clientes le mandan un cupón a un amigo por WhatsApp. Cuando el amigo viene, ellos también ganan.</small>
        </div>
        <button
          type="button"
          className={`toggle${guardado.activo ? ' on' : ''}`}
          role="switch"
          aria-checked={guardado.activo}
          aria-label="Regala una visita"
          disabled={!editable || ocupado}
          onClick={() => void guardar(guardado.activo ? { ...guardado, activo: false } : { ...b, activo: true }, guardado.activo ? 'Apagado. Los regalos que ya dieron siguen valiendo.' : 'Prendido. Ya sale en la tarjeta de tus clientes.')}
        />
      </div>
      <div className="fz-avisos__msg">
        <b>Lo que ganan</b>
        <span>
          {guardado.premio
            ? `El amigo: ${textoRegalo(guardado, selloPosible) ?? 'nada'} · Tu cliente: ${guardado.premio} cada ${guardado.cada}`
            : 'Elige el regalo y el premio, y se prende.'}
        </span>
      </div>
      <div className="fz-avisos__pie">
        <button type="button" className="nc-link fz-avisos__editar" aria-expanded={abierto} onClick={() => setAbierto(!abierto)}>
          <Pencil size={13} /> {abierto ? 'Cerrar' : guardado.premio ? 'Cambiar' : 'Elegir'}
        </button>
      </div>
      {abierto && cuerpo(b)}
    </li>
  );

  function cuerpo(b: Config) {
    const opciones: [Tipo, string][] = [
      ...(selloPosible ? [['sello', '1 sello'] as [Tipo, string]] : []),
      ...(con33 ? [['monto', 'Descuento en soles'], ['porcentaje', 'Descuento en %'], ...(catalogo.length ? [['item', 'Algo de tu catálogo']] : []), ['otro', 'Otro…']] as [Tipo, string][] : []),
      ['nada', 'Nada'],
    ];
    const comunes = b.regalo_tipo === 'monto' ? MONTOS : PORCENTAJES;
    const escribiendo = otroValor !== null || (b.regalo_valor !== null && !comunes.includes(b.regalo_valor));
    const escribiendoDias = otrosDias !== null || !DIAS.some((d) => d.n === b.regalo_dias);
    const marca = colorValido(ajustes?.bg_color);
    const propio = b.vale_color.startsWith('#');

    const premioDelCatalogo = b.catalogo_id !== null && catalogo.some((x) => x.id === b.catalogo_id);
    const premioLibre = otroPremio || (!premioDelCatalogo && b.premio !== '' && (catalogo.length > 0 || !PREMIOS.includes(b.premio)));
    const precioPremio = catalogo.find((x) => x.id === b.catalogo_id)?.precio ?? null;
    const precioRegalo = b.regalo_tipo === 'monto' ? b.regalo_valor : b.regalo_tipo === 'item' ? catalogo.find((x) => x.id === b.regalo_catalogo_id)?.precio ?? null : b.regalo_tipo === 'nada' || b.regalo_tipo === 'sello' ? 0 : null;
    const costo = precioPremio !== null && precioRegalo !== null ? precioRegalo + precioPremio / b.cada : null;

    return (
      <div className="fz-amigo__cuerpo fz-regala">
        <figure className="fz-regala__vale">
          <ValeWeb d={{ negocio: ajustes?.display_name || 'Tu negocio', logo: ajustes?.logo_url ? fotoEnCirculo(ajustes.logo_url) : null, quien: 'Diego', regalo, dias: conPlazo ? b.regalo_dias : null, marca, color: b.vale_color }} />
          <figcaption>Así le llega al amigo. «Diego» es tu cliente.</figcaption>
        </figure>

        <div className="fz-regala__preguntas">
          <fieldset>
            <legend>1. ¿Qué le regalas al amigo?</legend>
            <div className="fz-espera__ops" role="radiogroup" aria-label="Regalo para el amigo">
              {opciones.map(([t, label]) => chip(t, label, b.regalo_tipo === t, () => elegirTipo(t)))}
            </div>
            {(b.regalo_tipo === 'monto' || b.regalo_tipo === 'porcentaje') && (
              <div className="fz-espera__ops" role="radiogroup" aria-label="De cuánto">
                {comunes.map((n) => chip(String(n), b.regalo_tipo === 'monto' ? `S/ ${n}` : `${n} %`, !escribiendo && b.regalo_valor === n, () => { setOtroValor(null); cambiar({ regalo_valor: n }); }))}
                {chip('otro', 'Otro…', escribiendo, () => { setOtroValor(''); cambiar({ regalo_valor: null }); })}
                {escribiendo && (
                  <label className="fz-regala__num">
                    {b.regalo_tipo === 'monto' && 'S/'}
                    <input
                      className="input" inputMode="decimal" maxLength={7} aria-label={b.regalo_tipo === 'monto' ? 'Soles de descuento' : 'Porcentaje de descuento'} disabled={!editable}
                      value={otroValor ?? String(b.regalo_valor ?? '')}
                      onChange={(e) => {
                        const t = e.target.value.replace(',', '.');
                        setOtroValor(e.target.value);
                        cambiar({ regalo_valor: (b.regalo_tipo === 'monto' ? /^\d{1,4}(\.\d{1,2})?$/ : /^\d{1,3}$/).test(t) ? Number(t) : null });
                      }}
                    />
                    {b.regalo_tipo === 'porcentaje' && '%'}
                  </label>
                )}
              </div>
            )}
            {b.regalo_tipo === 'item' && (
              <select className="select" aria-label="Qué le regalas" disabled={!editable} value={b.regalo_catalogo_id ?? ''}
                onChange={(e) => { const x = catalogo.find((i) => i.id === e.target.value); cambiar({ regalo_catalogo_id: x?.id ?? null, regalo_texto: x?.nombre ?? '' }); }}>
                <option value="">Elige…</option>
                {catalogo.map((x) => <option key={x.id} value={x.id}>{x.nombre}{x.precio ? ` · ${soles(x.precio)}` : ''}</option>)}
              </select>
            )}
            {b.regalo_tipo === 'otro' && (
              <input className="input" maxLength={60} aria-label="Qué le regalas" disabled={!editable} placeholder="Ej.: Lavado y peinado gratis" value={b.regalo_texto} onChange={(e) => cambiar({ regalo_texto: e.target.value })} />
            )}
            {conPlazo && (
              <div className="fz-espera__ops" role="radiogroup" aria-label="Cuánto tiempo tiene para usarlo">
                <span className="fz-regala__sub">Lo puede usar en</span>
                {DIAS.map((d) => chip(String(d.n), d.label, !escribiendoDias && b.regalo_dias === d.n, () => { setOtrosDias(null); cambiar({ regalo_dias: d.n }); }))}
                {chip('otro', 'Otro…', escribiendoDias, () => setOtrosDias(String(b.regalo_dias)))}
                {escribiendoDias && (
                  <label className="fz-regala__num">
                    <input className="input" inputMode="numeric" maxLength={3} aria-label="Días para usarlo" disabled={!editable} value={otrosDias ?? String(b.regalo_dias)}
                      onChange={(e) => { setOtrosDias(e.target.value); const n = Number(e.target.value); if (/^\d{1,3}$/.test(e.target.value) && n >= 1 && n <= 365) cambiar({ regalo_dias: n }); }} />
                    días
                  </label>
                )}
              </div>
            )}
          </fieldset>

          <fieldset>
            <legend>2. ¿Qué gana tu cliente por traerlo?</legend>
            <div className="fz-amigo__frase">
              Por cada
              <span className="fz-club__stepper">
                <button type="button" aria-label="Menos amigos" disabled={!editable || b.cada <= 1} onClick={() => cambiar({ cada: b.cada - 1 })}><Minus size={16} /></button>
                <b aria-live="polite">{b.cada}</b>
                <button type="button" aria-label="Más amigos" disabled={!editable || b.cada >= 5} onClick={() => cambiar({ cada: b.cada + 1 })}><Plus size={16} /></button>
              </span>
              {b.cada === 1 ? 'amigo que venga' : 'amigos que vengan'}, gana:
            </div>
            {catalogo.length > 0 && (
              <select
                className="select" aria-label="Qué gana tu cliente" disabled={!editable}
                value={premioDelCatalogo ? b.catalogo_id! : premioLibre ? 'otro' : ''}
                onChange={(e) => {
                  const x = catalogo.find((i) => i.id === e.target.value);
                  setOtroPremio(e.target.value === 'otro');
                  cambiar({ catalogo_id: x?.id ?? null, premio: x?.nombre ?? '' });
                }}
              >
                <option value="">Elige…</option>
                {catalogo.map((x) => <option key={x.id} value={x.id}>{x.nombre}{x.precio ? ` · ${soles(x.precio)}` : ''}</option>)}
                <option value="otro">Otro…</option>
              </select>
            )}
            {!catalogo.length && (
              <div className="fz-espera__ops" role="radiogroup" aria-label="Qué gana tu cliente">
                {PREMIOS.map((t) => chip(t, t, !premioLibre && b.premio === t, () => { setOtroPremio(false); cambiar({ catalogo_id: null, premio: t }); }))}
                {chip('otro', 'Otro…', premioLibre, () => { setOtroPremio(true); cambiar({ catalogo_id: null, premio: '' }); })}
              </div>
            )}
            {premioLibre && (
              <input className="input" maxLength={80} aria-label="El premio" disabled={!editable} placeholder="Ej.: Corte gratis" value={b.premio} onChange={(e) => { setOtroPremio(true); cambiar({ catalogo_id: null, premio: e.target.value }); }} />
            )}
            {con33 && selloPosible && (
              <label className="check-inline fz-regala__check">
                <input type="checkbox" checked={b.sello_amigo} disabled={!editable} onChange={(e) => cambiar({ sello_amigo: e.target.checked })} /> Y además 1 sello por cada amigo que venga
              </label>
            )}
          </fieldset>

          {con33 && (
            <fieldset>
              <legend>3. Color del cupón</legend>
              <div className="fz-regala__colores" role="radiogroup" aria-label="Color del cupón">
                {COLORES_VALE.map((c) => {
                  const p = paletaVale(marca, c.id);
                  return (
                    <button key={c.id} type="button" role="radio" aria-checked={b.vale_color === c.id} disabled={!editable} className={b.vale_color === c.id ? 'si' : ''} onClick={() => cambiar({ vale_color: c.id })}>
                      <i aria-hidden="true" style={{ background: p.papel, borderColor: p.fondo, color: p.acento }}>Aa</i>{c.nombre}
                    </button>
                  );
                })}
                <label className={propio ? 'si' : ''}>
                  <i aria-hidden="true" className={propio ? '' : 'fz-regala__arco'} style={propio ? { background: b.vale_color, borderColor: paletaVale(marca, b.vale_color).fondo, color: paletaVale(marca, b.vale_color).acento } : undefined}>{propio ? 'Aa' : '+'}</i>Otro…
                  <input type="color" aria-label="Otro color para el cupón" disabled={!editable} value={propio ? b.vale_color : marca} onChange={(e) => cambiar({ vale_color: colorValeValido(e.target.value) })} />
                </label>
              </div>
            </fieldset>
          )}

          <p className="fz-amigo__resumen" role="status">
            {pendiente ?? (
              <>
                El amigo recibe <b>{regalo ?? 'su tarjeta, sin regalo'}</b>{conPlazo ? ` (${plazo(b.regalo_dias).replace('Vale', 'lo usa en')})` : ''}. Cada {b.cada} {b.cada === 1 ? 'amigo que venga' : 'amigos que vengan'}, tu cliente gana <b>{b.premio.trim()}</b>{b.sello_amigo && selloPosible ? ', y 1 sello por cada uno' : ''}.
                {costo !== null && costo > 0 && <> Cada cliente nuevo te cuesta hasta <b>{soles(Math.round(costo * 100) / 100)}</b>, y solo si viene.</>}
              </>
            )}
          </p>

          {editable && (cambios || !guardado.activo) && (
            <button type="button" className="btn btn-primary" disabled={ocupado || Boolean(pendiente)}
              onClick={() => void guardar({ ...b, activo: true }, guardado.activo ? 'Cambios guardados' : 'Prendido. Ya sale en la tarjeta de tus clientes.')}>
              <Check size={17} /> {ocupado ? 'Guardando…' : guardado.activo ? 'Guardar cambios' : 'Guardar y prender'}
            </button>
          )}

          <details className="fz-mas">
            <summary>Lo que Vendemia cuida por ti</summary>
            <ul className="fz-amigo__reglas">
              <li>Tu cliente gana cuando el amigo <b>viene y le pones su primer sello</b>. Sacar la tarjeta no basta.</li>
              <li>El regalo sale en la tarjeta del amigo y en la Caja dice de quién es. Se entrega como cualquier premio.</li>
              <li>El regalo es solo para clientes nuevos: un celular que ya tuvo tarjeta no lo recibe otra vez, aunque se borre.</li>
              <li>Cada cliente puede regalar 10 veces al mes y ganar 2 premios al mes. Así nadie abusa publicando su enlace.</li>
              <li>Si alguien viene recomendado sin enlace, lo anotas al crear su tarjeta: «¿Quién le recomendó?».</li>
            </ul>
          </details>
        </div>
      </div>
    );
  }
}
