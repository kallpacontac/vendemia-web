# Mia por voz y los pendientes (post-its) · 19-dic-2026

Diseño, pedido por Alvaro. Sigue a [asistente-operador.md](asistente-operador.md) (la versión
nueva de Mia) y a [asistente-acciones-por-rubro.md](asistente-acciones-por-rubro.md).

## 0 · Tres decisiones de Alvaro (19-dic)

1. **Hay una sola Mia.** El «asistente operador» es la versión nueva de Mia, no otro asistente.
2. **Mia no depende del bot.** Vive en la web y funciona aunque el bot esté apagado. Hoy, en el
   negocio de Alvaro, la página de Mia dice «Mia se está activando para tu negocio» porque el bot
   no la tiene activa: eso no debe volver a pasar.
3. **Voz primero, y rápido.** «Oye Mia, tengo esto, esto y esto» → Mia lo separa y lo guarda.

## 1 · Dónde estamos

| | Mia de hoy (`/panel/asistente`) | Mia nueva (botón flotante y Ctrl/⌘ K) |
|---|---|---|
| Quién contesta | **El bot** (por la cola de comandos) | **La web** (`app/api/asistente/turno`, con Claude) |
| Si el bot está apagado | No funciona («se está activando») | Funciona |
| Voz | **Sí** (micrófono) | **No** |
| Post-its con aviso al celular | No | **Sí** (tablero, aviso 1 h antes, «Tu día» a las 8:00) |
| Acciones con Confirmar | Borradores de mensaje | Demo, post-it, nota, etapa, mensaje |
| Estado | En producción | **Hecho sin commit** (otra sesión). Falta correr `avisos/sql/0007` y poner `ANTHROPIC_API_KEY` en Vercel |

**Conclusión:** la Mia nueva reemplaza a la de hoy, y le falta la voz. La página
`/panel/asistente` debe abrir la Mia nueva, no la cola del bot.

## 2 · Voz rápida: «Oye Mia, tengo esto…»

**Cómo se abre** (lo más corto posible):
- **Micrófono flotante** en todas las pantallas: se toca, se habla y se suelta.
- **Atajo en el ícono de la app** (mantener presionado → «Anotar por voz»), con los `shortcuts`
  del manifest de la PWA. Abre directo grabando.
- La **transcripción la hace la web**, no el bot. Meta: menos de 3 s desde que sueltas hasta que
  ves las tarjetas.

**Los cinco usos:**

| Le dices… | Mia hace |
|---|---|
| **Dictado de varias cosas:** «Tengo que llamar a Ibañez el lunes, mandarle la ficha técnica del HPL blanco a la arquitecta Ruiz y el jueves a las 4 reunión con el distribuidor» | **3 post-its** en una sola vista previa, cada uno con fecha, color y contacto. Un botón: **«Guardar los 3»**. Se puede tocar uno para corregirlo o quitarlo |
| **Lo que ya hice:** «Ya llamé a Ibañez, quedó en pensarlo hasta el viernes» | Cierra el post-it de Ibañez, deja la nota en su ficha y propone un post-it para el viernes |
| **Notas de una reunión:** «Nota de la reunión con Formica: suben 5 % en enero, el mínimo es 50 planchas, hay que pedir antes del 20» | Nota en la ficha del proveedor + **tareas sugeridas** («Pedir antes del 20») para guardar con un toque |
| **Pregunta rápida:** «¿Qué tengo hoy?» / «¿Cuándo es la visita de Juan?» | Respuesta corta en tarjetas. Opcional: leerla en voz alta (para el carro) |
| **Acción:** «Agéndale visita a Juan el sábado a las 11» | Tarjeta → Confirmar, como todas las acciones |

**Reglas de la voz:**
- Si falta un dato, pregunta **solo ese** («¿qué lunes, el 21 o el 28?»), no repite todo.
- Si hay dos «Ibañez», se elige en la tarjeta, sin volver a hablar.
- Lo dictado nunca se pierde: si algo falla, queda como post-it sin fecha con el texto tal cual.
- Nada sale a un cliente sin Confirmar.

## 3 · El módulo de pendientes (post-its)

La base ya está hecha en la Mia nueva: tablero con atrasados, hoy, próximos y sin fecha; se crea,
edita, cierra y borra a mano o desde el chat. Aviso 1 h antes y «Tu día» a las 8:00.

**Lo que falta para que sirva para anotar las actividades:**

1. **Dos caras: «Por hacer» y «Hecho».** Lo hecho queda como **bitácora**: «hoy hiciste 6 cosas».
   Esto responde «¿qué hice esta semana con la constructora Sol?».
2. **Colores por tipo de trabajo**, no de casa. Hoy los colores significan Urgente / Casa / Trabajo
   / Los dos / Salud / Otro (se hicieron para una agenda personal). Para un negocio:
   **Llamar · Enviar · Reunión · Cobrar · Proveedor · Personal**, con «Otro…» para escribir uno
   (regla de las opciones comunes). Se elige el juego de colores por cuenta: negocio o personal.
3. **Pegado a algo:** un contacto, un proveedor, un proyecto o una propiedad. Desde la ficha se
   ven sus post-its; desde el post-it se abre la ficha.
4. **Encargar a otro:** «Encárgale a Diego que recoja en el almacén». Hoy cada uno ve solo los
   suyos; hace falta «asignado a» y que Diego reciba el aviso.
5. **Cierre del día (opcional, 19:00):** «Te quedan 3 para hoy. ¿Las paso a mañana?» → un toque.

## 4 · Qué dicta y qué pregunta cada uno

Las frases son las que se dirían en voz alta. Lo marcado con 🆕 necesita un dato que hoy no
existe en Vendemia.

### Asesor inmobiliario (en la calle, entre visitas)
Lo que dicen las guías del sector: el seguimiento se olvida con decenas o cientos de prospectos a
la vez, y el cliente compra con quien contestó antes (Lamudi). Los datos quedan repartidos entre el
Excel y el WhatsApp (iProfesional). Se descuida la postventa: según Mudafy, el 88 % volvería con el
mismo asesor y solo el 17 % lo hace. Hay que mandar el reporte de visitas el mismo día (RE/MAX).
- **Dicta:**
  - «Visité con Juan el 504, le gustó pero quiere piso alto; llamarlo el viernes.»
  - «Nueva captación: depa en Surco, 3 dormitorios, la dueña quiere 420 mil, mandar tasación.»
- **Pregunta:**
  - «¿Qué visitas tengo hoy y quién no confirmó?»
  - «¿Qué tengo de 3 dormitorios en Surco hasta 450?»
  - «¿A quién le ofrezco el 302?»
  - «¿Qué separaciones vencen esta semana?»
  - «¿A qué clientes de hace un año no he saludado?» (postventa)
- 🆕 Unidades con estado, separación con vencimiento, resultado de la visita, captaciones.

### Empresa de acabados arquitectónicos (compra al distribuidor y vende a obras)
- **Vive de que el arquitecto la «especifique»:** presentaciones y capacitaciones para estudios,
  muestras, fichas técnicas, y seguimiento del proyecto desde el diseño hasta la obra.
- **Por el lado de compra:** comparar proveedores (precio, mínimos, plazos, certificados) y
  negociar con su distribuidor.
- **Dicta:**
  - «Reunión con el estudio Ruiz: les gustó el roble, quieren muestras y la ficha técnica; obra en marzo.»
  - «Capacitación el martes en el estudio Linares, 12 arquitectos, llevar muestrario.»
  - «El distribuidor dice que el blanco llega en 3 semanas.»
- **Pregunta:**
  - «¿Qué arquitectos tienen proyecto este trimestre?»
  - «¿A quién le dejé muestras y no le he hecho seguimiento?»
  - «¿Qué me dijo el distribuidor del blanco?»
  - «¿Cuál proveedor me dio mejor precio del canto?»
  - «¿Qué cotizaciones vencen esta semana?»
- 🆕 **Proveedores como contactos**; reuniones y capacitaciones como eventos con notas y
  asistentes; muestras entregadas; fichas técnicas en el catálogo para mandarlas con un toque.

### Importador / distribuidor de HPL, Formica y similares
- **Vende a carpinteros, melamineros, constructoras y tiendas.** Lo crítico:
  - stock por código, color y espesor, incluido lo que viene en camino;
  - precio por tipo de cliente y tipo de cambio;
  - crédito y cobranza;
  - reclamos por planchas dañadas;
  - colores que se descontinúan;
  - el contenedor que viene.
- **Dicta:**
  - «El carpintero Ramos quiere 20 planchas de roble 0,8 a crédito de 30 días.»
  - «Reclamo de Constructora Sol: 3 planchas rayadas, mandar foto al proveedor.»
  - «La ETA del contenedor pasó al 15.»
- **Pregunta:**
  - «¿Cuánto roble 0,8 tengo y cuánto viene?»
  - «¿Quién me debe más de 30 días?»
  - «¿Qué pedidos dependen del contenedor?»
  - «¿Qué colores se venden menos?»
  - «¿A cuánto le vendí a Ramos la última vez?»
- 🆕 Stock en tránsito, importaciones, crédito por cliente, reclamos, lista de precios por tipo de
  cliente. Detalle en [asistente-acciones-por-rubro.md](asistente-acciones-por-rubro.md) § 3.

### Vendedor de servicios (como Vendemia)
- **Lo que pesa:** acordarse de qué se prometió a cada uno, seguir a los que no contestan,
  preparar demos y propuestas, cobrar, y que el cliente nuevo arranque bien.
- **Dicta:**
  - «Demo con Saray: quieren 2 sedes y bot automático, les prometí Instagram para el 18; mandar propuesta mañana.»
  - «Ya mandé la propuesta a BC Group.»
- **Pregunta:**
  - «¿Qué le prometí a cada cliente esta semana?»
  - «¿A quién le mandé propuesta y no contestó?»
  - «¿Qué demos tengo mañana?»
  - «¿Quién no ha pagado?»
  - «¿Qué hice hoy?»
- 🆕 Compromisos con fecha, suscripción y pago por negocio, propuestas enviadas.

> Fuentes: para el asesor inmobiliario, las guías de Lamudi, iProfesional, Mudafy y Clientify. Para
> acabados, importadores y servicios, este documento usa conocimiento del rubro y la investigación
> anterior (despiece, aduanas). La búsqueda en foros quedó a medias por un límite de uso del
> 19-dic: falta completarla.

## 5 · Orden

1. **Subir la Mia nueva** (es de otra sesión: commit, `avisos/sql/0007`, `ANTHROPIC_API_KEY`) y
   que `/panel/asistente` la use. Con eso ya no depende del bot.
2. **Voz en la Mia nueva**: micrófono flotante, transcripción en la web, atajo en el ícono.
3. **Dictado de varias cosas** → varios post-its con un solo «Guardar», y **«ya hice…»** que cierra
   el post-it y anota en la ficha.
4. **Pendientes:** cara «Hecho» (bitácora), colores por tipo de trabajo, pegado a la ficha,
   encargar a otro.
5. **Notas de reunión** con tareas sugeridas, y **proveedores** como contactos.
6. Lo propio de cada rubro, según [asistente-acciones-por-rubro.md](asistente-acciones-por-rubro.md).
