// La app COMPLETA en Chrome contra la base LOCAL (PGlite), sin red y sin cuentas reales.
//
//   import { abrirMundo } from './_app-local.mjs';
//   const w = await abrirMundo({ ahora: '2026-12-23T04:46:00-05:00' });
//   const luis = await w.conductor('Luis Prueba', '1');
//   const p = await w.pagina(luis, { ancho: 390, alto: 844 });   // la app entra sola con su sesión
//
// Qué es: index.html y todos los .js de este repo tal cual, hablando con las migraciones de
// verdad (RLS, disparadores, funciones) por un puente que hace de PostgREST. El reloj de la
// base y el de la página son el mismo y se adelantan juntos (w.pasan(min)).
// Qué NO es: Supabase (auth, storage, push, cron) ni un teléfono. Las fotos no se guardan, los
// avisos se leen de notification_outbox y los mosaicos del mapa van en blanco.
//
// Necesita: PGLITE_PATH (o @electric-sql/pglite), PLAYWRIGHT_PATH (o playwright) y Google Chrome.
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(AQUI, '..', '..', 'rendio-turnos');
const ORIGEN = 'https://rendio.test';
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

// ── El reloj: Postgres (WASM) le pregunta la hora a Date.now() ──
const FechaReal = globalThis.Date; let corre = 0;
class Fecha extends FechaReal { constructor(...a) { if (a.length) super(...a); else super(FechaReal.now() + corre); } static now() { return FechaReal.now() + corre; } }

// ── Un PostgREST pequeño: lo que usa la app, con el rol y la RLS de quien pregunta ──
function parteSel(s) {
  const out = []; let n = 0, ini = 0;
  for (let i = 0; i <= s.length; i++) { const c = s[i]; if (c === '(') n++; else if (c === ')') n--; if ((c === ',' && !n) || i === s.length) { const x = s.slice(ini, i).trim(); if (x) out.push(x); ini = i + 1; } }
  return out;
}
const id = (x) => '"' + String(x).replace(/"/g, '') + '"';
function puente(db) {
  let fks = null; const cache = {};
  const relaciones = async (tx) => { if (!fks) fks = (await tx.query(`SELECT c.conname, a.relname AS de, b.relname AS a, (SELECT attname FROM pg_attribute WHERE attrelid=c.conrelid AND attnum=c.conkey[1]) AS col, (SELECT attname FROM pg_attribute WHERE attrelid=c.confrelid AND attnum=c.confkey[1]) AS ref
    FROM pg_constraint c JOIN pg_class a ON a.oid=c.conrelid JOIN pg_class b ON b.oid=c.confrelid JOIN pg_namespace n ON n.oid=a.relnamespace WHERE c.contype='f' AND n.nspname='public'`)).rows; return fks; };
  const columnas = async (tx, t) => cache[t] || (cache[t] = new Set((await tx.query(`SELECT column_name c FROM information_schema.columns WHERE table_schema='public' AND table_name=$1`, [t])).rows.map((r) => r.c)));
  const falla = (code, message) => Object.assign(new Error(message), { code });
  let alias = 0;
  async function sel(tx, tabla, txt, a) {
    const cols = await columnas(tx, tabla); if (!cols.size) throw falla('PGRST205', `Could not find the table 'public.${tabla}' in the schema cache`);
    const R = await relaciones(tx), par = [], dentro = [];
    for (const it of parteSel(txt || '*')) {
      const m = /^(?:([\w]+):)?([\w]+)(?:!(\w+))?(?:!(\w+))?\((.*)\)$/s.exec(it);
      if (m) {
        const [, al, rel, h1, h2, sub] = m, pistas = [h1, h2].filter((x) => x && x !== 'inner' && x !== 'left'), b = 'e' + (++alias);
        let l = R.filter((f) => (f.de === tabla && (f.a === rel || f.col === rel)) || (f.de === rel && f.a === tabla));
        if (pistas.length) l = l.filter((f) => pistas.includes(f.conname) || pistas.includes(f.col));
        if (!l.length) throw falla('PGRST200', `Could not find a relationship between '${tabla}' and '${rel}' in the schema cache`);
        if (l.length > 1) throw falla('PGRST201', `Could not embed because more than one relationship was found for '${tabla}' and '${rel}'`);
        const f = l[0], uno = f.de === tabla && (f.a === rel || f.col === rel), otra = uno ? f.a : rel, x = await sel(tx, otra, sub, b);
        const cond = uno ? `${b}.${id(f.ref)} = ${a}.${id(f.col)}` : `${b}.${id(f.col)} = ${a}.${id(f.ref)}`;
        const q = uno ? `(SELECT ${x} FROM public.${id(otra)} ${b} WHERE ${cond} LIMIT 1)` : `(SELECT coalesce(jsonb_agg(${x}), '[]'::jsonb) FROM public.${id(otra)} ${b} WHERE ${cond})`;
        par.push(`'${al || rel}', ${q}`); if (it.includes('!inner')) dentro.push(`EXISTS (SELECT 1 FROM public.${id(otra)} ${b} WHERE ${cond})`);
        continue;
      }
      if (it === '*') { cols.forEach((c) => par.push(`'${c}', ${a}.${id(c)}`)); continue; }
      const j = /^(?:([\w]+):)?([\w]+)((?:->>?[\w]+)*)(?:::\w+)?$/.exec(it); if (!j) throw falla('PGRST100', `No entiendo «${it}»`);
      if (!cols.has(j[2])) throw falla('42703', `column ${tabla}.${j[2]} does not exist`);
      const cam = (j[3].match(/->>?[\w]+/g) || []).map((z) => z.replace(/^(->>?)(\w+)$/, "$1'$2'")).join('');
      par.push(`'${j[1] || (cam ? j[3].split(/->>?/).pop() : j[2])}', ${a}.${id(j[2])}${cam}`);
    }
    // jsonb_build_object admite 100 argumentos: de a 45 parejas.
    const g = []; for (let i = 0; i < par.length; i += 45) g.push(`jsonb_build_object(${par.slice(i, i + 45).join(', ')})`);
    const s = g.length ? g.join(' || ') : `'{}'::jsonb`; if (dentro.length) sel.dentro = dentro; return s;
  }
  const lit = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : typeof v === 'object' ? `'${JSON.stringify(v).replace(/'/g, "''")}'` : `'${String(v).replace(/'/g, "''")}'`);
  const OP = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
  function filtro(a, f) {
    const [op, col, v] = f; if (op === 'or') return '(' + parteSel(v).map((z) => { const m = /^([\w.]+)\.(eq|neq|gt|gte|lt|lte|is|in|ilike)\.(.*)$/.exec(z); return m[2] === 'in' ? filtro(a, ['in', m[1], m[3].replace(/^\(|\)$/g, '').split(',')]) : filtro(a, [m[2], m[1], m[3] === 'null' ? null : m[3]]); }).join(' OR ') + ')';
    if (/\./.test(col)) return 'true';                  // filtro sobre una tabla anidada: no se usa aquí
    const c = `${a}.${id(col)}`;
    if (op === 'is') return `${c} IS ${v === null || v === 'null' ? 'NULL' : v ? 'TRUE' : 'FALSE'}`;
    if (op === 'in') return (v || []).length ? `${c} IN (${v.map(lit).join(',')})` : 'false';
    if (op === 'not') { const [o2, v2] = v; return `NOT coalesce((${filtro(a, [o2, col, o2 === 'in' && typeof v2 === 'string' ? v2.replace(/^\(|\)$/g, '').split(',') : v2])}), false)`; }
    if (op === 'ilike' || op === 'like') return `${c}::text ${op} ${lit(v)}`;
    return `${c} ${OP[op]} ${lit(v)}`;
  }
  async function corre1(tx, u, s) {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: u, role: 'authenticated', ...(s.ses ? { session_id: s.ses } : {}) })]);
    await relaciones(tx);
    if (s.rpc) {
      const f = (await tx.query(`SELECT p.oid, p.proretset AS set, t.typname AS tipo, p.proargnames AS n, format_type(p.prorettype,NULL) AS ret, (SELECT array_agg(format_type(x,NULL) ORDER BY o) FROM unnest(p.proargtypes) WITH ORDINALITY y(x,o)) AS tipos FROM pg_proc p JOIN pg_type t ON t.oid=p.prorettype JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname=$1`, [s.rpc])).rows;
      const ks = Object.keys(s.args || {}), g = f.find((x) => ks.every((k) => (x.n || []).slice(0, (x.tipos || []).length).includes(k)));
      if (!g) throw falla('PGRST202', `Could not find the function public.${s.rpc}(${ks.join(', ')}) in the schema cache`);
      const v = ks.map((k) => { const ti = g.tipos[g.n.indexOf(k)], x = s.args[k]; return /\[\]$/.test(ti) && Array.isArray(x) ? '{' + x.map((z) => (z === null ? 'NULL' : JSON.stringify(String(z)))).join(',') + '}' : /^jsonb?$/.test(ti) && x !== null ? JSON.stringify(x) : x === null || x === undefined ? null : typeof x === 'object' ? JSON.stringify(x) : String(x); });
      const l = `public.${id(s.rpc)}(${ks.map((k, i) => `${id(k)} => $${i + 1}::text::${g.tipos[g.n.indexOf(k)]}`).join(', ')})`;
      await tx.exec('SET LOCAL ROLE authenticated');
      if (g.set || g.tipo === 'record') return (await tx.query(`SELECT to_jsonb(x) AS j FROM ${l} x`, v)).rows.map((r) => r.j);
      return ((await tx.query(`SELECT to_jsonb(${l}) AS j`, v)).rows[0] || {}).j ?? null;
    }
    const a = 't0', cols = await columnas(tx, s.t); if (!cols.size) throw falla('PGRST205', `Could not find the table 'public.${s.t}' in the schema cache`);
    sel.dentro = null; const S = await sel(tx, s.t, s.sel || '*', a), donde = (s.f || []).map((f) => filtro(a, f)).concat(sel.dentro || []); const W = donde.length ? ' WHERE ' + donde.join(' AND ') : '';
    await tx.exec('SET LOCAL ROLE authenticated');
    if (s.op === 'select') {
      const n = s.count ? (await tx.query(`SELECT count(*)::int n FROM public.${id(s.t)} ${a}${W}`)).rows[0].n : null;
      if (s.head) return { data: null, count: n };
      const ord = (s.o || []).filter(([c]) => cols.has(c)).map(([c, asc, nf]) => `${a}.${id(c)} ${asc ? 'ASC' : 'DESC'}${nf === true ? ' NULLS FIRST' : nf === false ? ' NULLS LAST' : ''}`);
      return { data: (await tx.query(`SELECT ${S} AS j FROM public.${id(s.t)} ${a}${W}${ord.length ? ' ORDER BY ' + ord.join(', ') : ''}${s.lim != null ? ' LIMIT ' + Number(s.lim) : ''}${s.off ? ' OFFSET ' + Number(s.off) : ''}`)).rows.map((r) => r.j), count: n };
    }
    const vuelve = s.dev ? ` RETURNING ${S} AS j` : '';
    if (s.op === 'delete') return { data: (await tx.query(`DELETE FROM public.${id(s.t)} ${a}${W}${vuelve}`)).rows.map((r) => r.j) };
    if (s.op === 'update') { const k = Object.keys(s.v).filter((c) => s.v[c] !== undefined); k.forEach((c) => { if (!cols.has(c)) throw falla('PGRST204', `Could not find the '${c}' column of '${s.t}' in the schema cache`); }); return { data: (await tx.query(`UPDATE public.${id(s.t)} ${a} SET ${k.map((c) => `${id(c)} = (jsonb_populate_record(NULL::public.${id(s.t)}, ${lit(s.v)}::jsonb)).${id(c)}`).join(', ')}${W}${vuelve}`)).rows.map((r) => r.j) }; }
    const filas = Array.isArray(s.v) ? s.v : [s.v]; if (!filas.length) return { data: [] };
    const k = [...new Set(filas.flatMap((r) => Object.keys(r).filter((c) => r[c] !== undefined)))]; k.forEach((c) => { if (!cols.has(c)) throw falla('PGRST204', `Could not find the '${c}' column of '${s.t}' in the schema cache`); });
    const pk = s.conf || ''; const enc = s.op === 'upsert' ? (pk ? ` ON CONFLICT (${pk.split(',').map((c) => id(c.trim())).join(',')}) DO ${s.ign ? 'NOTHING' : 'UPDATE SET ' + k.map((c) => `${id(c)}=EXCLUDED.${id(c)}`).join(', ')}` : ' ON CONFLICT DO NOTHING') : '';
    return { data: (await tx.query(`INSERT INTO public.${id(s.t)} AS ${a} (${k.map(id).join(',')}) SELECT ${k.map(id).join(',')} FROM jsonb_populate_recordset(NULL::public.${id(s.t)}, ${lit(filas)}::jsonb)${enc}${vuelve}`)).rows.map((r) => r.j) };
  }
  return async (u, s) => {
    try { const r = await db.transaction((tx) => corre1(tx, u, s)); return s.rpc ? { data: r, error: null } : { data: r.data, count: r.count ?? null, error: null }; }
    catch (e) { return { data: null, error: { code: e.code || 'XX000', message: e.message, details: e.detail || null, hint: e.hint || null } }; }
  };
}

// El supabase-js de mentiras: arma el pedido y se lo da al puente.
const CLIENTE = `(function () {
  const pide = async (s) => { if (!navigator.onLine) return { data: null, error: { message: 'TypeError: Failed to fetch', details: '', code: '' } }; (window.__pedidos = window.__pedidos || []).push(s.rpc || s.op + ' ' + s.t); return JSON.parse(await window.__base(JSON.stringify(Object.assign({ ses: window.__SES, yo: window.__YO }, s)))); };
  class Q { constructor(s) { this.s = s; this.uno = 0; }
    select(c, o) { if (this.s.op === 'select' || !this.s.op) { this.s.op = 'select'; this.s.sel = c || '*'; if (o) { this.s.count = !!o.count; this.s.head = !!o.head; } } else { this.s.dev = true; this.s.sel = c || '*'; } return this; }
    insert(v) { this.s.op = 'insert'; this.s.v = v; return this; } update(v) { this.s.op = 'update'; this.s.v = v; return this; }
    upsert(v, o) { this.s.op = 'upsert'; this.s.v = v; this.s.conf = o && o.onConflict; this.s.ign = !!(o && o.ignoreDuplicates); return this; } delete() { this.s.op = 'delete'; return this; }
    or(v) { (this.s.f = this.s.f || []).push(['or', '', v]); return this; } not(c, o, v) { (this.s.f = this.s.f || []).push(['not', c, [o, v]]); return this; }
    match(m) { Object.keys(m).forEach((k) => this.eq(k, m[k])); return this; } filter(c, o, v) { (this.s.f = this.s.f || []).push([o, c, v]); return this; }
    order(c, o) { (this.s.o = this.s.o || []).push([c, !(o && o.ascending === false), o && o.nullsFirst]); return this; } limit(n) { this.s.lim = n; return this; } range(a, b) { this.s.off = a; this.s.lim = b - a + 1; return this; }
    abortSignal() { return this; } throwOnError() { return this; } single() { this.uno = 2; return this; } maybeSingle() { this.uno = 1; return this; }
    then(a, b) { return pide(this.s).then((r) => { if (r.error || !this.uno) return r; const l = Array.isArray(r.data) ? r.data : r.data == null ? [] : [r.data];
      if (l.length > 1 || (!l.length && this.uno === 2)) return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } }; return Object.assign(r, { data: l[0] === undefined ? null : l[0] }); }).then(a, b); } catch(b) { return this.then(undefined, b); } finally(f) { return this.then().finally(f); } }
  ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'is', 'in', 'like', 'ilike'].forEach((o) => { Q.prototype[o] = function (c, v) { (this.s.f = this.s.f || []).push([o, c, v]); return this; }; });
  const ses = () => ({ access_token: 'local', user: { id: window.__YO, email: 'prueba@prueba.local', user_metadata: {} } });
  const canal = { on() { return canal; }, subscribe() { return canal; }, unsubscribe() {} };
  window.sb = { from: (t) => new Q({ t }), rpc: (f, a) => new Q({ rpc: f, args: a || {}, op: 'rpc' }), channel: () => canal, removeChannel() {},
    auth: { getSession: async () => ({ data: { session: window.__YO ? ses() : null }, error: null }), getUser: async () => ({ data: { user: ses().user }, error: null }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }), signOut: async () => { window.__YO = null; try { sessionStorage.setItem('__yo', '-'); } catch (e) {} return { error: null }; }, signInWithPassword: async ({ email }) => { const r = JSON.parse(await window.__entra(email)); if (!r.u) return { data: null, error: { message: 'Invalid login credentials' } }; window.__YO = r.u; window.__SES = r.ses; try { sessionStorage.setItem('__yo', r.u); sessionStorage.setItem('__ses', r.ses); } catch (e) {} return { data: { session: ses(), user: ses().user }, error: null }; }, refreshSession: async () => ({ data: { session: ses() }, error: null }) },
    storage: { from: () => ({ upload: async (p) => (navigator.onLine ? { data: { path: p }, error: null } : { data: null, error: { message: 'Failed to fetch' } }), createSignedUrls: async (l) => ({ data: l.map((p) => ({ path: p, signedUrl: '' })), error: null }), createSignedUrl: async () => ({ data: { signedUrl: '' }, error: null }), getPublicUrl: () => ({ data: { publicUrl: '' } }), remove: async () => ({ data: [], error: null }) }) },
    functions: { invoke: async (n, o) => { (window.__empujes = window.__empujes || []).push({ n, b: o && o.body }); return { data: { sent: 1 }, error: null }; } } };
})();`;

export async function abrirMundo(o = {}) {
  const inicio = FechaReal.parse(o.ahora || new FechaReal().toISOString()); corre = inicio - FechaReal.now(); globalThis.Date = Fecha;
  const { abrirBase } = await import('./_pglite-local.mjs'), { fixtures, user } = await import('./_local-fixtures.mjs');
  const { db } = await abrirBase({ hasta: o.hasta || 9999, callado: true, guardada: process.env.RENDIO_BASE_GUARDADA || null });
  const q = async (s, p) => (await db.query(s, p)).rows, one = async (s, p) => (await q(s, p))[0], manda = puente(db);
  await db.exec(`GRANT USAGE ON SCHEMA public, auth TO authenticated`);
  await q(`UPDATE public.app_settings SET ${Object.keys(o.ajustes || {}).map((k, i) => `${id(k)}=$${i + 1}`).concat('id=id').join(', ')}`, Object.values(o.ajustes || {}));
  const fx = await fixtures(db); await q(`UPDATE public.shifts SET status='closed', closed_at=now() WHERE status='active'`).catch(() => {});
  const jefe = { u: await user(db, fx.org, 'admin', 'Julia Jefa'), nombre: 'Julia Jefa' };
  const en = (x) => (typeof x === 'number' ? new Fecha(Fecha.now() + x * 60000).toISOString() : new Fecha(`${o.dia || new Fecha().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })}T${x}:00-05:00`).toISOString());
  const conj = {}; const lugar = async (nombre, lat, lng, sector) => (conj[nombre] = conj[nombre] || { id: (await one(`INSERT INTO public.residences (organization_id,name,latitude,longitude,sector) VALUES ($1,$2,$3,$4,$5) RETURNING id`, [fx.org, nombre, lat, lng, sector])).id, lat, lng, nombre });
  let n = 0;
  const conductor = async (nombre, carro, x = {}) => {
    const u = await user(db, fx.org, 'driver', nombre), dp = (await one(`INSERT INTO public.driver_profiles (profile_id) VALUES ($1) RETURNING id`, [u])).id; await q(`UPDATE public.profiles SET phone=$2 WHERE id=$1`, [u, '30000000' + String(++n).padStart(2, '0')]);
    const veh = x.veh || (await one(`INSERT INTO public.vehicles (organization_id,internal_code,license_plate) VALUES ($1,$2,$3) RETURNING id`, [fx.org, String(carro), 'PRB' + String(100 + n)])).id;
    if (x.turno) await q(`INSERT INTO public.shifts (organization_id,driver_id,vehicle_id,status,start_at) VALUES ($1,$2,$3,'active',$4::timestamptz)`, [fx.org, dp, veh, en(typeof x.turno === 'number' || typeof x.turno === 'string' ? x.turno : -120)]);
    return { u, dp, veh, nombre };
  };
  // p = { nombre, en: lugar, hora (presentación o vuelo), vuelo, codigo, maletas, nota, tel }
  const persona = async (dir, p) => {
    const u = await user(db, fx.org, 'auxiliar', p.nombre), a = (await one(`INSERT INTO public.auxiliar_profiles (profile_id,residence_id) VALUES ($1,$2) RETURNING id`, [u, p.en.id])).id; await q(`UPDATE public.profiles SET phone='3000000099' WHERE id=$1`, [u]);
    const r = (await one(`INSERT INTO public.reservations (auxiliar_profile_id,direction,status_h2a,status_a2h,required_arrival_at,pickup_address,pickup_latitude,pickup_longitude,residence_id,service_level,flight_code)
      VALUES ($1,$2,$3,$4,$5::timestamptz,$6,$7,$8,$9,'shared',$10) RETURNING id`, [a, dir, dir === 'home_to_airport' ? 'requested' : null, dir === 'airport_to_home' ? 'scheduled' : null, en(p.hora), p.en.nombre + (p.casa ? ', ' + p.casa : ''), p.en.lat, p.en.lng, p.en.id, p.vuelo || null])).id;
    await q(`UPDATE public.reservations SET bags=$2, notes=$3, meet_code=coalesce($4, meet_code) WHERE id=$1`, [r, p.maletas ?? 1, [p.vuelo ? `Vuelo ${p.vuelo}.` : '', p.nota || ''].filter(Boolean).join(' ') || null, p.codigo || null]);
    return { nombre: p.nombre, r, u, a };
  };
  // v = { sal|lle: 'HH:MM', dp, gente:[{...persona, eta}|{sincuenta, donde}], deben }
  const vuelta = async (v) => {
    const dir = v.sal ? 'home_to_airport' : 'airport_to_home', ini = en(v.sal || v.lle);
    const ra = (await one(`INSERT INTO public.route_assignments (direction,status,planned_start_at,organization_id,pool,driver_profile_id,vehicle_id,plan_vehicle_id,manual_day,jefe_at) VALUES ($1,'planned',$2::timestamptz,$3,$4,$5,$6,$6,$7::date,now()) RETURNING id`, [dir, ini, fx.org, !!v.pool, v.de ? v.de.dp : null, v.de ? v.de.veh : null, o.dia || en(0).slice(0, 10)])).id;
    if (v.deben) await q(`UPDATE public.route_assignments SET deadline_at=$2::timestamptz WHERE id=$1`, [ra, en(v.deben)]);
    const s = {}; let i = 0;
    for (const g of v.gente) {
      const p = g.sincuenta ? null : await persona(dir, g);
      const st = (await one(`INSERT INTO public.route_stops (route_assignment_id,reservation_id,stop_order,estimated_arrival_at,guest_name,guest_place,guest_phone,guest_lat,guest_lng) VALUES ($1,$2,$3,$4::timestamptz,$5,$6,$7,$8,$9) RETURNING id`,
        [ra, p ? p.r : null, ++i, g.eta ? en(g.eta) : null, g.sincuenta || null, g.sincuenta ? g.en.nombre : null, g.sincuenta ? '3000000088' : null, g.sincuenta ? g.en.lat : null, g.sincuenta ? g.en.lng : null])).id;
      s[(g.nombre || g.sincuenta).split(' ')[0]] = Object.assign({ stop: st }, p || {});
    }
    await q(`SELECT public.route_sync_assigned($1)`, [ra]); await q(`SELECT public.sync_calculated_pickup(reservation_id) FROM public.route_stops WHERE route_assignment_id=$1 AND reservation_id IS NOT NULL`, [ra]);
    if (v.sal) await q(`UPDATE public.reservations r SET calculated_pickup_at = s.estimated_arrival_at FROM public.route_stops s WHERE s.reservation_id = r.id AND s.route_assignment_id=$1`, [ra]);
    return { ra, s };
  };
  const vuelo = (codigo, hora, x = {}) => q(`INSERT INTO public.flight_statuses (organization_id,flight_code,flight_date,direction,sched_at,estimated_at,actual_at,status,delay_min,source,fetched_at) VALUES ($1,$2,$3::date,'airport_to_home',$4::timestamptz,$5::timestamptz,$6::timestamptz,$7,$8,'mock',now())
      ON CONFLICT (organization_id,flight_code,flight_date,direction) DO UPDATE SET estimated_at=EXCLUDED.estimated_at, actual_at=EXCLUDED.actual_at, status=EXCLUDED.status, delay_min=EXCLUDED.delay_min, fetched_at=now()`,
    [fx.org, codigo, o.dia || en(hora).slice(0, 10), en(hora), en(x.nueva || hora), x.aterrizo ? en(x.aterrizo) : null, x.estado || (x.aterrizo ? 'landed' : x.tarde ? 'delayed' : 'scheduled'), x.tarde ?? 0]);
  const rpc = (c, fn, args) => manda(c.u, { rpc: fn, args }).then((r) => { if (r.error) throw Object.assign(new Error(r.error.message), r.error); return r.data; });
  const avisos = (c, like = '%') => q(`SELECT title, body, url, created_at FROM public.notification_outbox WHERE profile_id=$1 AND title||' '||body ILIKE $2 ORDER BY created_at, id`, [c.u, like]);

  // ── El navegador ──
  let nav = null; const paginas = new Set(), errores = [];
  async function navegador() {
    if (nav) return nav;
    const { chromium } = await import(process.env.PLAYWRIGHT_PATH ? pathToFileURL(path.join(process.env.PLAYWRIGHT_PATH, 'index.mjs')).href : 'playwright');
    return (nav = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }));
  }
  const GRIS = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/PXHfwAJygPrcRkZ+QAAAABJRU5ErkJggg==', 'base64');
  async function pagina(c, x = {}) {
    const b = await navegador(), ctx = await b.newContext({ viewport: { width: x.ancho || 390, height: x.alto || 844 }, deviceScaleFactor: x.escala || 2, isMobile: (x.ancho || 390) < 800, hasTouch: (x.ancho || 390) < 800, ...(x.ua ? { userAgent: x.ua } : {}), locale: 'es-CO', timezoneId: 'America/Bogota', serviceWorkers: 'block', colorScheme: 'light', reducedMotion: x.quieto === false ? 'no-preference' : 'reduce',
      geolocation: x.gps === false ? undefined : { latitude: (x.gps || [6.155, -75.38])[0], longitude: (x.gps || [6.155, -75.38])[1], accuracy: 12 }, permissions: x.gps === false ? ['camera'] : ['geolocation', 'camera'] });
    await ctx.route('**/*', (r) => {
      const u = new URL(r.request().url());
      if (/tile/.test(u.host)) return r.fulfill({ status: 200, contentType: 'image/png', body: GRIS });
      if (u.origin !== ORIGEN) return r.abort();
      const p1 = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname);
      if (p1 === '/config.js') return r.fulfill({ status: 200, contentType: 'text/javascript', body: `window.RENDIO_CONFIG={SUPABASE_URL:'https://local.test',SUPABASE_ANON_KEY:'local',VAPID_PUBLIC_KEY:''};` });
      if (p1 === '/supabase-client.js') return r.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: CLIENTE });
      if (/supabase-js|exceljs/.test(p1)) return r.fulfill({ status: 200, contentType: 'text/javascript', body: '' });
      const f = path.join(x.app || APP, p1); if (!f.startsWith(x.app || APP) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: '' });
      return r.fulfill({ status: 200, contentType: (MIME[path.extname(f)] || 'application/octet-stream') + '; charset=utf-8', body: fs.readFileSync(f) });
    });
    const p = await ctx.newPage(), nom = c.nombre.split(' ')[0]; p.nom = nom; p.errores = [];
    p.on('pageerror', (e) => { const t = `${nom}: ${e.message}`; p.errores.push(t); errores.push(t + ' ' + String(e.stack || '').split('\n')[1]); });
    p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) { const t = `${nom} (consola): ${m.text().slice(0, 300)}`; p.errores.push(t); errores.push(t); } });
    // Cada página es un aparato con su propia sesión (session_id, como el que firma Supabase). x.fuera: abre sin haber
    // entrado y se entra por el formulario (la clave no se mira). x.ses: otra página del mismo aparato y sesión.
    const ses = p.ses = x.ses || randomUUID(); if (!x.fuera) await q(`INSERT INTO auth.sessions (id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [ses, c.u]).catch(() => {});
    await p.exposeFunction('__base', async (s) => { const o = JSON.parse(s); return JSON.stringify(await manda(o.yo || c.u, o)); });
    await p.exposeFunction('__entra', async (correo) => { const r = await one(`SELECT id FROM public.profiles WHERE lower(email)=lower($1)`, [correo]); if (!r) return '{}'; const n = randomUUID(); await q(`INSERT INTO auth.sessions (id, user_id) VALUES ($1,$2)`, [n, r.id]); p.ses = n; return JSON.stringify({ u: r.id, ses: n }); });
    await p.addInitScript(({ d, yo, ls, ses }) => { window.__corre = d; const R = Date; class D extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + window.__corre); } static now() { return R.now() + window.__corre; } } window.Date = D; let y = null, z = null; try { y = sessionStorage.getItem('__yo'); z = sessionStorage.getItem('__ses'); } catch (e) {} window.__YO = y === '-' ? null : y || yo; window.__SES = z || ses; Object.keys(ls).forEach((k) => { if (localStorage.getItem(k) == null) localStorage.setItem(k, ls[k]); }); }, { d: corre, yo: x.fuera ? null : c.u, ls: x.guardado || {}, ses });
    p.quien = c; paginas.add(p);
    await p.goto(ORIGEN + '/' + (x.ir || ''), { waitUntil: 'load' });
    await p.evaluate(() => document.getElementById('screen-splash')?.remove());
    return p;
  }
  // El reloj de todos (la base y las páginas) se adelanta junto.
  async function pasan(min) { corre += min * 60000; await Promise.all([...paginas].filter((p) => !p.isClosed()).map((p) => p.evaluate((d) => { window.__corre = d; }, corre).catch(() => {}))); }
  async function cerrar() { if (nav) await nav.close(); await db.close().catch(() => {}); globalThis.Date = FechaReal; }
  return { db, q, one, fx, jefe, en, lugar, conductor, persona, vuelta, vuelo, rpc, avisos, pagina, pasan, cerrar, errores, dormir, manda };
}
