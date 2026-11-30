export const MODOS_REGISTRO = ['nombre-celular', 'google-perfil', 'solo-google'] as const;
export type ModoRegistro = (typeof MODOS_REGISTRO)[number];

export interface Registro {
  modo: ModoRegistro;
  nombre: boolean;
  celular: boolean;
  correo: boolean;
}

export const REGISTRO_ACTUAL: Registro = { modo: 'nombre-celular', nombre: true, celular: true, correo: true };

export function registroDe(valor: unknown): Registro {
  if (!valor || typeof valor !== 'object') return REGISTRO_ACTUAL;
  const datos = valor as Partial<Registro>;
  return {
    modo: MODOS_REGISTRO.find((modo) => modo === datos.modo) ?? REGISTRO_ACTUAL.modo,
    nombre: datos.nombre !== false,
    celular: datos.celular !== false,
    correo: datos.correo !== false,
  };
}

export function celularRegistroValido(celular: string): boolean {
  const digitos = celular.replace(/\D/g, '');
  return /^(?:9\d{8}|\d{10,15})$/.test(digitos);
}

export interface PerfilRegistro { nombre: boolean; celular: boolean }
