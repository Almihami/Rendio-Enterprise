// Configuración del módulo rendio-turnos.
// El ANON_KEY es público por diseño en Supabase; los datos están protegidos por RLS.
// Apuntando a rendio-DEV.
window.RENDIO_CONFIG = {
  SUPABASE_URL: 'https://lxlphbafhtphulanhzlp.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_Jj4JIZ870ZY1wJMWpY8U6A_6Jz7icoo',
  // Stack LOCAL (para probar Etapa 1 del módulo conductor):
  // SUPABASE_URL: 'http://127.0.0.1:54321',
  // SUPABASE_ANON_KEY: 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH',
  VAPID_PUBLIC_KEY: 'BDbSeYdp1m3324kEA_t4naZMFm_T-iPMmjsSaMkrIcsnZ2jvXEhOarlP6sztOGTySex8gP1FQ0zMFwv96bpvUTE',
  // Contingencia (14-oct-2026; reabierto 25-oct-2026): en true, «Pedir traslado»
  // y «Repetir» muestran «Estamos en mantenimiento» y no abren el pedido.
  // En false (lo normal) los tripulantes piden por la app.
  PEDIDOS_EN_MANTENIMIENTO: false,
  // 29-nov-2026 · Interruptores del tablero de rutas (admin-rutas-v2.js). SOLO en
  // dev, para comprobarlos con una sesión de jefe antes de encenderlos en main:
  //   RUTAS_AVISO_CAMBIOS  → aviso «Hay N cambios de tripulantes · Recargar».
  //   RUTAS_CAMBIAR_PEDIDO → botón «Cambiar hora/vuelo del pedido». Encenderlo solo
  //                          DESPUÉS de aplicar la migración 0186 en esta base.
  RUTAS_AVISO_CAMBIOS: true,
  // 29-nov-2026 · Caja (0187 + 0188): el espacio «Caja» del jefe, el valor en la
  // hoja de delegar y la cuenta de Finanzas en Personal. SOLO en dev hasta que
  // el dueño lo revise. Encenderlo DESPUÉS de aplicar las dos migraciones.
  CAJA: true,
  // RUTAS_CAMBIAR_PEDIDO: true,
  // 1-dic-2026 · El control «Delegadas que no cuadran» (Caja › Por pagar) cuenta
  // desde este día. Lo delegado antes ya se pagó por el grupo de WhatsApp.
  CAJA_CONTROL_DESDE: '2026-12-02',
};
