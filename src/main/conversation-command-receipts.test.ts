import { testChatDatabase } from '../../tests/studio-database'
import { seedChatLog } from '../../tests/chat-log-seed'
import { createChatLogs } from '../server/db/chat-logs'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'vitest'

import { foldReceiptRecord, readConversationReceipts, receiptRecord } from './conversation-command-receipts'
import { workspaceStorePath } from './workspace-store'

test('a turn command is accepted with its turn, and its answer is added once the turn ends', () => {
  const receipts = new Map()
  foldReceiptRecord(receipts, receiptRecord('send-1', 1, { fingerprint: 'fp', turnId: 'turn_1' }))
  assert.deepEqual(receipts.get('send-1'), { fingerprint: 'fp', turnId: 'turn_1' })
  foldReceiptRecord(
    receipts,
    receiptRecord('send-1', 2, { fingerprint: 'fp', answer: { ok: true, session: {} as never, notice: 'later' } }),
  )
  assert.deepEqual(
    receipts.get('send-1'),
    { fingerprint: 'fp', turnId: 'turn_1', answer: { ok: true, notice: 'later' } },
    'the session summary is not kept: it is read again when the answer is given',
  )
})

test('a refusal keeps its words and code, never the event it carried', () => {
  const receipts = new Map()
  const record = receiptRecord('stop-1', 1, {
    answer: { ok: false, message: 'Nothing to stop.', code: 'idle', event: { id: 'x' } as never },
  })
  foldReceiptRecord(receipts, JSON.parse(JSON.stringify(record)))
  assert.deepEqual(receipts.get('stop-1'), { answer: { ok: false, message: 'Nothing to stop.', code: 'idle' } })
})

test('the receipts are read from the log, newest last', async () => {
  const root = await mkdtemp(join(tmpdir(), 'conversation-command-receipts-'))
  const history = createChatLogs({ database: testChatDatabase() })
  try {
    const path = workspaceStorePath(root, 'conversations', 'workspace', 'agent.jsonl')
    const other = workspaceStorePath(root, 'conversations', 'workspace', 'other.jsonl')
    assert.deepEqual([...(await readConversationReceipts(history, root, other)).keys()], [], 'no log, no receipts')
    await mkdir(dirname(path), { recursive: true })
    const event = (seq: number) => JSON.stringify({ id: `e${seq}`, type: 'user_message', seq, payload: {} })
    await seedChatLog(
      path,
      root,
      [
        event(1),
        JSON.stringify(receiptRecord('a', 1, { turnId: 't1' })),
        event(2),
        JSON.stringify(receiptRecord('b', 2, { answer: { ok: false, message: 'refused' } })),
        JSON.stringify(receiptRecord('a', 3, { answer: { ok: true, session: {} as never } })),
      ].join('\n') + '\n',
    )
    const receipts = await readConversationReceipts(history, root, path)
    assert.deepEqual([...receipts.keys()], ['b', 'a'], 'newest last')
    assert.deepEqual(receipts.get('a'), { turnId: 't1', answer: { ok: true } })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
