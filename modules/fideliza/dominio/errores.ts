/**
 * Los errores de las funciones de Postgres llegan como `loyalty:<código>`.
 * Aquí se traducen a algo que se pueda enseñar en la caja o en el panel. Un
 * código que no esté en la lista sale como «No se pudo completar»: nunca el
 * texto crudo de Postgres, que habla del esquema.
 */
export const MENSAJES: Record<string, string> = {
  forbidden: 'Tu usuario no tiene permiso para esto.',
  forbidden_location: 'Tu usuario no puede operar en esa sucursal.',
  forbidden_demo_class: 'Solo el equipo de Vendemia puede usar la tarjeta de demostración.',
  server_key: 'El servidor de Fideliza no está configurado (falta la clave del servidor).',
  not_found: 'No existe o ya no está disponible.',
  invalid_phone: 'Ese teléfono no parece válido.',
  invalid_birthday: 'Esa fecha de cumpleaños no existe.',
  invalid_email: 'Ese correo no parece válido.',
  invalid_url: 'Ese enlace no es válido (ej. tunegocio.com). Tampoco puede apuntar a otra placa.',
  invalid_settings: 'Revisa los datos del negocio: alguno no es válido.',
  slug_taken: 'Esa dirección ya la usa otro negocio. Prueba con otra.',
  settings_missing: 'Primero completa los datos del negocio (paso 1).',
  invalid_location: 'Esa sucursal no existe o está desactivada.',
  location_name_taken: 'Ya hay una sucursal con ese nombre.',
  not_a_member: 'Esa persona no pertenece a este negocio (o es propietaria).',
  invalid_program: 'Revisa el nombre y la descripción del programa.',
  invalid_rule: 'La regla no está completa o tiene un valor fuera de rango.',
  rule_type_locked:
    'No se puede cambiar el tipo de regla de un programa publicado: los saldos dejarían de significar lo mismo. Crea un programa nuevo.',
  another_program_live: 'Ya hay otro programa activo o pausado en este negocio.',
  program_not_published: 'Ese programa todavía no se ha publicado.',
  program_not_active: 'El programa no está activo: no se pueden registrar operaciones.',
  program_expired: 'La regla del programa venció. Publica una nueva para seguir acumulando.',
  member_not_found: 'No encontramos esa tarjeta en este negocio.',
  member_inactive: 'Esa tarjeta está suspendida o dada de baja.',
  member_create_replayed: 'Esa tarjeta ya se creó.',
  join_replayed: 'Tu tarjeta ya se creó.',
  code_generation_failed: 'No se pudo generar el código. Inténtalo otra vez.',
  invalid_kind: 'Tipo de operación no válido.',
  kind_mismatch: 'Este programa no acumula con ese tipo de operación.',
  invalid_amount: 'El importe no es válido.',
  amount_required: 'Este programa da puntos por gasto: indica el importe.',
  external_ref_required: 'Este negocio exige el número de comprobante.',
  duplicate_reference: 'Ese comprobante ya se registró. No se sumó otra vez.',
  idempotency_conflict: 'Esa operación ya se envió con otros datos. Vuelve a empezar.',
  location_not_participating: 'Esa sucursal no participa en el programa.',
  no_reward_available: 'No hay premio disponible para canjear.',
  reward_expired: 'Ese premio venció.',
  already_refunded: 'Esa operación ya se devolvió entera.',
  partial_refund_not_supported: 'La devolución parcial solo existe en programas de puntos por gasto.',
  reason_required: 'Escribe el motivo (mínimo 3 letras).',
  invalid_units: 'Cantidad no válida.',
  insufficient_balance: 'El saldo quedaría en negativo.',
  contact_missing: 'Ese cliente no tiene ese dato.',
  invalid_status: 'Estado no válido.',
  invalid_source: 'Origen no válido.',
  invalid_links: 'Revisa los enlaces: alguno no es válido.',
  empty_profile_in_use:
    'Hay placas activas usando este perfil y se quedarían sin destino. Añade un enlace o confirma que quieres dejarlas sin destino.',
  invalid_device: 'Revisa la sucursal y el perfil de la placa.',
  invalid_activation_code: 'Ese código de activación no es válido o ya se usó.',
  device_no_destination: 'La placa necesita un perfil con al menos un enlace publicado.',
  device_retired: 'Esa placa está retirada.',
  invalid_count: 'Cantidad no válida (1 a 500; 1 a 200 si es un pedido con código común).',
  invalid_campaign: 'Revisa el título y el texto del mensaje.',
  invalid_campaign_config: 'Revisa los días y el tope de mensajes.',
  invalid_audience: 'Revisa los días o la cantidad elegida.',
  faltan_sin_audiencia: '{faltan} solo funciona con «Les falta poco». Quítalo del mensaje o elige esa opción.',
  invalid_range: 'Rango de fechas no válido.',
  consent_required: 'Primero hay que aceptar recibir avisos.',
  invalid_channel: 'Canal no válido.',
  invalid_action: 'Acción no válida.',
  wallet_class_missing: 'El programa todavía no tiene tarjeta de Google Wallet. Publícalo primero.',
  wallet_not_configured: 'Google Wallet no está configurado en este servidor.',
  rate_limited: 'Demasiados intentos seguidos. Espera un momento.',
  google_off: 'El acceso con Google no está disponible ahora.',
  modo_registro: 'El negocio cambió su método de registro. Usa la opción que ves ahora.',
  unavailable: 'No se pudo completar ahora. Inténtalo en un momento.',
  places_error: 'Google no respondió a la búsqueda. Inténtalo de nuevo o pega tu enlace a mano.',
  places_not_configured: 'La búsqueda en Google no está activada todavía: pega tu enlace a mano.',
  invalid_input: 'Faltan datos o alguno no es válido.',
  unauthenticated: 'Tu sesión caducó. Vuelve a entrar.',
  not_authenticated: 'Tu sesión caducó. Vuelve a entrar.',
  invalid_name: 'Escribe el nombre del negocio (de 2 a 60 letras).',
  already_has_business: 'Tu cuenta ya tiene un negocio. Si quieres otro, escríbenos y lo damos de alta.',
  cooldown: 'Ya se le registró hace poco. Este programa pide esperar entre una vez y la siguiente.',
  solo_qr: 'En este negocio el equipo suma solo escaneando el QR de la tarjeta del cliente. Pídele que la abra en su celular.',
  solo_encargado: 'Esto lo hace el dueño o un encargado.',
  phone_in_use: 'Ese celular ya tiene una tarjeta aquí. Si es tuyo, pídela en el local.',
  period_closed:'Eso fue de un mes ya cerrado: su saldo ya volvió a 0 y no se puede deshacer.',
  no_bonus: 'Este programa no tiene bono. Configúralo en Programa.',
  line_not_found: 'Esa línea no es de este club (o ya no existe). Recarga la página.',
  invalid_line: 'Una línea tiene que colgar del programa principal del negocio.',
  line_has_members: 'Esa línea ya tiene clientes: no se puede mover ni soltar.',
  line_label_taken: 'Ya hay otra línea con ese nombre.',
  too_many: 'Llegaste al máximo de 20 sellos NFC. Borra uno que ya no uses.',
};

export function codigoDe(mensaje: string | undefined | null): string | null {
  const m = /loyalty:([a-z_]+)/.exec(mensaje ?? '');
  return m ? m[1] : null;
}

/** Mensajes más precisos cuando la base dice qué campo falló (`codigo:campo`). */
export const MENSAJES_CAMPO: Record<string, string> = {
  'invalid_url:support_url': 'Web o ayuda: escribe un WhatsApp (987 654 321) o una web (tunegocio.com), o déjalo vacío.',
  'invalid_url:logo_url': 'El logo no es una dirección de imagen válida (ej. tunegocio.com/logo.png). Súbelo otra vez o quítalo.',
  'invalid_url:fondo': 'La foto de fondo no es una dirección válida (ej. tunegocio.com/foto.jpg), o déjala vacía.',
  'invalid_settings:page_style': 'El diseño de la página tiene un dato no válido. Recarga e inténtalo otra vez.',
};

export function mensajeDe(codigo: string | null | undefined, detalle?: string | null): string {
  // La base manda en el detalle desde cuándo vuelve a poder (hora de Lima, «DD/MM HH:MI»).
  if (codigo === 'cooldown' && detalle && /^\d{2}\/\d{2} \d{2}:\d{2}$/.test(detalle)) {
    const [dia, hora] = detalle.split(' ');
    return `Ya se le registró hace poco. Puede volver a sumar desde el ${dia} a las ${hora}.`;
  }
  return (codigo && detalle && MENSAJES_CAMPO[`${codigo}:${detalle}`]) || (codigo && MENSAJES[codigo]) || 'No se pudo completar. Inténtalo otra vez.';
}
