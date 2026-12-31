import React from 'react'

import type { VersionControlForgeId } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { openLink } from '../setup/setupStep'
import { FORGE_INSTALL_PAGES, forgeName, installCommand, serverHost, type ForgeRow } from '../setup/cloneRepositories'
import { CopyGlyphButton, GhostButton, Input, LinkButton, OutlineButton, ProviderStateId } from '../ui'

// The state of GitHub's, GitLab's or Gitea's tool in Settings ▸ Git and issues,
// and the button that moves it on: Install, then Sign in through the browser.
// It is the walk that first-run setup's clone step makes, so a person who
// skipped setup is not sent to a terminal to do what setup would have done.

const words = copy.settings.forgeToolRow
const shared = copy.setup.clone

export function ForgeStateLine({
  forge,
  row,
  platform,
}: {
  forge: VersionControlForgeId
  row: ForgeRow
  platform: string
}): React.JSX.Element {
  const name = forgeName(forge)
  switch (row.kind) {
    case 'checking':
      return <>{copy.actions.checking}</>
    case 'probe-failed':
      return <>{shared.couldNotCheck}</>
    case 'missing':
      return <>{words.missing(name)}</>
    case 'refused':
      return <>{row.message}</>
    case 'installing':
      return <span role="status">{words.installing}</span>
    case 'manual': {
      const command = installCommand(forge, platform)
      return (
        <>
          {row.message}{' '}
          {command ? (
            <>
              {words.runThis} <ProviderStateId>{command}</ProviderStateId>{' '}
              <CopyGlyphButton text={command} label={copy.settings.settingsPanel.copyTheCommand} />
            </>
          ) : (
            shared.installFromPage
          )}{' '}
          <LinkButton size="inherit" onClick={() => openLink(FORGE_INSTALL_PAGES[forge])}>
            {words.howToInstall}
          </LinkButton>
        </>
      )
    }
    case 'install-failed':
      return <span role="alert">{shared.couldNotInstall(row.message)}</span>
    case 'signed-out':
      return <>{forge === 'tea' ? words.signedOutServer : words.signedOut}</>
    case 'sign-in-failed':
      return <span role="alert">{shared.signInFailed(row.message)}</span>
    case 'signing-in':
      if (!row.url) return <span role="status">{shared.startingSignIn}</span>
      return (
        <span role="status">
          {row.code ? (
            <>
              {shared.typeCode} <ProviderStateId>{row.code}</ProviderStateId>{' '}
              <CopyGlyphButton text={row.code} label={words.copyTheCode} />
            </>
          ) : (
            shared.finishInBrowser
          )}
        </span>
      )
    case 'signed-in':
      return (
        <>{copy.settings.settingsPanel.authenticatedAs(<ProviderStateId key="login">{row.login}</ProviderStateId>)}</>
      )
  }
}

export function ForgeActions({
  forge,
  row,
  server,
  onServer,
  onInstall,
  onSignIn,
  onCheck,
  onCancel,
}: {
  forge: VersionControlForgeId
  row: ForgeRow
  /** The Gitea or Forgejo server to sign in to. */
  server: string
  onServer: (server: string) => void
  onInstall: () => void
  onSignIn: () => void
  onCheck: () => void
  onCancel: () => void
}): React.JSX.Element | null {
  const name = forgeName(forge)
  switch (row.kind) {
    case 'checking':
    case 'signed-in':
      return null
    case 'probe-failed':
    case 'manual':
    case 'refused':
      return (
        <OutlineButton size="xs" onClick={onCheck}>
          {copy.actions.checkAgain}
        </OutlineButton>
      )
    case 'missing':
    case 'install-failed':
      return (
        <OutlineButton size="xs" onClick={onInstall} aria-label={words.installTool(name)}>
          {row.kind === 'missing' ? words.install : copy.actions.tryAgain}
        </OutlineButton>
      )
    case 'installing':
      return (
        <OutlineButton size="xs" busy disabled>
          {words.installingShort}
        </OutlineButton>
      )
    case 'signed-out':
    case 'sign-in-failed':
      return (
        <>
          {forge === 'tea' ? (
            <Input
              size="sm"
              fullWidth={false}
              className="w-40"
              aria-label={shared.serverAddress}
              value={server}
              spellCheck={false}
              onChange={(event) => onServer(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && serverHost(server)) onSignIn()
              }}
            />
          ) : null}
          <OutlineButton
            size="xs"
            onClick={onSignIn}
            disabled={forge === 'tea' && !serverHost(server)}
            aria-label={words.signInTo(name)}
          >
            {shared.signIn}
          </OutlineButton>
        </>
      )
    case 'signing-in': {
      const { url } = row
      return (
        <>
          <GhostButton size="xs" onClick={onCancel}>
            {shared.cancel}
          </GhostButton>
          {url ? (
            <OutlineButton size="xs" onClick={() => openLink(url)}>
              {shared.openPage}
            </OutlineButton>
          ) : null}
        </>
      )
    }
  }
}
