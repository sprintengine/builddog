import '@renderer/assets/index.css'
import './gallery.css'
import { Component, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { bindFocusSourceAttribute } from '@renderer/utils/focusSource'
import type { Specimen } from './specimen'

// The page that ../components.mjs pictures: `?show=<name>` draws one specimen
// with the app's real components and its real stylesheet. It is built into a
// scratch folder for the walk and is in no build of the app.

const families = import.meta.glob<{ specimens: Specimen[] }>('./specimens/*.tsx', { eager: true })

const all = Object.entries(families).flatMap(([path, { specimens }]) =>
  specimens.map((specimen) => ({ family: path.replace(/^.*\/|\.tsx$/g, ''), specimen })),
)

const names = all.map(({ specimen }) => specimen.name)
const twice = names.find((name, index) => names.indexOf(name) !== index)
if (twice) throw new Error(`Two specimens are named ${twice}.`)

type Gallery = {
  list: { name: string; family: string; covers: string[]; steps: object[] | null }[]
  /** What could not be drawn, by the cell it is in. */
  failures: string[]
}
const gallery: Gallery = {
  list: all.map(({ family, specimen }) => ({
    name: specimen.name,
    family,
    covers: specimen.covers,
    // A sheet has none, and a page may need none.
    steps: 'cells' in specimen ? null : (specimen.steps ?? []),
  })),
  failures: [],
}
Object.assign(window, { gallery })

/** Keeps a component that cannot be drawn from taking the rest of the sheet with it. */
class Guard extends Component<{ label: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(error: unknown) {
    gallery.failures.push(`${this.props.label}: ${error instanceof Error ? error.message : String(error)}`)
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

function Shown({ specimen }: { specimen: Specimen }) {
  if (!('cells' in specimen)) {
    return (
      <Guard label="page">
        <specimen.draw />
      </Guard>
    )
  }
  return (
    <div className="gallery-sheet">
      {Object.entries(specimen.cells).map(([label, cell]) => {
        const { draw: Draw, force, on, width } = typeof cell === 'function' ? { draw: cell } : cell
        return (
          <figure key={label}>
            <figcaption>{label}</figcaption>
            <div className="gallery-cell" data-force={force} data-force-on={on} style={{ width }}>
              <Guard label={label}>
                <Draw />
              </Guard>
            </div>
          </figure>
        )
      })}
    </div>
  )
}

// As in the app: a focus ring is drawn once the keyboard moves the focus.
bindFocusSourceAttribute()

const name = new URLSearchParams(location.search).get('show')
const shown = all.find(({ specimen }) => specimen.name === name)
if (shown) createRoot(document.getElementById('root')!).render(<Shown specimen={shown.specimen} />)
