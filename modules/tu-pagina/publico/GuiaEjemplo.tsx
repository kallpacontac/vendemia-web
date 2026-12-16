'use client';

import { useEffect, useState } from 'react';
import './guia-ejemplo.css';

export function enfocarPasoEjemplo(id: string, controlesId?: string) {
  const destino = document.getElementById(id);
  if (!destino) return;
  destino.focus({ preventScroll: true });
  const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
  const controles = controlesId ? document.getElementById(controlesId) : null;
  if (!controles) {
    destino.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior });
    return;
  }

  const vista = window.visualViewport;
  const inicioVista = vista?.offsetTop ?? 0;
  const limiteSuperior = inicioVista + 20;
  const limiteInferior = inicioVista + (vista?.height ?? window.innerHeight) - 28;
  const inicioPaso = destino.getBoundingClientRect().top;
  const finPaso = Math.min(controles.getBoundingClientRect().bottom, inicioPaso + limiteInferior - limiteSuperior);
  const distancia = inicioPaso < limiteSuperior ? inicioPaso - limiteSuperior : Math.max(0, finPaso - limiteInferior);
  if (Math.abs(distancia) >= 1) window.scrollBy({ top: distancia, behavior });
}

export function useGuiaEjemplo() {
  const [salto, guiar] = useState<{ id: string; controlesId?: string }>();
  useEffect(() => {
    if (salto) enfocarPasoEjemplo(salto.id, salto.controlesId);
  }, [salto]);
  return (id: string, controlesId?: string) => guiar({ id, controlesId });
}
