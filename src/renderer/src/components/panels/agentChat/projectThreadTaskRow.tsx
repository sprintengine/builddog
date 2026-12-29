import type { JSX } from 'react'

import { copy } from '../../../../../shared/copy'
import { readProjectThreadTask, type ProjectThreadTask } from '../../../../../shared/project-thread'
import { useProjectAround } from '../../projects/projectsModel'
import { ProjectTile } from '../../projects/ProjectTile'
import { ConversationMarkdown } from './conversationLinks'
import type { TranscriptEntry } from './conversationProjection'

// The first message of a project's thread, drawn as the two things it holds:
// what the person said in the project's chat, as theirs, and the task the
// project's agent wrote from it, under the project's name. The agent reads it as
// one message (`writeProjectThreadTask`).

const words = copy.projects.thread

export function projectThreadTaskOf(entry: Extract<TranscriptEntry, { kind: 'user' }>): ProjectThreadTask | null {
  return readProjectThreadTask(entry.text)
}

const lastPart = (folder: string): string => folder.split(/[/\\]/u).filter(Boolean).at(-1) ?? folder

export function ProjectThreadTaskRow({ task }: { task: ProjectThreadTask }): JSX.Element {
  const project = useProjectAround()
  const name = project?.name ?? task.project
  return (
    <div className="flex flex-col gap-4 pb-6" data-project-thread-task="">
      {task.asked.length > 0 ? (
        <div className="flex flex-col items-end gap-1.5">
          {task.asked.map((said, index) => (
            <div
              key={index}
              className="max-w-[76%] whitespace-pre-wrap break-words rounded-sm border border-[color:var(--border-subtle)] bg-[color:var(--agent-inset)] px-3 py-1.5 text-heading text-[color:var(--text-strong)]"
            >
              {said}
            </div>
          ))}
          <p className="text-micro text-[color:var(--text-subtle)]">{words.youSaidThisIn(name)}</p>
        </div>
      ) : null}
      <div className="flex max-w-full flex-col gap-2 self-start rounded-md bg-[color:var(--agent-inset)] px-4 py-3">
        <p className="flex min-w-0 items-center gap-2 text-meta font-medium text-[color:var(--text-strong)]">
          {project ? <ProjectTile glyph={project.glyph} hue={project.hue} size={20} /> : null}
          <span className="min-w-0 truncate">{name}</span>
        </p>
        <div className="min-w-0 text-body text-[color:var(--text-default)]">
          <ConversationMarkdown text={task.task} />
        </div>
        {task.repository ? (
          <p className="truncate text-micro text-[color:var(--text-subtle)]" title={task.repository}>
            {words.worksIn(lastPart(task.repository))}
          </p>
        ) : null}
        {task.buildsOn.length > 0 ? (
          <div className="flex flex-wrap items-baseline gap-x-2 text-micro text-[color:var(--text-subtle)]">
            <span>{words.buildsOn}</span>
            {task.buildsOn.map((link) => (
              <ConversationMarkdown key={link} text={link} />
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}
