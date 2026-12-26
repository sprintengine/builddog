import React, { useId, type JSX } from 'react'

import type { ThirdPartyModuleView } from '../../../../shared/modules/manifest'
import { extensionApprovalCopy, grantsFullAccess } from '../../../../shared/modules/permissions'
import { AccessCareList, AccessChips, InlineNotice, type AccessItem, Heading } from '../ui'
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from '../ui/Modal'
import { copy } from '../../../../shared/copy'
import { extensionHookApprovalLines } from '../../../../../packages/extension-sdk/src/hooks'
import { agentContributionLines } from './extensionContributions'
import { AgentContributionList } from './AgentContributionList'
import { extensionReplacementLines } from '../../modules/extension-replacements'

// Review, then approve and turn on, in one step. The dialog is the consent:
// the machine that the extension is installed on, this computer or another
// machine by the name that its server gives itself (its worker runs there,
// and the approval is kept there, whichever computer the window is on);
// what the extension is (its tier, said plainly: a worker's code runs with full
// access to that machine, a ui extension's runs isolated unless it asks to
// change project files, which is full access too), what needs care with a short why for each,
// the rest as quiet pills, and for an update, what it asks beyond what was
// approved before, what it hands agents and chats: a local MCP server's
// whole command line and environment, and which of
// Studio's own actions it runs in place of (a key the person knows as
// Studio's, now running the extension's code). Approving
// names the fingerprint the person was shown, so a change since is refused
// rather than approved unseen.

function ReviewSection({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return (
    <section aria-label={title}>
      <div className="mb-1.5">
        <Heading step="group">{title}</Heading>
      </div>
      {children}
    </section>
  )
}

function ReviewList({ title, children }: { title: string; children: React.ReactNode }): JSX.Element {
  return (
    <ReviewSection title={title}>
      <ul className="list-disc space-y-0.5 pl-5 text-body text-[color:var(--text-strong)]">{children}</ul>
    </ReviewSection>
  )
}

export type ApprovalReviewDialogProps = {
  module: ThirdPartyModuleView | null
  /**
   * The machine that it is installed on: empty for the window's own server,
   * which the dialog calls this computer, else the name that the server gives
   * itself (`extension.installed`).
   */
  machine: string
  /** The extension's mark, as its row draws it. */
  icon: React.ReactNode
  /** "acme · GitHub · v1". */
  meta: string
  care: AccessItem[]
  standard: AccessItem[]
  busy: boolean
  onCancel: () => void
  onApprove: () => void
}

export function ApprovalReviewDialog({
  module,
  machine,
  icon,
  meta,
  care,
  standard,
  busy,
  onCancel,
  onApprove,
}: ApprovalReviewDialogProps): JSX.Element | null {
  const titleId = useId()
  if (!module) return null
  const approval = module.approval
  const growth = approval.state === 'pending' ? approval.growth : undefined
  const ready = !busy && approval.state === 'pending'
  const t = copy.settings.approvalReviewDialog
  const hooks = module.extension.contributes.hooks ?? []
  const hookLines = extensionHookApprovalLines(hooks.map((hook) => hook.point))
  const failsClosed = hooks.some((hook) => hook.onError === 'deny' && !hook.point.endsWith('.after'))
  const replacements = extensionReplacementLines(module.extension)
  // Every skill and MCP server it hands agents, the local servers' command
  // lines included: what approving lets run.
  const agentLines = agentContributionLines(module.extension, module.ignoredSkillKeys)
  const localServers = agentLines.some((line) => line.kind === 'mcp-local')
  const consent = extensionApprovalCopy(module.extension.tier, module.extension.permissions, { localServers }, machine)
  return (
    <Modal open onClose={onCancel} labelledBy={titleId} size="standard">
      <ModalHeader
        title={growth ? t.approveAgain(module.manifest.displayName) : t.approve(module.manifest.displayName)}
        titleId={titleId}
        subtitle={meta}
        leading={icon}
      />
      <ModalBody className="space-y-4">
        {module.extension.tier === 'worker' ||
        localServers ||
        (module.extension.tier === 'ui' && grantsFullAccess(module.extension.permissions)) ? (
          <InlineNotice tone="warn">{consent}</InlineNotice>
        ) : (
          <p className="text-body text-[color:var(--text-default)]">{consent}</p>
        )}
        {module.development ? (
          <InlineNotice tone="warn">
            {t.aDevelopmentFolder(module.development.folder, module.development.waiting, module.development.overrides)}
          </InlineNotice>
        ) : null}
        {growth && growth.length > 0 ? (
          <ReviewList title={t.newInThisVersion}>
            {growth.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ReviewList>
        ) : null}
        {module.extension.contributes.customEditors.length > 0 ? (
          <ReviewList title={t.opensFiles}>
            {module.extension.contributes.customEditors.map((editor) => (
              <li key={editor.id}>
                {t.editorOpens(editor.title, [...(editor.extensions ?? []), ...(editor.filenames ?? [])].join(', '))}
              </li>
            ))}
          </ReviewList>
        ) : null}
        {replacements.length > 0 ? (
          <ReviewList title={t.takesOver}>
            {replacements.map((line) => (
              <li key={line.commandId}>{t.runsInPlaceOf(line.title, line.builtInTitle)}</li>
            ))}
            <li>{t.takesOverFallsBack}</li>
          </ReviewList>
        ) : null}
        {hookLines.length > 0 ? (
          <ReviewList title={t.hooks}>
            {hookLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {failsClosed ? <li>{t.hooksFailClosed}</li> : null}
            {/* An extension runs on the server that it is installed on, and
                  a chat on another machine meets none of its hooks. */}
            <li>{t.hooksThisMachineOnly(machine)}</li>
          </ReviewList>
        ) : null}
        {agentLines.length > 0 ? (
          <ReviewSection title={t.forAgents}>
            <AgentContributionList lines={agentLines} label={t.forAgents} />
          </ReviewSection>
        ) : null}
        {care.length > 0 ? (
          <section
            aria-label={t.needsCare}
            className="rounded-md border border-[color:var(--border-default)] px-3 pb-3 pt-2.5"
          >
            <div className="mb-2">
              <Heading step="group">{t.needsCare}</Heading>
            </div>
            <AccessCareList items={care} ariaLabel={t.needsCare} />
          </section>
        ) : null}
        {standard.length > 0 ? (
          <ReviewSection title={care.length > 0 ? t.also : t.access}>
            <AccessChips items={standard} ariaLabel={care.length > 0 ? t.also : t.access} />
          </ReviewSection>
        ) : null}
      </ModalBody>
      <ModalFooter>
        <ModalButton variant="ghost" onClick={onCancel}>
          {t.cancel}
        </ModalButton>
        <ModalButton variant="primary" disabled={!ready} onClick={onApprove}>
          {t.approveAndTurnOn}
        </ModalButton>
      </ModalFooter>
    </Modal>
  )
}
