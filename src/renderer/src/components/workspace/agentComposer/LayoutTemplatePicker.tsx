import React from 'react'

import {
  ChipButton,
  ContextMenu,
  MENU_GROUP_LABEL_CLASS,
  MENU_LIST_CLASS,
  MenuItem,
  MenuOption,
  Popover,
  SideBySideGlyph,
  SlidingMenuRow,
  Tooltip,
  type PopoverTriggerArgs,
  type SlidingMenuPage,
} from '../../ui'
import { useOptionalConfirmDialog } from '../../ui/ConfirmDialog'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID, type ChatLayoutTemplate } from '../../../../../shared/workspace'
import { isPrebuiltLayoutTemplate, layoutTemplateById, layoutTemplateChoices } from '../pane/layoutTemplates'
import { copy } from '../../../../../shared/copy'

// The layout that a new chat opens with. It is set from New chat's "+" menu,
// where "+" ▸ Layout slides to a page that lists the templates that ship with
// the app, then the ones that the person saved from a chat's tab menu. Picking
// one sets it and closes the menu, and New chat remembers it for the chats
// that come after (`lastLayoutTemplateId`). While the pick is Conversation
// only, which is the default, the strip shows nothing. Once another template
// is picked, a glyph on the strip names it on hover and opens the same list.
// A saved template's row offers Rename and Delete on a right click, from
// either door; the ones that ship with the app offer neither.
//
// A schedule keeps a template of its own, which each run's chat opens with.
// The editor of a schedule hands the picker that one through
// `LayoutTemplateChoiceContext`, so that picking there changes the schedule
// and leaves New chat's remembered pick alone.

const words = copy.workspace.agentComposer.layoutTemplatePicker

/** The "+" menu's Layout page. */
export const LAYOUT_TEMPLATE_PAGE = 'layout-template'

const ROW_GLYPH = 'icon-sm shrink-0 text-[color:var(--text-muted)]'

/** The template that the picker stands on, by id, and what a pick does. */
export type LayoutTemplateChoice = { pickedId: string; pick: (id: string) => void }

/** A choice of its own for the picker, such as a schedule's. Without one, the picker sets New chat's remembered pick. */
export const LayoutTemplateChoiceContext = React.createContext<LayoutTemplateChoice | null>(null)

function useLayoutTemplateChoice(): LayoutTemplateChoice {
  const own = React.useContext(LayoutTemplateChoiceContext)
  const lastId = useWorkspaceStore((s) => s.appSettings.lastLayoutTemplateId)
  const setLastLayoutTemplate = useWorkspaceStore((s) => s.setLastLayoutTemplate)
  return own ?? { pickedId: lastId, pick: setLastLayoutTemplate }
}

/** The template that the chat opens with: the one picked, or Conversation only. */
function usePickedLayoutTemplate(): ChatLayoutTemplate {
  const saved = useWorkspaceStore((s) => s.appSettings.layoutTemplates)
  return layoutTemplateById(useLayoutTemplateChoice().pickedId, saved)
}

/** The template picked, when it is not Conversation only: the one the strip's glyph names. */
function useLayoutTemplateShown(): ChatLayoutTemplate | null {
  const picked = usePickedLayoutTemplate()
  return picked.id === CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID ? null : picked
}

/** Opens Rename and Delete for a saved template's row; undefined for a template that ships with the app. */
export type LayoutTemplateActionsOpener = (template: ChatLayoutTemplate) => React.MouseEventHandler | undefined

/**
 * Rename and Delete on a saved template's right click. The menu that this
 * draws has to sit outside the list that opened it: a press on the menu is a
 * press outside the list's popover, which closes the popover and would take
 * the menu with it before its click landed.
 */
export function useLayoutTemplateActions(): { open: LayoutTemplateActionsOpener; menu: React.ReactNode } {
  const renameLayoutTemplate = useWorkspaceStore((s) => s.renameLayoutTemplate)
  const deleteLayoutTemplate = useWorkspaceStore((s) => s.deleteLayoutTemplate)
  const dialog = useOptionalConfirmDialog()
  const [menu, setMenu] = React.useState<{ x: number; y: number; template: ChatLayoutTemplate } | null>(null)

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

  const open: LayoutTemplateActionsOpener = (template) =>
    dialog !== null && !isPrebuiltLayoutTemplate(template.id)
      ? (event) => {
          event.preventDefault()
          setMenu({ x: event.clientX, y: event.clientY, template })
        }
      : undefined

  return {
    open,
    menu: menu ? (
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
    ) : null,
  }
}

/** The templates, with the one picked marked. A row picks its template and closes the menu. */
function LayoutTemplateOptions({
  close,
  openActions,
}: {
  close: () => void
  openActions: LayoutTemplateActionsOpener
}): React.JSX.Element {
  const saved = useWorkspaceStore((s) => s.appSettings.layoutTemplates)
  const { pick } = useLayoutTemplateChoice()
  const picked = usePickedLayoutTemplate()
  return (
    <>
      {layoutTemplateChoices(saved).map((template) => (
        <MenuOption
          key={template.id}
          role="menuitemradio"
          selected={template.id === picked.id}
          tabIndex={-1}
          data-menu-item="true"
          data-layout-template-option={template.id}
          onClick={() => {
            pick(template.id)
            close()
          }}
          onContextMenu={openActions(template)}
        >
          <span className="block truncate">{template.name}</span>
        </MenuOption>
      ))}
    </>
  )
}

/** The "+" menu's Layout row: it slides to the page, and names the template picked when it is not Conversation only. */
export function LayoutTemplateRow(): React.JSX.Element {
  const shown = useLayoutTemplateShown()
  return (
    <SlidingMenuRow
      to={LAYOUT_TEMPLATE_PAGE}
      icon={<SideBySideGlyph className={ROW_GLYPH} />}
      hint={shown ? <span className="block max-w-[150px] truncate">{shown.name}</span> : undefined}
      data-composer-layout-template="true"
    >
      {words.layout}
    </SlidingMenuRow>
  )
}

/** The Layout page, by id; null for any other id. */
export function layoutTemplatePage(
  id: string,
  close: () => void,
  openActions: LayoutTemplateActionsOpener,
): SlidingMenuPage | null {
  if (id !== LAYOUT_TEMPLATE_PAGE) return null
  return {
    title: words.layoutThatNewChatsOpenWith,
    icon: <SideBySideGlyph className={ROW_GLYPH} />,
    content: <LayoutTemplateOptions close={close} openActions={openActions} />,
  }
}

/**
 * The layout glyph on New chat's strip, drawn only once a template other than
 * Conversation only is picked. Hovering it names the template, and clicking it
 * opens the list of templates, where picking Conversation only hides it again.
 */
export function LayoutTemplateChip(): React.JSX.Element | null {
  const shown = useLayoutTemplateShown()
  const actions = useLayoutTemplateActions()
  const [open, setOpen] = React.useState(false)
  // The popover's own close, which hands focus back to the trigger.
  const closeRef = React.useRef<PopoverTriggerArgs['closePopover'] | null>(null)
  if (!shown) return null
  return (
    <>
      <Popover
        open={open}
        onOpenChange={setOpen}
        ariaLabel={words.layoutThatNewChatsOpenWith}
        popupRole="menu"
        placement="top-start"
        surfaceClassName={`w-[240px] max-w-[calc(100vw-16px)] ${MENU_LIST_CLASS}`}
        onOpenAutoFocus={(surface) => surface.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()}
        renderTrigger={({ ref, triggerProps, togglePopover, closePopover }) => {
          closeRef.current = closePopover
          return (
            <Tooltip content={shown.name} placement="top" suppressed={open}>
              <ChipButton
                ref={ref}
                variant="raised"
                onClick={togglePopover}
                aria-label={`${words.layoutThatNewChatsOpenWith}: ${shown.name}`}
                data-layout-template-trigger={shown.id}
                {...triggerProps}
              >
                <SideBySideGlyph className="icon-xs shrink-0" />
              </ChipButton>
            </Tooltip>
          )
        }}
      >
        <div className={`${MENU_GROUP_LABEL_CLASS} pb-0.5 pt-1.5`}>{words.layoutThatNewChatsOpenWith}</div>
        <LayoutTemplateOptions close={() => closeRef.current?.()} openActions={actions.open} />
      </Popover>
      {actions.menu}
    </>
  )
}
