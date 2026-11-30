-- =============================================================================
-- 0187 · Perfil «finanzas»: un cuarto tipo de usuario
-- =============================================================================
-- 29-nov-2026. Harold, sobre la persona de finanzas (la que paga): «el
-- papel de ella es solo contadora, temas financieros; es importante que no tenga
-- toda la información de la ruta, sino solo lo que le compete».
--
-- Hasta hoy había tres perfiles: admin (jefe), driver (conductor) y auxiliar
-- (tripulante). Esto agrega el cuarto, `finanzas`, y NADA más: quién lo usa y
-- qué ve está en la 0188 (Caja).
--
-- VA SOLA Y SIN BEGIN/COMMIT A PROPÓSITO. Postgres no deja usar un valor nuevo
-- de un enum dentro de la misma transacción que lo crea, así que primero se
-- corre este archivo y después la 0188.
--
-- Qué pasa con lo que ya existe:
--   · Ninguna política ni función da permisos «por descarte»: todas comparan
--     contra 'admin', 'driver' o 'auxiliar', y un perfil que no es ninguno de los
--     tres se queda por fuera.
--   · `current_user_role()` (0081) tiene una lista de los tres perfiles para leer
--     el token; `finanzas` no está en esa lista, así que lo resuelve mirando
--     `profiles`, que es su camino de respaldo de siempre. No hace falta tocarla.
--
-- Down: down_migrations/0187_perfil_finanzas.down.sql
-- =============================================================================

ALTER TYPE public.user_role ADD VALUE IF NOT EXISTS 'finanzas';

NOTIFY pgrst, 'reload schema';
