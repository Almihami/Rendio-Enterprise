// Edge Function: despacho-llegadas (0158 · reparto en vivo 0201)
//
// La llama pg_cron cada 2 min (public.despachar_llegadas) cuando hay llegadas en
// espera. Dos motores, uno a la vez:
//
//   · REPARTO EN VIVO (0201, app_settings.reparto_vivo = true): lee la foto
//     completa (reparto_foto_servicio: conductores con su ubicación y TODAS sus
//     vueltas, con lo medido), decide con reparto.js (copia exacta de
//     rendio-turnos/reparto-motor.js; scripts/_test-reparto.mjs revisa que sigan
//     iguales) y: reparte las llegadas sin conductor (despacho_asignar), avisa lo
//     que no se puede (despacho_avisar) y, lo que se ganaría cambiando de
//     conductor una vuelta que ya lo tiene, se lo PROPONE a los jefes
//     (reparto_proponer) o —solo con reparto_auto_cambios— lo aplica (reparto_mover).
//   · El de antes (0158): despacho_estado + motor.js. Es el que corre si
//     reparto_vivo está apagado o la base todavía no tiene 0201.
//
// Usa la llave de servicio porque corre sin usuario: quien la llama es el cron,
// y las funciones de la base son solo de servidor. Por eso lo primero es
// comprobar que el que llama trae esa misma llave.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import "./motor.js";
import "./reparto.js";
import { armarEstado, type Foto } from "./estado.ts";
// El reparto en vivo de una organización (sin nada de Deno: lo prueba scripts/_test-reparto.mjs).
import { repartirEnVivo } from "./reparto-servidor.mjs";

// deno-lint-ignore no-explicit-any
const Motor = (globalThis as any).RendioDespacho;
// deno-lint-ignore no-explicit-any
const Reparto = (globalThis as any).RendioReparto;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const log = (level: string, msg: string, ctx: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ level, msg, ctx }));

// deno-lint-ignore no-explicit-any
type FotoReparto = { org: string; vueltas: any[]; conductores: any[] } & Record<string, unknown>;
type FilaReparto = { org: string; errores: string[] } & Record<string, unknown>;

Deno.serve(async (req: Request) => {
  const url = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) return json({ error: "Faltan SUPABASE_URL / SERVICE_ROLE_KEY" }, 500);
  const auth = req.headers.get("Authorization") || "";
  if (auth !== `Bearer ${serviceKey}`) return json({ error: "No autorizado" }, 401);

  // «en seco»: decide y devuelve lo que haría, sin asignar ni avisar.
  // «motor»: "reparto" obliga al motor nuevo en seco aunque esté apagado (para compararlos).
  let enSeco = false, forzar = "";
  try { const b = await req.json(); enSeco = b && b.dry_run === true; forzar = (b && typeof b.motor === "string") ? b.motor : ""; } catch (_) { /* sin cuerpo */ }

  const db = createClient(url, serviceKey, { auth: { persistSession: false } });
  const resumen: Record<string, unknown>[] = [];

  // ¿Reparto en vivo? Si la base no tiene 0201 (función inexistente) se sigue con el de antes.
  const rf = await db.rpc("reparto_foto_servicio");
  const vivo = !rf.error && rf.data && rf.data.vivo === true;
  if (rf.error && !/reparto_foto_servicio|PGRST202|schema cache/i.test(rf.error.message || "")) {
    log("error", "reparto_foto_servicio", { error: rf.error.message });
  }
  if (vivo) {
    const fotos: FotoReparto[] = Array.isArray(rf.data.fotos) ? rf.data.fotos : [];
    for (const foto of fotos) {
      try {
        const fila = await repartirEnVivo(db, Reparto, foto, rf.data.auto === true, enSeco) as FilaReparto;
        resumen.push(fila);
        log(fila.errores.length ? "error" : "info", "reparto", fila);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        resumen.push({ org: foto.org, motor: "reparto", errores: [msg] });
        log("error", "reparto", { org: foto.org, error: msg });
      }
    }
    return json({ ok: true, en_seco: enSeco, motor: "reparto", orgs: resumen });
  }

  const { data, error } = await db.rpc("despacho_estado");
  if (error) { log("error", "despacho_estado", { error: error.message }); return json({ error: error.message }, 500); }
  const fotos: Foto[] = Array.isArray(data) ? data : [];

  for (const foto of fotos) {
    const { estado, aISO } = armarEstado(foto);
    const d = Motor.decidir(estado);
    let asignadas = 0, avisos = 0;
    const errores: string[] = [];
    if (!enSeco) {
      for (const a of d.asignar) {
        const sale = estado.llegadas.find((l: { id: string }) => l.id === a.ids[0])?.sale;
        const r = await db.rpc("despacho_asignar", {
          p_ra: a.ids[0], p_dp: a.carro, p_recoge: aISO(a.recoge), p_sale: sale != null ? aISO(sale) : null, p_espera: Math.round(a.espera),
        });
        if (r.error) errores.push(r.error.message); else if (r.data === true) asignadas++;
      }
      for (const v of d.avisos) {
        const r = await db.rpc("despacho_avisar", { p_ra: v.id, p_tipo: v.tipo, p_sale: aISO(v.sale), p_espera: v.espera != null ? Math.round(v.espera) : null });
        if (r.error) errores.push(r.error.message); else if (Number(r.data) > 0) avisos++;
      }
    }
    const fila = {
      org: foto.org, motor: "despacho", en_espera: foto.llegadas.length, conductores: foto.carros.length,
      decididas: d.asignar.length, asignadas, avisos, errores,
      ...(enSeco ? { asignar: d.asignar, avisar: d.avisos } : {}),
    };
    resumen.push(fila);
    log(errores.length ? "error" : "info", "despacho", fila);
  }
  // En seco se puede pedir, además, lo que haría el motor nuevo con la foto de hoy
  // (sirve para compararlos antes de encender reparto_vivo). Nunca escribe.
  if (enSeco && forzar === "reparto" && !rf.error) {
    const comparar: Record<string, unknown>[] = [];
    const orgs = new Set(fotos.map((f) => f.org));
    for (const org of orgs) {
      const f = await db.rpc("reparto_foto_de", { p_org: org });
      if (f.error || !f.data) { comparar.push({ org, error: f.error ? f.error.message : "sin foto" }); continue; }
      comparar.push(await repartirEnVivo(db, Reparto, f.data as FotoReparto, false, true));
    }
    return json({ ok: true, en_seco: true, motor: "despacho", orgs: resumen, reparto: comparar });
  }
  return json({ ok: true, en_seco: enSeco, motor: "despacho", orgs: resumen });
});
