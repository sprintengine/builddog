import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { expect, test, vi } from 'vitest'

import type { ConversationEvent } from '../../shared/conversation-runtime'
import { deriveEditHunks } from '../../shared/conversation/editHunks'
import { ACP_PROFILES, createAcpConversationProvider, probeAcpModels } from './acp-conversation-provider'
import { pickedOptions } from './acp-questions'
import { opencodeAskedCall, openOpencodeSideChannel, type AcpSideChannel } from './opencode-side-channel'

// `opencode acp` with its server in the same process. Every event and answer on the server is in the shape that
// OpenCode 1.18.32 sent live on 2026-12-22, with ids shortened. VERSION: what the handshake says. NO_SERVER: the
// port is never opened. REFUSES_PORT: it ends at once when given one, as it does live when the port is taken.
const agent = `
const { createInterface } = require('node:readline'), { appendFileSync } = require('node:fs');
const log=line=>appendFileSync('agent.log',line+'\\n');
const port=process.argv.includes('--port')?+process.argv[process.argv.indexOf('--port')+1]:0;
log('start '+(port?'port '+process.argv[process.argv.indexOf('--hostname')+1]:'plain'));
if(port&&process.env.REFUSES_PORT)process.exit(1);
let streams=[];const waiting=new Map();
const raise=(type,properties)=>{for(const s of streams)s.write('data: '+JSON.stringify({id:'evt_1',type,properties})+'\\n\\n')};
const ask=(kind,properties)=>new Promise(done=>{waiting.set(properties.id,{kind,properties,done});raise(kind+'.asked',properties)});
if(port&&!process.env.NO_SERVER)require('node:http').createServer((q,r)=>{
 const want='Basic '+Buffer.from(process.env.OPENCODE_SERVER_USERNAME+':'+process.env.OPENCODE_SERVER_PASSWORD).toString('base64');
 if(!process.env.OPENCODE_SERVER_PASSWORD||q.headers.authorization!==want){r.writeHead(401);return r.end()}
 if(q.url==='/event'){r.writeHead(200,{'content-type':'text/event-stream'});streams.push(r);raise('server.connected',{});return}
 let body='';q.on('data',d=>body+=d);q.on('end',()=>{
  log(q.method+' '+q.url+' '+body);
  const json=value=>{r.writeHead(200,{'content-type':'application/json'});r.end(JSON.stringify(value))};
  if(q.method==='GET')return json([...waiting.values()].filter(w=>'/'+w.kind===q.url).map(w=>w.properties));
  const id=q.url.split('/')[2],held=waiting.get(id);
  if(held){waiting.delete(id);held.done(JSON.parse(body))}
  json(true)});
}).listen(port,'127.0.0.1');
const send=value=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\\n');
const say=text=>send({method:'session/update',params:{sessionId:'ses_parent',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text}}}});
const bash={id:'per_1',sessionID:'ses_child',permission:'bash',patterns:['echo one'],metadata:{command:'echo one'},always:['echo *'],tool:{messageID:'msg_1',callID:'call_child'}};
createInterface({input:process.stdin}).on('line',async line=>{
 const m=JSON.parse(line),result=value=>send({id:m.id,result:value});
 if(m.method==='initialize')return result({protocolVersion:1,agentInfo:{name:'OpenCode',version:process.env.VERSION??'1.18.32'},agentCapabilities:{loadSession:true},authMethods:[]});
 if(m.method==='session/new')return result({sessionId:'ses_parent',configOptions:[{id:'model',name:'Model',category:'model',type:'select',currentValue:'fake/m1',options:[{value:'fake/m1',name:'M One'}]}]});
 if(m.method!=='session/prompt')return m.id===undefined?undefined:result({});
 const text=m.params.prompt[0].text;
 if(text==='child')say(JSON.stringify(await ask('permission',bash)));
 // The chat's own request is on the server as well as over ACP, where it is answered.
 if(text==='own'){raise('permission.asked',{...bash,sessionID:'ses_parent'});await new Promise(done=>setTimeout(done,100));say('asked')}
 if(text==='question')say(JSON.stringify(await ask('question',{id:'que_1',sessionID:'ses_parent',questions:[{question:'Which colour?',header:'Colour',options:[{label:'Red',description:'r'},{label:'Blue',description:'b'}]},{question:'Which sizes?',multiple:true,custom:false,options:[{label:'Small'},{label:'Medium, tall'}]}],tool:{messageID:'msg_1',callID:'call_question'}})));
 if(text==='limit'){raise('session.status',{sessionID:'ses_parent',status:{type:'retry',attempt:1,message:'Rate limit reached for model',next:Date.now()+20000}});await new Promise(done=>setTimeout(done,100))}
 // The stream breaks, and a subagent asks before it is read again.
 if(text==='broken'){for(const s of streams)s.end();streams=[];say(JSON.stringify(await ask('permission',bash)))}
 if(text==='env')say(JSON.stringify({question:process.env.OPENCODE_ENABLE_QUESTION_TOOL??null,password:!!process.env.OPENCODE_SERVER_PASSWORD,config:JSON.parse(process.env.OPENCODE_CONFIG_CONTENT)}));
 result({stopReason:'end_turn'});
});
`
const opencode = ACP_PROFILES.find((entry) => entry.id === 'opencode-agent')!

async function fixture(env: Record<string, string> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'opencode-side-'))
  const profile = {
    ...opencode,
    argv: ['-e', agent, '--', 'acp'],
    sideChannel: { ...opencode.sideChannel!, open: () => openOpencodeSideChannel(() => join(root, 'plugin')) },
  }
  const launch = { detect: async () => process.execPath, buildEnv: async () => ({ PATH: process.env.PATH, ...env }) }
  const provider = createAcpConversationProvider(profile, launch)
  const input = {
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: profile.id,
    modelId: 'default',
    workspaceRoot: root,
    permissionPreset: 'manual' as const,
  }
  const turn = async (message: string, decide: { approved: boolean; answers?: Record<string, string> }) => {
    const events: ConversationEvent[] = []
    const sent = await provider.sendTurn({ ...input, turnId: 'turn', requestId: 'request', message })
    for await (const event of sent) {
      events.push(event)
      if (event.type === 'approval_requested')
        for (const resolved of (await provider.resolveApproval({
          ...input,
          turnId: 'turn',
          requestId: String(event.payload?.requestId),
          ...decide,
        })) as ConversationEvent[])
          events.push(resolved)
    }
    return {
      events,
      said: events.flatMap((event) => (event.type === 'content_delta' ? [String(event.payload?.text)] : [])).join(''),
      of: (type: ConversationEvent['type']) =>
        events.filter((event) => event.type === type).map((event) => event.payload!),
    }
  }
  return {
    root,
    profile,
    launch,
    provider,
    turn,
    start: () => provider.startSession(input) as Promise<ConversationEvent[]>,
    log: async () => (await readFile(join(root, 'agent.log'), 'utf8')).trim().split('\n'),
    cleanup: async () => {
      provider.disposeAll?.()
      await rm(root, { recursive: true, force: true })
    },
  }
}

test('a subagent that needs permission asks the person, and does as it is told', async () => {
  const f = await fixture()
  try {
    await f.start()
    const allowed = await f.turn('child', { approved: true })
    expect(allowed.of('approval_requested')).toMatchObject([
      { kind: 'tool', toolKind: 'command', input: { command: 'echo one' }, originAgentId: 'ses_child' },
    ])
    expect(JSON.parse(allowed.said)).toEqual({ reply: 'once' })
    expect(JSON.parse((await f.turn('child', { approved: false })).said)).toEqual({ reply: 'reject' })
    const own = await f.turn('own', { approved: true })
    expect(own.of('approval_requested'), 'asked over ACP alone').toEqual([])
    const again = await f.turn('broken', { approved: true })
    expect(again.of('approval_requested'), 'asked once, after the stream broke').toHaveLength(1)
    expect(JSON.parse(again.said)).toEqual({ reply: 'once' })
  } finally {
    await f.cleanup()
  }
})

test("OpenCode's questions reach the person, with several answers and typed ones", async () => {
  const f = await fixture()
  try {
    const [started] = await f.start()
    expect(started.payload?.capabilities).toMatchObject({ questions: true })
    const answers = { 'Which colour?': 'Teal, please', 'Which sizes?': 'Medium, tall, Small' }
    const answered = await f.turn('question', { approved: true, answers })
    expect(answered.of('approval_requested')).toMatchObject([
      {
        kind: 'question',
        questions: [
          { question: 'Which colour?', header: 'Colour', multiSelect: false, allowFreeText: true },
          { question: 'Which sizes?', multiSelect: true, allowFreeText: false },
        ],
      },
    ])
    expect(answered.of('approval_resolved')).toMatchObject([{ approved: true, answers }])
    expect(JSON.parse(answered.said)).toEqual({ answers: [['Teal, please'], ['Medium, tall', 'Small']] })
    await f.turn('question', { approved: false })
    expect((await f.log()).at(-1)).toBe('POST /question/que_1/reject {}')
  } finally {
    await f.cleanup()
  }
})

test('an event of many megabytes is put together once, and the ones after it are read wherever the stream was cut', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opencode-side-'))
  const launch = (await openOpencodeSideChannel(() => root))!
  const big = `data: ${JSON.stringify({ type: 'message.part.updated', picture: 'x'.repeat(4_000_000) })}`
  const retry = (attempt: number) =>
    `data: ${JSON.stringify({ type: 'session.status', properties: { status: { type: 'retry', attempt, message: 'é' } } })}`
  const server = createServer(async (_request, response) => {
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const write = (text: string | Buffer) =>
      new Promise<void>((done) => response.write(text, () => setTimeout(done, 5)))
    const cut = Buffer.from(retry(2))
    const inside = cut.indexOf(Buffer.from('é')) + 1
    for (const piece of [`${retry(1)}\n`, `\n${big}`, '\n', '\n', cut.subarray(0, inside), cut.subarray(inside)])
      await write(piece)
    await write(`\n\n${retry(3)}\n\n`)
  })
  await new Promise<void>((done) => server.listen(Number(launch.args.at(-1)), '127.0.0.1', done))
  // How much text was searched for the end of an event.
  let searched = 0
  const split = String.prototype.split
  const spy = vi.spyOn(String.prototype, 'split').mockImplementation(function (this: string, ...args: unknown[]) {
    if (args[0] === '\n\n') searched += this.length
    return Reflect.apply(split, this, args) as string[]
  })
  try {
    const said: Array<[number, string]> = []
    const channel = await new Promise<AcpSideChannel>((done, failed) => {
      const opened = launch.connect({
        permission: async () => undefined,
        questions: async () => null,
        retrying: ({ attempt, message }) => {
          said.push([attempt, message])
          if (attempt === 3) opened.then(done, failed)
        },
      })
      opened.catch(failed)
    })
    channel.close()
    expect(said).toEqual([
      [1, 'é'],
      [2, 'é'],
      [3, 'é'],
    ])
    expect(searched).toBeLessThan(2 * big.length)
  } finally {
    spy.mockRestore()
    server.closeAllConnections()
    server.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('waiting out a rate limit is said', async () => {
  const f = await fixture()
  try {
    await f.start()
    const [retry] = (await f.turn('limit', { approved: true })).of('turn_retrying')
    expect(retry).toMatchObject({ attempt: 1, error: 'rate_limit' })
    expect(retry!.retryInMs).toBeGreaterThan(15_000)
    expect(retry).not.toHaveProperty('maxAttempts')
  } finally {
    await f.cleanup()
  }
})

test("the server is for this machine alone, and its password is kept out of the agent's commands", async () => {
  const f = await fixture({ OPENCODE_CONFIG_CONTENT: JSON.stringify({ plugin: ['their-plugin'] }) })
  try {
    await f.start()
    expect(await f.log()).toEqual(['start port 127.0.0.1'])
    const { config, password } = JSON.parse((await f.turn('env', { approved: true })).said)
    expect(password).toBe(true)
    expect(config.plugin[0], "beside the person's own").toBe('their-plugin')
    const plugin = await import(/* @vite-ignore */ config.plugin[1])
    const output = { env: { PATH: '/bin' } as Record<string, string> }
    await (await plugin.BuildDogServerPassword())['shell.env']({}, output)
    expect(output.env).toEqual({ PATH: '/bin', OPENCODE_SERVER_PASSWORD: '' })
  } finally {
    await f.cleanup()
  }
})

test.each([
  ['its port is taken', { REFUSES_PORT: '1' }],
  ['its server does not answer', { NO_SERVER: '1' }],
  ['it is a version without one', { VERSION: '2.6.7' }],
])('a chat runs without the side channel when %s', async (_why, env) => {
  const f = await fixture(env as unknown as Record<string, string>)
  try {
    const [started] = await f.start()
    expect(started.payload?.capabilities).toMatchObject({ questions: false })
    expect(await f.log()).toEqual(['start port 127.0.0.1', 'start plain'])
    const said = JSON.parse((await f.turn('env', { approved: true })).said)
    // Nobody could answer a question that the tool asked.
    expect(said).toMatchObject({ question: null, password: false })
    f.provider.disposeChildProcess?.('session', { force: true })
    await f.turn('env', { approved: true })
    expect((await f.log()).slice(2)).toEqual(
      'VERSION' in env ? ['start plain'] : ['start port 127.0.0.1', 'start plain'],
    )
  } finally {
    await f.cleanup()
  }
})

test('asking for the models leaves no session in the history', async () => {
  const f = await fixture()
  try {
    const models = await probeAcpModels(f.profile, f.root, f.launch)
    expect(models?.options).toEqual([{ id: 'fake/m1', label: 'M One' }])
    expect((await f.log()).at(-1)).toBe('DELETE /session/ses_parent')
    expect(existsSync(join(f.root, 'plugin'))).toBe(true)
  } finally {
    await f.cleanup()
  }
})

test("a subagent's edit shows its change", () => {
  // The metadata of an edit as OpenCode's own source gives it (`permission.ts`, v1.18.32).
  const diff = 'Index: /w/a.txt\n===\n--- /w/a.txt\n+++ /w/a.txt\n@@ -1,1 +1,1 @@\n-one\n+two\n'
  const call = opencodeAskedCall({
    id: 'per_1',
    sessionID: 'ses_child',
    permission: 'edit',
    metadata: { filepath: '/w/a.txt', diff },
  })
  expect(call).toMatchObject({ kind: 'edit', locations: [{ path: '/w/a.txt' }] })
  expect(deriveEditHunks(call.rawInput as never)).toMatchObject([{ added: 1, removed: 1 }])
})

test('picks are read back out of an answer, whatever commas its options hold', () => {
  const options = [{ label: 'Red' }, { label: 'Red, dark' }]
  const many = { question: 'Which?', multiSelect: true, options }
  expect(pickedOptions(many, 'Red, dark, Red')).toEqual({ picks: ['Red, dark', 'Red'], typed: '' })
  expect(pickedOptions(many, 'Red, and more')).toEqual({ picks: ['Red'], typed: 'and more' })
  expect(pickedOptions({ ...many, multiSelect: false }, 'Red, please')).toEqual({ picks: [], typed: 'Red, please' })
})
