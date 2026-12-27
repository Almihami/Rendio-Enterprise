// 0208 · Subirla o devolverla: una cuenta de jefe solo funciona en los aparatos aprobados. Nace APAGADA.
//
//   En seco (comprueba y deshace):  set -a && source .env.dev && set +a && node scripts/_aplicar-0208.mjs
//   De verdad:                      … --aplicar --aprueba=<id del perfil que aprueba>
//   Ver cómo va:                    … --ver
//   Encender / apagar el candado:   … --encender --aplicar   ·   --apagar --aplicar
//   Devolver:                       … --devolver --aplicar
//   Producción (solo con su OK):    con .env.main y --produccion
import { readFileSync } from 'node:fs';
const RAIZ = new URL('../', import.meta.url), PROD = 'wvuurnfdrrdondrbbkhd', DEV = 'lxlphbafhtphulanhzlp';
const arg = process.argv.slice(2), hay = (x) => arg.includes('--' + x), val = (x) => (arg.find((a) => a.startsWith(`--${x}=`)) || '').split('=')[1], prod = hay('produccion'), aplicar = hay('aplicar');
const ref = process.env.SUPABASE_PROJECT_REF || '', esperado = prod ? PROD : DEV;
if (ref !== esperado || !(process.env.SUPABASE_URL || '').includes(esperado)) { console.error(`ABORT: se esperaba ${prod ? 'PRODUCCIÓN' : 'dev'} y se cargó otra base.`); process.exit(2); }
const { default: pg } = await import('pg');
const c = new pg.Client({ host: prod ? 'aws-1-us-west-2.pooler.supabase.com' : 'aws-1-us-east-1.pooler.supabase.com', port: 5432, user: 'postgres.' + ref, password: process.env.SUPABASE_DB_PASSWORD, database: 'postgres', ssl: { rejectUnauthorized: false } });
await c.connect();
const q = async (s, v) => (await c.query(s, v)).rows, uno = async (s, v) => (await q(s, v))[0];
let mal = 0; const t = (n, ok, d = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${!ok && d ? ' → ' + d : ''}`); if (!ok) mal++; };
const lee = (f) => readFileSync(new URL(f, RAIZ), 'utf8').replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '');
const UP = lee('supabase/migrations/0208_aparatos_de_jefe.sql'), DOWN = lee('down_migrations/0208_aparatos_de_jefe.down.sql');
const CAMBIAN = ['current_user_role', 'current_user_org', '_admin_target', 'payout_reader_org', 'payout_actor', 'push_allowed_recipients', 'change_my_password'];
const cuerpo = (sql, f) => { const a = sql.indexOf(`FUNCTION public.${f}(`), m = /AS (\$\w*\$)/.exec(sql.slice(a)), b = a + m.index + m[0].length; return sql.slice(b, sql.indexOf(m[1], b)); };
const limpio = (x) => String(x).replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim();
const enBase = async (f) => (await uno(`SELECT prosrc s FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname=$1`, [f]))?.s;
const puesta = async () => !!(await uno(`SELECT to_regclass('public.jefe_aparatos') x`)).x;
const ver = async () => { for (const g of await q(`SELECT g.organization_id o, g.encendido, split_part(p.full_name,' ',1) aprueba FROM public.jefe_aparatos_ajuste g JOIN public.profiles p ON p.id=g.aprueba`)) { console.log(`  candado ${g.encendido ? 'ENCENDIDO' : 'apagado'} · aprueba ${g.aprueba}`);
  for (const a of await q(`SELECT split_part(p.full_name,' ',1) n, a.nombre, a.codigo, a.estado, to_char(a.visto_at AT TIME ZONE 'America/Bogota','DD/MM HH24:MI') v, (SELECT count(*)::int FROM public.push_subscriptions s WHERE s.aparato_id=a.id) av FROM public.jefe_aparatos a JOIN public.profiles p ON p.id=a.profile_id WHERE a.organization_id=$1 ORDER BY 1, a.visto_at DESC`, [g.o])) console.log(`   ${a.n} · ${a.nombre} · ${a.codigo} · ${a.estado} · visto ${a.v} · avisos ${a.av}`); } };
try {
  console.log(`\n== 0208 en ${prod ? 'PRODUCCIÓN' : 'dev'} ${aplicar ? '(DE VERDAD)' : '(en seco: se deshace)'} ==`);
  const ya = await puesta();
  if (hay('ver')) { if (ya) await ver(); else console.log('  no está puesta'); }
  else if (hay('encender') || hay('apagar')) {
    if (!ya) throw new Error('0208 no está puesta'); await ver(); await c.query('BEGIN');
    for (const g of await q(`SELECT organization_id o FROM public.jefe_aparatos_ajuste`)) console.log('  →', JSON.stringify((await uno(`SELECT public.jefe_aparatos_encender($1,$2) r`, [g.o, hay('encender')])).r));
    await c.query(aplicar ? 'COMMIT' : 'ROLLBACK'); console.log(aplicar ? '  → CONFIRMADO' : '  → deshecho');
  } else {
    const devolver = hay('devolver');
    for (const f of CAMBIAN) t(`${f}: en la base está la versión que se esperaba`, limpio(await enBase(f)) === limpio(cuerpo(ya ? UP : DOWN, f)));
    if (mal) throw new Error('la base no está como se esperaba: no se toca');
    const jefes = await q(`SELECT p.id, p.organization_id o, split_part(p.full_name,' ',1) n FROM public.profiles p WHERE role='admin' AND deleted_at IS NULL AND is_active IS DISTINCT FROM false AND organization_id IS NOT NULL ORDER BY (SELECT count(*) FROM public.route_assignments r WHERE r.organization_id=p.organization_id) DESC, 1`);
    // Todo en un solo viaje, y el tiempo lo mide la base (sin la red). La primera pasada calienta; cuenta la mejor de las otras dos.
    const leeComo = async (u, ses, sqls) => { const L = (x) => `'${String(x).replace(/'/g, "''")}'`, k = Object.keys(sqls); try {
      const r = await c.query(`SAVEPOINT e; SELECT set_config('request.jwt.claims',${L(JSON.stringify({ sub: u, role: 'authenticated', session_id: ses }))},true), set_config('request.jwt.claim.sub',${L(u)},true); SET LOCAL ROLE authenticated;`
        + k.map((x) => [0, 1, 2].map(() => `SELECT set_config('rendio.aparato','',true); SELECT clock_timestamp() a; ${sqls[x]}; SELECT clock_timestamp() a;`).join('')).join('') + `RESET ROLE; ROLLBACK TO SAVEPOINT e;`), o = {};
      k.forEach((x, i) => { const v = [0, 1, 2].map((y) => { const b = 3 + (i * 3 + y) * 4; return { n: r[b + 2].rows[0].n, ms: r[b + 3].rows[0].a - r[b + 1].rows[0].a }; }); o[x] = { n: v[0].n, ms: Math.min(v[1].ms, v[2].ms) }; }); return o;
    } catch (e) { await c.query('ROLLBACK TO SAVEPOINT e'); return Object.fromEntries(k.map((x) => [x, { error: e.message, ms: 0 }])); } };
    const MIDE = { vueltas: `SELECT count(*)::int n FROM (SELECT * FROM public.route_assignments ORDER BY planned_start_at DESC LIMIT 400) x`, paradas: `SELECT count(*)::int n FROM public.route_stops`, reservas: `SELECT count(*)::int n FROM public.reservations`, personas: `SELECT count(*)::int n FROM public.profiles`, turnos: `SELECT count(*)::int n FROM public.shifts` };
const mide = (u, ses) => leeComo(u, ses, MIDE);
    await c.query('BEGIN'); await c.query(`SET LOCAL lock_timeout = '5s'`); const J = jefes[0], cond = await uno(`SELECT profile_id id FROM public.driver_profiles d JOIN public.profiles p ON p.id=d.profile_id WHERE p.organization_id=$1 AND p.deleted_at IS NULL LIMIT 1`, [J.o]);
    const A = '00000000-0000-4000-8000-0000000000a1', B = '00000000-0000-4000-8000-0000000000b2', antes = ya ? null : await mide(J.id, A), cAntes = ya ? null : await mide(cond.id, A);
    await c.query(devolver ? DOWN : UP);
    t(devolver ? 'ya no queda la lista de aparatos' : 'queda la lista de aparatos', (await puesta()) === !devolver);
    if (!devolver && !ya) {
      const pub = (o) => Object.entries(o).map(([k, v]) => `${k} ${v.n ?? v.error} (${v.ms} ms)`).join(' · '), igual = (x, y) => Object.keys(x).every((k) => x[k].n === y[k].n), cant = (o) => Object.values(o).reduce((s, v) => s + v.ms, 0);
      const off = await mide(J.id, A), cOff = await mide(cond.id, A); console.log('  jefe antes   ', pub(antes)); console.log('  jefe apagado ', pub(off)); t('apagado: el jefe lee exactamente lo mismo', igual(antes, off)); t('apagado: el conductor lee exactamente lo mismo', igual(cAntes, cOff));
      await c.query('SAVEPOINT ensayo'); await q(`INSERT INTO public.jefe_aparatos_ajuste VALUES ($1,false,$2)`, [J.o, J.id]);
      const pone = async (u, s) => { await c.query(`SELECT set_config('request.jwt.claims',$1,true), set_config('request.jwt.claim.sub',$2,true)`, [JSON.stringify({ sub: u, role: 'authenticated', session_id: s }), u]); return (await uno(`SELECT public.jefe_aparato_entrar($1,'Ensayo') r`, [s + s])).r; };
      await pone(J.id, A); await q(`UPDATE public.jefe_aparatos SET estado='aprobado' WHERE profile_id=$1`, [J.id]); await c.query(`SELECT set_config('request.jwt.claims','',true), set_config('request.jwt.claim.sub','',true)`); await q(`SELECT public.jefe_aparatos_encender($1,true)`, [J.o]); await pone(J.id, B);
      const on = await mide(J.id, A), aj = await mide(J.id, B), cOn = await mide(cond.id, A); console.log('  jefe aprobado', pub(on)); console.log('  aparato ajeno', pub(aj));
      t('encendido: el aprobado lee lo mismo', igual(antes, on)); t('encendido: el aparato ajeno no lee nada', Object.values(aj).every((x) => !x.n)); t('encendido: el conductor lee lo mismo', igual(cAntes, cOn));
      t(`no se pone lento (jefe ${cant(antes)} → ${cant(on)} ms; conductor ${cant(cAntes)} → ${cant(cOn)} ms)`, cant(on) < cant(antes) * 1.35 + 25);
      await c.query('ROLLBACK TO SAVEPOINT ensayo'); t('después del ensayo queda sin candado', (await uno(`SELECT count(*)::int n FROM public.jefe_aparatos_ajuste`)).n === 0);
      if (val('aprueba')) { const p = await uno(`INSERT INTO public.jefe_aparatos_ajuste (organization_id,encendido,aprueba) SELECT organization_id,false,id FROM public.profiles WHERE id=$1 AND role='admin' AND deleted_at IS NULL RETURNING organization_id`, [val('aprueba')]); t('queda dicho quién aprueba, con el candado apagado', !!p); } else if (aplicar) t('falta --aprueba=<perfil>', false);
    }
    const ok = aplicar && !mal; await c.query(ok ? 'COMMIT' : 'ROLLBACK'); console.log(ok ? '  → CONFIRMADO' : '  → deshecho');
  }
} catch (e) { await c.query('ROLLBACK').catch(() => {}); console.error('  ✗', e.message); mal++; }
await c.end(); process.exit(mal ? 1 : 0);
