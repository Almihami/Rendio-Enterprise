// api-sorteo.js — Sorteo de Navidad: la API (0189, 30-nov-2026).
//
// Todo lo que habla con la base para el sorteo pasa por aquí (window.ApiSorteo).
// La base es 0189_sorteo_de_navidad.sql:
//   · los tres números (14 · 77 · 00) no salen por azar; cada uno sale en su día,
//     que la base no le dice a nadie;
//   · gana la persona a la que le APARECE el código (el conductor va por ella);
//   · la base nunca dice cuándo sale cada número: solo qué números siguen vivos,
//     si YO gané y (0193, pedido del jefe 4-dic) el nombre de quien ganó cada uno.
//
// Regla de la casa: si falta la función (base sin 0189) o no hay sesión, las
// lecturas devuelven null — nunca un sorteo inventado.
//
// Contrato (lo lee aux-rx-sorteo.js):
//   state()        → { key, codes:[{code, won, name|null, wonAt|null}], finished, mine:{code, wonAt}|null } | null
//   claim(idViaje) → lo mismo, después de avisar «mi app me está mostrando el código»
(function () {
  'use strict';

  const client = () => window.sb || null;

  // «Esto todavía no existe en esta base» (sin 0189).
  function isMissing(e) {
    if (!e) return false;
    const code = String(e.code || '');
    if (/^(PGRST202|PGRST205|PGRST204|42883|42P01|42703)$/.test(code)) return true;
    return /Could not find the (function|table)|schema cache|does not exist/i.test(String(e.message || ''));
  }
  async function hasSession() {
    const sb = client(); if (!sb) return false;
    try {
      const { data } = await sb.auth.getSession();
      return !!(data && data.session && data.session.user && data.session.user.id);
    } catch (_) { return false; }
  }

  function clean(d) {
    if (!d || typeof d !== 'object' || !Array.isArray(d.codes) || !d.codes.length) return null;
    // 0193: el número ganado trae el nombre completo del ganador y cuándo ganó
    // (null si la base es de antes o el nombre está vacío: la app no inventa).
    const codes = d.codes
      .filter(c => c && /^[0-9]{2}$/.test(String(c.code || '')))
      .map(c => {
        const won = c.won === true;
        const name = won && typeof c.name === 'string' && c.name.trim() ? c.name.trim() : null;
        return { code: String(c.code), won, name, wonAt: won ? (c.won_at || null) : null };
      });
    if (!codes.length) return null;
    const m = d.mine && /^[0-9]{2}$/.test(String(d.mine.code || '')) ? { code: String(d.mine.code), wonAt: d.mine.won_at || null } : null;
    return { key: String(d.key || ''), codes, finished: codes.every(c => c.won), mine: m };
  }

  async function call(fn, args) {
    const sb = client();
    if (!sb || !(await hasSession())) return null;
    const { data, error } = await sb.rpc(fn, args || {});
    if (error) {
      if (isMissing(error)) return null;
      throw new Error(error.message || 'No pudimos consultar el sorteo');
    }
    return clean(data);
  }

  const state = () => call('raffle_state');
  const claim = (reservationId) => (reservationId ? call('raffle_claim', { p_reservation_id: String(reservationId) }) : Promise.resolve(null));

  window.ApiSorteo = { state, claim, _clean: clean };
})();
