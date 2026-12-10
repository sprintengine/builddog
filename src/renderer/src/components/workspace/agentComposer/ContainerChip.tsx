import React from 'react'

import { ChipButton, ContainerGlyph, Popover, SlidingMenu, focusSlidingMenu, type PopoverTriggerArgs } from '../../ui'
import { MENU_LIST_CLASS } from '../../ui/menuClasses'
import { ChipCaretGlyph } from './agentSpawnShared'
import { containerPage, containerWhere, ContainerOptions, type ContainerMenuModel } from './ContainerMenu'
import { copy } from '../../../../../shared/copy'

const words = copy.workspace.agentComposer.containerMenu

/**
 * The cube on New chat's strip (docs/design/container-chats.md): drawn only
 * once a container is picked, or a fresh one, and in the machine chip's place, because a
 * container is the machine the chat runs on. It names the container and where
 * it runs, and opens the "+" menu's Container page as a menu of its own: the
 * machine outside a container, each container, and New container…. With no
 * container picked, the strip shows the machine chip and no cube.
 */
export function ContainerChip({ model }: { model: ContainerMenuModel }): React.JSX.Element | null {
  const [open, setOpen] = React.useState(false)
  // The popover's own close, which hands focus back to the trigger: a pick
  // unmounts the row that had it.
  const closeRef = React.useRef<PopoverTriggerArgs['closePopover'] | null>(null)
  const close = () => closeRef.current?.()
  // A container picked, or a fresh one to be made for the chat as it starts.
  const fresh = model.fresh.selected
  const shown = model.selected
    ? { label: model.selected.label, where: containerWhere(model, model.selected) }
    : fresh
      ? { label: words.freshContainer, where: fresh.where }
      : null
  if (!shown) return null
  const { label, where } = shown
  return (
    <span data-container-chip="on" className="inline-flex min-w-0 shrink-0 items-center">
      <Popover
        open={open}
        onOpenChange={setOpen}
        ariaLabel={words.whereThisChatRuns}
        popupRole="menu"
        placement="bottom-start"
        // The "+" menu's width, so the New container page reads the same from either door.
        surfaceClassName={`w-[304px] max-w-[calc(100vw-16px)] ${MENU_LIST_CLASS}`}
        onOpenAutoFocus={focusSlidingMenu}
        renderTrigger={({ ref, triggerProps, togglePopover, closePopover }) => {
          closeRef.current = closePopover
          return (
            <ChipButton
              ref={ref}
              variant="raised"
              pressed
              aria-label={fresh && !model.selected ? words.freshChipLabel(where) : words.chipLabel(label, where)}
              onClick={togglePopover}
              data-container-trigger="true"
              {...triggerProps}
            >
              {/* Still, whatever the container is doing (owner ruling 2026-11-15). */}
              <ContainerGlyph className="icon-xs shrink-0" />
              <span className="max-w-[160px] truncate" data-container-name="true">
                {label}
              </span>
              <span className="max-w-[120px] truncate text-[color:var(--text-subtle)]">{words.onWhere(where)}</span>
              <ChipCaretGlyph />
            </ChipButton>
          )
        }}
      >
        <SlidingMenu
          root={
            <>
              <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-1.5 text-meta font-medium text-[color:var(--text-strong)]">
                <ContainerGlyph className="icon-sm shrink-0 text-[color:var(--text-muted)]" />
                {words.whereThisChatRuns}
              </div>
              <ContainerOptions model={model} close={close} />
            </>
          }
          page={(id) => containerPage(id, model, close, { withOptions: false })}
        />
      </Popover>
    </span>
  )
}
