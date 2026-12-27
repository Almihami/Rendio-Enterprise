// aparatos.js · Las cuentas de jefe y de finanzas solo funcionan en los aparatos aprobados (0208, 27-dic-2026).
//
// Cada navegador guarda una llave propia, al azar. Al entrar con una de esas cuentas se la muestra a la base, que
// anota el aparato y le pega la sesión. Con el candado encendido, en un aparato sin aprobar la base no le contesta
// nada a esa cuenta: esta pantalla de espera solo lo explica. Quien cierra es la base, no este archivo.
//
// Conductores y tripulantes no pasan por aquí: no se les pide nada ni se les hace un pedido de más.
(function () {
  const LLAVE = 'rendio.aparato';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let enMano = null;   // navegador que no deja guardar: al menos la misma mientras la página siga abierta
  function llave() {
    let k = enMano;
    if (!k) try { k = localStorage.getItem(LLAVE); } catch (_) {}
    if (!k || k.length < 32) {
      k = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem(LLAVE, k); } catch (_) {}
    }
    return (enMano = k);
  }

  // «iPhone · app instalada», «Computador Windows · Chrome»: para que quien aprueba sepa de cuál le hablan.
  function nombre() {
    const u = navigator.userAgent || '';
    const tablet = /iPad/.test(u) || (/Macintosh/.test(u) && navigator.maxTouchPoints > 1);
    const cual = tablet ? 'iPad' : /iPhone/.test(u) ? 'iPhone' : /Android/.test(u) ? 'Celular Android' : /Windows/.test(u) ? 'Computador Windows' : /Macintosh/.test(u) ? 'Computador Mac' : 'Computador';
    const app = window.matchMedia && matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    const nav = /Edg/.test(u) ? 'Edge' : /OPR\//.test(u) ? 'Opera' : /Firefox|FxiOS/.test(u) ? 'Firefox' : /Chrome|CriOS/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : 'navegador';
    return cual + ' · ' + (app ? 'app instalada' : nav);
  }

  async function entrar() {
    const { data, error } = await window.sb.rpc('jefe_aparato_entrar', { p_llave: llave(), p_nombre: nombre() });
    if (error) throw error;
    return data || { aplica: false };
  }
  // La base todavía no tiene 0208: todo sigue como antes.
  const noExiste = (e) => e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function/i.test(e.message || ''));

  // Le amarra al aparato los avisos que ya tuviera activos, para que no se apaguen al encender el candado.
  async function amarraAvisos() {
    try {
      if (!('serviceWorker' in navigator) || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg && reg.pushManager && await reg.pushManager.getSubscription();
      if (!sub || (await window.Api.hasPushSubscription(sub.endpoint)) !== true) return;
      const j = sub.toJSON(), ses = await window.Api.getSession();
      await window.Api.savePushSubscription({ profileId: ses.user.id, endpoint: sub.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, userAgent: navigator.userAgent });
    } catch (_) {}
  }

  // La llama core.js con el perfil recién leído. Devuelve el perfil con el que se entra, o lanza { aparato } si
  // hay que esperar. En un aparato sin aprobar esa cuenta NO puede leer ni su perfil: por eso llega vacío.
  async function revisar(perfil) {
    if (perfil) {
      // Ya tiene paso: solo se anota que este aparato sigue en uso, sin hacerlo esperar.
      if (perfil.role === 'admin' || perfil.role === 'finanzas') entrar().then((r) => { if (r.aplica) return amarraAvisos(); }).catch(() => {});
      return perfil;
    }
    let r;
    try { r = await entrar(); } catch (e) { if (noExiste(e)) return null; throw new Error('No pudimos reconocer este aparato. Revisa la señal e intenta de nuevo.'); }
    if (!r.aplica) return null;
    if (r.exige && r.estado !== 'aprobado') throw Object.assign(new Error('Este aparato no está autorizado'), { aparato: r });
    return window.Api.getCurrentProfile();
  }

  const CANDADO = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4.5" y="10.5" width="15" height="10" rx="2.6"/><path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7"/></svg>';
  let reloj = null;
  function esperar(r) {
    clearInterval(reloj);
    document.getElementById('screen-aparato')?.remove();
    document.getElementById('app-shell')?.classList.add('hidden');
    const no = r.estado === 'negado', quien = esc(r.aprueba || 'El administrador');
    const s = document.createElement('section');
    s.id = 'screen-aparato'; s.className = 'ap-esp'; s.setAttribute('role', 'dialog'); s.setAttribute('aria-modal', 'true'); s.setAttribute('aria-labelledby', 'ap-t');
    s.innerHTML = `<div class="ap-in">
      <img class="ap-logo" src="assets/logo-enterprise.png" alt="Rendio Enterprise">
      <div class="ap-card">
        <span class="ap-ic">${CANDADO}</span>
        <h1 id="ap-t">${no ? 'No se aprobó la entrada' : 'Este aparato no está autorizado'}</h1>
        <p>${no ? `${quien} no autorizó este aparato para esta cuenta.` : r.mia ? 'Apruébalo desde tu celular o computador de siempre, en Personal.' : `${quien} tiene que aprobarlo para que puedas entrar con esta cuenta. Ya le llegó el aviso.`}</p>
        ${no ? '' : `<div class="ap-cod"><small>${r.mia ? 'Código de este aparato' : 'Dile este código'}</small><b aria-label="${esc(r.codigo)}">${esc(r.codigo)}</b><span>${esc(r.nombre)}</span></div>
        <div class="ap-va" role="status"><i></i>Esperando la aprobación…</div>`}
        <button type="button" class="ap-volver">Volver</button>
      </div></div>`;
    document.body.appendChild(s);
    s.querySelector('.ap-volver').addEventListener('click', async () => { clearInterval(reloj); try { await window.Api.signOut(); } catch (_) {} location.reload(); });
    if (no) return;
    reloj = setInterval(async () => {
      if (document.hidden) return;
      try {
        const x = await entrar();
        if (!x.exige || x.estado === 'aprobado') { clearInterval(reloj); location.reload(); } else if (x.estado !== r.estado) esperar(x);
      } catch (_) { /* sin señal: se vuelve a preguntar */ }
    }, 5000);
  }

  // ── Personal: aprobar y quitar. Solo la ve quien aprueba; a los demás la base les contesta nada. ──
  async function lista() {
    try { const { data, error } = await window.sb.rpc('jefe_aparatos_lista'); return error ? null : data; } catch (_) { return null; }
  }
  const primero = (n) => String(n || '').trim().split(/\s+/)[0] || 'Sin nombre';
  const hace = (t) => {
    const m = Math.max(0, Math.round((Date.now() - new Date(t).getTime()) / 60000));
    return m < 2 ? 'ahora' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} día${Math.round(m / 1440) === 1 ? '' : 's'}`;
  };
  function esperaHTML(d) {
    const l = ((d && d.aparatos) || []).filter((a) => a.estado === 'espera'); if (!l.length) return '';
    return `<div class="usr-pw" role="region" aria-label="Aparatos por aprobar">
      <div class="usr-pw-head"><svg class="icon"><use href="#i-lock"/></svg>
        <div><b>Aparatos por aprobar <span class="usr-pw-n">${l.length}</span></b>
        <span>${d.encendido ? 'Aprueba solo si esa persona te dice el código.' : 'Aprueba los que conozcas. Al encender el candado, los demás quedan por fuera.'}</span></div></div>
      <div class="usr-pw-list">${l.map((a) => `<div class="usr-pw-row">
        <div class="usr-pw-who"><b>${esc(primero(a.cuenta))} · ${esc(a.nombre)}</b><span>Código ${esc(a.codigo)} · ${a.este ? 'es este aparato' : 'visto ' + hace(a.visto)}</span></div>
        <div class="usr-pw-acts"><button class="usr-pw-btn primary" data-ap="si" data-id="${esc(a.id)}">Aprobar</button>${a.este ? '' : `<button class="usr-pw-btn" data-ap="no" data-id="${esc(a.id)}">No es nuestro</button>`}</div>
      </div>`).join('')}</div></div>`;
  }
  function fichaHTML(d, perfilId) {
    if (!d) return '';
    // Las cuentas de finanzas no tienen ficha en Personal: sus aparatos salen en la de quien aprueba.
    const l = d.aparatos.filter((a) => a.estado === 'aprobado' && (a.perfil === perfilId || (perfilId === d.yo && a.rol === 'finanzas')));
    return `<div class="dblock full"><h3>Aparatos autorizados</h3>${l.length ? l.map((a) => `<div class="ruleitem ap-f"><span class="t">${a.perfil === perfilId ? '' : esc(primero(a.cuenta)) + ' · '}${esc(a.nombre)}</span><span class="v">${a.este ? 'Este aparato' : `visto ${hace(a.visto)} <button type="button" class="ap-q" data-ap="no" data-id="${esc(a.id)}">Quitar</button>`}</span></div>`).join('')
      : `<p class="ap-n">Todavía ninguno.${d.encendido ? ' Con esta cuenta no se puede entrar.' : ''}</p>`}</div>`;
  }
  // Un toque en Aprobar / No es nuestro / Quitar. Devuelve la lista nueva, o null si no cambió nada.
  async function decidir(b) {
    const si = b.dataset.ap === 'si';
    if (b.classList.contains('ap-q') && !confirm('¿Quitar este aparato? Se le cierra la sesión y no podrá volver a entrar con esa cuenta.')) return null;
    b.disabled = true;
    const { error } = await window.sb.rpc('jefe_aparato_decidir', { p_id: b.dataset.id, p_aprobar: si });
    if (error) { b.disabled = false; window.toast?.(error.message); return null; }
    window.toast?.(si ? 'Aprobado: ya puede entrar.' : 'Listo: ese aparato queda por fuera.');
    return lista();
  }

  window.RendioAparatos = { revisar, esperar, lista, esperaHTML, fichaHTML, decidir, _t: { llave, nombre } };
})();
