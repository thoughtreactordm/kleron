-- Trusted MCP servers (WS31-67, spec-familiar §6, amended 2026-10-30). A JSON
-- array of { server, level } on the project access, the ceiling, and on a
-- directive, which may only narrow it. Null trusts none (access) or keeps the
-- access's list whole (directive).

ALTER TABLE project_access ADD COLUMN trusted_mcp TEXT;
ALTER TABLE directives ADD COLUMN trusted_mcp TEXT;
