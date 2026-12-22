/**
 * Las letras de «Mi día» (21-dic-2026, «nada de negritas que parecen de IA»):
 * Instrument Serif para el día y las columnas, como una agenda de papel;
 * Instrument Sans, en 400 y 500, para todo lo que se lee.
 */
import { Instrument_Sans, Instrument_Serif } from 'next/font/google';

export const serif = Instrument_Serif({ subsets: ['latin'], weight: '400', style: ['normal', 'italic'], variable: '--dia-serif', display: 'swap' });
export const sans = Instrument_Sans({ subsets: ['latin'], variable: '--dia-sans', display: 'swap' });
