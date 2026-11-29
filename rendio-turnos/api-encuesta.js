// api-encuesta.js — Encuesta de opinión: la API (0183, 28-nov-2026).
//
// Todo lo que habla con la base para la encuesta pasa por aquí
// (window.ApiEncuesta). La base es 0183_encuesta_de_opinion.sql:
//   · la encuesta nace APAGADA; el jefe la enciende (y la apaga) desde su pantalla;
//   · responde solo el tripulante, una vez por cuenta: la respuesta guardada es
//     la marca de «ya respondió», así que no vuelve a salir ni en otro teléfono;
//   · dos preguntas obligatorias (estrellas y problemas) y dos cajitas opcionales
//     (qué quisiera que implementáramos y por qué, y qué problema tuvo).
//
// Regla de la casa: si falta la función (base sin 0183) o no hay sesión, las
// lecturas devuelven null — y con null la encuesta NO sale. Los errores de
// verdad se lanzan con el texto de la base, que ya viene en español.
//
// Contrato (lo leen aux-encuesta.js y admin-encuesta.js):
//   Tripulante: status() → null | { pending, key }, submit({ rating, problems, wish, problem })
//   Jefe: adminOverview(), adminSetEnabled(on)
(function () {
  'use strict';

  const client = () => window.sb || null;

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
      if (isMissing(error)) throw new Error('La encuesta todavía no está disponible');
      throw toError(error);
    }
    return data;
  }
  const int = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : d; };

  // ── Tripulante ────────────────────────────────────────────────────────────
  // null (sin sesión, sin 0183 o no se pudo leer) | { pending, key }
  async function status() {
    const d = await readRpc('aux_survey_status');
    if (d == null) return null;
    return { pending: d.pending === true, key: d.key || '' };
  }

  // rating 1–5, problems 'none' | 'some' | 'many'; wish y problem son opcionales.
  async function submit(a) {
    const d = await actRpc('aux_survey_submit', {
      p_rating: int(a && a.rating),
      p_problems: String((a && a.problems) || ''),
      p_wish: (a && a.wish) ? String(a.wish) : null,
      p_problem: (a && a.problem) ? String(a.problem) : null,
    });
    return { ok: !!(d && d.ok) };
  }

  // ── Jefe ──────────────────────────────────────────────────────────────────
  const mapSettings = (s) => (s ? { enabled: s.enabled === true, key: s.survey_key || '' } : null);

  async function adminOverview() {
    const d = await readRpc('admin_survey_overview');
    if (d == null) return null;
    const s = d.summary || {};
    const st = s.stars || {}, pr = s.problems || {};
    return {
      settings: mapSettings(d.settings) || { enabled: false, key: '' },
      eligible: int(d.eligible),
      answered: int(s.answered),
      avg: s.avg == null ? null : Number(s.avg),
      stars: { 1: int(st['1']), 2: int(st['2']), 3: int(st['3']), 4: int(st['4']), 5: int(st['5']) },
      problems: { none: int(pr.none), some: int(pr.some), many: int(pr.many) },
      answers: (Array.isArray(d.answers) ? d.answers : []).map(a => ({
        id: a.id,
        name: a.name || 'Tripulante',
        phone: a.phone || '',
        rating: int(a.rating),
        problems: a.problems === 'some' || a.problems === 'many' ? a.problems : 'none',
        wish: a.wish || '',
        problemNote: a.problem_note || '',
        createdAt: a.created_at || null,
      })),
    };
  }

  async function adminSetEnabled(on) {
    return mapSettings(await actRpc('admin_survey_set_enabled', { p_enabled: !!on }));
  }

  window.ApiEncuesta = { status, submit, adminOverview, adminSetEnabled };
})();
