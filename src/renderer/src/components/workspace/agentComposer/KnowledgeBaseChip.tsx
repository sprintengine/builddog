import React from 'react'

import {
  ChipButton,
  KnowledgeGlyph,
  Popover,
  SlidingMenu,
  focusSlidingMenu,
  type PopoverPlacement,
  type PopoverTriggerArgs,
} from '../../ui'
import { MENU_LIST_CLASS } from '../../ui/menuClasses'
import { FrontTruncatedText } from '../../ui/FrontTruncatedText'
import { KnowledgeBaseKinds, knowledgeBasePage, knowledgeBaseShown, type KnowledgeBaseModel } from './KnowledgeBaseMenu'
import { copy } from '../../../../../shared/copy'

const words = copy.workspace.agentComposer.knowledgeBaseMenu

/**
 * The knowledge base's pages as a menu of their own, opening at the kinds,
 * which also offer "Don't use a knowledge base": New chat's chip, and
 * Settings ▸ Knowledge's Change and Set.
 */
export function KnowledgeBasePicker({
  model,
  placement,
  renderTrigger,
  offerNone = true,
}: {
  model: KnowledgeBaseModel
  /** "Don't use a knowledge base" among the kinds; off where a Remove sits beside the trigger. */
  offerNone?: boolean
  placement: Extract<PopoverPlacement, 'bottom-start' | 'top-start' | 'bottom-end'>
  renderTrigger: (trigger: PopoverTriggerArgs) => React.ReactElement
}): React.JSX.Element {
  const [open, setOpen] = React.useState(false)
  // The popover's own close, which hands focus back to the trigger: a pick
  // unmounts the row that had it.
  const closeRef = React.useRef<PopoverTriggerArgs['closePopover'] | null>(null)
  const close = () => closeRef.current?.()
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) model.load()
        setOpen(next)
      }}
      ariaLabel={words.knowledgeBase}
      popupRole="menu"
      placement={placement}
      surfaceClassName={`w-[320px] max-w-[calc(100vw-16px)] ${MENU_LIST_CLASS}`}
      onOpenAutoFocus={focusSlidingMenu}
      renderTrigger={(trigger) => {
        closeRef.current = trigger.closePopover
        return renderTrigger(trigger)
      }}
    >
      <SlidingMenu
        root={
          <>
            <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-meta font-medium text-[color:var(--text-strong)]">
              <KnowledgeGlyph className="icon-sm shrink-0 text-[color:var(--sem-color-pill-knowledge)]" />
              {words.knowledgeBase}
            </div>
            <KnowledgeBaseKinds model={model} close={close} offerNone={offerNone} />
          </>
        }
        page={(id) => knowledgeBasePage(id, model, { close, withKinds: false })}
      />
    </Popover>
  )
}

/**
 * New chat's knowledge chip, beside the worktree switch (owner ruling
 * 2026-12-03): shown once the project has a knowledge base, naming where it
 * is, its glyph in the knowledge pill's purple. It opens the knowledge pages
 * at the kinds.
 */
export function KnowledgeBaseChip({ model }: { model: KnowledgeBaseModel }): React.JSX.Element | null {
  const shown = knowledgeBaseShown(model)
  if (!shown) return null
  return (
    <KnowledgeBasePicker
      model={model}
      placement="top-start"
      renderTrigger={({ ref, triggerProps, togglePopover }) => (
        <ChipButton
          ref={(node: HTMLButtonElement | null) => {
            ref.current = node
          }}
          variant="raised"
          aria-label={words.chipLabel(shown)}
          onClick={togglePopover}
          data-knowledge-chip="true"
          {...triggerProps}
        >
          <KnowledgeGlyph className="icon-xs shrink-0 text-[color:var(--sem-color-pill-knowledge)]" />
          {/* A path's end says which folder it is, so its front gives way first. */}
          <span className="min-w-0 max-w-[220px]">
            <FrontTruncatedText text={shown} className="font-mono" />
          </span>
        </ChipButton>
      )}
    />
  )
}
