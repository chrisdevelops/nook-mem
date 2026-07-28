import { Type } from "@sinclair/typebox";
import type { KindDef } from "./kind";

/**
 * ISO-8601 calendar date, optionally with a time and offset. Rejected
 * rather than coerced: `published_at` drives occurred_at, which is compared
 * as text by --since/--until and parsed by the recency decay, so "2024"
 * sorts before every ISO string and "20240101" parses as an invalid date.
 * Calendar validity (2024-13-45) is out of scope — this is a shape check.
 */
const ISO_DATE =
  "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,3})?)?(Z|[+-]\\d{2}:\\d{2})?)?$";

export const source: KindDef = {
  statuses: null,
  defaultStatus: null,
  // published_at is the occurred_at mirror: a backfilled decade of material
  // ranks by when it was published, not by when it was imported
  occurredAtSource: "published_at",
  description: "Raw source material (transcript, article); chunks link part_of",
  payload: Type.Object(
    {
      url: Type.Optional(Type.String()),
      source_type: Type.Union([
        Type.Literal("youtube"),
        Type.Literal("podcast"),
        Type.Literal("article"),
        Type.Literal("conversation"),
      ]),
      author: Type.Optional(Type.String()),
      published_at: Type.Optional(Type.String({ pattern: ISO_DATE })),
    },
    { additionalProperties: false }
  ),
};
