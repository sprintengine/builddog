// The simple-icons slug of an MCP server's brand mark, given the server's id.
// The mark itself ships with the app (`mcpBrandIcons`), and a slug that it does
// not ship is drawn as the server's monogram.
//
// Most ids are their brand's slug. Others are the slug with a word around it
// (`github-mcp`, `mcp-server-sentry`) or a common short name (`postgres`,
// `gdrive`), so those are read down to the slug first.
//
// It lives beside `ExtensionIcon` and `mcpMonogram` rather than in a Settings
// component, because every surface that draws a server (the connector rows, the
// Extensions door, the composer picker, the workspace aside) needs it and none
// of them can import the Settings component graph.

const ALIASES: Readonly<Record<string, string>> = {
  postgres: 'postgresql',
  pg: 'postgresql',
  mongo: 'mongodb',
  gdrive: 'googledrive',
  gcal: 'googlecalendar',
  gcp: 'googlecloud',
  k8s: 'kubernetes',
  hf: 'huggingface',
  elastic: 'elasticsearch',
}

export function mcpIconSlug(id: string): string | null {
  const slug = id
    .toLowerCase()
    .replace(/^@[^/]+\//u, '')
    .replace(/^(?:mcp-server-|server-)/u, '')
    .replace(/[-_](?:mcp(?:[-_]server)?|server)$/u, '')
    .replace(/[^a-z0-9]/gu, '')
  return slug ? (ALIASES[slug] ?? slug) : null
}
