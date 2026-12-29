// A reply's Markdown cut along its top-level blocks (paragraphs, lists,
// fences, tables, quotes, headings) into runs of a few blocks, each run the
// exact source lines it spans. A reply streams in one delta at a time and
// only ever grows at its end, so every run but the last is already final:
// drawn one Markdown per run, a delta parses and draws only the last run,
// where drawing the whole reply again made each delta cost more than the one
// before. Runs rather than single blocks, so a long reply mounts a few
// Markdowns rather than one per paragraph; and a reply too short to need
// cutting is one run without being parsed for its blocks, so it costs what
// it did.
//
// Each run parses alone as it did inside the whole: block parsing reads line
// by line and nothing at the top level looks back past a block's start. The
// exceptions are a reference definition (`[label]: url`), which defines links
// for every block, and a fold (`<details>`), which holds the blocks between its
// tags. A reply that has either is not cut.

import { FOLD_LINES } from "./rich/replyFolds";

/** The block tokens markdown-it's block parser emits: enough to find the top level. */
type BlockToken = { type: string; level: number; nesting: number; map: [number, number] | null };
/** A markdown-it instance, as far as its block parser goes. */
export type BlockParser = {
  block: { parse(source: string, md: unknown, env: Record<string, unknown>, out: BlockToken[]): void };
};

/** How many top-level blocks a run holds. */
export const BLOCKS_PER_RUN = 8;
/** Below this many characters a reply is drawn whole: parsing it again is cheaper than finding its blocks. */
export const RUNS_FROM_LENGTH = 1_000;

/** markdown-it's own normalisation, so line numbers match the source it parses. */
const normalize = (source: string) => source.replace(/\r\n?|\n/g, "\n").replace(/\0/g, "�");

/**
 * The source of each run of top-level blocks, in order. A short body, one
 * with a reference definition or a fold, or one with no blocks is one run: the body.
 */
export function markdownRuns(
  body: string,
  parser: BlockParser,
  { perRun = BLOCKS_PER_RUN, fromLength = RUNS_FROM_LENGTH }: { perRun?: number; fromLength?: number } = {},
): string[] {
  if (body.length < fromLength) return [body];
  const source = normalize(body);
  const env: Record<string, unknown> = {};
  const tokens: BlockToken[] = [];
  parser.block.parse(source, parser, env, tokens);
  if (env.references !== undefined || tokens.some((token) => token.type === FOLD_LINES)) return [body];
  const spans: [number, number][] = [];
  for (const token of tokens) if (token.level === 0 && token.nesting !== -1 && token.map) spans.push(token.map);
  if (!spans.length) return [body];
  const lines = source.split("\n");
  const runs: string[] = [];
  for (let first = 0; first < spans.length; first += perRun) {
    const last = Math.min(first + perRun, spans.length) - 1;
    const end = spans[last][1];
    // The line break that ended the run's last line in the whole, where one
    // did: an indented code block keeps it in its content.
    runs.push(lines.slice(spans[first][0], end).join("\n") + (end < lines.length ? "\n" : ""));
  }
  return runs;
}

/**
 * What every Markdown parser here is made with. `typographer` supplies the
 * curly quotes and dashes the type ramp expects; `html: false` keeps embedded
 * markup inert; `linkify` makes an address written out in full a link, so one
 * an agent pastes into a reply opens when it is tapped.
 */
export const MARKDOWN_OPTIONS = { typographer: true, html: false, linkify: true } as const;

/** A markdown-it instance, as far as its link finder goes. */
export type LinkFindingParser = {
  linkify: {
    set(options: { fuzzyLink: boolean; fuzzyEmail: boolean }): unknown;
    add(schema: string, rule: { validate: RegExp }): unknown;
  };
};

/**
 * Only an address that names its scheme (`https://…`, `mailto:…`) becomes a
 * link. Guessing from a bare name would link every `README.md` and
 * `package.json` a reply mentions, since those end like web addresses do.
 * A chat's own link (`builddog://chat/…`) names its scheme too, and so does one
 * to an artifact (`builddog://artifact/…`).
 */
export function linkOnlyWholeAddresses<Parser extends LinkFindingParser>(parser: Parser): Parser {
  parser.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
  parser.linkify.add("builddog:", {
    validate: /^\/\/(?:chat\/[\w-]+(?:\/[\w-]+)?(?:\?agent=[\w-]+(?:&under=[\w,-]+)?)?|artifact(?:\/[\w-]+){4}(?:\?under=[\w,-]+)?)/i,
  });
  return parser;
}
