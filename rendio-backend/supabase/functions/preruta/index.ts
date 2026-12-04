// Edge Function: preruta (0192)
//
// La llama pg_cron a las 7:45, 8:15, 9:00 y 11:00 p. m. de Bogotá
// (public.preruta_disparar). Toma los pedidos de MAÑANA, corre el MISMO
// optimizador de la app (nucleo.js + fuentes.gen.js, que se genera de
// rendio-turnos/admin-rutas.js con scripts/preruta/generar-fuentes.mjs) y guarda
// el borrador en formato de WhatsApp (public.preruta_guardar), que avisa a los
// jefes. NO toca el tablero ni ninguna vuelta: el borrador vive solo en PreRuta.
//
// Si el día ya está publicado no arma nada (queda una fila `publicado` de rastro).
//
// Usa la llave de servicio porque corre sin usuario: quien la llama es el cron, y
// preruta_guardar es solo de servidor. Por eso lo primero es comprobar que el que
// llama trae esa misma llave.
//
// Cuerpo (todo opcional): { slot: '19:45', dia: 'AAAA-MM-DD', dry_run: true, forzar: true }
//   dry_run → arma y devuelve el borrador sin guardarlo ni avisar.
//   forzar  → lo arma aunque el día ya esté publicado (queda como corrida `manual`).
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { prerutaCorrer } from "./nucleo.js";
import { crearSolver, origen, zonaEfectiva } from "./fuentes.gen.js";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const log = (level: string, msg: string, ctx: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ level, msg, ctx }));

// Las mismas columnas que lee el tablero (Api.listRoutePlanning) y que pide nucleo.js.
const COLS =
  "id, direction, auxiliar_profile_id, pickup_address, pickup_latitude, pickup_longitude, required_arrival_at, notes, created_at, " +
  "is_overnight, is_firm, residence_id, residences(name, zona_jefe, sector), ground_ops, reserve_place, flight_code, " +
  "auxiliar_profiles(profiles(full_name)), flights(flight_number)";

// Mañana, en Bogotá (UTC−5 todo el año). A las 11:00 p. m. sigue siendo «mañana».
function manana(): string {
  const bog = new Date(Date.now() - 5 * 3600 * 1000);
  bog.setUTCDate(bog.getUTCDate() + 1);
  return bog.toISOString().slice(0, 10);
}

// El mapa público (OSRM) a veces se queda colgado: cada petición tiene su plazo, y si
// se vence el optimizador reintenta (y al final dice «SIN OSRM» en vez de quedarse esperando).
// deno-lint-ignore no-explicit-any
const fetchConPlazo = (u: any, o: any = {}) => fetch(u, { ...o, signal: (o && o.signal) || AbortSignal.timeout(20000) });

// deno-lint-ignore no-explicit-any
type Foto = Record<string, any>;

// La foto del día: lo mismo que el tablero lee para armar la ruta. El día operativo
// va de las 02:00 de ese día a las 02:00 del siguiente (la madrugada es de la noche anterior).
async function tomarFoto(db: SupabaseClient, dia: string): Promise<Foto> {
  const d0 = new Date(dia + "T02:00:00-05:00"), d1 = new Date(d0.getTime() + 86400000);
  const lee = async (nombre: string, q: PromiseLike<{ data: unknown; error: { message: string } | null }>, obligatoria = false) => {
    const { data, error } = await q;
    if (error) { if (obligatoria) throw new Error(`${nombre}: ${error.message}`); log("warn", "foto sin " + nombre, { error: error.message }); return []; }
    return data || [];
  };
  const foto: Foto = { tomada_en: new Date().toISOString() };
  foto.reservations = await lee("reservations", db.from("reservations").select(COLS).is("cancelled_at", null)
    .gte("required_arrival_at", d0.toISOString()).lt("required_arrival_at", d1.toISOString()).order("required_arrival_at"), true);
  foto.vehicles = await lee("vehicles", db.from("vehicles").select("id, internal_code, license_plate, capacity, status").is("deleted_at", null).order("internal_code"), true);
  foto.app_settings = await lee("app_settings", db.from("app_settings").select("*").eq("id", "singleton"), true);
  foto.route_zones = await lee("route_zones", db.from("route_zones").select("name, polygon, sort_order").order("sort_order").order("name"));
  foto.route_zone_times = await lee("route_zone_times", db.from("route_zone_times").select("*"));
  foto.route_leg_times = await lee("route_leg_times", db.from("route_leg_times").select("*"));
  foto.holidays = await lee("holidays", db.from("holidays").select("day, name"));
  foto.publicado = await lee("route_published_days", db.from("route_published_days").select("day, published_at, source").eq("day", dia));
  return foto;
}

// El texto que se guarda es solo la lista, como la escribe el jefe: sin el
// encabezado del arnés («──── PROGRAMACIÓN …» y «N carros…»).
function soloLaLista(texto: string): string {
  const l = String(texto || "").split("\n");
  let i = 0;
  while (i < l.length && (!l[i].trim() || /^─+ PROGRAMACIÓN/.test(l[i]) || /^\d+ carros?, /.test(l[i]))) i++;
  return l.slice(i).join("\n").replace(/\s+$/, "") + "\n";
}

Deno.serve(async (req: Request) => {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Faltan SUPABASE_URL / SERVICE_ROLE_KEY" }, 500);
  const auth = req.headers.get("Authorization") || "";
  if (auth !== `Bearer ${serviceKey}`) return json({ error: "No autorizado" }, 401);

  // deno-lint-ignore no-explicit-any
  let b: any = {};
  try { b = (await req.json()) || {}; } catch (_) { /* sin cuerpo */ }
  const enSeco = b.dry_run === true, forzar = b.forzar === true;
  const dia = /^\d{4}-\d{2}-\d{2}$/.test(b.dia || "") ? b.dia : manana();
  const slot = /^\d{1,2}:\d{2}$/.test(b.slot || "") && !forzar && !b.dia ? b.slot : "manual";

  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const guardar = async (estado: string, texto: string | null, plan: unknown, resumen: Record<string, unknown>, detalle: string | null) => {
    if (enSeco) return { en_seco: true };
    const { data, error } = await db.rpc("preruta_guardar", { p_day: dia, p_slot: slot, p_estado: estado, p_texto: texto, p_plan: plan, p_resumen: resumen, p_detalle: detalle });
    if (error) { log("error", "preruta_guardar", { error: error.message }); throw new Error(error.message); }
    return data;
  };

  try {
    const foto = await tomarFoto(db, dia);
    const pedidos = foto.reservations.length;
    if (foto.publicado.length && !forzar) {
      const g = await guardar("publicado", null, null, { pedidos }, "El día ya estaba publicado: no se armó borrador.");
      log("info", "preruta", { dia, slot, estado: "publicado", pedidos });
      return json({ ok: true, dia, slot, estado: "publicado", pedidos, guardado: g });
    }
    if (!pedidos) {
      const g = await guardar("sin_pedidos", null, null, { pedidos: 0 }, "No hay pedidos para ese día.");
      log("info", "preruta", { dia, slot, estado: "sin_pedidos" });
      return json({ ok: true, dia, slot, estado: "sin_pedidos", guardado: g });
    }
    const t0 = Date.now();
    // deno-lint-ignore no-explicit-any
    let r: any;
    try {
      r = await prerutaCorrer({ dia, foto, crearSolver, zonaEfectiva, fetch: fetchConPlazo });
    } catch (e) {
      const msg = (e as Error).message || String(e);
      const g = await guardar("error", null, null, { pedidos }, msg.slice(0, 500));
      log("error", "preruta: el optimizador falló", { dia, slot, error: msg });
      return json({ ok: false, dia, slot, estado: "error", error: msg, guardado: g }, 200);
    }
    const texto = soloLaLista(r.texto);
    const resumen = { ...r.resumen, ms: Date.now() - t0, fuentes: origen };
    const g = await guardar("ok", texto, r.plan, resumen, null);
    log("info", "preruta", { dia, slot, estado: "ok", ...r.resumen, ms: Date.now() - t0 });
    return json({ ok: true, dia, slot, estado: "ok", resumen, guardado: g, ...(enSeco ? { texto, registro: r.registro } : {}) });
  } catch (e) {
    const msg = (e as Error).message || String(e);
    log("error", "preruta", { dia, slot, error: msg });
    return json({ ok: false, dia, slot, error: msg }, 500);
  }
});
