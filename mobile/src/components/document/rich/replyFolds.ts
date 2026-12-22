import {
  FOLD_TAGS,
  INLINE_TAGS,
  pairReplyTags,
  replyTagParts,
  type ReplyTagPart,
} from "../../../../../src/shared/conversation/replyTags";

// The few HTML tags that a reply may use, read on the phone by the functions
// that the desktop reads them with (`replyTags.ts`). The parser itself reads no
// HTML (`MARKDOWN_OPTIONS`), so each tag that does not count is still text.

/** The slice of markdown-it that this module drives. */
type Token = {
  type: string;
  content: string;
  nesting: number;
  children: Token[] | null;
  block: boolean;
  meta: unknown;
  map: [number, number] | null;
};
type Core = { tokens: Token[]; Token: new (type: string, tag: string, nesting: number) => Token };
type StateBlock = {
  src: string;
  bMarks: number[];
  eMarks: number[];
  tShift: number[];
  sCount: number[];
  blkIndent: number;
  line: number;
  getLines(begin: number, end: number, indent: number, keepLastLF: boolean): string;
  push(type: string, tag: string, nesting: number): Token;
};
type StateInline = {
  src: string;
  pos: number;
  posMax: number;
  push(type: string, tag: string, nesting: number): Token;
};
export type FoldingMarkdownIt = {
  core: {
    ruler: {
      after(name: string, rule: string, fn: (state: Core) => void): void;
      push(rule: string, fn: (state: Core) => void): void;
    };
  };
  block: {
    ruler: {
      before(
        name: string,
        rule: string,
        fn: (state: StateBlock, startLine: number, endLine: number, silent: boolean) => boolean,
        options: { alt: string[] },
      ): void;
    };
  };
  inline: { ruler: { before(name: string, rule: string, fn: (state: StateInline, silent: boolean) => boolean): void } };
};

/** The lines that hold a fold's tags, before they are paired. `markdownRuns` does not cut a reply that has any. */
export const FOLD_LINES = "fold_lines";

const FOLD_LINE = /^<\/?(?:details|summary)[ \t]*>/iu;
const INLINE_TAG = new RegExp(`^</?(?:${INLINE_TAGS.join("|")})[ \\t]*/?>`, "iu");

/** Raw digits and signs in small letters, for which the phone has characters: its text runs do not leave the line. */
const RAISED = new Map([..."0123456789+-=()n"].map((char, index) => [char, [..."⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿ"][index]]));
const LOWERED = new Map([..."0123456789+-=()"].map((char, index) => [char, [..."₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎"][index]]));

/** The step that a token is to `pairReplyTags`: a tag, or the bounds that no pair reaches across. */
const boundOf = (token: Token): ReplyTagPart | "in" | "out" =>
  token.nesting > 0 ? "in" : token.nesting < 0 ? "out" : { raw: "" };

/** Installs the reply's tags: `fold` and `fold_summary` blocks, and `kbd`, `sub`, `sup` and `mark` in a line. */
export function installReplyTags(md: FoldingMarkdownIt): void {
  // As Markdown reads a block of HTML: from a line that opens with the tag to the next blank line.
  md.block.ruler.before(
    "paragraph",
    FOLD_LINES,
    (state, startLine, endLine, silent) => {
      const at = state.bMarks[startLine] + state.tShift[startLine];
      if (state.sCount[startLine] - state.blkIndent >= 4) return false;
      if (!FOLD_LINE.test(state.src.slice(at, state.eMarks[startLine]))) return false;
      if (silent) return true;
      let end = startLine + 1;
      while (
        end < endLine &&
        state.sCount[end] >= state.blkIndent &&
        state.bMarks[end] + state.tShift[end] < state.eMarks[end]
      )
        end += 1;
      const token = state.push(FOLD_LINES, "", 0);
      token.content = state.getLines(startLine, end, state.blkIndent, false);
      token.map = [startLine, end];
      state.line = end;
      return true;
    },
    { alt: ["paragraph", "reference", "blockquote"] },
  );
  md.core.ruler.after("block", "reply_folds", readFolds);
  md.inline.ruler.before("autolink", "reply_tag", (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x3c) return false;
    const raw = INLINE_TAG.exec(state.src.slice(state.pos, state.pos + 16))?.[0];
    const part = raw ? replyTagParts(raw, INLINE_TAGS)[0] : undefined;
    if (!raw || !part?.tag || state.pos + raw.length > state.posMax) return false;
    if (!silent) {
      const token = state.push("reply_tag", "", 0);
      token.content = raw;
      token.meta = part;
    }
    state.pos += raw.length;
    return true;
  });
  md.core.ruler.push("reply_line_tags", (state) => {
    for (const token of state.tokens) if (token.type === "inline" && token.children) token.children = readLine(token.children, state);
  });
}

function readFolds(state: Core): void {
  if (!state.tokens.some((token) => token.type === FOLD_LINES)) return;
  const pieces = state.tokens.flatMap((token): { token?: Token; step: ReplyTagPart | "in" | "out" }[] =>
    token.type === FOLD_LINES
      ? replyTagParts(token.content, FOLD_TAGS).map((step) => ({ step }))
      : [{ token, step: boundOf(token) }],
  );
  const pairs = pairReplyTags(pieces.map((piece) => piece.step));
  const closes = new Set(pairs.values());
  const tokens: Token[] = [];
  const block = (type: string, nesting: number) => {
    const token = new state.Token(type, "", nesting);
    token.block = true;
    tokens.push(token);
    return token;
  };
  let text = "";
  const endText = () => {
    const words = text.trim();
    text = "";
    if (!words) return;
    // A title is a line of its own, with no paragraph's space under it.
    const title = tokens.at(-1)?.type === "fold_summary_open";
    if (!title) block("paragraph_open", 1);
    const line = block("inline", 0);
    line.content = words;
    line.children = [];
    if (!title) block("paragraph_close", -1);
  };
  pieces.forEach(({ token, step }, at) => {
    const tag = typeof step === "string" ? undefined : step.tag;
    if (!token && !(tag && (pairs.has(at) || closes.has(at)))) {
      text += (step as ReplyTagPart).raw;
      return;
    }
    endText();
    if (token) tokens.push(token);
    else block(`${tag === "details" ? "fold" : "fold_summary"}_${closes.has(at) ? "close" : "open"}`, closes.has(at) ? -1 : 1);
  });
  endText();
  state.tokens = tokens;
}

function readLine(children: Token[], state: Core): Token[] {
  if (!children.some((token) => token.type === "reply_tag")) return children;
  const pairs = pairReplyTags(children.map((token) => (token.type === "reply_tag" ? (token.meta as ReplyTagPart) : boundOf(token))));
  const opened = new Map([...pairs].map(([open, close]) => [close, open]));
  const made = (type: string, nesting: number, content = "") => {
    const token = new state.Token(type, "", nesting);
    token.content = content;
    return token;
  };
  return children.map((token, at) => {
    if (token.type !== "reply_tag") {
      // Small digits have characters of their own; any other small letters are only set smaller.
      const around = children[at - 1]?.type === "reply_tag" && pairs.get(at - 1) === at + 1 ? (children[at - 1].meta as ReplyTagPart).tag : null;
      const small = around === "sup" ? RAISED : around === "sub" ? LOWERED : null;
      if (small && token.type === "text" && [...token.content].every((char) => small.has(char)))
        token.content = [...token.content].map((char) => small.get(char)).join("");
      return token;
    }
    const { tag } = token.meta as ReplyTagPart;
    if (!pairs.has(at) && !opened.has(at)) return made("text", 0, token.content);
    if (tag === "br") return made("text", 0, "\n");
    return pairs.has(at) ? made(`${tag}_open`, 1) : made(`${tag}_close`, -1);
  });
}
