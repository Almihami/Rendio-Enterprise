// FIX cierre de la madrugada (0199) · la app y la base dan la MISMA respuesta (QA, 15-dic-2026).
// Sin red: PGlite en memoria, nunca toca dev ni producción.
//
//   cd rendio-backend && PGLITE_PATH=<carpeta @electric-sql/pglite> node scripts/cierre-app-vs-base-pglite.test.mjs
//
// Carga la cuenta REAL de rendio-turnos/aux-cierre.js (en un vm, con un window de mentira) y la compara
// con crew_request_close_at de la base (migraciones 0001-0199) sobre una rejilla de casos:
//   A) cierreDe(app) == crew_request_close_at(base), al milisegundo, para muchas horas de presentación
//      (alrededor de 0:00, 1:59, 2:00 y del corte), varios valores del ajuste y route_night_cutoff_min distinto de 120.
//   B) el freno de la base (guard_request_close, con rendio.request_now) frena si y solo si la app dice «cerrado»,
//      con «ahora» un minuto antes, en y un minuto después del cierre.
//   C) mover una salida abierta hacia la franja cerrada.
import { abrirBase, aplicar } from './_pglite-local.mjs';
import { fixtures, user } from './_local-fixtures.mjs';
import vm from 'node:vm';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const SRC = fs.readFileSync(fileURLToPath(new URL('../../rendio-turnos/aux-cierre.js', import.meta.url)), 'utf8');
const win = {};
vm.runInNewContext(SRC, { window: win, Date, Math, isFinite, Number, String, RegExp, Intl, Promise, console });
const App = win.AuxCierre;

const { db } = await abrirBase({ hasta: 198 });
await aplicar(db, '0199_cierre_madrugada.sql');
const q = async (s, p) => (await db.query(s, p)).rows;
const val = async (s, p) => { const r = (await q(s, p))[0]; return r ? Object.values(r)[0] : undefined; };

let ok = 0; const fallas = [];
const t = (n, c, d = '') => { if (c) ok++; else { fallas.push(n); console.log('  ✗ ' + n + ' → ' + (typeof d === 'string' ? d : JSON.stringify(d))); } };

const ajustes = (cierre, noche, madr) => q(`UPDATE public.app_settings SET crew_request_close_enabled = true, crew_request_close_min = $1, route_night_cutoff_min = $2, crew_request_close_night_min = $3 WHERE id = 'singleton'`, [cierre, noche, madr]);
const B = (d, hm) => `${d}T${hm}:00-05:00`;
const ms = (iso) => Date.parse(iso);

// ── A) la cuenta ────────────────────────────────────────────────────────────
const COMBOS = [ // [cierre, noche, madrugada]
  [1260, 120, 840], [1260, 120, 0], [1260, 120, 1439], [1260, 120, 1320 /* mayor que el cierre */], [1260, 120, 1261],
  [1260, 0, 840], [1260, 240, 840], [1260, 180, 840], [1260, 1, 840], [60, 120, 840], [1439, 120, 0], [1380, 90, 600], [60, 240, 1439],
];
const DIAS = ['2026-12-15', '2026-12-31', '2027-01-01', '2027-02-28', '2027-03-01', '2027-03-14', '2028-02-29'];
const HORAS = ['00:00', '00:01', '00:30', '01:00', '01:29', '01:30', '01:59', '02:00', '02:01', '02:59', '03:00', '03:39', '03:40', '03:59', '04:00', '04:01', '05:00', '11:59', '12:00', '13:59', '14:00', '20:59', '21:00', '22:00', '23:30', '23:59'];
let n = 0;
console.log('\nA) cierreDe (app) contra crew_request_close_at (base)');
for (const [cierre, noche, madr] of COMBOS) {
  await ajustes(cierre, noche, madr);
  App.set({ activo: true, cierre, noche, madrugada: madr });
  const c = App.cfg();
  t(`config de la app = la de la base (${cierre}/${noche}/${madr})`, c.cierre === cierre && c.noche === noche && c.madrugada === madr, c);
  for (const d of DIAS) for (const h of HORAS) {
    const base = Number(await val(`SELECT extract(epoch FROM public.crew_request_close_at($1::timestamptz)) * 1000`, [B(d, h)]));
    const app = App.cierreDe(ms(B(d, h)));
    n++;
    t(`cierre ${d} ${h} con ${cierre}/${noche}/${madr}`, base === app, { base: new Date(base).toISOString(), app: new Date(app).toISOString() });
  }
}
console.log(`  ${n} cuentas comparadas`);

// ── B) el freno ─────────────────────────────────────────────────────────────
console.log('\nB) el freno de la base contra estado() de la app (ahora = cierre -1 min, en el cierre, +1 min)');
const A = await fixtures(db, { auxName: 'Laura Prueba' });
const SQL_SAL = `INSERT INTO public.reservations (auxiliar_profile_id, direction, status_h2a, required_arrival_at, pickup_address, pickup_latitude, pickup_longitude, residence_id, service_level)
  VALUES ($1, 'home_to_airport', 'requested', $2::timestamptz, 'Rionegro', 6.1523, -75.3781, $3, 'shared') RETURNING id`;
const SQL_LLE = SQL_SAL.replace("'home_to_airport', 'requested'", "'airport_to_home', 'scheduled'").replace('status_h2a', 'status_a2h');
const jefe = await user(db, A.org, 'admin', 'Jefe Prueba');
const como = (perfil) => q(`SELECT set_config('request.jwt.claims', $1, false)`, [perfil ? JSON.stringify({ sub: perfil, role: 'authenticated' }) : '']);
const ahora = (iso) => q(`SELECT set_config('rendio.request_now', $1, false)`, [iso || '']);
const intenta = async (perfil, s, p) => { await como(perfil); try { return { rows: await q(s, p) }; } catch (e) { return { error: e }; } finally { await como(null); } };
const limpiar = () => q(`DELETE FROM public.reservations`);
const frena = (r) => !!r.error && (r.error.hint === 'request_closed' || r.error.code === 'RB403');
const PRES = [['2027-03-10', '00:00'], ['2027-03-10', '00:30'], ['2027-03-10', '01:59'], ['2027-03-10', '02:00'], ['2027-03-10', '02:01'], ['2027-03-10', '03:40'], ['2027-03-10', '12:00'], ['2027-03-10', '23:59'], ['2027-03-01', '00:00'], ['2027-01-01', '00:30']];
const FB = [[1260, 120, 840], [1260, 120, 0], [1260, 120, 1439], [1260, 120, 1320], [1260, 240, 840], [1260, 0, 840], [1260, 180, 600]];
let m = 0;
for (const [cierre, noche, madr] of FB) {
  await ajustes(cierre, noche, madr);
  App.set({ activo: true, cierre, noche, madrugada: madr });
  for (const [d, h] of PRES) {
    const cierreMs = App.cierreDe(ms(B(d, h)));
    for (const delta of [-60000, 0, 60000]) {
      const iso = new Date(cierreMs + delta).toISOString();
      await ahora(iso);
      const r = await intenta(A.auxUser, SQL_SAL, [A.aux, B(d, h), A.olivar]);
      const appCierra = !!App.estado({ date: d, time: h, type: 'sal' }, cierreMs + delta);
      m++;
      t(`salida ${d} ${h} ahora=cierre${delta >= 0 ? '+' : ''}${delta / 60000}min con ${cierre}/${noche}/${madr}: base ${frena(r) ? 'frena' : 'deja'} = app ${appCierra ? 'cerrado' : 'abierto'}`, frena(r) === appCierra, r.error ? r.error.message : 'pasó');
      t(`…y la base solo falla con RB403 (${d} ${h}, ${delta})`, !r.error || frena(r), r.error && r.error.message);
      await limpiar();
      const rl = await intenta(A.auxUser, SQL_LLE, [A.aux, B(d, h), A.olivar]);
      t(`llegada ${d} ${h} nunca frena (base y app)`, !rl.error && App.estado({ date: d, time: h, type: 'lle' }, cierreMs + delta) === null, rl.error && rl.error.message);
      await limpiar();
      const rj = await intenta(jefe, SQL_SAL, [A.aux, B(d, h), A.olivar]);
      t(`jefe pasa ${d} ${h} (${delta})`, !rj.error, rj.error && rj.error.message);
      await limpiar();
      await ahora(iso);
      const rs = await intenta(null, SQL_SAL, [A.aux, B(d, h), A.olivar]);
      t(`sistema pasa ${d} ${h} (${delta})`, !rs.error, rs.error && rs.error.message);
      await limpiar();
    }
  }
}
console.log(`  ${m} combinaciones de freno comparadas`);

// ── C) abuso: mover una salida abierta hacia la franja cerrada ─────────────
console.log('\nC) cambio de fecha hacia la franja');
await ajustes(1260, 120, 840); App.set({ activo: true, cierre: 1260, noche: 120, madrugada: 840 });
await ahora(B('2027-03-09', '14:30'));
await limpiar();
const ins = await intenta(A.auxUser, SQL_SAL, [A.aux, B('2027-03-10', '09:00'), A.olivar]);
t('salida del miércoles 9:00 pedida el martes 14:30: abierta (cierra el martes 21:00)', !ins.error, ins.error && ins.error.message);
const id = ins.rows && ins.rows[0] && ins.rows[0].id;
const mv = await intenta(A.auxUser, `UPDATE public.reservations SET required_arrival_at = $2::timestamptz WHERE id = $1`, [id, B('2027-03-10', '00:30')]);
t('moverla a las 0:30 del miércoles después del cierre: la base la frena', frena(mv), mv.error && mv.error.message);
t('…y la app también dice cerrado', !!App.estado({ date: '2027-03-10', time: '00:30', type: 'sal' }, ms(B('2027-03-09', '14:30'))));
await ahora(B('2027-03-09', '13:59'));
const mv2 = await intenta(A.auxUser, `UPDATE public.reservations SET required_arrival_at = $2::timestamptz WHERE id = $1`, [id, B('2027-03-10', '00:30')]);
t('moverla a las 0:30 el martes 13:59: pasa', !mv2.error, mv2.error && mv2.error.message);
await limpiar();

console.log(`\n${fallas.length ? '✗' : '✓'} ${ok} bien, ${fallas.length} mal`);
if (fallas.length) { console.log(fallas.slice(0, 40).join('\n')); process.exit(1); }
process.exit(0);
