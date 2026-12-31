// Where the rings go on the copy of a picture that a message's comments are on
// (`commentedPictures` in chat-quotes.ts), and how they look. The desktop
// (`agentChat/imageAttachments.ts`) and the phone (`pictureMarker.ts`) each draw
// them on a canvas of their own, with `drawRings`.
//
// A ring is open, with only a breath of fill, so that what is under it can
// still be seen. It is red inside a white casing with a thin dark edge, so one
// of the three stands out on whatever the picture is there. These are pixels in
// a picture for an agent and not part of the app's window, so they are the same
// in light and dark.

import type { CommentedPicture } from './chat-quotes'

type Size = { width: number; height: number }

/** The part of a canvas's context that a ring is drawn with. */
export type RingCanvas = {
  beginPath(): void
  arc(x: number, y: number, radius: number, start: number, end: number): void
  fill(): void
  stroke(): void
  fillText(text: string, x: number, y: number): void
  fillStyle: unknown
  strokeStyle: unknown
  lineWidth: number
  font: string
  textAlign: string
  textBaseline: string
}

export type PlacedRing = {
  x: number
  y: number
  radius: number
  /** The width of the coloured line. */
  line: number
  /** The number beside it, in a disc that is wholly on the picture. */
  badge?: { text: string; x: number; y: number; radius: number }
}

const RED = '#e5162b'
const WHITE = '#ffffff'
const EDGE = 'rgba(0, 0, 0, 0.55)'
const TINT = 'rgba(229, 22, 43, 0.06)'

/** The rings of a picture drawn at `size`, in its pixels. They grow with the picture. */
export function placeRings(size: Size, rings: CommentedPicture['rings']): PlacedRing[] {
  const { width, height } = size
  const shorter = Math.min(width, height)
  // By the area, so that a long page's rings are not lost on it, and never most of a narrow one.
  const radius = Math.min(Math.max(12, Math.sqrt(width * height) * 0.04), Math.max(4, shorter * 0.3))
  const line = Math.max(1.5, radius * 0.11)
  return rings.map(({ spot, label }) => {
    const x = (spot.x / 100) * width
    const y = (spot.y / 100) * height
    if (!label) return { x, y, radius, line }
    const disc = Math.min(Math.max(8, radius * 0.5), shorter / 2)
    // On the ring's upper right, or on the other side where the picture ends.
    const away = (radius + disc * 0.6) * Math.SQRT1_2
    const across = x + away + disc <= width ? x + away : x - away
    const up = y - away - disc >= 0 ? y - away : y + away
    const within = (at: number, of: number) => Math.min(Math.max(at, disc), of - disc)
    return { x, y, radius, line, badge: { text: label, x: within(across, width), y: within(up, height), radius: disc } }
  })
}

/** Draws the rings over a picture that already fills the canvas. */
export function drawRings(canvas: RingCanvas, size: Size, rings: CommentedPicture['rings']): void {
  const placed = placeRings(size, rings)
  const circle = (x: number, y: number, radius: number) => {
    canvas.beginPath()
    canvas.arc(x, y, radius, 0, Math.PI * 2)
  }
  for (const { x, y, radius, line } of placed) {
    circle(x, y, radius)
    canvas.fillStyle = TINT
    canvas.fill()
    for (const [color, width] of [
      [EDGE, line * 2.6],
      [WHITE, line * 2.1],
      [RED, line],
    ] as const) {
      canvas.strokeStyle = color
      canvas.lineWidth = width
      canvas.stroke()
    }
  }
  // The numbers over every ring, so that no ring crosses one.
  for (const { line, badge } of placed) {
    if (!badge) continue
    circle(badge.x, badge.y, badge.radius - line)
    canvas.strokeStyle = EDGE
    canvas.lineWidth = line * 1.6
    canvas.stroke()
    canvas.strokeStyle = WHITE
    canvas.lineWidth = line * 1.1
    canvas.stroke()
    canvas.fillStyle = RED
    canvas.fill()
    canvas.fillStyle = WHITE
    canvas.font = `700 ${badge.radius * (badge.text.length > 2 ? 0.8 : 1.1)}px sans-serif`
    canvas.textAlign = 'center'
    canvas.textBaseline = 'middle'
    canvas.fillText(badge.text, badge.x, badge.y)
  }
}
