'use client';

/**
 * Abrir el asistente desde cualquier pantalla del panel, con una pregunta ya hecha
 * («¿Qué hago hoy?» en el CRM) o en el tablero de post-its. Lo escucha Operador.tsx.
 * Un evento del navegador y no un contexto: así quien lo llama no depende de dónde está montado.
 */
export const EVENTO_ASISTENTE = 'vendemia:asistente';

export interface PedidoAsistente {
  pregunta?: string;
  tablero?: boolean;
}

export function preguntarAlAsistente(pregunta: string): void {
  window.dispatchEvent(new CustomEvent<PedidoAsistente>(EVENTO_ASISTENTE, { detail: { pregunta } }));
}

export function abrirPendientes(): void {
  window.dispatchEvent(new CustomEvent<PedidoAsistente>(EVENTO_ASISTENTE, { detail: { tablero: true } }));
}
