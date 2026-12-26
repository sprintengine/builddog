import { useState } from 'react'
import { GearGlyph, NextFileGlyph, PreviousFileGlyph, SideBySideGlyph } from '@renderer/components/ui/GitActionGlyphs'
import { FileTypeGlyph } from '@renderer/components/ui/FileTypeGlyph'
import { IconButton, OutlineButton } from '@renderer/components/ui/Buttons'
import { Pager } from '@renderer/components/ui/Pager'
import { PanelHeader } from '@renderer/components/ui/PanelHeader'
import { RowButton } from '@renderer/components/ui/RowButton'
import { Heading, Section } from '@renderer/components/ui/Section'
import { TabPanel, Tabs, TabsScroller } from '@renderer/components/ui/Tabs'
import { Toolbar, ToolbarButton, ToolbarDivider, ToolbarSpacer } from '@renderer/components/ui/Toolbar'
import { WorkspacePanel } from '@renderer/components/ui/WorkspacePanel'
import { LONG, focus, hover, noop, within, type Specimen } from '../specimen'

const tabs = [
  { id: 'chat', label: 'Chat' },
  { id: 'files', label: 'Files', count: 12 },
  { id: 'waiting', label: 'Waiting', badgeCount: 3, badgeLabel: '3 waiting' },
  { id: 'off', label: 'Off', disabled: true },
]

function Tabbed(props: Partial<Parameters<typeof Tabs>[0]>) {
  const [value, setValue] = useState('chat')
  return <Tabs ariaLabel="Views" items={tabs} value={value} onChange={setValue} {...props} />
}

const bar = (edge: 'rule' | 'none') => () => (
  <Toolbar ariaLabel="Changes" edge={edge}>
    <ToolbarButton ariaLabel="Previous file" onClick={noop}>
      <PreviousFileGlyph className="icon-sm" />
    </ToolbarButton>
    <ToolbarButton ariaLabel="Next file" disabled>
      <NextFileGlyph className="icon-sm" />
    </ToolbarButton>
    <ToolbarDivider />
    <ToolbarButton ariaLabel="Side by side" pressed onClick={noop}>
      <SideBySideGlyph className="icon-sm" />
    </ToolbarButton>
    <ToolbarSpacer />
    <ToolbarButton ariaLabel="Options" menu expanded={false} onClick={noop}>
      <GearGlyph className="icon-sm" />
    </ToolbarButton>
  </Toolbar>
)

export const specimens: Specimen[] = [
  {
    name: 'Tabs',
    covers: ['Tabs', 'TabsScroller', 'TabPanel'],
    cells: {
      default: within(460, () => (
        <>
          <Tabbed idPrefix="views" />
          <TabPanel idPrefix="views" tabId="chat" active>
            What the tab shows
          </TabPanel>
        </>
      )),
      'no line under': within(460, () => <Tabbed borderless />),
      files: within(460, () => (
        <Tabbed
          onCloseItem={noop}
          items={[
            { id: 'chat', label: 'server.ts', icon: <FileTypeGlyph name="a.ts" />, closeLabel: 'Close server.ts' },
            { id: 'b', label: 'retry.ts', modified: true, modifiedLabel: 'Not saved', closeLabel: 'Close retry.ts' },
            { id: 'c', label: 'Agent', agent: true, closeLabel: 'Close Agent' },
          ]}
        />
      )),
      'icons only': within(200, () => (
        <Tabbed
          iconOnly
          items={[
            { id: 'chat', label: 'Changes', icon: <SideBySideGlyph className="icon-sm" /> },
            { id: 'b', label: 'Options', icon: <GearGlyph className="icon-sm" /> },
          ]}
        />
      )),
      'hover, not picked': { ...hover(() => <Tabbed />, '[role=tab]:nth-of-type(2)'), width: 460 },
      focus: { ...focus(() => <Tabbed />, '[role=tab]'), width: 460 },
      'more than fit': within(220, () => (
        <TabsScroller>
          <Tabbed />
        </TabsScroller>
      )),
    },
  },
  {
    name: 'Toolbar',
    covers: ['Toolbar', 'ToolbarButton', 'ToolbarDivider', 'ToolbarSpacer'],
    cells: {
      default: within(320, bar('none')),
      ruled: within(320, bar('rule')),
      hover: { ...hover(bar('none'), 'button'), width: 320 },
      focus: { ...focus(bar('none'), 'button'), width: 320 },
    },
  },
  {
    name: 'Pager',
    covers: ['Pager'],
    cells: {
      few: within(560, () => (
        <Pager page={1} pageCount={3} rangeLabel="1–20 of 54" onPageChange={noop} ariaLabel="Chats" />
      )),
      middle: within(560, () => (
        <Pager page={9} pageCount={20} rangeLabel="161–180 of 400" onPageChange={noop} ariaLabel="Chats" />
      )),
      last: within(560, () => (
        <Pager page={20} pageCount={20} rangeLabel="381–400 of 400" onPageChange={noop} ariaLabel="Chats" />
      )),
      inline: () => (
        <Pager
          page={2}
          pageCount={5}
          rangeLabel="2 of 5"
          inline
          inlineNoun="change"
          onPageChange={noop}
          ariaLabel="Changes"
        />
      ),
      'narrow place': within(260, () => (
        <Pager page={9} pageCount={20} rangeLabel="161–180 of 400" onPageChange={noop} ariaLabel="Chats" />
      )),
    },
  },
  {
    name: 'headers',
    covers: ['PanelHeader', 'Section', 'Heading'],
    cells: {
      panel: within(420, () => (
        <PanelHeader
          title="Machines"
          subtitle="Every machine that you paired"
          count={3}
          primaryAction={<OutlineButton>Add</OutlineButton>}
        />
      )),
      'panel, long text': within(260, () => (
        <PanelHeader title={LONG} subtitle={LONG} primaryAction={<OutlineButton>Add</OutlineButton>} />
      )),
      ...Object.fromEntries(
        ([2, 3, 4] as const).map((level) => [
          `section, level ${level}`,
          within(300, () => (
            <Section
              title="Machines"
              count={3}
              level={level}
              action={
                <IconButton size="xs" aria-label="Options">
                  <GearGlyph className="icon-sm" />
                </IconButton>
              }
            >
              mac-mini
            </Section>
          )),
        ]),
      ),
      ...Object.fromEntries(
        (['page', 'section', 'group'] as const).map((step) => [
          `heading, ${step}`,
          within(200, () => <Heading step={step}>Machines</Heading>),
        ]),
      ),
      'section, flush': within(300, () => (
        <Section title={LONG} inset="flush">
          mac-mini
        </Section>
      )),
    },
  },
  {
    name: 'WorkspacePanel',
    covers: ['WorkspacePanel'],
    draw: () => (
      <WorkspacePanel
        title="Settings"
        onClose={noop}
        sidebar={
          <>
            <RowButton density="nav" selected>
              General
            </RowButton>
            <RowButton density="nav">Machines</RowButton>
          </>
        }
      >
        {LONG}
      </WorkspacePanel>
    ),
  },
]
