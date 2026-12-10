// The plugins that the plugins step of first-run setup shows before anyone
// types a search, most installed first. Each id is a plugin in Anthropic's
// official plugin catalogue (anthropics/claude-plugins-official).
//
// Where the order came from: the catalogue that the app reads carries no
// measure of popularity, but the catalogue's repository publishes how many
// times each plugin has been installed, in `stats/plugin-installs.json` on its
// `stats` branch. The list below takes the plugins from that file that connect
// agents to a service that a person already uses (hosting, code hosting, issue
// trackers, error reports, design, databases, chat and payments), in the order
// of their install counts in the copy generated on 2026-12-04, read on
// 2026-12-09. Plugins that only add skills, language servers or workflows are
// left out, because this step is about the tools that a person brings along.
// A plugin that the catalogue no longer lists is simply not shown.
export const POPULAR_PLUGIN_IDS: readonly string[] = [
  'github',
  'vercel',
  'figma',
  'supabase',
  'slack',
  'atlassian',
  'stripe',
  'notion',
  'linear',
  'gitlab',
  'sentry',
  'datadog',
  'firebase',
  'cloudflare',
  'posthog',
]
