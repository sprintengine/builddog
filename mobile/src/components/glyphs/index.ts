// The app's icon vocabulary, ported from the desktop renderer. No icon font, no
// third-party icon set: every mark here is a react-native-svg component drawn on
// a 16 grid.
//
// Two vocabularies, two rules:
//   Lifecycle — state reads by shape; theme tone only reinforces it.
//   Chrome    — one house stroke; `textMuted` at rest, `accentPrimary` when active.
//
// Every glyph takes `size` (points) and `label`. Pass `label` only when the glyph
// stands alone; omit it when adjacent text already names the thing, and it hides
// from the screen reader instead of announcing twice.

export { iconSize } from './Glyph'

export { LifecycleGlyph } from './LifecycleGlyph'

export { StatusShape, type StatusShapeTone } from './StatusShape'

// Agents a conversation sends off, drawn as characters from the season's pool.
// The pick is the desktop's, so an agent wears the same face on both screens.
export { AgentGlyph } from './AgentGlyph'

// Coding CLI logos, the desktop's own artwork, so a runtime is recognisable at a glance.
export { CliLogo } from './CliLogo'

// A machine's kind in its colour, and a pull request's state: the desktop's
// marks, read from what the desktop sends and never decided here.
export { MachineGlyph, PullRequestStateGlyph } from './MachineGlyph'

// A file attached to a message, by kind: the desktop's office-kind marks.
export { FileTypeGlyph } from './FileTypeGlyph'

export {
  AppearanceIcon,
  BellIcon,
  BranchGlyph,
  CheckIcon,
  CopyIcon,
  FolderGlyph,
  KnowledgeGlyph,
  WorkflowGlyph,
  NoProjectGlyph,
  MoreIcon,
  PlusIcon,
  RemoteMachineGlyph,
  ScheduleIcon,
  WorktreeGlyph,
  DiffGlyph,
  DoorGlyph,
  BrowserGlyph,
  AgentsGlyph,
  LibraryGlyph,
  DownloadIcon,
  InstallUpdateIcon,
  CommentIcon,
  QuoteIcon,
  ShareIcon,
} from './AppGlyphs'

export { AlertGlyph, BoltIcon, ChevronIcon, CloseIcon, CollapseIcon, ExpandIcon, GearIcon, PencilIcon,
  StarIcon, PlayIcon, SearchIcon } from './ChromeIcons'

// A skill's mark: the glyph its name picks, on the Skills pink, by the
// desktop's own code, so a skill looks the same on both screens.
export { SkillGlyphDrawing, SkillMark } from './SkillMark'

// What an agent made and named, by what it is, with the desktop's drawings.
export { ArtifactGlyph } from './ArtifactGlyph'
