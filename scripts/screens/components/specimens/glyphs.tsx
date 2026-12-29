import type { ComponentType } from 'react'
import { AgentGlyph } from '@renderer/components/ui/AgentGlyph'
import { SkillsGlyph, McpGlyph } from '@renderer/components/ui/CapabilityGlyphs'
import {
  WrapLinesGlyph,
  TerminalPromptGlyph,
  ViewSourceGlyph,
  EnlargeGlyph,
  ZoomInGlyph,
  ZoomOutGlyph,
} from '@renderer/components/ui/CodeBlockGlyphs'
import {
  SearchGlyph,
  EditedGlyph,
  CloseGlyph,
  ChevronDownGlyph,
  InfoGlyph,
  ErrorGlyph,
  DownloadGlyph,
  FilterGlyph,
  LinkGlyph,
  RocketGlyph,
  DatabaseGlyph,
  MockupGlyph,
} from '@renderer/components/ui/CommonGlyphs'
import {
  ComposerPlusGlyph,
  ConversationGlyph,
  TerminalAgentGlyph,
  AttachGlyph,
  PluginsGlyph,
  MicrophoneGlyph,
  SendGlyph,
  QueueGlyph,
  SteerGlyph,
  WorktreeGlyph,
  ContainerGlyph,
  CompactChatGlyph,
  HandOffGlyph,
  ForkChatGlyph,
  RewindChatGlyph,
  ActionsGlyph,
  KnowledgeGlyph,
  WorkflowGlyph,
  RepositoryGlyph,
} from '@renderer/components/ui/ComposerGlyphs'
import {
  RollbackGlyph,
  MoveToChangelistGlyph,
  StashGlyph,
  GroupByGlyph,
  ExpandAllGlyph,
  CollapseAllGlyph,
  NextDifferenceGlyph,
  PreviousDifferenceGlyph,
  NextFileGlyph,
  PreviousFileGlyph,
  CollapseUnchangedGlyph,
  ShowDiffGlyph,
  SideBySideGlyph,
  UnifiedGlyph,
  OpenInEditorGlyph,
  GearGlyph,
  WriteCommitMessageGlyph,
  NewChangelistGlyph,
  DeleteChangelistGlyph,
  EditChangelistGlyph,
  CreatePatchGlyph,
} from '@renderer/components/ui/GitActionGlyphs'
import { TourGlyph, PlayGlyph, PauseGlyph, StepListGlyph } from '@renderer/components/ui/TourGlyphs'
import { KebabGlyph } from '@renderer/components/ui/KebabGlyph'
import { OpenInWindowGlyph } from '@renderer/components/ui/OpenInWindowGlyph'
import { CommentGlyph } from '@renderer/components/ui/CommentGlyph'
import { QuoteGlyph } from '@renderer/components/ui/QuoteGlyph'
import { StarGlyph } from '@renderer/components/ui/StarGlyph'
import { FileTypeGlyph, FolderGlyph } from '@renderer/components/ui/FileTypeGlyph'
import { LifecycleGlyph } from '@renderer/components/ui/LifecycleGlyph'
import { MachineGlyph, MachineKindGlyph } from '@renderer/components/ui/MachineMark'
import { MarkdownAlertGlyph } from '@renderer/components/ui/MarkdownAlertGlyph'
import { PullRequestGlyph } from '@renderer/components/ui/PullRequestGlyph'
import { RefreshIcon } from '@renderer/components/ui/RefreshIcon'
import { ToolKindGlyph } from '@renderer/components/ui/ToolKindGlyph'
import { ExtensionIcon } from '@renderer/components/ui/ExtensionIcon'
import { SkillGlyphDrawing, SkillMark, SkillWordGlyphDrawing } from '@renderer/components/ui/SkillMark'
import { projectGlyphShapes } from '../../../../packages/conversation-timeline/src/projectLook'
import { MACHINE_COLOURS, MACHINE_KINDS } from '../../../../packages/studio-protocol/src/agent-settings'
import type { Specimen } from '../specimen'

const row = { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } as const

/** Each glyph over its name, so that one drawn off its line shows against the others. */
const sheet = (glyphs: Record<string, ComponentType<{ className?: string }>>) => () => (
  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 150px)', gap: '16px 4px' }}>
    {Object.entries(glyphs).map(([name, Glyph]) => (
      <div key={name} style={{ display: 'grid', justifyItems: 'center', gap: 4, fontSize: 10 }}>
        <Glyph className="icon-md" />
        {name.replace(/Glyph$/, '')}
      </div>
    ))}
  </div>
)

const files = ['a.ts', 'a.test.ts', 'a.js', 'a.tsx', 'a.json', 'a.md', 'a.yml', 'a.html', 'a.css', 'a.sh', 'a.py']
const moreFiles = [
  'a.rs',
  'a.go',
  'A.java',
  'a.png',
  'a.pdf',
  'a.docx',
  'a.xlsx',
  'a.pptx',
  'a.zip',
  'a.lock',
  'a.txt',
  'a',
]

export const specimens: Specimen[] = [
  {
    name: 'glyphs-everyday',
    covers: [
      'SearchGlyph',
      'EditedGlyph',
      'CloseGlyph',
      'ChevronDownGlyph',
      'InfoGlyph',
      'ErrorGlyph',
      'DownloadGlyph',
      'FilterGlyph',
      'LinkGlyph',
      'RocketGlyph',
      'DatabaseGlyph',
      'MockupGlyph',
      'SkillsGlyph',
      'McpGlyph',
      'KebabGlyph',
      'OpenInWindowGlyph',
      'QuoteGlyph',
      'CommentGlyph',
      'StarGlyph',
    ],
    cells: {
      glyphs: sheet({
        SearchGlyph,
        EditedGlyph,
        CloseGlyph,
        ChevronDownGlyph,
        InfoGlyph,
        ErrorGlyph,
        DownloadGlyph,
        FilterGlyph,
        LinkGlyph,
        RocketGlyph,
        DatabaseGlyph,
        MockupGlyph,
        SkillsGlyph,
        McpGlyph,
        KebabGlyph,
        OpenInWindowGlyph,
        QuoteGlyph,
        CommentGlyph,
        StarGlyph: (props) => <StarGlyph filled {...props} />,
      }),
    },
  },
  {
    name: 'glyphs-composer',
    covers: [
      'ComposerPlusGlyph',
      'ConversationGlyph',
      'TerminalAgentGlyph',
      'AttachGlyph',
      'PluginsGlyph',
      'MicrophoneGlyph',
      'SendGlyph',
      'QueueGlyph',
      'SteerGlyph',
      'WorktreeGlyph',
      'ContainerGlyph',
      'CompactChatGlyph',
      'HandOffGlyph',
      'ForkChatGlyph',
      'RewindChatGlyph',
      'ActionsGlyph',
      'KnowledgeGlyph',
      'WorkflowGlyph',
      'RepositoryGlyph',
    ],
    cells: {
      glyphs: sheet({
        ComposerPlusGlyph,
        ConversationGlyph,
        TerminalAgentGlyph,
        AttachGlyph,
        PluginsGlyph,
        MicrophoneGlyph,
        SendGlyph,
        QueueGlyph,
        SteerGlyph,
        WorktreeGlyph,
        ContainerGlyph,
        CompactChatGlyph,
        HandOffGlyph,
        ForkChatGlyph,
        RewindChatGlyph,
        ActionsGlyph,
        KnowledgeGlyph,
        WorkflowGlyph,
        RepositoryGlyph,
      }),
    },
  },
  {
    name: 'glyphs-changes',
    covers: [
      'RollbackGlyph',
      'MoveToChangelistGlyph',
      'StashGlyph',
      'GroupByGlyph',
      'ExpandAllGlyph',
      'CollapseAllGlyph',
      'NextDifferenceGlyph',
      'PreviousDifferenceGlyph',
      'NextFileGlyph',
      'PreviousFileGlyph',
      'CollapseUnchangedGlyph',
      'ShowDiffGlyph',
      'SideBySideGlyph',
      'UnifiedGlyph',
      'OpenInEditorGlyph',
      'GearGlyph',
      'WriteCommitMessageGlyph',
      'NewChangelistGlyph',
      'DeleteChangelistGlyph',
      'EditChangelistGlyph',
      'CreatePatchGlyph',
    ],
    cells: {
      glyphs: sheet({
        RollbackGlyph,
        MoveToChangelistGlyph,
        StashGlyph,
        GroupByGlyph,
        ExpandAllGlyph,
        CollapseAllGlyph,
        NextDifferenceGlyph,
        PreviousDifferenceGlyph,
        NextFileGlyph,
        PreviousFileGlyph,
        CollapseUnchangedGlyph,
        ShowDiffGlyph,
        SideBySideGlyph,
        UnifiedGlyph,
        OpenInEditorGlyph,
        GearGlyph,
        WriteCommitMessageGlyph,
        NewChangelistGlyph,
        DeleteChangelistGlyph,
        EditChangelistGlyph,
        CreatePatchGlyph,
      }),
    },
  },
  {
    name: 'glyphs-code-and-tours',
    covers: [
      'WrapLinesGlyph',
      'TerminalPromptGlyph',
      'ViewSourceGlyph',
      'EnlargeGlyph',
      'ZoomInGlyph',
      'ZoomOutGlyph',
      'TourGlyph',
      'PlayGlyph',
      'PauseGlyph',
      'StepListGlyph',
    ],
    cells: {
      glyphs: sheet({
        WrapLinesGlyph,
        TerminalPromptGlyph,
        ViewSourceGlyph,
        EnlargeGlyph,
        ZoomInGlyph,
        ZoomOutGlyph,
        TourGlyph,
        PlayGlyph,
        PauseGlyph,
        StepListGlyph,
      }),
    },
  },
  {
    name: 'glyphs-with-states',
    covers: [
      'AgentGlyph',
      'FileTypeGlyph',
      'FolderGlyph',
      'LifecycleGlyph',
      'MachineGlyph',
      'MachineKindGlyph',
      'MarkdownAlertGlyph',
      'PullRequestGlyph',
      'RefreshIcon',
      'ToolKindGlyph',
    ],
    cells: {
      agents: () => (
        <div style={row}>
          {(['robot', 'bear', 'ghost', 'cat'] as const).flatMap((character) =>
            (['working', 'done', 'failed', 'stopped', 'unknown'] as const).map((state) => (
              <AgentGlyph key={character + state} agentId="one" character={character} state={state} label={state} />
            )),
          )}
        </div>
      ),
      lifecycle: () => (
        <div style={row}>
          {(
            [
              'todo',
              'idea',
              'ready',
              'blocked',
              'in_progress',
              'paused',
              'needs_input',
              'done',
              'archived',
              'failed',
            ] as const
          ).map((state) => (
            <LifecycleGlyph key={state} state={state} label={state} />
          ))}
        </div>
      ),
      'pull requests': () => (
        <div style={row}>
          {(['open', 'merged', 'closed'] as const).map((state) => (
            <PullRequestGlyph key={state} className="icon-md" state={state} label={state} />
          ))}
        </div>
      ),
      files: () => (
        <div style={{ display: 'grid', gap: 10 }}>
          {[files, moreFiles].flatMap((names) =>
            (['ink', 'kind'] as const).map((tone) => (
              <div key={names[0] + tone} style={row}>
                {names.map((name) => (
                  <FileTypeGlyph key={name} name={name} tone={tone} labelled />
                ))}
              </div>
            )),
          )}
        </div>
      ),
      folders: () => (
        <div style={row}>
          <FolderGlyph />
          <FolderGlyph open />
          <FolderGlyph badge="generated" />
          <FolderGlyph badge="resources" />
        </div>
      ),
      machines: () => (
        <div style={row}>
          {MACHINE_KINDS.map((kind) => (
            <MachineKindGlyph key={kind} className="icon-md" kind={kind} />
          ))}
        </div>
      ),
      'machine colours': () => (
        <div style={row}>
          {MACHINE_COLOURS.map((colour) => (
            <MachineGlyph
              key={colour}
              identity={{ id: 'mac-mini', kind: 'mini', colour, overridden: false, name: null }}
            />
          ))}
        </div>
      ),
      alerts: () => (
        <div style={row}>
          {(['note', 'tip', 'important', 'warning', 'caution'] as const).map((kind) => (
            <MarkdownAlertGlyph key={kind} kind={kind} />
          ))}
        </div>
      ),
      tools: () => (
        <div style={row}>
          {(['command', 'file_edit', 'file_read', 'file_write', 'search', 'list', 'web', 'mcp'] as const).map(
            (kind) => (
              <ToolKindGlyph key={kind} kind={kind} />
            ),
          )}
        </div>
      ),
      refresh: () => (
        <div style={row}>
          <RefreshIcon />
        </div>
      ),
    },
  },
  {
    name: 'logos',
    covers: ['ExtensionIcon', 'SkillGlyphDrawing', 'SkillMark', 'SkillWordGlyphDrawing'],
    cells: {
      extensions: () => (
        <div style={row}>
          <ExtensionIcon name="Token count" />
          <ExtensionIcon name="GitHub" slug="github" />
          <ExtensionIcon name="Notes" glyph="📝" />
          <ExtensionIcon name="Token count" size={20} />
          <ExtensionIcon name="Token count" size={56} />
        </div>
      ),
      skills: () => (
        <div style={row}>
          <SkillMark name="changelog" />
          <SkillMark name="changelog" logo={{ glyph: '📝' }} />
          <SkillMark name="changelog" size={16} />
          <SkillMark name="changelog" size={40} />
          <SkillWordGlyphDrawing id="page" className="icon-md" />
          <SkillWordGlyphDrawing id="picture" className="icon-md" />
        </div>
      ),
      drawings: () => (
        <div style={row}>
          <SkillWordGlyphDrawing id="page" className="size-6" />
          <SkillWordGlyphDrawing id="picture" className="size-6" />
          <SkillGlyphDrawing shapes={projectGlyphShapes('folder')} className="size-6" />
        </div>
      ),
    },
  },
]
