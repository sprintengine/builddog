import type { SetupStep, SetupStepId } from '../setupStep'
import { step as welcome } from './welcome'
import { step as agentSetup } from './agentSetup'
import { step as agents } from './agents'
import { step as signIn } from './signIn'
import { step as look } from './look'
import { step as behave } from './behave'
import { step as projects } from './projects'
import { step as clone } from './clone'
import { step as chats } from './chats'
import { step as pack } from './pack'
import { step as machines } from './machines'
import { step as phone } from './phone'
import { step as extensions } from './extensions'
import { step as plugins } from './plugins'
import { step as done } from './done'

// Every step of first-run setup, and where each one sits. This file is the
// order and nothing else: a step's content is its own file, and a builder of
// one step replaces that file and never edits this one.
//
// - `full` is the brand's own card, with no choices: the welcome.
// - `finale` is the last step. It is the brand's card too, plays for a moment,
//   and hands the window back to the app by itself.
// - `core` is one of the short steps, each with a progress mark while it shows.
// - `hub` is Your pack, whose tiles open its sub-steps.
// - `sub` is opened from its parent and goes back to it.

export type SetupStepPlace =
  { kind: 'full' } | { kind: 'finale' } | { kind: 'core' } | { kind: 'hub' } | { kind: 'sub'; parent: SetupStepId }

type SetupStepEntry = SetupStep & { place: SetupStepPlace }

const sub = (parent: SetupStepId): SetupStepPlace => ({ kind: 'sub', parent })

// In the order that Continue walks through them.
const PLACED: Record<SetupStepId, [SetupStep, SetupStepPlace]> = {
  welcome: [welcome, { kind: 'full' }],
  agentSetup: [agentSetup, { kind: 'core' }],
  agents: [agents, { kind: 'core' }],
  signIn: [signIn, { kind: 'core' }],
  look: [look, { kind: 'core' }],
  behave: [behave, { kind: 'core' }],
  projects: [projects, { kind: 'core' }],
  clone: [clone, sub('projects')],
  chats: [chats, { kind: 'core' }],
  pack: [pack, { kind: 'hub' }],
  machines: [machines, sub('pack')],
  phone: [phone, sub('pack')],
  extensions: [extensions, sub('pack')],
  plugins: [plugins, sub('pack')],
  done: [done, { kind: 'finale' }],
}

export const SETUP_STEPS = Object.fromEntries(
  Object.entries(PLACED).map(([id, [step, place]]) => [id, { ...step, place }]),
) as Record<SetupStepId, SetupStepEntry>

/** The steps that Continue and Back walk through, in order. Sub-steps are opened, never walked to. */
export const SETUP_ORDER: readonly SetupStepId[] = (Object.keys(PLACED) as SetupStepId[]).filter(
  (id) => PLACED[id][1].kind !== 'sub',
)

/** The steps that have a progress mark: the short ones, and the pack as the last. One that does not show now has none. */
export const SETUP_MARKED_STEPS: readonly SetupStepId[] = SETUP_ORDER.filter(
  (id) => SETUP_STEPS[id].place.kind === 'core' || SETUP_STEPS[id].place.kind === 'hub',
)
