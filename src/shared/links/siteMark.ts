import { SITE_MARK_PATHS } from './siteMarkPaths'

type SiteMarkSlug = keyof typeof SITE_MARK_PATHS

// Whole host names, never a suffix that anybody can register under
// (`dev.github.io`): a mark says whose site a link goes to.
const HOSTS: Readonly<Record<string, SiteMarkSlug>> = {
  'android.com': 'android',
  'developer.android.com': 'android',
  'anthropic.com': 'anthropic',
  'docs.anthropic.com': 'anthropic',
  'apple.com': 'apple',
  'developer.apple.com': 'apple',
  'arxiv.org': 'arxiv',
  'atlassian.com': 'atlassian',
  'bitbucket.org': 'bitbucket',
  'claude.ai': 'claude',
  'claude.com': 'claude',
  'code.claude.com': 'claude',
  'platform.claude.com': 'claude',
  'cloudflare.com': 'cloudflare',
  'developers.cloudflare.com': 'cloudflare',
  'discord.com': 'discord',
  'discord.gg': 'discord',
  'docker.com': 'docker',
  'docs.docker.com': 'docker',
  'hub.docker.com': 'docker',
  'docs.rs': 'docsdotrs',
  'expo.dev': 'expo',
  'docs.expo.dev': 'expo',
  'figma.com': 'figma',
  'github.com': 'github',
  'gist.github.com': 'github',
  'docs.github.com': 'github',
  'gitlab.com': 'gitlab',
  'docs.gitlab.com': 'gitlab',
  'go.dev': 'go',
  'pkg.go.dev': 'go',
  'google.com': 'google',
  'docs.google.com': 'googledocs',
  'drive.google.com': 'googledrive',
  'huggingface.co': 'huggingface',
  'linear.app': 'linear',
  'developer.mozilla.org': 'mdnwebdocs',
  'medium.com': 'medium',
  'netlify.com': 'netlify',
  'docs.netlify.com': 'netlify',
  'nodejs.org': 'nodedotjs',
  'notion.com': 'notion',
  'notion.so': 'notion',
  'npmjs.com': 'npm',
  'docs.npmjs.com': 'npm',
  'pypi.org': 'pypi',
  'python.org': 'python',
  'docs.python.org': 'python',
  'react.dev': 'react',
  'reactnative.dev': 'react',
  'reddit.com': 'reddit',
  'sentry.io': 'sentry',
  'docs.sentry.io': 'sentry',
  'stackoverflow.com': 'stackoverflow',
  'stripe.com': 'stripe',
  'docs.stripe.com': 'stripe',
  'supabase.com': 'supabase',
  'typescriptlang.org': 'typescript',
  'vercel.com': 'vercel',
  'x.com': 'x',
  'twitter.com': 'x',
  'news.ycombinator.com': 'ycombinator',
  'youtube.com': 'youtube',
  'youtu.be': 'youtube',
}

/** The host that a web address is on, without its port, or an empty string for any other address. */
export function siteHost(href: string): string {
  return /^https?:\/\/(?:[^/?#\\]*@)?(\[[^\]]+\]|[^/?#\\:]+)/iu.exec(href.trim())?.[1]?.toLowerCase() ?? ''
}

/**
 * The mark of the site that a link goes to: a brand's path (24 by 24), `web`
 * for any other site, or null for a link that is not on the web. It is read
 * from the address alone. No site, and no service that collects icons, is asked
 * for one, since that would tell it which links a reply named.
 */
export function siteMark(href: string): { path: string } | 'web' | null {
  const host = siteHost(href)
  if (!host) return null
  const bare = host.replace(/^www\./u, '')
  const slug = Object.hasOwn(HOSTS, bare) ? HOSTS[bare] : /^[a-z-]+\.wikipedia\.org$/u.test(bare) ? 'wikipedia' : null
  return slug ? { path: SITE_MARK_PATHS[slug] } : 'web'
}

/**
 * Whether a link's words already say where it goes: they are its address, or
 * the address without its scheme, its `www.` or its last slash.
 */
export function saysItsAddress(words: string, href: string): boolean {
  const plain = (value: string) =>
    value
      .trim()
      .replace(/^https?:\/\//iu, '')
      .replace(/^www\./iu, '')
      .replace(/\/$/u, '')
      .toLowerCase()
  return plain(words) === plain(href)
}
