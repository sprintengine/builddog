import { useMemo, useState, type JSX } from 'react'

import {
  PROJECT_GLYPHS,
  PROJECT_LOOK_HUES,
  projectGlyphShapes,
  projectLookOf,
  surprisingProjectLook,
} from '../../../../../packages/conversation-timeline/src/projectLook'
import { STUDIO_PROJECT_NAME_MAX_CHARS, type StudioProject } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { changedProjectChoices } from '../../../../shared/project-state'
import { WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import { projectsApi } from '../../studio/projects'
import { isImeKey } from '../../utils/imeKey'
import { projectColorStyle } from '../../utils/projectColor'
import { plainReason } from '../../utils/reportFailure'
import { CardButton, GhostButton, InlineNotice, Input, OutlineButton, PrimaryButton, SegmentedControl } from '../ui'
import { SkillGlyphDrawing } from '../ui/SkillMark'
import { lastUsedFolder, ProjectRepository, useMachineBrowse } from './ProjectRepository'
import { ProjectTile } from './ProjectTile'
import { targetOfProject, type WindowProject } from './projectsModel'

const words = copy.projects

/** The project's mark while it is being made: the first thing on the page. */
const HERO_TILE = 176

type Tab = 'glyph' | 'colour' | 'repository'
const TABS: readonly Tab[] = ['glyph', 'colour', 'repository']

/**
 * Where a project is made, and changed later: its tile, large, over its name,
 * and beside it the three things that there are to choose. The tile takes its
 * look from the name as it is typed, until the person picks one.
 */
export function ProjectMaker({
  project,
  onDone,
  onCancel,
}: {
  /** The project to change; none to make one. */
  project?: WindowProject
  onDone: (project: StudioProject, target: EnvironmentTarget) => void
  onCancel: () => void
}): JSX.Element {
  // What the page opened on, which is what a change is told from.
  const [opened] = useState(project)
  const [name, setName] = useState(project?.name ?? '')
  const [glyph, setGlyph] = useState<string | null>(project?.glyph ?? null)
  const [hue, setHue] = useState<number | null>(project?.hue ?? null)
  const [tab, setTab] = useState<Tab>('glyph')
  const [machine, setMachine] = useState<EnvironmentTarget | null>(project ? targetOfProject(project) : null)
  // Which folders were picked, and on which machine: another machine has its own.
  const [folders, setFolders] = useState<{ route: string; paths: readonly string[] } | null>(
    project?.repositories.length ? { route: project.route, paths: project.repositories } : null,
  )
  const [saving, setSaving] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const target = machine ?? { route: WINDOW_STUDIO_ROUTE, name: words.thisComputer }
  const browse = useMachineBrowse(target)
  const suggestedFolder = project ? null : lastUsedFolder(browse)
  const repositories = folders?.route === target.route ? folders.paths : suggestedFolder ? [suggestedFolder] : []

  const suggested = projectLookOf(name)
  const look = { glyph: glyph ?? suggested.glyph, hue: hue ?? suggested.hue }
  // The one that the project has, or that its name gives, leads the list. It
  // stays there when another is picked, so that nothing moves under the pointer.
  const firstGlyph = project?.glyph ?? suggested.glyph
  const glyphs = useMemo(
    () => [firstGlyph, ...PROJECT_GLYPHS.map(({ id }) => id).filter((id) => id !== firstGlyph)],
    [firstGlyph],
  )
  const surprise = (): void => {
    const next = surprisingProjectLook(look, Math.random)
    setGlyph(next.glyph)
    setHue(next.hue)
  }
  const called = name.trim()
  const save = async (): Promise<void> => {
    if (saving || !called) return
    setSaving(true)
    setProblem(null)
    try {
      const chosen = { name: called, ...look, repositories: [...repositories] }
      if (project && opened) {
        const changes = changedProjectChoices(opened, project, chosen)
        onDone(
          Object.keys(changes).length > 0 ? await projectsApi.update(target, project.id, changes) : project,
          target,
        )
      } else onDone(await projectsApi.create(target, chosen), target)
    } catch (error) {
      setProblem(plainReason(words.couldNotSave, error))
      setSaving(false)
    }
  }

  return (
    <form
      className="project-maker"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <div className="flex min-w-0 flex-col items-center justify-center gap-6">
        <ProjectTile {...look} size={HERO_TILE} />
        <Input
          aria-label={words.name}
          placeholder={words.nameIt}
          value={name}
          maxLength={STUDIO_PROJECT_NAME_MAX_CHARS}
          autoFocus
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => setName(event.target.value)}
          onKeyDown={(event) => {
            // Enter that picks a word from an input method does not save.
            if (event.key === 'Enter' && isImeKey(event)) event.preventDefault()
          }}
          className="project-name"
        />
      </div>
      <div className="project-card">
        <SegmentedControl
          ariaLabel={words.choices}
          items={TABS.map((value) => ({ value, label: words.tabs[value] }))}
          value={tab}
          onChange={setTab}
          className="w-full [&>*]:flex-1 [&>*]:justify-center"
        />
        <div
          // The grid scrolls, so it is a stop for the keyboard and starts at its top for each tab.
          key={tab}
          role="group"
          aria-label={words.tabs[tab]}
          className="project-choices"
          data-choice={tab}
        >
          {tab === 'glyph' ? (
            glyphs.map((id) => (
              <CardButton
                key={id}
                variant="bordered"
                selected={look.glyph === id}
                aria-label={words.glyphName(id)}
                onClick={() => setGlyph(id)}
                className="items-center justify-center text-[color:var(--text-strong)]"
              >
                <SkillGlyphDrawing shapes={projectGlyphShapes(id)} className="size-icon-lg" />
              </CardButton>
            ))
          ) : tab === 'colour' ? (
            PROJECT_LOOK_HUES.map((degrees, index) => (
              <CardButton
                key={degrees}
                variant="bordered"
                selected={look.hue === degrees}
                aria-label={words.colours[index]}
                onClick={() => setHue(degrees)}
                className="items-center justify-center"
              >
                <span
                  aria-hidden="true"
                  className="project-tile size-7 rounded-md"
                  style={projectColorStyle(degrees)}
                />
              </CardButton>
            ))
          ) : (
            <ProjectRepository
              target={target}
              browse={browse}
              folders={repositories}
              fixedMachine={project !== undefined}
              hasChat={Boolean(project?.chatId)}
              onMachine={setMachine}
              onFolders={(paths) => setFolders({ route: target.route, paths })}
            />
          )}
        </div>
        {problem ? (
          <InlineNotice noAction="control-beside" tone="error" title={words.couldNotSave} hint={problem} />
        ) : null}
        <div className="flex items-center gap-2">
          <OutlineButton size="md" onClick={surprise}>
            {words.surpriseMe}
          </OutlineButton>
          <span className="flex-1" />
          <GhostButton size="md" onClick={onCancel}>
            {words.cancel}
          </GhostButton>
          <PrimaryButton size="md" type="submit" disabled={!called} busy={saving}>
            {project ? words.save : words.create}
          </PrimaryButton>
        </div>
      </div>
    </form>
  )
}
