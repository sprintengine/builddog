import { useRef } from 'react'
import {
  FileTreeChevron,
  FileTreeFileIcon,
  FileTreeFolderIcon,
  FileTreePinnedRow,
  FileTreeRootRow,
  FileTreeRow,
  FileTreeRows,
} from '@renderer/components/ui/FileTree'
import { LONG_PATH, hover, noop, within, type Specimen } from '../specimen'

const names = ['client.ts', 'queue.ts', 'retry.ts', 'server.ts']

function Rows() {
  const scroller = useRef<HTMLDivElement>(null)
  return (
    <div ref={scroller} role="tree" aria-label="Files" style={{ height: 96, overflow: 'auto' }}>
      <FileTreeRows
        rows={names}
        rowKey={(name) => name}
        scrollParent={scroller}
        renderRow={(name) => <FileTreeRow name={name} isDir={false} depth={0} />}
      />
    </div>
  )
}

export const specimens: Specimen[] = [
  {
    name: 'FileTree',
    covers: [
      'FileTreeRow',
      'FileTreeRows',
      'FileTreeRootRow',
      'FileTreePinnedRow',
      'FileTreeChevron',
      'FileTreeFileIcon',
      'FileTreeFolderIcon',
    ],
    cells: {
      states: within(300, () => (
        <div role="tree" aria-label="Files">
          <FileTreeRootRow name="billing" path="/Users/dev/billing" expanded onToggle={noop} />
          <FileTreeRow name="src" isDir depth={0} expanded onToggleExpanded={noop} folderRole="sources" />
          <FileTreeRow name="server" isDir depth={1} loading expanded onToggleExpanded={noop} />
          <FileTreeRow name="server.ts" isDir={false} depth={2} badge="M" />
          <FileTreeRow name="picked.ts" isDir={false} depth={2} selection="cursor" />
          <FileTreeRow name="beside.ts" isDir={false} depth={2} selection="companion" />
          <FileTreeRow name="read.ts" isDir={false} depth={2} agentMark={{ verb: 'reading', count: 1 }} />
          <FileTreeRow name="edited.ts" isDir={false} depth={2} agentMark={{ verb: 'editing', count: 2 }} />
          <FileTreeRow name="drop-here" isDir depth={1} dropTarget onToggleExpanded={noop} />
          <FileTreeRow name="node_modules" isDir depth={0} ignored onToggleExpanded={noop} />
          <FileTreeRow name={LONG_PATH.split('/').at(-1)!.repeat(2)} isDir={false} depth={0} meta="4 KB" badge="A" />
          <FileTreePinnedRow label="Plan" directory="docs/" fileName="plan.md" role="treeitem" />
        </div>
      )),
      hover: {
        ...hover(
          () => (
            <div role="tree" aria-label="Files">
              <FileTreeRow name="server.ts" isDir={false} depth={0} />
            </div>
          ),
          '[role=treeitem]',
        ),
        width: 300,
      },
      'long list': within(300, Rows),
      icons: () => (
        <div style={{ display: 'flex', gap: 10 }}>
          <FileTreeChevron expanded={false} onClick={noop} />
          <FileTreeChevron expanded onClick={noop} />
          <FileTreeFileIcon name="a.ts" />
          <FileTreeFileIcon name="a.ts" dimmed />
          <FileTreeFolderIcon />
          <FileTreeFolderIcon role="test-sources" />
          <FileTreeFolderIcon role="excluded" />
        </div>
      ),
    },
  },
]
