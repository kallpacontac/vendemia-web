/**
 * Los proveedores de correo que se conectan con un toque, y «Otro» para escribir los datos.
 * Lo usan el formulario del panel y el servidor (por eso no lleva 'server-only').
 *
 * Outlook/Hotmail NO está: desde sep-2024 Microsoft no deja entrar por IMAP con contraseña de
 * aplicación en cuentas personales (pide OAuth). Con un dominio en Microsoft 365, depende de su
 * administrador; se prueba con «Otro».
 */
export type Proveedor = 'gmail' | 'zoho' | 'hostinger' | 'otro';

export interface Servidores {
  imap_host: string;
  imap_port: number;
  smtp_host: string;
  smtp_port: number;
}

export const PROVEEDORES: { id: Proveedor; nombre: string; ayuda: string; servidores: Servidores | null }[] = [
  {
    id: 'gmail',
    nombre: 'Gmail o Google Workspace',
    ayuda: 'Cuenta de Google › Seguridad › Verificación en 2 pasos (actívala) › Contraseñas de aplicación. Crea una llamada «Vendemia» y pega aquí las 16 letras.',
    servidores: { imap_host: 'imap.gmail.com', imap_port: 993, smtp_host: 'smtp.gmail.com', smtp_port: 465 },
  },
  {
    id: 'zoho',
    nombre: 'Zoho Mail',
    ayuda: 'Zoho › Mi cuenta › Seguridad › Contraseñas específicas de aplicación. Y en Zoho Mail › Ajustes › Correo › IMAP, activa el acceso IMAP.',
    servidores: { imap_host: 'imap.zoho.com', imap_port: 993, smtp_host: 'smtp.zoho.com', smtp_port: 465 },
  },
  {
    id: 'hostinger',
    nombre: 'Hostinger',
    ayuda: 'Usa la contraseña del buzón (la que pusiste al crearlo en hPanel › Correos).',
    servidores: { imap_host: 'imap.hostinger.com', imap_port: 993, smtp_host: 'smtp.hostinger.com', smtp_port: 465 },
  },
  {
    id: 'otro',
    nombre: 'Otro',
    ayuda: 'Los datos de IMAP y SMTP te los da tu proveedor de correo (suelen estar en «Configurar en Outlook / Thunderbird»).',
    servidores: null,
  },
];

export const proveedor = (id: string) => PROVEEDORES.find((p) => p.id === id) ?? PROVEEDORES[PROVEEDORES.length - 1];

/** ¿Parece un correo? La misma forma que valida la base en otras fichas. */
export const esCorreo = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
