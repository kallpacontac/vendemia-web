'use client';

import { useState } from 'react';
import { foto } from '@/modules/tu-pagina/dominio/tienda';

export default function FotoPortada({ src, movil, respaldo, prioritaria = false, className }: {
  src: string; movil?: string; respaldo?: string; prioritaria?: boolean; className: string;
}) {
  const [fallida, setFallida] = useState('');
  const [movilFallida, setMovilFallida] = useState('');
  const original = fallida === src ? respaldo : src;
  if (!original) return null;
  const grande = foto(original, prioritaria ? 1920 : 1440) || original;
  const chica = fallida !== src && (foto(movil || original, 960) || movil);
  const usarChica = chica && chica !== grande && chica !== movilFallida;
  return <picture className={className} aria-hidden="true">
    {usarChica && <source media="(max-width: 700px)" srcSet={chica} />}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img fetchPriority={prioritaria ? 'high' : 'low'} alt="" decoding="async" loading={prioritaria ? 'eager' : 'lazy'} src={grande}
      onError={(e) => {
        if (usarChica && e.currentTarget.currentSrc === new URL(chica, document.baseURI).href) setMovilFallida(chica);
        else setFallida(src);
      }} />
  </picture>;
}
