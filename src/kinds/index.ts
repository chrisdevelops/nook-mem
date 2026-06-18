import type { KindDef } from "./kind";
import { note } from "./note";
import { doc } from "./doc";
import { source } from "./source";
import { chunk } from "./chunk";
import { insight } from "./insight";
import { idea } from "./idea";

/** Explicit registry map (SPEC §4): adding a kind = new file + entry here. */
export const KINDS: Record<string, KindDef> = {
  note,
  doc,
  source,
  chunk,
  insight,
  idea,
};

export type { KindDef };
