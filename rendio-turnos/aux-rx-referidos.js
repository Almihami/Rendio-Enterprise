// aux-rx-referidos.js — Referidos en la app del tripulante (1-dic-2026, mig 0190).
//
// 9-dic-2026, los jefes: solo tres premios, con 1, con 3 o con 5 referidos (10 % ·
// 50 % · 100 % del mes siguiente). Siguen siendo acumulables y el tripulante decide
// cuándo usarlos: quien tiene 2 usa 1 y guarda el otro (o espera el tercero); quien
// tiene 4 usa 3 y guarda 1. Harold, el 1-dic: «es importante mantener el UX/UI hecho».
//
// POR ESO NO HAY DISEÑO NUEVO. La pantalla es la «Invitar colegas» del diseñador
// (RxInvite, rx-me.jsx) con las piezas que él ya dibujó, con sus mismas clases:
//   · el héroe «Tu bono» con sus puntos (rx-inv-hero + rx-bono-dots.lg): un punto
//     por escalón, lleno = referido que ya tienes;
//   · la vitrina de canjes de Puntos (rx-shelf): cada escalón es una fila como
//     «3 días de tu mensualidad · se descuentan del próximo cobro» (RX_SHELF), y el
//     botón de la derecha dice lo que cuesta («2 referidos» en vez de «400 pts»);
//   · la hoja de confirmación (rx-sh) y la celebración (rx-over + rx-check +
//     rx-confetti) del canje de Puntos;
//   · el código, los dos botones de compartir y «Invitaste a» (rx-code, rx-share,
//     rx-group), tal cual;
//   · en Inicio, la tarjeta «Tu bono · 3 de 4» (rx-bono, rx-home.jsx).
// Lo único que el diseño no trae (marcar la fila del escalón «en uso») va en
// rx-aux-referidos.css; «Dejar de usar mis referidos» es el botón ghost de siempre.
//
// Datos: SOLO lo que devuelve ApiReferidos.state() (0190). Nada inventado:
//   · cuánto se ahorra sale de la mensualidad real (baseCOP); si la base no la
//     sabe, la fila no promete pesos;
//   · «a qué cuenta va» es el mes que dice la base (target.periodStart);
//   · un referido cuenta cuando el invitado PAGA su primera mensualidad.
// APAGADO por defecto (app_settings.aux_referrals_enabled): no aparece nada en
// Inicio y el Perfil sigue diciendo «Pronto».
//
// Contrato:
//   window.AuxReferidos = { enabled() → bool, summary() → null | { have, available,
//     inUse, waiting, used, max, pct, month }, load({force}), refresh(), open() }
//   + para pruebas: screenHTML(), cardHTML(), sheetHTML(n), stopSheetHTML(), _st().
//   Registra la pantalla 'referidos', el enganche 'home.card' (prioridad 25) y las
//   acciones data-rx ref-open, ref-use, ref-use-go, ref-stop, ref-stop-go,
//   ref-party-close, ref-copy, ref-wa, ref-share, ref-retry.
//
// Animaciones: las del diseño. Entradas .rx-in con sus --d; los puntos del héroe
// crecen uno tras otro (rxGrow, --k); canje → la hoja se cierra (220 ms) → fiesta
// a los 240 ms; lo que llega de la red se concilia por data-k (lo que ya estaba
// se actualiza en su lugar, lo nuevo entra con .rx-anim).
(function () {
  'use strict';

  const TTL = 60000;
  const PARTY_MS = 240;
  const PARTY_COLORS = ['#6A3FC0', '#8A63DC', '#F26522', '#C7A971'];   // los de la fiesta de Puntos
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  const UI = () => window.AuxRxUI || null;
  const SH = () => window.AuxShell || null;
  const AX = () => window.Auxiliar || null;
  const AR = () => window.ApiReferidos || null;

  const safe = (f, fb) => { try { const v = f(); return v === undefined ? fb : v; } catch (_) { return fb; } };
  function esc(s) {
    const u = UI(); if (u && u.esc) return u.esc(s);
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  const ic = (n, s, cls, style) => { const u = UI(); return u && u.ic ? u.ic(n, s, cls, style) : ''; };
  const num = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? n : null; };
  function btn(label, o) {
    const u = UI(); if (u && u.btn) return u.btn(label, o);
    return '<button type="button" class="rx-btn ' + ((o && o.kind) || 'pri') + '">' + esc(label) + '</button>';
  }
  // $500.000 (como el cobro: punto de miles, sin decimales).
  const money = (n) => '$' + String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const refs = (n) => n + (n === 1 ? ' referido' : ' referidos');
  const colegas = (n) => n + (n === 1 ? ' colega' : ' colegas');
  // '2027-01-01' → 'enero' (la fecha es un día de calendario: no pasa por zona horaria).
  function monthOf(day) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day || ''));
    return m ? MESES[Number(m[2]) - 1] || '' : '';
  }

  // ════════════════════════════════════════════════════════════════════════
  // Caché (lo leen Inicio y Perfil de forma SÍNCRONA)
  // ════════════════════════════════════════════════════════════════════════
  // state: undefined = nunca se pidió · null = sin dato (sin 0190, sin sesión, no
  // es tripulante) · objeto = el de ApiReferidos.state().
  const C = { pid: undefined, state: undefined, at: 0, err: false, inflight: null };
  const SC = { host: null, busy: false, party: null, partyT: null };

  function profileId() {
    const a = AX();
    const p = a && a.state && a.state.profile;
    return p && p.id ? String(p.id) : null;
  }
  // Otra cuenta en el mismo teléfono: nada de la anterior se queda.
  function checkPid() {
    const p = profileId();
    if (p === C.pid) return;
    C.pid = p; C.state = undefined; C.at = 0; C.err = false;
    SC.party = null; SC.busy = false;
  }
  const sig = () => JSON.stringify(C.state === undefined ? 'u' : C.state);
  function load(o) {
    o = o || {};
    checkPid();
    if (C.inflight) return C.inflight;
    if (!o.force && C.at && Date.now() - C.at < TTL) return Promise.resolve(enabledRaw());
    const P = AR();
    if (!P || typeof P.state !== 'function') { C.state = null; C.at = Date.now(); return Promise.resolve(false); }
    const before = sig();
    const pid = C.pid;
    C.inflight = Promise.resolve().then(() => P.state()).then(v => ({ v }), e => ({ e })).then(r => {
      C.inflight = null;
      if (pid !== C.pid) return enabledRaw();          // cambió la cuenta en el camino
      C.at = Date.now();
      if (r.e) { C.err = true; if (C.state === undefined) C.state = null; }
      else { C.err = false; C.state = r.v || null; }
      if (sig() !== before) changed();
      return enabledRaw();
    });
    return C.inflight;
  }
  function kick() {
    checkPid();
    if (!C.inflight && (!C.at || Date.now() - C.at >= TTL) && AR()) load();
  }
  function changed() {
    refreshScreen();
    const sh = SH();
    const top = sh && typeof sh.on === 'function' && safe(() => sh.on(), false) ? safe(() => sh.current(), null) : null;
    if (top && (top.id === 'home' || top.id === 'me')) {
      try { sh.render(); } catch (e) { console.error('[AuxReferidos] repintar falló:', e); }
    }
  }
  function enabledRaw() {
    const s = C.state;
    if (s) return s.enabled === true;
    if (s === undefined) {
      // Antes de la primera respuesta: lo que ya trajeron los ajustes de la sesión.
      const g = typeof state !== 'undefined' ? state : null;
      return !!(g && g.settings && g.settings.aux_referrals_enabled === true);
    }
    return false;
  }
  function enabled() { kick(); return enabledRaw(); }
  const st = () => (C.state && C.state.enabled === true ? C.state : null);

  // ── Los premios (las cuentas las hace ApiReferidos; aquí solo se leen) ─────
  // 9-dic-2026, los jefes: «solo 3: con uno, con 3 o con 5 referidos». La lista
  // sigue yendo por posición: [10, 0, 50, 0, 100] = con 1 → 10 %, con 3 → 50 %,
  // con 5 → 100 %. Un 0 dice «con esa cantidad no hay premio»: se usan de a 1, 3
  // o 5 juntos; quien tiene 2 usa 1 y guarda el otro, o espera el tercero.
  const ladderOf = (s) => (s && Array.isArray(s.ladder) && s.ladder.length ? s.ladder : [10, 0, 50, 0, 100]);
  const tiersOf = (s) => ladderOf(s).map((p, i) => ({ n: i + 1, pct: Number(p) || 0 })).filter(t => t.pct > 0);
  const maxOf = (s) => { const T = tiersOf(s); return T.length ? T[T.length - 1].n : ladderOf(s).length; };
  // El premio más grande que alcanza con n referidos · el que sigue (null = no hay).
  const bestTier = (n, s) => tiersOf(s).filter(t => t.n <= n).pop() || null;
  const nextTier = (n, s) => tiersOf(s).find(t => t.n > n) || null;
  const prizeName = (t) => (t.pct >= 100 ? 'un mes gratis' : 'el ' + t.pct + ' %');
  // «1, 3 o 5»
  const tierList = (s) => { const a = tiersOf(s).map(t => String(t.n)); return a.length > 1 ? a.slice(0, -1).join(', ') + ' o ' + a[a.length - 1] : a.join(''); };
  function pctFor(n, s) {
    const P = AR();
    if (P && typeof P.pctFor === 'function') return P.pctFor(n, ladderOf(s));
    const l = ladderOf(s); return n <= 0 ? 0 : (Number(l[Math.min(n, l.length) - 1]) || 0);
  }
  function discFor(n, s) {
    const b = s ? num(s.baseCOP) : null;
    if (b == null || b <= 0) return null;
    return Math.round(b * pctFor(n, s) / 100);
  }
  // Lo que ve el resto de la app (Perfil, la lista de Promociones).
  function summary() {
    if (!enabled()) return null;
    const s = st();
    if (!s) return null;
    const max = maxOf(s);
    return {
      have: s.available + s.inUse, available: s.available, inUse: s.inUse, waiting: s.waiting, used: s.used,
      max: max, pct: pctFor(s.inUse, s), month: monthOf(s.target && s.target.periodStart),
    };
  }

  // ── Conciliar por data-k (igual que Puntos: lo que ya estaba no vuelve a entrar) ──
  const KEEP_CLS = ['rx-anim', 'rx-noanim'];
  function morph(o, n) {
    if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) {
      if (n.nodeType === 1) n.classList.add('rx-anim');
      o.replaceWith(n);
      return n;
    }
    if (o.nodeType === 3 || o.nodeType === 8) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return o; }
    if (o.nodeType !== 1) return o;
    const keep = KEEP_CLS.filter(c => o.classList.contains(c));
    [...o.attributes].forEach(a => { if (!n.hasAttribute(a.name)) o.removeAttribute(a.name); });
    [...n.attributes].forEach(a => { if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value); });
    keep.forEach(c => o.classList.add(c));
    if ([...n.children].some(c => c.hasAttribute('data-k'))) { reconcile(o, n); return o; }
    const oc = [...o.childNodes], nc = [...n.childNodes];
    for (let i = 0; i < nc.length; i++) {
      if (oc[i]) morph(oc[i], nc[i]);
      else { if (nc[i].nodeType === 1) nc[i].classList.add('rx-anim'); o.appendChild(nc[i]); }
    }
    for (let i = nc.length; i < oc.length; i++) oc[i].remove();
    return o;
  }
  function reconcile(box, fresh) {
    const byKey = new Map();
    [...box.children].forEach(o => { const k = o.getAttribute('data-k'); if (k != null) byKey.set(k, o); });
    const out = [...fresh.children].map(n => {
      const k = n.getAttribute('data-k');
      const o = k != null ? byKey.get(k) : null;
      if (o) { byKey.delete(k); return morph(o, n); }
      n.classList.add('rx-anim');
      return n;
    });
    [...box.children].forEach(o => { if (!out.includes(o)) o.remove(); });
    out.forEach((n, i) => { if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null); });
  }
  function parse(html) { const d = document.createElement('div'); d.innerHTML = html; return d; }

  // ════════════════════════════════════════════════════════════════════════
  // Pantalla «referidos» (la RxInvite del diseño)
  // ════════════════════════════════════════════════════════════════════════
  function waitRow(k, text, retry) {
    return '<div class="rx-pts-wait" data-k="' + k + '">' + ic('Info', 15) + '<span>' + esc(text) + '</span>'
      + (retry ? '<button type="button" data-rx="' + retry + '">Reintentar</button>' : '') + '</div>';
  }
  // Un punto por escalón; lleno = referido que ya tienes (disponible o en uso).
  function dotsHTML(have, max, lg) {
    let h = '';
    for (let k = 0; k < max; k++) {
      h += '<i' + (k < have ? ' class="on"' : '') + (lg ? ' style="--k:' + k + '" data-k="d' + k + '"' : '') + '></i>';
    }
    return '<div class="rx-bono-dots' + (lg ? ' lg' : '') + '" data-n="' + max + '" style="--n:' + max + '"' + (lg ? ' data-k="dots"' : '') + '>' + h + '</div>';
  }
  // «un mes gratis» si el último premio es el 100 %; si el jefe lo cambió, su número.
  function topPrize(s) {
    const T = tiersOf(s);
    return T.length ? prizeName(T[T.length - 1]) : 'tu premio';
  }
  // Lo que dice el héroe y la tarjeta de Inicio (el mismo texto en los dos).
  // El gancho es el PRÓXIMO premio: con 2, «Te falta 1 colega para el 50 %».
  function bonoText(s) {
    const have = s.available + s.inUse;
    const mes = monthOf(s.target && s.target.periodStart);
    if (s.inUse > 0 && s.available === 0) {
      return 'Usas ' + refs(s.inUse) + ': ' + pctFor(s.inUse, s) + ' % menos' + (mes ? ' en ' + mes : ' en tu próxima cuenta');
    }
    const nx = nextTier(have, s);
    if (have > 0 && !nx) return 'Ya te alcanza para ' + topPrize(s);
    if (have > 0) return (nx.n - have === 1 ? 'Te falta 1 colega' : 'Te faltan ' + colegas(nx.n - have)) + ' para ' + prizeName(nx);
    if (s.waiting > 0) {
      return s.waiting === 1 ? 'Tu colega ya se registró: cuenta cuando pague su primera mensualidad'
        : colegas(s.waiting) + ' ya se registraron: cuentan cuando paguen su primera mensualidad';
    }
    return 'Invita a un colega y baja tu mensualidad';
  }
  function heroSub(s) {
    const have = s.available + s.inUse;
    if (s.inUse > 0 && s.available > 0) return 'Usas ' + s.inUse + ' y tienes ' + s.available + ' más guardado' + (s.available === 1 ? '' : 's') + '.';
    if (s.inUse > 0) return 'Hasta que pagues esa cuenta puedes cambiarlo.';
    if (have > 0) {
      const b = bestTier(have, s);
      if (!b) return 'Todavía no te alcanza para un premio. Tus referidos quedan guardados.';
      const left = have - b.n;
      if (left <= 0) return 'Con ' + (have === 1 ? 'el que tienes' : 'los ' + have + ' que tienes') + ': ' + b.pct + ' % menos en tu próxima mensualidad.';
      return 'Hoy puedes usar ' + b.n + ' (' + b.pct + ' % menos) y ' + (left === 1 ? 'el otro te queda guardado' : 'los otros ' + left + ' te quedan guardados') + '.';
    }
    return 'Cada colega que llega por ti baja tu mensualidad: ' + tiersOf(s).map(t => t.n + ' → ' + t.pct + ' %').join(' · ') + '.';
  }
  function heroHTML(s) {
    const max = maxOf(s);
    const have = Math.min(s.available + s.inUse, max);
    return '<div class="rx-inv-hero rx-in" data-k="hero">'
      + '<span data-k="l">Tu bono</span><h2 data-k="h">' + esc(bonoText(s)) + '</h2>'
      + '<p class="rx-inv-sub" data-k="s">' + esc(heroSub(s)) + '</p>'
      + dotsHTML(have, max, true)
      + '</div>';
  }
  // Por qué hoy no se puede cambiar nada ('' = sí se puede).
  function blockReason(s) {
    const t = s.target || {};
    if (t.locked) return 'Tu comprobante de ' + (monthOf(t.periodStart) || 'esa cuenta') + ' está en revisión: por ahora no se pueden cambiar sus referidos.';
    if (!t.periodStart) return t.reason || 'Todavía no tienes cuenta de cobro. Tus referidos quedan guardados.';
    return '';
  }
  // El rótulo de la vitrina dice a qué cuenta van («Usar en mi cuenta de enero»).
  function useLabel(s) {
    const mes = monthOf(s.target && s.target.periodStart);
    return mes ? 'Usar en mi cuenta de ' + mes : 'Usar mis referidos';
  }
  // La vitrina: un premio por fila (rx-shelf, como «3 días de tu mensualidad»).
  function shelfHTML(s) {
    const have = s.available + s.inUse;
    const blocked = !!blockReason(s);
    return tiersOf(s).map((t, i) => {
      const k = t.n, p = t.pct;
      const cur = s.inUse === k;
      const ok = !blocked && !cur && k <= have;
      const d = discFor(k, s);
      // Corto para que la fila quepa en una línea a 375 px (como «3 días de tu
      // mensualidad · 400 pts» del diseño); el mes va en el rótulo de la lista.
      const sub = d != null ? 'Ahorras ' + money(d) : 'De tu mensualidad';
      return '<div class="rx-shelf rx-in ' + (ok || cur ? '' : 'no') + (cur ? ' rx-ref-cur' : '') + '" style="--d:' + i + '" data-k="st-' + k + '">'
        + '<span class="rx-row-ic t-pts">' + ic(p >= 100 ? 'Sparkle' : 'Wallet', 19) + '</span>'
        + '<span class="rx-row-tx"><b>' + esc(p + ' % menos') + '</b><span>' + esc(sub) + '</span></span>'
        + (cur
          ? '<button type="button" disabled class="rx-pts-soon rx-ref-on"><span>En uso</span></button>'
          : '<button type="button"' + (ok && !SC.busy ? '' : ' disabled') + ' data-rx="ref-use" data-n="' + k + '"><span class="rx-pts rx-ref-cost" style="font-size:12px">' + esc(refs(k)) + '</span></button>')
        + '</div>';
    }).join('');
  }
  function refRowsHTML(s) {
    const r = s.referrals || [];
    const empty = (k, b, t) => '<div class="rx-row static" data-k="' + k + '"><span class="rx-row-tx"><b>' + esc(b) + '</b><span>' + esc(t) + '</span></span></div>';
    if (!r.length) return empty('r-none', 'Todavía nadie', 'Cuando un colega se registre con tu código, aparece aquí.');
    const u = UI();
    return r.map((x, i) => {
      const mes = monthOf(x.period);
      const sub = x.state === 'used' ? 'Usado' + (mes ? ' en tu cuenta de ' + mes : '')
        : x.state === 'using' ? 'En uso' + (mes ? ' · cuenta de ' + mes : ' · espera tu próxima cuenta')
          : x.state === 'ok' ? 'Pagó su primera mensualidad · disponible'
            : 'Se registró · falta su primera mensualidad';
      const right = x.state === 'wait' ? '<span class="rx-wait-dot"></span>'
        : x.state === 'ok' ? '<em class="rx-plus">+1</em>'
          : '<em class="rx-minus">' + (x.state === 'using' ? 'en uso' : 'usado') + '</em>';
      const ini = u && u.initials ? u.initials(x.name) : String(x.name || 'T').charAt(0).toUpperCase();
      return '<div class="rx-row static" data-k="r-' + i + '-' + esc(x.claimedAt || x.name) + '">'
        + (u && u.av ? u.av(ini, 'sm') : '')
        + '<span class="rx-row-tx"><b>' + esc(x.name || 'Tu colega') + '</b><span>' + esc(sub) + '</span></span>'
        + right + '</div>';
    }).join('');
  }
  function bodyInner() {
    if (C.state === undefined) return waitRow('w-load', 'Cargando tus referidos…');
    const s = st();
    if (!s) {
      if (C.err) return waitRow('w-err', 'No pudimos cargar tus referidos.', 'ref-retry');
      return '<div class="rx-empty" data-k="off">' + ic('Users', 28) + '<b>Invitar colegas todavía no está disponible</b>'
        + '<span>Cuando la operación lo encienda, aquí tienes tu código.</span></div>';
    }
    const code = s.code || '';
    const why = blockReason(s);
    const canStop = s.inUse > 0 && !why;
    return heroHTML(s)
      + '<div class="rx-lbl" data-k="lbl-use">' + esc(useLabel(s)) + '</div>'
      + '<div class="rx-list" data-k="list">' + shelfHTML(s) + '</div>'
      + (why ? '<div class="rx-note" data-k="why">' + ic('Info', 15) + '<span>' + esc(why) + '</span></div>'
        : '<div class="rx-note" data-k="note">' + ic('Info', 15) + '<span>Se usan de a ' + esc(tierList(s)) + ' en una misma cuenta. Los que no uses quedan guardados y no se vencen.</span></div>')
      + (canStop ? btn('Dejar de usar mis referidos', { kind: 'ghost', disabled: SC.busy, attrs: { 'data-rx': 'ref-stop', 'data-k': 'stop' } }) : '')
      + '<div class="rx-code rx-in" style="--d:1" data-k="code"><div><span>Tu código</span><b>' + (code ? esc(code) : '—') + '</b></div>'
      + '<button type="button" data-rx="ref-copy"' + (code ? '' : ' disabled') + '>' + ic('Copy', 17) + 'Copiar</button></div>'
      + '<div class="rx-share rx-in" style="--d:2" data-k="share">'
      + btn('Enviar por WhatsApp', { icon: 'MessageCircle', disabled: !code, attrs: { 'data-rx': 'ref-wa' } })
      + btn('Compartir enlace', { kind: 'sec', icon: 'Share', disabled: !code, attrs: { 'data-rx': 'ref-share' } })
      + '</div>'
      + '<div class="rx-lbl" data-k="lbl">Invitaste a</div>'
      + '<div class="rx-group rx-in" style="--d:3" data-k="group">' + refRowsHTML(s) + '</div>'
      + btn('Términos y condiciones', { kind: 'ghost', attrs: { 'data-rx': 'ref-terms', 'data-k': 'terms' } });
  }

  // ── Términos y condiciones (hoja normal de abajo, como la del sorteo) ───────
  // Dicen lo que la base hace (0190): cuándo cuenta un referido, que se usan de a
  // 1, 3 o 5, que no vencen, sobre qué se descuenta. El cuadro de premios sale de
  // la lista que tenga el programa: si el jefe cambia un porcentaje, cambia aquí.
  function termsHTML() {
    const s = st();
    const T = tiersOf(s);
    const premios = '<div class="rx-ref-bp"><span>Los premios son un descuento en tu mensualidad:</span><div class="rx-ref-bq">'
      + T.map(t => '<div><b>' + esc(refs(t.n)) + '</b><em>' + (t.pct >= 100 ? 'Mes gratis' : t.pct + ' % menos') + '</em></div>').join('')
      + '</div></div>';
    const B = [
      'Participan los tripulantes con mensualidad en Rendio. Cada uno tiene su propio código.',
      'Un referido es un colega nuevo que se registra con tu código antes de su primer viaje. Cada persona registra un solo código y no vale el propio.',
      'El referido cuenta cuando ese colega paga su primera mensualidad.',
      null,   // los premios, con su cuadro
      'Se usan de a ' + esc(tierList(s)) + ' en una misma cuenta de cobro. Si tienes otra cantidad, usas el premio que te alcanza y los demás quedan guardados.',
      'Tú decides cuándo usarlos. No se vencen y cada referido se usa una sola vez.',
      'El descuento entra en tu próxima cuenta de cobro, solo sobre la mensualidad (no en traslados privados ni viajes adicionales), y no se suma con otros descuentos.',
      'Puedes cambiarlo hasta que pagues esa cuenta o envíes el comprobante. Con el mes gratis la cuenta queda pagada de una vez.',
      'El premio no se entrega en dinero ni se pasa a otra persona.',
      'Rendio puede cambiar o terminar el programa avisando en la app. Los referidos que ya tengas se respetan.',
    ];
    const items = B.map((b, i) => '<li><i aria-hidden="true">' + (i + 1) + '</i>' + (b == null ? premios : '<span>' + b + '</span>') + '</li>').join('');
    return '<div class="rx-sh rx-ref-bases">'
      + '<h3>Términos y condiciones</h3>'
      + '<p class="rx-ref-bsub">Programa de referidos</p>'
      + '<ol class="rx-ref-bl">' + items + '</ol>'
      + btn('Entendido', { attrs: { 'data-rx': 'sheet-close' } })
      + '</div>';
  }
  function termsAct() {
    const sh = SH();
    if (!sh || typeof sh.sheet !== 'function' || !st()) return;
    sh.sheet(termsHTML(), { tall: true });
  }
  function partyHTML(p) {
    const u = UI();
    return '<div class="rx-over pts" data-rx="ref-party-close">'
      + (u && u.confetti ? u.confetti(26, PARTY_COLORS) : '')
      + '<div class="rx-over-c">' + (u && u.check ? u.check('pts') : '')
      + '<h2>¡Listo!</h2>'
      + '<p>' + esc(p.text) + '</p>'
      + btn('Genial', { kind: 'pts', attrs: { 'data-rx': 'ref-party-close' } })
      + '</div></div>';
  }
  function screenHTML() {
    const u = UI();
    const head = u && u.head ? u.head({ title: 'Invitar colegas' }) : '';
    return '<div class="rx-scr">' + head + '<div class="rx-body">' + bodyInner() + '</div>'
      + (SC.party ? partyHTML(SC.party) : '')
      + '</div>';
  }
  function patchScreen(host) {
    host = host || SC.host;
    if (!host || !host.isConnected) return false;
    const body = host.querySelector('.rx-scr > .rx-body');
    if (!body) return false;
    reconcile(body, parse('<div>' + bodyInner() + '</div>').firstElementChild);
    return true;
  }
  function refreshScreen() {
    if (!SC.host || !SC.host.isConnected) return;
    patchScreen(SC.host);
  }
  const SCREEN = {
    render() { return screenHTML(); },
    after(ctx) {
      SC.host = ctx.host;
      if (ctx.reason === 'enter') { SC.party = null; SC.busy = false; clearTimeout(SC.partyT); load({ force: true }); }
    },
    patch(ctx) { return patchScreen(ctx.host); },
    destroy(ctx) {
      if (ctx && ctx.reason === 'leave') { SC.host = null; SC.party = null; SC.busy = false; clearTimeout(SC.partyT); }
    },
  };

  // ── Usar N referidos: hoja → base → fiesta ──────────────────────────────────
  // Lo que pasa con la cuenta, en una frase, con los números de la base.
  function sheetText(k, s) {
    const have = s.available + s.inUse;
    const left = have - k;
    const p = pctFor(k, s);
    const d = discFor(k, s);
    const base = num(s.baseCOP);
    const t = s.target || {};
    const mes = monthOf(t.periodStart);
    const cuenta = mes ? 'tu cuenta de ' + mes : 'tu próxima cuenta de cobro';
    let h = (s.inUse > 0 ? 'Pasas de usar ' + s.inUse + ' a usar <b>' + esc(refs(k)) + '</b>' : 'Usas <b>' + esc(refs(k)) + '</b>')
      + (left > 0 ? ' y te ' + (left === 1 ? 'queda 1 guardado' : 'quedan ' + left + ' guardados') : ' y no te queda ninguno guardado') + '. ';
    if (d != null && base != null) {
      h += 'Se descuentan <b>' + esc(money(d)) + '</b> de ' + esc(cuenta) + ': '
        + (base - d <= 0 ? 'no pagas mensualidad ese mes.' : 'pagas ' + esc(money(base - d)) + ' en vez de ' + esc(money(base)) + '.');
    } else {
      h += 'Se descuenta el ' + p + ' % de la mensualidad de ' + esc(cuenta) + '.';
    }
    return h;
  }
  function sheetNote(k, s) {
    const t = s.target || {};
    const mes = monthOf(t.periodStart);
    const full = pctFor(k, s) >= 100;
    if (full && t.open) return 'Con el 100 % esa cuenta queda pagada de una vez y los ' + k + ' referidos quedan gastados: no se puede deshacer.';
    if (full) return 'Cuando se abra tu cuenta' + (mes ? ' de ' + mes : '') + ' queda pagada sola y los ' + k + ' referidos quedan gastados. Hasta ese día puedes cambiarlo.';
    if (!t.open) return 'Tu cuenta' + (mes ? ' de ' + mes : '') + ' todavía no está abierta: el descuento entra apenas se abra. Hasta que la pagues puedes cambiarlo.';
    return 'Hasta que pagues esa cuenta puedes cambiarlo.';
  }
  // El gancho antes de gastar: lo que gana si junta más (los premios van de a 1, 3 o 5).
  function sheetHint(k, s) {
    const have = s.available + s.inUse;
    const b = bestTier(have, s);
    if (b && b.n > k) {
      const d = discFor(b.n, s);
      return 'Ya te alcanza para ' + prizeName(b) + ': usando ' + b.n + ' juntos ' + (d != null ? 'ahorras ' + money(d) : 'te descuentan el ' + b.pct + ' %') + '.';
    }
    const nx = nextTier(have, s);
    if (!nx) return '';
    const f = nx.n - have;
    return 'Con ' + (f === 1 ? '1 colega más' : colegas(f) + ' más') + ' te alcanza para ' + prizeName(nx) + '. Si esperas, los usas juntos.';
  }
  function sheetHTML(k) {
    const s = st();
    if (!s) return '';
    const p = pctFor(k, s);
    const hint = sheetHint(k, s);
    return '<div class="rx-sh" data-ref-sheet="' + k + '">'
      + '<div class="rx-sh-ic pts">' + ic(p >= 100 ? 'Sparkle' : 'Wallet', 24) + '</div>'
      + '<h3>' + esc(p + ' % de tu mensualidad') + '</h3>'
      + '<p>' + sheetText(k, s) + '</p>'
      + (hint ? '<div class="rx-note rx-ref-hint" data-ref-hint>' + ic('Users', 15) + '<span>' + esc(hint) + '</span></div>' : '')
      + '<div class="rx-note" data-ref-note>' + ic('Info', 15) + '<span>' + esc(sheetNote(k, s)) + '</span></div>'
      + '<div class="rx-pts-err" hidden></div>'
      + btn('Usar ' + refs(k), { kind: 'pts', attrs: { 'data-rx': 'ref-use-go', 'data-n': String(k) } })
      + btn('Ahora no', { kind: 'ghost', attrs: { 'data-rx': 'sheet-close' } })
      + '</div>';
  }
  function stopSheetHTML() {
    const s = st();
    if (!s) return '';
    const mes = monthOf(s.target && s.target.periodStart);
    const base = num(s.baseCOP);
    return '<div class="rx-sh" data-ref-sheet="0">'
      + '<div class="rx-sh-ic pts">' + ic('Users', 24) + '</div>'
      + '<h3>Dejar de usar tus referidos</h3>'
      + '<p>Tu cuenta' + (mes ? ' de ' + esc(mes) : '') + ' vuelve a su valor completo' + (base != null ? ' (' + esc(money(base)) + ')' : '')
      + ' y tus <b>' + esc(refs(s.inUse)) + '</b> quedan guardados para cuando quieras.</p>'
      + '<div class="rx-pts-err" hidden></div>'
      + btn('Dejar de usarlos', { kind: 'sec', attrs: { 'data-rx': 'ref-stop-go' } })
      + btn('Ahora no', { kind: 'ghost', attrs: { 'data-rx': 'sheet-close' } })
      + '</div>';
  }
  function useAct(el) {
    const k = num(el && el.getAttribute('data-n'));
    const s = st(), sh = SH();
    if (!s || !sh || k == null || k < 1 || SC.busy) return;
    if (blockReason(s) || k > s.available + s.inUse || k === s.inUse) return;
    if (pctFor(k, s) <= 0) return;                       // 2 o 4 no son un premio
    sh.sheet(sheetHTML(k));
  }
  function stopAct() {
    const s = st(), sh = SH();
    if (!s || !sh || SC.busy || s.inUse < 1 || blockReason(s)) return;
    sh.sheet(stopSheetHTML());
  }
  // Pide a la base «quiero usar k» (k = 0: dejar de usarlos). Devuelve el estado nuevo o null.
  async function sendUse(el, k, busyLabel) {
    const P = AR(), sh = SH();
    if (!P || !sh || SC.busy) return null;
    const box = el && el.closest ? el.closest('.rx-sh') : null;
    const err = box && box.querySelector('.rx-pts-err');
    const label = el ? el.textContent : '';
    SC.busy = true;
    if (el) { el.disabled = true; el.textContent = busyLabel; }
    if (err) { err.hidden = true; err.textContent = ''; }
    let res = null, msg = '';
    try {
      res = await P.use(k);
      if (!res || res.enabled !== true) msg = 'Los referidos todavía no están disponibles';
    } catch (e) { msg = (e && e.message) || 'No pudimos guardar el cambio'; }
    SC.busy = false;
    if (msg) {
      if (el) { el.disabled = false; el.textContent = label; }
      if (err) { err.textContent = msg; err.hidden = false; }
      refreshScreen();
      return null;
    }
    // El estado que devolvió la base (nada se calcula a ojo).
    C.state = res; C.at = Date.now(); C.err = false;
    sh.closeSheet();
    refreshScreen();
    return res;
  }
  async function useGo(el) {
    const k = num(el && el.getAttribute('data-n'));
    if (k == null || k < 1) return;
    const res = await sendUse(el, k, 'Guardando…');
    if (!res) return;
    const mes = monthOf(res.target && res.target.periodStart);
    const cuenta = mes ? 'tu cuenta de ' + mes : 'tu próxima cuenta de cobro';
    // Con el 100 % en una cuenta ya abierta la base la deja pagada: ya no están «en uso».
    const paid = res.inUse === 0 && res.used > 0;
    const text = paid ? 'Tu cuenta quedó pagada con ' + refs(k) + '. Este mes no pagas mensualidad.'
      : pctFor(k, res) + ' % menos en ' + cuenta + '.' + (res.target && res.target.applied ? ' Ya quedó aplicado.' : ' Entra apenas se abra.');
    const host = SC.host;
    clearTimeout(SC.partyT);
    SC.partyT = setTimeout(() => showParty(host, { text: text }), PARTY_MS);
    // Pagos e Inicio leen la cuenta de cobro: que la vuelvan a pedir.
    safe(() => window.AuxPagos && typeof AuxPagos.refresh === 'function' && AuxPagos.refresh(), null);
  }
  async function stopGo(el) {
    const res = await sendUse(el, 0, 'Guardando…');
    if (!res) return;
    toast('Tus referidos quedaron guardados', 'Check');
    safe(() => window.AuxPagos && typeof AuxPagos.refresh === 'function' && AuxPagos.refresh(), null);
  }
  function showParty(host, p) {
    if (!host || !host.isConnected || host !== SC.host) return;
    const scr = host.querySelector('.rx-scr');
    if (!scr) return;
    SC.party = p;
    const old = scr.querySelector(':scope > .rx-over');
    if (old) old.remove();
    const n = parse(partyHTML(p)).firstElementChild;
    n.classList.add('rx-anim');
    scr.appendChild(n);
  }
  function partyClose() {
    SC.party = null;
    const host = SC.host;
    const o = host && host.querySelector('.rx-scr > .rx-over');
    if (o) o.remove();
  }

  // ── Compartir el código (igual que en Invitar de Puntos) ────────────────────
  function toast(msg, icon) {
    const sh = SH();
    if (sh && typeof sh.toast === 'function') sh.toast(msg, icon);
    else if (typeof window.toast === 'function') window.toast(msg);
  }
  async function copyText(txt) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(txt);
        return true;
      }
    } catch (_) { /* cae al respaldo */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.opacity = '0'; ta.style.top = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (_) { return false; }
  }
  const myCode = () => { const s = st(); return s && s.code ? s.code : ''; };
  function helper(name, code, fb) {
    const P = AR();
    const v = P && typeof P[name] === 'function' ? safe(() => P[name](code), null) : null;
    return typeof v === 'string' && v ? v : fb;
  }
  const shareText = (code) => helper('inviteText', code, 'Te invito a pedir tus traslados con Rendio. Cuando te registres, escribe mi código ' + code + '.');
  async function copyAct() {
    const code = myCode(); if (!code) return;
    if (await copyText(code)) toast('Código copiado', 'Copy');
    else toast('No se pudo copiar. Tu código es ' + code, 'Info');
  }
  function waAct() {
    const code = myCode(); if (!code) return;
    const url = 'https://wa.me/?text=' + encodeURIComponent(shareText(code));
    let w = null;
    try { w = window.open(url, '_blank', 'noopener'); } catch (_) { w = null; }
    if (w === null) { try { location.href = url; } catch (_) { /* */ } }
    toast('Abriendo WhatsApp…', 'Send');
  }
  async function shareAct() {
    const code = myCode(); if (!code) return;
    const link = helper('inviteLink', code, '');
    if (navigator.share) {
      try { await navigator.share({ title: 'Rendio', text: shareText(code) }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    if (await copyText(link || shareText(code))) toast('Enlace copiado', 'Copy');
    else toast('No se pudo copiar el enlace', 'Info');
  }

  // ════════════════════════════════════════════════════════════════════════
  // Inicio: la tarjeta «Tu bono» (rx-bono) en 'home.card'
  // ════════════════════════════════════════════════════════════════════════
  function cardHTML(c) {
    const s = st();
    if (!s) return '';
    const max = maxOf(s);
    const have = Math.min(s.available + s.inUse, max);
    const d = c && num(c.d) != null ? num(c.d) : 2;
    return '<button type="button" class="rx-bono rx-in" style="--d:' + d + '" data-rx="ref-open" data-ref-card>'
      + '<div class="rx-bono-h"><span>Tu bono</span><b>' + have + ' de ' + max + '</b></div>'
      + '<div class="rx-bono-t">' + esc(bonoText(s)) + '</div>'
      + dotsHTML(have, max, false)
      + '</button>';
  }
  const HOME_CARD = {
    id: 'referidos', priority: 25,
    when(c) {
      kick();
      if (c && c.inCourse) return false;
      return !!st();
    },
    render(c) { return cardHTML(c); },
  };

  function open() { const s = SH(); if (s && typeof s.push === 'function') s.push('referidos', {}); }

  // ════════════════════════════════════════════════════════════════════════
  window.AuxReferidos = {
    enabled, summary, open,
    load, refresh: () => load({ force: true }),
    // Para pruebas y vistas previas.
    screenHTML, cardHTML, sheetHTML, stopSheetHTML, termsHTML, bonoText,
    _st: () => ({ C, SC }),
  };

  const sh = SH();
  if (sh && typeof sh.register === 'function') {
    sh.register('referidos', SCREEN);
    sh.hook('home.card', HOME_CARD);
    sh.action('ref-open', open);
    sh.action('ref-use', useAct);
    sh.action('ref-use-go', useGo);
    sh.action('ref-stop', stopAct);
    sh.action('ref-stop-go', stopGo);
    sh.action('ref-party-close', partyClose);
    sh.action('ref-copy', copyAct);
    sh.action('ref-wa', waAct);
    sh.action('ref-share', shareAct);
    sh.action('ref-terms', termsAct);
    sh.action('ref-retry', () => { C.state = undefined; C.err = false; refreshScreen(); load({ force: true }); });
  }
})();
