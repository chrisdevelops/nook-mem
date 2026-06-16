import { type TObject } from "@sinclair/typebox";

export type KindDef = {
  /** Status vocabulary, or null for statusless kinds. */
  statuses: readonly string[] | null;
  /** Applied on add when --status is omitted (SPEC §4.1); null iff statusless. */
  defaultStatus: string | null;
  /** Statuses excluded from query results by default (SPEC §5.2). */
  terminalStatuses?: readonly string[];
  /**
   * Payload time field mirrored into occurred_at as a CLI invariant
   * (SPEC §3.1): applied on add, re-fired on updates that change it;
   * --occurred-at on such kinds is INVALID_ARGS. If the field is optional
   * and absent, occurred_at stays null (created_at fallback = add-time).
   */
  occurredAtSource?: string;
  description: string;
  /** TypeBox payload schema — serializes directly as JSON Schema. */
  payload: TObject;
};
