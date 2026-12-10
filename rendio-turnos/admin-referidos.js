// admin-referidos.js — Referidos por escalera del jefe (mig 0190, 1-dic-2026).
//
// Pinta #referidos-ui dentro de <section data-panel="referidos"> (core.setTab →
// window.renderReferidos). Rutas › Equipo › Referidos. Dos vistas:
//   · Referidos: quién invitó a quién y en qué va cada uno (falta su primer
//     pago · disponible · en uso · gastado). Aquí se registra a mano a quien
//     llegó por WhatsApp sin escribir el código, se quita uno mal registrado y
//     se sacan los referidos de una cuenta de cobro (p. ej. para ponerle el
//     premio del sorteo, que no se suma).
//   · Programa: el interruptor (nace APAGADO) y la escalera: el % de la
//     mensualidad que se descuenta por usar 1, 2, 3… referidos juntos.
//
// Todo pasa por window.ApiReferidos (0190). Sin 0190 las lecturas devuelven
// null y la pantalla lo dice: nunca un referido inventado. El descuento lo
// calcula y lo pone la base en la cuenta de cobro; aquí no se hace ninguna
// cuenta de plata.
//
// Mismo aspecto que Rendio Points (admin-puntos.js): las clases pt-* de
// admin-referidos.css son las de admin-puntos.css bajo #referidos-ui.
//
// Contrato: window.renderReferidos().
(function () {
  'use strict';

  const TZ = 'America/Bogota';
  const VIEWS = [['lista', 'Referidos'], ['programa', 'Programa']];
  const FILTERS = [['all', 'Todos'], ['wait', 'Falta su pago'], ['ok', 'Disponibles'], ['using', 'En uso'], ['used', 'Gastados']];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const TAG = {
    wait: ['wait', 'Falta su primer pago'], ok: ['ok', 'Disponible'],
    using: ['soon', 'En uso'], used: ['no', 'Gastado'],
  };

  // data: undefined = cargando · null = no se pudo (o falta 0190) · { enabled, ladder, rows }
  const st = {
    view: 'lista', filter: 'all', q: '', bound: false, req: 0,
    data: undefined, err: '', people: undefined,
    busy: {}, errs: {}, msg: null,
    linking: false, link: { referrer: '', referred: '' },
    confirm: null,          // { kind:'unlink'|'release', id } la acción que espera el segundo toque
    draft: null,            // la escalera mientras se edita (array de textos)
  };

  const AR = () => window.ApiReferidos || null;
  const root = () => document.getElementById('referidos-ui');
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const svg = (id, cls) => '<svg class="icon' + (cls ? ' ' + cls : '') + '"><use href="#' + id + '"/></svg>';
  function fecha(iso) {
    if (!iso) return '';
    try { return new Date(iso).toLocaleDateString('es-CO', { timeZone: TZ, day: 'numeric', month: 'short', year: 'numeric' }); }
    catch (_) { return String(iso); }
  }
  // '2027-01-01' → 'enero' (día de calendario: sin zona horaria).
  function mes(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day || ''));
    return m ? MESES[Number(m[2]) - 1] || '' : '';
  }
  function toastMsg(m) { if (typeof window.toast === 'function') window.toast(m); }
  function why(title, body) {
    // eslint-disable-next-line no-undef
    if (typeof rdWhy === 'function') { try { return rdWhy(title, body); } catch (_) { /* cae al marcado */ } }
    return '<details class="rd-why"><summary aria-expanded="false">' + esc(title) + svg('i-chev', 'details-chevron') + '</summary><div class="rd-why-body">' + body + '</div></details>';
  }
  const errText = (e) => (e && e.message) || 'No se pudo completar';
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const isOn = () => !!(st.data && st.data.enabled === true);
  // 9-dic-2026: solo tres premios. La lista va por posición y un 0 es «sin premio»:
  // [10, 0, 50, 0, 100] = con 1 → 10 %, con 3 → 50 %, con 5 → 100 %.
  const ladder = () => (st.data && Array.isArray(st.data.ladder) && st.data.ladder.length ? st.data.ladder : [10, 0, 50, 0, 100]);
  const tiers = (l) => l.map((p, i) => ({ i: i, n: i + 1, pct: Number(p) || 0 })).filter(t => t.pct > 0);
  const ladderText = (l) => tiers(l).map(t => t.n + ' → ' + t.pct + ' %').join(' · ');
  const tierList = (l) => { const a = tiers(l).map(t => String(t.n)); return a.length > 1 ? a.slice(0, -1).join(', ') + ' o ' + a[a.length - 1] : a.join(''); };

  // ── Carga ──────────────────────────────────────────────────────────────────
  function load() {
    const P = AR();
    const req = ++st.req;
    if (!P) { st.data = null; st.err = ''; paint(); return Promise.resolve(); }
    return Promise.resolve().then(() => P.adminList()).then((d) => {
      if (req !== st.req) return;
      st.data = d || null; st.err = '';
      if (st.data && !st.draft) st.draft = null;
      paint();
    }, (e) => {
      if (req !== st.req) return;
      st.data = null; st.err = errText(e);
      paint();
    });
  }
  // Los tripulantes para «registrar a mano» (el padrón de Tripulantes, sin eliminados).
  function loadPeople() {
    // eslint-disable-next-line no-undef
    const A = typeof Api !== 'undefined' ? Api : window.Api;
    if (!A || typeof A.listAuxiliares !== 'function') { st.people = null; paintBody(); return Promise.resolve(); }
    return Promise.resolve().then(() => A.listAuxiliares()).then((l) => {
      st.people = (l || []).filter(x => x && !x.deleted).map(x => ({ id: x.id, name: x.name || '—' }))
        .sort((a, b) => norm(a.name).localeCompare(norm(b.name)));
      paintBody();
    }, () => { st.people = null; paintBody(); });
  }

  // ── Pintar ─────────────────────────────────────────────────────────────────
  function counts() {
    const c = { all: 0, wait: 0, ok: 0, using: 0, used: 0 };
    ((st.data && st.data.rows) || []).forEach(r => { c.all++; c[r.state] = (c[r.state] || 0) + 1; });
    return c;
  }
  function headHTML() {
    const c = counts();
    const cnt = st.data ? '<span class="sh-ct" id="rf-count">' + esc(c.all) + '</span>' : '';
    const state = st.data === undefined ? ''
      : st.data === null ? '<div class="pt-state none">' + svg('i-info') + '<span>No se pudieron leer los referidos' + (st.err ? ': ' + esc(st.err) : '. Puede faltar la migración 0190.') + '</span></div>'
        : '<div class="pt-state ' + (isOn() ? 'on' : 'off') + '">' + svg(isOn() ? 'i-check' : 'i-zzz') + '<span>'
          + (isOn() ? '<b>Encendido.</b> Los tripulantes ven su código y sus referidos en «Invitar colegas», y pueden usarlos en su próxima cuenta de cobro.'
            : '<b>Apagado.</b> Los tripulantes no ven Invitar (en su Perfil dice «Pronto»), nadie registra códigos y nadie puede usar referidos. Lo que ya esté aplicado en una cuenta se queda.')
          + '</span>' + (isOn() ? '' : '<button class="set-btn ghost sm" data-rf="view" data-v="programa">Encenderlo</button>') + '</div>';
    return '<div class="sh-phead"><div>'
      + '<h1>Referidos ' + cnt + '</h1>'
      + '<p>Cada tripulante tiene un código. Cuando un colega llega por él y <b>paga su primera mensualidad</b>, le queda un referido. Se usan de a ' + esc(tierList(ladder())) + ' y le descuentan la mensualidad del mes siguiente: <b>' + esc(ladderText(ladder())) + '</b>.</p>'
      + why('¿Quién hace la cuenta?', 'La hace la <b>base de datos</b>, no el teléfono. El tripulante escoge en su app cuántos referidos usar; al abrirse su próxima cuenta de cobro el descuento entra solo, con el motivo «Referidos (3) · 50 %». Va <b>solo sobre la mensualidad</b> (no sobre privados ni viajes extra), <b>no se suma</b> con otro descuento de la misma cuenta, y con el 100 % la cuenta queda pagada sola. Cuando esa cuenta se paga, esos referidos quedan gastados. Los que no use se le quedan guardados y no se vencen.')
      + '</div><button class="set-btn ghost" data-rf="refresh">' + svg('i-refresh') + 'Refrescar</button></div>'
      + state
      + '<div class="pt-tabs" role="tablist">' + VIEWS.map(([k, l]) => '<button role="tab" data-rf="view" data-v="' + k + '"' + (st.view === k ? ' class="on" aria-selected="true"' : ' aria-selected="false"') + '>' + esc(l) + '</button>').join('') + '</div>';
  }
  function emptyHTML(title, sub, retry) {
    return '<div class="pt-empty"><b>' + esc(title) + '</b>' + (sub ? '<span>' + esc(sub) + '</span>' : '')
      + (retry ? '<button class="set-btn ghost" data-rf="refresh">' + svg('i-refresh') + 'Reintentar</button>' : '') + '</div>';
  }
  const loadingHTML = () => '<div class="pt-empty"><span>Cargando…</span></div>';

  function linkHTML() {
    if (!st.linking) {
      return '<div class="pt-acts rf-top"><button class="set-btn ghost" data-rf="link-open">' + svg('i-plus') + 'Registrar un referido a mano</button></div>';
    }
    const ppl = st.people;
    const opts = (sel) => '<option value="">Elige…</option>' + (ppl || []).map(p => '<option value="' + esc(p.id) + '"' + (sel === p.id ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('');
    const busy = !!st.busy.link;
    const err = st.errs.link ? '<div class="pt-err">' + esc(st.errs.link) + '</div>' : '';
    return '<div class="pt-card rf-link"><h3>Registrar un referido a mano</h3>'
      + '<p class="pt-hint">' + svg('i-info') + 'Para quien llegó de parte de un tripulante (por WhatsApp, por ejemplo) y no escribió el código al registrarse. Si el invitado ya pagó una mensualidad, el referido queda disponible de una vez.</p>'
      + (ppl === undefined ? '<p class="pt-hint">Cargando los tripulantes…</p>'
        : ppl === null ? '<div class="pt-err">No se pudo cargar la lista de tripulantes.</div>'
          : '<div class="pt-grid">'
            + '<label class="pt-field"><span>Quién invitó</span><select data-rf-f="referrer">' + opts(st.link.referrer) + '</select></label>'
            + '<label class="pt-field"><span>A quién invitó (el nuevo)</span><select data-rf-f="referred">' + opts(st.link.referred) + '</select></label>'
            + '</div>')
      + err
      + '<div class="pt-acts"><button class="set-btn ghost" data-rf="link-cancel">Volver</button>'
      + '<button class="set-btn" data-rf="link-go"' + (busy || !ppl ? ' disabled' : '') + '>' + svg('i-check') + (busy ? 'Guardando…' : 'Registrar') + '</button></div>'
      + '</div>';
  }
  function rowCard(r) {
    const tg = TAG[r.state] || TAG.wait;
    const m = mes(r.period);
    const busy = !!st.busy['row:' + r.id];
    const err = st.errs['row:' + r.id] ? '<div class="pt-err">' + esc(st.errs['row:' + r.id]) + '</div>' : '';
    const conf = st.confirm && st.confirm.id === r.id ? st.confirm.kind : '';
    let acts = '';
    if (conf === 'unlink') {
      acts = '<p class="pt-note"><b>¿Quitar este referido?</b> ' + esc(r.referrerName) + ' deja de tenerlo. Sirve para corregir uno mal registrado.</p>'
        + '<div class="pt-acts"><button class="set-btn ghost" data-rf="confirm-cancel">Volver</button>'
        + '<button class="set-btn danger" data-rf="unlink-go" data-id="' + esc(r.id) + '"' + (busy ? ' disabled' : '') + '>' + svg('i-x') + (busy ? 'Quitando…' : 'Quitar el referido') + '</button></div>';
    } else if (conf === 'release') {
      const n = sameStatement(r).length;
      acts = '<p class="pt-note"><b>¿Sacar los referidos de la cuenta' + (m ? ' de ' + esc(m) : '') + '?</b> Sale' + (n === 1 ? ' el referido' : 'n los ' + n + ' referidos') + ' que '
        + esc(r.referrerName) + ' puso en esa cuenta: la cuenta vuelve a su valor completo y a ' + (n === 1 ? 'él le queda' : 'le quedan') + ' disponible' + (n === 1 ? '' : 's') + ' otra vez. Si se había saldado sola en $0, se reabre.</p>'
        + '<div class="pt-acts"><button class="set-btn ghost" data-rf="confirm-cancel">Volver</button>'
        + '<button class="set-btn danger" data-rf="release-go" data-id="' + esc(r.id) + '"' + (busy ? ' disabled' : '') + '>' + svg('i-x') + (busy ? 'Sacando…' : 'Sacar de la cuenta') + '</button></div>';
    } else {
      const b = [];
      if (r.statementId && typeof window.renderCobro === 'function') b.push('<button class="set-btn ghost" data-rf="goto-cobro" data-aux="' + esc(r.referrerAux) + '">' + svg('i-doc') + 'Ver su cuenta de cobro</button>');
      if (r.state === 'using' && r.statementId) b.push('<button class="set-btn ghost" data-rf="release-open" data-id="' + esc(r.id) + '">' + svg('i-x') + 'Sacar de la cuenta</button>');
      if (r.state === 'wait' || r.state === 'ok') b.push('<button class="set-btn ghost" data-rf="unlink-open" data-id="' + esc(r.id) + '">' + svg('i-x') + 'Quitar</button>');
      acts = b.length ? '<div class="pt-acts">' + b.join('') + '</div>' : '';
    }
    const donde = r.state === 'used' ? 'Cuenta de ' + (m || '—') + (r.pct ? ' · ' + r.pct + ' %' : '')
      : r.state === 'using' ? (r.statementId ? 'Cuenta de ' + (m || '—') + (r.pct ? ' · ' + r.pct + ' %' : '') : 'Espera a que abra su próxima cuenta')
        : '';
    return '<div class="pt-card red ' + (r.state === 'wait' ? 'wait' : r.state === 'used' ? 'no' : 'ok') + '">'
      + '<div class="pt-top"><div><b>' + esc(r.referredName) + '</b><span>Invitado por ' + esc(r.referrerName) + (r.code ? ' · código ' + esc(r.code) : '') + (r.byHand ? ' · registrado a mano' : '') + '</span></div>'
      + '<span class="pt-tag ' + tg[0] + '">' + tg[1] + '</span></div>'
      + '<div class="pt-meta">'
      + '<span><b>Se registró</b>' + esc(fecha(r.claimedAt) || '—') + '</span>'
      + '<span><b>Pagó su primera mensualidad</b>' + esc(r.qualifiedAt ? fecha(r.qualifiedAt) : 'Todavía no') + '</span>'
      + (donde ? '<span><b>' + (r.state === 'used' ? 'Se gastó en' : 'En uso en') + '</b>' + esc(donde) + '</span>' : '')
      + '</div>' + acts + err + '</div>';
  }
  const sameStatement = (r) => ((st.data && st.data.rows) || []).filter(x => x.statementId && x.statementId === r.statementId && x.state === 'using');
  function listaHTML() {
    if (st.data === undefined) return loadingHTML();
    if (st.data === null) return emptyHTML('No se pudieron leer los referidos', st.err || 'Puede faltar la migración 0190.', true);
    const c = counts();
    const filt = '<div class="pt-filter rf-filter">'
      + FILTERS.map(([k, l]) => '<button data-rf="filter" data-v="' + k + '"' + (st.filter === k ? ' class="on"' : '') + '>' + l + (c[k] ? ' <i>' + c[k] + '</i>' : '') + '</button>').join('') + '</div>';
    const q = norm(st.q);
    const list = st.data.rows.filter(r => (st.filter === 'all' || r.state === st.filter)
      && (!q || norm(r.referrerName).includes(q) || norm(r.referredName).includes(q) || norm(r.code).includes(q)));
    const search = '<div class="pt-search">' + svg('i-search') + '<input type="search" data-rf-f="q" placeholder="Buscar por quién invitó, por el invitado o por el código" value="' + esc(st.q) + '"></div>';
    return linkHTML() + filt + search
      + (list.length ? list.map(rowCard).join('')
        : emptyHTML(st.data.rows.length ? 'Ninguno coincide' : 'Todavía no hay referidos',
          st.data.rows.length ? '' : (isOn() ? 'Cuando un colega se registre con el código de un tripulante, aparece aquí.' : 'El programa está apagado: enciéndelo en «Programa».')));
  }
  function programaHTML() {
    if (st.data === undefined) return loadingHTML();
    if (st.data === null) return emptyHTML('No se pudo leer el programa', st.err || 'Puede faltar la migración 0190.', true);
    const base = ladder();
    const l = st.draft || base.map(String);
    const busy = !!st.busy.settings;
    const m = st.msg ? '<span class="pt-msg ' + (st.msg.ok ? 'ok' : 'bad') + '">' + esc(st.msg.t) + '</span>' : '';
    return '<div class="pt-card">'
      + '<label class="pt-switch"><input type="checkbox" data-rf-f="enabled"' + (st.data.enabled ? ' checked' : '') + '><i></i><span><b>Programa encendido</b>'
      + '<small>Apagado, los tripulantes no ven Invitar, nadie registra códigos y nadie puede usar referidos. Lo que ya esté aplicado en una cuenta de cobro se queda como está.</small></span></label>'
      + '</div>'
      + '<div class="pt-card"><h3>Los premios</h3>'
      // El texto va en UN span: .pt-hint es flex y una negrilla suelta partiría la frase en columnas.
      + '<p class="pt-hint">' + svg('i-info') + '<span>Qué porcentaje de la mensualidad se descuenta por usar ' + esc(tierList(base)) + ' referidos <b>juntos</b> en una misma cuenta de cobro. Con otra cantidad el tripulante usa el premio que le alcanza y los demás le quedan guardados. Un premio no puede dar menos que el anterior. Con el último en 100 % esa cuenta queda pagada sola.</span></p>'
      + '<div class="pt-grid rf-ladder">'
      + l.map((v, i) => (Number(base[i]) > 0 ? '<label class="pt-field"><span>Con ' + (i + 1) + (i === 0 ? ' referido' : ' referidos') + '</span>'
        + '<span class="pt-in"><input type="number" inputmode="numeric" min="1" max="100" step="1" data-rf-f="step" data-i="' + i + '" value="' + esc(v) + '"><em>%</em></span></label>' : '')).join('')
      + '</div>'
      + '<p class="pt-hint">' + svg('i-info') + 'Cambiar los premios no mueve las cuentas que ya tienen referidos aplicados; vale para lo que se use de aquí en adelante.</p>'
      + '</div>'
      + '<div class="pt-save"><button class="set-btn" data-rf="save-settings"' + (busy ? ' disabled' : '') + '>' + svg('i-save') + (busy ? 'Guardando…' : 'Guardar') + '</button>' + m + '</div>';
  }
  function bodyHTML() {
    if (!AR()) return emptyHTML('Referidos no está cargado', 'Falta api-referidos.js en esta versión de la app.');
    return st.view === 'programa' ? programaHTML() : listaHTML();
  }
  function paint() {
    const r = root(); if (!r) return;
    const focus = document.activeElement && r.contains(document.activeElement) ? document.activeElement.getAttribute('data-rf-f') : null;
    r.innerHTML = '<div class="pt-wrap">' + headHTML() + '<div id="rf-body">' + bodyHTML() + '</div></div>';
    if (focus === 'q') { const i = r.querySelector('[data-rf-f="q"]'); if (i) { i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (_) { /* */ } } }
  }
  function paintBody() {
    const b = document.getElementById('rf-body');
    if (!b) { paint(); return; }
    const r = root();
    const focus = document.activeElement && r && r.contains(document.activeElement) ? document.activeElement.getAttribute('data-rf-f') : null;
    b.innerHTML = bodyHTML();
    if (focus === 'q') { const i = r.querySelector('[data-rf-f="q"]'); if (i) { i.focus(); try { i.setSelectionRange(i.value.length, i.value.length); } catch (_) { /* */ } } }
  }

  // ── Acciones ───────────────────────────────────────────────────────────────
  const rowOf = (id) => ((st.data && st.data.rows) || []).find(r => r.id === id) || null;
  async function saveSettings() {
    const P = AR(); const r = root();
    if (!P || !r || st.busy.settings) return;
    const on = !!(r.querySelector('[data-rf-f="enabled"]') || {}).checked;
    // Solo se editan los premios; las cantidades sin premio siguen en 0.
    const steps = ladder().map(() => 0);
    let bad = false;
    r.querySelectorAll('[data-rf-f="step"]').forEach(i => {
      const v = Number(String(i.value).trim());
      if (!Number.isInteger(v) || v < 1 || v > 100) bad = true;
      steps[Number(i.getAttribute('data-i'))] = v;
    });
    if (bad) { st.msg = { ok: false, t: 'Cada premio va de 1 a 100 %' }; paintBody(); return; }
    st.busy.settings = true; st.msg = null; paintBody();
    try {
      st.data = await P.adminSave({ enabled: on, ladder: steps });
      st.draft = null;
      st.msg = { ok: true, t: 'Guardado' };
    } catch (e) { st.msg = { ok: false, t: errText(e) }; }
    st.busy.settings = false;
    paint();
  }
  async function linkGo() {
    const P = AR();
    if (!P || st.busy.link) return;
    const a = st.link.referrer, b = st.link.referred;
    if (!a || !b) { st.errs.link = 'Elige quién invitó y a quién.'; paintBody(); return; }
    if (a === b) { st.errs.link = 'Una persona no se puede invitar a sí misma.'; paintBody(); return; }
    st.busy.link = true; st.errs.link = ''; paintBody();
    try {
      const res = await P.adminLink(b, a);
      st.linking = false; st.link = { referrer: '', referred: '' };
      toastMsg(res.qualified ? 'Registrado: ya quedó disponible' : 'Registrado: cuenta cuando pague su primera mensualidad');
      st.busy.link = false;
      await load();
      return;
    } catch (e) { st.errs.link = errText(e); }
    st.busy.link = false;
    paintBody();
  }
  async function rowAct(id, fn, okMsg) {
    const r = rowOf(id);
    if (!r || st.busy['row:' + id]) return;
    st.busy['row:' + id] = true; st.errs['row:' + id] = ''; paintBody();
    try {
      await fn(r);
      st.confirm = null;
      toastMsg(okMsg);
      st.busy['row:' + id] = false;
      await load();
      return;
    } catch (e) { st.errs['row:' + id] = errText(e); }
    st.busy['row:' + id] = false;
    paintBody();
  }
  function onClick(e) {
    const b = e.target.closest('[data-rf]');
    if (!b || b.disabled) return;
    const a = b.getAttribute('data-rf');
    const id = b.getAttribute('data-id');
    const P = AR();
    if (a === 'view') { st.view = b.getAttribute('data-v') || 'lista'; st.msg = null; st.confirm = null; paint(); }
    else if (a === 'refresh') { st.data = undefined; st.err = ''; paint(); load(); }
    else if (a === 'filter') { st.filter = b.getAttribute('data-v') || 'all'; st.confirm = null; paintBody(); }
    else if (a === 'link-open') { st.linking = true; st.errs.link = ''; paintBody(); if (st.people === undefined || st.people === null) { st.people = undefined; loadPeople(); } }
    else if (a === 'link-cancel') { st.linking = false; st.errs.link = ''; paintBody(); }
    else if (a === 'link-go') linkGo();
    else if (a === 'unlink-open') { st.confirm = { kind: 'unlink', id: id }; paintBody(); }
    else if (a === 'release-open') { st.confirm = { kind: 'release', id: id }; paintBody(); }
    else if (a === 'confirm-cancel') { st.confirm = null; paintBody(); }
    else if (a === 'unlink-go' && P) rowAct(id, (r) => P.adminUnlink(r.referredAux), 'Referido quitado');
    else if (a === 'release-go' && P) rowAct(id, (r) => P.adminRelease(r.statementId), 'Referidos fuera de la cuenta: quedaron disponibles');
    else if (a === 'save-settings') saveSettings();
    else if (a === 'goto-cobro') {
      const aux = b.getAttribute('data-aux');
      try { if (aux) location.hash = '#/cobro?aux=' + encodeURIComponent(aux); else if (typeof window.setTab === 'function') window.setTab('cobro'); }
      catch (_) { if (typeof window.setTab === 'function') window.setTab('cobro'); }
    }
  }
  function onInput(e) {
    const f = e.target && e.target.getAttribute ? e.target.getAttribute('data-rf-f') : null;
    if (!f) return;
    if (f === 'q') { st.q = e.target.value || ''; paintBody(); }
    else if (f === 'referrer' || f === 'referred') { st.link[f] = e.target.value || ''; }
    else if (f === 'step') {
      const r = root();
      const d = ladder().map(String);
      r.querySelectorAll('[data-rf-f="step"]').forEach(i => { d[Number(i.getAttribute('data-i'))] = i.value; });
      st.draft = d;
    }
  }
  function bind() {
    const r = root();
    if (!r || st.bound) return;
    st.bound = true;
    r.addEventListener('click', onClick);
    r.addEventListener('input', onInput);
    r.addEventListener('change', onInput);
  }

  function renderReferidos() {
    bind();
    paint();
    load();
  }
  window.renderReferidos = renderReferidos;
  // Para pruebas.
  window.renderReferidos._st = () => st;
})();
