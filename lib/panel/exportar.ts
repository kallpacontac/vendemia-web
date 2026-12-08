/**
 * ══════════════════════════════════════════════════════════════════════════
 * EXPORTAR EL NEGOCIO · un Excel con ventas, caja, gastos y clientes
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 7-dic-2026, BC Group: «exportación integral de la información comercial y
 * de clientes». Hasta aquí se exportaban por separado los clientes (CSV, en
 * Clientes) y las comisiones (CSV, en Comisiones); ventas, gastos y la caja no
 * salían de ningún sitio.
 *
 * UN archivo, varias hojas (lib/panel/xlsx.ts):
 *   Resumen         los totales del periodo, cada uno con lo que significa
 *   Ventas          v_movimientos del periodo: citas y pedidos, cobrado o no
 *   Otros ingresos  lo apuntado a mano en la Caja (caja_ingresos_leer)
 *   Gastos          gastos del periodo, con el tipo (negocio/adelanto/personal)
 *   Clientes        TODOS los clientes, con etiquetas y lo que dejaron en el periodo
 *
 * Las tres cifras de dinero NO son la misma (ver lib/panel/dinero.ts): «Ventas»
 * es lo que cuenta como ingreso; «Cobrado» es lo que alguien marcó cobrado. El
 * Resumen lo dice en la propia hoja para que el contador no lo tome por error.
 *
 * Las funciones `armar*` son puras (se prueban sin base); `leerParaExportar`
 * es la única que consulta.
 */
import { supabase } from '@/lib/supabase/client';
import { getMovimientos } from '@/lib/supabase/queries';
import type { GastoRow, MovimientoRow } from '@/lib/supabase/types';
import { contactosDeTodos } from './bandeja';
import { entroEnCaja, esIngreso } from './dinero';
import { ESTADO_CITA, status } from './format';
import { etiquetaMetodo } from './metodosPago';
import type { Celda, Hoja } from './xlsx';

export interface ClienteExportar {
  id: string;
  name: string | null;
  phone: string;
  customer_email: string | null;
  status: string | null;
  /** 'YYYY-MM-DD' o ''. */
  alta: string;
}

export interface OtroIngreso {
  dia: string;
  concepto: string;
  importe: number;
  metodo: string;
  sede?: string;
  employee_id?: string;
}

export interface DatosExportar {
  desde: string;
  hasta: string;
  movimientos: MovimientoRow[];
  gastos: GastoRow[];
  otrosIngresos: OtroIngreso[];
  /** null = no se pudieron leer (sin la RPC): la hoja lo dice en vez de salir vacía. */
  otrosIngresosLeidos: boolean;
  clientes: ClienteExportar[];
  etiquetas: Map<string, string[]>;
  empleados: Map<string, string>;
  /** `appointment:<id>` / `order:<id>` → método de pago. */
  metodo: Map<string, string>;
  /** `appointment:<id>` → sede. */
  sede: Map<string, string>;
}

const ESTADO_PEDIDO: Record<string, string> = {
  pending: 'Pendiente',
  pending_payment: 'Esperando pago',
  paid: 'Pagado',
  confirmed: 'Confirmado',
  preparing: 'En preparación',
  ready: 'Listo',
  shipped: 'En camino',
  delivered: 'Entregado',
  completed: 'Entregado',
  cancelled: 'Cancelado',
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function estadoLegible(m: Pick<MovimientoRow, 'fuente' | 'estado'>): string {
  if (m.fuente === 'appointment') return ESTADO_CITA[m.estado as keyof typeof ESTADO_CITA]?.label ?? m.estado;
  return ESTADO_PEDIDO[m.estado] ?? m.estado;
}

const TIPO_GASTO: Record<string, string> = { negocio: 'Del negocio', adelanto: 'Adelanto de sueldo', personal: 'Personal del dueño' };

export function armarVentas(d: DatosExportar): Hoja {
  const porId = new Map(d.clientes.map((c) => [c.id, c]));
  const filas: Celda[][] = [
    ['Fecha', 'Tipo', 'Concepto', 'Unidades', 'Importe (S/)', 'Estado', 'Cuenta como venta', 'Cobrado', 'Método de pago', 'Cliente', 'Teléfono', 'Profesional', 'Sede'],
  ];
  const orden = [...d.movimientos].sort((a, b) =>
    (a.fecha_servicio ?? a.fecha_creacion).localeCompare(b.fecha_servicio ?? b.fecha_creacion),
  );
  for (const m of orden) {
    const clave = `${m.fuente}:${m.movimiento_id}`;
    const c = m.lead_id ? porId.get(m.lead_id) : undefined;
    filas.push([
      (m.fecha_servicio ?? m.fecha_creacion ?? '').slice(0, 10),
      m.fuente === 'appointment' ? 'Cita' : 'Pedido',
      m.concepto,
      m.unidades || null,
      r2(Number(m.importe) || 0),
      estadoLegible(m),
      esIngreso(m) ? 'Sí' : 'No',
      entroEnCaja(m) ? 'Sí' : 'No',
      d.metodo.has(clave) ? etiquetaMetodo(d.metodo.get(clave)) : '',
      c?.name ?? '',
      c?.phone ?? '',
      m.employee_id ? (d.empleados.get(m.employee_id) ?? '') : '',
      d.sede.get(clave) ?? '',
    ]);
  }
  return { nombre: 'Ventas', filas, anchos: [12, 9, 34, 9, 12, 18, 10, 9, 16, 26, 15, 20, 16] };
}

export function armarGastos(d: DatosExportar): Hoja {
  const filas: Celda[][] = [['Fecha', 'Concepto', 'Categoría', 'Tipo', 'Para quién', 'Importe (S/)']];
  for (const g of [...d.gastos].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    filas.push([
      g.fecha,
      g.concepto,
      g.categoria,
      TIPO_GASTO[g.tipo ?? 'negocio'] ?? g.tipo ?? '',
      g.employee_id ? (d.empleados.get(g.employee_id) ?? '') : '',
      r2(Number(g.importe) || 0),
    ]);
  }
  return { nombre: 'Gastos', filas, anchos: [12, 34, 18, 20, 20, 12] };
}

export function armarOtrosIngresos(d: DatosExportar): Hoja {
  const filas: Celda[][] = [['Fecha', 'Concepto', 'Método de pago', 'Importe (S/)', 'Sede', 'Profesional']];
  if (!d.otrosIngresosLeidos) filas.push(['No se pudieron leer los ingresos apuntados a mano en este periodo.']);
  for (const i of [...d.otrosIngresos].sort((a, b) => a.dia.localeCompare(b.dia))) {
    filas.push([i.dia, i.concepto, etiquetaMetodo(i.metodo), r2(i.importe), i.sede ?? '', i.employee_id ? (d.empleados.get(i.employee_id) ?? '') : '']);
  }
  return { nombre: 'Otros ingresos', filas, anchos: [12, 34, 16, 12, 16, 20] };
}

export function armarClientes(d: DatosExportar): Hoja {
  const compras = new Map<string, { n: number; total: number; ultima: string }>();
  for (const m of d.movimientos) {
    if (!m.lead_id || !esIngreso(m)) continue;
    const f = (m.fecha_servicio ?? m.fecha_creacion ?? '').slice(0, 10);
    const x = compras.get(m.lead_id) ?? { n: 0, total: 0, ultima: '' };
    x.n += 1;
    x.total += Number(m.importe) || 0;
    if (f > x.ultima) x.ultima = f;
    compras.set(m.lead_id, x);
  }
  const filas: Celda[][] = [
    ['Nombre', 'Teléfono', 'Correo', 'Estado', 'Etiquetas', 'Cliente desde', 'Compras en el periodo', 'Total en el periodo (S/)', 'Última compra'],
  ];
  const orden = [...d.clientes].sort((a, b) => (compras.get(b.id)?.total ?? 0) - (compras.get(a.id)?.total ?? 0) || (a.name ?? '').localeCompare(b.name ?? ''));
  for (const c of orden) {
    const x = compras.get(c.id);
    filas.push([
      c.name ?? '',
      c.phone,
      c.customer_email ?? '',
      status(c.status).label,
      (d.etiquetas.get(`lead:${c.id}`) ?? []).join(', '),
      c.alta,
      x?.n ?? 0,
      r2(x?.total ?? 0),
      x?.ultima ?? '',
    ]);
  }
  return { nombre: 'Clientes', filas, anchos: [26, 15, 28, 16, 26, 13, 12, 14, 13] };
}

export function armarResumen(d: DatosExportar, negocio: string): Hoja {
  const ventas = r2(d.movimientos.filter(esIngreso).reduce((t, m) => t + (Number(m.importe) || 0), 0));
  const cobrado = r2(d.movimientos.filter(entroEnCaja).reduce((t, m) => t + (Number(m.importe) || 0), 0));
  const otros = r2(d.otrosIngresos.reduce((t, i) => t + i.importe, 0));
  const gastosNegocio = r2(d.gastos.filter((g) => (g.tipo ?? 'negocio') === 'negocio').reduce((t, g) => t + (Number(g.importe) || 0), 0));
  const adelantos = r2(d.gastos.filter((g) => g.tipo === 'adelanto').reduce((t, g) => t + (Number(g.importe) || 0), 0));
  const personales = r2(d.gastos.filter((g) => g.tipo === 'personal').reduce((t, g) => t + (Number(g.importe) || 0), 0));
  const filas: Celda[][] = [
    ['Concepto', 'Importe (S/)', 'Qué significa'],
    ['Negocio', null, negocio],
    ['Periodo', null, `${d.desde} al ${d.hasta}`],
    ['Ventas', ventas, 'Citas y pedidos que cuentan como venta (incluye lo agendado que aún no se cobró).'],
    ['Cobrado', cobrado, 'De esas ventas, lo que alguien marcó como cobrado.'],
    ['Otros ingresos', otros, 'Ingresos apuntados a mano en la Caja.'],
    ['Gastos del negocio', gastosNegocio, 'Gastos tipo «del negocio».'],
    ['Adelantos de sueldo', adelantos, 'Se descuentan de la comisión de cada profesional.'],
    ['Gastos personales', personales, 'Gastos del dueño pagados con la caja.'],
    ['Resultado de caja', r2(cobrado + otros - gastosNegocio - adelantos - personales), 'Cobrado + otros ingresos − todos los gastos.'],
    [],
    ['Clientes', d.clientes.length, 'Todos los clientes del negocio (hoja Clientes).'],
    ['Movimientos', d.movimientos.length, 'Filas de la hoja Ventas.'],
  ];
  return { nombre: 'Resumen', filas, anchos: [22, 14, 70] };
}

export function armarLibro(d: DatosExportar, negocio: string): Hoja[] {
  return [armarResumen(d, negocio), armarVentas(d), armarOtrosIngresos(d), armarGastos(d), armarClientes(d)];
}

/* ── Lectura ───────────────────────────────────────────────────────────── */

function* tandas<T>(xs: T[], n: number): Generator<T[]> {
  for (let i = 0; i < xs.length; i += n) yield xs.slice(i, i + n);
}

/** Días 'YYYY-MM-DD' entre dos fechas, ambas incluidas. */
export function diasEntre(desde: string, hasta: string): string[] {
  const out: string[] = [];
  const d = new Date(`${desde}T12:00:00`);
  const fin = new Date(`${hasta}T12:00:00`);
  for (let i = 0; d <= fin && i < 400; i++) {
    const p = (n: number) => String(n).padStart(2, '0');
    out.push(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
    d.setDate(d.getDate() + 1);
  }
  return out;
}

export async function leerParaExportar(companyId: string, desde: string, hasta: string): Promise<DatosExportar> {
  const sb = supabase();
  const [movimientos, gastosR, clientesR, empleadosR, etiquetas] = await Promise.all([
    getMovimientos(companyId, desde, hasta),
    sb.from('gastos').select('*').eq('company_id', companyId).gte('fecha', desde).lte('fecha', hasta).limit(5000),
    sb.from('leads').select('id, name, phone, customer_email, status, created_ts').eq('company_id', companyId).limit(20000),
    sb.from('employees').select('id, name').eq('company_id', companyId),
    contactosDeTodos(companyId).catch(() => new Map()),
  ]);
  if (gastosR.error) throw gastosR.error;
  if (clientesR.error) throw clientesR.error;

  // Método de pago y sede: no vienen en v_movimientos.
  const metodo = new Map<string, string>();
  const sede = new Map<string, string>();
  const citas = [...new Set(movimientos.filter((m) => m.fuente === 'appointment').map((m) => m.movimiento_id))];
  const pedidos = [...new Set(movimientos.filter((m) => m.fuente === 'order').map((m) => m.movimiento_id))];
  for (const t of tandas(citas, 200)) {
    let r = await sb.from('appointments').select('id, metodo_pago, sede').in('id', t);
    // Sin la columna sede (antes de tu-pagina 0023): solo el método.
    if (r.error) r = (await sb.from('appointments').select('id, metodo_pago').in('id', t)) as typeof r;
    for (const a of (r.data ?? []) as { id: string; metodo_pago: string | null; sede?: string | null }[]) {
      if (a.metodo_pago) metodo.set(`appointment:${a.id}`, a.metodo_pago);
      if (a.sede) sede.set(`appointment:${a.id}`, a.sede);
    }
  }
  for (const t of tandas(pedidos, 200)) {
    const r = await sb.from('orders').select('id, payment_method').in('id', t);
    for (const o of (r.data ?? []) as { id: string; payment_method: string | null }[]) {
      if (o.payment_method) metodo.set(`order:${o.id}`, o.payment_method);
    }
  }

  // Otros ingresos: la RPC es por día. Con periodos largos, en tandas de 8.
  const otrosIngresos: OtroIngreso[] = [];
  let otrosIngresosLeidos = true;
  for (const t of tandas(diasEntre(desde, hasta), 8)) {
    const rs = await Promise.all(t.map((dia) => sb.rpc('caja_ingresos_leer', { p_company: companyId, p_dia: dia })));
    for (const r of rs) {
      if (r.error) {
        otrosIngresosLeidos = false;
        continue;
      }
      for (const i of (r.data ?? []) as OtroIngreso[]) otrosIngresos.push({ ...i, importe: Number(i.importe) || 0 });
    }
    if (!otrosIngresosLeidos) break;
  }

  const empleados = new Map(((empleadosR.data ?? []) as { id: string; name: string | null }[]).map((e) => [String(e.id), e.name ?? '']));
  const clientes: ClienteExportar[] = ((clientesR.data ?? []) as (Omit<ClienteExportar, 'alta'> & { created_ts: string | null })[]).map((c) => ({
    id: String(c.id),
    name: c.name,
    phone: c.phone,
    customer_email: c.customer_email,
    status: c.status,
    alta: (c.created_ts ?? '').slice(0, 10),
  }));

  return {
    desde,
    hasta,
    movimientos,
    gastos: ((gastosR.data ?? []) as GastoRow[]).map((g) => ({ ...g, importe: Number(g.importe ?? 0) })),
    otrosIngresos,
    otrosIngresosLeidos,
    clientes,
    etiquetas: new Map([...(etiquetas as Map<string, { etiquetas: string[] }>)].map(([k, v]) => [k, v.etiquetas])),
    empleados,
    metodo,
    sede,
  };
}
