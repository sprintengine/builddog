import { useEffect, useRef, useState, type JSX } from 'react'

import { copy } from '../../../../shared/copy'
import { basename } from '../../../../shared/paths'
import type { EnvironmentTarget } from '../../studio/environmentStudio'
import { CardButton, ComposerPlusGlyph, LoadingLine } from '../ui'
import { HiddenFileInput } from '../ui/HiddenFileInput'
import { squarePicture } from './projectPicture'
import { ProjectTile } from './ProjectTile'
import { readRepositoryPicture, repositoryPictures } from './repositoryPictures'

const words = copy.projects

const CHOICE_TILE = 40

/**
 * The pictures that a project can wear: one from this computer's disk, the one
 * that it has, and those of its repositories, the likely ones first. Every one
 * is shown as it will be kept, cut square and small.
 */
export function ProjectPictures({
  look,
  target,
  folders,
  kept,
  own,
  picture,
  onPicture,
  onOwn,
  onUnusable,
}: {
  look: { glyph: string; hue: number }
  /** The machine that its repositories are on. */
  target: EnvironmentTarget
  folders: readonly string[]
  /** The picture that the project has now. */
  kept: string | null
  /** The one that was last taken from this computer's disk. */
  own: string | null
  /** The one that is chosen. */
  picture: string | null
  onPicture: (picture: string) => void
  onOwn: (picture: string) => void
  onUnusable: () => void
}): JSX.Element {
  const file = useRef<HTMLInputElement>(null)
  const { route, name } = target
  const asked = JSON.stringify([route, folders])
  const [found, setFound] = useState<{ asked: string; paths: readonly string[] } | null>(null)
  useEffect(() => {
    let current = true
    void repositoryPictures({ route, name }, folders).then((paths) => current && setFound({ asked, paths }))
    return () => void (current = false)
    // `asked` is the machine and the folders, by what they say.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, name])
  const paths = found?.asked === asked ? found.paths : null
  const choice = (url: string, label: string): JSX.Element => (
    <PictureChoice
      key={label}
      look={look}
      picture={url}
      label={label}
      selected={picture === url}
      onClick={() => onPicture(url)}
    />
  )
  return (
    <>
      <CardButton
        variant="bordered"
        aria-label={words.choosePicture}
        title={words.choosePicture}
        onClick={() => file.current?.click()}
        className="items-center justify-center text-[color:var(--text-strong)]"
      >
        <ComposerPlusGlyph className="icon-md" />
      </CardButton>
      <HiddenFileInput
        ref={file}
        single
        accept="image/*"
        onFiles={([chosen]) => {
          void squarePicture(chosen!).then(onOwn, onUnusable)
        }}
      />
      {own ? choice(own, words.pictureChosen) : null}
      {kept ? choice(kept, words.pictureNow) : null}
      {paths?.map((path) => (
        <RepositoryPicture
          key={`${route} ${path}`}
          look={look}
          target={target}
          path={path}
          chosen={picture}
          listed={kept}
          onPicture={onPicture}
        />
      ))}
      {paths === null && folders.length > 0 ? (
        <LoadingLine label={words.findingPictures} className="col-span-3" />
      ) : null}
    </>
  )
}

/** A picture of a repository. Its file is read once it is scrolled to, and one that holds no picture goes. */
function RepositoryPicture({
  look,
  target,
  path,
  chosen,
  listed,
  onPicture,
}: {
  look: { glyph: string; hue: number }
  target: EnvironmentTarget
  path: string
  chosen: string | null
  /** The one that the project has, which is there already. */
  listed: string | null
  onPicture: (picture: string) => void
}): JSX.Element | null {
  const place = useRef<HTMLSpanElement>(null)
  const [picture, setPicture] = useState<string | null | undefined>(undefined)
  const { route, name } = target
  useEffect(() => {
    let current = true
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return
      observer.disconnect()
      void readRepositoryPicture({ route, name }, path).then(
        (url) => current && setPicture(url),
        () => current && setPicture(null),
      )
    })
    if (place.current) observer.observe(place.current)
    return () => {
      current = false
      observer.disconnect()
    }
  }, [route, name, path])
  if (picture === null || (picture && picture === listed)) return null
  if (picture === undefined) return <span ref={place} />
  return (
    <PictureChoice
      look={look}
      picture={picture}
      label={basename(path)}
      title={path}
      selected={chosen === picture}
      onClick={() => onPicture(picture)}
    />
  )
}

function PictureChoice({
  look,
  picture,
  label,
  title = label,
  selected,
  onClick,
}: {
  look: { glyph: string; hue: number }
  picture: string
  label: string
  title?: string
  selected: boolean
  onClick: () => void
}): JSX.Element {
  return (
    <CardButton
      variant="bordered"
      selected={selected}
      aria-label={label}
      title={title}
      onClick={onClick}
      className="items-center justify-center"
    >
      <ProjectTile {...look} picture={picture} size={CHOICE_TILE} />
    </CardButton>
  )
}
