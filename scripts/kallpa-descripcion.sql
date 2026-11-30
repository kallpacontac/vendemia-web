-- ═══════════════════════════════════════════════════════════════════════════════
-- KALLPA · Descripción del club en la página de alta · 14-nov-2026
-- ═══════════════════════════════════════════════════════════════════════════════
-- La página fideliza.vendemias.com/n/kallpa-triatlon/unirse solo hablaba del
-- gimnasio. Ahora menciona también la cafetería (máx. 120 caracteres).
-- Es lo mismo que Fideliza → Tarjeta de puntos → paso 2 (descripción): después se
-- cambia desde ahí. Se ve al instante, sin publicar. Se puede volver a correr.
-- ═══════════════════════════════════════════════════════════════════════════════

update public.loyalty_programs
   set short_description = 'Cada sesión del mes y cada compra en la cafetería suman. 12 sesiones: 5 % + batido · 12 compras: kekito o batido.',
       updated_at = now()
 where company_id = 'kallpa' and parent_program_id is null and status in ('active', 'paused');

-- Comprobación: una fila con el texto nuevo.
select name, short_description from public.loyalty_programs
 where company_id = 'kallpa' and parent_program_id is null and status in ('active', 'paused');
