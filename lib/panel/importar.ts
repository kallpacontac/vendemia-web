/**
 * ══════════════════════════════════════════════════════════════════════════
 * IMPORTAR CLIENTES · leer el Excel (o CSV) del negocio y dejarlo listo
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 7-dic-2026, BC Group: «subir su Excel de clientes». Aquí solo se LEE y se
 * limpia; guardar es la RPC clientes_importar (datos 0045), que nunca pisa lo
 * que ya tiene un cliente.
 *
 *   leerArchivo(file)   .xlsx o .csv → { encabezados, filas } (texto)
 *   adivinarColumnas    qué columna es el nombre, el celular… por su título
 *   prepararFilas       → filas para la RPC + lo que se descarta y por qué
 *
 * El .xlsx se lee sin librerías: es un ZIP; las partes van comprimidas con
 * deflate y DecompressionStream('deflate-raw') las abre (Chrome 103+, Safari
 * 16.4+, Firefox 113+). Solo la PRIMERA hoja del libro.
 */

export interface Tabla {
  encabezados: string[];
  filas: string[][];
}

export type Campo = 'nombre' | 'apellido' | 'telefono' | 'correo' | 'cumple' | 'etiquetas' | 'notas';

export const CAMPOS: { id: Campo; label: string; obligatorio?: boolean }[] = [
  { id: 'nombre', label: 'Nombre', obligatorio: true },
  { id: 'apellido', label: 'Apellido' },
  { id: 'telefono', label: 'Celular', obligatorio: true },
  { id: 'correo', label: 'Correo' },
  { id: 'cumple', label: 'Cumpleaños' },
  { id: 'etiquetas', label: 'Etiquetas' },
  { id: 'notas', label: 'Notas' },
];

/** Índice de columna por campo; -1 = no está. */
export type Columnas = Record<Campo, number>;

export interface FilaImportar {
  /** Número de fila en el Excel (la 1 es el encabezado). */
  fila: number;
  nombre: string;
  telefono: string;
  correo?: string;
  cumple?: string;
  etiquetas?: string[];
  notas?: string;
}

export interface Preparado {
  listas: FilaImportar[];
  sinCelular: number[];
  repetidas: number[];
}

/* ── Texto ─────────────────────────────────────────────────────────────── */

const sinTildes = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const PATRONES: [Campo, RegExp][] = [
  ['apellido', /apellido/],
  ['correo', /(correo|e-?mail|mail)/],
  ['telefono', /(cel|telef|movil|whats|phone|numero|nro|fono)/],
  ['cumple', /(cumple|nacimiento|birth|f\.? ?nac)/],
  ['etiquetas', /(etiqueta|segmento|categoria|tag|grupo|tipo de cliente)/],
  ['notas', /(nota|observ|comentario|detalle)/],
  ['nombre', /(nombre|cliente|name|razon social|contacto)/],
];

export function adivinarColumnas(encabezados: string[]): Columnas {
  const c: Columnas = { nombre: -1, apellido: -1, telefono: -1, correo: -1, cumple: -1, etiquetas: -1, notas: -1 };
  encabezados.forEach((h, i) => {
    const t = sinTildes(h);
    if (!t) return;
    for (const [campo, re] of PATRONES) {
      if (c[campo] === -1 && re.test(t)) {
        c[campo] = i;
        return;
      }
    }
  });
  return c;
}

/** Igual que v2_telefono (datos 0004): 9 dígitos que empiezan en 9 → 51 delante. */
export function normalizarTelefono(s: string): string {
  let d = (s ?? '').replace(/\.0+$/, '').replace(/\D/g, '');
  if (/^00\d+/.test(d)) d = d.slice(2);
  return /^9\d{8}$/.test(d) ? `51${d}` : d;
}

const p2 = (n: number) => String(n).padStart(2, '0');

/**
 * El cumpleaños como 'MM-DD' (sin año, datos 0017) o '' si no se entiende.
 * En Perú se escribe día/mes: 24/12/1990, 24-12, 24/12. También 1990-12-24 y
 * el número de serie de Excel (una celda con formato de fecha).
 */
export function normalizarCumple(s: string): string {
  const t = (s ?? '').trim();
  if (!t) return '';
  let d = 0;
  let m = 0;
  let x: RegExpExecArray | null;
  if ((x = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(t))) [m, d] = [+x[2], +x[3]];
  else if ((x = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/.exec(t))) [d, m] = [+x[1], +x[2]];
  else if (/^\d{4,5}(\.\d+)?$/.test(t)) {
    const fecha = new Date(Date.UTC(1899, 11, 30) + Math.floor(+t) * 86400000);
    [d, m] = [fecha.getUTCDate(), fecha.getUTCMonth() + 1];
  } else return '';
  if (m < 1 || m > 12 || d < 1 || d > 31) return '';
  return `${p2(m)}-${p2(d)}`;
}

export function prepararFilas(t: Tabla, col: Columnas, etiquetaParaTodos = ''): Preparado {
  const listas: FilaImportar[] = [];
  const sinCelular: number[] = [];
  const repetidas: number[] = [];
  const vistos = new Set<string>();
  const celda = (f: string[], i: number) => (i >= 0 ? (f[i] ?? '').trim() : '');
  const extra = etiquetaParaTodos.trim().slice(0, 30);
  t.filas.forEach((f, k) => {
    const fila = k + 2;
    if (f.every((v) => !String(v ?? '').trim())) return;
    const tel = normalizarTelefono(celda(f, col.telefono));
    if (!/^\d{8,15}$/.test(tel)) {
      sinCelular.push(fila);
      return;
    }
    if (vistos.has(tel)) {
      repetidas.push(fila);
      return;
    }
    vistos.add(tel);
    const nombre = [celda(f, col.nombre), celda(f, col.apellido)].filter(Boolean).join(' ').replace(/\s+/g, ' ');
    const etiquetas = [
      ...celda(f, col.etiquetas).split(/[,;|]/).map((e) => e.trim()).filter(Boolean),
      ...(extra ? [extra] : []),
    ];
    const r: FilaImportar = { fila, nombre, telefono: tel };
    const correo = celda(f, col.correo).toLowerCase();
    if (correo) r.correo = correo;
    const cumple = normalizarCumple(celda(f, col.cumple));
    if (cumple) r.cumple = cumple;
    if (etiquetas.length) r.etiquetas = etiquetas;
    const notas = celda(f, col.notas);
    if (notas) r.notas = notas;
    listas.push(r);
  });
  return { listas, sinCelular, repetidas };
}

/* ── CSV ───────────────────────────────────────────────────────────────── */

export function leerCsv(texto: string): string[][] {
  const s = texto.replace(/^﻿/, '');
  const primera = s.split(/\r?\n/, 1)[0] ?? '';
  const sep = [';', '\t', ','].reduce((a, b) => ((primera.split(b).length > primera.split(a).length ? b : a)), ',');
  const filas: string[][] = [];
  let fila: string[] = [];
  let campo = '';
  let comillas = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (comillas) {
      if (ch === '"' && s[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (ch === '"') comillas = false;
      else campo += ch;
    } else if (ch === '"') comillas = true;
    else if (ch === sep) {
      fila.push(campo);
      campo = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      fila.push(campo);
      filas.push(fila);
      fila = [];
      campo = '';
    } else campo += ch;
  }
  if (campo || fila.length) {
    fila.push(campo);
    filas.push(fila);
  }
  return filas;
}

/* ── XLSX ──────────────────────────────────────────────────────────────── */

const desescapar = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');

async function inflar(datos: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw');
  const flujo = new Blob([datos as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(flujo).arrayBuffer());
}

/** Las partes del ZIP por nombre, ya descomprimidas (solo las que se piden). */
async function partesZip(buf: ArrayBuffer, quiero: (nombre: string) => boolean): Promise<Map<string, string>> {
  const v = new DataView(buf);
  const b = new Uint8Array(buf);
  let fin = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      fin = i;
      break;
    }
  }
  if (fin < 0) throw new Error('No es un archivo de Excel (.xlsx) válido.');
  const total = v.getUint16(fin + 10, true);
  let p = v.getUint32(fin + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, string>();
  for (let k = 0; k < total; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) break;
    const metodo = v.getUint16(p + 10, true);
    const tamC = v.getUint32(p + 20, true);
    const largoN = v.getUint16(p + 28, true);
    const largoE = v.getUint16(p + 30, true);
    const largoCom = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const nombre = dec.decode(b.subarray(p + 46, p + 46 + largoN));
    p += 46 + largoN + largoE + largoCom;
    if (!quiero(nombre)) continue;
    const ini = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const crudo = b.subarray(ini, ini + tamC);
    const datos = metodo === 0 ? crudo : metodo === 8 ? await inflar(crudo) : null;
    if (datos) out.set(nombre, dec.decode(datos));
  }
  return out;
}

/** 'BC12' → 54 (índice de columna desde 0). */
function indiceColumna(ref: string): number {
  const letras = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export async function leerXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const partes = await partesZip(buf, (n) => n.startsWith('xl/') && n.endsWith('.xml') || n.endsWith('.rels'));
  // La primera hoja según el libro, no «sheet1» a ciegas.
  const libro = partes.get('xl/workbook.xml') ?? '';
  const rid = /<(?:\w+:)?sheet\b[^>]*\br:id="([^"]+)"/.exec(libro)?.[1];
  const rels = partes.get('xl/_rels/workbook.xml.rels') ?? '';
  let ruta = 'xl/worksheets/sheet1.xml';
  if (rid) {
    const rel = new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*>`).exec(rels)?.[0] ?? '';
    const target = /Target="([^"]+)"/.exec(rel)?.[1];
    if (target) ruta = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
  }
  const hoja = partes.get(ruta);
  if (!hoja) throw new Error('No encontré la primera hoja del Excel.');

  const compartidos: string[] = [];
  const ss = partes.get('xl/sharedStrings.xml') ?? '';
  for (const si of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
    compartidos.push(desescapar([...si[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join('')));
  }

  const filas: string[][] = [];
  for (const fila of hoja.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const r = Number(/\br="(\d+)"/.exec(fila[1])?.[1] ?? filas.length + 1) - 1;
    const celdas: string[] = [];
    for (const c of fila[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const dentro = c[2] ?? '';
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const i = ref ? indiceColumna(ref) : celdas.length;
      const tipo = /\bt="(\w+)"/.exec(attrs)?.[1] ?? 'n';
      const v = /<v>([\s\S]*?)<\/v>/.exec(dentro)?.[1] ?? '';
      let valor = '';
      if (tipo === 's') valor = compartidos[Number(v)] ?? '';
      else if (tipo === 'inlineStr') valor = desescapar([...dentro.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
      else valor = desescapar(v);
      celdas[i] = valor;
    }
    filas[r] = Array.from(celdas, (x) => x ?? '');
  }
  return Array.from(filas, (x) => x ?? []);
}

export async function leerArchivo(archivo: File): Promise<Tabla> {
  const nombre = archivo.name.toLowerCase();
  let crudas: string[][];
  if (nombre.endsWith('.xlsx')) crudas = await leerXlsx(await archivo.arrayBuffer());
  else if (nombre.endsWith('.csv') || nombre.endsWith('.txt')) crudas = leerCsv(await archivo.text());
  else if (nombre.endsWith('.xls')) throw new Error('Ese es un Excel antiguo (.xls). Ábrelo y guárdalo como .xlsx o .csv.');
  else throw new Error('Sube un archivo .xlsx o .csv.');
  // El encabezado es la primera fila con algo escrito.
  const ini = crudas.findIndex((f) => f.some((v) => String(v ?? '').trim()));
  if (ini < 0) return { encabezados: [], filas: [] };
  return { encabezados: crudas[ini].map((h) => String(h ?? '').trim()), filas: crudas.slice(ini + 1) };
}
