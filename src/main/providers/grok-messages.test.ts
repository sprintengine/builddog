import { expect, test } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ACP_PROFILES, acpLaunchArgv, createAcpConversationProvider, probeAcpModels } from './acp-conversation-provider'
import type { ConversationEvent, ConversationPermissionPreset } from '../../shared/conversation-runtime'
import { conversationPermissionModes, conversationSignIn } from '../../shared/conversation-harness'

// A stand-in for `grok agent stdio`. Its handshake is the one that Grok 1.0.116
// sent live on 2026-12-22, cut down to what is read. It refuses a session with
// the words of that build until it is told a sign-in method that it can use, and
// plays the updates a prompt holds. GROK_SIGNED_IN: `grok login` has been done.
const agent = `
const { createInterface } = require('node:readline');
const { appendFileSync } = require('node:fs');
let serial=100, pending=new Map(), signedIn=process.env.GROK_SIGNED_IN==='default', effort='high';
const options=()=>[{id:'reasoning_effort',name:'Reasoning Effort',category:'thought_level',type:'select',currentValue:effort,options:['xhigh','high','medium','low'].map(value=>({value,name:value}))}];
const send=value=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\\n');
const request=(method,params)=>new Promise(resolve=>{const id=++serial;pending.set(id,resolve);send({id,method,params})});
createInterface({input:process.stdin}).on('line',async line=>{
 const m=JSON.parse(line),p=m.params||{};
 if(!m.method){pending.get(m.id)?.(m.result);return}
 appendFileSync('calls.log',JSON.stringify({method:m.method,methodId:p.methodId,value:p.value,meta:p._meta})+'\\n');
 if(m.method==='initialize')return send({id:m.id,result:{protocolVersion:1,agentCapabilities:{loadSession:true,promptCapabilities:{image:true}},authMethods:[...(process.env.GROK_SIGNED_IN?[{id:'cached_token',name:'cached_token'}]:[]),{id:'grok.com',name:'Grok',description:'Sign in with Grok'}],_meta:{modelState:{currentModelId:'grok-4.6',availableModels:[{modelId:'grok-4.6',name:'Grok 4.6',_meta:{totalContextTokens:500000}},{modelId:'grok-4.7-build-fast',name:'Grok 4.7 Fast',_meta:{totalContextTokens:256000}}]}}}});
 if(m.method==='authenticate'){signedIn=(p.methodId==='xai.api_key'&&process.env.XAI_API_KEY==='good')||p.methodId==='cached_token';return send(signedIn?{id:m.id,result:{}}:{id:m.id,error:{code:-32000,message:'Authentication required'}})}
 if(m.method==='session/new'||m.method==='session/load')return send(signedIn?{id:m.id,result:{sessionId:'native',configOptions:options()}}:{id:m.id,error:{code:-32000,message:'Authentication required',data:'no auth method id provided'}});
 if(m.method==='session/set_config_option'){effort=p.value;return send({id:m.id,result:{configOptions:options()}})}
 if(m.method!=='session/prompt')return send({id:m.id,result:{}});
 const {steps,meta}=JSON.parse(p.prompt[0].text);
 for(const {ask,totalTokens,...update} of steps){
  if(ask){const {outcome}=await request('session/request_permission',{sessionId:'native',...ask});send({method:'session/update',params:{sessionId:'native',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:outcome.optionId??outcome.outcome}}}})}
  else send({method:'session/update',params:{sessionId:'native',update,...(totalTokens===undefined?{}:{_meta:{totalTokens}})}});
 }
 send({id:m.id,result:{stopReason:'end_turn',...(meta?{_meta:meta}:{})}});
});
`

const shipped = ACP_PROFILES.find((profile) => profile.id === 'grok-agent')!

async function grok(env: Record<string, string>, permissionPreset: ConversationPermissionPreset = 'manual') {
  const root = await mkdtemp(join(tmpdir(), 'grok-chat-'))
  const support = await mkdtemp(join(tmpdir(), 'grok-agent-'))
  const script = join(support, 'agent.js')
  await writeFile(script, agent)
  const profile = {
    ...shipped,
    argv: [script],
    presets: { manual: { argv: [script] }, auto: { argv: [script] }, bypass: { argv: [script] } },
  }
  const options = { detect: async () => process.execPath, buildEnv: async () => ({ PATH: process.env.PATH, ...env }) }
  const provider = createAcpConversationProvider(profile, options)
  const input = {
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: profile.id,
    modelId: 'default',
    workspaceRoot: root,
    permissionPreset,
  }
  return {
    start: async () => (await provider.startSession(input)) as ConversationEvent[],
    probe: () => probeAcpModels(profile, root, options),
    calls: async () =>
      (await readFile(join(root, 'calls.log'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { method: string; methodId?: string; value?: string; meta?: unknown }),
    play: async (steps: unknown[], meta?: unknown, reasoningEffort?: string) => {
      const events: ConversationEvent[] = []
      const message = JSON.stringify({ steps, meta })
      for await (const event of await provider.sendTurn({
        ...input,
        turnId: 'turn',
        requestId: 'request',
        message,
        ...(reasoningEffort ? { reasoningEffort } : {}),
      })) {
        events.push(event)
        if (event.type === 'approval_requested')
          await provider.resolveApproval({
            ...input,
            turnId: 'turn',
            requestId: String(event.payload?.requestId),
            approved: true,
          })
      }
      return events
    },
    cleanup: async () => {
      provider.disposeAll?.()
      await rm(root, { recursive: true, force: true })
      await rm(support, { recursive: true, force: true })
    },
  }
}

const ofType = (events: ConversationEvent[], type: ConversationEvent['type']) =>
  events.filter((event) => event.type === type).map((event) => event.payload ?? {})
const said = (text: string) => [{ type: 'content', content: { type: 'text', text } }]

test('Grok is told to use the API key in its environment, and its saved sign-in where it lists one, but never its website', async () => {
  const key = await grok({ XAI_API_KEY: 'good' })
  try {
    expect((await key.start())[0]?.type).toBe('session_started')
    expect((await key.calls()).map((call) => call.methodId ?? call.method)).toEqual([
      'initialize',
      'session/new',
      'xai.api_key',
      'session/new',
    ])
    expect((await key.probe())?.options.map((model) => model.id)).toEqual(['grok-4.6', 'grok-4.7-build-fast'])
  } finally {
    await key.cleanup()
  }
  const saved = await grok({ GROK_SIGNED_IN: 'listed' })
  try {
    expect((await saved.start())[0]?.type).toBe('session_started')
    expect((await saved.calls()).map((call) => call.methodId)).toContain('cached_token')
  } finally {
    await saved.cleanup()
  }
  for (const env of [{}, { XAI_API_KEY: 'revoked' }] as Array<Record<string, string>>) {
    const out = await grok(env)
    try {
      await expect(out.start()).rejects.toMatchObject({ failure: { kind: 'auth_expired', cli: 'grok' } })
      expect((await out.calls()).map((call) => call.methodId)).not.toContain('grok.com')
    } finally {
      await out.cleanup()
    }
  }
  const ready = await grok({ GROK_SIGNED_IN: 'default' })
  try {
    await ready.start()
    expect((await ready.calls()).map((call) => call.method)).toEqual(['initialize', 'session/new'])
  } finally {
    await ready.cleanup()
  }
})

test('A signed-out Grok chat has a sign-in to offer', () => {
  expect(conversationSignIn('grok')).toEqual({ name: 'Grok Build', args: ['login'] })
})

test('Grok is offered no Accept edits, and a chat saved on it starts as Manual does', () => {
  // grok 1.0.116 ended with "--permission-mode acceptEdits is only supported when the session runs on the daemon".
  expect(conversationPermissionModes('grok')).toEqual(['dontAsk'])
  expect(createAcpConversationProvider(shipped).capabilities?.permissionModes).toEqual(['dontAsk'])
  expect(acpLaunchArgv(shipped, 'auto', 'acceptEdits')).toEqual(acpLaunchArgv(shipped, 'manual'))
})

// The tool calls below are recorded from Grok 1.0.41 to 1.0.77, with their paths changed.
test("Grok's results are shown as words, with what a command ended with", async () => {
  const f = await grok({ GROK_SIGNED_IN: 'default' })
  const result = async (update: Record<string, unknown>, before: Record<string, unknown> = {}) => {
    const events = await f.play([
      { sessionUpdate: 'tool_call', toolCallId: 'call', title: 'step', rawInput: {}, ...before },
      { sessionUpdate: 'tool_call_update', toolCallId: 'call', status: 'completed', ...update },
    ])
    return ofType(events, 'tool_output').at(-1)
  }
  const bash = { type: 'Bash', output: [104, 195, 169, 10], output_for_prompt: 'exit: 0\nhé\n', exit_code: 0 }
  try {
    await f.start()
    const run = { kind: 'execute', rawInput: { variant: 'Bash', command: 'echo hé' } }
    expect(await result({ content: said('hé\n'), rawOutput: bash }, run)).toMatchObject({
      output: 'hé\n',
      exitCode: 0,
      status: 'success',
    })
    expect(await result({ rawOutput: bash }, run)).toMatchObject({ output: 'hé\n' })
    expect(await result({ content: said('no such file\n'), rawOutput: { ...bash, exit_code: 1 } }, run)).toMatchObject({
      output: 'no such file\n',
      exitCode: 1,
      status: 'error',
    })
    expect(
      await result({
        rawOutput: {
          type: 'TaskOutput',
          Result: { command: 'make', status: 'completed', exit_code: 2, output: 'bad' },
        },
      }),
    ).toMatchObject({ output: 'bad', exitCode: 2, status: 'error' })
    expect(
      await result({ rawOutput: { type: 'ListDir', Content: { content: '- app/\n  - README.md' } } }),
    ).toMatchObject({ output: '- app/\n  - README.md', status: 'success' })
    expect(
      await result(
        {
          content: said('1→# notes\n'),
          rawOutput: { type: 'ReadFile', FileContent: { content: '1→# notes\n', raw_output: '# notes\n' } },
        },
        { kind: 'read', rawInput: { variant: 'ReadFile', target_file: '/Users/dev/app/README.md' } },
      ),
    ).toMatchObject({ output: '# notes\n' })
    // A command that is running says that it has ended with 0, before it has.
    const running = await f.play([
      { sessionUpdate: 'tool_call_update', toolCallId: 'call', ...run, content: said('Say hé') },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call',
        status: 'in_progress',
        content: said(''),
        rawOutput: { ...bash, output: [], output_for_prompt: '' },
      },
    ])
    expect(ofType(running, 'tool_output')).toEqual([expect.objectContaining({ output: '', status: 'running' })])
    expect(ofType(running, 'tool_output')[0]).not.toHaveProperty('exitCode')
  } finally {
    await f.cleanup()
  }
})

test("Grok's MCP calls are named for the server and the tool, as every agent's are", async () => {
  const f = await grok({ GROK_SIGNED_IN: 'default' })
  const _meta = { 'x.ai/tool': { version: 1, name: 'use_tool', kind: 'use_tool' } }
  const rawInput = { tool_name: 'pencil__browser', tool_input: { action: 'load-page' } }
  const calling = { toolCallId: 'call', kind: 'other', title: 'pencil__browser', _meta }
  try {
    await f.start()
    const events = await f.play([
      { sessionUpdate: 'tool_call', toolCallId: 'call', title: 'use_tool', rawInput, _meta },
      { sessionUpdate: 'tool_call_update', ...calling, rawInput: { variant: 'UseTool', ...rawInput } },
      {
        ask: {
          toolCall: { ...calling, rawInput: { variant: 'UseTool', ...rawInput } },
          options: [{ optionId: 'allow-once', name: 'Yes, proceed', kind: 'allow_once' }],
        },
      },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call',
        status: 'failed',
        rawOutput: {
          type: 'MCP',
          tool_name: 'browser',
          server_name: 'pencil',
          output: { Error: 'Page not found' },
          is_error: true,
        },
      },
    ])
    for (const started of ofType(events, 'tool_started'))
      expect(started).toMatchObject({ kind: 'mcp', name: 'mcp__pencil__browser', input: { action: 'load-page' } })
    expect(ofType(events, 'approval_requested')).toEqual([
      expect.objectContaining({
        action: 'mcp__pencil__browser',
        toolKind: 'mcp',
        input: { action: 'load-page' },
      }),
    ])
    expect(ofType(events, 'tool_output').at(-1)).toMatchObject({ output: 'Page not found', status: 'error' })
  } finally {
    await f.cleanup()
  }
})

test("Grok's context and what a turn spent are read from where it counts them", async () => {
  const f = await grok({ GROK_SIGNED_IN: 'default' })
  const chunk = (totalTokens: number) => ({
    totalTokens,
    sessionUpdate: 'agent_message_chunk',
    content: { type: 'text', text: 'ok' },
  })
  try {
    await f.start()
    const events = await f.play([chunk(2263), chunk(2263), chunk(23049)], {
      totalTokens: 23084,
      usage: { inputTokens: 68756, outputTokens: 332, cachedReadTokens: 46720, cacheCreationTokens: 0 },
    })
    expect(ofType(events, 'usage_updated').filter((usage) => 'contextUsed' in usage)).toEqual([
      expect.objectContaining({ contextUsed: 2263, contextWindow: 500000 }),
      expect.objectContaining({ contextUsed: 23049, contextWindow: 500000 }),
    ])
    expect(ofType(events, 'turn_completed')[0]?.usage).toEqual({
      inputTokens: 22036,
      outputTokens: 332,
      cacheReadTokens: 46720,
      cacheWriteTokens: 0,
    })
  } finally {
    await f.cleanup()
  }
})

test("What Grok's classifier holds back in Auto is asked, and left to the person", async () => {
  // The request that Grok sent for a command it would not run in Auto, once the
  // handshake had said `clientType: "extension"`.
  const ask = {
    toolCall: {
      toolCallId: 'call',
      kind: 'read',
      title: 'Read `README.md`',
      rawInput: { variant: 'ReadFile', target_file: 'README.md' },
    },
    options: [
      { optionId: 'always-allow', name: "Yes, and don't ask again for bash commands", kind: 'allow_always' },
      { optionId: 'allow-once', name: 'Yes, proceed', kind: 'allow_once' },
      { optionId: 'reject-once', name: 'No, and tell Grok what to do differently', kind: 'reject_once' },
    ],
  }
  for (const [preset, held] of [
    ['auto', true],
    ['manual', undefined],
  ] as const) {
    const f = await grok({ GROK_SIGNED_IN: 'default' }, preset)
    try {
      await f.start()
      expect((await f.calls())[0]).toEqual({ method: 'initialize', meta: { clientType: 'extension' } })
      const events = await f.play([{ ask }])
      expect(ofType(events, 'approval_requested')[0]?.suppressAlwaysAllowRule).toBe(held)
      expect(ofType(events, 'content_delta')[0]?.text).toBe('allow-once')
    } finally {
      await f.cleanup()
    }
  }
})

test("Grok's thinking levels are offered from the lowest, and a chat that asks for none goes back to the first", async () => {
  // Grok 1.0.116 lists them from the highest, and has no `default` among them.
  const f = await grok({ GROK_SIGNED_IN: 'default' })
  try {
    expect((await f.start())[0]?.payload?.capabilities).toMatchObject({
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
    })
    await f.play([], undefined, 'low')
    await f.play([], undefined, 'low')
    await f.play([])
    await f.play([])
    expect((await f.calls()).flatMap((call) => call.value ?? [])).toEqual(['low', 'high'])
  } finally {
    await f.cleanup()
  }
})
