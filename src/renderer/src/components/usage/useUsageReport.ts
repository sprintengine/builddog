import { useCallback, useEffect, useRef, useState } from 'react'

import type { UsagePeerMode, UsageReport, UsageReportRequest } from '../../../../shared/usage-report'
import { windowChatStores, type ChatStoresApi } from '../../studio/chatStores'
import { usageWindow, type UsageRange, type UsageWindow } from './usageDashboardModel'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

// The dashboard's report for a range, asked of main when the range is shown
// and again on refresh. The last answer per range is kept for this session of
// the window, so reopening the dashboard or flipping back to a range draws at
// once and asks main again behind it; while an answer is on its way, the one
// on screen stays (drawn muted by the caller) rather than giving way to a
// skeleton.
//
// Nothing holds the page back. The first answer is what this machine last
// counted, at the prices it has at hand, however old; when it says the logs
// are being read behind it, the next answer waits for that read and replaces
// it. `loading` is true until then, so the figures are drawn muted while they
// may still move.
//
// The machines paired over the tailnet never hold this machine's figures
// back: the first answer counts what each of them answered last, the second
// asks each of them now, and a third waits for those that said they were
// still reading their logs. `asking` is true while the second or third is on
// its way. A machine filter is answered from what was last heard, without
// asking the machines again, and so is an agent filter.

/** `agent` is the one agent that the report was asked to count, or null for every one. */
type Answer = { report: UsageReport; window: UsageWindow; agent: string | null }

const lastAnswers = new Map<string, Answer>()
const answerKey = (range: UsageRange, machine: string | null, agent: string | null): string =>
  `${range}\u0000${machine ?? ''}\u0000${agent ?? ''}`

export type UsageReportState = {
  answer: Answer | null
  loading: boolean
  /** The paired machines are being asked; their figures may still change. */
  asking: boolean
  error: string | null
  refresh: () => void
}

type UsageApi = Partial<Pick<ChatStoresApi, 'usageReport'>>

export function useUsageReport(
  range: UsageRange,
  /** One machine to count (`UsageReportMachine.id`), or null for every one. */
  machine: string | null = null,
  api: UsageApi | null = windowChatStores(),
  /**
   * Whether to ask the paired machines now, as the dashboard does. A glance
   * (the account menu's Usage row) counts what each of them answered last and
   * leaves them alone, so opening a menu never sends a question to every
   * paired machine.
   */
  askPeers = true,
  /** One agent to count (`UsageReportAgent.id`), or null for every one. */
  agent: string | null = null,
): UsageReportState {
  const [answer, setAnswer] = useState<Answer | null>(() => lastAnswers.get(answerKey(range, machine, agent)) ?? null)
  const [loading, setLoading] = useState(false)
  const [asking, setAsking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const request = useRef(0)
  // The range whose machines were last asked to the end, so a filter does not ask them again.
  const askedRange = useRef<UsageRange | null>(null)

  const ask = useCallback(
    (options: { refresh: boolean; peers: boolean }) => {
      const ticket = ++request.current
      setAsking(false)
      if (typeof api?.usageReport !== 'function') {
        setError(copy.usage.useUsageReport.usageIsNotAvailableIn)
        return
      }
      const usageReport = api.usageReport
      const window = usageWindow(range, Date.now())
      const base: UsageReportRequest = {
        from: window.from,
        to: window.to,
        ...(machine ? { machines: [machine] } : {}),
        ...(agent ? { agents: [agent] } : {}),
      }
      const current = (): boolean => ticket === request.current
      const take = (report: UsageReport): void => {
        const next = { report, window, agent }
        lastAnswers.set(answerKey(range, machine, agent), next)
        setAnswer(next)
        setError(null)
      }
      const round = (peers: UsagePeerMode, refresh: boolean, pace: { quick?: true; wait?: true } = {}) =>
        usageReport({ ...base, peers, ...(refresh ? { refresh: true } : {}), ...pace })
      setLoading(true)
      void (async () => {
        try {
          // A refresh asked for by hand waits for its read; anything else is answered at once.
          const first = await round('cached', options.refresh, options.refresh ? {} : { quick: true })
          if (!current()) return
          if (!first.ok) {
            setLoading(false)
            setError(first.message)
            return
          }
          take(first.report)
          const reading = first.report.scanning === true
          const peers = options.peers && first.report.machines.some((entry) => entry.status !== 'local')
          if (!reading) setLoading(false)
          if (!reading && !peers) return
          setAsking(peers)
          // One more answer covers both: this machine's read, and each paired machine asked now.
          const second = await round(peers ? 'ask' : 'cached', peers && options.refresh, reading ? { wait: true } : {})
          if (!current()) return
          setLoading(false)
          if (!second.ok) {
            // The read was never heard back from, so what is on screen is not the count: say so, and offer Retry.
            if (reading) setError(second.message)
            return
          }
          take(second.report)
          if (!peers) return
          askedRange.current = range
          if (!second.report.machines.some((entry) => entry.scanning)) return
          const third = await round('await', false)
          if (current() && third.ok) take(third.report)
        } catch (cause: unknown) {
          if (current()) setError(errorMessage(cause))
        } finally {
          if (current()) {
            setLoading(false)
            setAsking(false)
          }
        }
      })()
    },
    [api, range, machine, agent],
  )

  // A new range asks every machine; a new machine or agent filter only counts again.
  useEffect(() => {
    setAnswer((shown) => lastAnswers.get(answerKey(range, machine, agent)) ?? shown)
    ask({ refresh: false, peers: askPeers && askedRange.current !== range })
  }, [ask, range, machine, agent, askPeers])

  return {
    answer,
    loading,
    asking,
    error,
    refresh: useCallback(() => ask({ refresh: true, peers: true }), [ask]),
  }
}
