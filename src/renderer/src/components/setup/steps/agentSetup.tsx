import { useEffect, useState } from 'react'

import type { AgentSetupImportRuntime, AgentSetupMode } from '../../../../../../packages/studio-protocol/src/public'
import { agentSetupImportCli, agentSyncHoldsWords, agentSyncRuntimeName } from '../../../../../shared/agent-sync-words'
import { copy } from '../../../../../shared/copy'
import {
  answerAgentSetupImport,
  chooseWindowAgentSetup,
  readAgentSetupImportOffer,
  readWindowAgentSetup,
} from '../../../studio/agentSetupImport'
import CliIcon from '../../CliIcon'
import { SetupCard, SetupGlyphTile, SetupNote, SetupPick, SetupRow, SetupSmallButton, SetupTick } from '../parts'
import { useSetupContinue, useSetupSkip, useSetupState, type SetupStep } from '../setupStep'

// The setup step: which setup this computer's agents read, and, with
// BuildDog's own, what to bring over into it from each agent's global folder.
// It is the one-time import (server/agent-setup-import/), so it shows only
// while that is still to be answered. That is only ever on a new install: an
// upgrade answers it by itself before setup could open.
//
// The machine's own choice is picked to begin with, which on a new install is
// BuildDog's own setup, with a row for each agent that has something to bring
// and every row ticked. Continue waits until both have been read, so that it
// never answers the offer before seeing it. Continue chooses the setup
// and, with BuildDog's own, imports the ticked rows. The existing setup hides
// the rows and leaves the offer open, so that a later switch to BuildDog's own
// in Settings ▸ Agents can still make it. Skip answers the offer with nothing.

const words = copy.setup.agentSetup
const choiceWords = copy.settings.agentSetupChoice

/** The step shows while the import is still to be answered. */
async function shows(): Promise<boolean> {
  const offer = await readAgentSetupImportOffer()
  return offer?.state === 'offered'
}

/** What the step starts from: the machine's choice now, and what the import would bring. */
type Read = { setup: AgentSetupMode; runtimes: AgentSetupImportRuntime[] }

function AgentSetupBody() {
  // Null until the person picks, so the machine's own choice shows.
  const [picked, setChoice] = useSetupState<AgentSetupMode | null>('agentSetup.choice', null)
  const [read, setRead] = useSetupState<Read | null>('agentSetup.read', null)
  const [attempt, setAttempt] = useState(0)
  const [readFailed, setReadFailed] = useState<string | null>(null)
  const [unticked, setUnticked] = useSetupState<string[]>('agentSetup.unticked', [])
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    if (read) return
    let alive = true
    setReadFailed(null)
    Promise.all([readWindowAgentSetup(), readAgentSetupImportOffer()]).then(
      ([setup, offer]) => {
        if (alive) setRead({ setup, runtimes: offer?.runtimes ?? [] })
      },
      (error: unknown) => {
        if (alive) setReadFailed(words.couldNotRead(error instanceof Error ? error.message : String(error)))
      },
    )
    return () => {
      alive = false
    }
    // Read once while setup is open, and again only when the person asks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt])

  const choice = picked ?? read?.setup ?? 'builddog'
  const runtimes = read?.runtimes ?? []
  const ticked = runtimes.map((row) => row.runtime).filter((runtime) => !unticked.includes(runtime))

  useSetupContinue(async () => {
    if (!read) return false
    setProblem(null)
    try {
      await chooseWindowAgentSetup(choice)
      if (choice === 'builddog') await answerAgentSetupImport(ticked)
    } catch (error) {
      setProblem(words.couldNotApply(error instanceof Error ? error.message : String(error)))
      return false
    }
    return true
  })

  useSetupSkip(async () => {
    await answerAgentSetupImport([])
  })

  const toggle = (runtime: string) =>
    setUnticked((before) =>
      before.includes(runtime) ? before.filter((other) => other !== runtime) : [...before, runtime],
    )

  if (!read)
    return readFailed ? (
      <SetupNote>
        {readFailed}{' '}
        <SetupSmallButton quiet onClick={() => setAttempt((n) => n + 1)}>
          {words.tryAgain}
        </SetupSmallButton>
      </SetupNote>
    ) : null

  return (
    <>
      <SetupPick<AgentSetupMode>
        ariaLabel={choiceWords.whichSetup}
        value={choice}
        onChange={setChoice}
        options={[
          { value: 'builddog', title: choiceWords.own, description: choiceWords.ownLine },
          { value: 'global', title: choiceWords.existing, description: choiceWords.existingLine },
        ]}
      />
      {choice === 'builddog' && runtimes.length > 0 ? (
        <SetupCard>
          {runtimes.map((row) => {
            const cli = agentSetupImportCli(row.runtime)
            const on = !unticked.includes(row.runtime)
            return (
              <SetupRow
                key={row.runtime}
                glyph={
                  <SetupGlyphTile tone="plain">
                    <CliIcon cli={cli} />
                  </SetupGlyphTile>
                }
                title={agentSyncRuntimeName(cli)}
                description={agentSyncHoldsWords(row.holds)}
                trailing={<SetupTick checked={on} />}
                checked={on}
                onClick={() => toggle(row.runtime)}
              />
            )
          })}
        </SetupCard>
      ) : null}
      {problem ? <SetupNote>{problem}</SetupNote> : null}
    </>
  )
}

export const step: SetupStep = { words: copy.setup.agentSetup, Body: AgentSetupBody, shows }
