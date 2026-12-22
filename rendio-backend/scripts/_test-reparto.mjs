// Pruebas del motor de reparto en vivo (rendio-turnos/reparto-motor.js).
//   node scripts/_test-reparto.mjs
// Incluye el caso real del 22-dic-2026 (sin nombres): dos personas esperaron 35 min
// en JMC porque la llegada quedó con el conductor que venía con una salida, y el
// que llegaba primero tenía una salida más tarde que nadie le quitó.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const req = createRequire(import.meta.url);
const R = req(new URL('../../rendio-turnos/reparto-motor.js', import.meta.url).pathname);
let ok = 0, mal = 0;
const t = (n, c, extra) => { if (c) ok++; else { mal++; console.log('✗', n, extra === undefined ? '' : JSON.stringify(extra)); } };

// Mapa de juguete: JMC en el origen; 0,01° ≈ 1,1 km ≈ 3,3 min (km × 1,4 a 30 km/h × 1,05).
const JMC = { lat: 6.17, lng: -75.43 };
const pt = (dLat, dLng) => ({ lat: JMC.lat + dLat, lng: JMC.lng + (dLng || 0) });
const AHORA = Date.parse('2026-12-22T10:40:00Z');          // 5:40 a. m. en Bogotá
const en = (min) => new Date(AHORA + min * 60000).toISOString();
const air = Object.assign({ air: true }, JMC);
let n = 0;
const sal = (o) => Object.assign({ ra: 's' + (++n), tipo: 'sal', estado: 'pendiente', pool: false, jefe: true, pax: 1, ini: pt(0.05), fin: air, dur: 20, jmc_ini: 18, fin_jmc: 0 }, o);
const lle = (o) => Object.assign({ ra: 'l' + (++n), tipo: 'lle', estado: 'pendiente', pool: true, jefe: true, pax: 1, ini: air, fin: pt(0.05), dur: 22, jmc_ini: 0, fin_jmc: 18 }, o);
const cond = (dp, o) => Object.assign({ dp, nombre: 'Conductor ' + dp, corto: dp, turno: true, apoyo: false, cupo: 4 }, o);
const foto = (o) => Object.assign({ ahora: new Date(AHORA).toISOString(), aeropuerto: JMC, cfg: {}, conductores: [], vueltas: [] }, o);
const enJmc = { lat: JMC.lat, lng: JMC.lng, seg: 30, air: true };

// ── 1. Lo básico ──────────────────────────────────────────────────────────────
let p = R.planear(foto({ conductores: [cond('A', { gps: enJmc }), cond('B', { gps: Object.assign(pt(0.08), { seg: 30, air: false }) })], vueltas: [lle({ ra: 'L', t0: en(10) })] }));
t('llegada sin conductor: va con el que está en JMC', p.vueltas[0].propuesto === 'A' && p.vueltas[0].plan.espera === 0, p.vueltas[0]);
t('y sale como propuesta de un cambio', p.propuestas.length === 1 && p.propuestas[0].cambios[0].a === 'A' && p.propuestas[0].cubre === 1);
t('el porqué dice que no esperan', /no esperan/.test(p.cambios[0].porque), p.cambios[0].porque);
t('los conductores salen ordenados por quién llega primero a JMC', p.conductores[0].dp === 'A' && p.conductores[0].enJmc && p.conductores[1].jmcMin > 15, p.conductores);

// ── 2. El hueco del reparto viejo: la salida en curso que TERMINA en JMC ──────
p = R.planear(foto({
  conductores: [cond('A'), cond('B', { gps: Object.assign(pt(0.07), { seg: 20, air: false }) })],
  vueltas: [sal({ ra: 'S', dp: 'A', estado: 'curso', t0: en(-15), fin_est: en(4) }), lle({ ra: 'L', t0: en(8) })],
}));
t('gana el que viene con una salida y llega a JMC en 4 min, no el libre que está a 25', p.porRa.get('L').propuesto === 'A' && p.porRa.get('L').plan.espera <= 3, p.porRa.get('L'));
t('su estado dice que lleva la salida y a qué hora llega a JMC', /Lleva la salida/.test(p.conductores.find((c) => c.dp === 'A').texto), p.conductores);

// ── 3. La salida pendiente ya no es un muro: después de ella queda en JMC ─────
p = R.planear(foto({
  conductores: [cond('A', { gps: Object.assign(pt(0.05), { seg: 20, air: false }) }), cond('B', { gps: Object.assign(pt(0.2), { seg: 20, air: false }) })],
  vueltas: [sal({ ra: 'S', dp: 'A', t0: en(3), dur: 20 }), lle({ ra: 'L', t0: en(25) })],
}));
t('salida que arranca en 3 min: al terminar está en JMC y recoge la llegada', p.porRa.get('L').propuesto === 'A' && p.porRa.get('L').plan.espera <= 6, p.porRa.get('L'));

// ── 4. EL CRUCE CUANDO SÍ SALE GRATIS (así se creía que había sido el 22-dic) ──
// A: salida 5:45 (deja en JMC ~6:05) y salida 7:00 lejos (a 38 min de JMC, presentación 8:00).
// B: salida 6:00 de 3 personas (deja en JMC ~6:22) y salida 8:10.
// Llegada de 2 personas en tierra desde las 6:00 (55 min hasta la última casa), sin conductor.
const caso = () => foto({
  conductores: [cond('A', { gps: Object.assign(pt(0.04), { seg: 40, air: false }) }), cond('B', { gps: Object.assign(pt(0.06), { seg: 40, air: false }) })],
  vueltas: [
    sal({ ra: 'A-0545', dp: 'A', t0: en(5), dur: 20, limite: en(45), ini: pt(0.04), jmc_ini: 15 }),
    sal({ ra: 'A-0700', dp: 'A', t0: en(80), dur: 42, limite: en(140), ini: pt(0.02, 0.12), jmc_ini: 38, quien: 'Fabi' }),
    sal({ ra: 'B-0600', dp: 'B', t0: en(20), dur: 22, limite: en(80), pax: 3, ini: pt(0.06), jmc_ini: 20 }),
    sal({ ra: 'B-0810', dp: 'B', t0: en(150), dur: 45, limite: en(200), pax: 2, ini: pt(-0.05), jmc_ini: 20 }),
    lle({ ra: 'L-0600', t0: en(20), dur: 55, pax: 2, fin: pt(0.03, 0.1), fin_jmc: 32, quien: 'Ana, Bea' }),
  ],
});
// Lo que hizo el reparto viejo: no tocar a nadie → la llegada queda con B (el único que «cabe»).
let viejo = R.planear(caso(), { soloSinConductor: true });
t('cruce gratis · sin mover a nadie, la llegada cae en B y esperan más de 25 min', viejo.porRa.get('L-0600').propuesto === 'B' && viejo.porRa.get('L-0600').plan.espera >= 25, viejo.porRa.get('L-0600'));
p = R.planear(caso());
t('cruce gratis · el plan nuevo le da la llegada a A, que llega primero a JMC', p.porRa.get('L-0600').propuesto === 'A', p.porRa.get('L-0600'));
t('cruce gratis · esperan 15 min o menos (no 35)', p.porRa.get('L-0600').plan.espera <= 15, p.porRa.get('L-0600').plan);
t('cruce gratis · y la salida de las 7:00 pasa a B', p.porRa.get('A-0700').propuesto === 'B', p.porRa.get('A-0700'));
t('cruce gratis · B llega a tiempo a esa salida', p.porRa.get('A-0700').plan.tarde === 0 && p.porRa.get('A-0700').plan.tardeJmc === 0, p.porRa.get('A-0700').plan);
t('cruce gratis · las otras dos salidas no se tocan', !p.porRa.get('A-0545').cambia && !p.porRa.get('B-0600').cambia && !p.porRa.get('B-0810').cambia);
t('cruce gratis · es UNA propuesta con los dos cambios juntos', p.propuestas.length === 1 && p.propuestas[0].cambios.length === 2, p.propuestas.map((x) => x.titulo));
t('cruce gratis · el cambio de la salida explica para qué', /Para que A pueda recoger a Ana, Bea/.test(p.cambios.find((c) => c.ra === 'A-0700').porque), p.cambios.map((c) => c.porque));
// El servidor: reparte la llegada sin mover a nadie y manda la propuesta a los jefes.
let d = R.despachar(caso(), { horizonte: 30 });
t('cruce gratis · el servidor asigna la llegada (no la deja sin carro)', d.asignar.length === 1 && d.asignar[0].ra === 'L-0600', d.asignar);
t('cruce gratis · y propone el cambio que ahorra la espera', d.propuestas.length === 1 && d.propuestas[0].ahorra >= 10, d.propuestas.map((x) => [x.titulo, x.ahorra]));
// El conductor A abre su app: ve la llegada y que él llega primero.
let m = R.paraMi(caso(), 'A');
const mL = m.lista.find((x) => x.ra === 'L-0600');
t('cruce gratis · al conductor A le sale la llegada como «tú llegas primero»', mL && mL.primero && mL.espera <= 15, mL);
t('cruce gratis · y le avisa que choca con su salida de las 7:00', mL && mL.choca && mL.choca.ra === 'A-0700', mL && mL.choca);
m = R.paraMi(caso(), 'B');
t('cruce gratis · a B le dice que otro llega antes', m.lista.find((x) => x.ra === 'L-0600').primero === false && m.lista.find((x) => x.ra === 'L-0600').otro.nombre === 'A', m.lista.find((x) => x.ra === 'L-0600'));

// ── 4b. EL 22-DIC CON LOS TIEMPOS REALES (medidos en producción; gente ficticia) ─
// La repetición con los datos de esa mañana mostró que NO había cruce gratis: la salida
// de las 7:00 (lejos, 42 min desde JMC y 44 hasta JMC) llegó 7 min antes de la
// presentación con su conductor de siempre; pasársela al otro la hacía llegar tarde.
// Lo que faltó fue avisar antes y mostrar las opciones con su costo.
const REAL = { lat: 6.1715, lng: -75.427 }, enR = Object.assign({ air: true }, REAL);
const L22 = { olivar: { lat: 6.1634, lng: -75.3747 }, marinilla: { lat: 6.1908, lng: -75.3285 }, carmen: { lat: 6.0837, lng: -75.3341 }, r39: { lat: 6.176, lng: -75.39 }, alegria: { lat: 6.15, lng: -75.38 }, cambulo: { lat: 6.152, lng: -75.376 } };
const real22 = (min) => {
  const e = (m) => new Date(AHORA + m * 60000).toISOString();
  return { ahora: new Date(AHORA + (min || 0) * 60000).toISOString(), aeropuerto: REAL, cfg: { horizonte: 30, esperaMax: 15, trafico: 1.05, factorJmc: 0.8 },
    conductores: [cond('A'), cond('B', { gps: { lat: 6.1542, lng: -75.3889, seg: 10, air: false } })],
    vueltas: [
      sal({ ra: 'A-prev', dp: 'A', estado: 'hecha', t0: e(-75), fin_est: e(-47), dur: 25, ini: L22.olivar, fin: enR, jmc_ini: 22 }),
      sal({ ra: 'S-0545', dp: 'A', t0: e(5), limite: e(45), dur: 15.2, jmc_ini: 14.4, ini: L22.r39, fin: enR, quien: 'Lau' }),
      sal({ ra: 'S-0600', dp: 'B', t0: e(20), limite: e(80), dur: 38.8, jmc_ini: 23.3, ini: L22.olivar, fin: enR, pax: 3, quien: 'Juli, Juan, Tati' }),
      lle({ ra: 'L-0600', t0: e(20), dur: 39.6, fin_jmc: 42.2, ini: enR, fin: L22.marinilla, pax: 2, quien: 'Ana, Bea' }),
      sal({ ra: 'S-0700', dp: 'A', t0: e(80), limite: e(140), dur: 43.6, jmc_ini: 41.8, ini: L22.carmen, fin: enR, quien: 'Fabi' }),
      sal({ ra: 'S-0810', dp: 'B', t0: e(150), limite: e(200), dur: 43.4, jmc_ini: 20.8, ini: L22.alegria, fin: enR, pax: 2, quien: 'Dani, Leo' }),
      lle({ ra: 'L-0821', dp: 'A', pool: true, t0: e(161), dur: 16.3, fin_jmc: 15.1, ini: enR, fin: L22.cambulo, quien: 'Cata' }),
    ] };
};
p = R.planear(real22());
t('22-dic real · la llegada queda con B y esperan más de 30 min (no hay quién llegue antes sin dañar otra)', p.porRa.get('L-0600').propuesto === 'B' && p.porRa.get('L-0600').plan.espera > 30, p.porRa.get('L-0600'));
t('22-dic real · NO se propone quitarle a A la salida de las 7:00', !p.cambios.some((c) => c.ra === 'S-0700'), p.cambios);
t('22-dic real · a su salida de las 5:45, A llega a tiempo aunque no haya GPS (terminó en JMC hace 47 min)', p.porRa.get('S-0545').hoy.tarde === 0, p.porRa.get('S-0545').hoy);
t('22-dic real · el estado dice a dónde va cada uno', /Va por la salida de 5:45/.test(p.conductores.find((c) => c.dp === 'A').texto) && /Va por la salida de 6:00/.test(p.conductores.find((c) => c.dp === 'B').texto), p.conductores.map((c) => c.texto));
const ap22 = p.apuros.find((x) => x.ra === 'L-0600');
t('22-dic real · la llegada sale como «en apuros»: quién llega primero y cuánto esperan', !!ap22 && ap22.nombre === 'B' && /el que llega primero es B, a las 6:4\d — esperarían 4\d min/.test(ap22.texto), ap22);
const op22 = ap22 && ap22.opciones[0];
t('22-dic real · con la otra opción y su costo: con A esperan menos de 12 min…', !!op22 && op22.dp === 'A' && op22.espera <= 12, op22);
t('22-dic real · …pero la salida de las 7:00 llega tarde a presentarse (lo dice con minutos)', !!op22 && op22.danina && op22.efectos.some((ef) => ef.ra === 'S-0700' && ef.tardeJmc > 0) && /la salida de 7:00 \(Fabi\)/.test(op22.texto) && /después de la presentación/.test(op22.texto), op22 && op22.texto);
t('22-dic real · la opción trae qué mover para aplicarla de un toque', !!op22 && op22.cambios.some((c) => c.ra === 'L-0600' && c.a === 'A'), op22 && op22.cambios);
m = R.paraMi(real22(), 'A');
const mA = m.lista.find((x) => x.ra === 'L-0600');
t('22-dic real · al conductor A no le dice «tú llegas primero»: llegaría 6:0x, pero el reparto se la deja a B', mA && !mA.primero && mA.otro && mA.otro.nombre === 'B' && /^6:0\d$/.test(mA.yoHora), mA);
t('22-dic real · y le avisa con qué choca y que esa salida no alcanzaría la presentación', mA && mA.choca && mA.choca.ra === 'S-0700' && mA.choca.tardeJmc > 0, mA && mA.choca);
d = R.despachar(real22(-15));   // 5:25: faltan 35 min, más que el horizonte (30)
t('22-dic real · 35 min antes el servidor YA avisa a los jefes (antes avisaba a los 20)', d.asignar.length === 0 && d.avisos.length === 1 && d.avisos[0].tipo === 'espera_larga' && d.avisos[0].nombre === 'B', d);
t('22-dic real · y el aviso lleva la opción con su costo', /Con A esperan \d+ min/.test(d.avisos[0].detalle) && /presentación/.test(d.avisos[0].detalle), d.avisos[0]);
d = R.despachar(real22());      // 5:40: dentro del horizonte
t('22-dic real · dentro del horizonte la reparte a B (no deja a nadie sin carro)', d.asignar.length === 1 && d.asignar[0].dp === 'B', d.asignar);
t('22-dic real · con «cambios automáticos» tampoco mueve la salida de las 7:00', d.auto.mover.length === 0 && d.auto.asignar.some((x) => x.ra === 'L-0600' && x.dp === 'B'), d.auto);

// ── 5. No se cambia por cambiar ───────────────────────────────────────────────
p = R.planear(foto({
  conductores: [cond('A', { gps: enJmc }), cond('B', { gps: Object.assign(pt(0.006), { seg: 20, air: false }) })],
  vueltas: [lle({ ra: 'L', dp: 'B', pool: false, t0: en(1) })],
}));
t('por 2 min no se le quita la vuelta a quien ya la tiene', !p.vueltas[0].cambia && p.propuestas.length === 0, p.vueltas[0]);
p = R.planear(foto({
  conductores: [cond('A', { gps: enJmc }), cond('B', { gps: Object.assign(pt(0.1), { seg: 20, air: false }) })],
  vueltas: [lle({ ra: 'L', dp: 'B', pool: false, t0: en(1) })],
}));
t('por 30 min sí', p.vueltas[0].propuesto === 'A' && p.propuestas[0].ahorra >= 25, p.propuestas[0]);
t('y dice cuánto esperarían con quien la tiene', /Con B esperarían \d+ min/.test(p.cambios[0].porque), p.cambios[0].porque);

// ── 6. Lo que ya arrancó o está delegado no se mueve ──────────────────────────
p = R.planear(foto({
  conductores: [cond('A', { gps: enJmc }), cond('B')],
  vueltas: [lle({ ra: 'L', dp: 'B', estado: 'curso', t0: en(-5), fin_est: en(15) }), lle({ ra: 'D', delegada: true, t0: en(5) })],
}));
t('en curso y delegada: fuera del reparto', p.vueltas.length === 0 && p.propuestas.length === 0, p.vueltas);

// ── 7. El apoyo solo si ahorra de verdad ──────────────────────────────────────
const conApoyo = (lejos) => foto({
  conductores: [cond('F', { gps: Object.assign(pt(lejos), { seg: 20, air: false }) }), cond('AP', { apoyo: true, turno: false, gps: enJmc })],
  vueltas: [lle({ ra: 'L', t0: en(0) })],
});
t('fijo a 8 min: no sale el apoyo', R.planear(conApoyo(0.024)).vueltas[0].propuesto === 'F', R.planear(conApoyo(0.024)).vueltas[0]);
t('fijo a 30 min: sale el apoyo', R.planear(conApoyo(0.09)).vueltas[0].propuesto === 'AP', R.planear(conApoyo(0.09)).vueltas[0]);

// ── 8. Turnos: al que se le acabó no se le da; el que entra sí cuenta ─────────
p = R.planear(foto({
  conductores: [cond('AM', { gps: enJmc, hasta: en(20) }), cond('PM', { turno: false, desde: en(20) })],
  vueltas: [lle({ ra: 'L', t0: en(50) })],
}));
t('una vuelta después del cambio de turno va al que entra', p.vueltas[0].propuesto === 'PM', p.vueltas[0]);

// ── 9. Sin nadie: queda sin conductor y el servidor avisa ─────────────────────
d = R.despachar(foto({ conductores: [], vueltas: [lle({ ra: 'L', t0: en(10) })] }));
t('nadie en turno: aviso sin carro', d.asignar.length === 0 && d.avisos[0] && d.avisos[0].tipo === 'sin_carro', d);
d = R.despachar(foto({ conductores: [cond('A', { gps: enJmc })], vueltas: [lle({ ra: 'L', t0: en(70) })] }));
t('fuera del horizonte el servidor todavía no reparte', d.asignar.length === 0 && d.avisos.length === 0, d);
d = R.despachar(foto({ conductores: [cond('A', { gps: Object.assign(pt(0.1), { seg: 20, air: false }) })], vueltas: [lle({ ra: 'L', t0: en(0) })] }));
t('espera larga: asigna y avisa', d.asignar.length === 1 && d.avisos.some((a) => a.tipo === 'espera_larga') && d.asignar[0].espera > 15, d);
t('la hora de recogida es cuando llega el carro', d.asignar[0].recoge > d.asignar[0].sale, d.asignar[0]);

// ── 10. Cupo ──────────────────────────────────────────────────────────────────
p = R.planear(foto({ conductores: [cond('A', { gps: enJmc, cupo: 3 }), cond('B', { gps: Object.assign(pt(0.05), { seg: 5, air: false }), cupo: 4 })], vueltas: [lle({ ra: 'L', t0: en(5), pax: 4 })] }));
t('4 personas no van en un carro de 3', p.vueltas[0].propuesto === 'B', p.vueltas[0]);

// ── 11. La copia del servidor es idéntica ─────────────────────────────────────
try {
  const a = readFileSync(new URL('../../rendio-turnos/reparto-motor.js', import.meta.url), 'utf8');
  const b = readFileSync(new URL('../supabase/functions/despacho-llegadas/reparto.js', import.meta.url), 'utf8');
  t('la copia de la Edge Function es idéntica al motor de la app', a === b);
} catch (e) { t('existe la copia del motor en la Edge Function', false, e.message); }

// ── 12. Sin ubicación (el GPS solo marca en vuelta): a lo suyo llega a tiempo ─
p = R.planear(foto({
  conductores: [cond('A')],
  vueltas: [sal({ ra: 'S', dp: 'A', t0: en(5), dur: 20 }), lle({ ra: 'L', t0: en(20), pool: true })],
}));
t('sin GPS, el que ya iba para su salida no se cuenta tarde a ella', p.porRa.get('S').hoy.tarde === 0, p.porRa.get('S').hoy);
t('…y es quien recoge la llegada al dejarla en JMC', p.porRa.get('L').propuesto === 'A' && p.porRa.get('L').plan.espera <= 12, p.porRa.get('L'));
// Una llegada y una salida a la misma hora en el mismo conductor: primero la que menos daña.
p = R.planear(foto({
  conductores: [cond('A', { gps: enJmc })],
  vueltas: [sal({ ra: 'S', dp: 'A', t0: en(20), dur: 22, ini: pt(0.06), jmc_ini: 20 }), lle({ ra: 'L', dp: 'A', pool: false, t0: en(20), dur: 30 })],
}));
t('misma hora: hace primero la salida (a tiempo) y después la llegada', p.porRa.get('S').hoy.tarde === 0 && p.porRa.get('L').hoy.espera > 0, [p.porRa.get('S').hoy, p.porRa.get('L').hoy]);

// Una vuelta con conductor que debió arrancar hace 30 min y nadie marcó: se da por andando.
p = R.planear(foto({
  conductores: [cond('A'), cond('B', { gps: Object.assign(pt(0.2), { seg: 20, air: false }) })],
  vueltas: [sal({ ra: 'S', dp: 'A', t0: en(-30), dur: 25 }), lle({ ra: 'L', t0: en(5), pool: true })],
}));
t('sin marcar hace 30 min: no entra al reparto ni se propone cambiarla', !p.porRa.get('S') && !p.cambios.some((c) => c.ra === 'S'), p.vueltas.map((x) => x.ra));
t('…y su conductor se cuenta en JMC al terminar: recoge la llegada sin espera larga', p.porRa.get('L').propuesto === 'A' && p.porRa.get('L').plan.espera <= 5, p.porRa.get('L'));
t('…y el estado lo dice («sin marcar»)', /sin marcar/.test(p.conductores.find((c) => c.dp === 'A').texto), p.conductores);
p = R.planear(foto({ conductores: [cond('A', { gps: enJmc })], vueltas: [lle({ ra: 'L', t0: en(-30), pool: true })] }));
t('una SIN conductor que salió hace 30 min sigue pendiente (hay gente esperando)', p.porRa.get('L') && p.porRa.get('L').propuesto === 'A', p.vueltas);

// ── 13. El servidor (reparto-servidor.mjs) con una base de mentira ────────────
const { repartirEnVivo } = await import('../supabase/functions/despacho-llegadas/reparto-servidor.mjs');
const baseFalsa = (resp = {}) => { const llamadas = []; return { llamadas, rpc: async (fn, args) => { llamadas.push([fn, args]); return fn in resp ? resp[fn] : { data: fn === 'despacho_asignar' || fn === 'reparto_mover' ? true : 1, error: null }; } }; };
const fotoS = () => Object.assign(caso(), { org: 'ORG', cfg: { horizonte: 30 } });
let db = baseFalsa();
let fila = await repartirEnVivo(db, R, fotoS(), false, false);
t('servidor · avisos: usa reparto_avisar (con quién llega y el detalle), no el aviso viejo', await (async () => {
  const b2 = baseFalsa(); await repartirEnVivo(b2, R, Object.assign(real22(-15), { org: 'ORG' }), false, false);
  const av = b2.llamadas.find((c) => c[0] === 'reparto_avisar');
  return !!av && av[1].p_tipo === 'espera_larga' && av[1].p_quien_llega === 'B' && /Con A esperan/.test(av[1].p_detalle) && !b2.llamadas.some((c) => c[0] === 'despacho_avisar' || c[0] === 'despacho_asignar');
})());
t('servidor · sin «auto»: asigna la llegada y propone el cambio, no mueve a nadie',
  db.llamadas.filter((c) => c[0] === 'despacho_asignar').length === 1 && db.llamadas.filter((c) => c[0] === 'reparto_proponer').length === 1 && !db.llamadas.some((c) => c[0] === 'reparto_mover'), db.llamadas.map((c) => c[0]));
const asg = db.llamadas.find((c) => c[0] === 'despacho_asignar')[1];
t('servidor · la asignación lleva vuelta, conductor y horas en ISO', asg.p_ra === 'L-0600' && !!asg.p_dp && /^\d{4}-\d\d-\d\dT/.test(asg.p_recoge) && /^\d{4}-/.test(asg.p_sale) && Number.isInteger(asg.p_espera), asg);
const prp = db.llamadas.find((c) => c[0] === 'reparto_proponer')[1];
t('servidor · la propuesta va a la organización, con título y porqué', prp.p_org === 'ORG' && prp.p_titulo.length > 5 && /Ahorra \d+ min/.test(prp.p_cuerpo) && prp.p_id.includes('Fabi>B'), prp);
t('servidor · el resumen cuenta lo hecho', fila.motor === 'reparto' && fila.asignadas === 1 && fila.propuestas_avisadas === 1 && fila.movidas === 0 && fila.errores.length === 0 && fila.en_espera === 1, fila);
db = baseFalsa();
fila = await repartirEnVivo(db, R, fotoS(), true, false);
const orden = db.llamadas.map((c) => c[0]);
t('servidor · con «auto»: primero mueve la salida de las 7:00 a B y luego le da la llegada a A; no propone',
  orden.indexOf('reparto_mover') === 0 && orden.includes('despacho_asignar') && !orden.includes('reparto_proponer')
  && db.llamadas[0][1].p_ra === 'A-0700' && db.llamadas[0][1].p_dp === 'B' && db.llamadas.find((c) => c[0] === 'despacho_asignar')[1].p_dp === 'A', db.llamadas);
t('servidor · el cambio automático lleva su porqué', (db.llamadas[0][1].p_porque || '').length > 10, db.llamadas[0][1]);
db = baseFalsa();
fila = await repartirEnVivo(db, R, fotoS(), false, true);
t('servidor · en seco no llama nada y devuelve lo que haría', db.llamadas.length === 0 && fila.asignar.length === 1 && fila.proponer.length === 1 && fila.mover.length === 0, fila);
db = baseFalsa({ despacho_asignar: { data: null, error: { message: 'se cayó' } } });
fila = await repartirEnVivo(db, R, fotoS(), false, false);
t('servidor · un error de la base queda en el resumen y no frena lo demás', fila.errores.includes('se cayó') && fila.asignadas === 0 && db.llamadas.some((c) => c[0] === 'reparto_proponer'), fila);

console.log(mal ? `\n${mal} fallaron, ${ok} bien` : `✓ ${ok} comprobaciones del reparto en vivo`);
process.exit(mal ? 1 : 0);
