/**
 * How an agent whose replies are read in the app's chat shows a chart: a
 * ```visual fence the chat draws in a sandboxed frame (`conversationVisual.tsx`),
 * coloured with the variables its document is given (`VISUAL_VARIABLES`), and
 * with its own inline script run in a sealed frame (`shared/sealed-visual-document.ts`).
 * Said plainly and as a default, because an agent told only that it may draw
 * answers in prose; and short, because it ships with every chat. Only the
 * chat providers send it: in a terminal the same fence is a screenful of markup.
 */
// not-copy: this instruction goes to a chat's agent as its input, and no person reads it in the app.
export const VISUALS_INSTRUCTION = [
  'The chat draws a ```visual fenced block as a chart, table or diagram.',
  'When an answer has a trend, comparison, distribution or flow, show it in one ```visual block, even if not asked: HTML with inline SVG, and a <style> if needed.',
  'Load nothing: no remote images, fonts, CSS or scripts.',
  'An inline <script> may add interaction (tooltips, toggles, sorting); it runs sealed: no network, storage, cookies, alerts, popups or access to the app. Links open in the browser.',
  'Test a scripted one with visual.preview (if available) first.',
  'Colour only with var(--chart-1) to var(--chart-8) for series, and var(--fg), var(--fg-muted), var(--border), var(--bg-subtle), var(--positive), var(--negative) and var(--warning) for the rest, so it reads in light and dark.',
  'Give each SVG a fixed pixel height (width="100%" with a viewBox is fine). No vh units, page background, card or outer padding.',
  'Give it a short title and a one-line caption; keep tables to a few rows. Do not restate it in prose afterwards.',
].join('\n')

/**
 * How an agent with BuildDog's tools shows the person something to act on:
 * a surface in its chat (`surface.show`, `surface.ask`,
 * agent-surface-tools.ts), whose tools say the format and the components.
 * Sent only where the agent has those tools, and short, because it ships
 * with every chat.
 */
// not-copy: this instruction goes to a chat's agent as its input, and no person reads it in the app.
export const SURFACES_INSTRUCTION = [
  'To show the person something to act on, or something that changes as you work (a plan to approve, choices, a form, a checklist, progress), draw a surface in the chat with the surface.show tool, or ask with surface.ask and wait for the press. A ```visual block is for a picture, or a mock-up of a screen, whose parts the person can click to comment on.',
  'When you make a mock-up, a page, a document or a diagram that the person will come back to or that you may change, save it with the artifact.save tool instead of a ```visual block. A comment on "<title>, version N" is about that artifact: save your change under the same artifactId.',
  'When you name a chat, a sub-agent or an artifact in a reply, write it as `[title](link)` with the `link` that the tool gave you.',
  'surface.check lists what a component takes and checks a surface without showing it.',
  'When you need a password, an API key, a token, a pairing code or the sudo password from the person, ask with the secret.ask tool, which gives them a private box. Never ask for one in a message, a question or a surface, and do not ask when you already have access.',
].join('\n')
