// The glyphs a components panel names (`icon` props), drawn with the app's own
// glyphs. Every name in the catalogue's list has its own; a name outside the
// list draws the neutral extension mark. The lifecycle glyphs and the pull
// request marks ink themselves in their state's tone, as they do everywhere in
// the app, unless the caller asks for the ink around them (a lane's header).

import type { ComponentType, JSX } from 'react'

import {
  ChatGlyph,
  CheckIcon,
  CopyIcon,
  ExtensionsGlyph,
  GeneralSettingsIcon,
  GitBranchGlyph,
  LockGlyph,
  ProjectFolderGlyph,
  ReleaseNotesIcon,
  ScheduleGlyph,
  SparkGlyph,
  WarningIcon,
} from '../../AppIcons'
import type { LifecycleState } from '../../../../../shared/lifecycle-state'
import { PULL_REQUEST_TONE_VAR, pullRequestTone, type PullRequestState } from '../../../../../shared/git/pull-request'
import { LifecycleGlyph } from '../../ui/LifecycleGlyph'
import { PullRequestGlyph } from '../../ui/PullRequestGlyph'
import {
  CloseGlyph,
  DatabaseGlyph,
  MockupGlyph,
  DownloadGlyph,
  ErrorGlyph,
  FilterGlyph,
  InfoGlyph,
  LinkGlyph,
  RocketGlyph,
  SearchGlyph,
} from '../../ui/CommonGlyphs'
import { ComposerPlusGlyph } from '../../ui/ComposerGlyphs'
import { DeleteChangelistGlyph, EditChangelistGlyph } from '../../ui/GitActionGlyphs'
import { KebabGlyph } from '../../ui/KebabGlyph'
import { OpenInWindowGlyph } from '../../ui/OpenInWindowGlyph'
import { RefreshIcon } from '../../ui/RefreshIcon'
import { PlayGlyph } from '../../ui/TourGlyphs'
import { TerminalAgentGlyph } from '../../ui/ComposerGlyphs'
import { FileTypeGlyph } from '../../ui/FileTypeGlyph'
import { TerminalGlyph } from '../../workspace/pane/paneKinds'
import { StopGlyph } from '../../panels/agentChat/stopGlyph'

type Glyph = ComponentType<{ className?: string }>

const GLYPHS: Record<string, Glyph> = {
  add: ComposerPlusGlyph,
  delete: DeleteChangelistGlyph,
  edit: EditChangelistGlyph,
  refresh: RefreshIcon,
  search: SearchGlyph,
  settings: GeneralSettingsIcon,
  check: CheckIcon,
  close: CloseGlyph,
  info: InfoGlyph,
  warning: WarningIcon,
  error: ErrorGlyph,
  'open-external': OpenInWindowGlyph,
  copy: CopyIcon,
  download: DownloadGlyph,
  play: PlayGlyph,
  stop: StopGlyph,
  more: KebabGlyph,
  filter: FilterGlyph,
  branch: GitBranchGlyph,
  // One file, as the Files tree draws a file of no known type (not the Files tab's folder).
  file: GenericFileGlyph,
  folder: ProjectFolderGlyph,
  terminal: TerminalGlyph,
  agent: TerminalAgentGlyph,
  link: LinkGlyph,
  rocket: RocketGlyph,
  database: DatabaseGlyph,
  extension: ExtensionsGlyph,
  chat: ChatGlyph,
  schedule: ScheduleGlyph,
  spark: SparkGlyph,
  lock: LockGlyph,
  notes: ReleaseNotesIcon,
  mockup: MockupGlyph,
}

const LIFECYCLE: Record<string, LifecycleState> = {
  'lifecycle-todo': 'todo',
  'lifecycle-idea': 'idea',
  'lifecycle-ready': 'ready',
  'lifecycle-in-progress': 'in_progress',
  'lifecycle-needs-input': 'needs_input',
  'lifecycle-blocked': 'blocked',
  'lifecycle-paused': 'paused',
  'lifecycle-done': 'done',
  'lifecycle-failed': 'failed',
  'lifecycle-archived': 'archived',
}

const PULL_REQUEST: Record<string, PullRequestState> = {
  'pull-request': 'open',
  'pull-request-merged': 'merged',
  'pull-request-closed': 'closed',
}

function GenericFileGlyph({ className }: { className?: string }): JSX.Element {
  return <FileTypeGlyph kind="generic" {...(className ? { className } : {})} />
}

/**
 * The glyph for an icon name; the neutral mark for a name outside the
 * catalogue's list. `ink: 'inherit'` draws a self-inking glyph in the ink
 * around it instead of its state's tone.
 */
export function ComponentIcon({
  name,
  className = 'icon-sm',
  ink = 'own',
}: {
  name: string
  className?: string
  ink?: 'own' | 'inherit'
}): JSX.Element {
  const lifecycle = Object.hasOwn(LIFECYCLE, name) ? LIFECYCLE[name] : undefined
  const pullRequest = Object.hasOwn(PULL_REQUEST, name) ? PULL_REQUEST[name] : undefined
  const Glyph = (Object.hasOwn(GLYPHS, name) ? GLYPHS[name] : undefined) ?? ExtensionsGlyph
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center"
      data-component-icon={name}
      style={pullRequest && ink === 'own' ? { color: PULL_REQUEST_TONE_VAR[pullRequestTone(pullRequest)] } : undefined}
    >
      {lifecycle ? (
        <LifecycleGlyph
          state={lifecycle}
          live={false}
          className={className}
          {...(ink === 'inherit' ? { style: { color: 'inherit' } } : {})}
        />
      ) : pullRequest ? (
        <PullRequestGlyph state={pullRequest} className={className} />
      ) : (
        <Glyph className={className} />
      )}
    </span>
  )
}
