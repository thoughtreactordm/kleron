-- Push relay (WS31-79, spec-familiar-p3 P9, §4.5). Push is its own global
-- switch (`familiar.push.enabled`, off by default), so every access goes to
-- push unless you take `push` out of its channels in the access form.
UPDATE project_access
SET channels = json_insert(channels, '$[#]', 'push')
WHERE NOT EXISTS (SELECT 1 FROM json_each(project_access.channels) WHERE value = 'push');
