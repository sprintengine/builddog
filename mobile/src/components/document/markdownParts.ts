// A document cut into the parts that a person can point at: a heading, a
// paragraph, one item of a list, a table, a fence. A document that an agent
// saved is drawn natively, so it has no page to ask what is under a finger;
// drawn one Markdown per part, the part that was tapped is known, with its
// words and a place to find it by.
//
// Each part is the exact source lines it spans, and parses alone as it did
// inside the whole (`markdownRuns.ts` has why). A document with a reference
// definition or a fold is one part, since cutting it would lose what its
// blocks share.
//
// No React Native here, so the regression suite reads the same rules.

import { sliceWhole } from "../../../../src/shared/slice-whole";
import type { VisualPick } from "../../../../src/shared/visual-pick";
import type { BlockParser } from "./markdownRuns";
import { FOLD_LINES } from "./rich/replyFolds";

/** One part: its source, the HTML element that it is, and which of those it is in the document. */
export type MarkdownPart = { source: string; tag: string; nth: number };

const TAGS: Record<string, string> = {
  paragraph_open: "p",
  blockquote_open: "blockquote",
  table_open: "table",
  fence: "pre",
  code_block: "pre",
  hr: "hr",
};

/** The parts of a document, in order; the document itself when it cannot be cut. */
export function markdownParts(body: string, parser: BlockParser): MarkdownPart[] {
  const source = body.replace(/\r\n?|\n/g, "\n").replace(/\0/g, "�");
  const whole: MarkdownPart[] = [{ source, tag: "div", nth: 1 }];
  const env: Record<string, unknown> = {};
  const tokens: Parameters<BlockParser["block"]["parse"]>[3] = [];
  parser.block.parse(source, parser, env, tokens);
  if (env.references !== undefined || tokens.some((token) => token.type === FOLD_LINES)) return whole;
  const lines = source.split("\n");
  const counts = new Map<string, number>();
  const parts: MarkdownPart[] = [];
  const add = ([from, to]: [number, number], tag: string) => {
    const nth = (counts.get(tag) ?? 0) + 1;
    counts.set(tag, nth);
    parts.push({ source: lines.slice(from, to).join("\n"), tag, nth });
  };
  for (const token of tokens) {
    if (token.nesting === -1 || !token.map) continue;
    // A list is its items: each keeps its own number, so it reads the same alone.
    if (token.level === 0 && !/^(?:bullet|ordered)_list_open$/u.test(token.type))
      add(token.map, token.type === "heading_open" ? headingTag(lines[token.map[0]] ?? "", lines[token.map[0] + 1] ?? "") : (TAGS[token.type] ?? "div"));
    else if (token.level === 1 && token.type === "list_item_open") add(token.map, "li");
  }
  return parts.length ? parts : whole;
}

/** A heading's element, from its `#`s or from the line that is ruled under it. */
function headingTag(line: string, under: string): string {
  const marks = /^ {0,3}(#{1,6})(?:\s|$)/u.exec(line);
  return marks ? `h${marks[1].length}` : /^ {0,3}=/u.test(under) ? "h1" : "h2";
}

const escaped = (text: string) => text.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");

/** What a comment on one part says of it, as a page says what is under a click. `words` is the part as it reads. */
export function markdownPartPick(part: MarkdownPart, words: string, rect: VisualPick["rect"]): VisualPick {
  const text = words.replace(/\s+/gu, " ").trim();
  return {
    // not-copy: this is a CSS selector that tells the agent which part it was, and no person reads it.
    selector: `${part.tag}:nth-of-type(${part.nth})`,
    tagName: part.tag,
    text: sliceWhole(text, 200),
    attributes: {},
    outerHtml: `<${part.tag}>${escaped(text)}</${part.tag}>`,
    rect,
  };
}
