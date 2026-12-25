// Charts and figures of a surface panel (catalogue 8): Chart, Stat, Sparkline
// and Steps. A panel gives the data; BuildDog draws the marks, the axis, the
// legend and the readout, in the design system's chart colours, which hold
// their contrast in light and dark.
//
// A series is never told apart by colour alone. Each line or area ends in a
// marker of its own shape, which its key in the legend repeats, and bars keep
// the legend's order within each group and up each stack. A screen reader
// reads the same records from a table that only it sees.
//
// One SVG path is drawn for each series, however many records it holds, so a
// long series costs the window a few elements rather than one for each point.

import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react'

import { copy } from '../../../../../shared/copy'
import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { niceScale } from '../../usage/usageDashboardModel'
import { OVERLAY_SURFACE_CLASS } from '../../ui/tokens'
import { ComponentIcon } from './componentIcons'
import { toneInk, useComponents } from './componentsContext'

type Props = { node: ComponentNode; path: string }

const t = copy.extensions.components.componentsCharts

type Series = { key: string; label: string }
type Datum = Record<string, string | number | null>

/** Series N wears chart colour N; the catalogue caps a chart at eight, so none is cycled. */
const seriesColor = (index: number): string => `var(--chart-${index + 1})`

/** The plot's height for each `height`, in pixels. */
const PLOT_HEIGHT: Record<string, number> = { sm: 128, md: 192, lg: 256 }
/** The width that the plot is drawn at until it has been measured (and in a test, which measures nothing). */
const DEFAULT_WIDTH = 600
const BAR_MAX = 24
const GAP = 2
const RADIUS = 4
/** The width of a bar's band, in pixels, that leaves room for its own label below it. */
const BAR_LABEL_ROOM = 48

// ── Numbers ─────────────────────────────────────────────────────────────────

type NumberFormats = {
  full: Intl.NumberFormat
  small: Intl.NumberFormat
  compact: Intl.NumberFormat
  plain: Intl.NumberFormat
}

function numberFormats(locale: string): NumberFormats {
  return {
    full: new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }),
    small: new Intl.NumberFormat(locale, { maximumSignificantDigits: 3 }),
    compact: new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }),
    // A numeric x is a place along the axis, such as a year, so it has no thousands separator.
    plain: new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: 6 }),
  }
}

/** A value as the readout, the table and a stat show it: below 1, to three significant digits, so 0.0034 is not "0". */
function formatNumber(value: number, formats: NumberFormats): string {
  return Math.abs(value) < 1 ? formats.small.format(value) : formats.full.format(value)
}

/** A value with its unit; a percent sign sits against the number, as it is written. */
function withUnit(text: string, unit: unknown): string {
  if (typeof unit !== 'string' || unit === '') return text
  return unit === '%' ? `${text}%` : `${text} ${unit}`
}

function valueText(value: number | null, unit: unknown, formats: NumberFormats): string {
  return value === null ? t.noValue : withUnit(formatNumber(value, formats), unit)
}

function xText(value: unknown, formats: NumberFormats): string {
  return typeof value === 'number' ? formats.plain.format(value) : String(value ?? '')
}

/** A value scale from the lowest to the highest value, through zero, on round steps. */
function valueScale(low: number, high: number, ticks: number): { bottom: number; top: number; step: number } {
  const lo = Math.min(0, low)
  const hi = Math.max(0, high)
  if (lo === 0) {
    const { top, step } = niceScale(hi, ticks)
    return { bottom: 0, top, step }
  }
  const { step } = niceScale(hi - lo, ticks)
  return { bottom: Math.floor(lo / step) * step, top: Math.max(step, Math.ceil(hi / step) * step), step }
}

/** The fraction digits that a step needs, such as 2 for 0.25, up to 6. */
function stepDecimals(step: number): number {
  const text = step.toFixed(6).replace(/0+$/, '')
  return text.length - text.indexOf('.') - 1
}

/**
 * The tick values from the top of a scale to its bottom. Each is counted from
 * the bottom and rounded to the step's digits, so that adding up steps leaves
 * no remainder such as -0.00000001 where the zero line is.
 */
export function chartTicks(scale: { bottom: number; top: number; step: number }): number[] {
  const decimals = stepDecimals(scale.step)
  const count = Math.round((scale.top - scale.bottom) / scale.step)
  const ticks: number[] = []
  for (let index = count; index >= 0; index--) {
    const value = Number((scale.bottom + index * scale.step).toFixed(decimals))
    ticks.push(Math.abs(value) < scale.step / 1e6 ? 0 : value)
  }
  return ticks
}

// ── Marks ───────────────────────────────────────────────────────────────────

/** The marker that ends series N's line, and its key in the legend: eight shapes for eight series. */
function markerPath(index: number, cx: number, cy: number, r: number): string {
  const p = (x: number, y: number) => `${(cx + x * r).toFixed(2)},${(cy + y * r).toFixed(2)}`
  switch (index % 8) {
    case 0:
      return `M${p(-1, 0)}A${r},${r} 0 1 0 ${p(1, 0)}A${r},${r} 0 1 0 ${p(-1, 0)}Z`
    case 1:
      return `M${p(-0.85, -0.85)}L${p(0.85, -0.85)}L${p(0.85, 0.85)}L${p(-0.85, 0.85)}Z`
    case 2:
      return `M${p(0, -1.1)}L${p(1, 0.8)}L${p(-1, 0.8)}Z`
    case 3:
      return `M${p(0, -1.15)}L${p(1.15, 0)}L${p(0, 1.15)}L${p(-1.15, 0)}Z`
    case 4:
      return `M${p(0, 1.1)}L${p(1, -0.8)}L${p(-1, -0.8)}Z`
    case 5:
      return `M${p(-0.4, -1)}L${p(0.4, -1)}L${p(0.4, -0.4)}L${p(1, -0.4)}L${p(1, 0.4)}L${p(0.4, 0.4)}L${p(0.4, 1)}L${p(-0.4, 1)}L${p(-0.4, 0.4)}L${p(-1, 0.4)}L${p(-1, -0.4)}L${p(-0.4, -0.4)}Z`
    case 6:
      return `M${p(-1.1, 0)}L${p(0.8, -1)}L${p(0.8, 1)}Z`
    default:
      return `M${p(1.1, 0)}L${p(-0.8, -1)}L${p(-0.8, 1)}Z`
  }
}

/** A bar from `from` to `to` (pixels down the plot), its data end rounded when `round`. */
function barPath(x: number, width: number, from: number, to: number, round: boolean): string {
  const up = to <= from
  const height = Math.abs(to - from)
  if (height <= 0 || width <= 0) return ''
  const r = round ? Math.min(RADIUS, width / 2, height) : 0
  const f = (value: number) => value.toFixed(2)
  if (r === 0) return `M${f(x)},${f(from)}V${f(to)}H${f(x + width)}V${f(from)}Z`
  const end = up ? to + r : to - r
  const sweep = up ? 1 : 0
  return (
    `M${f(x)},${f(from)}V${f(end)}` +
    `A${r},${r} 0 0 ${sweep} ${f(x + r)},${f(to)}H${f(x + width - r)}` +
    `A${r},${r} 0 0 ${sweep} ${f(x + width)},${f(end)}V${f(from)}Z`
  )
}

/** A line through points, broken where a value is missing. */
function linePath(points: ReadonlyArray<readonly [number, number] | null>): string {
  let d = ''
  let drawing = false
  for (const point of points) {
    if (!point) {
      drawing = false
      continue
    }
    d += `${drawing ? 'L' : 'M'}${point[0].toFixed(2)},${point[1].toFixed(2)}`
    drawing = true
  }
  return d
}

/** The area between a lower and an upper edge, in runs between missing values. */
function areaPath(upper: ReadonlyArray<readonly [number, number] | null>, lower: readonly number[]): string {
  let d = ''
  let run: Array<{ x: number; y: number; base: number }> = []
  const close = () => {
    if (run.length > 0) {
      d += `M${run.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join('L')}`
      d += `L${[...run]
        .reverse()
        .map((p) => `${p.x.toFixed(2)},${p.base.toFixed(2)}`)
        .join('L')}Z`
    }
    run = []
  }
  upper.forEach((point, index) => {
    if (!point) return close()
    run.push({ x: point[0], y: point[1], base: lower[index]! })
  })
  close()
  return d
}

// ── Chart ───────────────────────────────────────────────────────────────────

function valueOf(datum: Datum, key: string): number | null {
  const value = datum[key]
  return typeof value === 'number' ? value : null
}

/** The plot's width in pixels, once the window has laid it out. */
function usePlotWidth(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(DEFAULT_WIDTH)
  useEffect(() => {
    const element = ref.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const measured = Math.round(element.getBoundingClientRect().width)
      if (measured > 0) setWidth(measured)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [ref, width]
}

export function ChartView({ node }: Props): JSX.Element {
  const view = useComponents()
  const titleId = useId()
  const p = node.props
  const label = String(p.label ?? '')
  const kind = p.kind === 'bar' || p.kind === 'area' ? p.kind : 'line'
  const stacked = p.stacked === true && kind !== 'line'
  const data = (p.data ?? []) as Datum[]
  const series = (p.series ?? []) as Series[]
  const xKey = String(p.x ?? '')
  const height = PLOT_HEIGHT[String(p.height)] ?? PLOT_HEIGHT.md!
  const ticks = height <= PLOT_HEIGHT.sm! ? 2 : 4
  const formats = useMemo(() => numberFormats(view.locale), [view.locale])
  const [plotRef, width] = usePlotWidth()
  const [active, setActive] = useState<number | null>(null)
  const count = data.length

  // Each record's series, piled on each other when stacked: [lower, upper] in value units.
  const layers = data.map((datum) => {
    let up = 0
    let down = 0
    return series.map((each) => {
      const value = valueOf(datum, each.key)
      if (!stacked) return value === null ? null : ([0, value] as const)
      const amount = value ?? 0
      const from = amount >= 0 ? up : down
      const to = from + amount
      if (amount >= 0) up = to
      else down = to
      return [from, to] as const
    })
  })

  let low = 0
  let high = 0
  for (const row of layers)
    for (const span of row) {
      if (!span) continue
      low = Math.min(low, span[0], span[1])
      high = Math.max(high, span[0], span[1])
    }
  const scale = valueScale(low, high, ticks)
  const y = (value: number): number => height - ((value - scale.bottom) / (scale.top - scale.bottom)) * height
  const band = count > 0 ? width / count : width
  const xAt = (index: number): number =>
    kind === 'bar' ? (index + 0.5) * band : count > 1 ? (index / (count - 1)) * width : width / 2
  const tickValues = chartTicks(scale)
  const tickFormat = new Intl.NumberFormat(view.locale, { maximumFractionDigits: stepDecimals(scale.step) })
  const tickText = (value: number): string =>
    Math.max(Math.abs(scale.top), Math.abs(scale.bottom)) >= 10_000
      ? formats.compact.format(value)
      : tickFormat.format(value)
  const formatValue = (value: number | null): string => valueText(value, p.unit, formats)

  const marks = series.map((each, seriesIndex) => {
    const color = seriesColor(seriesIndex)
    if (kind === 'bar') {
      let d = ''
      const groups = stacked ? 1 : series.length
      const group = Math.min(band * 0.8, groups * BAR_MAX + (groups - 1) * GAP)
      const barWidth = Math.max(1, (group - (groups - 1) * GAP) / groups)
      layers.forEach((row, index) => {
        const span = row[seriesIndex]
        if (!span || span[0] === span[1]) return
        const left = xAt(index) - group / 2 + (stacked ? 0 : seriesIndex * (barWidth + GAP))
        // The outermost segment of a stack has the rounded end; the others leave a gap above them.
        const outermost = !stacked || row.slice(seriesIndex + 1).every((next) => !next || next[0] === next[1])
        const from = y(span[0])
        let to = y(span[1])
        if (!outermost) to += span[1] >= span[0] ? GAP : -GAP
        d += barPath(left, barWidth, from, to, outermost)
      })
      return <path key={each.key} d={d} fill={color} />
    }
    const points = layers.map((row, index) => {
      const span = row[seriesIndex]
      if (!span) return null
      return [xAt(index), y(span[1])] as const
    })
    const lower = layers.map((row) => y(row[seriesIndex]?.[0] ?? 0))
    let last: readonly [number, number] | null = null
    for (const point of points) if (point) last = point
    return (
      <g key={each.key}>
        {kind === 'area' ? <path d={areaPath(points, lower)} fill={color} fillOpacity={stacked ? 0.25 : 0.12} /> : null}
        <path
          d={linePath(points)}
          fill="none"
          stroke={color}
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {last ? (
          <path
            d={markerPath(seriesIndex, last[0], last[1], 4)}
            fill={color}
            stroke="var(--bg-surface)"
            strokeWidth={2}
            paintOrder="stroke"
          />
        ) : null}
      </g>
    )
  })

  const pick = (event: PointerEvent<HTMLDivElement>): void => {
    const box = event.currentTarget.getBoundingClientRect()
    if (box.width <= 0 || count === 0) return
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))
    setActive(kind === 'bar' ? Math.min(count - 1, Math.floor(share * count)) : Math.round(share * (count - 1)))
  }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (count === 0) return
    const lastIndex = count - 1
    const next =
      event.key === 'ArrowLeft'
        ? Math.max(0, (active ?? lastIndex) - 1)
        : event.key === 'ArrowRight'
          ? Math.min(lastIndex, (active ?? lastIndex) + 1)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? lastIndex
              : null
    if (next === null) return
    event.preventDefault()
    setActive(next)
  }

  const labelIndexes =
    kind === 'bar' && count <= 12 && band >= BAR_LABEL_ROOM
      ? [...Array(count).keys()]
      : count > 2
        ? [0, Math.floor((count - 1) / 2), count - 1]
        : [...Array(count).keys()]
  const at = (index: number): number => (xAt(index) / width) * 100
  const left = active === null ? 0 : at(active)
  const legend = series.length > 1
  const readout = active === null ? null : data[active]

  return (
    <figure className="m-0 flex min-w-0 flex-col gap-2" aria-labelledby={titleId}>
      <figcaption id={titleId} className="sr-only">
        {label}
      </figcaption>
      {legend ? (
        <ul className="m-0 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-meta" aria-hidden="true">
          {series.map((each, index) => (
            <li key={each.key} className="flex items-center gap-1.5 text-[color:var(--text-default)]">
              <SeriesKey index={index} kind={kind} />
              {each.label}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <div
          className="relative text-micro tabular-nums text-[color:var(--text-subtle)]"
          style={{ height }}
          aria-hidden="true"
        >
          {tickValues.map((value) => (
            <span
              key={value}
              className="absolute right-0 -translate-y-1/2 whitespace-nowrap"
              style={{ top: `${(y(value) / height) * 100}%` }}
            >
              {tickText(value)}
            </span>
          ))}
          <span className="invisible block whitespace-nowrap">
            {tickText(Math.abs(scale.bottom) > Math.abs(scale.top) ? scale.bottom : scale.top)}
          </span>
        </div>
        <div
          ref={plotRef}
          className="relative rounded-sm focus-visible:focus-ring"
          style={{ height }}
          tabIndex={0}
          role="group"
          aria-roledescription="chart"
          aria-label={t.arrowKeys(label)}
          onPointerMove={pick}
          onPointerLeave={() => setActive(null)}
          onFocus={() => setActive((current) => current ?? (count > 0 ? count - 1 : null))}
          onBlur={() => setActive(null)}
          onKeyDown={onKeyDown}
        >
          <svg
            className="absolute inset-0 h-full w-full overflow-visible"
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {tickValues.map((value) => (
              <line
                key={value}
                x1={0}
                x2={width}
                y1={y(value)}
                y2={y(value)}
                stroke={value === 0 ? 'var(--border-default)' : 'var(--border-subtle)'}
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {active !== null && kind === 'bar' ? (
              <rect x={active * band} y={0} width={band} height={height} fill="var(--bg-hover)" />
            ) : null}
            {marks}
          </svg>
          {active !== null && readout ? (
            <>
              {kind === 'bar' ? null : (
                <div
                  className="pointer-events-none absolute inset-y-0 w-px bg-[color:var(--border-strong)]"
                  style={{ left: `${left}%` }}
                  aria-hidden="true"
                />
              )}
              <div
                role="status"
                className={`pointer-events-none absolute top-2 z-[var(--z-popover)] min-w-36 px-3 py-2 ${OVERLAY_SURFACE_CLASS}`}
                style={left > 60 ? { right: `calc(${100 - left}% + 12px)` } : { left: `calc(${left}% + 12px)` }}
              >
                <div className="mb-1.5 text-micro text-[color:var(--text-subtle)]">{xText(readout[xKey], formats)}</div>
                <div className="flex flex-col gap-1">
                  {series.map((each, index) => (
                    <div key={each.key} className="flex items-center gap-2 text-meta">
                      <span
                        className="h-0.5 w-3 shrink-0 rounded-full"
                        style={{ backgroundColor: seriesColor(index) }}
                        aria-hidden="true"
                      />
                      <span className="tabular-nums font-medium text-[color:var(--text-strong)]">
                        {formatValue(valueOf(readout, each.key))}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[color:var(--text-muted)]">{each.label}</span>
                    </div>
                  ))}
                  {stacked && series.length > 1 ? (
                    <div className="mt-1.5 flex items-center gap-2 text-meta">
                      <span className="tabular-nums font-medium text-[color:var(--text-strong)]">
                        {formatValue(series.reduce((sum, each) => sum + (valueOf(readout, each.key) ?? 0), 0))}
                      </span>
                      <span className="text-[color:var(--text-muted)]">{t.total}</span>
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}
        </div>
        <div aria-hidden="true" />
        <div className="relative h-4 text-micro text-[color:var(--text-subtle)]" aria-hidden="true">
          {labelIndexes.map((index) => (
            <span
              key={index}
              className={`absolute whitespace-nowrap ${
                kind === 'bar' || (index !== 0 && index !== count - 1)
                  ? '-translate-x-1/2'
                  : index === 0
                    ? ''
                    : '-translate-x-full'
              }`}
              style={{ left: `${at(index)}%` }}
            >
              {xText(data[index]![xKey], formats)}
            </span>
          ))}
        </div>
      </div>
      <ChartTable label={label} data={data} series={series} xKey={xKey} unit={p.unit} formats={formats} />
    </figure>
  )
}

/**
 * The records as a table that only a screen reader sees. Drawn again only when
 * the data changes: the pointer moving along the plot does not format every
 * value again.
 */
const ChartTable = memo(function ChartTable({
  label,
  data,
  series,
  xKey,
  unit,
  formats,
}: {
  label: string
  data: Datum[]
  series: Series[]
  xKey: string
  unit: unknown
  formats: NumberFormats
}): JSX.Element {
  return (
    <table className="sr-only">
      <caption>{label}</caption>
      <thead>
        <tr>
          <td />
          {series.map((each) => (
            <th key={each.key} scope="col">
              {each.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.map((datum, index) => (
          <tr key={index}>
            <th scope="row">{xText(datum[xKey], formats)}</th>
            {series.map((each) => (
              <td key={each.key}>{valueText(valueOf(datum, each.key), unit, formats)}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
})

/** A series' key in the legend: its marker on a short line, or a swatch for bars. */
function SeriesKey({ index, kind }: { index: number; kind: 'line' | 'area' | 'bar' }): JSX.Element {
  const color = seriesColor(index)
  if (kind === 'bar')
    return (
      <svg width={10} height={10} viewBox="0 0 10 10" aria-hidden="true" className="shrink-0">
        <rect width={10} height={10} rx={2} fill={color} />
      </svg>
    )
  return (
    <svg width={18} height={10} viewBox="0 0 18 10" aria-hidden="true" className="shrink-0">
      <line x1={1} x2={17} y1={5} y2={5} stroke={color} strokeWidth={2} strokeLinecap="round" />
      <path
        d={markerPath(index, 9, 5, 3.5)}
        fill={color}
        stroke="var(--bg-surface)"
        strokeWidth={1.5}
        paintOrder="stroke"
      />
    </svg>
  )
}

// ── Stat ────────────────────────────────────────────────────────────────────

export function StatView({ node }: Props): JSX.Element {
  const view = useComponents()
  const formats = useMemo(() => numberFormats(view.locale), [view.locale])
  const p = node.props
  const value = typeof p.value === 'number' ? formatNumber(p.value, formats) : String(p.value ?? '')
  const change =
    typeof p.change === 'number'
      ? `${p.change > 0 ? '+' : p.change < 0 ? '−' : ''}${formatNumber(Math.abs(p.change), formats)}`
      : typeof p.change === 'string'
        ? p.change
        : null
  const direction =
    typeof p.change === 'number'
      ? Math.sign(p.change)
      : typeof p.change === 'string'
        ? p.change.startsWith('-') || p.change.startsWith('−')
          ? -1
          : p.change.startsWith('+')
            ? 1
            : 0
        : 0
  const ink = toneInk(p.tone)
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-meta text-[color:var(--text-muted)]">{String(p.label ?? '')}</span>
      <span className="flex items-baseline gap-1 text-[color:var(--text-strong)]">
        <span className="text-title font-semibold">{value}</span>
        {typeof p.unit === 'string' ? <span className="text-body text-[color:var(--text-muted)]">{p.unit}</span> : null}
      </span>
      {change !== null || typeof p.caption === 'string' ? (
        <span className="flex flex-wrap items-center gap-x-1.5 text-meta">
          {change !== null ? (
            <span
              className="inline-flex items-center gap-0.5 font-medium tabular-nums"
              style={ink ? { color: ink } : undefined}
            >
              {direction !== 0 ? <ChangeArrow up={direction > 0} /> : null}
              {change}
            </span>
          ) : null}
          {typeof p.caption === 'string' ? <span className="text-[color:var(--text-muted)]">{p.caption}</span> : null}
        </span>
      ) : null}
    </div>
  )
}

function ChangeArrow({ up }: { up: boolean }): JSX.Element {
  return (
    <svg viewBox="0 0 12 12" className="icon-xs" aria-hidden="true">
      <path
        d={up ? 'M6 9.5V2.5M3 5.5l3-3 3 3' : 'M6 2.5v7M3 6.5l3 3 3-3'}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

// ── Sparkline ───────────────────────────────────────────────────────────────

const SPARK_WIDTH = 120
const SPARK_HEIGHT = 28
const SPARK_INSET = 3

export function SparklineView({ node }: Props): JSX.Element {
  const view = useComponents()
  const formats = useMemo(() => numberFormats(view.locale), [view.locale])
  const p = node.props
  const values = (p.values ?? []) as Array<number | null>
  const color = toneInk(p.tone) ?? seriesColor(0)
  const present = values.filter((value): value is number => value !== null)
  // A loop rather than Math.min(...present), which overflows the stack on a long series.
  let low = present.length > 0 ? Infinity : 0
  let high = present.length > 0 ? -Infinity : 0
  for (const value of present) {
    if (value < low) low = value
    if (value > high) high = value
  }
  const range = high - low || 1
  const n = values.length
  const points = values.map((value, index) =>
    value === null
      ? null
      : ([
          n > 1 ? SPARK_INSET + (index / (n - 1)) * (SPARK_WIDTH - 2 * SPARK_INSET) : SPARK_WIDTH / 2,
          SPARK_HEIGHT - SPARK_INSET - ((value - low) / range) * (SPARK_HEIGHT - 2 * SPARK_INSET),
        ] as const),
  )
  let last: readonly [number, number] | null = null
  for (const point of points) if (point) last = point
  const name = t.sparkline(
    String(p.label ?? ''),
    present.length,
    formatNumber(present[0] ?? 0, formats),
    formatNumber(present.at(-1) ?? 0, formats),
    formatNumber(low, formats),
    formatNumber(high, formats),
  )
  return (
    <svg
      width={SPARK_WIDTH}
      height={SPARK_HEIGHT}
      viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
      role="img"
      aria-label={name}
      className="shrink-0 overflow-visible"
    >
      {p.area === true ? (
        <path
          d={areaPath(
            points,
            points.map(() => SPARK_HEIGHT),
          )}
          fill={color}
          fillOpacity={0.12}
        />
      ) : null}
      <path
        d={linePath(points)}
        fill="none"
        stroke={color}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {last ? <circle cx={last[0]} cy={last[1]} r={2.5} fill={color} /> : null}
    </svg>
  )
}

// ── Steps ───────────────────────────────────────────────────────────────────

const STEP_ICON: Record<string, string> = {
  pending: 'lifecycle-todo',
  current: 'lifecycle-in-progress',
  done: 'lifecycle-done',
  failed: 'lifecycle-failed',
  blocked: 'lifecycle-blocked',
  skipped: 'lifecycle-archived',
}

type Step = { key: string; label: string; state: keyof typeof t.stepState; description?: string }

export function StepsView({ node }: Props): JSX.Element {
  const steps = (node.props.steps ?? []) as Step[]
  const horizontal = node.props.orientation === 'horizontal'
  return (
    <ol
      aria-label={String(node.props.label ?? '')}
      className={`m-0 flex list-none p-0 ${horizontal ? 'flex-row flex-wrap gap-x-4 gap-y-2' : 'flex-col'}`}
    >
      {steps.map((step, index) => {
        const lastStep = index === steps.length - 1
        const quiet = step.state === 'pending' || step.state === 'skipped'
        return (
          <li
            key={step.key}
            aria-current={step.state === 'current' ? 'step' : undefined}
            className={`flex min-w-0 gap-2 ${horizontal ? 'items-center' : ''}`}
          >
            <span className={`flex shrink-0 flex-col items-center ${horizontal ? '' : 'self-stretch'}`}>
              <span className="flex h-5 items-center">
                <ComponentIcon name={STEP_ICON[step.state] ?? 'lifecycle-todo'} />
              </span>
              {!horizontal && !lastStep ? (
                <span className="my-0.5 w-px flex-1 bg-[color:var(--border-default)]" aria-hidden="true" />
              ) : null}
            </span>
            <span className={`flex min-w-0 flex-col ${horizontal || lastStep ? '' : 'pb-3'}`}>
              <span
                className={`text-body leading-5 ${
                  quiet ? 'text-[color:var(--text-muted)]' : 'text-[color:var(--text-strong)]'
                } ${step.state === 'current' ? 'font-medium' : ''} ${step.state === 'skipped' ? 'line-through' : ''}`}
              >
                {step.label}
                <span className="sr-only">, {t.stepState[step.state]}</span>
              </span>
              {step.description && !horizontal ? (
                <span className="text-meta text-[color:var(--text-muted)]">{step.description}</span>
              ) : null}
            </span>
            {horizontal && !lastStep ? (
              <span className="h-px w-4 shrink-0 bg-[color:var(--border-default)]" aria-hidden="true" />
            ) : null}
          </li>
        )
      })}
    </ol>
  )
}
