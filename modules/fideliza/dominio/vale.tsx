/**
 * ══════════════════════════════════════════════════════════════════════════
 * EL VALE · «Diego te regala S/ 6 de descuento»
 * ══════════════════════════════════════════════════════════════════════════
 *
 * Un solo dibujo para los cuatro sitios donde sale (3-dic-2026, sql/0033):
 *   · la imagen que enseña WhatsApp al compartir el enlace (servidor/rutas/vale.tsx, 1200×630);
 *   · la tarjeta del cliente y la página del amigo;
 *   · la vista previa del dueño, que cambia mientras elige el regalo y el color.
 *
 * La imagen la dibuja satori (next/og): solo flex y estilos en línea. Todas las medidas pasan por
 * `u`, en píxeles de 1200 para la imagen y en `cqw` para la web (el contenedor lleva
 * container-type:inline-size), así que se ve igual a cualquier tamaño.
 */
import { paletaVale } from './valeColores';

export { COLORES_VALE, colorValeValido, paletaVale } from './valeColores';

export interface DatosVale {
  negocio: string;
  logo: string | null;
  /** Nombre de pila de quien regala. */
  quien: string;
  /** null = sin regalo: es una invitación. */
  regalo: string | null;
  dias?: number | null;
  marca: string;
  color: string;
}

const recortar = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
export const plazo = (dias: number | null | undefined) =>
  !dias ? '' : dias === 1 ? 'Vale 1 día' : dias % 7 === 0 && dias < 28 ? `Vale ${dias / 7} ${dias === 7 ? 'semana' : 'semanas'}` : `Vale ${dias} días`;

export function Vale({ d, u }: { d: DatosVale; u: (n: number) => string }) {
  const p = paletaVale(d.marca, d.color);
  const grande = recortar(d.regalo ?? d.negocio, 60);
  const tam = grande.length <= 12 ? 128 : grande.length <= 20 ? 104 : grande.length <= 32 ? 84 : 66;
  const fila = { display: 'flex' } as const;
  const corte = (arriba: boolean) => (
    <div style={{ ...fila, position: 'absolute', left: u(318), [arriba ? 'top' : 'bottom']: u(-34), width: u(68), height: u(68), borderRadius: u(34), background: p.fondo }} />
  );
  return (
    <div style={{ ...fila, width: u(1200), height: u(630), padding: u(44), background: p.fondo, color: p.tinta, fontFamily: "Jakarta, 'Plus Jakarta Sans', system-ui, sans-serif", fontWeight: 600, boxSizing: 'border-box', textAlign: 'left' }}>
      <div style={{ ...fila, position: 'relative', width: u(1112), height: u(542), background: p.papel, borderRadius: u(48), overflow: 'hidden' }}>
        <div style={{ ...fila, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', width: u(352), height: '100%', flexShrink: 0 }}>
          <div style={{ ...fila, alignItems: 'center', justifyContent: 'center', width: u(220), height: u(220), borderRadius: u(110), background: d.logo ? '#FFFFFF' : p.inicial, overflow: 'hidden', color: '#171412', fontSize: u(104), fontWeight: 800, lineHeight: 1 }}>
            {d.logo
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={d.logo} alt="" width={220} height={220} style={{ width: u(220), height: u(220), objectFit: 'cover' }} />
              : d.negocio.slice(0, 1).toUpperCase()}
          </div>
        </div>
        <div style={{ ...fila, width: 0, height: '100%', borderLeft: `${u(6)} dashed ${p.borde}`, flexShrink: 0 }} />
        {corte(true)}
        {corte(false)}
        <div style={{ ...fila, flexDirection: 'column', justifyContent: 'center', width: u(754), height: '100%', padding: `0 ${u(44)} 0 ${u(56)}`, boxSizing: 'border-box' }}>
          <div style={{ ...fila, fontSize: u(50), lineHeight: 1.2, color: p.tinta }}>{recortar(d.quien, 18)} te {d.regalo ? 'regala' : 'invita a'}</div>
          <div style={{ ...fila, marginTop: u(10), fontSize: u(tam), lineHeight: 1.06, fontWeight: 800, letterSpacing: u(-2), color: p.acento, overflowWrap: 'anywhere' }}>{grande}</div>
          <div style={{ ...fila, flexDirection: 'column', marginTop: u(26), fontSize: u(42), lineHeight: 1.25, color: p.suave }}>
            <div style={{ ...fila }}>{d.regalo ? `En ${recortar(d.negocio, 28)}` : 'Saca tu tarjeta y junta premios'}</div>
            {d.regalo && d.dias ? <div style={{ ...fila }}>{plazo(d.dias)}</div> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/** El vale en la web: ocupa el ancho que tenga. */
export function ValeWeb({ d, className = '' }: { d: DatosVale; className?: string }) {
  const texto = d.regalo ? `${d.quien} te regala ${d.regalo} en ${d.negocio}` : `${d.quien} te invita a ${d.negocio}`;
  return (
    <div className={className} role="img" aria-label={texto} style={{ containerType: 'inline-size', width: '100%', aspectRatio: '1200 / 630', borderRadius: 18, overflow: 'hidden' }}>
      <Vale d={d} u={(n) => `${n / 12}cqw`} />
    </div>
  );
}

/**
 * 8-dic-2026 · lo que se MANDA por WhatsApp (1080×1080): el vale y, debajo, su QR con qué hacer.
 * Va como foto, no como vista previa del enlace: llega siempre, se ve grande y se puede escanear
 * desde otro teléfono (o con la cámara del local). El QR abre la misma invitación que el enlace:
 * al sacar la tarjeta queda anotado quién lo invitó y cuenta en su primera visita.
 */
export function ValeEnvio({ d, qr, u }: { d: DatosVale; qr: string; u: (n: number) => string }) {
  const p = paletaVale(d.marca, d.color);
  const fila = { display: 'flex' } as const;
  return (
    <div style={{ ...fila, flexDirection: 'column', width: u(1080), height: u(1080), background: p.fondo, fontFamily: "Jakarta, 'Plus Jakarta Sans', system-ui, sans-serif", fontWeight: 600 }}>
      <Vale d={d} u={(n) => u(n * 0.9)} />
      <div style={{ ...fila, alignItems: 'center', gap: u(40), margin: `0 ${u(40)} ${u(40)}`, padding: u(36), flexGrow: 1, borderRadius: u(43), background: p.papel, color: p.tinta }}>
        <div style={{ ...fila, padding: u(16), borderRadius: u(28), background: '#FFFFFF', flexShrink: 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt="" width={330} height={330} style={{ width: u(330), height: u(330) }} />
        </div>
        <div style={{ ...fila, flexDirection: 'column', width: u(520) }}>
          <div style={{ ...fila, fontSize: u(54), fontWeight: 800, lineHeight: 1.1, color: p.acento }}>Escanéalo</div>
          <div style={{ ...fila, marginTop: u(14), fontSize: u(36), lineHeight: 1.3 }}>
            {d.regalo ? 'Sacas tu tarjeta con tu regalo ya guardado.' : 'Sacas tu tarjeta y empiezas a juntar premios.'}
          </div>
          <div style={{ ...fila, marginTop: u(18), fontSize: u(30), lineHeight: 1.3, color: p.suave }}>
            {d.regalo ? 'O toca el enlace del mensaje. Lo usas en tu primera visita.' : 'O toca el enlace del mensaje.'}
          </div>
        </div>
      </div>
    </div>
  );
}
