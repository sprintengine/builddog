// A2UI written for the protocol's basic catalogue, drawn with BuildDog's own
// catalogue. An agent or another server that writes A2UI writes it for the
// basic catalogue, and BuildDog draws one catalogue only, so such a surface is
// translated message by message before the reader sees it: its components
// become ours, and its catalogue id becomes ours. Its data model and its
// functions pass through unchanged, since our functions keep the basic
// catalogue's names and arguments.
//
// The mapping is the table below; `translate` applies it, with the few cases
// that need more than a rename. What cannot be drawn with our catalogue is
// drawn as a muted line of text that says so, in the words that the host
// supplies (`BasicCatalogCopy`, from the app's copy), and
// docs/design/extension-surfaces.md lists each gap.

import { COMPONENT_CATALOG_ID } from '../../extension-sdk/src/components/surface-catalog.js'
import type { ComponentIconName } from '../../extension-sdk/src/components/catalog.js'
import { POSITION_KEY, POSITIONAL } from './messages.js'

/** The basic catalogue's id in A2UI 1.0. */
export const BASIC_CATALOG_ID = 'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json'

type Component = Record<string, unknown> & { id: string; component: string }

type Rule = {
  /** Our component. */
  to: string
  /** Basic props kept, by our name for each; a prop that is not named is dropped. */
  props?: Readonly<Record<string, string>>
  /** Basic values that become props of ours: prop, then value, then what to set. */
  values?: Readonly<Record<string, Readonly<Record<string, Readonly<Record<string, unknown>>>>>>
  /** The basic `child`, a single id, becomes our `children`. */
  childAsChildren?: true
}

const ALIGN = { align: 'align' } as const
const JUSTIFY = {
  justify: {
    start: { justify: 'start' },
    center: { justify: 'center' },
    end: { justify: 'end' },
    spaceBetween: { justify: 'between' },
  },
} as const

/** How each basic component is drawn with ours, where a rename and a table of values say it all. */
export const BASIC_COMPONENT_RULES: Readonly<Record<string, Rule>> = {
  Text: { to: 'Text', props: { text: 'text' }, values: { variant: { caption: { muted: true, size: 'xs' } } } },
  Icon: { to: 'Icon', props: { name: 'name' } },
  Row: { to: 'Row', props: { children: 'children', ...ALIGN }, values: JUSTIFY },
  Column: { to: 'Stack', props: { children: 'children', ...ALIGN } },
  List: { to: 'Stack', props: { children: 'children', ...ALIGN } },
  Card: { to: 'Card', childAsChildren: true },
  Divider: { to: 'Separator', props: { axis: 'orientation' } },
  Button: {
    to: 'Button',
    props: { action: 'onPress', '@checks': '@checks' },
    values: { variant: { primary: { variant: 'solid', tone: 'accent' }, borderless: { variant: 'ghost' } } },
  },
  TextField: {
    to: 'Input',
    props: { label: 'label', value: 'value', placeholder: 'placeholder', '@checks': '@checks' },
    values: { variant: { obscured: { type: 'password' } } },
  },
  CheckBox: { to: 'Checkbox', props: { label: 'label', value: 'checked' } },
  Slider: { to: 'Slider', props: { label: 'label', min: 'min', max: 'max', value: 'value' } },
}

/**
 * The sentences drawn in place of what our catalogue cannot draw. The host
 * supplies them from the app's copy, so that the words live with the rest of
 * the app's words.
 */
export type BasicCatalogCopy = {
  image: string
  video: string
  audioPlayer: string
  modal: string
  dateTimeInput: string
  severalChoices: string
  /** A basic component that the catalogue does not have at all. */
  unknown(type: string): string
}

/** Basic components that our catalogue cannot draw, and which of the host's sentences is drawn in their place. */
const UNMAPPED: Readonly<Record<string, Exclude<keyof BasicCatalogCopy, 'unknown'>>> = {
  Image: 'image',
  Video: 'video',
  AudioPlayer: 'audioPlayer',
  Modal: 'modal',
  DateTimeInput: 'dateTimeInput',
  ChoicePicker: 'severalChoices',
}

/** Basic icon names that have one of ours; any other name is kept, and draws our neutral mark. */
export const BASIC_ICONS: Readonly<Record<string, ComponentIconName>> = {
  add: 'add',
  delete: 'delete',
  edit: 'edit',
  refresh: 'refresh',
  search: 'search',
  settings: 'settings',
  check: 'check',
  close: 'close',
  info: 'info',
  warning: 'warning',
  error: 'error',
  download: 'download',
  play: 'play',
  stop: 'stop',
  moreVert: 'more',
  moreHoriz: 'more',
  folder: 'folder',
  lock: 'lock',
  lockOpen: 'lock',
  calendarToday: 'schedule',
  event: 'schedule',
  share: 'link',
  attachFile: 'file',
  mail: 'chat',
  send: 'chat',
  star: 'spark',
  help: 'info',
}

const HEADING = /^(#{1,3})\s+(.*)$/su

/** A basic icon's name as ours: its own when there is one, or the same words in our spelling, which draws our neutral mark. */
function iconName(name: string): string {
  return BASIC_ICONS[name] ?? name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`).slice(0, 64)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** A control's label, or its id in words when the basic component gives none. */
function labelOf(component: Component): unknown {
  const label = component.label
  if (label !== undefined && label !== '') return label
  return component.id.replace(/[_-]+/gu, ' ').trim() || component.component
}

function unmapped(component: Component, sentence: string): Component {
  return { id: component.id, component: 'Text', muted: true, text: sentence }
}

/**
 * One basic component as ours. `known` holds the surface's basic components by
 * id, for a Button, whose label is a child Text or Icon in the basic catalogue
 * and its own text or icon in ours. Tabs make a Tab of ours for each tab, so a
 * component may become several.
 */
export function translateBasicComponent(
  component: Component,
  known: ReadonlyMap<string, Component>,
  copy: BasicCatalogCopy,
): Component[] {
  const type = component.component
  if (Object.hasOwn(UNMAPPED, type) && !(type === 'ChoicePicker' && component.variant !== 'multipleSelection'))
    return [unmapped(component, copy[UNMAPPED[type]!])]
  const base: Component = { id: component.id, component: type }
  if (isPlainObject(component['@accessibility'])) base['@accessibility'] = component['@accessibility']

  if (type === 'ChoicePicker') {
    // One choice: our RadioGroup, whose value is the chosen option's value.
    const options = Array.isArray(component.options) ? component.options : []
    return [
      {
        ...base,
        component: 'RadioGroup',
        label: labelOf(component),
        options: options.filter(isPlainObject).map((option) => ({
          value: String(option.value),
          label: typeof option.label === 'string' ? option.label : String(option.value),
        })),
        ...(component.value === undefined ? {} : { value: component.value }),
      },
    ]
  }
  if (type === 'Tabs') {
    const tabs = (Array.isArray(component.tabs) ? component.tabs : []).filter(isPlainObject)
    const ids = tabs.map((_, index) => `${component.id}_tab_${index}`)
    return [
      { ...base, component: 'Tabs', label: 'Tabs', children: ids },
      ...tabs.map((tab, index) => ({
        id: ids[index]!,
        component: 'Tab',
        value: String(index),
        label: typeof tab.title === 'string' ? tab.title : `Tab ${index + 1}`,
        children: typeof tab.child === 'string' ? [tab.child] : [],
      })),
    ]
  }

  const rule = BASIC_COMPONENT_RULES[type]
  if (!rule) return [unmapped(component, copy.unknown(type.slice(0, 64)))]
  const out: Component = { ...base, component: rule.to }
  for (const [from, to] of Object.entries(rule.props ?? {}))
    if (component[from] !== undefined) out[to] = component[from]
  // The basic catalogue's templates name no key, so their items are keyed by position.
  if (isPlainObject(out.children) && out.children.key === undefined)
    out.children = { ...out.children, key: POSITION_KEY, [POSITIONAL]: true }
  for (const [prop, table] of Object.entries(rule.values ?? {})) {
    const value = component[prop]
    if (typeof value === 'string' && Object.hasOwn(table, value)) Object.assign(out, table[value])
  }
  if (rule.childAsChildren && typeof component.child === 'string') out.children = [component.child]

  if (type === 'Text' && typeof component.text === 'string') {
    // The basic catalogue writes a heading as Markdown in a Text.
    const heading = HEADING.exec(component.text)
    if (heading) return [{ ...base, component: 'Heading', level: heading[1]!.length, text: heading[2] }]
  }
  if (type === 'List' && component.direction === 'horizontal') out.component = 'Row'
  if (type === 'Icon' && typeof component.name === 'string') out.name = iconName(component.name)
  if (type === 'Icon' && isPlainObject(component.name)) out.name = 'extension'
  if (type === 'TextField' && component.variant === 'longText') out.component = 'Textarea'
  if (type === 'Slider' && typeof component.steps === 'number' && typeof component.max === 'number') {
    const min = typeof component.min === 'number' ? component.min : 0
    out.step = (component.max - min) / Math.max(1, component.steps)
  }
  // Our controls are always named; a basic one may have no label, or an empty one.
  if (
    (type === 'Slider' || type === 'CheckBox' || type === 'TextField') &&
    (out.label === undefined || out.label === '')
  )
    out.label = labelOf(component)
  if (type === 'Button') {
    // Our Button holds its own text; a basic Button's label is a child component.
    const child = typeof component.child === 'string' ? known.get(component.child) : undefined
    if (child?.component === 'Icon' && typeof child.name === 'string') {
      const label = isPlainObject(component['@accessibility']) ? component['@accessibility'].label : undefined
      return [
        {
          ...base,
          component: 'IconButton',
          icon: iconName(child.name),
          label: typeof label === 'string' ? label : child.name,
          ...(out.onPress === undefined ? {} : { onPress: out.onPress }),
          ...(out['@checks'] === undefined ? {} : { '@checks': out['@checks'] }),
        },
      ]
    }
    if (child?.component === 'Text' && child.text !== undefined) out.text = child.text
  }
  return [out]
}

/**
 * A translator for one connection's messages written for the basic
 * catalogue: each message becomes the same message for ours. Messages for
 * any other catalogue pass through unchanged, and the reader judges them.
 */
export function createBasicCatalogTranslator(copy: BasicCatalogCopy): (message: unknown) => unknown {
  const surfaces = new Map<string, Map<string, Component>>()
  const components = (surfaceId: string, list: unknown): Component[] | null => {
    const known = surfaces.get(surfaceId)
    if (!known || !Array.isArray(list)) return null
    const incoming = list.filter(
      (each): each is Component =>
        isPlainObject(each) && typeof each.id === 'string' && typeof each.component === 'string',
    )
    for (const each of incoming) known.set(each.id, each)
    return incoming.flatMap((each) => translateBasicComponent(each, known, copy))
  }
  return (message) => {
    if (!isPlainObject(message)) return message
    const create = message.createSurface
    if (isPlainObject(create) && create.catalogId === BASIC_CATALOG_ID && typeof create.surfaceId === 'string') {
      surfaces.set(create.surfaceId, new Map())
      const translated = components(create.surfaceId, create.components)
      const { sendDataModel: _, ...rest } = create
      return {
        ...message,
        createSurface: { ...rest, catalogId: COMPONENT_CATALOG_ID, ...(translated ? { components: translated } : {}) },
      }
    }
    const update = message.updateComponents
    if (isPlainObject(update) && typeof update.surfaceId === 'string') {
      const translated = components(update.surfaceId, update.components)
      if (translated) return { ...message, updateComponents: { ...update, components: translated } }
    }
    const remove = message.deleteSurface
    if (isPlainObject(remove) && typeof remove.surfaceId === 'string') surfaces.delete(remove.surfaceId)
    return message
  }
}
