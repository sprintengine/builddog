import { useState } from 'react'
import { copy } from '../../../../src/shared/copy'
import {
  ContextMenu,
  DescribedMenuItem,
  MenuDivider,
  MenuFlyoutItem,
  MenuItem,
  MenuSwatchRow,
  ProjectColorSwatchRow,
} from '@renderer/components/ui/ContextMenu'
import { EditChangelistGlyph, GearGlyph } from '@renderer/components/ui/GitActionGlyphs'
import { FilterMenu } from '@renderer/components/ui/FilterMenu'
import { MenuOption } from '@renderer/components/ui/MenuOption'
import { MenuTick } from '@renderer/components/ui/MenuTick'
import { OutlineButton } from '@renderer/components/ui/Buttons'
import { OverflowMenu } from '@renderer/components/ui/OverflowMenu'
import { PointerPopover } from '@renderer/components/ui/PointerPopover'
import { Popover } from '@renderer/components/ui/Popover'
import { SlidingMenu, SlidingMenuRow } from '@renderer/components/ui/SlidingMenu'
import { UseSkillInAgentMenu } from '@renderer/components/ui/UseSkillInAgentMenu'
import { LONG, focus, hover, noop, within, type Specimen } from '../specimen'

function OpenedPopover({ material }: { material?: 'glass' }) {
  const [open, setOpen] = useState(false)
  return (
    <div style={{ padding: 48 }}>
      <Popover
        open={open}
        onOpenChange={setOpen}
        ariaLabel="Machines"
        popupRole="dialog"
        material={material}
        renderTrigger={({ ref, triggerProps, togglePopover }) => (
          <OutlineButton ref={ref} {...triggerProps} onClick={togglePopover}>
            Machines
          </OutlineButton>
        )}
      >
        <div style={{ padding: 12, width: 220 }}>Two machines are on.</div>
      </Popover>
      <p>{LONG}</p>
    </div>
  )
}

const option =
  (props: object, text = 'mac-mini') =>
  () => (
    <div role="listbox" aria-label="Machines">
      <MenuOption role="option" {...props}>
        {text}
      </MenuOption>
    </div>
  )

export const specimens: Specimen[] = [
  {
    name: 'ContextMenu',
    covers: ['ContextMenu', 'MenuItem', 'DescribedMenuItem', 'MenuDivider', 'MenuSwatchRow', 'ProjectColorSwatchRow'],
    draw: () => (
      <ContextMenu x={48} y={24} ariaLabel="Chat" onClose={noop}>
        <MenuItem onClick={noop} icon={<EditChangelistGlyph className="icon-xs" />} shortcut="F2">
          Rename
        </MenuItem>
        <MenuItem onClick={noop} hint="3 files">
          With a hint
        </MenuItem>
        <MenuItem onClick={noop} checked>
          Ticked
        </MenuItem>
        <MenuItem onClick={noop} checked={false}>
          Not ticked
        </MenuItem>
        <MenuItem onClick={noop} disabled>
          Disabled
        </MenuItem>
        <DescribedMenuItem onClick={noop} tooltip="Puts it away until a time that you pick">
          Snooze
        </DescribedMenuItem>
        <MenuItem onClick={noop}>{LONG}</MenuItem>
        <MenuFlyoutItem label="Move to" ariaLabel="Move to">
          <MenuItem onClick={noop}>mac-mini</MenuItem>
        </MenuFlyoutItem>
        <MenuDivider />
        <MenuSwatchRow label="Colour" value="blue" onPick={noop} onClear={noop} />
        <ProjectColorSwatchRow value={null} automaticColor={200} onPick={noop} />
        <MenuDivider />
        <MenuItem onClick={noop} variant="danger">
          Delete
        </MenuItem>
      </ContextMenu>
    ),
    steps: [{ hover: 'Rename' }],
  },
  {
    name: 'MenuFlyoutItem',
    covers: ['MenuFlyoutItem'],
    draw: () => (
      <ContextMenu x={48} y={48} ariaLabel="Chat" onClose={noop}>
        <MenuItem onClick={noop}>Rename</MenuItem>
        <MenuFlyoutItem label="Move to" ariaLabel="Move to" icon={<GearGlyph className="icon-xs" />}>
          <MenuItem onClick={noop}>mac-mini</MenuItem>
          <MenuItem onClick={noop}>build-box</MenuItem>
        </MenuFlyoutItem>
        <MenuItem onClick={noop}>Delete</MenuItem>
      </ContextMenu>
    ),
    steps: [{ click: 'Move to' }],
  },
  {
    name: 'ContextMenu-at-the-corner',
    covers: ['ContextMenu'],
    draw: () => (
      <ContextMenu x={990} y={630} ariaLabel="Chat" onClose={noop}>
        <MenuItem onClick={noop}>Rename</MenuItem>
        <MenuItem onClick={noop}>Delete</MenuItem>
      </ContextMenu>
    ),
  },
  {
    name: 'MenuOption',
    covers: ['MenuOption', 'MenuTick'],
    cells: {
      default: within(220, option({})),
      selected: within(220, option({ selected: true })),
      'with more': within(220, option({ icon: <GearGlyph className="icon-xs" />, trailing: 'on' })),
      'a mark of its own': within(220, option({ ownMark: true, trailing: <MenuTick on /> })),
      disabled: within(220, option({ disabled: true })),
      hover: { ...hover(option({}), 'button'), width: 220 },
      focus: { ...focus(option({}), 'button'), width: 220 },
      'long text': within(220, option({}, LONG)),
    },
  },
  {
    name: 'OverflowMenu',
    covers: ['OverflowMenu'],
    draw: () => (
      <div style={{ padding: 48 }}>
        <OverflowMenu
          ariaLabel="More"
          align="start"
          items={[
            { kind: 'heading', id: 'h', label: 'This chat' },
            { id: 'rename', label: 'Rename', shortcut: 'F2', onSelect: noop },
            { id: 'off', label: 'Export', disabled: true, onSelect: noop },
            { kind: 'swatch', id: 'swatch', label: 'Colour', value: null, onPick: noop, onClear: noop },
            { kind: 'separator', id: 's' },
            { id: 'delete', label: 'Delete', destructive: true, onSelect: noop },
          ]}
        />
      </div>
    ),
    steps: [{ click: 'More' }],
  },
  {
    name: 'FilterMenu',
    covers: ['FilterMenu'],
    draw: () => (
      <div style={{ padding: 48 }}>
        <FilterMenu
          ariaLabel="Filter"
          groups={[
            {
              label: 'Show',
              value: 'waiting',
              defaultValue: 'all',
              onChange: noop,
              items: [
                { value: 'all', label: 'All' },
                { value: 'waiting', label: 'Waiting', hint: '3' },
              ],
            },
            {
              kind: 'checks',
              label: 'Machines',
              onToggle: noop,
              items: [
                { value: 'a', label: 'mac-mini', checked: true, defaultChecked: true },
                { value: 'b', label: 'build-box', checked: false, defaultChecked: true },
              ],
            },
          ]}
        />
      </div>
    ),
    steps: [{ click: copy.ui.filterMenu.filtersActive('Filter') }],
  },
  {
    name: 'SlidingMenu',
    covers: ['SlidingMenu', 'SlidingMenuRow'],
    draw: () => (
      <PointerPopover x={48} y={48} ariaLabel="Account" onClose={noop}>
        <SlidingMenu
          root={
            <>
              <SlidingMenuRow to="machines" hint="2 on">
                Machines
              </SlidingMenuRow>
              <MenuItem onClick={noop}>Settings</MenuItem>
              <SlidingMenuRow to="off" disabled>
                Not here
              </SlidingMenuRow>
            </>
          }
          page={(id) =>
            id === 'machines' ? { title: 'Machines', content: <MenuItem onClick={noop}>mac-mini</MenuItem> } : null
          }
        />
      </PointerPopover>
    ),
  },
  {
    name: 'SlidingMenu-second-page',
    covers: ['SlidingMenu'],
    draw: () => (
      <PointerPopover x={48} y={48} ariaLabel="Account" onClose={noop}>
        <SlidingMenu
          initialPath={['machines']}
          root={<SlidingMenuRow to="machines">Machines</SlidingMenuRow>}
          page={() => ({ title: 'Machines', content: <MenuItem onClick={noop}>mac-mini</MenuItem> })}
        />
      </PointerPopover>
    ),
  },
  { name: 'Popover', covers: ['Popover'], draw: () => <OpenedPopover />, steps: [{ click: 'Machines' }] },
  {
    name: 'Popover-glass',
    covers: ['Popover'],
    draw: () => <OpenedPopover material="glass" />,
    steps: [{ click: 'Machines' }],
  },
  {
    name: 'PointerPopover',
    covers: ['PointerPopover'],
    draw: () => (
      <PointerPopover x={48} y={48} ariaLabel="About this chat" popupRole="dialog" onClose={noop}>
        <div style={{ padding: 12, width: 220 }}>{LONG}</div>
      </PointerPopover>
    ),
  },
  {
    name: 'UseSkillInAgentMenu',
    covers: ['UseSkillInAgentMenu'],
    cells: {
      default: () => <UseSkillInAgentMenu skillName="changelog" onUse={noop} />,
      primary: () => <UseSkillInAgentMenu skillName="changelog" onUse={noop} emphasis="primary" size="md" />,
      unavailable: () => (
        <UseSkillInAgentMenu skillName="changelog" onUse={noop} unavailableReason="Install it first." />
      ),
    },
  },
]
