/**
 * Las plantillas de WhatsApp que Vendemia pide aprobar en la cuenta de cada
 * negocio al conectarlo. Sin plantilla aprobada, la API oficial NO deja escribir
 * a un cliente que no escribió en las últimas 24 h: recordatorios y avisos
 * salen por aquí.
 *
 * El bot las usa por NOMBRE y con los parámetros en este orden
 * (docs/prompt-bot-meta-cloud-api.md). Cambiar un texto = nombre nuevo
 * (…_v2): una plantilla aprobada no se edita sin volver a revisión.
 *
 * Reglas de Meta que ya cumplen: ninguna variable al principio ni al final del
 * cuerpo, ejemplos para cada variable, idioma «es».
 * «Te toca volver» puede que Meta la pase a MARKETING (cuesta más); se pide
 * como UTILITY y se acepta lo que decida.
 */
export interface Plantilla {
  nombre: string;
  categoria: 'UTILITY' | 'MARKETING';
  para: string;
  cuerpo: string;
  ejemplo: string[];
}

export const IDIOMA_PLANTILLAS = 'es';

export const PLANTILLAS: Plantilla[] = [
  {
    nombre: 'vendemia_recordatorio_cita',
    categoria: 'UTILITY',
    para: 'Recordatorio antes de la cita',
    cuerpo: 'Hola {{1}}, te recordamos tu cita de {{2}} en {{3}} el {{4}}. Si necesitas cambiarla, responde a este mensaje.',
    ejemplo: ['María', 'corte y color', 'Salón Aurora', 'sábado 13 a las 4:00 p. m.'],
  },
  {
    nombre: 'vendemia_confirmacion_cita',
    categoria: 'UTILITY',
    para: 'Confirmación de una cita',
    cuerpo: 'Hola {{1}}, tu cita de {{2}} en {{3}} quedó confirmada para el {{4}}. Si necesitas cambiarla, responde a este mensaje.',
    ejemplo: ['María', 'manicure', 'Salón Aurora', 'viernes 12 a las 11:00 a. m.'],
  },
  {
    nombre: 'vendemia_te_toca_volver',
    categoria: 'UTILITY',
    para: 'Recordatorio de mantenimiento («te toca volver»)',
    cuerpo: 'Hola {{1}}, ya pasaron {{2}} desde tu {{3}} en {{4}}. ¿Quieres que te separemos una hora? Responde a este mensaje y te ayudamos.',
    ejemplo: ['María', '6 semanas', 'tinte', 'Salón Aurora'],
  },
  {
    nombre: 'vendemia_retomar_consulta',
    categoria: 'UTILITY',
    para: 'Retomar una consulta después de 24 h',
    cuerpo: 'Hola {{1}}, te escribimos de {{2}} para seguir con tu consulta sobre {{3}}. Responde a este mensaje cuando puedas.',
    ejemplo: ['María', 'Salón Aurora', 'el alisado'],
  },
];
