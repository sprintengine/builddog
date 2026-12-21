import React from 'react'

import {
  ComposerPlusGlyph,
  IconButton,
  Popover,
  SlidingMenu,
  focusSlidingMenu,
  type PopoverPlacement,
  type SlidingMenuPage,
} from '../../ui'
import { MENU_LIST_CLASS } from '../../ui/menuClasses'
import { ComposerOptions, type ComposerOptionsProps, type StartAs } from './ComposerOptionsMenu'
import { SkillsAndMcpsPicker, type SkillsAndMcpsPickerProps, type SkillsAndMcpsPickerTab } from './SkillsAndMcpsPicker'
import { schedulePage } from './schedule/ScheduleMenu'
import { KnowledgeBaseRow, knowledgeBasePage, type KnowledgeBaseModel } from './KnowledgeBaseMenu'
import { ContainerMenuRow, containerPage, type ContainerMenuModel } from './ContainerMenu'
import { LayoutTemplateRow, layoutTemplatePage, useLayoutTemplateActions } from './LayoutTemplatePicker'
import { copy } from '../../../../../shared/copy'

// The composer's "+" (owner ruling 2026-10-04): the round button at the start
// of the row under the prompt, the menu it opens, and the skills picker one of
// that menu's rows opens over the same "+". ONE assembly, because the New chat
// composer and an open conversation's composer must offer the same door, not
// two that resemble each other — the conversation's used to be a paperclip and
// a Skills chip side by side, which was the same two features spelled
// differently.
//
// Both popovers stand on one anchor, so the picker opens where the person was
// looking rather than from a row that has already gone with its menu.
//
// The menu is the kit's sliding menu (owner ruling 2026-12-03, "one sliding
// menu everywhere"): a row whose choice leads to another choice slides the menu
// to a page of its own rather than opening a second menu beside it, and Escape
// goes back a page before it closes the menu. Its rows are `ComposerOptions`,
// the first page.

/**
 * A group of rows the host adds at the foot of the menu's first page, and the
 * pages they slide to: an open chat's "This chat". `close` shuts the menu and
 * hands focus back to the "+".
 */
export type ComposerPlusMenuSection = {
  rows: (close: () => void) => React.ReactNode
  page: (id: string, close: () => void) => SlidingMenuPage | null
}

/** What the host may do to the menu from outside it: open it at one of its pages (the Actions card's Fork from…). */
export type ComposerPlusMenuHandle = {
  openAt: (path: readonly string[]) => void
  /** Focus the "+", where a card the menu opened hands focus back as it closes. */
  focus: () => void
  /** Open the skills and MCP servers picker at one of its tabs, over the "+". */
  openPicker: (tab: SkillsAndMcpsPickerTab) => void
}

/** Only a conversation: the shape a running chat passes, where how it started is settled. */
const CONVERSATION_ONLY: ReadonlySet<StartAs> = new Set<StartAs>(['conversation'])

export type ComposerPlusMenuProps = {
  /** Which side the menu and the picker open on; they flip when there is no room. */
  placement: Extract<PopoverPlacement, 'bottom-start' | 'top-start'>
  /**
   * The "Start as" tiles. Absent, the launch is a conversation and nothing
   * else, and the menu draws no tiles (one kind on offer is not a choice).
   */
  startAs?: { kind: StartAs; offered: ReadonlySet<StartAs>; onStartAs: (kind: StartAs) => void }
  /** Attach files; absent where the composer takes none. */
  onAttach?: ComposerOptionsProps['onAttach']
  /** The schedule row and its pages; absent where scheduling is not offered. */
  schedule?: ComposerOptionsProps['schedule']
  /**
   * The skills (and, where offered, MCP servers) picker the menu's row opens.
   * Absent where the composer reads none, and the row is not drawn.
   */
  skills?: Omit<SkillsAndMcpsPickerProps, 'open' | 'onOpenChange' | 'renderTrigger' | 'placement' | 'initialTab'>
  /**
   * An open chat's Skills card: the row opens it in place of the picker, so
   * the row and the Skills pill open the same card (owner, 2026-12-03). The
   * card's MCP servers link opens the MCP card; the picker stays for New chat.
   */
  onOpenSkillsCard?: () => void
  /** The side question row; absent where the chat answers none (and in New chat, which has nothing to ask about). */
  sideQuestion?: ComposerOptionsProps['sideQuestion']
  /** The open chat's "This chat" group and its pages; absent in New chat. */
  thisChat?: ComposerPlusMenuSection | null
  /**
   * The project's knowledge base on the machine the chat runs on: a row that
   * slides to its kinds, and each kind to its choices. Absent where there is
   * no project folder to keep one for.
   */
  knowledge?: KnowledgeBaseModel | null
  /**
   * The knowledge base's MCP servers page offers "Add a server", which goes
   * where every "Add a server" goes: the Extensions page on its MCP servers
   * filter. Absent where the chat runs on another machine, since a server
   * added on this one would not reach it.
   */
  onAddServer?: () => void
  /**
   * Where a new chat runs, in or out of a container: a row that slides to the
   * machine outside a container, each container, and each place that can
   * make a fresh one. New chat only, since a chat cannot change machine once it has started.
   */
  container?: ContainerMenuModel | null
  /**
   * The layout that a new chat opens with: a row that slides to the layout
   * templates. New chat only, and not for a scheduled agent, which has no
   * chat yet to lay out.
   */
  layoutTemplates?: boolean
}

function ComposerPlusMenuView(
  {
    placement,
    startAs,
    onAttach,
    schedule,
    skills,
    onOpenSkillsCard,
    sideQuestion,
    thisChat,
    knowledge,
    onAddServer,
    container,
    layoutTemplates = false,
  }: ComposerPlusMenuProps,
  handle: React.ForwardedRef<ComposerPlusMenuHandle>,
) {
  const [optionsOpen, setOptionsOpen] = React.useState(false)
  // The pages the menu opens at, read by the sliding menu as it mounts: the
  // first page unless the host asked for a deeper one.
  const [openPath, setOpenPath] = React.useState<readonly string[] | undefined>(undefined)
  React.useImperativeHandle(
    handle,
    () => ({
      openAt: (path) => {
        setSkillsOpen(false)
        knowledge?.load()
        setOpenPath(path)
        setOptionsOpen(true)
      },
      focus: () => triggerRef.current?.focus(),
      openPicker: (tab) => {
        setOptionsOpen(false)
        setOpenPath(undefined)
        setPickerTab(tab)
        setSkillsOpen(true)
      },
    }),
    [knowledge],
  )
  const [skillsOpen, setSkillsOpen] = React.useState(false)
  const [pickerTab, setPickerTab] = React.useState<SkillsAndMcpsPickerTab>('skills')
  // The "+" itself, so a pick from its menu hands focus back to it: the row
  // picked unmounts with the menu, and focus would otherwise fall to the page.
  const triggerRef = React.useRef<HTMLButtonElement | null>(null)
  const close = () => {
    setOptionsOpen(false)
    setOpenPath(undefined)
    triggerRef.current?.focus()
  }
  // Rename and Delete on a saved template's right click. Their menu is drawn
  // beside the "+" menu, not inside it, so it outlives the "+" menu, which
  // closes on the press that picks one of them.
  const templateActions = useLayoutTemplateActions()
  const skillsCount = skills ? skills.skills.length + (skills.includeMcps === false ? 0 : skills.mcpServers.length) : 0
  return (
    <>
      <Popover
        open={optionsOpen}
        onOpenChange={(next) => {
          if (next) {
            setSkillsOpen(false)
            // Read where the knowledge base is as the menu opens, so its row
            // says it and its pages offer what that machine has.
            knowledge?.load()
          }
          // Opened by the "+" itself: at the first page.
          else setOpenPath(undefined)
          setOptionsOpen(next)
        }}
        ariaLabel={copy.workspace.agentComposer.composerPlusMenu.options}
        popupRole="menu"
        placement={placement}
        surfaceClassName={`w-[304px] ${MENU_LIST_CLASS}`}
        // Module-level and so stable: the popover runs it whenever it changes
        // while open, and an inline one pulled focus back to the checked row
        // from wherever the arrows had moved it.
        onOpenAutoFocus={focusSlidingMenu}
        renderTrigger={({ ref: optionsRef, triggerProps, togglePopover }) => {
          const plus = (anchor: (node: HTMLButtonElement | null) => void) => (
            <IconButton
              ref={anchor}
              size="md"
              aria-label={copy.workspace.agentComposer.composerPlusMenu.options}
              onClick={togglePopover}
              data-composer-options="true"
              className="shrink-0"
              {...triggerProps}
            >
              <ComposerPlusGlyph className="icon-sm" />
            </IconButton>
          )
          return skills ? (
            <SkillsAndMcpsPicker
              {...skills}
              placement={placement}
              initialTab={pickerTab}
              open={skillsOpen}
              onOpenChange={setSkillsOpen}
              renderTrigger={({ ref: skillsRef }) =>
                plus((node) => {
                  optionsRef.current = node
                  skillsRef.current = node
                  triggerRef.current = node
                })
              }
            />
          ) : (
            plus((node) => {
              optionsRef.current = node
              triggerRef.current = node
            })
          )
        }}
      >
        <SlidingMenu
          initialPath={openPath}
          root={
            <ComposerOptions
              startAs={startAs?.kind ?? 'conversation'}
              offered={startAs?.offered ?? CONVERSATION_ONLY}
              onStartAs={startAs?.onStartAs ?? (() => undefined)}
              onAttach={onAttach}
              onSkills={
                onOpenSkillsCard
                  ? onOpenSkillsCard
                  : skills
                    ? () => {
                        setPickerTab('skills')
                        setSkillsOpen(true)
                      }
                    : undefined
              }
              skillsCount={skillsCount}
              schedule={schedule}
              sideQuestion={sideQuestion}
              knowledge={knowledge ? <KnowledgeBaseRow model={knowledge} /> : undefined}
              container={container ? <ContainerMenuRow model={container} /> : undefined}
              layoutTemplate={layoutTemplates ? <LayoutTemplateRow /> : undefined}
              thisChat={thisChat ? thisChat.rows(close) : undefined}
              close={close}
            />
          }
          // The Schedule row's pages, This chat's, the knowledge base's, the
          // container's, then the layout's: their ids do not overlap.
          page={(id) =>
            (schedule ? schedulePage(id, schedule, close) : null) ??
            (thisChat ? thisChat.page(id, close) : null) ??
            (knowledge
              ? knowledgeBasePage(id, knowledge, {
                  close,
                  ...(onAddServer ? { onAddServer } : {}),
                })
              : null) ??
            (container ? containerPage(id, container, close) : null) ??
            (layoutTemplates ? layoutTemplatePage(id, close, templateActions.open) : null)
          }
        />
      </Popover>
      {templateActions.menu}
    </>
  )
}

// Memoized: an open chat re-renders its composer row on every streamed token,
// and the "+" has nothing to redraw until one of its own props changes.
export const ComposerPlusMenu = React.memo(React.forwardRef(ComposerPlusMenuView))
