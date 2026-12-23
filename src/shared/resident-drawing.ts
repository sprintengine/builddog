import parts from '../../resources/brand/mascot/dog-parts.json'
import type { ResidentLook } from '../../packages/studio-protocol/src/public'

// The face of a long-lived agent, from the parts that the person chose to the
// shapes to draw. The parts are the brand folder's own file
// (resources/brand/mascot/dog-parts.json, whose README says what each field
// means). The desktop and the phone both draw from here, and move the shapes
// with Dog's own clips, so a face looks and moves the same on each.

export type ResidentShape = { path: string } & (
  { kind: 'fill'; colour: string } | { kind: 'line'; colour: string; width: number }
)

/** The parts that move, by the names that Dog's clips move them by. */
export type ResidentFacePart = 'earBack' | 'earFront' | 'head' | 'eyes' | 'jaw' | 'nose'

/** One moving part and its shapes. */
export type ResidentFaceLayer = { part: ResidentFacePart; shapes: ResidentShape[] }

type Choice = 'colours' | 'ears' | 'heads' | 'eyes' | 'snouts'

/** The ids that a person can choose from, in the order they are offered. */
export const RESIDENT_CHOICES = {
  colour: Object.keys(parts.colours),
  ears: Object.keys(parts.ears),
  head: Object.keys(parts.heads),
  eyes: Object.keys(parts.eyes),
  snout: Object.keys(parts.snouts),
} as const satisfies Record<keyof ResidentLook, string[]>

export const RESIDENT_VIEW_BOX = parts.viewBox as [left: number, top: number, width: number, height: number]

/** The named part, or the first of its kind for one that this build does not have. */
function part<K extends Choice>(kind: K, id: string): (typeof parts)[K][keyof (typeof parts)[K]] {
  const all = parts[kind]
  const known = Object.hasOwn(all, id) ? id : Object.keys(all)[0]
  return all[known as keyof typeof all]
}

/** The colours of a coat, for a swatch. */
export function residentColour(id: string): { coat: string; trim: string } {
  const { coat, trim } = part('colours', id)
  return { coat, trim }
}

/**
 * A face's layers from the back to the front. The ears, head and eyes turn with
 * the head; the jaw and nose are in front of it and move by themselves.
 */
export function residentFace(
  look: ResidentLook,
  eyesShut = false,
): { head: ResidentFaceLayer[]; front: ResidentFaceLayer[] } {
  const colour: { coat: string; trim: string; overlap?: string } = part('colours', look.colour)
  const ears = part('ears', look.ears)
  const snout = part('snouts', look.snout)
  const fill = (path: string, paint: string): ResidentShape => ({ kind: 'fill', path, colour: paint })
  const line = (path: string): ResidentShape => ({ kind: 'line', path, colour: parts.ink, width: parts.eyeLineWidth })

  const earColour = ears.over ? (colour.overlap ?? colour.trim) : colour.trim
  const earLayers: ResidentFaceLayer[] = [
    { part: 'earBack', shapes: [fill(ears.back, earColour)] },
    { part: 'earFront', shapes: [fill(ears.front, earColour)] },
  ]
  const head: ResidentFaceLayer = { part: 'head', shapes: [fill(part('heads', look.head), colour.coat)] }
  const eyes: ResidentFaceLayer = {
    part: 'eyes',
    shapes: eyesShut
      ? [line(parts.shutEyes)]
      : part('eyes', look.eyes).map(({ paint, path }) =>
          paint === 'line' ? line(path) : fill(path, paint === 'glint' ? parts.glint : parts.ink),
        ),
  }
  return {
    head: ears.over ? [head, ...earLayers, eyes] : [...earLayers, head, eyes],
    front: [
      { part: 'jaw', shapes: [fill(snout.jaw, colour.coat)] },
      { part: 'nose', shapes: [fill(snout.nose, colour.trim)] },
    ],
  }
}

/** A face picked by chance, for "Surprise me". `random` answers from 0 up to 1. */
export function randomResidentLook(random: () => number): ResidentLook {
  const pick = (ids: readonly string[]) => ids[Math.floor(random() * ids.length)] ?? ids[0]!
  return {
    colour: pick(RESIDENT_CHOICES.colour),
    ears: pick(RESIDENT_CHOICES.ears),
    head: pick(RESIDENT_CHOICES.head),
    eyes: pick(RESIDENT_CHOICES.eyes),
    snout: pick(RESIDENT_CHOICES.snout),
  }
}
