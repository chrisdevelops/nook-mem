-- 003: caller-owned identity for repeatable ingest (defect 07).
--
-- `add` had no dedupe key, so a caller whose system of record lives outside
-- mem — a content repository, a scraper, a notes tree — could not re-run its
-- ingest: a second pass duplicated every node, tag set, edge set and chunk
-- family, with nothing linking the copies. There was no "make mem match this",
-- only "append".
--
-- The key is an explicit column rather than a generated column over
-- json_extract(payload, '$.url'): the caller decides what identity means (a
-- URL, a file path, a stable slug) and mem only enforces uniqueness. A URL
-- expression would exclude `doc` and `note`, which have no url field.
--
-- Identity is scoped to the kind — the same key under a different kind is a
-- different thing — and the index spans deleted rows too, so a soft-deleted
-- node keeps its claim on the key until it is restored or purged. SQLite
-- treats NULLs as distinct in a unique index, so unkeyed nodes (every node
-- written before this migration, and every `add` without --dedupe-key) are
-- unaffected and may still duplicate freely.

ALTER TABLE nodes ADD COLUMN dedupe_key TEXT;

CREATE UNIQUE INDEX idx_nodes_dedupe_key ON nodes(kind, dedupe_key);
