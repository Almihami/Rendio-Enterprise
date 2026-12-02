// admin-caja-tablero.js — Admin › Caja › Tablero (30-nov-2026)
// =============================================================================
// QUÉ ES. Harold: «me interesa un buen dashboard de los gastos y demás». Una
// pantalla que responde, por mes: cuánto entró, cuánto salió, en qué se fue, qué
// carro cuesta más y cómo va el cobro. Antes eso se armaba a mano en Excel.
//
// DE DÓNDE SALE. Solo de lo que YA quedó registrado, sin crear nada en la base:
//   · Entró  = pagos de mensualidades (billing_payments, por el día del pago).
//   · Salió  = tanqueos (fuel_receipts) + pagos hechos por Caja (payout_requests
//              pagados, por el día en que se pagaron).
//   · Por carro: gasolina, pagos de Caja ligados al carro y kilómetros de los
//     turnos cerrados (closing_km − opening_km).
//   · Delegadas del mes: por el día de la vuelta, pagadas o por pagar.
//   · Cobro: las cuentas de cobro que arrancan en el mes, por su estado.
//
// LO QUE NO CUENTA (y la pantalla lo dice): la nómina de conductores (la app
// tiene las horas, no la tarifa), las deudas y pagos fijos, y lo que se pague por
// fuera de la Caja. Por eso «Diferencia» NO es la utilidad de la empresa.
//
// Lee con los permisos de siempre del jefe (ApiCaja.dashboardRows). Desde el
// 1-dic-2026 el perfil finanzas también la ve, en su pestaña «Resumen»
// (finanzas.js la trae a su pantalla y lee con finanzas_dashboard_rows, 0191).
// Solo se registra con el interruptor CAJA.
// Contrato: window.renderCajaTablero().
// =============================================================================
(function () {
  'use strict';
  const A = () => window.ApiCaja;
  if (!A() || typeof A().on !== 'function' || !A().on()) return;

  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sept', 'oct', 'nov', 'dic'];
  const CATS = { fuel: 'Gasolina', delegation: 'Delegadas', repair: 'Arreglos', part: 'Repuestos', advance: 'Adelantos', refund: 'Reembolsos', other: 'Otros pagos' };
  const ATRAS = 24;                       // hasta cuántos meses atrás se puede mirar

  const st = { mes: '', data: undefined, err: '', cargando: false, req: 0, tabla: false, muestra: false };
  const root = () => document.getElementById('caja-tablero-ui');
  const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const money = (n) => A().money(n);
  const mesHoy = () => A().todayISO().slice(0, 7);
  const sumarMes = (ym, n) => { const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1 + n, 1)); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'); };
  const ultimoDia = (ym) => ym + '-' + String(new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5), 0)).getUTCDate()).padStart(2, '0');
  const soloMes = (ym) => MESES[+ym.slice(5) - 1];
  const nombre = (ym) => soloMes(ym) + ' ' + ym.slice(0, 4);
  const corto = (ym) => CORTO[+ym.slice(5) - 1];
  const pl = (n, uno, varios) => n + ' ' + (n === 1 ? uno : varios);
  const dias = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
  // Cifra corta para ejes y titulares: 41,2 M · 850 mil · 0
  function breve(n, sinPeso) {
    const a = Math.abs(n || 0); const signo = n < 0 ? '− ' : '';
    const v = a >= 1e6 ? (a / 1e6).toFixed(1).replace('.', ',').replace(/,0$/, '') + ' M' : a >= 1000 ? Math.round(a / 1000) + ' mil' : String(Math.round(a));
    return signo + (sinPeso ? '' : '$ ') + v;
  }
  // Titular: completo hasta un millón, corto de ahí en adelante (el completo va en el title).
  const titular = (n) => (Math.abs(n) >= 1e6 ? breve(n) : (n < 0 ? '− ' : '') + money(Math.abs(n)));
  const techo = (n) => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, n)))); return [1, 2, 2.5, 5, 10].map((f) => f * p).find((x) => n <= x); };
  const pct = (v, max) => (max > 0 && v > 0 ? Math.max(1.2, Math.round((v / max) * 1000) / 10) : 0);

  // ── De las filas crudas a lo que se pinta (función pura: se prueba sola) ────
  function armar(rows, ym, check, hoy) {
    const ant = sumarMes(ym, -1);
    const enMes = (lista, campo, m) => lista.filter((r) => String(r[campo] || '').slice(0, 7) === m);
    const suma = (lista) => lista.reduce((s, r) => s + (r.amount || 0), 0);
    const trend = [];
    for (let i = 5; i >= 0; i--) {
      const m = sumarMes(ym, -i);
      trend.push({ m, in: suma(enMes(rows.payments, 'day', m)), out: suma(enMes(rows.fuel, 'day', m)) + suma(enMes(rows.paid, 'paidOn', m)) });
    }
    const act = trend[5], prev = trend[4];
    const pagMes = enMes(rows.paid, 'paidOn', ym);

    const cats = [{ key: 'fuel', amount: suma(enMes(rows.fuel, 'day', ym)) }]
      .concat(Object.keys(CATS).filter((k) => k !== 'fuel').map((k) => ({ key: k, amount: suma(pagMes.filter((r) => r.kind === k)) })));
    const byCat = cats.filter((c) => c.amount > 0).sort((a, b) => b.amount - a.amount)
      .map((c) => ({ label: CATS[c.key], amount: c.amount, small: act.out ? Math.round((c.amount / act.out) * 100) + ' %' : '' }));

    // Por carro. Un turno con kilometraje imposible no se suma (y se dice cuántos).
    const carro = new Map(); let sinCarro = 0, raros = 0, sinKm = 0;
    const de = (id) => { if (!carro.has(id)) carro.set(id, { id, fuel: 0, fuelPrev: 0, repairs: 0, km: 0 }); return carro.get(id); };
    enMes(rows.fuel, 'day', ym).forEach((r) => { if (r.vehicle) de(r.vehicle).fuel += r.amount; else sinCarro += r.amount; });
    enMes(rows.fuel, 'day', ant).forEach((r) => { if (r.vehicle) de(r.vehicle).fuelPrev += r.amount; });
    pagMes.forEach((r) => { if (r.vehicle) de(r.vehicle).repairs += r.amount; });
    // Un turno que se cerró solo no trae kilometraje: tampoco suma, y también se dice.
    rows.shifts.forEach((r) => {
      if (!r.vehicle) return;
      if (r.km == null) { sinKm++; return; }
      if (r.km < 0 || r.km > 1500) { raros++; return; }
      de(r.vehicle).km += r.km;
    });
    const veh = new Map(rows.vehicles.map((v) => [v.id, v]));
    const cars = [...carro.values()].filter((c) => c.fuel || c.repairs || c.km).map((c) => {
      const v = veh.get(c.id) || {}; const costo = c.fuel + c.repairs;
      return Object.assign(c, { plate: v.plate || 'Carro retirado', code: v.code || '', retired: !!v.retired, perKm: c.km >= 50 && costo > 0 ? costo / c.km : null });
    }).sort((a, b) => (b.fuel + b.repairs) - (a.fuel + a.repairs));

    // Delegadas del mes, por persona.
    const persona = new Map();
    rows.deleg.forEach((r) => {
      const n = (r.name || '').trim() || 'Sin nombre'; const k = n.toLowerCase();
      const p = persona.get(k) || { name: n, count: 0, amount: 0 }; p.count++; p.amount += r.amount; persona.set(k, p);
    });
    const gente = [...persona.values()].sort((a, b) => b.amount - a.amount);
    const resto = gente.slice(4);
    const sinValor = (check || []).reduce((s, c) => s + Math.max(0, (c.delegated || 0) - (c.requested || 0)), 0);

    // Cobro: lo no pagado se parte en «al día» y «en mora» por su estado.
    const cobro = { paid: 0, pend: 0, mora: 0, total: rows.statements.length, porCobrar: 0 };
    rows.statements.forEach((s) => {
      if (s.status === 'pagado') { cobro.paid++; return; }
      cobro.porCobrar += s.amount;
      if (s.status === 'vencido' || s.status === 'bloqueado') cobro.mora++; else cobro.pend++;
    });

    const viejos = rows.pending.filter((r) => r.requestedDay && dias(r.requestedDay, hoy) > 3).length;
    const efectivo = pagMes.filter((r) => !r.proof);
    const avisos = [];
    if (sinValor) avisos.push(pl(sinValor, 'delegada', 'delegadas') + ' de ' + soloMes(ym) + ' sin valor: no ' + (sinValor === 1 ? 'entra' : 'entran') + ' en estas cuentas hasta que se lo pongan en Por pagar.');
    // Lo pendiente es de HOY, no del mes que se mira: solo se avisa en el mes en curso.
    if (viejos && ym === hoy.slice(0, 7)) avisos.push(pl(viejos, 'pago lleva más de 3 días pedido', 'pagos llevan más de 3 días pedidos') + ' y sin pagar.');
    if (efectivo.length) avisos.push(pl(efectivo.length, 'pago del mes se marcó', 'pagos del mes se marcaron') + ' en efectivo, sin comprobante (' + money(suma(efectivo)) + ').');
    if (cobro.mora) avisos.push(pl(cobro.mora, 'cuenta de cobro', 'cuentas de cobro') + ' de ' + soloMes(ym) + ' en mora.');
    // Mes en curso contra mes completo no se compara: sería injusto.
    if (ym < hoy.slice(0, 7)) cars.forEach((c) => {
      if (c.fuelPrev >= 100000 && c.fuel > c.fuelPrev * 1.2) avisos.push('La gasolina del carro ' + c.plate + ' subió ' + Math.round((c.fuel / c.fuelPrev - 1) * 100) + ' % frente a ' + soloMes(ant) + '.');
    });

    return { ym, ant, enCurso: ym === hoy.slice(0, 7), trend, in: { total: act.in, prev: prev.in, count: enMes(rows.payments, 'day', ym).length },
      out: { total: act.out, prev: prev.out, byCat }, pending: { total: suma(rows.pending), count: rows.pending.length },
      cars, sinCarro, raros, sinKm, cobro, avisos,
      deleg: { count: rows.deleg.length, total: suma(rows.deleg), top: gente.slice(0, 4), sinValor,
        resto: { personas: resto.length, count: resto.reduce((s, p) => s + p.count, 0), amount: suma(resto) } } };
  }

  // ── Vista de muestra (solo en la vista previa sin cuenta de localhost) ──────
  function esMuestra() { try { return String(state.profile.id).indexOf('preview-') === 0; } catch (e) { return false; } }
  function muestra(desde, hasta) {
    let s = 7; const azar = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const hoy = A().todayISO(); const dia = (ym, d) => { const x = ym + '-' + String(d).padStart(2, '0'); return x > hoy ? hoy : x; };
    const gente = ['Félix R.', 'Marta L.', 'Óscar D.', 'Camilo T.', 'Rosa P.', 'Iván G.'];
    const carros = [{ id: 'v1', code: 'C1', plate: 'ABC123' }, { id: 'v2', code: 'C2', plate: 'DEF456' }, { id: 'v3', code: 'C3', plate: 'GHI789' }];
    const r = { payments: [], fuel: [], paid: [], pending: [], deleg: [], shifts: [], statements: [], vehicles: carros };
    const pago = (kind, amount, ym, d, extra) => Object.assign({ kind, kindNote: '', amount, paidOn: dia(ym, d), serviceDate: dia(ym, d), proof: true, vehicle: null, name: '', requestedDay: dia(ym, d) }, extra || {});
    for (let ym = desde, i = 0; ym <= hasta; ym = sumarMes(ym, 1), i++) {
      const ultimo = ym === hasta;
      for (let k = 0; k < 66 + i; k++) r.payments.push({ amount: 90000, day: dia(ym, 1 + Math.floor(azar() * 27)) });
      for (let k = 0; k < 84 + i * 2; k++) r.fuel.push({ amount: 95000 + Math.round(azar() * 40) * 1000, day: dia(ym, 1 + Math.floor(azar() * 27)), vehicle: carros[k % 3].id });
      for (let k = 0; k < 26 + i; k++) {
        const p = pago('delegation', 40000 + (k % 3 === 0 ? 5000 : 0), ym, 1 + Math.floor(azar() * 27), { name: gente[Math.floor(azar() * azar() * 6)], proof: k % 9 !== 0 });
        r.paid.push(p); if (ultimo) r.deleg.push(p);
      }
      r.paid.push(pago('repair', 380000, ym, 9, { vehicle: 'v1', name: 'Taller El Punto' }), pago('repair', 210000, ym, 21, { vehicle: 'v2', name: 'Taller El Punto' }),
        pago('part', 160000, ym, 14, { vehicle: 'v1', name: 'Repuestos La 80' }), pago('advance', 300000, ym, 5, { name: 'Camilo T.' }),
        pago('other', 90000, ym, 17, { kindNote: 'Parqueadero del aeropuerto', name: 'Parqueadero' }));
    }
    r.pending.push(pago('repair', 250000, hasta, 20, { vehicle: 'v3', requestedDay: dia(hasta, 20) }), pago('delegation', 45000, hasta, 27, { name: 'Marta L.' }), pago('delegation', 40000, hasta, 27, { name: 'Félix R.' }), pago('other', 18000, hasta, 26));
    r.deleg.push(r.pending[1], r.pending[2]);
    carros.forEach((c, i) => { for (let k = 0; k < 100; k++) r.shifts.push({ vehicle: c.id, km: 30 + Math.floor(azar() * 12) - i * 3 }); });
    for (let k = 0; k < 84; k++) r.statements.push({ status: k < 71 ? 'pagado' : k < 80 ? 'pendiente' : 'vencido', amount: 90000 });
    return r;
  }

  // ── Lectura ────────────────────────────────────────────────────────────────
  function cargar() {
    const req = ++st.req; const ym = st.mes; const desde = sumarMes(ym, -5);
    st.cargando = true; st.muestra = esMuestra(); pintar();
    const lee = st.muestra ? Promise.resolve([muestra(desde, ym), [{ delegated: 2, requested: 1 }]])
      : Promise.all([A().dashboardRows(desde, ym), A().delegationsCheck(ym + '-01', ultimoDia(ym)).catch(() => null)]);
    return lee.then(([rows, check]) => {
      if (req !== st.req) return;
      st.cargando = false; st.err = ''; st.data = rows ? armar(rows, ym, check, A().todayISO()) : null; pintar();
    }).catch((e) => {
      if (req !== st.req) return;
      st.cargando = false; st.err = (e && e.message) || 'No se pudo leer'; pintar();
    });
  }

  // ── Pintar ─────────────────────────────────────────────────────────────────
  function cabecera() {
    const hoy = mesHoy();
    return '<div class="tb-head"><div><h1>Tablero</h1><p>Cuánto entró, cuánto salió y en qué se fue. Sale solo de lo que ya quedó registrado en la app.</p></div>'
      + '<div class="tb-mes"><button type="button" data-tb="prev" aria-label="Mes anterior"' + (st.mes <= sumarMes(hoy, -ATRAS) ? ' disabled' : '') + '>‹</button>'
      + '<b>' + esc(nombre(st.mes)) + '</b>'
      + '<button type="button" data-tb="next" aria-label="Mes siguiente"' + (st.mes >= hoy ? ' disabled' : '') + '>›</button></div></div>';
  }
  // «3 % más que en octubre». En el mes en curso no se compara: va incompleto.
  function nota(act, prev, subeEsBueno, d) {
    if (d.enCurso) return 'en lo que va del mes · ' + soloMes(d.ant) + ' cerró en ' + titular(prev);
    if (!prev) return act ? 'en ' + soloMes(d.ant) + ' no hubo' : 'sin movimientos';
    const p = Math.round((act / prev - 1) * 100);
    if (!p) return 'igual que en ' + soloMes(d.ant);
    return '<i class="' + ((p > 0) === subeEsBueno ? 'bien' : 'mal') + '">' + Math.abs(p) + ' % ' + (p > 0 ? 'más' : 'menos') + '</i> que en ' + soloMes(d.ant);
  }
  const kpi = (titulo, n, texto) => '<div class="tb-kpi"><span>' + titulo + '</span><b title="' + esc((n < 0 ? '− ' : '') + money(Math.abs(n))) + '">' + titular(n) + '</b><em>' + texto + '</em></div>';
  function kpis(d) {
    return '<div class="tb-kpis">'
      + kpi('Entró', d.in.total, nota(d.in.total, d.in.prev, true, d))
      + kpi('Salió', d.out.total, nota(d.out.total, d.out.prev, false, d))
      + kpi('Diferencia', d.in.total - d.out.total, 'sin nómina ni deudas: todavía no se registran')
      + kpi('Por pagar hoy', d.pending.total, d.pending.count ? pl(d.pending.count, 'pago pendiente', 'pagos pendientes') + ' · <button type="button" class="tb-link" data-tb="porpagar">ver</button>' : 'nada pendiente')
      + '</div>';
  }
  function grafica(d) {
    const cab = '<div class="tb-ch"><div><h2>Lo que entra frente a lo que sale</h2><p class="tb-sub">Los últimos seis meses. Toca un mes para abrirlo.</p></div>'
      + '<button type="button" class="tb-link" data-tb="tabla">' + (st.tabla ? 'Ver la gráfica' : 'Ver como tabla') + '</button></div>';
    if (st.tabla) {
      return cab + '<div class="tb-scroll"><table><thead><tr><th>Mes</th><th>Entró</th><th>Salió</th><th>Diferencia</th></tr></thead><tbody>'
        + d.trend.map((t) => '<tr><td><b>' + esc(nombre(t.m)) + '</b></td><td>' + money(t.in) + '</td><td>' + money(t.out) + '</td><td>' + (t.in - t.out < 0 ? '− ' : '') + money(Math.abs(t.in - t.out)) + '</td></tr>').join('')
        + '</tbody></table></div>';
    }
    const max = techo(Math.max(1, ...d.trend.map((t) => Math.max(t.in, t.out))));
    const meses = d.trend.map((t, i) => '<button type="button" class="tb-m' + (t.m === d.ym ? ' sel' : '') + '" data-tb="mes" data-m="' + t.m + '" data-i="' + i + '"'
      + ' aria-label="' + esc(nombre(t.m) + ': entró ' + money(t.in) + ', salió ' + money(t.out)) + '">'
      + '<span class="tb-par"><i class="in" style="height:' + pct(t.in, max) + '%"></i><i class="out" style="height:' + pct(t.out, max) + '%"></i></span>'
      + '<span class="tb-nom">' + corto(t.m) + '</span><span class="tb-dif">' + breve(t.in - t.out, true) + '</span></button>').join('');
    return cab + '<div class="tb-ley"><span><i style="background:var(--tb-in)"></i>Entró</span><span><i style="background:var(--tb-out)"></i>Salió</span><span>Debajo de cada mes, la diferencia</span></div>'
      + '<div class="tb-plot"><div class="tb-eje"><span>' + breve(max, true) + '</span><span>' + breve(max / 2, true) + '</span><span>0</span></div>'
      + '<div class="tb-cols"><div class="tb-lineas"><i></i><i></i><i></i></div><div class="tb-meses">' + meses + '</div></div></div>';
  }
  // Barras ordenadas de mayor a menor, un solo color; el valor va al final del renglón.
  function rank(items) {
    const max = Math.max(1, ...items.map((x) => x.amount));
    return '<div class="tb-rank">' + items.map((x) => '<div class="tb-rk' + (x.gris ? ' gris' : '') + '"><span>' + esc(x.label) + (x.small ? ' <small>· ' + esc(x.small) + '</small>' : '') + '</span><b>' + money(x.amount) + '</b>'
      + '<div><i style="width:' + pct(x.amount, max) + '%"></i></div></div>').join('') + '</div>';
  }
  function gastos(d) {
    return '<h2>En qué se fue</h2><p class="tb-sub">Lo que salió en ' + soloMes(d.ym) + ', de mayor a menor.</p>'
      + (d.out.byCat.length ? rank(d.out.byCat) : '<p class="tb-vacio">Todavía no hay salidas registradas en ' + soloMes(d.ym) + '.</p>');
  }
  function carros(d) {
    // El código interno solo se muestra si dice algo distinto de la placa.
    const bajo = (c) => [c.code && c.code !== c.plate ? c.code : '', c.retired ? 'retirado' : ''].filter(Boolean).join(' · ');
    const fila = (c) => '<tr><td><b>' + esc(c.plate) + '</b>' + (bajo(c) ? '<small>' + esc(bajo(c)) + '</small>' : '') + '</td><td>' + money(c.fuel) + '</td><td>' + (c.repairs ? money(c.repairs) : '—') + '</td><td>'
      + (c.km ? String(Math.round(c.km)).replace(/\B(?=(\d{3})+(?!\d))/g, '.') : '—') + '</td><td>' + (c.perKm == null ? '—' : money(c.perKm)) + '</td></tr>';
    return '<h2>Por carro</h2><p class="tb-sub">Gasolina, pagos de Caja ligados al carro y kilómetros de los turnos cerrados en ' + soloMes(d.ym) + '.</p>'
      + (d.cars.length ? '<div class="tb-scroll"><table><thead><tr><th>Carro</th><th>Gasolina</th><th>Arreglos y otros pagos</th><th>Km</th><th>Por km</th></tr></thead><tbody>'
        + d.cars.map(fila).join('') + (d.sinCarro ? '<tr><td><b>Sin carro</b></td><td>' + money(d.sinCarro) + '</td><td>—</td><td>—</td><td>—</td></tr>' : '') + '</tbody></table></div>'
        + (d.raros || d.sinKm ? '<p class="tb-sub" style="margin:10px 0 0">No se contaron '
          + [d.sinKm ? pl(d.sinKm, 'turno que cerró sin kilometraje', 'turnos que cerraron sin kilometraje') : '', d.raros ? pl(d.raros, 'turno con kilometraje imposible', 'turnos con kilometraje imposible') : ''].filter(Boolean).join(' ni ')
          + ': los kilómetros reales son más y el costo por km, algo menor.</p>' : '')
        : '<p class="tb-vacio">Sin tanqueos ni turnos cerrados en ' + soloMes(d.ym) + '.</p>');
  }
  function delegadas(d) {
    const g = d.deleg;
    const items = g.top.map((p) => ({ label: p.name, small: pl(p.count, 'vuelta', 'vueltas'), amount: p.amount }));
    if (g.resto.personas) items.push({ label: pl(g.resto.personas, 'persona más', 'personas más'), small: pl(g.resto.count, 'vuelta', 'vueltas'), amount: g.resto.amount, gris: true });
    return '<h2>Delegadas</h2><p class="tb-sub">' + (g.count ? pl(g.count, 'vuelta delegada', 'vueltas delegadas') + ' en ' + soloMes(d.ym) + ' · ' + money(g.total) : 'Las de ' + soloMes(d.ym) + ', por persona')
      + (g.sinValor ? ' · ' + (g.sinValor === 1 ? 'falta 1 sin valor' : 'faltan ' + g.sinValor + ' sin valor') : '') + '</p>'
      + (items.length ? rank(items) : '<p class="tb-vacio">Ninguna delegada con valor en ' + soloMes(d.ym) + '.</p>');
  }
  function cobro(d) {
    const c = d.cobro;
    if (!c.total) return '<h2>Cobro a tripulantes</h2><p class="tb-vacio">No hay cuentas de cobro de ' + soloMes(d.ym) + '.</p>';
    const seg = (n, cls) => (n ? '<i class="' + cls + '" style="flex:' + n + '"></i>' : '');
    return '<h2>Cobro a tripulantes</h2><p class="tb-sub">' + pl(c.total, 'cuenta', 'cuentas') + ' de ' + soloMes(d.ym) + ' · ' + money(c.porCobrar) + ' por cobrar</p>'
      + '<div class="tb-seg" role="img" aria-label="' + c.paid + ' pagadas, ' + c.pend + ' pendientes, ' + c.mora + ' en mora">' + seg(c.paid, 'e-paid') + seg(c.pend, 'e-pend') + seg(c.mora, 'e-mora') + '</div>'
      + '<div class="tb-est"><div><i class="e-paid"></i>Pagadas<b>' + c.paid + '</b></div><div><i class="e-pend"></i>Pendientes<b>' + c.pend + '</b></div><div><i class="e-mora"></i>En mora<b>' + c.mora + '</b></div></div>';
  }
  function avisos(d) {
    return '<h2>Para mirar</h2><p class="tb-sub">Lo que la app nota sola.</p>'
      + (d.avisos.length ? '<div class="tb-avisos">' + d.avisos.map((a) => '<div><span>' + esc(a) + '</span></div>').join('') + '</div>' : '<p class="tb-vacio">Nada raro en ' + soloMes(d.ym) + '.</p>')
      + '<p class="tb-falta" style="margin-top:16px"><b>Lo que este tablero todavía no cuenta:</b> la nómina de conductores (la app tiene las horas, falta la tarifa), las deudas y pagos fijos, y lo que se pague por fuera de la Caja. Por eso «Diferencia» no es la utilidad de la empresa. Los meses de antes de usar el cobro y la Caja en la app salen incompletos.</p>';
  }
  function pintar() {
    const el = root(); if (!el) return;
    const d = st.data; let cuerpo;
    if (st.err) cuerpo = '<div class="tb-card"><p class="tb-vacio">No se pudo leer el tablero: ' + esc(st.err) + '</p><button type="button" class="tb-link" data-tb="retry">Intentar de nuevo</button></div>';
    else if (d === undefined) cuerpo = '<div class="tb-card"><p class="tb-vacio">Cargando…</p></div>';
    else if (d === null) cuerpo = '<div class="tb-card"><p class="tb-vacio">Tu sesión se cerró. Vuelve a entrar para ver el tablero.</p></div>';
    else {
      cuerpo = (st.muestra ? '<div class="tb-muestra">Vista de muestra: estos números no son reales.</div>' : '') + kpis(d)
        + '<div class="tb-grid"><div class="tb-card">' + grafica(d) + '</div><div class="tb-card">' + gastos(d) + '</div></div>'
        + '<div class="tb-grid"><div class="tb-card">' + carros(d) + '</div><div class="tb-card">' + delegadas(d) + '</div></div>'
        + '<div class="tb-grid"><div class="tb-card">' + avisos(d) + '</div><div class="tb-card">' + cobro(d) + '</div></div>';
    }
    // Al cambiar de mes se deja lo anterior, atenuado, hasta que llegue lo nuevo: no salta.
    el.innerHTML = '<div class="tb-wrap">' + cabecera() + '<div' + (st.cargando && d ? ' style="opacity:.45"' : '') + '>' + cuerpo + '</div></div>';
  }

  // ── Eventos ────────────────────────────────────────────────────────────────
  function irA(ym) { const hoy = mesHoy(); if (ym > hoy || ym < sumarMes(hoy, -ATRAS) || ym === st.mes) return; st.mes = ym; cargar(); }
  function alClic(ev) {
    const b = ev.target.closest('[data-tb]'); if (!b || b.disabled) return;
    const a = b.getAttribute('data-tb');
    if (a === 'prev') irA(sumarMes(st.mes, -1));
    else if (a === 'next') irA(sumarMes(st.mes, 1));
    else if (a === 'mes') irA(b.getAttribute('data-m'));
    else if (a === 'tabla') { st.tabla = !st.tabla; pintar(); }
    else if (a === 'retry') cargar();
    else if (a === 'porpagar') {
      // Dentro de la app de finanzas, «ver» es su pestaña «Por pagar».
      if (window.Finanzas && typeof window.Finanzas.ir === 'function' && window.Finanzas.ir('pend')) return;
      if (typeof setTab === 'function') setTab('caja');
    }
  }
  // El detalle de un mes sale al pasar el cursor o al llegar con el teclado.
  function verDetalle(ev) {
    const b = ev.target.closest && ev.target.closest('.tb-m'); const el = root(); if (!el) return;
    const viejo = el.querySelector('.tb-tip'); if (viejo) viejo.remove();
    if (!b || !st.data) return;
    const t = st.data.trend[+b.getAttribute('data-i')]; const zona = el.querySelector('.tb-cols'); if (!t || !zona) return;
    const tip = document.createElement('div'); tip.className = 'tb-tip';
    tip.innerHTML = '<b>' + esc(nombre(t.m)) + '</b><span><i style="background:var(--tb-in)"></i>Entró ' + money(t.in) + '</span><br><span><i style="background:var(--tb-out)"></i>Salió ' + money(t.out) + '</span><br>Diferencia ' + (t.in - t.out < 0 ? '− ' : '') + money(Math.abs(t.in - t.out));
    zona.appendChild(tip);
    const medio = b.offsetLeft + b.offsetWidth / 2; const mitad = tip.offsetWidth / 2;
    tip.style.left = Math.max(mitad, Math.min(zona.offsetWidth - mitad, medio)) + 'px';
  }
  function quitarDetalle() { const el = root(); const t = el && el.querySelector('.tb-tip'); if (t) t.remove(); }
  let ligado = false;
  function ligar() {
    const el = root(); if (!el || ligado) return; ligado = true;
    el.addEventListener('click', alClic);
    el.addEventListener('mouseover', verDetalle);
    el.addEventListener('focusin', verDetalle);
    el.addEventListener('mouseleave', quitarDetalle);
    el.addEventListener('focusout', quitarDetalle);
  }

  window.renderCajaTablero = function () {
    if (!st.mes) st.mes = mesHoy();
    ligar();
    return cargar();
  };
  window.renderCajaTablero.armar = armar;   // para probar las cuentas sin pantalla
})();
