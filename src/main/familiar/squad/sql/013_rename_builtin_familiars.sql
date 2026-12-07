-- Rename the five built-in Familiars across all squad.db tables
-- (spec-squad-hardening SH1):
--   vivi -> pip, cid -> orin, eiko -> nora, cecil -> maren, rydia -> sage.
-- Idempotent: primary-key tables use UPDATE OR IGNORE + cleanup DELETE so
-- partial or pre-existing new-ID rows never fail the migration.

UPDATE squad_jobs
SET familiar = CASE familiar
  WHEN 'vivi' THEN 'pip'
  WHEN 'cid' THEN 'orin'
  WHEN 'eiko' THEN 'nora'
  WHEN 'cecil' THEN 'maren'
  WHEN 'rydia' THEN 'sage'
END
WHERE familiar IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia');

UPDATE squad_asks
SET familiar = CASE familiar
  WHEN 'vivi' THEN 'pip'
  WHEN 'cid' THEN 'orin'
  WHEN 'eiko' THEN 'nora'
  WHEN 'cecil' THEN 'maren'
  WHEN 'rydia' THEN 'sage'
END
WHERE familiar IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia');

UPDATE squad_asks
SET ask = json_set(
  ask,
  '$.options[0]',
  CASE json_extract(ask, '$.options[0]')
    WHEN 'vivi' THEN 'pip'
    WHEN 'cid' THEN 'orin'
    WHEN 'eiko' THEN 'nora'
    WHEN 'cecil' THEN 'maren'
    WHEN 'rydia' THEN 'sage'
    ELSE json_extract(ask, '$.options[0]')
  END,
  '$.options[1]',
  CASE json_extract(ask, '$.options[1]')
    WHEN 'vivi' THEN 'pip'
    WHEN 'cid' THEN 'orin'
    WHEN 'eiko' THEN 'nora'
    WHEN 'cecil' THEN 'maren'
    WHEN 'rydia' THEN 'sage'
    ELSE json_extract(ask, '$.options[1]')
  END
)
WHERE kind = 'route'
  AND (
    json_extract(ask, '$.options[0]') IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia')
    OR json_extract(ask, '$.options[1]') IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia')
  );

UPDATE squad_routes
SET familiar = CASE familiar
  WHEN 'vivi' THEN 'pip'
  WHEN 'cid' THEN 'orin'
  WHEN 'eiko' THEN 'nora'
  WHEN 'cecil' THEN 'maren'
  WHEN 'rydia' THEN 'sage'
END
WHERE familiar IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia');

UPDATE squad_routes
SET options = json_set(
  options,
  '$[0]',
  CASE json_extract(options, '$[0]')
    WHEN 'vivi' THEN 'pip'
    WHEN 'cid' THEN 'orin'
    WHEN 'eiko' THEN 'nora'
    WHEN 'cecil' THEN 'maren'
    WHEN 'rydia' THEN 'sage'
    ELSE json_extract(options, '$[0]')
  END,
  '$[1]',
  CASE json_extract(options, '$[1]')
    WHEN 'vivi' THEN 'pip'
    WHEN 'cid' THEN 'orin'
    WHEN 'eiko' THEN 'nora'
    WHEN 'cecil' THEN 'maren'
    WHEN 'rydia' THEN 'sage'
    ELSE json_extract(options, '$[1]')
  END
)
WHERE options IS NOT NULL
  AND (
    json_extract(options, '$[0]') IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia')
    OR json_extract(options, '$[1]') IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia')
  );

UPDATE OR IGNORE squad_pauses
SET target = CASE target
  WHEN 'vivi' THEN 'pip'
  WHEN 'cid' THEN 'orin'
  WHEN 'eiko' THEN 'nora'
  WHEN 'cecil' THEN 'maren'
  WHEN 'rydia' THEN 'sage'
END
WHERE target IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia');
DELETE FROM squad_pauses WHERE target IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia');

UPDATE squad_handoffs
SET familiar = CASE familiar
  WHEN 'vivi' THEN 'pip'
  WHEN 'cid' THEN 'orin'
  WHEN 'eiko' THEN 'nora'
  WHEN 'cecil' THEN 'maren'
  WHEN 'rydia' THEN 'sage'
END
WHERE familiar IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia');

UPDATE squad_briefs
SET familiar = CASE familiar
  WHEN 'vivi' THEN 'pip'
  WHEN 'cid' THEN 'orin'
  WHEN 'eiko' THEN 'nora'
  WHEN 'cecil' THEN 'maren'
  WHEN 'rydia' THEN 'sage'
END
WHERE familiar IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia');

UPDATE OR IGNORE squad_schedules
SET source_id = 'squad:pip:' || substr(source_id, length('squad:vivi:') + 1)
WHERE source_id LIKE 'squad:vivi:%';
DELETE FROM squad_schedules WHERE source_id LIKE 'squad:vivi:%';

UPDATE OR IGNORE squad_schedules
SET source_id = 'squad:orin:' || substr(source_id, length('squad:cid:') + 1)
WHERE source_id LIKE 'squad:cid:%';
DELETE FROM squad_schedules WHERE source_id LIKE 'squad:cid:%';

UPDATE OR IGNORE squad_schedules
SET source_id = 'squad:nora:' || substr(source_id, length('squad:eiko:') + 1)
WHERE source_id LIKE 'squad:eiko:%';
DELETE FROM squad_schedules WHERE source_id LIKE 'squad:eiko:%';

UPDATE OR IGNORE squad_schedules
SET source_id = 'squad:maren:' || substr(source_id, length('squad:cecil:') + 1)
WHERE source_id LIKE 'squad:cecil:%';
DELETE FROM squad_schedules WHERE source_id LIKE 'squad:cecil:%';

UPDATE OR IGNORE squad_schedules
SET source_id = 'squad:sage:' || substr(source_id, length('squad:rydia:') + 1)
WHERE source_id LIKE 'squad:rydia:%';
DELETE FROM squad_schedules WHERE source_id LIKE 'squad:rydia:%';

UPDATE OR IGNORE connector_webhooks
SET familiar = CASE familiar
  WHEN 'vivi' THEN 'pip'
  WHEN 'cid' THEN 'orin'
  WHEN 'eiko' THEN 'nora'
  WHEN 'cecil' THEN 'maren'
  WHEN 'rydia' THEN 'sage'
END
WHERE familiar IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia');
DELETE FROM connector_webhooks WHERE familiar IN ('vivi', 'cid', 'eiko', 'cecil', 'rydia');
