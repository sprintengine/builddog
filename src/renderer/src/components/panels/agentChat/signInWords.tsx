import type { JSX } from 'react'
import { copy } from '../../../../../shared/copy'

// Each CLI's own sign-in, as its maker documents it: what someone types in a
// terminal to renew the login a chat turn failed on.
// not-copy: Shell commands that are typed into a terminal, which the shell reads rather than a person.
const CLI_SIGN_IN_COMMAND: Readonly<Record<string, string>> = {
  'claude-code': 'claude auth login',
  codex: 'codex login',
  cursor: 'agent login',
  opencode: 'opencode auth login',
  grok: 'grok login',
  'kimi-code': 'kimi login',
  antigravity: 'agy acp --login',
}

/**
 * How to sign a CLI in where Studio cannot open the sign-in itself: its
 * command, set as code so it reads as something to type. A CLI with no known
 * command is only named, not given another CLI's command that would do nothing
 * for it.
 */
export function SignInWords({ cli, name }: { cli: string | null | undefined; name: string }): JSX.Element {
  const words = copy.panels.agentChat.timelineRows
  const command = cli ? CLI_SIGN_IN_COMMAND[cli] : undefined
  if (!command) return <>{words.signInFailedSignInTo(name)}</>
  return (
    <>
      {words.signInFailedRunCommand(
        <code
          key="command"
          className="rounded-xs border border-[color:var(--border-subtle)] bg-[color:var(--bg-active)] px-[0.3em] py-[0.05em] font-mono text-[0.9em] text-[color:var(--text-strong)] box-decoration-clone"
        >
          {command}
        </code>,
      )}
    </>
  )
}
