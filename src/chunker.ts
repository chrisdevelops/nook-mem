export type Chunk = { position: number; text: string };

const DEFAULT_BUDGET = 3000;
/** An accumulation this far under budget is a runt, not a chunk (T-C.9). */
const RUNT_SHARE = 0.25;
/** Token estimator: chars/4 (TDD §5.1 — precision is not the contract). */
const tokens = (s: string): number => Math.ceil(s.length / 4);

const SPEAKER_TURN = /^[A-Z][\w .'-]{0,40}:/;

type Span = { start: number; end: number };

/**
 * Paragraph segmentation over the original text: a new paragraph starts at
 * a blank line, or at a speaker-turn line even without one (T-C.4).
 * Spans index into the body so chunk texts are exact slices (round-trip,
 * T-C.2).
 */
function paragraphSpans(body: string): Span[] {
  const spans: Span[] = [];
  let offset = 0;
  let current: Span | null = null;
  for (const line of body.split("\n")) {
    const lineStart = offset;
    const lineEnd = offset + line.length;
    offset = lineEnd + 1; // consumed "\n"
    if (line.trim() === "") {
      current = null; // blank line closes the paragraph
      continue;
    }
    if (current === null || SPEAKER_TURN.test(line)) {
      current = { start: lineStart, end: lineEnd };
      spans.push(current);
    } else {
      current.end = lineEnd;
    }
  }
  return spans;
}

/** Oversized single paragraph: sentence-boundary fallback, never mid-word (T-C.5). */
function splitSentences(text: string, budget: number): string[] {
  const sentences = text.split(/(?<=[.!?])\s+/);
  const pieces: string[] = [];
  let current = "";
  for (const sentence of sentences) {
    const candidate = current === "" ? sentence : `${current} ${sentence}`;
    if (current !== "" && tokens(candidate) > budget) {
      pieces.push(current);
      current = sentence;
    } else {
      current = candidate;
    }
  }
  if (current !== "") pieces.push(current);
  return pieces;
}

/**
 * Last tier below sentences (T-C.7): pack whole words greedily on whitespace
 * runs. Auto-captions arrive as one unpunctuated line, where splitSentences
 * finds no boundary and hands back the whole body — over budget by an
 * unbounded factor. Pieces are exact slices from first word char to last, so
 * rejoining them on whitespace reproduces the input. A single word longer
 * than the budget is emitted alone, over budget: the alternative is cutting
 * mid-word, which the chunker never does.
 */
function splitWords(text: string, budget: number): string[] {
  const pieces: string[] = [];
  let start = -1;
  let end = -1;
  for (const m of text.matchAll(/\S+/g)) {
    const wordStart = m.index;
    const wordEnd = wordStart + m[0].length;
    if (start < 0) {
      start = wordStart;
    } else if (tokens(text.slice(start, wordEnd)) > budget) {
      pieces.push(text.slice(start, end));
      start = wordStart;
    }
    end = wordEnd;
  }
  if (start >= 0) pieces.push(text.slice(start, end));
  return pieces;
}

/**
 * The budget guarantee chunkSource depends on: sentences first, whitespace
 * as the backstop, so every piece is within budget (one over-long word
 * aside). Without it an over-budget single piece reads to the caller as
 * "short enough not to chunk" and the document is never chunked at all.
 */
function splitOversized(text: string, budget: number): string[] {
  return splitSentences(text, budget).flatMap((piece) =>
    tokens(piece) > budget ? splitWords(piece, budget) : [piece]
  );
}

export function chunkTranscript(
  body: string,
  budgetTokens: number = DEFAULT_BUDGET
): Chunk[] {
  if (tokens(body) <= budgetTokens) {
    return [{ position: 1, text: body }];
  }

  const texts: string[] = [];
  let open: Span | null = null; // accumulating chunk as a body slice

  const close = () => {
    if (open !== null) texts.push(body.slice(open.start, open.end));
    open = null;
  };

  for (const span of paragraphSpans(body)) {
    const paragraph = body.slice(span.start, span.end);
    if (tokens(paragraph) > budgetTokens) {
      // a runt accumulation flushed here becomes a 74-byte chunk next to an
      // 88 KB one — carrying no context and useless as a citation unit. It
      // is contiguous with this paragraph in the body, so fold it into the
      // split instead. A substantial accumulation keeps its paragraph
      // alignment and is flushed as its own chunk.
      const acc: Span | null = open;
      const runt =
        acc !== null &&
        tokens(body.slice(acc.start, acc.end)) <= budgetTokens * RUNT_SHARE;
      const start = runt ? acc!.start : span.start;
      if (!runt) close();
      open = null;
      texts.push(...splitOversized(body.slice(start, span.end), budgetTokens));
      continue;
    }
    if (open === null) {
      open = { ...span };
    } else if (tokens(body.slice(open.start, span.end)) > budgetTokens) {
      close();
      open = { ...span };
    } else {
      open.end = span.end; // greedy: keep packing (T-C.3)
    }
  }
  close();

  return texts.map((text, i) => ({ position: i + 1, text }));
}
