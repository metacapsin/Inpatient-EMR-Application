-- RBAC Phase D (plan §3 D2): nurse unit scoping goes department -> wards. A nursing department may
-- cover several wards (ICU + step-down, for example), so the link is a JSONB array of ward ids on
-- the department rather than a ward_id on the user. The nursing scope chain in routes/worklists.js
-- becomes: assigned beds today -> my department's wards -> ?unit= -> all.
--
-- users(department_id) is already indexed by migration 032 (idx_users_department); the only lookup
-- Phase D adds is by the user's primary key, so no further index is needed.

ALTER TABLE departments ADD COLUMN IF NOT EXISTS ward_ids JSONB NOT NULL DEFAULT '[]'::jsonb;
