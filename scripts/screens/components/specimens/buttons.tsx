import {
  CaptionButton,
  CloseIconButton,
  DangerButton,
  FloatingButton,
  GhostButton,
  IconButton,
  MediaButton,
  OutlineButton,
  PrimaryButton,
  SendButton,
} from '@renderer/components/ui/Buttons'
import { CardButton } from '@renderer/components/ui/CardButton'
import { ChipButton } from '@renderer/components/ui/ChipButton'
import { CloseGlyph, SearchGlyph } from '@renderer/components/ui/CommonGlyphs'
import { SendGlyph } from '@renderer/components/ui/ComposerGlyphs'
import { CopyGlyphButton } from '@renderer/components/ui/CopyGlyphButton'
import { LinkButton, QuoteLinkButton } from '@renderer/components/ui/LinkButton'
import { RowButton } from '@renderer/components/ui/RowButton'
import { SplitButton } from '@renderer/components/ui/SplitButton'
import { TriggerButton } from '@renderer/components/ui/TriggerButton'
import { LONG, focus, hover, noop, within, type Sheet, type Specimen } from '../specimen'

const sizes = ['inline', 'xs', 'sm', 'md'] as const
const row = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } as const

/** The states that every sized button has. */
function sized(Button: typeof PrimaryButton | typeof OutlineButton): Sheet['cells'] {
  return {
    sizes: () => (
      <div style={row}>
        {sizes.map((size) => (
          <Button key={size} size={size}>
            {size}
          </Button>
        ))}
      </div>
    ),
    hover: hover(() => <Button>Save</Button>),
    focus: focus(() => <Button>Save</Button>),
    disabled: () => <Button disabled>Save</Button>,
    busy: () => <Button busy>Save changes</Button>,
    'long text in a narrow place': within(160, () => <Button>{LONG}</Button>),
  }
}

const splitItems = [
  { id: 'a', label: 'Commit and push', onSelect: noop },
  { id: 'b', label: 'Commit and open a pull request', onSelect: noop },
]

export const specimens: Specimen[] = [
  { name: 'PrimaryButton', covers: ['PrimaryButton'], cells: sized(PrimaryButton) },
  { name: 'DangerButton', covers: ['DangerButton'], cells: sized(DangerButton) },
  { name: 'GhostButton', covers: ['GhostButton'], cells: sized(GhostButton) },
  { name: 'OutlineButton', covers: ['OutlineButton'], cells: sized(OutlineButton) },
  { name: 'FloatingButton', covers: ['FloatingButton'], cells: sized(FloatingButton) },
  {
    name: 'button-tones',
    covers: ['GhostButton', 'OutlineButton'],
    cells: {
      'ghost tones': () => (
        <div style={row}>
          {(['neutral', 'danger', 'quiet', 'subtle', 'strong', 'accent', 'ink'] as const).map((tone) => (
            <GhostButton key={tone} tone={tone}>
              {tone}
            </GhostButton>
          ))}
        </div>
      ),
      'ghost pressed': () => <GhostButton pressed>Pressed</GhostButton>,
      'ghost armed': () => <GhostButton armed>Armed</GhostButton>,
      'outline danger': () => <OutlineButton tone="danger">Delete</OutlineButton>,
      'outline danger, hover': hover(() => <OutlineButton tone="danger">Delete</OutlineButton>),
      'outline pressed': () => <OutlineButton pressed>Pressed</OutlineButton>,
    },
  },
  {
    name: 'SendButton',
    covers: ['SendButton'],
    cells: {
      sizes: () => (
        <div style={row}>
          {sizes.map((size) => (
            <SendButton key={size} size={size} aria-label={`Send, ${size}`}>
              <SendGlyph className="icon-sm" />
            </SendButton>
          ))}
        </div>
      ),
      hover: hover(() => (
        <SendButton aria-label="Send">
          <SendGlyph className="icon-sm" />
        </SendButton>
      )),
      focus: focus(() => (
        <SendButton aria-label="Send">
          <SendGlyph className="icon-sm" />
        </SendButton>
      )),
      stop: () => (
        <SendButton fill="ink" aria-label="Stop">
          <span className="size-2.5 rounded-xs bg-current" aria-hidden="true" />
        </SendButton>
      ),
      disabled: () => (
        <SendButton aria-label="Send" disabled>
          <SendGlyph className="icon-sm" />
        </SendButton>
      ),
    },
  },
  {
    name: 'IconButton',
    covers: ['IconButton', 'CloseIconButton', 'CaptionButton'],
    cells: {
      sizes: () => (
        <div style={row}>
          {(['inline', '3xs', '2xs', 'xs', 'sm', 'md', 'lg'] as const).map((size) => (
            <IconButton key={size} size={size} aria-label={`Find, ${size}`}>
              <SearchGlyph className="icon-sm" />
            </IconButton>
          ))}
        </div>
      ),
      circle: () => (
        <IconButton shape="circle" aria-label="Find">
          <SearchGlyph className="icon-sm" />
        </IconButton>
      ),
      hover: hover(() => (
        <IconButton aria-label="Find">
          <SearchGlyph className="icon-sm" />
        </IconButton>
      )),
      focus: focus(() => (
        <IconButton aria-label="Find">
          <SearchGlyph className="icon-sm" />
        </IconButton>
      )),
      pressed: () => (
        <IconButton pressed aria-label="Find">
          <SearchGlyph className="icon-sm" />
        </IconButton>
      ),
      disabled: () => (
        <IconButton disabled aria-label="Find">
          <SearchGlyph className="icon-sm" />
        </IconButton>
      ),
      danger: () => (
        <IconButton tone="danger" aria-label="Remove">
          <CloseGlyph className="icon-sm" />
        </IconButton>
      ),
      close: () => <CloseIconButton aria-label="Close" />,
      'close, hover': hover(() => <CloseIconButton aria-label="Close" />),
      caption: () => (
        <div style={{ display: 'flex', height: 32 }}>
          <CaptionButton aria-label="Find">
            <SearchGlyph className="icon-sm" />
          </CaptionButton>
          <CaptionButton aria-label="Close" tone="close">
            <CloseGlyph className="icon-sm" />
          </CaptionButton>
        </div>
      ),
      'caption close, hover': hover(() => (
        <div style={{ display: 'flex', height: 32 }}>
          <CaptionButton aria-label="Close" tone="close">
            <CloseGlyph className="icon-sm" />
          </CaptionButton>
        </div>
      )),
    },
  },
  {
    name: 'CopyGlyphButton',
    covers: ['CopyGlyphButton'],
    cells: {
      sizes: () => (
        <div style={row}>
          <CopyGlyphButton text="npm run build" label="Copy command, xs" size="xs" />
          <CopyGlyphButton text="npm run build" label="Copy command, sm" size="sm" />
        </div>
      ),
      hover: hover(() => <CopyGlyphButton text="npm run build" label="Copy command" />),
      focus: focus(() => <CopyGlyphButton text="npm run build" label="Copy command" />),
    },
  },
  {
    name: 'MediaButton',
    covers: ['MediaButton'],
    cells: Object.fromEntries(
      (['default', 'hover', 'focus', 'disabled'] as const).map((state) => {
        const draw = () => (
          <MediaButton aria-label="Open picture" disabled={state === 'disabled'}>
            <span style={{ display: 'block', width: 96, height: 60, background: 'var(--accent-primary-soft)' }} />
          </MediaButton>
        )
        return [state, state === 'hover' ? hover(draw) : state === 'focus' ? focus(draw) : draw]
      }),
    ),
  },
  {
    name: 'ChipButton',
    covers: ['ChipButton'],
    cells: {
      variants: () => (
        <div style={row}>
          {(['ghost', 'outline', 'overlay', 'raised', 'pill'] as const).map((variant) => (
            <ChipButton key={variant} variant={variant}>
              {variant}
            </ChipButton>
          ))}
        </div>
      ),
      tones: () => (
        <div style={row}>
          {(['subtle', 'neutral', 'warn', 'error'] as const).map((tone) => (
            <ChipButton key={tone} variant="outline" tone={tone}>
              {tone}
            </ChipButton>
          ))}
        </div>
      ),
      pressed: () => <ChipButton pressed>Pressed</ChipButton>,
      selected: () => <ChipButton selected>Selected</ChipButton>,
      tint: () => <ChipButton tint="var(--sem-color-mark-violet)">Tinted</ChipButton>,
      hover: hover(() => <ChipButton>main</ChipButton>),
      focus: focus(() => <ChipButton>main</ChipButton>),
      disabled: () => <ChipButton disabled>main</ChipButton>,
      'long text in a narrow place': within(160, () => (
        <ChipButton className="max-w-full">
          <span className="truncate">{LONG}</span>
        </ChipButton>
      )),
    },
  },
  {
    name: 'LinkButton',
    covers: ['LinkButton', 'QuoteLinkButton'],
    cells: {
      inks: () => (
        <div style={row}>
          {(['accent', 'quiet', 'name'] as const).map((ink) => (
            <LinkButton key={ink} ink={ink}>
              {ink}
            </LinkButton>
          ))}
          <QuoteLinkButton>quote</QuoteLinkButton>
        </div>
      ),
      underlines: () => (
        <div style={row}>
          {(['hover', 'always', 'never'] as const).map((underline) => (
            <LinkButton key={underline} underline={underline}>
              {underline}
            </LinkButton>
          ))}
        </div>
      ),
      hover: hover(() => <LinkButton>Show the log</LinkButton>),
      focus: focus(() => <LinkButton>Show the log</LinkButton>),
      disabled: () => <LinkButton disabled>Show the log</LinkButton>,
      'long text in a narrow place': within(160, () => <LinkButton>{LONG}</LinkButton>),
      row: within(240, () => <LinkButton layout="row">Every change in this chat</LinkButton>),
    },
  },
  {
    name: 'RowButton',
    covers: ['RowButton'],
    cells: {
      ...Object.fromEntries(
        (['row', 'nav', 'bleed', 'flush'] as const).map((density) => [
          density,
          within(220, () => (
            <>
              <RowButton density={density}>Resting</RowButton>
              <RowButton density={density} selected>
                Selected
              </RowButton>
              <RowButton density={density} disabled>
                Disabled
              </RowButton>
            </>
          )),
        ]),
      ),
      dashed: within(220, () => <RowButton variant="dashed">Add a machine</RowButton>),
      hover: { ...hover(() => <RowButton>Resting</RowButton>), width: 220 },
      focus: { ...focus(() => <RowButton>Resting</RowButton>), width: 220 },
      'long text': within(220, () => (
        <RowButton>
          <span className="truncate">{LONG}</span>
        </RowButton>
      )),
    },
  },
  {
    name: 'CardButton',
    covers: ['CardButton'],
    cells: Object.fromEntries(
      (['plain', 'bordered', 'raised'] as const).flatMap((variant) => {
        const card = (props: { selected?: boolean; disabled?: boolean }) => () => (
          <CardButton variant={variant} className="p-3" {...props}>
            <strong>Pull request</strong>
            <span>Opens one when it is done</span>
          </CardButton>
        )
        return [
          [variant, card({})],
          [`${variant}, hover`, hover(card({}))],
          [`${variant}, focus`, focus(card({}))],
          [`${variant}, selected`, card({ selected: true })],
          [`${variant}, disabled`, card({ disabled: true })],
        ]
      }),
    ),
  },
  {
    name: 'TriggerButton',
    covers: ['TriggerButton'],
    cells: Object.fromEntries(
      (['field', 'dashed', 'ghost'] as const).flatMap((variant) => {
        const trigger = (props: object, text = 'main') => ({
          width: 180,
          draw: () => (
            <TriggerButton variant={variant} {...props}>
              <span className="truncate">{text}</span>
            </TriggerButton>
          ),
        })
        return [
          [variant, trigger({})],
          [`${variant}, xs`, trigger({ size: 'xs' })],
          [`${variant}, hover`, { ...trigger({}), force: 'hover' as const }],
          [`${variant}, focus`, { ...trigger({}), force: 'focus' as const }],
          [`${variant}, open`, trigger({ open: true })],
          [`${variant}, disabled`, trigger({ disabled: true })],
          [`${variant}, long text`, trigger({}, LONG)],
        ]
      }),
    ),
  },
  {
    name: 'SplitButton',
    covers: ['SplitButton'],
    cells: Object.fromEntries(
      [{}, { quiet: true }].flatMap((look) => {
        const kind = 'quiet' in look ? 'quiet' : 'plain'
        const split = (props: { disabled?: boolean }) => () => (
          <SplitButton
            label="Commit"
            primaryAriaLabel="Commit"
            menuAriaLabel="More ways to commit"
            items={splitItems}
            menuKind="alternatives"
            onPrimary={noop}
            {...look}
            {...props}
          />
        )
        return [
          [kind, split({})],
          [`${kind}, hover`, hover(split({}))],
          [`${kind}, focus`, focus(split({}))],
          [`${kind}, menu focus`, focus(split({}), 'button:last-of-type')],
          [`${kind}, disabled`, split({ disabled: true })],
        ]
      }),
    ),
  },
  {
    name: 'SplitButton-open',
    covers: ['SplitButton'],
    draw: () => (
      <div style={{ padding: 48 }}>
        <SplitButton
          label="Commit"
          primaryAriaLabel="Commit"
          menuAriaLabel="More ways to commit"
          items={splitItems}
          menuKind="alternatives"
          onPrimary={noop}
        />
      </div>
    ),
    steps: [{ click: 'More ways to commit' }],
  },
]
