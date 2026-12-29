// A comment on a visual or an artifact, as the draft of its chat holds it: a
// quote of the place, with the person's words. No react-native import, so
// `node --test` can pin it.

import { collectQuotes, nextQuoteNumber, QUOTE_TOKEN_MAX_CHARS, quoteToken, withoutQuote } from "../../../../src/shared/chat-quotes";
import type { WrittenComment } from "../../components/document/visualComments";
import { MAX_DRAFT_LENGTH } from "./composerDrafts";
import { withQuoteToken } from "./quoteLogic";

/**
 * A written comment's token. One that rewrites another keeps its number; a new
 * one takes the next that neither the draft nor what the chat `said` uses.
 * Null when it is too long for a quote.
 */
export function commentToken(written: WrittenComment, draft: string, said: readonly string[] = []): string | null {
  const before = written.instead ? collectQuotes(draft).find((quote) => quote.token === written.instead) : undefined;
  const token = quoteToken({
    ...written.citation,
    n: before?.n ?? nextQuoteNumber([draft, ...said]),
    comment: written.comment.trim(),
  });
  return token.length > QUOTE_TOKEN_MAX_CHARS ? null : token;
}

/** The draft with a comment kept in it, in the place of the one it rewrites where that is still there; null when it no longer fits. */
export function withComment(draft: string, token: string, instead?: string): string | null {
  const next = instead && draft.includes(instead) ? draft.replace(instead, () => token) : withQuoteToken(draft, token);
  return next.length > MAX_DRAFT_LENGTH ? null : next;
}

/** The draft once some of its comments have gone: its words and its other quotes as they were. */
export const withoutComments = (draft: string, tokens: readonly string[]): string =>
  tokens.reduce((left, token) => withoutQuote(left, token), draft);
