// Configuración del módulo rendio-turnos.
// El ANON_KEY es público por diseño en Supabase; los datos están protegidos por RLS.
// Apuntando a rendio-MAIN (producción).
window.RENDIO_CONFIG = {
  SUPABASE_URL: 'https://wvuurnfdrrdondrbbkhd.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_u9QZT5XbV3vYF7G_Am0Ffg_Ia8q8IFC',
  VAPID_PUBLIC_KEY: 'BBc3nfT77VmmxRKXGkhcER_Ti8ZWch-12S8WjZuYcn6LpRKyAktgN9Yzu6u4J3IFfWDThcncb09O6e-0UdYJ7uE',
  // Contingencia (14-oct-2026; reabierto 25-oct-2026): en true, «Pedir traslado»
  // y «Repetir» muestran «Estamos en mantenimiento» y no abren el pedido.
  // En false (lo normal) los tripulantes piden por la app.
  PEDIDOS_EN_MANTENIMIENTO: false,
  // App del tripulante en pausa (28-oct-2026; reabierta 15-nov-2026, aux-pausa.js): en true, el
  // tripulante solo ve «Estamos trabajando para mejorar el servicio» con el
  // botón a APP_TRIPULANTES_LINK. Conductores y jefes siguen igual.
  APP_TRIPULANTES_PAUSADA: false,
  APP_TRIPULANTES_LINK: 'https://near.tl/sm/utPnvBNfR',
  // 30-nov-2026 · Caja (0187 + 0188, aplicadas en producción ese día): el espacio
  // «Caja» del jefe con su Tablero, el valor en la hoja de delegar y la cuenta de
  // Finanzas en Personal. En false lo esconde todo sin tocar la base.
  CAJA: true,
  // 1-dic-2026 · El control «Delegadas que no cuadran» (Caja › Por pagar) cuenta
  // desde este día. Lo delegado antes ya se pagó por el grupo de WhatsApp.
  CAJA_CONTROL_DESDE: '2026-12-02',
};
