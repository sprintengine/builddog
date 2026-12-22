import { ALERT_MARKER } from "../../../../src/shared/conversation/markdownAlerts";

// GitHub's alerts (`> [!NOTE]`) and checklists (`- [x]`), which the parser
// leaves as raw characters. The desktop draws both in every document, so the
// phone's documents and replies read them too.

/** The slice of a markdown-it token that this module changes. */
type Token = {
  type: string;
  content: string;
  attrSet(name: string, value: string): void;
};
export type CoreMarkdownIt = {
  core: { ruler: { after(name: string, rule: string, fn: (state: { tokens: Token[] }) => void): void } };
};

const CHECKBOX = /^\[([ xX])\][ \t\n]+(?=\S)/u;

/**
 * Takes each marker out of the text, and puts what it said on the block: the
 * quote's `alert` is its kind, and the list item's `checked` is "true" or
 * "false". Runs before the text is read for its links and emphasis.
 */
export function installMarkdownMarks(md: CoreMarkdownIt): void {
  md.core.ruler.after("block", "alerts_and_checklists", (state) => {
    const tokens: Token[] = [];
    for (let index = 0; index < state.tokens.length; index += 1) {
      const token = state.tokens[index];
      tokens.push(token);
      const opens = token.type === "blockquote_open" || token.type === "list_item_open";
      const text = state.tokens[index + 2];
      if (!opens || state.tokens[index + 1]?.type !== "paragraph_open" || text?.type !== "inline") continue;
      const quote = token.type === "blockquote_open";
      const marker = (quote ? ALERT_MARKER : CHECKBOX).exec(text.content);
      if (!marker) continue;
      if (quote) token.attrSet("alert", marker[1].toLowerCase());
      else token.attrSet("checked", String(marker[1] !== " "));
      text.content = text.content.slice(marker[0].length);
      // A marker alone in its paragraph leaves no empty line behind.
      if (!text.content) index += 3;
    }
    state.tokens = tokens;
  });
}
