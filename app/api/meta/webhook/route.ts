// La lógica vive en modules/canales-meta. Aquí solo la ruta y su configuración.
// URL para Meta (Webhooks → «Callback URL»): https://<dominio final, sin redirección>/api/meta/webhook
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;
export { webhookVerificar as GET, webhookRecibir as POST } from '@/modules/canales-meta/servidor/rutas';
