import { useEffect, useSyncExternalStore } from 'react'

import { STUDIO_PROJECT_PICTURE_SIDE } from '../../../../../packages/studio-protocol/src/public'
import { imageWithinDecodeLimits } from '../../../../shared/image-dimensions'
import { projectsApi } from '../../studio/projects'
import { targetOfProject, type WindowProject } from './projectsModel'

// A project's picture in this window. Its server keeps the bytes and names
// them, so each picture is read once and kept for as long as the window is
// open. Making one is here too: a window draws whatever the person chose as a
// small square PNG, because a server has nothing that decodes pictures.

/** What a tile needs to know of a project to draw its look. */
export type PicturedProject = Pick<
  WindowProject,
  'id' | 'key' | 'route' | 'machineName' | 'glyph' | 'hue' | 'picture' | 'lastKnown' | 'away'
>

const read = new Map<string, string>()
const reading = new Set<string>()
const listeners = new Set<() => void>()
const listen = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const nameOf = (project: Pick<WindowProject, 'key' | 'picture'>): string | null =>
  project.picture ? `${project.key} ${project.picture}` : null

/** Take a picture that this window has already, so that it is not read back from the server that it was sent to. */
export function keepProjectPicture(project: Pick<WindowProject, 'key' | 'picture'>, url: string): void {
  const name = nameOf(project)
  if (!name) return
  read.set(name, url)
  for (const listener of listeners) listener()
}

/** The project's picture, or null while it has none or it can't be read: its glyph is drawn then. */
export function useProjectPicture(project: PicturedProject | undefined): string | null {
  const { id = '', picture, route = '', machineName = '', key = '' } = project ?? {}
  const name = project ? nameOf(project) : null
  // A machine that is away is asked once it is back.
  const reached = project !== undefined && !project.away && project.lastKnown === null
  useEffect(() => {
    if (!name || !picture || !reached || read.has(name) || reading.has(name)) return
    reading.add(name)
    projectsApi
      .picture(targetOfProject({ route, machineName }), id, picture)
      .then((url) => keepProjectPicture({ key, picture }, url))
      // The glyph stays, and the next tile that is drawn asks again.
      .catch(() => undefined)
      .finally(() => reading.delete(name))
  }, [name, picture, reached, route, machineName, id, key])
  return useSyncExternalStore(listen, () => (name ? (read.get(name) ?? null) : null))
}

/**
 * Any picture that this window can draw, as a square PNG of the size that a
 * project keeps: cut from its middle and scaled. An SVG is drawn as a picture
 * is, which runs none of its scripts and loads nothing that it names, and is
 * pixels from then on. Rejects for what is no picture.
 */
export async function squarePicture(source: Blob): Promise<string> {
  // not-copy: every caller says in its own words that the picture can't be used.
  const unusable = 'No usable picture'
  if (!imageWithinDecodeLimits(new Uint8Array(await source.arrayBuffer()))) throw new Error(unusable)
  const address = URL.createObjectURL(source)
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error(unusable))
      image.src = address
    })
    const { naturalWidth: width, naturalHeight: height } = image
    const side = Math.min(width, height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = STUDIO_PROJECT_PICTURE_SIDE
    const context = canvas.getContext('2d')
    if (!context || side < 1) throw new Error(unusable)
    context.imageSmoothingQuality = 'high'
    context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(address)
  }
}
