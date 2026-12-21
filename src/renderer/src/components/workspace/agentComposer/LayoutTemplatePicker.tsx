import React from 'react'

import {
  ChipButton,
  ContextMenu,
  MENU_LIST_CLASS,
  MenuItem,
  MenuOption,
  Popover,
  SideBySideGlyph,
  Tooltip,
  type PopoverTriggerArgs,
} from '../../ui'
import { useOptionalConfirmDialog } from '../../ui/ConfirmDialog'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ChatLayoutTemplate } from '../../../../../shared/workspace'
import { isPrebuiltLayoutTemplate, layoutTemplateById, layoutTemplateChoices } from '../pane/layoutTemplates'
import { ChipCaretGlyph } from './agentSpawnShared'
import { copy } from '../../../../../shared/copy'

const words = copy.workspace.agentComposer.layoutTemplatePicker

/**
 * The layout the new chat opens with, in New chat's context strip: the kit's
 * quiet chip with the template's name, as every control in the strip is. It
 * lists the templates that ship with the app, then the ones the person saved
 * from a chat's tab menu, and it starts on the one that New chat last started
 * a chat with. A saved template's row offers Rename and Delete on a right
 * click; the ones that ship with the app offer neither.
 */
export function LayoutTemplatePicker(): React.JSX.Element {
  const saved = useWorkspaceStore((s) => s.appSettings.layoutTemplates)
  const lastId = useWorkspaceStore((s) => s.appSettings.lastLayoutTemplateId)
  const setLastLayoutTemplate = useWorkspaceStore((s) => s.setLastLayoutTemplate)
  const renameLayoutTemplate = useWorkspaceStore((s) => s.renameLayoutTemplate)
  const deleteLayoutTemplate = useWorkspaceStore((s) => s.deleteLayoutTemplate)
  const dialog = useOptionalConfirmDialog()
  const picked = layoutTemplateById(lastId, saved)
  const [open, setOpen] = React.useState(false)
  const [menu, setMenu] = React.useState<{ x: number; y: number; template: ChatLayoutTemplate } | null>(null)
  // The popover's own close, which hands focus back to the trigger.
  const closeRef = React.useRef<PopoverTriggerArgs['closePopover'] | null>(null)

  const rename = async (template: ChatLayoutTemplate) => {
    const name = await dialog?.prompt({
      title: words.renameTemplate,
      inputLabel: words.name,
      initialValue: template.name,
      required: true,
      confirmLabel: words.renameConfirm,
    })
    if (name) renameLayoutTemplate(template.id, name)
  }
  const remove = async (template: ChatLayoutTemplate) => {
    const confirmed = await dialog?.confirm({
      title: words.deleteTemplate(template.name),
      confirmLabel: words.delete,
      tone: 'danger',
    })
    if (confirmed) deleteLayoutTemplate(template.id)
  }

  return (
    <>
      <Popover
        open={open}
        onOpenChange={setOpen}
        ariaLabel={words.layoutOfTheNewChat}
        popupRole="menu"
        placement="top-start"
        surfaceClassName={`w-[240px] max-w-[calc(100vw-16px)] ${MENU_LIST_CLASS}`}
        onOpenAutoFocus={(surface) => surface.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()}
        renderTrigger={({ ref, triggerProps, togglePopover, closePopover }) => {
          closeRef.current = closePopover
          return (
            <Tooltip content={words.theLayoutTheChatOpens} placement="top" suppressed={open}>
              <ChipButton
                ref={ref}
                variant="raised"
                onClick={togglePopover}
                aria-label={`${words.layoutOfTheNewChat}: ${picked.name}`}
                data-layout-template-trigger={picked.id}
                {...triggerProps}
              >
                <SideBySideGlyph className="icon-xs shrink-0" />
                {picked.name}
                <ChipCaretGlyph />
              </ChipButton>
            </Tooltip>
          )
        }}
      >
        {layoutTemplateChoices(saved).map((template) => {
          const managed = dialog !== null && !isPrebuiltLayoutTemplate(template.id)
          return (
            <MenuOption
              key={template.id}
              role="menuitemradio"
              selected={template.id === picked.id}
              tabIndex={-1}
              data-menu-item="true"
              data-layout-template-option={template.id}
              onClick={() => {
                setLastLayoutTemplate(template.id)
                closeRef.current?.()
              }}
              onContextMenu={
                managed
                  ? (event) => {
                      event.preventDefault()
                      setMenu({ x: event.clientX, y: event.clientY, template })
                    }
                  : undefined
              }
            >
              <span className="block truncate">{template.name}</span>
            </MenuOption>
          )
        })}
      </Popover>
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          ariaLabel={words.templateActions(menu.template.name)}
          onClose={() => setMenu(null)}
        >
          <MenuItem
            onClick={() => {
              setMenu(null)
              void rename(menu.template)
            }}
          >
            {words.rename}
          </MenuItem>
          <MenuItem
            variant="danger"
            onClick={() => {
              setMenu(null)
              void remove(menu.template)
            }}
          >
            {words.delete}
          </MenuItem>
        </ContextMenu>
      ) : null}
    </>
  )
}
