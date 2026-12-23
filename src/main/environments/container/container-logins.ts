// Logins in containers (docs/design/container-chats.md), in two layouts. A
// chat's container keeps each CLI's folder in its own home and shares only
// the login files (`CHAT_LOGINS_VOLUME`, at the end of this file). The
// long-lived agents' container, and a chat container made before that layout,
// keep every CLI's whole folder in one volume, which is what comes first.
//
// That older layout is one Docker volume per
// Docker host, mounted in every container Studio makes there, holding every
// agent's login and the git and GitHub credentials. A person signs in once on
// a host, inside a container, with each CLI's own login; every other container
// on that host, and one made again from a new image, has it. Nothing on the
// host is ever copied in.
//
// Each CLI is pointed into the volume by its own variable, set on the
// container, so every process in it (Studio's server, an agent, a terminal)
// finds the same logins. Read from where each CLI really writes inside the
// image:
//
//   Claude Code   CLAUDE_CONFIG_DIR          its .credentials.json and .claude.json
//   Codex         CODEX_HOME                 auth.json
//   Grok          GROK_HOME                  its credentials
//   OpenCode      XDG_DATA_HOME/opencode     auth.json
//   Cursor        XDG_CONFIG_HOME/cursor     its CLI config and login
//   Muse          XDG_CONFIG_HOME/muse       auth.json
//   Kimi Code     ~/.kimi-code               a link into the volume (LOGINS_HOME_LINKS)
//   GitHub CLI    XDG_CONFIG_HOME/gh         hosts.yml
//   git           XDG_CONFIG_HOME/git        config (gh as the credential helper for GitHub)

/** The volume's name on every host. */
export const LOGINS_VOLUME = 'builddog-logins'
/** The label it carries: Studio's, and never removed with a container. */
export const LOGINS_LABEL = 'builddog.logins'
/** Where it is mounted inside every container. */
export const LOGINS_ROOT = '/studio-logins'

/** The variables every container is started with, pointing each CLI into the volume. */
export const LOGINS_ENV: Readonly<Record<string, string>> = {
  CLAUDE_CONFIG_DIR: `${LOGINS_ROOT}/claude`,
  CODEX_HOME: `${LOGINS_ROOT}/codex`,
  GROK_HOME: `${LOGINS_ROOT}/grok`,
  XDG_CONFIG_HOME: `${LOGINS_ROOT}/config`,
  XDG_DATA_HOME: `${LOGINS_ROOT}/data`,
}

/**
 * The CLIs that keep their login under the home and read no variable for it:
 * each such folder in the home is a link into the volume (`.kimi-code` →
 * `kimi-code`), made once the container is made or made again
 * (`prepareLoginsScript`).
 */
export const LOGINS_HOME_LINKS: Readonly<Record<string, string>> = {
  // agent-config-dir-allow: Kimi's folder in a container's home, which is linked into the logins volume.
  '.kimi-code': 'kimi-code',
}

/**
 * Files the volume starts with, written only where none is there yet, once a
 * container is made or made again:
 * Claude Code's first-run answers, and git's use of the GitHub CLI for GitHub.
 * Neither holds a credential.
 */
// not-copy: The seeds are configuration files for the CLIs and for git, not words that a person reads.
export const LOGINS_SEEDS: Readonly<Record<string, string>> = {
  'claude/.claude.json': '{"hasCompletedOnboarding":true,"bypassPermissionsModeAccepted":true}\n', // agent-config-dir-allow: in the logins volume.
  'config/git/config': [
    '[credential "https://github.com"]',
    '\thelper =',
    '\thelper = !/usr/local/bin/gh auth git-credential',
    '[credential "https://gist.github.com"]',
    '\thelper =',
    '\thelper = !/usr/local/bin/gh auth git-credential',
    '',
  ].join('\n'),
}

/**
 * The volume that the chat containers on a host share: the login files and
 * the locks that the CLIs take to renew them, and none of their settings,
 * history, sessions or hooks. It is mounted at `LOGINS_ROOT`, where the older
 * layout has its own volume.
 */
export const CHAT_LOGINS_VOLUME = `${LOGINS_VOLUME}-shared`

/** Set in every chat container, so that BuildDog's server knows where it runs (`inBuilddogContainer`). */
export const CONTAINER_MARKER = 'BUILDDOG_CONTAINER'

/**
 * The variables that a chat container is started with. Claude Code's and
 * Grok's move the login file alone, because each of them replaces a link to
 * it with a private copy when it renews. Every CLI keeps the rest in its usual
 * folder in the container's own home. Claude's is named so that its state file
 * is inside it, as BuildDog writes it.
 */
export const CHAT_LOGINS_ENV: Readonly<Record<string, string>> = {
  [CONTAINER_MARKER]: '1',
  CLAUDE_CONFIG_DIR: '/home/node/.claude', // agent-config-dir-allow: Claude's folder in a container's own home.
  CLAUDE_SECURESTORAGE_CONFIG_DIR: `${LOGINS_ROOT}/claude`,
  GROK_AUTH_PATH: `${LOGINS_ROOT}/grok/auth.json`,
}

/** The folders of the shared volume, one for each CLI's login. */
export const CHAT_LOGINS_FOLDERS: readonly string[] = [
  'claude',
  'codex',
  'cursor',
  'gh',
  'grok',
  'kimi-code/credentials',
  'kimi-code/oauth',
  'muse',
  'opencode',
]

/**
 * What each home links into the shared volume. Codex, Muse, OpenCode and the
 * GitHub CLI write through a link to the file. Cursor and Kimi Code replace
 * one, so the folder that holds only the login is the link: with no
 * `XDG_CONFIG_HOME`, Cursor's settings are in `~/.cursor`.
 */
export const CHAT_LOGINS_LINKS: Readonly<Record<string, string>> = {
  '.codex/auth.json': 'codex/auth.json', // agent-config-dir-allow: Codex's login in a container's own home.
  '.config/cursor': 'cursor',
  '.config/gh/hosts.yml': 'gh/hosts.yml',
  '.config/muse/auth.json': 'muse/auth.json',
  '.kimi-code/credentials': 'kimi-code/credentials', // agent-config-dir-allow: Kimi's logins in a container's own home.
  '.kimi-code/oauth': 'kimi-code/oauth', // agent-config-dir-allow: Kimi's renewal lock in a container's own home.
  '.local/share/opencode/auth.json': 'opencode/auth.json',
}

/**
 * The GitHub CLI's own settings, which say only their version. Without them it
 * rewrites `hosts.yml` when it first runs, and fails where that is read-only.
 */
export const GH_CONFIG = 'version: "1"'

/** The files that a chat container's home starts with, from the older layout's own. */
export const CHAT_HOME_SEEDS: Readonly<Record<string, string>> = {
  '.claude/.claude.json': LOGINS_SEEDS['claude/.claude.json']!, // agent-config-dir-allow: in a container's own home.
  '.config/git/config': LOGINS_SEEDS['config/git/config']!,
  '.config/gh/config.yml': GH_CONFIG,
}

/**
 * The shared folder that a sign-in to Codex puts its login in, or null outside
 * a chat container. `codex login` starts by deleting the login in its folder,
 * which in the home is the link, so BuildDog signs it in somewhere private and
 * copies the login here.
 */
export function codexSharedLoginFolder(env: Readonly<Record<string, string | undefined>>): string | null {
  return env[CONTAINER_MARKER] === '1' ? `${LOGINS_ROOT}/codex` : null
}
