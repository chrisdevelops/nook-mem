import type { Db } from "./sqlite";

/**
 * Any character the unicode61 tokenizer would keep. A token made only of
 * separators (`?`, `--`) indexes to nothing, so it cannot be searched for.
 */
const TOKEN_CONTENT = /[\p{L}\p{N}]/u;

/**
 * User search text as a literal FTS5 match expression (issue #3): every
 * whitespace-separated token becomes a quoted phrase, so `-`, `:`, `.`, `'`
 * and `?` are searched for rather than parsed as operators. Quoting a
 * hyphenated slug is what makes it work — `"claude-code"` is the phrase
 * `claude code`, exactly how the tokenizer stored it.
 *
 * Returns null when nothing searchable survives; the caller reports no
 * results rather than handing FTS5 an empty expression.
 */
export function literalMatchExpression(text: string): string | null {
  const terms = text
    .split(/\s+/)
    .filter((t) => TOKEN_CONTENT.test(t))
    .map((t) => `"${t.replaceAll('"', '""')}"`);
  return terms.length > 0 ? terms.join(" ") : null;
}

/**
 * FTS5 rejecting a match expression is the user's input being wrong, not the
 * store misbehaving — it must not surface as SYSTEM. Genuine failures (I/O,
 * corruption) are left alone.
 */
export function isMatchSyntaxError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /fts5: syntax error|no such column|unterminated string|unknown special query|fts5: phrase/i.test(
    message
  );
}

/** Contentful nodes_fts write-through (SPEC §3.1): one row per node. */
export function ftsUpsert(
  db: Db,
  node: { id: string; title: string; body: string },
  tags: string[]
): void {
  db.run("DELETE FROM nodes_fts WHERE node_id = ?", node.id);
  db.run(
    "INSERT INTO nodes_fts (node_id, title, body, tags) VALUES (?, ?, ?, ?)",
    node.id,
    node.title,
    node.body,
    tags.join(" ")
  );
}
