# Qué se le pide a Mia en un CRM · tres rubros (19-dic-2026)

Investigación pedida por Alvaro. El asistente es **Mia**: un solo asistente del dueño. Su versión
nueva (en la web, con tarjetas y Confirmar) está en [asistente-operador.md](asistente-operador.md),
que define dónde vive, sus límites y los comandos para Vendemia. Aquí está **qué
preguntas y qué acciones necesita cada tipo de negocio**, para elegir las herramientas.

Leyenda: **Hay** = Mia ya lo contesta hoy. **En obra** = está en la versión nueva de Mia, que
se está construyendo y todavía no está subida (no se puede probar). **Falta** = hay que
construirlo. **Dato nuevo** = falta guardar algo que hoy no existe en la base.

---

## 0 · La idea en una línea

La mayoría de lo que pide un dueño **no es una acción: es una consulta**. «Pásame la fecha de la
cita de Juan», «¿qué tengo que hacer hoy?», «¿cuánto le cotizamos a la constructora?». La IA
busca, junta y contesta con una **tarjeta** que se puede tocar. Las pocas acciones que cambian
algo (agendar, mandar, separar) van con **tarjeta → Confirmar**, como ya decide la versión nueva de Mia.

Tres tipos de pedido:

| Tipo | Qué hace | Ejemplo | Riesgo |
|---|---|---|---|
| **Consulta** | Lee y contesta. Es el 70–80 % del uso | «Pásame la ficha de Juan Pérez» | Ninguno |
| **Acción** | Cambia algo o le escribe a alguien. Siempre con Confirmar | «Agéndale una visita el sábado a las 11» | Medio: por eso la tarjeta |
| **Aviso** | Mia habla primero (push) | «Mañana vence la separación del 504» | Que moleste: pocos y útiles |

**El momento que vende en una demo:** el dueño le habla al celular («Mia, pásame la ficha de
Juan Pérez») y en dos segundos aparece la tarjeta con qué busca, qué vio, qué le prometimos y
el próximo paso, con botones «Llamar · WhatsApp · Agendar». Ventor no tiene voz (su Venti es un
cuadro de texto de 450 caracteres). Mia ya tiene micrófono.

---

## 1 · El núcleo que sirve a los tres

Las mismas herramientas, con el vocabulario de cada negocio (`lib/panel/vocabulario.ts`:
cita / visita / demo, cliente / comprador / prospecto).

| Le dices… | Devuelve o hace | Estado |
|---|---|---|
| «¿Qué tengo que hacer hoy?» | Tarjetas por urgencia: por contestar, citas de hoy, recordatorios, seguimientos vencidos, borradores por aprobar | En obra (`pendientes`) |
| «Pásame la ficha de X» | **Ficha**: quién es, qué busca o compró, última conversación en 3 líneas, citas, pendientes, notas, próximo paso, responsable + botones | Parcial: Mia contesta «¿Qué sé de Carlos?»; falta la tarjeta con botones |
| «¿Cuándo es la cita de X?» / «Pásame la fecha de X» | La fecha, la hora y el lugar o el enlace, en una línea | Hay |
| «¿Qué citas tengo mañana?» | Lista con hora, contacto y si confirmó | Hay |
| «¿Cómo fue con X?» | Resumen de la conversación + «Abrir chat» | En obra (`conversacion`) |
| «¿Quién me escribió hoy?» | Nuevos, quién pidió qué, quién es bot | En obra (`quien_escribio`) |
| «¿Quién no me contestó?» | Contactos sin respuesta hace más de N días | En obra (filtro `no_contestan`) |
| «¿Cómo va el embudo?» | Cuántos hay por etapa y cuántos están quietos | En obra (`embudo`) |
| «Agenda a X el martes a las 10» | Cita + evento en Google Calendar (+ Meet si es en línea) + aviso al cliente | En obra (`agendar`) |
| «Pásala a las 11» / «Cancélala» | Mueve o cancela | En obra |
| «Escríbele a X que…» | Borrador en el chat → «Por aprobar». Nunca sale solo | Panel listo; falta que Mia los cree |
| «Anota que X quiere…» | Nota en la ficha | En obra (`nota`) |
| «Recuérdame llamar a X el lunes» | Recordatorio con push 1 h antes | En obra |
| «Pon a X en cliente» | Cambia la etapa | En obra |
| «Pásale a X a Diego» | Responsable del contacto + aviso a Diego | Falta (hay responsable, falta la tool) |
| «Encárgale a Diego que…» | Tarea a otra persona del equipo, con fecha | Falta |
| «¿Qué le mandé a X?» | Archivos, cotizaciones y fichas enviadas, con fecha | Falta (dato nuevo: registro de envíos) |

**Lo que se aprende de Ventor y entra en el núcleo:**
- Cuando el bot pasa un chat a una persona, deja un **resumen para el equipo** con una tarea.
- «Analiza mis chats» → «3 de 5 preguntaron por X» → **regla para el bot** como borrador con
  Confirmar. Ya está en la versión nueva de Mia (`analizar` + `regla`).

---

## 2 · Vendemia · contactar a nuestros propios clientes

Es el caso que diseña [asistente-operador.md](asistente-operador.md). Aquí está lo que **falta**
encima de eso, pensando en todo el ciclo: prospecto → demo → prueba → paga → usa → renueva.

**Qué hay que saber de cada uno** (la ficha): negocio, rubro, ciudad, de dónde vino (anuncio,
referido, prospección, socio como BC Group), plan, desde cuándo paga, cuándo renueva, qué se le
prometió y para cuándo, qué usa y qué no, quién lo atiende.

### Consultas

| Le dices… | Estado |
|---|---|
| «Pásame la ficha de Magic Studio» (plan, desde cuándo, quién decide, qué le prometimos, próximo paso) | Parcial |
| «¿Quién pidió demo y no la agendó?» | En obra (`pidieron_demo`) |
| «¿Qué demos tengo esta semana?» | Hay |
| «¿Qué le prometimos a BC Group y para cuándo?» | Falta · **dato nuevo: compromisos** (texto + fecha + hecho) |
| «¿A quién le vence el plan o la prueba esta semana?» | Falta · dato nuevo: suscripción por negocio |
| «¿Quién no ha pagado?» | Falta · igual |
| «¿Qué clientes no entran al panel hace 7 días?» (en riesgo de irse) | Falta · dato: última actividad por negocio |
| «¿Quién tiene el bot apagado o el WhatsApp desconectado?» | Falta · el dato existe (instancias), falta la tool |
| «Del lote de prospección, ¿cuántos respondieron? ¿Quiénes?» | Parcial (CRM), falta por lote |
| «¿De dónde vienen los que cierran?» | Falta · dato: fuente del contacto |
| «¿Qué objeciones se repiten?» («es caro», «ya tengo sistema») | En obra (`analizar`) |

### Acciones

| Le dices… | Hace | Estado |
|---|---|---|
| «Agenda demo con Nancy el 12 a las 8» | Cita + Meet + invitación | En obra |
| «Mándale la propuesta del Best Seller» | PDF de propuesta con su nombre → borrador por aprobar | Falta |
| «Mándale el enlace de pago» / «Recuérdale el pago» | Borrador con el enlace | Falta |
| «Anota que le prometí Instagram para el 18» | Compromiso con fecha + aviso el día antes | Falta |
| «Dale de alta a Saray» | Checklist de puesta en marcha (sedes, página, bot, club) como tareas | Falta |
| «Escríbeles a las 20 barberías de Iquitos» | Envío por lotes con plantilla, **con aprobación y tope** | Falta (hoy es script aparte) |

### Avisos
- 8:00: demos del día, por contestar, compromisos que vencen hoy.
- «Magic Studio no entra al panel hace 10 días».
- «Mañana vence el plan de X y no ha pagado».

---

## 3 · Estudio que vende acabados · HPL, importación, logística, cotizaciones, despieces

Es un negocio de **proyecto + cotización**, no de cita. El ciclo: llega un arquitecto o una
constructora con un proyecto → se cotiza (varias versiones) → se calcula el material (despiece)
→ se aprueba y se cobra el adelanto → sale de stock o se espera la importación → se entrega en
obra → se cobra el saldo.

**Qué hay que guardar** (casi todo es dato nuevo):

| Cosa | Campos |
|---|---|
| **Proyecto / obra** | Nombre, cliente (constructora o persona), arquitecto, dirección, etapa, responsable |
| **Cotización** | Número, versión (v1, v2…), ítems (código, color, espesor, cantidad, m², cantos), moneda S/ o US$, tipo de cambio, IGV, validez, estado (enviada / vista / aprobada / perdida y por qué) |
| **Despiece** | Lista de piezas (largo × ancho × cantidad × veta), plancha (p. ej. 1220 × 2440), resultado: nº de planchas, % de merma, metros de canto |
| **Stock** | Por código + color + espesor: en almacén, reservado, **en tránsito** (y en qué importación) |
| **Importación** | Proveedor, proforma, pagos (adelanto/saldo), contenedor, ETD, ETA, BL, agente de aduanas, DAM, estado, **costo puesto en almacén** |
| **Pedido y entrega** | Qué se aprobó, qué se entregó, qué falta, fecha y transporte a obra, guía |
| **Cobranza** | Adelanto, saldo, vencimiento |
| **Muestras** | Qué muestras se le dejaron a quién y cuándo |

### Consultas

| Le dices… | Devuelve |
|---|---|
| «Pásame la ficha del proyecto Los Álamos» | Cliente, arquitecto, cotización vigente (v3, S/ 48 200), qué se entregó, qué falta, saldo, próximo paso |
| «¿Qué cotizaciones no me han respondido hace más de 5 días?» | Lista con monto y botón «Hacer seguimiento» |
| «¿Cuánto cotizamos este mes y cuánto se cerró?» | Totales y tasa de cierre (de una función, no del modelo) |
| «¿Por qué perdimos cotizaciones?» | Motivos registrados: precio, plazo, se fue con otro |
| «¿Cuántas planchas de HPL Roble 0,8 tengo? ¿Y en camino?» | Almacén, reservado, en tránsito con su ETA |
| «¿Dónde está el contenedor de China?» | Etapa (zarpó / en puerto / en aduanas / en almacén), ETA y qué falta (BL, DAM, pago) |
| «¿Qué pedidos dependen de ese contenedor?» | Clientes y obras a los que hay que avisar si se retrasa |
| «¿Cuánto me cuesta puesta en Lima la plancha X?» | Costo nacionalizado desglosado: FOB + flete + seguro = CIF, arancel, IGV, percepción, agente, almacén. **Fórmula fija; la tasa la pone el dueño** |
| «¿Qué entregas tengo esta semana?» | Obra, dirección, material, transporte |
| «¿Quién me debe saldo?» | Clientes, monto, días de atraso |
| «¿Qué muestras le dejé a la arquitecta Ruiz?» | Lista con fecha |
| «¿Cuánto material sale para este despiece?» | Planchas, merma y canto (ver acción de despiece) |

### Acciones

| Le dices… | Hace |
|---|---|
| «Cotízale a Constructora Sol 40 planchas de HPL blanco 0,8 y 120 m de canto» | **Borrador de cotización** (PDF con precios de lista, IGV, validez, moneda) → Corregir / Aprobar y enviar |
| «Hazle una v2 con 5 % menos» | Nueva versión, guarda la anterior; con tope de descuento como en las ofertas de Mia |
| «Saca el despiece de este Excel» (o foto de la lista de cortes) | Una **función de corte** (no el modelo) calcula planchas y merma; el resultado se pega a la cotización. La foto la lee la IA, pero la lista se confirma antes de calcular |
| «Aprobó Los Álamos» | Cotización → pedido; reserva stock o lo aparta del contenedor que viene; pide el adelanto |
| «Llegó el BL del contenedor» / «La ETA pasó al 15 de enero» | Actualiza la importación y **prepara el aviso** a cada cliente afectado (borradores por aprobar) |
| «Programa la entrega de Los Álamos el jueves en la mañana» | Entrega en agenda + aviso al cliente + tarea a logística |
| «Mándale la ficha técnica del HPL Roble» | Archivo del catálogo → borrador |
| «Recuérdale el saldo a la constructora» | Borrador con monto y datos de pago |
| «Agenda medición en obra con el arquitecto el lunes» | Cita con dirección |
| «Encárgale a logística que recoja en el almacén del agente» | Tarea con fecha |

### Avisos
- Cotización por vencer o sin respuesta hace 5 días.
- Cambió la ETA → «3 pedidos dependen de este contenedor».
- Stock bajo de los códigos que más se cotizan.
- Entrega mañana sin transporte asignado.
- Saldo vencido.

**Ojo:** este rubro necesita **cotizaciones con versiones, despiece e importaciones**, que hoy no
existen en Vendemia. Encaja en la línea de **software a medida** (ver la demo con BC Group), no
en el plan MYPE tal cual. Lo de aduanas son números con fórmula fija y tasas que pone el dueño:
Mia nunca «calcula» un arancel de memoria.

---

## 4 · Inmobiliaria · visitas, fichas, separaciones

Es el que **mejor encaja en lo que ya hay**: visita = cita, propiedad = ítem del catálogo, el
embudo = CRM. Sirve tanto para quien vende un proyecto propio (unidades de un edificio) como
para un corredor (propiedades de terceros).

**Qué hay que guardar:**

| Cosa | Campos |
|---|---|
| **Propiedad / unidad** | Proyecto, tipología, piso, m², dormitorios, precio, estado (disponible / separada / vendida), fotos, plano, ubicación |
| **Comprador** | Qué busca (zona, dormitorios, presupuesto), cómo paga (contado / hipotecario / MiVivienda), si está precalificado y con qué banco, de dónde llegó (portal, anuncio, referido) |
| **Visita** | Fecha, propiedad, asesor, si confirmó, si vino, **qué le pareció** |
| **Separación** | Unidad, monto, fecha, **cuándo vence**, comprobante |
| **Documentos** | Checklist para el banco y la minuta: qué entregó y qué falta |
| **Asesor** | Leads asignados, visitas, ventas, comisión |

### Consultas

| Le dices… | Devuelve |
|---|---|
| «Pásame la ficha de Juan Pérez» | Qué busca, presupuesto, cómo paga, qué visitó y qué opinó, separaciones, documentos que faltan, próximo paso |
| «Pásame la ficha del 504» | Precio, estado, quién lo visitó, quién está interesado |
| «¿Qué tengo de 3 dormitorios en Surco hasta S/ 450 mil?» | **Cruce oferta-demanda**: unidades que calzan, con botón «Enviar ficha» |
| «Se liberó el 302, ¿a quién se lo ofrezco?» | **Cruce inverso**: compradores cuyo pedido calza con esa unidad |
| «¿Qué visitas tengo hoy? ¿Quién no confirmó?» | Lista con hora, dirección y estado |
| «¿Quién visitó y no volvió a escribir?» | Seguimientos pendientes |
| «¿Qué separaciones vencen esta semana?» | Unidad, comprador, monto, fecha |
| «¿Qué documentos le faltan a Juan para el banco?» | Checklist con lo pendiente |
| «¿Cuántas unidades me quedan en el proyecto Mirador?» | Por estado y tipología |
| «¿Cuánto vendimos este mes? ¿Por asesor?» | Totales |
| «¿De qué portal vienen los que sí visitan?» | Por fuente |

### Acciones

| Le dices… | Hace |
|---|---|
| «Agéndale visita a Juan el sábado a las 11 al piloto» | Visita con dirección y ubicación + confirmación al cliente + recordatorio 24 h y 2 h antes + aviso al asesor |
| «Mándale la ficha del 504» | Fotos, plano, precio y ubicación → borrador por WhatsApp |
| «Le gustó pero quiere piso alto» | Nota en la visita + próximo paso + busca unidades en piso alto |
| «Sepárale el 504 a Juan» | Estado → separada, fecha de vencimiento, pide el comprobante (como el cotejo de pagos que ya existe) |
| «Libera el 302» | Estado → disponible + lista de interesados a quienes avisar (borradores) |
| «Simúlale la cuota con 20 % de inicial a 20 años» | Cuota de una **función**, con la tasa que pone la inmobiliaria. Se muestra como referencia, no como oferta del banco |
| «Pídele a Juan su DNI y sus boletas» | Borrador con la lista de documentos |
| «Pásale los leads de Surco a Carla» | Reasigna y le avisa |
| «Avísales del proyecto nuevo a los que buscaban 2 dormitorios» | Campaña con plantilla, con aprobación |

### Avisos
- Visita en 1 h (al asesor), visita mañana sin confirmar.
- Separación que vence mañana.
- Lead nuevo sin atender en 30 minutos.
- Se liberó una unidad que calza con 4 compradores.

---

## 5 · Qué construir y en qué orden

1. **La ficha como tarjeta**, con botones, para todos los rubros. Es la consulta que más se pide
   y la que mejor se ve en una demo por voz. Sale del núcleo de Mia.
2. **Llevar la Mia nueva de Vendemia a cualquier negocio**: las mismas tools con
   `vocabulario.ts`. Pendientes, agenda, redactar, nota, recordatorio y etapa ya están diseñados.
3. **Inmobiliaria**: casi todo encaja en citas + catálogo + CRM. Lo nuevo: estado de la unidad,
   separación con vencimiento, el cruce oferta-demanda y el resultado de la visita.
4. **Vendemia**: compromisos con fecha, suscripción y pago por negocio, y clientes en riesgo.
5. **Acabados**: cotizaciones con versiones, despiece e importaciones. Es lo más grande y es a
   medida; conviene cotizarlo como proyecto.

**Reglas que no cambian** (de Mia):
- Todo número sale de una función con su fórmula (despiece, costo puesto en almacén, cuota,
  tasa de cierre). La IA solo lo cuenta.
- Nada sale a un cliente sin Confirmar.
- Si no hay dato, lo dice («no tengo la ETA de ese contenedor») y ofrece anotarlo.

---

Fuentes consultadas: Kommo, Pipedrive y Capterra (InmoPro) sobre CRM inmobiliario; HOMAG
Cut Rite / intelliDivide y el módulo de corte de Odoo sobre despiece; SUNAT y gob.pe sobre los
tributos de importación; HubSpot Breeze sobre comandos de asistente en CRM; ventorchat.com (Venti).
