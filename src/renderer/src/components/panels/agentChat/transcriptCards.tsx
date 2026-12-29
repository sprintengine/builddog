import type React from 'react'

import { AgentSurfaceCard } from './agentSurface/AgentSurfaceCard'
import type { TranscriptToolEntry } from './conversationProjection'
import { FileViewCard } from './fileView/FileViewCard'
import { ArtifactCard } from './artifacts/ArtifactCard'
import { CliToolOfferCard } from './pluginOffer/CliToolOfferCard'
import { PluginOfferCard } from './pluginOffer/PluginOfferCard'
import { SecretAskCard } from './secretAsk/SecretAskCard'
import { agentSurfaceCall, isArtifactSave, isCliToolOffer, isFileView, isPluginOffer, secretAskCall } from './turnFolds'

// What a transcript draws as a card for the person instead of a step of the
// agent's work: one entry for each of Studio's tools that shows the person
// something. The first entry that takes a call draws it, and each card is
// handed the call's tool row to draw instead where it has nothing to show (a
// chat with no way to read it, an answer that names nothing), so the call is
// never lost. A call that no entry takes is its tool row.

type TranscriptCardProps = { tool: TranscriptToolEntry; fallback: React.ReactNode }

type TranscriptCard = {
  takes(tool: TranscriptToolEntry): boolean
  Card: React.ComponentType<TranscriptCardProps>
}

const TRANSCRIPT_CARDS: readonly TranscriptCard[] = [
  // A plugin the agent offered. One that cannot be drawn (gone from its
  // source, a chat on another machine) is its tool row.
  { takes: (tool) => isPluginOffer(tool) && tool.outputStatus !== 'error', Card: PluginOfferCard },
  // A command-line tool the agent offered. One whose call was refused is its tool row.
  { takes: (tool) => isCliToolOffer(tool) && tool.outputStatus !== 'error', Card: CliToolOfferCard },
  // Files the agent showed: an editor of each, in tabs. Still running, or
  // with an answer that names no file, the call is its tool row.
  {
    takes: (tool) => isFileView(tool) && tool.status === 'done' && tool.outputStatus !== 'error',
    Card: FileViewCard,
  },
  // Something the agent made and named: its card opens it. Until it is saved, and where it was refused, the call is its tool row.
  {
    takes: (tool) => isArtifactSave(tool) && tool.status === 'done' && tool.outputStatus !== 'error',
    Card: ArtifactCard,
  },
  // A surface the agent drew, drawn while the call still runs, so an ask is
  // answered while the agent waits. One that was refused is its tool row.
  { takes: (tool) => agentSurfaceCall(tool) !== null && tool.outputStatus !== 'error', Card: AgentSurfaceCard },
  // A password or a key that the agent asked for. One that was refused is its tool row.
  { takes: (tool) => secretAskCall(tool) !== null && tool.outputStatus !== 'error', Card: SecretAskCard },
]

/** The card that draws a call for the person, or null for a call that is a step of the work. */
export function transcriptCardOf(tool: TranscriptToolEntry): React.ComponentType<TranscriptCardProps> | null {
  return TRANSCRIPT_CARDS.find((card) => card.takes(tool))?.Card ?? null
}
