// The web addresses in a person's own words, so their bubble can open them. A
// reply's are found by its Markdown (`markdownRuns.ts`); a sent message is
// drawn as it was typed, not as Markdown, so its are found here. Only an
// address that names its scheme counts, as in a reply: guessing would link
// every `README.md`. No react-native import, so `node --test` can pin it.

const ADDRESS = /\bhttps?:\/\/[^\s<>"“”`]+/giu;

export type WordsPart = { text: string; href?: string };

/** The address without the punctuation that belongs to the sentence around it. */
function trimmed(address: string): string {
  let end = address.length;
  for (; end > 0; end--) {
    const last = address[end - 1]!;
    if (/[.,;:!?'’*_]/u.test(last)) continue;
    const opener = { ")": "(", "]": "[", "}": "{" }[last];
    // A bracket that the address opened itself is part of it.
    if (opener && address.slice(0, end).split(last).length > address.slice(0, end).split(opener).length) continue;
    break;
  }
  return address.slice(0, end);
}

/** The words cut into plain text and the web addresses in it, in order. */
export function webLinkParts(text: string): WordsPart[] {
  const parts: WordsPart[] = [];
  let at = 0;
  for (const match of text.matchAll(ADDRESS)) {
    const href = trimmed(match[0]);
    if (/^https?:\/\/$/iu.test(href)) continue;
    if (match.index > at) parts.push({ text: text.slice(at, match.index) });
    parts.push({ text: href, href });
    at = match.index + href.length;
  }
  if (at < text.length || !parts.length) parts.push({ text: text.slice(at) });
  return parts;
}

/**
 * The box once a message has been saved: without the words that went, and with
 * whatever was typed after them while they were being saved. Words changed in
 * the middle meanwhile are the person's newer draft, and stay.
 */
export function withoutSentWords(box: string, sent: string): string {
  return box.startsWith(sent) ? box.slice(sent.length).replace(/^\s+/u, "") : box;
}
