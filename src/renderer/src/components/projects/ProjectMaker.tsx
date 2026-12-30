import { useEffect, useMemo, useRef, useState, type JSX } from 'react'

import {
  PROJECT_GLYPHS,
  PROJECT_LOOK_HUES,
  projectGlyphShapes,
  projectLookOf,
  surprisingProjectLook,
} from '../../../../../packages/conversation-timeline/src/projectLook'
import { STUDIO_PROJECT_NAME_MAX_CHARS, type StudioProject } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { changedProjectChoices } from '../../../../shared/project-state'
import { WINDOW_STUDIO_ROUTE, type EnvironmentTarget } from '../../studio/environmentStudio'
import { projectsApi } from '../../studio/projects'
import { isImeKey } from '../../utils/imeKey'
import { projectColorStyle } from '../../utils/projectColor'
import { plainReason } from '../../utils/reportFailure'
import {
  CardButton,
  GhostButton,
  InlineNotice,
  Input,
  LoadingLine,
  OutlineButton,
  PrimaryButton,
  SegmentedControl,
} from '../ui'
import { SkillGlyphDrawing } from '../ui/SkillMark'
import {
  lastUsedFolder,
  ProjectRepository,
  useMachineBrowse,
  type FolderAnswer,
  type RepositoryRow,
} from './ProjectRepository'
import { keepProjectPicture, useProjectPicture } from './projectPicture'
import { ProjectPictures } from './ProjectPictures'
import { ProjectTile } from './ProjectTile'
import { targetOfProject, type WindowProject } from './projectsModel'

const words = copy.projects

/** The project's mark while it is being made: the first thing on the page. */
const HERO_TILE = 176

type Tab = 'glyph' | 'colour' | 'picture' | 'repository'
const TABS: readonly Tab[] = ['glyph', 'colour', 'picture', 'repository']

/**
 * Where a project is made, and changed later: its tile, large, over its name,
 * and beside it what there is to choose. The tile takes its look from the name
 * as it is typed, until the person picks one. A picture takes the place of the
 * glyph and its colour, and picking either of those takes the picture away.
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
  // The picture that was picked here, or null for none; undefined leaves the project's as it is.
  const [pictured, setPicture] = useState<string | null | undefined>(undefined)
  const [own, setOwn] = useState<string | null>(null)
  const kept = useProjectPicture(project)
  const [tab, setTab] = useState<Tab>('glyph')
  const [machine, setMachine] = useState<EnvironmentTarget | null>(project ? targetOfProject(project) : null)
  // Which repositories were picked, and on which machine: another machine has its own.
  const [picked, setPicked] = useState<{ route: string; rows: readonly RepositoryRow[] } | null>(
    project?.repositories.length
      ? { route: project.route, rows: project.repositories.map((path, key) => ({ key, path, coming: null })) }
      : null,
  )
  const [saving, setSaving] = useState(false)
  // Create was pressed while a repository was still on its way.
  const [waiting, setWaiting] = useState(false)
  const [problem, setProblem] = useState<{ title: string; why?: string } | null>(null)

  const target = machine ?? { route: WINDOW_STUDIO_ROUTE, name: words.thisComputer }
  const browse = useMachineBrowse(target)
  const suggestedFolder = project ? null : lastUsedFolder(browse)
  const rows: readonly RepositoryRow[] =
    picked?.route === target.route ? picked.rows : [{ key: 0, path: suggestedFolder, coming: null, suggested: true }]
  const coming = rows.find((row) => row.coming)?.coming ?? null

  // A clone answers long after it was started, and maybe from another tab of
  // this page, so what it asks is asked of the page as it is by then.
  const here = { route: target.route, rows, waiting }
  const now = useRef(here)
  now.current = here
  const ids = useRef(project?.repositories.length ?? 0)
  const changeRows = (change: (rows: readonly RepositoryRow[]) => readonly RepositoryRow[]): void => {
    const { route, rows: shown } = now.current
    setPicked((current) => ({ route, rows: change(current?.route === route ? current.rows : shown) }))
    setProblem(null)
  }
  /**
   * Hold a row for the folder that `answer` brings. The folder lands only while
   * the row still waits for it: a row that was taken away or given another
   * folder has let it go.
   */
  const awaitFolder = async (
    route: string,
    key: number,
    { name: folderName, how }: Pick<NonNullable<RepositoryRow['coming']>, 'name' | 'how'>,
    answer: Promise<FolderAnswer>,
  ): Promise<void> => {
    const id = ++ids.current
    const waits = (row: RepositoryRow): boolean => row.coming?.id === id
    if (now.current.route !== route || !now.current.rows.some((row) => row.key === key)) return
    // The folder that was only suggested is not what the person wants, so it does not come back if this fails.
    changeRows((all) =>
      all.map((row) =>
        row.key === key
          ? { ...row, path: row.suggested ? null : row.path, coming: { id, name: folderName, how } }
          : row,
      ),
    )
    const ended = await answer.catch((error: unknown): FolderAnswer => ({ ok: false, message: errorMessage(error) }))
    const wanted = now.current.route === route && now.current.rows.some(waits)
    setPicked(
      (current) =>
        current && {
          ...current,
          rows: current.rows.flatMap((row) => {
            if (!waits(row)) return [row]
            if (!ended.ok) return [{ ...row, coming: null }]
            // One that is there already is not listed twice.
            return current.rows.some((other) => !other.coming && other.path === ended.path)
              ? []
              : [{ key: row.key, path: ended.path, coming: null }]
          }),
        },
    )
    if (ended.ok || !wanted) return
    setWaiting(false)
    if (ended.reason === 'cancelled') {
      // The person's own doing, and news only when Create was waiting for it.
      if (now.current.waiting) setProblem({ title: words.coming[how].cancelled(folderName) })
    } else {
      const title = words.coming[how].failed(folderName)
      setProblem({ title, why: plainReason(title, ended.message) })
    }
  }

  const suggested = projectLookOf(name)
  const look = { glyph: glyph ?? suggested.glyph, hue: hue ?? suggested.hue }
  // The one that the project has, or that its name gives, leads the list. It
  // stays there when another is picked, so that nothing moves under the pointer.
  const firstGlyph = project?.glyph ?? suggested.glyph
  const glyphs = useMemo(
    () => [firstGlyph, ...PROJECT_GLYPHS.map(({ id }) => id).filter((id) => id !== firstGlyph)],
    [firstGlyph],
  )
  // The project's own picture counts before it is read, and when it can't be.
  const hasPicture = pictured === undefined ? Boolean(project?.picture) : pictured !== null
  const picture = pictured === undefined ? kept : pictured
  const choose = (url: string): void => {
    setPicture(url)
    setProblem(null)
  }
  const draw = (next: { glyph?: string; hue?: number }): void => {
    if (next.glyph !== undefined) setGlyph(next.glyph)
    if (next.hue !== undefined) setHue(next.hue)
    setPicture(null)
  }
  const called = name.trim()
  const save = async (): Promise<void> => {
    if (saving || !called) return
    setSaving(true)
    setProblem(null)
    try {
      const chosen = { name: called, ...look, repositories: [...new Set(rows.flatMap((row) => row.path ?? []))] }
      const given = pictured && pictured !== kept ? { picture: { dataBase64: pictured.split(',')[1]! } } : {}
      if (project && opened) {
        const changes = {
          ...changedProjectChoices(opened, project, chosen),
          ...(pictured === null && project.picture ? { picture: null } : given),
        }
        const saved = Object.keys(changes).length > 0 ? await projectsApi.update(target, project.id, changes) : project
        if (pictured) keepProjectPicture({ key: project.key, picture: saved.picture }, pictured)
        onDone(saved, target)
      } else onDone(await projectsApi.create(target, { ...chosen, ...given }), target)
    } catch (error) {
      setProblem({ title: words.couldNotSave, why: plainReason(words.couldNotSave, error) })
      setSaving(false)
    }
  }

  const submit = (): void => {
    if (!coming) return void save()
    if (!called) return
    setProblem(null)
    setWaiting(true)
  }
  // The last repository is in, or is no longer wanted: what was asked for goes through.
  const ready = waiting && !coming
  useEffect(() => {
    if (!ready) return
    setWaiting(false)
    void save()
    // It is `ready` that starts it, once, with the page as it is then.
  }, [ready])

  return (
    <form
      className="project-maker"
      onSubmit={(event) => {
        // The Import from Git page is a form too, in a menu that this form holds.
        // Its submit comes up here, and starts a clone rather than making the project.
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        submit()
      }}
    >
      <div className="flex min-w-0 flex-col items-center justify-center gap-6">
        <ProjectTile {...look} picture={picture} size={HERO_TILE} />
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
                selected={!hasPicture && look.glyph === id}
                aria-label={words.glyphName(id)}
                onClick={() => draw({ glyph: id })}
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
                selected={!hasPicture && look.hue === degrees}
                aria-label={words.colours[index]}
                onClick={() => draw({ hue: degrees })}
                className="items-center justify-center"
              >
                <span
                  aria-hidden="true"
                  className="project-tile size-7 rounded-md"
                  style={projectColorStyle(degrees)}
                />
              </CardButton>
            ))
          ) : tab === 'picture' ? (
            <ProjectPictures
              look={look}
              target={target}
              folders={rows.flatMap((row) => (row.path && !row.coming ? row.path : []))}
              kept={kept}
              picture={picture}
              own={own}
              onPicture={choose}
              onOwn={(url) => {
                setOwn(url)
                choose(url)
              }}
              onUnusable={() => setProblem({ title: words.couldNotUsePicture })}
            />
          ) : (
            <ProjectRepository
              target={target}
              browse={browse}
              rows={rows}
              fixedMachine={project !== undefined}
              hasChat={Boolean(project?.chatId)}
              onMachine={(next) => {
                setMachine(next)
                setWaiting(false)
                setProblem(null)
              }}
              onRows={changeRows}
              onComing={(key, what, answer) => void awaitFolder(target.route, key, what, answer)}
              nextKey={() => ++ids.current}
            />
          )}
        </div>
        {problem ? (
          <InlineNotice noAction="control-beside" tone="error" title={problem.title} hint={problem.why} />
        ) : null}
        {waiting && coming ? <LoadingLine place="bare" label={words.coming[coming.how].waiting(coming.name)} /> : null}
        <div className="flex items-center gap-2">
          <OutlineButton size="md" onClick={() => draw(surprisingProjectLook(look, Math.random))}>
            {words.surpriseMe}
          </OutlineButton>
          <span className="flex-1" />
          <GhostButton size="md" onClick={onCancel}>
            {words.cancel}
          </GhostButton>
          <PrimaryButton size="md" type="submit" disabled={!called} busy={saving || waiting}>
            {project ? words.save : words.create}
          </PrimaryButton>
        </div>
      </div>
    </form>
  )
}
