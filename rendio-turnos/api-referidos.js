// api-referidos.js — Referidos con tres premios (mig 0190, 1-dic-2026; tres premios desde el 9-dic).
//
// 9-dic-2026, los jefes: solo tres premios, con 1, con 3 o con 5 referidos
// (10 % · 50 % · 100 % de la mensualidad del mes siguiente). La lista va por
// posición y un 0 es «con esa cantidad no hay premio»: [10, 0, 50, 0, 100].
// Se acumulan y el tripulante escoge cuándo y cuántos usar (de a 1, 3 o 5).
// La base hace TODA la cuenta (0190): aquí solo se pregunta y se pide.
//
//   · el programa nace APAGADO (app_settings.aux_referrals_enabled = false);
//   · sin la migración 0190 (o sin sesión) las lecturas devuelven null y las
//     acciones avisan: nunca se finge un éxito;
//   · el código de invitación es el MISMO de Rendio Points (0091): un solo
//     código por tripulante, sirva para lo que sirva.
//
// Contrato:
//   window.ApiReferidos = {
//     // tripulante
//     state()  → null | { enabled:false } | { enabled:true, ladder:[10,30,…], code,
//                 available, waiting, inUse, used, inUsePct, baseCOP, discountCOP,
//                 target:{ periodStart, statementId, open, applied, locked, reason },
//                 referrals:[{ name, state:'wait'|'ok'|'using'|'used', claimedAt, qualifiedAt, period }] }
//     use(n)   → el estado nuevo (lanza con el motivo de la base)
//     // ayudas puras (sin red)
//     pctFor(n, ladder), discountFor(n, baseCOP, ladder), maxFor(ladder),
//     inviteLink(code), inviteText(code)
//     // jefe
//     adminList() → null | { enabled, ladder, rows:[…] }
//     adminSave({ enabled, ladder }), adminLink(referredAux, referrerAux),
//     adminUnlink(referredAux), adminRelease(statementId)
//   }
(function () {
  'use strict';

  const client = () => window.sb || null;

  // «Esto todavía no existe en esta base» (sin 0190): función, tabla o columna.
  function isMissing(e) {
    if (!e) return false;
    const code = String(e.code || '');
    if (/^(PGRST202|PGRST205|PGRST204|42883|42P01|42703)$/.test(code)) return true;
    return /Could not find the (function|table)|schema cache|does not exist/i.test(String(e.message || ''));
  }
  function toError(e) {
    const err = new Error((e && (e.message || e.hint || e.details)) || 'No pudimos completar la operación');
    if (e && e.code) err.code = e.code;
    return err;
  }
  async function hasSession() {
    const sb = client();
    if (!sb || !sb.auth) return false;
    try {
      const { data } = await sb.auth.getSession();
      return !!(data && data.session);
    } catch (e) { return false; }
  }
  async function readRpc(fn, args) {
    if (!(await hasSession())) return null;
    const { data, error } = await client().rpc(fn, args || {});
    if (error) { if (isMissing(error)) return null; throw toError(error); }
    return data;
  }
  async function actRpc(fn, args) {
    if (!(await hasSession())) throw new Error('Tu sesión se cerró. Vuelve a entrar.');
    const { data, error } = await client().rpc(fn, args || {});
    if (error) {
      if (isMissing(error)) throw new Error('Los referidos todavía no están disponibles');
      throw toError(error);
    }
    return data;
  }

  const int = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : d; };
  const intOrNull = (v) => { const n = Number(v); return v != null && v !== '' && Number.isFinite(n) ? Math.trunc(n) : null; };
  // 9-dic-2026: solo tres premios (con 1, con 3 y con 5). 0 = con esa cantidad no hay premio.
  const DEFAULT_LADDER = [10, 0, 50, 0, 100];

  function cleanLadder(v) {
    const a = Array.isArray(v) ? v.map(x => int(x, NaN)).filter(n => Number.isFinite(n)) : [];
    return a.length ? a : null;
  }

  // ── Ayudas puras ────────────────────────────────────────────────────────────
  const maxFor = (ladder) => (cleanLadder(ladder) || DEFAULT_LADDER).length;
  // El porcentaje por usar n referidos JUNTOS (más que la escalera = el último escalón).
  function pctFor(n, ladder) {
    const l = cleanLadder(ladder) || DEFAULT_LADDER;
    const k = int(n);
    if (k <= 0) return 0;
    return l[Math.min(k, l.length) - 1];
  }
  // Lo que se descuenta de una mensualidad base (igual que la base: round(base × % / 100)).
  function discountFor(n, baseCOP, ladder) {
    const b = intOrNull(baseCOP);
    if (b == null || b <= 0) return null;
    return Math.round(b * pctFor(n, ladder) / 100);
  }

  function normalizeCode(s) {
    return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, '').toUpperCase();
  }
  function inviteLink(code) {
    const P = window.ApiPuntos;
    // Mismo enlace que Rendio Points (un solo código por tripulante). Solo si
    // devuelve texto: cualquier otra cosa cae al propio.
    if (P && typeof P.inviteLink === 'function') {
      try { const v = P.inviteLink(code); if (typeof v === 'string' && v) return v; } catch (e) { /* cae al propio */ }
    }
    const c = normalizeCode(code);
    if (!c) return '';
    let origin = '';
    try { origin = window.location.origin || ''; } catch (e) { /* */ }
    return `${origin}/?ref=${encodeURIComponent(c)}`;
  }
  function inviteText(code) {
    const c = normalizeCode(code);
    if (!c) return '';
    const link = inviteLink(c);
    return `Te invito a pedir tus traslados con Rendio. Cuando te registres, escribe mi código ${c}.` + (link ? ` ${link}` : '');
  }

  // ── Tripulante ──────────────────────────────────────────────────────────────
  const STATES = { wait: 1, ok: 1, using: 1, used: 1 };
  function mapState(d) {
    if (!d || typeof d !== 'object') return null;
    if (d.enabled !== true) return { enabled: false };
    const t = d.target || {};
    return {
      enabled: true,
      ladder: cleanLadder(d.ladder) || DEFAULT_LADDER.slice(),
      code: d.code ? String(d.code) : '',
      available: int(d.available), waiting: int(d.waiting), inUse: int(d.inUse), used: int(d.used),
      inUsePct: int(d.inUsePct),
      baseCOP: intOrNull(d.baseCOP),
      discountCOP: intOrNull(d.discountCOP),
      target: {
        periodStart: t.periodStart || null,
        statementId: t.statementId || null,
        open: t.open === true, applied: t.applied === true, locked: t.locked === true,
        reason: t.reason || '',
      },
      referrals: (Array.isArray(d.referrals) ? d.referrals : []).map(r => ({
        name: r.name || 'Tu colega',
        state: STATES[r.state] ? r.state : 'wait',
        claimedAt: r.claimedAt || null, qualifiedAt: r.qualifiedAt || null,
        period: r.period || null,
      })),
    };
  }
  async function state() {
    return mapState(await readRpc('aux_referrals_my_state'));
  }
  async function use(n) {
    const k = Number(n);
    if (!Number.isInteger(k) || k < 0) throw new Error('Elige cuántos referidos usar');
    const s = mapState(await actRpc('aux_referrals_use', { p_count: k }));
    if (!s) throw new Error('Los referidos todavía no están disponibles');
    return s;
  }

  // ── Jefe ────────────────────────────────────────────────────────────────────
  async function adminList() {
    const d = await readRpc('admin_referrals_list');
    if (!d) return null;
    return {
      enabled: d.enabled === true,
      ladder: cleanLadder(d.ladder) || DEFAULT_LADDER.slice(),
      rows: (Array.isArray(d.rows) ? d.rows : []).map(r => ({
        id: r.id,
        referrerAux: r.referrerAux, referrerName: r.referrerName || '—',
        referredAux: r.referredAux, referredName: r.referredName || '—',
        code: r.code || '', byHand: r.byHand === true,
        claimedAt: r.claimedAt || null, qualifiedAt: r.qualifiedAt || null,
        reservedAt: r.reservedAt || null, consumedAt: r.consumedAt || null,
        statementId: r.statementId || null, period: r.period || null,
        pct: intOrNull(r.pct),
        state: STATES[r.state] ? r.state : 'wait',
      })),
    };
  }
  // patch: { enabled, ladder:[…] } (solo lo que venga). La base valida la escalera.
  async function adminSave(patch) {
    if (!(await hasSession())) throw new Error('Tu sesión se cerró. Vuelve a entrar.');
    const p = patch || {}, row = {};
    if (p.enabled !== undefined) row.aux_referrals_enabled = p.enabled === true;
    if (p.ladder !== undefined) {
      const l = Array.isArray(p.ladder) ? p.ladder.map(Number) : [];
      if (!l.length || l.length > 10 || l.some(n => !Number.isInteger(n) || n < 0 || n > 100)) {
        throw new Error('Cada premio va de 1 a 100 %');
      }
      const pos = l.filter(n => n > 0);
      if (!pos.length || l[l.length - 1] <= 0) throw new Error('Cada premio va de 1 a 100 %');
      if (pos.some((n, i) => i > 0 && n < pos[i - 1])) throw new Error('Un premio no puede dar menos que el anterior');
      row.aux_referrals_ladder = l;
    }
    if (!Object.keys(row).length) return adminList();
    const { data, error } = await client().from('app_settings').update(row).eq('id', 'singleton').select('id');
    if (error) {
      if (isMissing(error)) throw new Error('Los referidos todavía no están disponibles');
      throw toError(error);
    }
    if (!data || !data.length) throw new Error('No se pudo guardar (¿tu cuenta es de jefe?)');
    return adminList();
  }
  async function adminLink(referredAux, referrerAux) {
    if (!referredAux || !referrerAux) throw new Error('Elige quién invitó y a quién');
    const r = await actRpc('admin_referrals_link', { p_referred: referredAux, p_referrer: referrerAux });
    return { ok: !!(r && r.ok), qualified: !!(r && r.qualified) };
  }
  async function adminUnlink(referredAux) {
    const r = await actRpc('admin_referrals_unlink', { p_referred: referredAux });
    return { ok: !!(r && r.ok) };
  }
  async function adminRelease(statementId) {
    return actRpc('admin_referrals_release', { p_statement_id: statementId });
  }

  window.ApiReferidos = {
    state, use,
    pctFor, discountFor, maxFor, inviteLink, inviteText, normalizeCode,
    adminList, adminSave, adminLink, adminUnlink, adminRelease,
    DEFAULT_LADDER: DEFAULT_LADDER.slice(),
    _mapState: mapState,
  };
})();
