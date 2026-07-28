-- 002: repair chunks orphaned by the pre-cascade delete/purge behaviour.
--
-- Before `delete` cascaded to a source's chunks, deleting a source left its
-- chunks live and indexed: the deleted document kept answering `mem query`
-- forever, and `purge` could never collect chunks that were never marked
-- deleted. Once purge removed the parent it took the part_of edges with it,
-- so a purged 7-chunk document surfaced as 7 parentless ghost hits.
--
-- A chunk's contract is "segment of a source, linked part_of" (CONTEXT.md),
-- so a chunk with no LIVE part_of parent is unreachable as a document. This
-- soft-deletes those — recoverable with `mem restore`, never hard-deleted.
-- Chunks whose parent is itself soft-deleted inherit the parent's
-- deleted_at, so `mem restore <source>` brings the family back exactly as
-- the cascade now would. The rest are stamped with the repair time; this is
-- a one-off maintenance write, so the wall clock is used rather than the
-- injected clock.

DELETE FROM nodes_fts WHERE node_id IN (
  SELECT n.id FROM nodes n
  WHERE n.kind = 'chunk' AND n.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM edges e JOIN nodes p ON p.id = e.dst
      WHERE e.src = n.id AND e.rel = 'part_of' AND p.deleted_at IS NULL
    )
);

UPDATE nodes
SET deleted_at = COALESCE(
      (SELECT p.deleted_at FROM edges e JOIN nodes p ON p.id = e.dst
       WHERE e.src = nodes.id AND e.rel = 'part_of' AND p.deleted_at IS NOT NULL
       ORDER BY p.deleted_at LIMIT 1),
      strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    ),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE kind = 'chunk' AND deleted_at IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM edges e JOIN nodes p ON p.id = e.dst
    WHERE e.src = nodes.id AND e.rel = 'part_of' AND p.deleted_at IS NULL
  );
