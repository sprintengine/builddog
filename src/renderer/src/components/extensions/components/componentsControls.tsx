// Buttons, lists and form controls of a surface panel, drawn with Studio's
// own controls. Each value control follows the edit protocol (componentValue.ts):
// Studio owns what the person types, so a render never drops characters.

import {
  useContext,
  useId,
  useMemo,
  type ChangeEvent,
  type ComponentProps,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
} from 'react'

import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import {
  DangerButton,
  FloatingButton,
  GhostButton,
  IconButton,
  OutlineButton,
  PrimaryButton,
  type ButtonSize,
  type IconButtonSize,
} from '../../ui/Buttons'
import { Checkbox } from '../../ui/Checkbox'
import { Input, Textarea } from '../../ui/Input'
import { RadioGroup } from '../../ui/RadioGroup'
import { RowButton } from '../../ui/RowButton'
import { Select } from '../../ui/Select'
import { Slider } from '../../ui/Slider'
import { Switch } from '../../ui/Switch'
import { toolbarItemProps, useInToolbarBand } from '../../ui/Toolbar'
import { FOCUS_RING_CLASS } from '../../ui/tokens'
import { Tooltip } from '../../ui/Tooltip'
import { componentGestureId, useGestureRef } from './componentGestures'
import { ComponentIcon } from './componentIcons'
import { useHostValue } from './componentValue'
import {
  booleanProp,
  callbackOf,
  ColumnContext,
  isMac,
  numberProp,
  stringProp,
  useComponents,
  usePress,
} from './componentsContext'
import {
  CONTEXT_MENU_SHORTCUT,
  mergeRefs,
  MenuTriggerContext,
  useContextMenu,
  withoutContextMenu,
  type MenuTrigger,
} from './componentsMenu'
import { isImeKey } from '../../../utils/imeKey'

type Props = { node: ComponentNode; path: string }

const BUTTON_SIZE: Record<string, ButtonSize> = { xs: 'xs', sm: 'sm', md: 'md' }
const ICON_SIZE: Record<string, IconButtonSize> = { xs: 'xs', sm: 'sm', md: 'md' }

function withTooltip(tooltip: unknown, control: JSX.Element): JSX.Element {
  return typeof tooltip === 'string' && tooltip ? <Tooltip content={tooltip}>{control}</Tooltip> : control
}

function gestureIdOf(node: ComponentNode): string | null {
  const callback = callbackOf(node.props.onPress)
  return callback ? componentGestureId.callback(callback) : null
}

type ButtonProps = ComponentProps<typeof PrimaryButton>

/**
 * A button that opens a Menu: it looks as it would anywhere, and its press
 * opens the menu. The stationary rule still measures it, by its own ref.
 */
function asMenuTrigger(trigger: MenuTrigger, ref: unknown): Record<string, unknown> {
  return {
    ref: mergeRefs(trigger.ref, ref as never),
    onClick: trigger.onClick,
    disabled: trigger.disabled,
    'aria-haspopup': trigger['aria-haspopup'],
    'aria-expanded': trigger['aria-expanded'],
    'aria-controls': trigger['aria-controls'],
  }
}

/**
 * The app's button for a variant and tone. No variant is the outline; `solid`
 * is the neutral filled button, the primary with `tone="accent"`, and the
 * destructive fill with `tone="danger"`.
 */
function drawButton(variant: unknown, tone: unknown, props: ButtonProps): JSX.Element {
  const danger = tone === 'danger'
  if (variant === 'ghost')
    return <GhostButton {...props} tone={danger ? 'danger' : tone === 'accent' ? 'accent' : 'neutral'} />
  if (variant === 'solid') {
    if (danger) return <DangerButton {...props} />
    if (tone === 'accent') return <PrimaryButton {...props} />
    return <FloatingButton {...props} />
  }
  return <OutlineButton {...props} tone={danger ? 'danger' : 'neutral'} />
}

export function ButtonView({ node, path }: Props): JSX.Element {
  const view = useComponents()
  const onPress = usePress(node)
  const ref = useGestureRef(gestureIdOf(node))
  const inBand = useInToolbarBand()
  const inColumn = useContext(ColumnContext)
  const trigger = useContext(MenuTriggerContext)
  const { variant, tone, size, icon, disabled, tooltip } = node.props
  const control = drawButton(variant, tone, {
    ref: ref as never,
    size: BUTTON_SIZE[String(size)] ?? 'sm',
    disabled: disabled === true || !onPress,
    onClick: onPress,
    ...(trigger ? asMenuTrigger(trigger, ref) : {}),
    ...(trigger && disabled === true ? { disabled: true } : {}),
    ...(inColumn ? { className: 'self-start' } : {}),
    ...toolbarItemProps(inBand),
    ...(inBand ? { tabIndex: -1 } : {}),
    children: (
      <>
        {typeof icon === 'string' ? <ComponentIcon name={icon} /> : null}
        {view.renderChildren(node.children, path)}
      </>
    ),
  })
  return withTooltip(tooltip, control)
}

/** An icon button's step on the labelled buttons' ramp, for a variant drawn as one of them. */
const ICON_AS_BUTTON_SIZE: Record<string, ButtonSize> = { xs: 'xs', sm: 'xs', md: 'sm' }

export function IconButtonView({ node }: Props): JSX.Element {
  const onPress = usePress(node)
  const ref = useGestureRef(gestureIdOf(node))
  const inBand = useInToolbarBand()
  const trigger = useContext(MenuTriggerContext)
  const label = String(node.props.label ?? '')
  const tooltip = typeof node.props.tooltip === 'string' && node.props.tooltip ? node.props.tooltip : label
  const { variant, tone } = node.props
  const shared = {
    ref: ref as never,
    'aria-label': label,
    disabled: node.props.disabled === true || !onPress,
    onClick: onPress,
    ...(trigger ? asMenuTrigger(trigger, ref) : {}),
    ...(trigger && node.props.disabled === true ? { disabled: true } : {}),
    ...toolbarItemProps(inBand),
    ...(inBand ? { tabIndex: -1 } : {}),
  }
  const glyph = <ComponentIcon name={String(node.props.icon ?? '')} />
  // No variant, or `ghost`, is the borderless icon button; `outline` and `solid`
  // are the labelled buttons' own, squared around the glyph.
  const control =
    variant === 'outline' || variant === 'solid' ? (
      drawButton(variant, tone, {
        ...shared,
        size: ICON_AS_BUTTON_SIZE[String(node.props.size)] ?? 'xs',
        className: 'aspect-square justify-center px-0',
        children: glyph,
      })
    ) : (
      <IconButton
        {...shared}
        size={ICON_SIZE[String(node.props.size)] ?? 'sm'}
        tone={tone === 'danger' ? 'danger' : tone === 'accent' ? 'accent' : 'neutral'}
      >
        {glyph}
      </IconButton>
    )
  return <Tooltip content={tooltip}>{control}</Tooltip>
}

export function ListView({ node, path }: Props): JSX.Element {
  const view = useComponents()
  return (
    <ul aria-label={stringProp(node.props.label)} className="m-0 flex list-none flex-col gap-0.5 p-0">
      {view.renderChildren(node.children, path)}
    </ul>
  )
}

export function ListItemView({ node, path }: Props): JSX.Element {
  const view = useComponents()
  const onPress = usePress(node)
  const ref = useGestureRef(gestureIdOf(node))
  const { title, description, icon, current, disabled } = node.props
  // A context menu is reached through the row, which stays one target: a
  // right-click, Shift+F10 or the context menu key opens it. The row names
  // Shift+F10 as its key shortcut. It does not claim aria-haspopup, which
  // would say that pressing the row opens the menu.
  const context = useContextMenu(node, disabled === true)
  const menuKey = context.offered ? { 'aria-keyshortcuts': CONTEXT_MENU_SHORTCUT } : {}
  // A row with only a context menu takes focus so that the keyboard can open
  // it. A focusable element needs a role of its own, so the row is the list
  // item, and the li around it steps aside.
  const focusableRow = !onPress && context.offered
  const shown = withoutContextMenu(node)
  const body = (
    <>
      {typeof icon === 'string' ? <ComponentIcon name={icon} /> : null}
      <span className="flex min-w-0 flex-1 flex-col">
        {typeof title === 'string' ? (
          <span className="truncate text-body text-[color:var(--text-strong)]">{title}</span>
        ) : null}
        {typeof description === 'string' ? (
          <span className="truncate text-meta text-[color:var(--text-muted)]">{description}</span>
        ) : null}
        {shown.length > 0 ? <span className="min-w-0">{view.renderChildren(node.children, path)}</span> : null}
      </span>
    </>
  )
  return (
    <li className="min-w-0" {...(focusableRow ? { role: 'none' } : {})}>
      {onPress ? (
        <RowButton
          ref={ref as never}
          selected={current === true}
          disabled={disabled === true}
          onClick={onPress}
          {...menuKey}
          onContextMenu={context.onContextMenu}
          onKeyDown={context.onKeyDown}
        >
          {body}
        </RowButton>
      ) : (
        <div
          aria-current={current === true ? 'true' : undefined}
          {...(focusableRow ? { tabIndex: 0, role: 'listitem', ...menuKey } : {})}
          onContextMenu={context.onContextMenu}
          onKeyDown={context.onKeyDown}
          className={[
            'flex w-full items-center gap-2 rounded-sm px-2 py-1.5',
            current === true ? 'bg-[color:var(--bg-selected)]' : '',
            disabled === true ? 'opacity-45' : '',
            context.offered ? FOCUS_RING_CLASS : '',
          ].join(' ')}
        >
          {body}
        </div>
      )}
      {context.surface}
    </li>
  )
}

/** A field's label above it, or kept as its name alone (`labelHidden`). */
export function Labelled({
  id,
  label,
  hidden,
  children,
  aside,
}: {
  id: string
  label: string
  hidden: boolean
  children: ReactNode
  aside?: ReactNode
}): JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {hidden ? null : (
        <span className="flex items-baseline justify-between gap-2">
          <label htmlFor={id} className="text-meta font-medium text-[color:var(--text-default)]">
            {label}
          </label>
          {aside}
        </span>
      )}
      {children}
    </div>
  )
}

/** What an Input and a Textarea share: their words, the text the person types, and what a submit sends. */
function useTextField(node: ComponentNode) {
  const id = useId()
  const view = useComponents()
  const state = useHostValue<string>(node, {
    value: stringProp(node.props.value),
    defaultValue: stringProp(node.props.defaultValue),
    fallback: '',
    on: node.props.onChange,
  })
  const onSubmit = callbackOf(node.props.onSubmit)
  const label = String(node.props.label ?? '')
  return {
    labelled: { id, label, hidden: node.props.labelHidden === true },
    field: {
      'aria-label': node.props.labelHidden ? label : undefined,
      'aria-invalid': node.props.invalid === true || undefined,
      value: state.value,
      readOnly: state.readOnly || view.inert,
      disabled: node.props.disabled === true,
      placeholder: stringProp(node.props.placeholder),
      maxLength: numberProp(node.props.maxLength),
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        if (!view.inert) state.change(event.currentTarget.value)
      },
    },
    submit: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (!onSubmit || view.inert) return
      event.preventDefault()
      // Exactly what is on screen.
      view.send(onSubmit, [event.currentTarget.value])
    },
  }
}

export function InputView({ node }: Props): JSX.Element {
  const { labelled, field, submit } = useTextField(node)
  return (
    <Labelled {...labelled}>
      <Input
        id={labelled.id}
        type={node.props.type === 'password' ? 'password' : node.props.type === 'search' ? 'search' : 'text'}
        {...field}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !isImeKey(event)) submit(event)
        }}
      />
    </Labelled>
  )
}

export function TextareaView({ node }: Props): JSX.Element {
  const { labelled, field, submit } = useTextField(node)
  return (
    <Labelled {...labelled}>
      <Textarea
        id={labelled.id}
        rows={numberProp(node.props.rows) ?? 3}
        {...field}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (isMac() ? event.metaKey : event.ctrlKey)) submit(event)
        }}
      />
    </Labelled>
  )
}

export function SwitchView({ node }: Props): JSX.Element {
  const id = useId()
  const view = useComponents()
  const state = useHostValue<boolean>(node, {
    value: booleanProp(node.props.checked),
    defaultValue: booleanProp(node.props.defaultChecked),
    fallback: false,
    on: node.props.onChange,
  })
  const label = String(node.props.label ?? '')
  return (
    <span className="flex items-center justify-between gap-3">
      <span id={id} className="text-body text-[color:var(--text-default)]">
        {label}
      </span>
      <Switch
        checked={state.value}
        ariaLabelledBy={id}
        disabled={node.props.disabled === true || state.readOnly}
        onChange={(next) => {
          if (!view.inert) state.change(next)
        }}
      />
    </span>
  )
}

export function CheckboxView({ node }: Props): JSX.Element {
  const view = useComponents()
  const state = useHostValue<boolean>(node, {
    value: booleanProp(node.props.checked),
    defaultValue: booleanProp(node.props.defaultChecked),
    fallback: false,
    on: node.props.onChange,
  })
  const description = stringProp(node.props.description)
  return (
    <Checkbox
      checked={state.value}
      disabled={node.props.disabled === true || state.readOnly}
      label={
        description ? (
          <span className="flex flex-col">
            <span>{String(node.props.label ?? '')}</span>
            <span className="text-[color:var(--text-muted)]">{description}</span>
          </span>
        ) : (
          String(node.props.label ?? '')
        )
      }
      ariaLabel={String(node.props.label ?? '')}
      onChange={(next) => {
        if (!view.inert) state.change(next)
      }}
    />
  )
}

export function SelectView({ node }: Props): JSX.Element {
  const id = useId()
  const view = useComponents()
  const state = useHostValue<string | null>(node, {
    value: stringProp(node.props.value),
    defaultValue: stringProp(node.props.defaultValue),
    fallback: null,
    on: node.props.onChange,
  })
  const options = (node.props.options ?? []) as Array<{ value: string; label: string; disabled?: boolean }>
  const label = String(node.props.label ?? '')
  return (
    <Labelled id={id} label={label} hidden={node.props.labelHidden === true}>
      <Select
        id={id}
        ariaLabel={label}
        items={options.map((option) => ({
          value: option.value,
          label: option.label,
          ...(option.disabled ? { disabled: true } : {}),
        }))}
        value={state.value}
        disabled={node.props.disabled === true || state.readOnly}
        {...(typeof node.props.placeholder === 'string' ? { placeholder: node.props.placeholder } : {})}
        className="w-full"
        onChange={(next) => {
          if (!view.inert) state.change(next)
        }}
      />
    </Labelled>
  )
}

export function RadioGroupView({ node }: Props): JSX.Element {
  const id = useId()
  const view = useComponents()
  const state = useHostValue<string | null>(node, {
    value: stringProp(node.props.value),
    defaultValue: stringProp(node.props.defaultValue),
    fallback: null,
    on: node.props.onChange,
  })
  const label = String(node.props.label ?? '')
  return (
    <div className="flex flex-col gap-1">
      {node.props.labelHidden ? null : (
        <span id={id} className="text-meta font-medium text-[color:var(--text-default)]">
          {label}
        </span>
      )}
      <RadioGroup
        ariaLabel={label}
        options={(node.props.options ?? []) as Array<{ value: string; label: string }>}
        value={state.value}
        orientation={node.props.orientation === 'horizontal' ? 'horizontal' : 'vertical'}
        disabled={node.props.disabled === true}
        readOnly={state.readOnly || view.inert}
        onChange={(next) => state.change(next)}
      />
    </div>
  )
}

// A Slider is drawn on the kit's stepped slider: one stop per step, at most this many.
const MAX_SLIDER_STOPS = 1001

export function SliderView({ node }: Props): JSX.Element {
  const id = useId()
  const view = useComponents()
  const min = typeof node.props.min === 'number' ? node.props.min : 0
  const rawMax = typeof node.props.max === 'number' ? node.props.max : 100
  const max = rawMax > min ? rawMax : min + 1
  const given = typeof node.props.step === 'number' ? node.props.step : 1
  const step = Math.max(given, (max - min) / (MAX_SLIDER_STOPS - 1))
  const stops = useMemo(() => {
    const count = Math.floor((max - min) / step + 1e-9) + 1
    return Array.from({ length: count }, (_, index) => {
      const value = Number((min + index * step).toFixed(10))
      return { id: String(value), label: String(value) }
    })
  }, [min, max, step])
  const state = useHostValue<number>(node, {
    value: numberProp(node.props.value),
    defaultValue: numberProp(node.props.defaultValue),
    fallback: min,
    on: node.props.onChange,
  })
  const index = Math.max(0, Math.min(stops.length - 1, Math.round((state.value - min) / step)))
  const label = String(node.props.label ?? '')
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {node.props.labelHidden ? null : (
        <span className="flex items-baseline justify-between gap-2 text-meta">
          <span id={id} className="font-medium text-[color:var(--text-default)]">
            {label}
          </span>
          {node.props.showValue ? (
            <span className="tabular-nums text-[color:var(--text-muted)]">{stops[index]?.label}</span>
          ) : null}
        </span>
      )}
      <Slider
        stops={stops}
        value={index}
        ticks={stops.length <= 11 ? 'all' : 'none'}
        {...(node.props.labelHidden ? { ariaLabel: label } : { ariaLabelledBy: id })}
        disabled={node.props.disabled === true || state.readOnly}
        onChange={(next) => {
          if (view.inert) return
          const value = Number(stops[next]?.id ?? min)
          state.change(value)
        }}
      />
    </div>
  )
}
