// Una base Postgres DE VERDAD dentro de Node (PGlite, Postgres en WASM), armada
// con las migraciones del repo. Sirve para probar una migración nueva en este
// computador cuando no hay Docker (el `supabase start` de siempre lo necesita).
//
//   import { abrirBase } from './_pglite-local.mjs';
//   const { db, informe } = await abrirBase({ hasta: 189 });
//
// Qué es y qué NO es:
//   · Es Postgres real (tipos, plpgsql, disparadores, CHECK, FK, RLS).
//   · NO es Supabase: `auth`, `storage`, `cron`, `net` y `vault` son dobles
//     mínimos (abajo). Las sentencias de una migración que dependan de algo que
//     aquí no existe (PostGIS, pg_cron de verdad, políticas de storage…) FALLAN
//     y se anotan en `informe.fallas`; el resto de la migración sigue. Por eso
//     cada prueba debe comprobar que existen las tablas y funciones que usa.
//   · Nunca habla con dev ni con producción: no abre ninguna conexión de red.
//
// PGlite no está declarado en package.json (igual que jsdom): se busca en
// node_modules y, si no está, en la ruta de PGLITE_PATH.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
export const MIGRACIONES = path.join(AQUI, '..', 'supabase', 'migrations');

async function cargarPGlite() {
  const intentos = [];
  if (process.env.PGLITE_PATH) intentos.push(pathToFileURL(path.join(process.env.PGLITE_PATH, 'dist', 'index.js')).href);
  intentos.push('@electric-sql/pglite');
  for (const m of intentos) {
    try { const mod = await import(m); if (mod && mod.PGlite) return mod.PGlite; } catch (_) { /* siguiente */ }
  }
  throw new Error('No encontré PGlite. Instálalo (npm i --no-save @electric-sql/pglite, junto con jsdom y exceljs) '
    + 'o apunta PGLITE_PATH a una carpeta @electric-sql/pglite ya instalada.');
}

// Parte un archivo .sql en sentencias, respetando comillas, $cuerpos$ y comentarios.
export function partir(sql) {
  const out = [];
  let i = 0, ini = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i], d = sql[i + 1];
    if (c === '-' && d === '-') { const j = sql.indexOf('\n', i); i = j < 0 ? n : j + 1; continue; }
    if (c === '/' && d === '*') { const j = sql.indexOf('*/', i + 2); i = j < 0 ? n : j + 2; continue; }
    if (c === "'") {
      i++;
      while (i < n) { if (sql[i] === "'") { if (sql[i + 1] === "'") { i += 2; continue; } i++; break; } i++; }
      continue;
    }
    if (c === '"') { const j = sql.indexOf('"', i + 1); i = j < 0 ? n : j + 1; continue; }
    if (c === '$') {
      const m = /^\$[A-Za-z_]*\$/.exec(sql.slice(i, i + 64));
      if (m) { const j = sql.indexOf(m[0], i + m[0].length); i = j < 0 ? n : j + m[0].length; continue; }
    }
    if (c === ';') {
      const s = sql.slice(ini, i).trim();
      if (s) out.push(s);
      ini = i + 1;
    }
    i++;
  }
  const cola = sql.slice(ini).trim();
  if (cola) out.push(cola);
  return out;
}
const sinComentarios = (s) => s.replace(/^\s*--.*$/gm, '').trim();

// Lo mínimo de Supabase para que las migraciones encuentren de qué agarrarse.
const DOBLES = `
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN CREATE ROLE supabase_auth_admin NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_storage_admin') THEN CREATE ROLE supabase_storage_admin NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
-- Como Supabase: lo que se crea en public nace con permisos para los tres roles
-- (por eso las migraciones hacen REVOKE explícito).
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE SCHEMA IF NOT EXISTS auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE IF NOT EXISTS auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  instance_id uuid, aud text, role text, email text, phone text,
  encrypted_password text, email_confirmed_at timestamptz,
  raw_app_meta_data jsonb DEFAULT '{}'::jsonb, raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), last_sign_in_at timestamptz,
  banned_until timestamptz, deleted_at timestamptz);
CREATE TABLE IF NOT EXISTS auth.sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, created_at timestamptz DEFAULT now());
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS
  $f$ SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $f$;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $f$ SELECT nullif(auth.jwt() ->> 'sub', '')::uuid $f$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
  $f$ SELECT coalesce(auth.jwt() ->> 'role', current_user::text) $f$;
CREATE OR REPLACE FUNCTION auth.email() RETURNS text LANGUAGE sql STABLE AS
  $f$ SELECT auth.jwt() ->> 'email' $f$;

CREATE SCHEMA IF NOT EXISTS storage;
GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
CREATE TABLE IF NOT EXISTS storage.buckets (
  id text PRIMARY KEY, name text, owner uuid, public boolean DEFAULT false,
  file_size_limit bigint, allowed_mime_types text[], avif_autodetection boolean DEFAULT false,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
CREATE TABLE IF NOT EXISTS storage.objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text, owner uuid, owner_id text,
  metadata jsonb, path_tokens text[], created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(),
  last_accessed_at timestamptz DEFAULT now());
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS
  $f$ SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $f$;
CREATE OR REPLACE FUNCTION storage.filename(name text) RETURNS text LANGUAGE sql IMMUTABLE AS
  $f$ SELECT (string_to_array(name, '/'))[array_length(string_to_array(name, '/'), 1)] $f$;
CREATE OR REPLACE FUNCTION storage.extension(name text) RETURNS text LANGUAGE sql IMMUTABLE AS
  $f$ SELECT reverse(split_part(reverse(name), '.', 1)) $f$;

-- pg_cron: se guarda lo que se programa, nunca corre nada.
CREATE SCHEMA IF NOT EXISTS cron;
CREATE TABLE IF NOT EXISTS cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text, command text, active boolean DEFAULT true);
CREATE TABLE IF NOT EXISTS cron.job_run_details (runid bigserial PRIMARY KEY, jobid bigint, status text, return_message text, start_time timestamptz, end_time timestamptz);
CREATE OR REPLACE FUNCTION cron.schedule(p_name text, p_schedule text, p_command text) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE v bigint;
BEGIN
  INSERT INTO cron.job (jobname, schedule, command) VALUES (p_name, p_schedule, p_command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = EXCLUDED.schedule, command = EXCLUDED.command RETURNING jobid INTO v;
  RETURN v;
END $f$;
CREATE OR REPLACE FUNCTION cron.unschedule(p_name text) RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN DELETE FROM cron.job WHERE jobname = p_name; RETURN true; END $f$;
CREATE OR REPLACE FUNCTION cron.unschedule(p_id bigint) RETURNS boolean LANGUAGE plpgsql AS $f$
BEGIN DELETE FROM cron.job WHERE jobid = p_id; RETURN true; END $f$;
CREATE OR REPLACE FUNCTION cron.alter_job(job_id bigint, schedule text DEFAULT NULL, command text DEFAULT NULL,
  database text DEFAULT NULL, username text DEFAULT NULL, active boolean DEFAULT NULL) RETURNS void LANGUAGE sql AS $f$ SELECT $f$;

-- pg_net y vault: existen, no hacen nada.
CREATE SCHEMA IF NOT EXISTS net;
CREATE OR REPLACE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb,
  headers jsonb DEFAULT '{}'::jsonb, timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $f$ SELECT 0::bigint $f$;
CREATE OR REPLACE FUNCTION net.http_get(url text, params jsonb DEFAULT '{}'::jsonb, headers jsonb DEFAULT '{}'::jsonb,
  timeout_milliseconds integer DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $f$ SELECT 0::bigint $f$;
CREATE SCHEMA IF NOT EXISTS vault;
CREATE TABLE IF NOT EXISTS vault.decrypted_secrets (id uuid DEFAULT gen_random_uuid(), name text, decrypted_secret text);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN CREATE PUBLICATION supabase_realtime; END IF;
END $$;
`;

// Arma la base con las migraciones 0001 … `hasta` (número). Devuelve { db, informe }.
//   informe.fallas = [{ archivo, n, sql, error }] de lo que aquí no pudo correr.
// guardada: carpeta donde dejar la base ya armada. La próxima vez, si las migraciones no
// cambiaron, se abre de ahí en un segundo en vez de volver a correrlas todas.
export async function abrirBase({ hasta = 9999, callado = false, guardada = null } = {}) {
  const PGlite = await cargarPGlite();
  const archivos = fs.readdirSync(MIGRACIONES).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()
    .filter((f) => Number(f.slice(0, 4)) <= hasta);
  let copia = null;
  if (guardada) {
    const h = createHash('sha1'); h.update(DOBLES); archivos.forEach((f) => { h.update(f); h.update(fs.readFileSync(path.join(MIGRACIONES, f))); });
    fs.mkdirSync(guardada, { recursive: true }); copia = path.join(guardada, `base-${h.digest('hex').slice(0, 16)}.tar`);
    if (fs.existsSync(copia)) {
      const db = new PGlite({ loadDataDir: new Blob([fs.readFileSync(copia)]) }); await db.waitReady;
      return { db, informe: { archivos: archivos.length, sentencias: 0, fallas: [], ms: 0, guardada: true } };
    }
  }
  const db = new PGlite();
  await db.exec(DOBLES);
  const informe = { archivos: archivos.length, sentencias: 0, fallas: [], ms: 0 };
  const t0 = Date.now();
  for (const f of archivos) {
    const sql = fs.readFileSync(path.join(MIGRACIONES, f), 'utf8');
    let n = 0;
    for (const st of partir(sql)) {
      const limpio = sinComentarios(st);
      if (!limpio || /^(BEGIN|COMMIT|START TRANSACTION)\s*$/i.test(limpio)) continue;
      n++; informe.sentencias++;
      try { await db.exec(st); }
      catch (e) { informe.fallas.push({ archivo: f, n, sql: limpio.slice(0, 160).replace(/\s+/g, ' '), error: String(e && e.message || e).slice(0, 200) }); }
    }
  }
  informe.ms = Date.now() - t0;
  if (copia) { const b = await db.dumpDataDir('none'); fs.writeFileSync(copia + '.t' + process.pid, Buffer.from(await b.arrayBuffer())); fs.renameSync(copia + '.t' + process.pid, copia); }
  if (!callado) console.log(`base local (PGlite): ${informe.archivos} migraciones, ${informe.sentencias} sentencias, ${informe.fallas.length} que aquí no corren, ${(informe.ms / 1000).toFixed(1)} s`);
  return { db, informe };
}

// Corre UNA migración entera y estricta (como en dev: todo o nada). Devuelve el
// error si falla, con la sentencia que lo causó.
export async function aplicar(db, archivo) {
  const sql = fs.readFileSync(path.isAbsolute(archivo) ? archivo : path.join(MIGRACIONES, archivo), 'utf8');
  const sts = partir(sql).filter((s) => { const l = sinComentarios(s); return l && !/^(BEGIN|COMMIT|START TRANSACTION)\s*$/i.test(l); });
  await db.exec('BEGIN');
  for (let k = 0; k < sts.length; k++) {
    try { await db.exec(sts[k]); }
    catch (e) {
      await db.exec('ROLLBACK');
      const err = new Error(`${path.basename(archivo)} · sentencia ${k + 1}/${sts.length}: ${e.message}\n   ${sinComentarios(sts[k]).slice(0, 300)}`);
      err.causa = e;
      throw err;
    }
  }
  await db.exec('COMMIT');
  return sts.length;
}

// Si se corre directo: arma la base y dice qué no corrió.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const hasta = Number((process.argv.find((a) => /^--hasta=/.test(a)) || '').split('=')[1]) || 9999;
  const { db, informe } = await abrirBase({ hasta });
  const porArchivo = {};
  for (const f of informe.fallas) (porArchivo[f.archivo] = porArchivo[f.archivo] || []).push(f);
  for (const [a, l] of Object.entries(porArchivo)) {
    console.log(`\n${a}: ${l.length}`);
    for (const f of l.slice(0, process.argv.includes('--todo') ? 999 : 4)) console.log(`   #${f.n} ${f.error}\n      ${f.sql.slice(0, 110)}`);
  }
  await db.close();
}
