import { spawn, type SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { looksLikePermissionSettingRefusal, permissionModeAllows } from '../../shared/conversation/permissionModes'
import { saveToolResultImagesUnder } from './tool-result-images'
import { agentFailureOf } from './agent-failure-error'
import {
  ACP_PROFILES,
  acpAgentModels,
  acpLaunchArgv,
  acpLaunchEnv,
  acpApprovalInput,
  acpMcpServers,
  acpPresetSessionMode,
  acpQuestionRequest,
  acpRawOutputText,
  acpRememberedToolCall,
  acpSubagentLaneFields,
  acpTodoTool,
  acpToolKind,
  createAcpConversationProvider,
  probeAcpConversationCommands,
  probeAcpModels,
} from './acp-conversation-provider'
import { CHAT_LOGINS_ENV, LOGINS_ENV } from '../environments/container/container-logins'
import { createAcpModelMemory } from './acp-model-memory'
import { withRequestedAcpDiffs } from './acp-tool-calls'
import { agentConfigVariable } from '../../server/platform/agent-config-dirs'
import { setChatAgentSetupResolver } from '../../server/platform/agent-setup-mode'
import { approvalRuleCandidate } from '../../shared/conversation/approvalRules'
import { deriveEditHunks } from '../../shared/conversation/editHunks'
import { acpErrorText, acpSignInRequired, cursorReplyFailure, cursorTransportFailure } from './acp-failures'
import type {
  ConversationEvent,
  ConversationImageAttachment,
  ConversationMcpServer,
  ConversationPermissionPreset,
} from '../../shared/conversation-runtime'
import type { ConversationCommandCatalog } from '../../shared/conversation/commands'
import { setMachinePolicyForTests } from '../../server/policy/machine-policy'
import { conversationCommandsFor, onConversationCommandsChanged } from '../conversation-commands/registry'
import { projectConversation } from '../../../packages/conversation-timeline/src/conversationProjection'
import { deriveTaskList } from '../../../packages/conversation-timeline/src/chatPills'
import { inferAgentFailure } from '../../../packages/conversation-timeline/src/agentFailure'

// A separate process speaks JSON-RPC over real stdio, including agent-to-client
// permission and file requests. No installed CLI or network is needed in CI.
const agent = `
const { createInterface } = require('node:readline');
let prompt, opened, serial=100, pending=new Map(), model='model-one', mode=null, effort=null;
const send=value=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\\n');
const result=(id,result)=>send({id,result});
const update=update=>send({method:'session/update',params:{sessionId:'native',update}});
const request=(method,params)=>new Promise(resolve=>{const id=++serial;pending.set(id,resolve);send({id,method,params})});
createInterface({input:process.stdin}).on('line',async line=>{
 const m=JSON.parse(line),p=m.params||{};
 if(!m.method){pending.get(m.id)?.(m.result||{error:m.error});pending.delete(m.id);return}
 if(m.method==='initialize'){require('node:fs').writeFileSync('client-capabilities.json',JSON.stringify(p.clientCapabilities))}
 // AGY_VERSION: the version Antigravity's handshake names itself with; AGY_VERSION_RAW: the whole string, in any form.
 if(m.method==='initialize'&&(process.env.AGY_VERSION||process.env.AGY_VERSION_RAW))return result(m.id,{protocolVersion:1,agentInfo:{name:'Antigravity ACP Server',version:process.env.AGY_VERSION_RAW??'agy_acp_server_'+process.env.AGY_VERSION},agentCapabilities:{loadSession:true},authMethods:[]});
 if(m.method==='initialize')return result(m.id,{protocolVersion:1,...(process.env.AGENT_VERSION?{agentInfo:{name:'agent',version:process.env.AGENT_VERSION}}:{}),agentCapabilities:{loadSession:!process.env.NO_LOAD,promptCapabilities:{image:!process.env.NO_IMAGES},mcpCapabilities:{http:!!process.env.MCP_HTTP},sessionCapabilities:{...(process.env.FORK?{fork:{}}:{}),...(process.env.RESUMES?{resume:{}}:{}),...(process.env.DELETES?{delete:{}}:{})},...(process.env.AUTH_STATUS?{auth:{status:{}}}:{})},authMethods:[],_meta:{availableCommands:[{name:'handshake',description:'Listed before any session'}],...(process.env.HANDSHAKE_MODELS?{modelState:{currentModelId:'model-one',availableModels:[{modelId:'model-one',name:'Model One'},{modelId:'model-two',name:'Model Two'}]}}:{})}});
 if(m.method==='session/load'&&p.sessionId==='gone')return send({id:m.id,error:{code:-32002,message:'Resource not found'}});
 if(m.method==='session/load'&&require('node:fs').existsSync('busy-session'))return send({id:m.id,error:{code:-32603,message:'Internal error',data:{details:'rate limit reached'}}});
 if((m.method==='session/new'||m.method==='session/load')&&require('node:fs').existsSync('fail-session'))return send({id:m.id,error:{code:-32603,message:'session store unavailable'}});
 // AUTH_STATUS: the state the agent reports when asked whether it is signed in.
 if(m.method==='auth/status')return result(m.id,{state:process.env.AUTH_STATUS});
 // AUTH_REQUIRED: as Antigravity answers every request before it is signed in.
 if(process.env.AUTH_REQUIRED&&m.method.startsWith('session/'))return send({id:m.id,error:{code:-32000,message:'Authentication required'}});
 if(process.env.FAIL_NEW&&m.method==='session/new')return send({id:m.id,error:{code:-32603,message:'Internal error'}});
 // AGY_MODELS: a session with a model option and, beside it, a separate thinking level option. The ids are stand-ins, not Antigravity's own.
 if(process.env.AGY_MODELS&&m.method==='session/new'){opened=m.method;return result(m.id,{sessionId:'native',configOptions:[{id:'model',name:'Model',category:'model',type:'select',currentValue:'agy-model-one',options:[{value:'agy-model-one',name:'Model One'},{value:'agy-model-two',name:'Model Two'}]},{id:'thinking',name:'Thinking level',category:'thought_level',type:'select',currentValue:'medium',options:[{value:'low',name:'Low'},{value:'medium',name:'Medium'},{value:'high',name:'High'}]}]})}
 // SETUP_VARIABLE: the variable that names BuildDog's own setup, whose configuration has another default model.
 // REMEMBERS: as OpenCode 1.18.32 was measured on 2026-12-22. Its modes and models are config options, and a
 // session loaded in a new process reports the mode and the model it was left in as the current ones.
 const left=()=>{try{return JSON.parse(require('node:fs').readFileSync('left.json','utf8'))}catch{return {}}};
 if(process.env.REMEMBERS&&(m.method==='session/new'||m.method==='session/load')){const was=m.method==='session/load'?left():{};model=was.model??(process.env[process.env.SETUP_VARIABLE]?'opencode/other':'opencode/big-pickle');mode=was.mode??'build';opened=m.method;require('node:fs').appendFileSync('sessions.log',m.method+'\\n');return result(m.id,{...(m.method==='session/new'?{sessionId:'native'}:{}),configOptions:[{id:'model',name:'Model',category:'model',type:'select',currentValue:model,options:['opencode/big-pickle','opencode/other'].map(value=>({value,name:value}))},{id:'mode',name:'Session Mode',category:'mode',type:'select',currentValue:mode,options:[{value:'build',name:'build'},{value:'plan',name:'plan'}]}]})}
 if(process.env.REMEMBERS&&m.method==='session/set_config_option'){if(p.configId==='model')model=p.value;else mode=p.value;require('node:fs').writeFileSync('left.json',JSON.stringify({model,mode}));return result(m.id,{configOptions:[]})}
 // EFFORTS: the thinking level option of OpenCode 1.18.32, read off a live session on 2026-12-22. It starts on the
 // first level that the model lists, and every answer carries all the options. 'fake/plain' is a model without levels.
 const options=()=>[{id:'model',name:'Model',category:'model',type:'select',currentValue:model,options:['fake/m1','fake/m2'].map(value=>({value,name:value}))},{id:'effort',name:'Effort',description:'Available effort levels for this model',category:'thought_level',type:'select',currentValue:effort,options:['low','medium','high','default'].map(value=>({value,name:value}))}];
 if(process.env.EFFORTS&&(m.method==='session/new'||m.method==='session/load')){model='fake/m1';effort='low';return result(m.id,{...(m.method==='session/new'?{sessionId:'native'}:{}),configOptions:options()})}
 if(process.env.EFFORTS&&m.method==='session/set_config_option'){if(p.configId==='model'){model=p.value;effort='low'}else effort=p.value;return result(m.id,{configOptions:options().slice(0,model==='fake/plain'?1:2)})}
 if(process.env.EFFORTS&&m.method==='session/prompt'){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:model+' '+effort}});return result(m.id,{stopReason:'end_turn'})}
 // PLAN_ID: an agent that names its modes by the address of the protocol's page on them, or its plan mode in a word of its own.
 if(process.env.PLAN_ID&&m.method==='session/new')return result(m.id,{sessionId:'native',modes:{currentModeId:process.env.PLAN_ID.replace(/plan$|architect$/,'agent'),availableModes:[process.env.PLAN_ID,process.env.PLAN_ID.replace(/plan$|architect$/,'agent')].map(id=>({id,name:id}))}});
 // RESUMES: the agent reopens a session with session/resume, which replays nothing.
 if(m.method==='session/resume'&&p.sessionId==='gone')return send({id:m.id,error:{code:-32002,message:'Resource not found'}});
 if(process.env.RESUMES&&m.method==='session/resume'){opened=m.method;return result(m.id,{})}
 if(m.method==='session/new'||m.method==='session/load'){
   opened=m.method;require('node:fs').appendFileSync('sessions.log',m.method+'\\n');
   if(p.mcpServers?.length)require('node:fs').writeFileSync('mcp-servers.json',JSON.stringify(p.mcpServers));
   if(m.method==='session/load')update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'REPLAY SHOULD BE SUPPRESSED'}});
   // KIMI_MODES: Kimi Code's four session modes, which its presets are told as. NO_MODES: an agent with none.
   // LEGACY_MODELS: the models as agents reported them before config options, switched with session/set_model.
   // HANDSHAKE_MODELS: the same state named only in the handshake's metadata, as Grok names it.
   result(m.id,{...(m.method==='session/new'?{sessionId:'native'}:{}),modes:process.env.NO_MODES?undefined:process.env.KIMI_MODES?{currentModeId:process.env.KIMI_LEFT_IN??'default',availableModes:['default','plan','auto','yolo'].filter(id=>!process.env.KIMI_MODES.includes('-'+id)).map(id=>({id,name:id}))}:{currentModeId:'agent',availableModes:[{id:'agent',name:'Agent'},{id:'plan',name:'Plan'},{id:'ask',name:'Ask'}]},...(process.env.HANDSHAKE_MODELS||process.env.NO_MODELS?{}:process.env.LEGACY_MODELS?{models:{currentModelId:'model-one',availableModels:[{modelId:'model-one',name:'Model One'},{modelId:'model-two',name:'Model Two'}]}}:{configOptions:[{id:'model',name:'Model',category:'model',type:'select',currentValue:'model-one',options:[{value:'model-one',name:'Model One'},{value:'model-two',name:'Model Two'}]}]})});
   // Like Cursor and OpenCode: the command list follows the new session, outside any turn. STRAY
   // text goes first, so a test that has seen the list knows the text was read too.
   if(m.method==='session/new'){if(process.env.STRAY)update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'STRAY OUTSIDE A TURN'}});update({sessionUpdate:'available_commands_update',availableCommands:[{name:'review',description:'Review changes',input:{hint:'[commit|branch]'}},{name:'triage',description:'Sort the open issues. (builtin skill)'},{name:'changelog',description:'Draft a changelog entry. (global)'},{name:'always-approve',description:'Toggle approvals',input:{hint:'on|off'}},{name:'exit',description:'Leave'}]})}
   return;
 }
 if(m.method==='session/fork'){require('node:fs').writeFileSync('forked.json',JSON.stringify(p));return result(m.id,{sessionId:'branch-of-'+p.sessionId})}
 if(m.method==='session/set_mode'){mode=p.modeId;return result(m.id,{})}
 if(m.method==='session/delete'){require('node:fs').appendFileSync('sessions.log','session/delete\\n');return result(m.id,{})}
 if(m.method==='session/set_config_option'){require('node:fs').appendFileSync('sessions.log','set_config_option '+p.value+'\\n');if(p.configId==='model'&&p.value==='retired-model')return send({id:m.id,error:{code:-32602,message:'Invalid params'}});if(p.configId==='model')model=p.value;return result(m.id,{configOptions:[]})}
 if(m.method==='session/set_model'){if(!(process.env.LEGACY_MODELS||process.env.HANDSHAKE_MODELS)||p.modelId==='retired-model')return send({id:m.id,error:{code:-32602,message:'Invalid params'}});model=p.modelId;return result(m.id,{})}
 // 'new models': the agent's model option changes mid-turn, as a config_option_update.
 // 'no models': the agent's model option is left with no choices, an explicit empty report.
 if(m.method==='session/prompt'&&p.prompt[0].text==='no models'){update({sessionUpdate:'config_option_update',configOptions:[{id:'model',name:'Model',category:'model',type:'select',currentValue:'',options:[]}]});return result(m.id,{stopReason:'end_turn'})}
 // 'later models': the turn ends, and the agent's model option changes after it, while the chat sits idle.
 if(m.method==='session/prompt'&&p.prompt[0].text==='later models'){result(m.id,{stopReason:'end_turn'});setTimeout(()=>update({sessionUpdate:'config_option_update',configOptions:[{id:'model',name:'Model',category:'model',type:'select',currentValue:'model-one',options:[{value:'model-four',name:'Model Four'}]}]}),50);return}
 // 'title': the agent names the session mid-turn. 'later title': it names it once the turn has ended, then
 // sends an update with metadata and no title, as OpenCode does for its goal, and the same title again.
 if(m.method==='session/prompt'&&p.prompt[0].text==='title'){update({sessionUpdate:'session_info_update',title:'Fix the login form'});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}});return result(m.id,{stopReason:'end_turn'})}
 if(m.method==='session/prompt'&&p.prompt[0].text==='later title'){result(m.id,{stopReason:'end_turn'});setTimeout(()=>{update({sessionUpdate:'session_info_update',title:'Rename the build step'});update({sessionUpdate:'session_info_update',title:null,_meta:{goal:'ship'}});update({sessionUpdate:'session_info_update',title:'Rename the build step'})},50);return}
 if(m.method==='session/prompt'&&p.prompt[0].text==='new models'){update({sessionUpdate:'config_option_update',configOptions:[{id:'model',name:'Model',category:'model',type:'select',currentValue:'model-one',options:[{value:'model-one',name:'Model One'},{value:'model-three',name:'Model Three'}]}]});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}});return result(m.id,{stopReason:'end_turn'})}
 if(m.method==='session/cancel'){if(process.env.IGNORE_CANCEL)return;if(prompt)result(prompt,{stopReason:'cancelled'});prompt=null;return}
 if(m.method!=='session/prompt')return result(m.id,{});
 prompt=m.id;const text=p.prompt[0].text;
 if(text.startsWith('/')){if(text==='/refresh')update({sessionUpdate:'available_commands_update',availableCommands:[{name:'fresh',description:'Replaced list'}]});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ran '+text}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 if(text.includes('inspect history')){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text}});result(m.id,{stopReason:'end_turn'});return}
 if(text==='argv'){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify({argv:process.argv.slice(2),opened,model,mode,pid:process.pid,projectLeftOut:process.env.OPENCODE_DISABLE_PROJECT_CONFIG??null,commandGuard:process.env.KIMI_CODE_DANGEROUS_COMMAND_GUARD??null,permission:process.env.OPENCODE_PERMISSION??null,configContent:process.env.OPENCODE_CONFIG_CONTENT??null,autoUpdateOff:process.env.AGY_CLI_DISABLE_AUTO_UPDATE??null})}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 // As Kimi Code asks its AskUserQuestion with no form support: a permission request, one option per answer.
 if(text==='question'){const asked=await request('session/request_permission',{sessionId:'native',toolCall:{toolCallId:'1:ask',title:'AskUserQuestion',content:[{type:'content',content:{type:'text',text:'Which suite?'}}]},options:[{optionId:'q0_opt_0',name:'Unit',kind:'allow_once'},{optionId:'q0_opt_1',name:'End to end',kind:'allow_once'},{optionId:'q0_skip',name:'Skip',kind:'reject_once'}]});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:asked.outcome?.optionId??asked.outcome?.outcome}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 // 'play <steps>' sends the steps as given, so a test can use the exact messages an agent sends: an update, or a permission request ('ask').
 // A step of 'end' answers the prompt there, so what follows comes with no prompt open; 'wait' is a pause in milliseconds.
 if(text.startsWith('play ')){for(const step of JSON.parse(text.slice(5))){if(step.wait){await new Promise(done=>setTimeout(done,step.wait));continue}if(step.end){result(m.id,{stopReason:'end_turn'});prompt=null;continue}if(step.form){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify(await request('elicitation/create',{sessionId:'native',mode:'form',...step.form}))}});continue}if(step.ask)await request('session/request_permission',{sessionId:'native',options:[{optionId:'allow-once',name:'Allow once',kind:'allow_once'},{optionId:'reject-once',name:'Reject',kind:'reject_once'}],...step.ask});else update(step)}if(prompt===m.id)result(m.id,{stopReason:'end_turn'});prompt=null;return}
 // 'fail <error>' refuses the prompt with the error as given; 'stop <reason>' ends it, part way into a reply, for that reason.
 if(text.startsWith('fail '))return send({id:m.id,error:JSON.parse(text.slice(5))});
 if(text.startsWith('stop ')){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'half an ans'}});result(m.id,{stopReason:text.slice(5)});prompt=null;return}
 // A question sent as given, so a test can use the exact request an agent sends; the outcome is the reply.
 if(text.startsWith('ask ')){const asked=await request('session/request_permission',{sessionId:'native',...JSON.parse(text.slice(4))});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:JSON.stringify(asked.outcome)}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 // A turn that waits on a permission request, and then says which mode the agent is in.
 if(text==='wait then mode'){await request('session/request_permission',{sessionId:'native',toolCall:{toolCallId:'run',kind:'execute',title:'Bash',rawInput:{command:'make'}},options:[{kind:'allow_once',optionId:'allow',name:'Allow'},{kind:'reject_once',optionId:'deny',name:'Deny'}]});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:String(mode)}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 if(text==='crash')process.exit(2);
 // 'say <words>' answers with the words alone, as Cursor answers a turn its server connection broke.
 if(text.startsWith('say ')){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:text.slice(4)}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 if(text==='pid'){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:String(process.pid)}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 if(text==='flood'){process.stdout.write('x'.repeat(17*1024*1024));return}
 // As OpenCode spawns a subagent: a call named for its task tool, then retitled with what it was sent to do.
 if(text==='task'){update({sessionUpdate:'tool_call',toolCallId:'spawn',kind:'other',title:'task',rawInput:{},status:'pending'});update({sessionUpdate:'tool_call_update',toolCallId:'spawn',kind:'other',title:'Map the tests',rawInput:{description:'Map the tests',prompt:'Find every suite',subagent_type:'explore'},status:'in_progress'});update({sessionUpdate:'tool_call_update',toolCallId:'spawn',status:'completed',content:[{type:'content',content:{type:'text',text:'Three suites.'}}]});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 // As OpenCode 1.18 keeps a checklist: its todowrite tool, ACP kind other, the list only in the
 // call's input, retitled with a count once done, and no plan update. 'todowrite plan' also sends one.
 if(text.startsWith('todowrite')){const todos=[{content:'Read the config',status:'completed',priority:'high'},{content:'Write the test',status:'in_progress',priority:'high'},{content:'Run the suite',status:'pending',priority:'medium'}];update({sessionUpdate:'tool_call',toolCallId:'call_todo',title:'todowrite',kind:'other',status:'pending',locations:[],rawInput:{}});update({sessionUpdate:'tool_call_update',toolCallId:'call_todo',status:'in_progress',kind:'other',title:'todowrite',locations:[],rawInput:{todos}});update({sessionUpdate:'tool_call_update',toolCallId:'call_todo',status:'completed',kind:'other',title:'2 todos',rawInput:{todos},rawOutput:{output:JSON.stringify(todos,null,2),metadata:{todos}},content:[{type:'content',content:{type:'text',text:JSON.stringify(todos,null,2)}}]});if(text==='todowrite plan')update({sessionUpdate:'plan',entries:todos.map(({content,status,priority})=>({content,status:status==='in_progress'?'completed':status,priority}))});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Planned'}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 // As OpenCode 1.18 finishes a read or a command: no kind on the last update, the tool's text in its raw
 // output's 'output' beside metadata, a read's wrapped in an envelope and its plain text in the content
 // block. 'read bare' has no plain text, as an empty file's read has none, so the block is the envelope.
 if(text==='located read'){update({sessionUpdate:'tool_call',toolCallId:'call_loc',title:'Read',kind:'read',status:'pending',rawInput:{}});update({sessionUpdate:'tool_call_update',toolCallId:'call_loc',status:'in_progress',locations:[{path:'/Users/dev/notes/a.md'}]});update({sessionUpdate:'tool_call_update',toolCallId:'call_loc',status:'completed',content:[{type:'content',content:{type:'text',text:'note'}}]});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 if(text.startsWith('read ')||text==='bash'){const read=text!=='bash',envelope='<path>/Users/dev/app/notes.txt</path>\\n<type>file</type>\\n<content>\\n1: hello\\n2: </content> literal\\n\\n(End of file - total 2 lines)\\n</content>\\n<system-reminder>\\nProject instructions\\n</system-reminder>',plain=text==='read file'?'hello\\n</content> literal':envelope;update({sessionUpdate:'tool_call',toolCallId:'call_run',title:read?'read':'bash',kind:read?'read':'execute',status:'pending',locations:[],rawInput:read?{filePath:'/Users/dev/app/notes.txt'}:{command:'echo ok'}});update({sessionUpdate:'tool_call_update',toolCallId:'call_run',status:'completed',title:read?'notes.txt':'Print ok',content:[{type:'content',content:{type:'text',text:read?plain:'ok\\n'}}],rawOutput:read?{output:envelope,metadata:{preview:'hello',truncated:false,loaded:[],...(text==='read file'?{display:{type:'file',path:'/Users/dev/app/notes.txt',text:plain}}:{})}}:{output:'ok\\n',metadata:{output:'ok\\n',exit:0,description:'Print ok'}}});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Done'}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 // 'screenshots ten': ten different pictures in one call's content, two more than a step keeps.
 if(text==='screenshots ten'){update({sessionUpdate:'tool_call',toolCallId:'call_shot',kind:'other',title:'screenshot',rawInput:{},status:'pending'});update({sessionUpdate:'tool_call_update',toolCallId:'call_shot',status:'completed',content:[{type:'content',content:{type:'text',text:'Captured 10 pages'}},...Array.from({length:10},(_,i)=>({type:'content',content:{type:'image',mimeType:'image/png',data:Buffer.from('page '+i).toString('base64')}}))]});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Looks right'}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 // As OpenCode returns a screenshot: the picture as an image block beside the text, and again as a
 // data URL among its raw output's attachments. 'screenshot blocks' sends the content alone.
 if(text.startsWith('screenshot')){const data=Buffer.from('not really a png').toString('base64');update({sessionUpdate:'tool_call',toolCallId:'call_shot',kind:'other',title:'screenshot',rawInput:{url:'http://localhost:5173'},status:'pending'});update({sessionUpdate:'tool_call_update',toolCallId:'call_shot',status:'completed',...(text==='screenshot'?{rawOutput:{output:'Captured screenshot',attachments:[{type:'file',mime:'image/png',filename:'screenshot.png',url:'data:image/png;base64,'+data}]}}:{}),content:[{type:'content',content:{type:'text',text:'Captured screenshot'}},{type:'content',content:{type:'image',mimeType:'image/png',data}}]});update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Looks right'}});result(m.id,{stopReason:'end_turn'});prompt=null;return}
 // A long tool the agent talks over while it reports progress, then (for 'progress then tool') a new call.
 if(text.startsWith('progress')){const say=t=>update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:t}});update({sessionUpdate:'tool_call',toolCallId:'long',kind:'execute',title:'Run the suite',rawInput:{},status:'pending'});say('Started the suite. ');update({sessionUpdate:'tool_call_update',toolCallId:'long',status:'in_progress',content:[{type:'content',content:{type:'text',text:'40 of 120'}}]});say('Halfway there. ');update({sessionUpdate:'tool_call_update',toolCallId:'long',status:'completed'});say('All 120 pass.');if(text==='progress then tool'){update({sessionUpdate:'tool_call',toolCallId:'next',kind:'read',title:'Read',rawInput:{},status:'completed'});say('Read it too.')}result(m.id,{stopReason:'end_turn'});prompt=null;return}
 update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'Thinking'}});
 if(text==='hang'){update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'waiting'}});return}
 update({sessionUpdate:'tool_call',toolCallId:'tool',kind:'edit',title:'Write',rawInput:{path:'result.txt'},status:'pending'});
 const permission=await request('session/request_permission',{sessionId:'native',toolCall:{toolCallId:'tool',kind:'edit',name:'Write'},options:[{kind:text==='broad'?'allow_always':'allow_once',optionId:'allow',name:'Allow'},{kind:'reject_once',optionId:'deny',name:'Deny'}]});
 if(permission.outcome?.outcome==='selected'&&permission.outcome.optionId==='allow'){
  // As OpenCode 1.18.32 did live on 2026-12-22: once an edit is allowed it sends the client the whole file
  // it proposes, whatever the handshake offered, and makes the edit itself. 'write' stands in for the late
  // answer: the file has moved on to a newer edit by the time the client's write is settled.
  if(text==='write'){const w=await request('fs/write_text_file',{sessionId:'native',path:process.cwd()+'/result.txt',content:'older proposal'});require('node:fs').appendFileSync('client-write.log',String(w.error?.code??'written'))}
  update({sessionUpdate:'tool_call_update',toolCallId:'tool',status:'completed',content:[{type:'diff',path:'result.txt',oldText:'',newText:'approved write'}]});
 }
 update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:permission.outcome?.outcome==='selected'?'Done':'Denied'}});
 result(m.id,{stopReason:'end_turn',usage:{inputTokens:10,outputTokens:2,totalTokens:12}});prompt=null;
});
`
async function fixture(
  resume = false,
  lostSessionId?: string,
  env: Record<string, string> = {},
  options: Parameters<typeof createAcpConversationProvider>[1] = {},
  extra: {
    onSessionEvent?: (event: ConversationEvent) => void
    knowledgeBase?: { instruction: string; folder?: string }
    modelId?: string
  } = {},
  folder?: string,
) {
  const root = folder ?? (await mkdtemp(join(tmpdir(), 'acp-provider-')))
  const input = {
    ...extra,
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'test-acp',
    modelId: extra.modelId ?? 'default',
    workspaceRoot: root,
    ...(resume || lostSessionId
      ? {
          resumeSessionId: lostSessionId ?? 'old',
          fallbackHistory: [
            { role: 'user' as const, content: 'persisted question' },
            { role: 'assistant' as const, content: 'persisted answer' },
          ],
        }
      : {}),
  }
  const provider = createAcpConversationProvider(
    {
      id: input.providerId,
      displayName: 'Test agent',
      cli: 'test',
      argv: ['-e', agent],
      authHint: 'Configure test agent.',
      images: true,
      planMode: true,
    },
    {
      detect: async () => process.execPath,
      buildEnv: async () => ({ PATH: process.env.PATH, ...(resume ? { NO_LOAD: '1' } : {}), ...env }),
      startupTimeoutMs: 2000,
      // Short only where the agent ignores the cancel, so a slow machine never
      // ends a process that was about to wind its turn down.
      cancelGraceMs: env.IGNORE_CANCEL ? 300 : 10_000,
      ...options,
    },
  )
  const started = (await provider.startSession(input)) as ConversationEvent[]
  return {
    started,
    root,
    input,
    provider,
    cleanup: async () => {
      provider.disposeAll?.()
      await rm(root, { recursive: true, force: true })
    },
  }
}
// A shipped profile whose CLI is the stand-in agent: the script path leads
// every argv, so the agent receives exactly the flags the profile launches with.
async function presetFixture(
  profileId: string,
  permissionPreset: ConversationPermissionPreset,
  env: Record<string, string> = {},
  resumeSessionId?: string,
  more: {
    onSessionEvent?: (event: ConversationEvent) => void
    options?: Parameters<typeof createAcpConversationProvider>[1]
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'acp-preset-'))
  const support = await mkdtemp(join(tmpdir(), 'acp-preset-support-'))
  const script = join(support, 'agent.js')
  await writeFile(script, agent)
  const shipped = ACP_PROFILES.find((profile) => profile.id === profileId)!
  const provider = createAcpConversationProvider(
    {
      ...shipped,
      argv: [script, ...shipped.argv],
      presets: Object.fromEntries(
        Object.entries(shipped.presets ?? {}).map(([preset, launch]) => [
          preset,
          { ...launch, ...(launch.argv ? { argv: [script, ...launch.argv] } : {}) },
        ]),
      ),
      authenticate: undefined,
    },
    {
      detect: async () => process.execPath,
      buildEnv: async () => ({ PATH: process.env.PATH, ...env }),
      startupTimeoutMs: 2000,
      ...more.options,
    },
  )
  const input = {
    ...(more.onSessionEvent ? { onSessionEvent: more.onSessionEvent } : {}),
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: shipped.id,
    modelId: 'default',
    workspaceRoot: root,
    permissionPreset,
    ...(resumeSessionId ? { resumeSessionId } : {}),
  }
  const started = (await provider.startSession(input)) as ConversationEvent[]
  return {
    started,
    root,
    input,
    provider,
    cleanup: async () => {
      provider.disposeAll?.()
      await rm(root, { recursive: true, force: true })
      await rm(support, { recursive: true, force: true })
    },
  }
}
async function launched(f: { provider: ReturnType<typeof createAcpConversationProvider>; input: object }) {
  const text = (await turn(f as Awaited<ReturnType<typeof fixture>>, 'argv'))
    .filter((event) => event.type === 'content_delta')
    .map((event) => event.payload?.text)
    .join('')
  return JSON.parse(text) as {
    argv: string[]
    opened: string
    model: string
    mode: string | null
    pid: number
    permission: string | null
    configContent: string | null
    projectLeftOut: string | null
    commandGuard: string | null
    autoUpdateOff: string | null
  }
}
async function turn(f: Awaited<ReturnType<typeof fixture>>, message: string) {
  const events: ConversationEvent[] = []
  for await (const event of await f.provider.sendTurn({ ...f.input, turnId: 'turn', requestId: 'request', message })) {
    events.push(event)
    if (event.type === 'approval_requested')
      await f.provider.resolveApproval({
        ...f.input,
        turnId: 'turn',
        requestId: String(event.payload?.requestId),
        approved: true,
      })
  }
  return events
}

test('ACP streams text, reasoning, typed edits, permissions, and usage over stdio', async () => {
  const f = await fixture()
  try {
    await writeFile(join(f.root, 'result.txt'), 'newer edit')
    expect(f.provider.listModels()).toEqual(['default', 'model-one', 'model-two'])
    const events = await turn(f, 'write')
    expect(events.map((event) => event.type)).toEqual(
      expect.arrayContaining([
        'reasoning_delta',
        'tool_started',
        'tool_output',
        'approval_requested',
        'content_delta',
        'usage_updated',
        'turn_completed',
      ]),
    )
    expect(events.find((event) => event.type === 'tool_started')?.payload).toMatchObject({
      kind: 'file_edit',
      toolUseId: 'tool',
      input: { path: 'result.txt' },
    })
    // One edit, one question: the client writes nothing for the agent, so its
    // proposal can neither raise a second card nor land over a newer edit.
    expect(events.filter((event) => event.type === 'approval_requested')).toHaveLength(1)
    expect(await readFile(join(f.root, 'client-write.log'), 'utf8')).toBe('-32601')
    expect(await readFile(join(f.root, 'result.txt'), 'utf8')).toBe('newer edit')
    // The turn's end says the agent's last message and what the turn spent.
    const completed = events.find((event) => event.type === 'turn_completed')?.payload
    expect(completed).toMatchObject({
      stopReason: 'end_turn',
      text: 'Done',
      usage: { inputTokens: 10, outputTokens: 2 },
    })
    expect(completed?.usage).not.toHaveProperty('cacheReadTokens')
    expect(f.provider.listLiveSessions?.()[0]).toMatchObject({
      hasChildProcess: true,
      turnActive: false,
      providerSessionId: 'native',
    })
  } finally {
    await f.cleanup()
  }
})
test('ACP keeps the reply whole across progress updates of a tool already running', async () => {
  const f = await fixture()
  try {
    const events = await turn(f, 'progress')
    expect(events.at(-1)).toMatchObject({
      type: 'turn_completed',
      payload: { text: 'Started the suite. Halfway there. All 120 pass.' },
    })
  } finally {
    await f.cleanup()
  }
})

test('ACP: a read that names its file only in its locations carries them in its input', async () => {
  const f = await fixture()
  try {
    const events = await turn(f, 'located read')
    const started = events.filter((event) => event.type === 'tool_started')
    expect(started.at(-1)?.payload?.input).toEqual({ locations: [{ path: '/Users/dev/notes/a.md' }] })
  } finally {
    await f.cleanup()
  }
})

test('ACP starts the reply again after a new tool call', async () => {
  const f = await fixture()
  try {
    const events = await turn(f, 'progress then tool')
    expect(events.at(-1)).toMatchObject({ type: 'turn_completed', payload: { text: 'Read it too.' } })
  } finally {
    await f.cleanup()
  }
})

test('ACP idle disposal resumes its native session without replaying old text into the turn', async () => {
  const f = await fixture()
  try {
    await turn(f, 'first')
    expect(f.provider.disposeChildProcess?.('session')).toBe(true)
    const events = await turn(f, 'second')
    expect(events.filter((event) => event.type === 'content_delta').map((event) => event.payload?.text)).toEqual([
      'Done',
    ])
  } finally {
    await f.cleanup()
  }
})
test('ACP reports a failed session reload as a failed turn instead of dropping it', async () => {
  const f = await fixture()
  try {
    await turn(f, 'first')
    expect(f.provider.disposeChildProcess?.('session')).toBe(true)
    await writeFile(join(f.root, 'fail-session'), '')
    const events = await turn(f, 'second')
    expect(events.at(-1)).toMatchObject({ type: 'turn_failed' })
    expect(String(events.at(-1)?.payload?.message)).toContain('session store unavailable')
    await rm(join(f.root, 'fail-session'))
    expect((await turn(f, 'third')).at(-1)?.type).toBe('turn_completed')
  } finally {
    await f.cleanup()
  }
})
// A chat's turn in one of its own modes; the running agent says which mode and model it is on.
async function modeTurn(f: Awaited<ReturnType<typeof fixture>>, mode: 'default' | 'plan') {
  let said = ''
  for await (const event of await f.provider.sendTurn({
    ...f.input,
    turnId: `turn-${mode}`,
    requestId: 'request',
    message: 'argv',
    mode,
  }))
    if (event.type === 'content_delta') said += String(event.payload?.text)
  const { opened, mode: ran, model } = JSON.parse(said) as { opened: string; mode: string; model: string }
  return { opened, mode: ran, model }
}

test('a chat that planned before it was reopened runs its next ordinary turn out of Plan mode', async () => {
  const f = await fixture(false, undefined, { REMEMBERS: '1' })
  try {
    expect((await modeTurn(f, 'plan')).mode).toBe('plan')
    expect(f.provider.disposeChildProcess?.('session')).toBe(true)
    expect(await modeTurn(f, 'default')).toMatchObject({ opened: 'session/load', mode: 'build' })
  } finally {
    await f.cleanup()
  }
  // After a restart of the app no new session has been seen in the folder.
  const root = await mkdtemp(join(tmpdir(), 'acp-left-'))
  await writeFile(join(root, 'left.json'), JSON.stringify({ mode: 'plan' }))
  const restarted = await fixture(false, 'native', { REMEMBERS: '1' }, {}, {}, root)
  try {
    expect(await modeTurn(restarted, 'default')).toMatchObject({ opened: 'session/load', mode: 'build' })
  } finally {
    await restarted.cleanup()
  }
})

test('a message sent while an OpenCode 1.x turn runs goes into that turn, and the turn waits for its answer', async () => {
  const f = await presetFixture('opencode-agent', 'bypass', { AGENT_VERSION: '1.18.32' })
  const say = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
  const steer = (message: string, turnId = 'turn') => f.provider.steer!({ ...f.input, turnId, message } as never)
  try {
    expect(f.started[0]?.payload?.capabilities).toMatchObject({ steer: true })
    expect(await steer('too early')).toMatchObject({ ok: false })
    const events: ConversationEvent[] = []
    let answers: unknown[] = []
    const steps = JSON.stringify([say('first '), { wait: 150 }, { end: true }])
    for await (const next of await f.provider.sendTurn({
      ...f.input,
      turnId: 'turn',
      requestId: 'request',
      message: `play ${steps}`,
    })) {
      events.push(next)
      if (next.type !== 'content_delta' || next.payload?.text !== 'first ') continue
      answers = [
        await steer('for another turn', 'other'),
        await steer('/review'),
        // Answered after the turn's own prompt is, as one that came at its end is.
        await steer(`play ${JSON.stringify([{ wait: 400 }, say('second'), { end: true }])}`),
      ]
    }
    expect(answers).toEqual([
      expect.objectContaining({ ok: false }),
      expect.objectContaining({ ok: false }),
      { ok: true },
    ])
    expect(payloads(events, 'content_delta').map((payload) => payload.text)).toEqual(['first ', 'second'])
    expect(payloads(events, 'turn_completed')).toHaveLength(1)
    expect(events.at(-1)?.type).toBe('turn_completed')
    expect(await steer('too late')).toMatchObject({ ok: false })
  } finally {
    await f.cleanup()
  }
})

test('an agent not known to take a message into its running turn does not offer it', async () => {
  for (const [id, version] of [
    ['opencode-agent', '2.0.32'],
    ['cursor-agent', '1.18.32'],
  ] as const) {
    const f = await presetFixture(id, 'bypass', { AGENT_VERSION: version })
    try {
      expect((f.started[0]?.payload?.capabilities as { steer?: boolean }).steer).toBeFalsy()
    } finally {
      await f.cleanup()
    }
  }
})

test('a chat taken back goes on in a new session, whose first message carries the conversation that stays', async () => {
  const f = await fixture()
  const history = [
    { role: 'user' as const, content: 'the first question' },
    { role: 'assistant' as const, content: 'the first answer' },
  ]
  try {
    expect(f.started[0]?.payload?.capabilities).toMatchObject({ rewind: true })
    await turn(f, 'say later words')
    expect(await f.provider.rewind?.({ ...f.input, cursor: null, keptHistory: history } as never)).toEqual({ ok: true })
    const events = await turn(f, 'inspect history')
    const text = String(payloads(events, 'content_delta')[0]?.text)
    expect(text).toContain('the first answer')
    expect(text).not.toContain('later words')
    expect(payloads(events, 'session_updated')).toContainEqual(expect.objectContaining({ historySeeded: true }))
    expect(await f.provider.rewind?.({ ...f.input, cursor: null, keptHistory: [] } as never)).toEqual({ ok: true })
    expect(payloads(await turn(f, 'inspect history'), 'content_delta')[0]?.text).toBe('inspect history')
    expect((await readFile(join(f.root, 'sessions.log'), 'utf8')).trim().split('\n')).toEqual([
      'session/new',
      'session/new',
      'session/new',
    ])
  } finally {
    await f.cleanup()
  }
})

test("a Plan turn runs in the agent's own plan mode, whatever that is called", async () => {
  // The address is the one that the protocol's session-modes page gives its plan mode.
  for (const id of ['https://agentclientprotocol.com/protocol/session-modes#plan', 'architect']) {
    const f = await fixture(false, undefined, { PLAN_ID: id })
    try {
      expect(f.started[0]?.payload?.capabilities).toMatchObject({ planMode: true })
      expect((await modeTurn(f, 'plan')).mode).toBe(id)
      expect((await modeTurn(f, 'default')).mode).toBe(id.replace(/plan$|architect$/u, 'agent'))
    } finally {
      await f.cleanup()
    }
  }
})

test('an agent that resumes a session without loading it keeps its session, and is not sent the conversation again', async () => {
  const f = await fixture(true, 'native', { RESUMES: '1' })
  try {
    expect(f.started[0]?.payload).toMatchObject({ providerSessionId: 'native', capabilities: { resume: true } })
    expect((await modeTurn(f, 'default')).opened).toBe('session/resume')
    expect(payloads(await turn(f, 'inspect history'), 'content_delta')[0]?.text).toBe('inspect history')
  } finally {
    await f.cleanup()
  }
  const gone = await fixture(true, 'gone', { RESUMES: '1' })
  try {
    expect(gone.started[1]?.payload?.notice).toBeTruthy()
    expect(payloads(await turn(gone, 'inspect history'), 'content_delta')[0]?.text).toContain('persisted question')
  } finally {
    await gone.cleanup()
  }
})

test("Default is the agent's own default model after a reload, not the model the session was left on", async () => {
  const f = await fixture(false, undefined, { REMEMBERS: '1' })
  try {
    await f.provider.setModel?.({ ...f.input, nextModelId: 'opencode/other' })
    expect((await modeTurn(f, 'default')).model).toBe('opencode/other')
    // Moved to Default while the child was away, so the reload is what applies it.
    f.provider.disposeChildProcess?.('session')
    await f.provider.setModel?.({ ...f.input, nextModelId: 'default' })
    expect(await modeTurn(f, 'default')).toMatchObject({ opened: 'session/load', model: 'opencode/big-pickle' })
  } finally {
    await f.cleanup()
  }
  // After a restart the agent is asked, on a session of its own, before the switch.
  const root = await mkdtemp(join(tmpdir(), 'acp-left-'))
  await writeFile(join(root, 'left.json'), JSON.stringify({ model: 'opencode/other' }))
  const restarted = await fixture(false, 'native', { REMEMBERS: '1' }, {}, { modelId: 'opencode/other' }, root)
  try {
    await restarted.provider.setModel?.({ ...restarted.input, nextModelId: 'default' })
    expect((await modeTurn(restarted, 'default')).model).toBe('opencode/big-pickle')
    expect((await readFile(join(root, 'sessions.log'), 'utf8')).trim().split('\n')).toEqual([
      'session/load',
      'session/new',
    ])
  } finally {
    await restarted.cleanup()
  }
})

test("Default is the default of the chat's own agent setup, in a folder that chats on another setup share", async () => {
  const root = await mkdtemp(join(tmpdir(), 'acp-setups-'))
  const opencode = ACP_PROFILES.find((entry) => entry.id === 'opencode-agent')!
  const run = () =>
    createAcpConversationProvider(
      { ...opencode, argv: ['-e', agent] },
      {
        detect: async () => process.execPath,
        buildEnv: async () => ({
          PATH: process.env.PATH,
          REMEMBERS: '1',
          SETUP_VARIABLE: agentConfigVariable('opencode')!,
        }),
      },
    )
  setChatAgentSetupResolver(({ agentId }) => (agentId === 'global' ? 'global' : 'builddog'))
  const chat = (agentId: string) => ({
    sessionId: agentId,
    workspaceId: 'workspace',
    agentId,
    providerId: opencode.id,
    modelId: 'default',
    workspaceRoot: root,
  })
  const backToDefault = async (provider: ReturnType<typeof run>, input: ReturnType<typeof chat>, other: string) => {
    const f = { provider, input } as never
    await provider.setModel?.({ ...input, nextModelId: other } as never)
    await turn(f, 'argv')
    await provider.setModel?.({ ...input, nextModelId: 'default' } as never)
    return (await launched(f)).model
  }
  const [own, global] = [chat('own'), chat('global')]
  const first = run()
  try {
    await first.startSession(own)
    await first.startSession(global)
    expect(await backToDefault(first, own, 'opencode/big-pickle')).toBe('opencode/other')
    expect(await backToDefault(first, global, 'opencode/other')).toBe('opencode/big-pickle')
  } finally {
    first.disposeAll?.()
  }
  // Reopened after a restart, the default is asked for, in the same setup.
  const second = run()
  try {
    await second.startSession({ ...global, resumeSessionId: 'native' } as never)
    expect(await backToDefault(second, global, 'opencode/other')).toBe('opencode/big-pickle')
  } finally {
    second.disposeAll?.()
    setChatAgentSetupResolver(null)
    await rm(root, { recursive: true, force: true })
  }
})

test('a Kimi Code chat reopened after a restart in the mode of a looser preset does not keep it under Own settings', async () => {
  const f = await presetFixture('kimi-code-agent', 'none', { ...KIMI, KIMI_LEFT_IN: 'auto' }, 'native')
  try {
    expect((await launched(f)).mode).toBe('default')
  } finally {
    await f.cleanup()
  }
})

test('ACP keeps its session when reopening it fails for a reason other than it being gone', async () => {
  const f = await fixture()
  try {
    await turn(f, 'first')
    expect(f.provider.disposeChildProcess?.('session')).toBe(true)
    await writeFile(join(f.root, 'busy-session'), '')
    const events = await turn(f, 'second')
    expect(events.at(-1)).toMatchObject({ type: 'turn_failed' })
    expect(events.some((event) => String(event.payload?.notice ?? '').includes("couldn't reopen"))).toBe(false)
    await rm(join(f.root, 'busy-session'))
    const reopened = (await turn(f, 'argv')).find((event) => event.type === 'content_delta')?.payload?.text
    expect(JSON.parse(String(reopened)).opened).toBe('session/load')
  } finally {
    await f.cleanup()
  }
})
test('ACP cancellation and child crashes always terminate streaming', async () => {
  const f = await fixture()
  try {
    const events: ConversationEvent[] = []
    for await (const event of await f.provider.sendTurn({
      ...f.input,
      turnId: 'turn',
      requestId: 'request',
      message: 'hang',
    })) {
      events.push(event)
      if (event.type === 'content_delta') await f.provider.interrupt(f.input)
    }
    expect(events.some((event) => event.type === 'turn_failed')).toBe(true)
    expect((await turn(f, 'crash')).some((event) => event.type === 'turn_failed')).toBe(true)
  } finally {
    await f.cleanup()
  }
})
// Starts a turn the agent keeps open, and stops it once the agent has spoken.
async function stoppedTurn(f: Awaited<ReturnType<typeof fixture>>, afterStop?: () => void) {
  const events: ConversationEvent[] = []
  for await (const event of await f.provider.sendTurn({
    ...f.input,
    turnId: 'turn',
    requestId: 'request',
    message: 'hang',
  })) {
    events.push(event)
    if (event.type === 'content_delta') {
      await f.provider.interrupt(f.input)
      afterStop?.()
    }
  }
  return events
}
const pidOf = async (f: Awaited<ReturnType<typeof fixture>>) =>
  (await turn(f, 'pid')).find((event) => event.type === 'content_delta')?.payload?.text
test('ACP Stop cancels the turn and keeps the process for the next one', async () => {
  const f = await fixture()
  try {
    const before = await pidOf(f)
    const events = await stoppedTurn(f)
    expect(events.at(-1)).toMatchObject({ type: 'turn_failed', payload: { reason: 'interrupted' } })
    expect(f.provider.listLiveSessions?.()[0]?.hasChildProcess).toBe(true)
    expect(await pidOf(f)).toBe(before)
    // Not reopened: the session stayed live in the same process.
    expect((await launched(f)).opened).toBe('session/new')
  } finally {
    await f.cleanup()
  }
})
test('ACP Stop while the turn is being set up sends no prompt and keeps the process', async () => {
  const f = await fixture()
  try {
    const before = await pidOf(f)
    // The session reads its hooks off the input it started with.
    Object.assign(f.input, { onBeforeTool: () => f.provider.interrupt(f.input) })
    const events = await turn(f, 'hang')
    Object.assign(f.input, { onBeforeTool: undefined })
    expect(events.at(-1)).toMatchObject({ type: 'turn_failed', payload: { reason: 'interrupted' } })
    // The agent never saw the prompt, so it said nothing.
    expect(events.some((event) => event.type === 'reasoning_delta' || event.type === 'content_delta')).toBe(false)
    expect(await pidOf(f)).toBe(before)
  } finally {
    await f.cleanup()
  }
})
test('ACP ends the process of a stopped turn the agent does not wind down', async () => {
  const f = await fixture(false, undefined, { IGNORE_CANCEL: '1' })
  try {
    const before = await pidOf(f)
    const events = await stoppedTurn(f)
    expect(events.at(-1)?.type).toBe('turn_failed')
    expect(f.provider.listLiveSessions?.()[0]?.hasChildProcess).toBe(false)
    // The next turn starts a new process and reopens the session.
    expect(await pidOf(f)).not.toBe(before)
  } finally {
    await f.cleanup()
  }
})
test('ACP Settle ends the process of a turn just stopped', async () => {
  const f = await fixture(false, undefined, { IGNORE_CANCEL: '1' })
  try {
    let disposed: boolean | undefined
    const events = await stoppedTurn(f, () => {
      disposed = f.provider.disposeChildProcess?.('session')
    })
    expect(disposed).toBe(true)
    expect(events.at(-1)?.type).toBe('turn_failed')
    expect(f.provider.listLiveSessions?.()[0]?.hasChildProcess).toBe(false)
  } finally {
    await f.cleanup()
  }
})
test('ACP forced disposal ends a turn still running', async () => {
  const f = await fixture()
  try {
    const events: ConversationEvent[] = []
    for await (const event of await f.provider.sendTurn({
      ...f.input,
      turnId: 'turn',
      requestId: 'request',
      message: 'hang',
    })) {
      events.push(event)
      if (event.type === 'content_delta') {
        expect(f.provider.disposeChildProcess?.('session')).toBe(false)
        expect(f.provider.disposeChildProcess?.('session', { force: true })).toBe(true)
      }
    }
    expect(events.at(-1)?.type).toBe('turn_failed')
    expect(f.provider.listLiveSessions?.()[0]?.hasChildProcess).toBe(false)
  } finally {
    await f.cleanup()
  }
})
test('ACP ends an agent whose protocol line exceeds the size limit', async () => {
  const f = await fixture()
  try {
    expect((await turn(f, 'flood')).at(-1)?.type).toBe('turn_failed')
    expect(f.provider.listLiveSessions?.()[0]?.hasChildProcess).toBe(false)
  } finally {
    await f.cleanup()
  }
})
test('ACP without native loading restores persisted history after application restart', async () => {
  const f = await fixture(true)
  try {
    const content = (await turn(f, 'inspect history')).find((event) => event.type === 'content_delta')?.payload?.text
    expect(content).toContain('persisted question')
    expect(content).toContain('persisted answer')
    expect(content).toContain('inspect history')
  } finally {
    await f.cleanup()
  }
})
test('ACP continues in a new session with replayed history when its stored session is gone', async () => {
  const f = await fixture(false, 'gone')
  try {
    const notice = f.started.find((event) => event.type === 'session_updated')
    expect(notice?.payload).toMatchObject({ providerSessionId: 'native' })
    expect(String(notice?.payload?.notice)).toContain(
      "couldn't reopen its last session, so this chat continues in a new one. It was given the earlier messages as context.",
    )
    const content = (await turn(f, 'inspect history')).find((event) => event.type === 'content_delta')?.payload?.text
    expect(content).toContain('persisted question')
    expect(content).toContain('inspect history')
  } finally {
    await f.cleanup()
  }
})
test("ACP tells a new session's agent where the knowledge base is, at the top of its first message only", async () => {
  const f = await fixture(
    false,
    undefined,
    {},
    {},
    {
      knowledgeBase: { instruction: 'A knowledge base is configured at /Users/dev/notes.', folder: '/Users/dev/notes' },
    },
  )
  try {
    const first = (await turn(f, 'inspect history')).find((event) => event.type === 'content_delta')?.payload?.text
    expect(first).toBe('A knowledge base is configured at /Users/dev/notes.\n\ninspect history')
    const second = (await turn(f, 'inspect history')).find((event) => event.type === 'content_delta')?.payload?.text
    expect(second).toBe('inspect history')
  } finally {
    await f.cleanup()
  }
})
test("a knowledge base's MCP server set while an ACP chat is open is there from the next turn", async () => {
  const f = await fixture()
  try {
    await turn(f, 'inspect history')
    f.provider.setKnowledgeBase!('session', {
      knowledgeBase: { instruction: 'A knowledge base is available through the docs-search MCP server.' },
      mcpServers: [{ id: 'docs-search', name: 'docs-search', transport: 'stdio', command: 'docs-mcp' }],
    })
    const events = await turn(f, 'inspect history')
    expect(events.at(-1)?.type).toBe('turn_completed')
    expect(await readFile(join(f.root, 'mcp-servers.json'), 'utf8')).toContain('docs-mcp')
  } finally {
    await f.cleanup()
  }
})
test('ACP shutdown during executable discovery never spawns a late child', async () => {
  let finish!: (path: string) => void
  const detection = new Promise<string>((resolve) => {
    finish = resolve
  })
  const provider = createAcpConversationProvider(
    {
      id: 'late',
      displayName: 'Late',
      cli: 'test',
      argv: ['-e', agent],
      authHint: 'Configure agent.',
      images: false,
      planMode: false,
    },
    { detect: () => detection, buildEnv: async () => ({}) },
  )
  const pending = provider.startSession({
    sessionId: 'late',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'late',
    modelId: 'default',
    workspaceRoot: tmpdir(),
  })
  provider.disposeAll?.()
  finish(process.execPath)
  await expect(pending).rejects.toThrow('The chat was stopped while it was starting.')
  expect(provider.listLiveSessions?.()).toEqual([])
})
async function failedTurnMessage(f: Awaited<ReturnType<typeof fixture>>, message: string) {
  try {
    const events = await turn(f, message)
    return String(events.find((event) => event.type === 'turn_failed')?.payload?.message ?? '')
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

test('ACP says which model the agent refused when a chat starts on one it no longer offers', async () => {
  const f = await fixture()
  try {
    await f.provider.setModel?.({ ...f.input, nextModelId: 'retired-model' })
    const message = await failedTurnMessage(f, 'argv')
    expect(message).toContain('Test agent did not accept the model "retired-model"')
    // Not a sign-in problem, so without the sign-in hint.
    expect(message).not.toContain('Configure test agent.')
  } finally {
    await f.cleanup()
  }
})

test('ACP says which model the agent refused when the chat switches to it between turns', async () => {
  const f = await fixture()
  try {
    expect((await launched(f)).model).toBe('model-one')
    await f.provider.setModel?.({ ...f.input, nextModelId: 'retired-model' })
    expect(await failedTurnMessage(f, 'argv')).toContain('Test agent did not accept the model "retired-model"')
    // Another model still applies on the next turn.
    await f.provider.setModel?.({ ...f.input, nextModelId: 'model-two' })
    expect((await launched(f)).model).toBe('model-two')
  } finally {
    await f.cleanup()
  }
})

test('ACP reports a CLI that cannot be started without a misleading sign-in hint', async () => {
  const provider = createAcpConversationProvider(
    {
      id: 'missing',
      displayName: 'Missing',
      cli: 'test',
      argv: ['acp'],
      authHint: 'Run missing login in a terminal.',
      images: false,
      planMode: false,
    },
    { detect: async () => join(tmpdir(), 'no-such-acp-agent'), buildEnv: async () => ({}) },
  )
  const pending = provider.startSession({
    sessionId: 'missing',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'missing',
    modelId: 'default',
    workspaceRoot: tmpdir(),
  })
  await expect(pending).rejects.toThrow(/Missing couldn't start from .*no-such-acp-agent: .*ENOENT/)
  await expect(pending).rejects.not.toThrow('login')
  expect(provider.listLiveSessions?.()).toEqual([])
})
test('ACP handshake timeout disposes the child and cannot publish a late connection', async () => {
  const slow = `setTimeout(()=>{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:0,result:{protocolVersion:1}})+'\\n')},2000);process.stdin.resume()`
  const provider = createAcpConversationProvider(
    {
      id: 'slow',
      displayName: 'Slow',
      cli: 'test',
      argv: ['-e', slow],
      authHint: 'Configure agent.',
      images: false,
      planMode: false,
    },
    { detect: async () => process.execPath, buildEnv: async () => ({}), startupTimeoutMs: 20 },
  )
  await expect(
    provider.startSession({
      sessionId: 'slow',
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'slow',
      modelId: 'default',
      workspaceRoot: tmpdir(),
    }),
  ).rejects.toThrow('The agent took too long to start.')
  expect(provider.listLiveSessions?.()).toEqual([])
  provider.disposeAll?.()
})
test('ACP finds the refused flag above the usage text a CLI prints after it', async () => {
  const usage = Array.from({ length: 30 }, (_, index) => `  --option-${index}   what option ${index} does`).join('\\n')
  const refuses = `process.stderr.write("error: unknown option '--permission-mode'\\n\\nUsage: agent [options]\\n\\nOptions:\\n${usage}\\n");process.exit(1)`
  const provider = createAcpConversationProvider(
    {
      id: 'old-build',
      displayName: 'Old build',
      cli: 'test',
      argv: ['-e', refuses],
      authHint: 'Run agent login in a terminal.',
      images: false,
      planMode: false,
    },
    { detect: async () => process.execPath, buildEnv: async () => ({}) },
  )
  const pending = provider.startSession({
    sessionId: 'old-build',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'old-build',
    modelId: 'default',
    workspaceRoot: tmpdir(),
  })
  const message = await Promise.resolve(pending).then(
    () => '',
    (error: Error) => error.message,
  )
  expect(message).toContain("unknown option '--permission-mode'")
  expect(looksLikePermissionSettingRefusal(message)).toBe(true)
})
test('ACP says what a CLI that exits at start printed, so a refused flag reads as that', async () => {
  const refuses = `process.stderr.write("error: unknown option '--force'\\n");process.exit(1)`
  const provider = createAcpConversationProvider(
    {
      id: 'old-build',
      displayName: 'Old build',
      cli: 'test',
      argv: ['-e', refuses],
      authHint: 'Run agent login in a terminal.',
      images: false,
      planMode: false,
    },
    { detect: async () => process.execPath, buildEnv: async () => ({}) },
  )
  const pending = provider.startSession({
    sessionId: 'old-build',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'old-build',
    modelId: 'default',
    workspaceRoot: tmpdir(),
  })
  await expect(pending).rejects.toThrow("unknown option '--force'")
  expect(
    looksLikePermissionSettingRefusal(
      await Promise.resolve(pending).then(
        () => '',
        (error: Error) => error.message,
      ),
    ),
  ).toBe(true)
  provider.disposeAll?.()
})
test('ACP refuses permission presets that the selected CLI cannot enforce', async () => {
  const f = await fixture()
  try {
    // The stand-in profile names no way to hold it to a preset, so it offers `none` alone.
    expect(f.provider.capabilities?.permissionPresets).toEqual(['none'])
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'bypass' })).toMatchObject({
      ok: false,
    })
    await expect(
      f.provider.startSession({ ...f.input, sessionId: 'other', permissionPreset: 'bypass' }),
    ).rejects.toThrow("can't follow this permission preset.")
  } finally {
    await f.cleanup()
  }
})
test('ACP never upgrades an allow-once decision to a persistent agent permission', async () => {
  const f = await fixture()
  try {
    expect((await turn(f, 'broad')).find((event) => event.type === 'content_delta')?.payload?.text).toBe('Denied')
  } finally {
    await f.cleanup()
  }
})
test('an ACP tool kind is read as the chat reads it', () => {
  expect(acpToolKind('execute')).toBe('command')
  expect(acpToolKind('think')).toBe('other')
})
test('ACP reads a subagent spawn off its tool call and keeps it an agent after the call is retitled', async () => {
  const f = await fixture()
  try {
    const started = (await turn(f, 'task')).filter((event) => event.type === 'tool_started')
    expect(started).toHaveLength(2)
    for (const event of started)
      expect(event.payload).toMatchObject({ toolUseId: 'spawn', kind: 'subagent', subagentLane: true })
    expect(started[1]?.payload).toMatchObject({ subagentType: 'explore', input: { description: 'Map the tests' } })
  } finally {
    await f.cleanup()
  }
})
async function screenshotTurn(message: string) {
  const data = await mkdtemp(join(tmpdir(), 'acp-images-'))
  const f = await fixture(false, undefined, {}, { saveToolImages: saveToolResultImagesUnder(data) })
  try {
    const events = await turn(f, message)
    const output = events.filter((event) => event.type === 'tool_output' && event.payload?.toolUseId === 'call_shot')
    const images = (output.at(-1)?.payload?.images ?? []) as string[]
    return { output, images, files: await Promise.all(images.map((path) => readFile(path, 'utf8'))) }
  } finally {
    await f.cleanup()
    await rm(data, { recursive: true, force: true })
  }
}
test('an ACP screenshot is kept as a picture on its step, once, and its output is the tool’s text', async () => {
  const { output, images, files } = await screenshotTurn('screenshot')
  expect(output).toHaveLength(1)
  expect(output[0]?.payload?.output).toBe('Captured screenshot')
  expect(JSON.stringify(output[0]?.payload)).not.toContain('base64')
  expect(images).toHaveLength(1)
  expect(images[0]).toMatch(/call_shot-1\.png$/)
  expect(files).toEqual(['not really a png'])
})
test('an ACP picture sent only as a content block is kept beside the text the step returned', async () => {
  const { output, images, files } = await screenshotTurn('screenshot blocks')
  expect(output[0]?.payload?.output).toBe('Captured screenshot')
  expect(images).toHaveLength(1)
  expect(files).toEqual(['not really a png'])
})
test('an ACP step with more pictures than are kept says how many more after its text', async () => {
  const { output, images } = await screenshotTurn('screenshots ten')
  expect(output[0]?.payload?.output).toBe('Captured 10 pages\n[2 more images not shown]')
  expect(images).toHaveLength(8)
})
test('an ACP raw output with a picture attachment and no text of its own keeps everything but the bytes', () => {
  const raw = {
    metadata: { title: 'Page' },
    attachments: [
      { type: 'file', mime: 'image/png', url: 'data:image/png;base64,AAAA' },
      { type: 'file', mime: 'text/plain', url: 'file:///Users/dev/app/notes.txt' },
    ],
  }
  expect(acpRawOutputText(raw)).toEqual({
    metadata: { title: 'Page' },
    attachments: [
      { type: 'file', mime: 'image/png' },
      { type: 'file', mime: 'text/plain', url: 'file:///Users/dev/app/notes.txt' },
    ],
  })
  expect(acpRawOutputText({ output: 'plain' })).toBe('plain')
})
async function finishedStepOutput(message: string) {
  const f = await fixture()
  try {
    const events = await turn(f, message)
    const output = events.filter((event) => event.type === 'tool_output' && event.payload?.toolUseId === 'call_run')
    expect(output).toHaveLength(1)
    return output[0]?.payload?.output
  } finally {
    await f.cleanup()
  }
}
test("an OpenCode read's step shows the file's text, not the raw output object", async () => {
  expect(await finishedStepOutput('read file')).toBe('hello\n</content> literal')
})
test('an OpenCode read with no plain text shows its envelope unwrapped, the instructions after it kept', async () => {
  expect(await finishedStepOutput('read bare')).toBe(
    '1: hello\n2: </content> literal\n\n(End of file - total 2 lines)\n<system-reminder>\nProject instructions\n</system-reminder>',
  )
})
test("an OpenCode command's step shows what it printed, not the raw output object", async () => {
  expect(await finishedStepOutput('bash')).toBe('ok\n')
})
test("an OpenCode read's envelope comes off only when it is whole, and only for a read", () => {
  const directory =
    '<path>/Users/dev/app/src</path>\n<type>directory</type>\n<entries>\nenv.ts\nlib/\n\n(2 entries)\n</entries>'
  const file =
    '<path>/Users/dev/app/env.ts</path>\n<type>file</type>\n<content>\n1: hello\n2: </content> literal\n</content>'
  const read = (output: string) => acpRawOutputText({ output, metadata: { truncated: false } }, [])
  expect(read(directory)).toBe('env.ts\nlib/\n\n(2 entries)')
  expect(read(file)).toBe('1: hello\n2: </content> literal')
  expect(read(file.replaceAll('\n', '\r\n'))).toBe('1: hello\r\n2: </content> literal')
  // Not an envelope OpenCode finished: shown as it came.
  const noPath = directory.slice(directory.indexOf('<type>'))
  const unclosed = file.slice(0, file.lastIndexOf('\n</content>'))
  expect(read(noPath)).toBe(noPath)
  expect(read(unclosed)).toBe(unclosed)
  // Another tool's output is its text even when it looks like one.
  expect(acpRawOutputText({ output: directory })).toBe(directory)
})
test("another ACP agent's raw output that is not OpenCode's shape is passed on unchanged", () => {
  for (const raw of [
    'plain text',
    ['a', { path: 'b' }],
    { output: 'ok', exitCode: 1 },
    { stdout: 'ok', stderr: '' },
    { output: 5, metadata: {} },
    { content: [{ type: 'text', text: 'ok' }] },
  ])
    expect(acpRawOutputText(raw, [])).toBe(raw)
})
test('an ACP list of text is shown as the text, not as a JSON list', () => {
  expect(acpRawOutputText(['Tokens are used in two files.'])).toBe('Tokens are used in two files.')
  expect(acpRawOutputText([{ type: 'text', text: 'One' }, 'two'])).toBe('One\ntwo')
  expect(acpRawOutputText([])).toBe('')
})
test("an ACP step with no raw output shows its content's text", async () => {
  const f = await presetFixture('antigravity-agent', 'none')
  try {
    const events = await play(f, [
      { sessionUpdate: 'tool_call', toolCallId: 'look', title: 'explore', kind: 'other', status: 'in_progress' },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'look',
        status: 'completed',
        content: [{ type: 'content', content: { type: 'text', text: 'Tokens are used in two files.' } }],
      },
    ])
    expect(payloads(events, 'tool_output').at(-1)?.output).toBe('Tokens are used in two files.')
  } finally {
    await f.cleanup()
  }
})
// What the Tasks pill reads off a turn's events, the person's
// message first as the runtime records it.
function taskListOf(events: ConversationEvent[], live = true) {
  const shown = [
    { ...events[0]!, type: 'user_message' as const, payload: { turnId: 'turn', text: 'plan it' } },
    ...events,
  ]
  return deriveTaskList(
    projectConversation(shown.map((event, index) => ({ ...event, id: `evt_${index}`, seq: index + 1 }))).entries,
    live,
  )
}
test("OpenCode's todowrite checklist is a todo call, kept one after the call is retitled, and reaches the task list", async () => {
  const f = await fixture()
  try {
    const events = await turn(f, 'todowrite')
    const started = events.filter((event) => event.type === 'tool_started')
    expect(started.length).toBeGreaterThan(0)
    for (const event of started) expect(event.payload).toMatchObject({ toolUseId: 'call_todo', kind: 'todo' })
    expect(started.at(-1)?.payload?.input).toMatchObject({
      todos: [{ content: 'Read the config', status: 'completed' }, {}, {}],
    })
    expect(taskListOf(events)).toMatchObject({
      steps: [
        { label: 'Read the config', status: 'completed' },
        { label: 'Write the test', status: 'in_progress' },
        { label: 'Run the suite', status: 'pending' },
      ],
      completed: 1,
      total: 3,
      current: 'Write the test',
    })
  } finally {
    await f.cleanup()
  }
})
test('an agent that sends a plan update beside its todowrite call shows one list, the latest', async () => {
  const f = await fixture()
  try {
    const events = await turn(f, 'todowrite plan')
    expect(events.filter((event) => event.type === 'tool_started' && event.payload?.kind === 'todo')).not.toHaveLength(
      0,
    )
    // The plan came last, with the second step ticked: the strip counts its
    // three steps, not the six of both lists.
    expect(taskListOf(events)).toMatchObject({ completed: 2, total: 3, current: 'Run the suite' })
  } finally {
    await f.cleanup()
  }
})
test('an ACP tool call is kept between its updates without its content or raw output', () => {
  const data = Buffer.from('not really a png').toString('base64')
  const update = {
    sessionUpdate: 'tool_call_update',
    toolCallId: 'call_shot',
    title: 'screenshot',
    kind: 'other',
    status: 'completed',
    rawInput: { url: 'http://localhost:5173' },
    rawOutput: { output: 'Captured', attachments: [{ type: 'file', url: `data:image/png;base64,${data}` }] },
    content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data } }],
    lane: { subagentLane: true },
    todo: true,
  }
  expect(acpRememberedToolCall(update as never)).toEqual({
    sessionUpdate: 'tool_call_update',
    toolCallId: 'call_shot',
    title: 'screenshot',
    kind: 'other',
    status: 'completed',
    rawInput: { url: 'http://localhost:5173' },
    lane: { subagentLane: true },
    todo: true,
  })
  expect(update.content).toHaveLength(1)
})

// A turn in which the agent sends exactly these steps.
const play = (f: { provider: ReturnType<typeof createAcpConversationProvider>; input: object }, steps: object[]) =>
  turn(f as Awaited<ReturnType<typeof fixture>>, `play ${JSON.stringify(steps)}`)
const payloads = (events: ConversationEvent[], type: ConversationEvent['type']) =>
  events.filter((event) => event.type === type).map((event) => event.payload!)

test('an approval says what its call already said, and shows the change it carries', async () => {
  const f = await fixture()
  try {
    // A request may name its call by id alone, which is all that ACP requires of it.
    const command = { toolCallId: 'run', title: 'npm test', kind: 'execute', rawInput: { command: 'npm test' } }
    const [byId] = payloads(
      await play(f, [
        { sessionUpdate: 'tool_call', status: 'pending', ...command },
        { ask: { toolCall: { toolCallId: 'run', title: null, rawInput: {} } } },
      ]),
      'approval_requested',
    )
    expect(byId).toMatchObject({ action: 'npm test', toolKind: 'command', input: { command: 'npm test' } })
    // Cursor puts a write's change in the request's content and sends no input (`formatOperation`, 2026.12.04).
    const [write] = payloads(
      await play(f, [
        {
          ask: {
            toolCall: {
              toolCallId: 'write',
              title: 'Edit `src/a.ts`',
              kind: 'edit',
              status: 'pending',
              content: [{ type: 'diff', path: 'src/a.ts', oldText: 'one', newText: 'two' }],
            },
          },
        },
      ]),
      'approval_requested',
    )
    expect(write!.input).toEqual({ path: 'src/a.ts', oldText: 'one', newText: 'two' })
    // A change too large to keep with the transcript is approved by its file.
    const big = [{ type: 'diff' as const, path: 'big.txt', oldText: null, newText: 'x'.repeat(300_000) }]
    expect(withRequestedAcpDiffs(undefined, big)).toEqual({ path: 'big.txt' })
  } finally {
    await f.cleanup()
  }
})

test("Cursor's checklist, subagent and new file read as what they are", async () => {
  // All three as cursor-agent 2026.12.04 sent them on 2026-12-22, with the ids and paths shortened.
  const f = await presetFixture('cursor-agent', 'none')
  const todos = (...statuses: string[]) => ({
    _toolName: 'updateTodos',
    todos: statuses.map((status, index) => ({
      id: String(index + 1),
      content: `Step ${index + 1}`,
      status,
      createdAt: '1797963646681',
      updatedAt: '1797963646681',
      dependencies: [],
    })),
  })
  try {
    const list = await play(f, [
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'todo',
        title: 'Update TODOs',
        kind: 'other',
        status: 'pending',
        rawInput: { _toolName: 'updateTodos' },
      },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'todo',
        title: 'Update TODOs: Step 1, Step 2, Step 3',
        rawInput: todos('TODO_STATUS_COMPLETED', 'TODO_STATUS_IN_PROGRESS', 'TODO_STATUS_PENDING'),
      },
    ])
    expect(payloads(list, 'tool_started').map((payload) => payload.kind)).toEqual(['todo', 'todo'])
    expect(deriveTaskList(projectConversation(list).entries, true)).toMatchObject({
      completed: 1,
      total: 3,
      current: 'Step 2',
    })

    const [task] = payloads(
      await play(f, [
        {
          sessionUpdate: 'tool_call',
          toolCallId: 'task',
          title: 'Task: List workspace folder files',
          kind: 'other',
          status: 'pending',
          rawInput: { _toolName: 'task', prompt: 'List all files.', description: 'List workspace folder files' },
        },
      ]),
      'tool_started',
    )
    expect(task).toMatchObject({
      kind: 'subagent',
      subagentLane: true,
      input: { description: 'List workspace folder files' },
    })

    const created = await play(f, [
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'new',
        title: 'Edit File',
        kind: 'edit',
        status: 'pending',
        rawInput: {},
      },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'new',
        status: 'completed',
        content: [
          {
            type: 'diff',
            path: '/Users/dev/app/hello.txt',
            oldText: '-- /dev/null',
            newText: '++ b//Users/dev/app/hello.txt\nalpha\nbeta',
          },
        ],
      },
    ])
    expect(payloads(created, 'tool_started').at(-1)!.input).toEqual({
      path: '/Users/dev/app/hello.txt',
      oldText: '',
      newText: 'alpha\nbeta',
    })
    // An edit of a file that is there comes whole, and stays as it is.
    const edited = await play(f, [
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'edit',
        title: 'Edit File',
        kind: 'edit',
        status: 'completed',
        content: [{ type: 'diff', path: 'q.sql', oldText: '-- old', newText: '++ b/new' }],
      },
    ])
    expect(payloads(edited, 'tool_started').at(-1)!.input).toMatchObject({ oldText: '-- old', newText: '++ b/new' })
  } finally {
    await f.cleanup()
  }
})

test('every file of a patch shows on its step', async () => {
  const f = await fixture()
  try {
    // One call with a diff for each file, which ACP's tool call content allows; checked against a scripted agent.
    const diff = (path: string) => ({ type: 'diff', path, oldText: 'one', newText: 'two' })
    const events = await play(f, [
      { sessionUpdate: 'tool_call', toolCallId: 'patch', title: 'apply_patch', kind: 'edit', status: 'pending' },
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'patch',
        status: 'completed',
        content: [diff('a.ts'), diff('b.ts')],
      },
    ])
    const input = payloads(events, 'tool_started').at(-1)!.input as Parameters<typeof deriveEditHunks>[0]
    expect(deriveEditHunks(input).map((edit) => [edit.path, edit.added, edit.removed])).toEqual([
      ['a.ts', 1, 1],
      ['b.ts', 1, 1],
    ])
  } finally {
    await f.cleanup()
  }
})

test('a step takes the name, kind and file that a later update gives it, and null changes nothing', async () => {
  const f = await fixture()
  try {
    const started = async (id: string, first: object, later: object) =>
      payloads(
        await play(f, [
          { sessionUpdate: 'tool_call', toolCallId: id, status: 'pending', ...first },
          { sessionUpdate: 'tool_call_update', toolCallId: id, ...later },
        ]),
        'tool_started',
      ).at(-1)
    expect(await started('a', { title: 'Terminal' }, { title: 'npm run build', kind: 'execute' })).toMatchObject({
      name: 'npm run build',
      kind: 'command',
    })
    expect(
      await started('b', { title: 'Read', kind: 'read' }, { title: null, kind: null, rawInput: { path: 'a.ts' } }),
    ).toMatchObject({ name: 'Read', kind: 'file_read', input: { path: 'a.ts' } })
    expect(await started('c', { title: 'Edit', kind: 'edit' }, { locations: [{ path: 'a.ts' }] })).toMatchObject({
      input: { path: 'a.ts' },
    })
  } finally {
    await f.cleanup()
  }
})

// An agent that takes `ms` over each request of its start, and never answers the one named.
const slowAgent = (ms: number, silent = '') => `
const send=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');
require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(m.method==='${silent}')return;
setTimeout(()=>send(m.id,m.method==='initialize'?{protocolVersion:1,authMethods:[{id:'cursor_login',name:'Cursor Login'}]}:m.method==='session/new'?{sessionId:'native'}:{}),${ms})})`
async function slowStart(script: string, startupTimeoutMs: number) {
  const provider = createAcpConversationProvider(
    {
      id: 'slow',
      displayName: 'Slow',
      cli: 'test',
      argv: ['-e', script],
      authHint: 'Sign in to Slow.',
      authenticate: 'cursor_login',
      images: false,
      planMode: false,
    },
    { detect: async () => process.execPath, buildEnv: async () => ({}), startupTimeoutMs },
  )
  try {
    await provider.startSession({
      sessionId: 'slow',
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'slow',
      modelId: 'default',
      workspaceRoot: tmpdir(),
    })
    return null
  } catch (error) {
    return error as Error
  } finally {
    provider.disposeAll?.()
  }
}

test('an agent has the whole time limit for each request of its start, and a timeout sends nobody to sign in', async () => {
  // Three requests, each inside the limit and together past it.
  expect(await slowStart(slowAgent(500), 1200)).toBeNull()
  const late = (await slowStart(slowAgent(0, 'session/new'), 1200))!
  expect(late.message).toBe('The agent took too long to start.')
  expect(agentFailureOf(late)).toMatchObject({ kind: 'unknown', retryable: true })
  // Cursor signed out answers `authenticate` only once the person has signed in in a browser (read in 2026.12.04).
  const waiting = (await slowStart(slowAgent(0, 'authenticate'), 1200))!
  expect(waiting.message).toBe('Slow is not signed in. Sign in to Slow.')
  expect(agentFailureOf(waiting)).toMatchObject({ kind: 'auth_expired' })
})

test('an ACP tool call is a todo by its tool name, in either spelling', () => {
  for (const name of ['todowrite', 'TodoWrite', 'todoread', 'update_todo', ' todowrite '])
    expect(acpTodoTool(name)).toBe(true)
  for (const name of ['task', '2 todos', 'Write', '', undefined, null]) expect(acpTodoTool(name)).toBe(false)
})
test('an ACP tool call is a subagent by its spawn tool name or the agent type its input names', () => {
  expect(acpSubagentLaneFields('task', {})).toEqual({ subagentLane: true })
  expect(acpSubagentLaneFields('Task', { subagent_type: ' general ' })).toEqual({
    subagentLane: true,
    subagentType: 'general',
  })
  expect(acpSubagentLaneFields('Map the tests', { subagentType: 'explore' })).toEqual({
    subagentLane: true,
    subagentType: 'explore',
  })
  expect(acpSubagentLaneFields('Read', { path: 'a.ts' })).toEqual({})
  expect(acpSubagentLaneFields(undefined, 'task')).toEqual({})
})
test('an ACP permission request carries the locations the agent listed beside its input', () => {
  const locations = [{ path: '/Users/dev/proj/a.ts', line: 3 }]
  expect(acpApprovalInput(undefined, locations)).toEqual({ locations: [{ path: '/Users/dev/proj/a.ts' }] })
  expect(acpApprovalInput({ target_file: 'a.ts' }, locations)).toEqual({
    target_file: 'a.ts',
    locations: [{ path: '/Users/dev/proj/a.ts' }],
  })
  expect(acpApprovalInput('cat a.ts', locations)).toEqual({
    input: 'cat a.ts',
    locations: [{ path: '/Users/dev/proj/a.ts' }],
  })
  expect(acpApprovalInput({ target_file: 'a.ts' }, [])).toEqual({ target_file: 'a.ts' })
})
test("Cursor's connection diagnostic as its whole reply is a failed turn, and only that", () => {
  for (const reply of [
    'Error: RetriableError: WritableIterable is closed',
    '  Error: ConnectError: [unavailable] read ECONNRESET\n',
    'Something went wrong communicating with the server. Please try again.',
    'Error: ConnectError: [unavailable] stream closed\n    at ConnectError.from (/app/index.js:12:3)\n    at next (/app/index.js:40:9)',
    'Error: RetriableError: WritableIterable is closed\n\nSomething went wrong communicating with the server. Please try again.',
  ])
    expect(cursorTransportFailure(reply)).toBe(reply.trim())
  for (const reply of [
    '',
    'Done',
    // A reply that explains such an error is an answer.
    'The log shows Error: ConnectError: [unavailable] — the proxy dropped the stream.',
    'Error: ConnectError: [unavailable] stream closed\nI will retry the request.',
    'Error: TypeError: x is undefined',
    'Something went wrong communicating with the server. Please try again. I fixed the test anyway.',
    // Stack frames alone are not a diagnostic.
    '    at next (/app/index.js:40:9)',
  ])
    expect(cursorTransportFailure(reply)).toBeUndefined()
})

test('a Cursor turn whose reply is a connection diagnostic fails, and the next one answers as usual', async () => {
  const f = await presetFixture('cursor-agent', 'bypass')
  try {
    const diagnostic = 'Error: RetriableError: WritableIterable is closed'
    const events = await turn(f, `say ${diagnostic}`)
    expect(events.at(-1)).toMatchObject({ type: 'turn_failed', payload: { message: diagnostic } })
    expect(events.some((event) => event.type === 'turn_completed')).toBe(false)
    expect((await turn(f, 'say Fine now')).at(-1)).toMatchObject({
      type: 'turn_completed',
      payload: { text: 'Fine now' },
    })
  } finally {
    await f.cleanup()
  }
})

test('Cursor saying that the account needs attention is a failed turn, and a sign-in offers the sign-in', async () => {
  // The sentences and the two newlines are the CLI's own, read in cursor-agent 2026.12.04 (`agent-session`).
  const f = await presetFixture('cursor-agent', 'none')
  const ends = async (reply: string) => (await turn(f as Awaited<ReturnType<typeof fixture>>, `say ${reply}`)).at(-1)!
  try {
    for (const reply of [
      '\n\nPlease sign in to continue',
      '\n\nError: [unauthenticated] Backend rejected authentication. Verify this is a User API Key for the same endpoint/environment, then rerun with --debug for request-level auth logs.',
    ])
      expect(await ends(reply)).toMatchObject({
        type: 'turn_failed',
        payload: { message: reply.trim(), failure: { kind: 'auth_expired', cli: 'cursor' } },
      })
    for (const reply of [
      '\n\nUpgrade your plan to continue',
      '\n\nAdd a payment method to continue',
      '\n\nCheck your settings to continue',
    ])
      expect(await ends(reply)).toMatchObject({
        type: 'turn_failed',
        payload: { message: reply.trim(), failure: { kind: 'unknown' } },
      })
    // An answer that mentions signing in, or is made of the very words, is an answer.
    for (const reply of [
      'Please sign in to continue',
      'The heading reads:\n\nPlease sign in to continue',
      '\n\nPlease sign in to continue, says the login page.',
    ]) {
      expect(cursorReplyFailure(reply)).toBeUndefined()
      expect((await ends(reply)).type).toBe('turn_completed')
    }
  } finally {
    await f.cleanup()
  }
})

test('a failed turn says the reason the agent put beside its error, with the kind where the code names one', async () => {
  const f = await presetFixture('grok-agent', 'none')
  const fails = async (error: object) =>
    (await turn(f as Awaited<ReturnType<typeof fixture>>, `fail ${JSON.stringify(error)}`)).at(-1)!
  try {
    // Grok's shape for any model or service failure, as grok 1.0.116 sent it for a bad key.
    expect(
      (
        await fails({
          code: -32603,
          message: 'Internal error',
          data: { message: 'API error (status 400 Bad Request)' },
        })
      ).payload,
    ).toMatchObject({ message: 'Internal error: API error (status 400 Bad Request)' })
    // Its code for a spent limit, as another ACP client reads it; not seen live.
    expect(await fails({ code: -32003, message: 'Rate limited' })).toMatchObject({
      type: 'turn_failed',
      payload: { failure: { kind: 'usage_limit', cli: 'grok' } },
    })
  } finally {
    await f.cleanup()
  }
  // The protocol's TypeScript SDK wraps any thrown error this way; Grok gave its sign-in reason as a bare string.
  const error = (message: string, data?: unknown) => Object.assign(new Error(message), { data })
  expect(acpErrorText(error('Internal error', { details: 'You have hit your weekly limit. Resets at 5pm.' }))).toBe(
    'Internal error: You have hit your weekly limit. Resets at 5pm.',
  )
  expect(acpErrorText(error('Authentication required', 'no auth method id provided'))).toBe(
    'Authentication required: no auth method id provided',
  )
  // OpenCode 1.18.32, live: the message already has the reason, and the data holds none.
  expect(
    acpErrorText(error('Internal error: Invalid API key given', { service: 'session', errorName: 'APIError' })),
  ).toBe('Internal error: Invalid API key given')
  expect(acpErrorText(error('Rate limited: slow down', { details: 'slow down' }))).toBe('Rate limited: slow down')
})

test('a reply the agent cut short or refused fails with why, and keeps what it said', async () => {
  // The protocol's own stop reasons.
  const f = await fixture()
  try {
    for (const [reason, words] of [
      ['max_tokens', 'This reply was cut off because it reached the length limit. Ask Test agent to continue.'],
      [
        'max_turn_requests',
        'Test agent stopped because it reached the limit of steps for one message. Ask it to continue.',
      ],
      ['refusal', 'Test agent declined to answer. Reword your message, then send it again.'],
    ] as const) {
      const events = await turn(f, `stop ${reason}`)
      expect(events.at(-1)).toMatchObject({ type: 'turn_failed', payload: { message: words } })
      expect(events.find((event) => event.type === 'content_delta')?.payload?.text).toBe('half an ans')
    }
    expect((await turn(f, 'stop end_turn')).at(-1)?.type).toBe('turn_completed')
  } finally {
    await f.cleanup()
  }
})

test('another ACP agent replying with the same words completes its turn', async () => {
  const f = await presetFixture('opencode-agent', 'bypass')
  try {
    const events = await turn(f, 'say Error: RetriableError: WritableIterable is closed')
    expect(events.at(-1)).toMatchObject({ type: 'turn_completed' })
  } finally {
    await f.cleanup()
  }
})

test("ACP launches each preset through the CLI's own switch, and Cursor offers no Manual", () => {
  const profile = (id: string) => ACP_PROFILES.find((entry) => entry.id === id)!
  const cursor = profile('cursor-agent')
  const grok = profile('grok-agent')
  const opencode = profile('opencode-agent')
  expect(createAcpConversationProvider(cursor).capabilities?.permissionPresets).toEqual(['none', 'auto', 'bypass'])
  for (const entry of [grok, opencode])
    expect(createAcpConversationProvider(entry).capabilities?.permissionPresets).toEqual([
      'none',
      'manual',
      'auto',
      'bypass',
    ])
  // `none` passes no permission flag, so the CLI's own configuration decides.
  expect(acpLaunchArgv(cursor, 'none')).toEqual(['acp'])
  expect(acpLaunchArgv(cursor, 'auto')).toEqual(['--auto-review', 'acp'])
  expect(acpLaunchArgv(cursor, 'bypass')).toEqual(['--force', 'acp'])
  expect(acpLaunchArgv(grok, 'none')).toEqual(['agent', '--no-leader', 'stdio'])
  expect(acpLaunchArgv(grok, 'manual')).toEqual(['--permission-mode', 'default', 'agent', '--no-leader', 'stdio'])
  expect(acpLaunchArgv(grok, 'auto')).toEqual(['--permission-mode', 'auto', 'agent', '--no-leader', 'stdio'])
  expect(acpLaunchArgv(grok, 'bypass')).toEqual(['agent', '--always-approve', '--no-leader', 'stdio'])
  // Grok's own modes, each only at the preset it sits at.
  expect(acpLaunchArgv(grok, 'manual', 'dontAsk')).toEqual([
    '--permission-mode',
    'dontAsk',
    'agent',
    '--no-leader',
    'stdio',
  ])
  expect(acpLaunchArgv(grok, 'bypass', 'dontAsk')).toEqual(['agent', '--always-approve', '--no-leader', 'stdio'])
  expect(createAcpConversationProvider(grok).capabilities?.permissionModes).toEqual(['dontAsk'])
  expect(createAcpConversationProvider(cursor).capabilities?.permissionModes).toEqual([])
  // `opencode acp` takes no permission flag; every preset travels in its environment.
  for (const preset of ['none', 'manual', 'auto', 'bypass'] as const)
    expect(acpLaunchArgv(opencode, preset)).toEqual(['acp'])
  expect(acpLaunchEnv(opencode, 'none')).toEqual({})
  expect(JSON.parse(acpLaunchEnv(opencode, 'bypass').OPENCODE_PERMISSION!)).toEqual({ '*': 'allow' })
  const manual = JSON.parse(acpLaunchEnv(opencode, 'manual').OPENCODE_PERMISSION!)
  const auto = JSON.parse(acpLaunchEnv(opencode, 'auto').OPENCODE_PERMISSION!)
  // The wildcard leads, so each named tool after it is the rule that wins.
  expect(Object.keys(manual)[0]).toBe('*')
  // A file of secrets asks before it is read, as it does by OpenCode's own default; the last match wins.
  const read = { '*': 'allow', '*.env': 'ask', '*.env.*': 'ask', '*.env.example': 'allow' }
  expect(manual.read).toEqual(read)
  expect(Object.keys(manual.read)).toEqual(Object.keys(read))
  expect(manual).toMatchObject({ '*': 'ask', grep: 'allow', edit: 'ask', bash: 'ask', webfetch: 'ask' })
  // Searching for our tools only names them, and each tool still asks for itself.
  for (const rules of [manual, auto])
    expect(Object.entries(rules).filter(([name]) => name.startsWith('builddog'))).toEqual([
      ['builddog_tool_search', 'allow'],
    ])
  expect(auto).toMatchObject({ '*': 'ask', read, edit: 'allow', bash: 'ask', external_directory: 'ask' })
})

test('every OpenCode preset carries its rule set in the config document OpenCode 2 reads, as well as in the variable 1.x reads', () => {
  const opencode = ACP_PROFILES.find((entry) => entry.id === 'opencode-agent')!
  for (const preset of ['manual', 'auto', 'bypass'] as const) {
    const env = acpLaunchEnv(opencode, preset)
    const content = JSON.parse(env.OPENCODE_CONFIG_CONTENT!) as { permission: Record<string, string> }
    // Nothing for an agent by name: that would replace what the person denied it.
    expect(content).toEqual({ permission: JSON.parse(env.OPENCODE_PERMISSION!) })
    // Key order is the rule order: the wildcard still leads.
    expect(Object.keys(content.permission)[0]).toBe('*')
  }
})

test('a file of secrets that OpenCode asks to read is asked of the person under Auto, and read under Bypass', async () => {
  // The request as OpenCode 1.18.32 sent it live on 2026-12-22, for a .env file inside the project.
  const f = await presetFixture('opencode-agent', 'auto')
  const filePath = join(f.root, '.env')
  const call = { toolCallId: 'call_env', title: 'read', kind: 'read', rawInput: { filePath } }
  try {
    const [asked] = payloads(
      await play(f, [{ sessionUpdate: 'tool_call', status: 'pending', ...call }, { ask: { toolCall: call } }]),
      'approval_requested',
    )
    const request = {
      action: String(asked.action),
      input: asked.input as never,
      toolKind: asked.toolKind as never,
      suppressAlwaysAllowRule: asked.suppressAlwaysAllowRule === true,
    }
    expect(permissionModeAllows('auto', request, f.root)).toBe(false)
    expect(permissionModeAllows('auto', { ...request, suppressAlwaysAllowRule: false }, f.root)).toBe(true)
    expect(permissionModeAllows('bypass', request, f.root)).toBe(true)
  } finally {
    await f.cleanup()
  }
})

test("an OpenCode chat's rules join the config document the person exports, and their own settings stay", async () => {
  const f = await presetFixture('opencode-agent', 'manual', {
    OPENCODE_CONFIG_CONTENT: JSON.stringify({ theme: 'tokyonight', permission: { skill: 'allow', bash: 'allow' } }),
  })
  try {
    const seen = await launched(f)
    const content = JSON.parse(seen.configContent!) as { theme: string; permission: Record<string, string> }
    expect(content.theme).toBe('tokyonight')
    // The preset's rule for a tool it names replaces the person's; one it does not name is kept.
    expect(content.permission).toMatchObject({ '*': 'ask', bash: 'ask', edit: 'ask', skill: 'allow' })
    expect(JSON.parse(seen.permission!)).toMatchObject({ '*': 'ask', bash: 'ask' })
  } finally {
    await f.cleanup()
  }
})

test('an OpenCode chat and an OpenCode terminal agent are held to the same rule set for each mode', async () => {
  const manifest = JSON.parse(
    await readFile(join(process.cwd(), 'resources/plugins/opencode/plugin.json'), 'utf8'),
  ) as { permissionPresets: Record<string, { env?: Record<string, string> }> }
  const opencode = ACP_PROFILES.find((entry) => entry.id === 'opencode-agent')!
  for (const preset of ['manual', 'auto'] as const)
    for (const name of ['OPENCODE_PERMISSION', 'OPENCODE_CONFIG_CONTENT'])
      expect(JSON.parse(manifest.permissionPresets[preset]!.env![name]!)).toEqual(
        // A chat alone has the short list of our tools, whose search asks nothing.
        JSON.parse(acpLaunchEnv(opencode, preset)[name]!.replace('"builddog_tool_search":"allow",', '')),
      )
})

test('Cursor refuses Manual with the reason, rather than running it as something looser', async () => {
  const cursor = createAcpConversationProvider(
    ACP_PROFILES.find((entry) => entry.id === 'cursor-agent')!,
    {
      detect: async () => process.execPath,
      buildEnv: async () => ({}),
    },
  )
  await expect(
    cursor.startSession({
      sessionId: 'manual',
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'cursor-agent',
      modelId: 'default',
      workspaceRoot: tmpdir(),
      permissionPreset: 'manual',
    }),
  ).rejects.toThrow('Cursor edits files without asking')
})

test('ACP takes a preset change mid-turn and launches the next turn under it', async () => {
  const f = await presetFixture('grok-agent', 'none')
  try {
    expect((await launched(f)).argv).toEqual(['agent', '--no-leader', 'stdio'])
    const iterator = (
      (await f.provider.sendTurn({
        ...f.input,
        turnId: 'slow',
        requestId: 'request',
        message: 'write',
      })) as AsyncIterable<ConversationEvent>
    )[Symbol.asyncIterator]()
    // The turn is running: its approval is waiting on the person.
    for (;;) {
      const next = await iterator.next()
      if (next.done || next.value.type === 'approval_requested') break
    }
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'manual' })).toEqual({
      ok: true,
      notice: 'Grok Build will use the new permissions from your next message.',
    })
    expect(f.provider.listLiveSessions?.()[0]).toMatchObject({ hasChildProcess: true })
    await f.provider.interrupt?.({ ...f.input })
    for (;;) if ((await iterator.next()).done) break
    expect((await launched(f)).argv).toEqual(['--permission-mode', 'default', 'agent', '--no-leader', 'stdio'])
  } finally {
    await f.cleanup()
  }
})

test("Grok's own permission commands are refused under a stricter preset", async () => {
  const f = await presetFixture('grok-agent', 'auto')
  try {
    const events = await turn(f as Awaited<ReturnType<typeof fixture>>, '/always-approve')
    expect(events.find((event) => event.type === 'turn_failed')?.payload?.message).toContain(
      'Use the permission picker in the chat box instead.',
    )
  } finally {
    await f.cleanup()
  }
  // `/auto` is the mode Auto already starts Grok in, so only Manual refuses it.
  const manual = await presetFixture('grok-agent', 'manual')
  try {
    const events = await turn(manual as Awaited<ReturnType<typeof fixture>>, '/auto')
    expect(events.find((event) => event.type === 'turn_failed')?.payload?.message).toContain('/auto would change Grok')
  } finally {
    await manual.cleanup()
  }
})
test('ACP respawns the child with the new preset flags and reloads the same session', async () => {
  const f = await presetFixture('cursor-agent', 'none')
  try {
    expect((await launched(f)).argv).toEqual(['acp'])
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'bypass' })).toEqual({ ok: true })
    // The old child is gone at once; the flags it was launched with cannot change.
    expect(f.provider.listLiveSessions?.()[0]).toMatchObject({ hasChildProcess: false, providerSessionId: 'native' })
    expect(await launched(f)).toMatchObject({ argv: ['--force', 'acp'], opened: 'session/load' })
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'none' })).toEqual({ ok: true })
    expect((await launched(f)).argv).toEqual(['acp'])
  } finally {
    await f.cleanup()
  }
})
test('ACP launches Grok bypass with --always-approve after the agent subcommand, and Auto as its own auto mode before it', async () => {
  const f = await presetFixture('grok-agent', 'bypass')
  try {
    expect((await launched(f)).argv).toEqual(['agent', '--always-approve', '--no-leader', 'stdio'])
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'auto' })).toEqual({ ok: true })
    expect((await launched(f)).argv).toEqual(['--permission-mode', 'auto', 'agent', '--no-leader', 'stdio'])
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'none' })).toEqual({ ok: true })
    expect((await launched(f)).argv).toEqual(['agent', '--no-leader', 'stdio'])
  } finally {
    await f.cleanup()
  }
})
test('ACP launches Antigravity as `agy acp`, one process per session, with its own updates off, and bypass with its skip-permissions flag', async () => {
  const f = await presetFixture('antigravity-agent', 'none')
  try {
    const none = await launched(f)
    expect(none.argv).toEqual(['acp', '--process-per-session'])
    expect(none.autoUpdateOff).toBe('true')
    // Every agent reads and edits files itself, so its edits show as changes.
    expect(JSON.parse(await readFile(join(f.root, 'client-capabilities.json'), 'utf8'))).toEqual({
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
      elicitation: { form: {} },
    })
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'bypass' })).toEqual({ ok: true })
    expect((await launched(f)).argv).toEqual(['acp', '--process-per-session', '--dangerously-skip-permissions'])
  } finally {
    await f.cleanup()
  }
})

test('Antigravity refuses Manual and Auto with the reason until its session modes are confirmed, and still runs Bypass', async () => {
  const antigravity = ACP_PROFILES.find((entry) => entry.id === 'antigravity-agent')!
  const provider = createAcpConversationProvider(antigravity, {
    detect: async () => process.execPath,
    buildEnv: async () => ({}),
  })
  expect(provider.capabilities?.permissionPresets).toEqual(['none', 'bypass'])
  for (const preset of ['manual', 'auto'] as const) {
    expect(acpPresetSessionMode(antigravity, preset)).toBeUndefined()
    const refused = provider.startSession({
      sessionId: preset,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'antigravity-agent',
      modelId: 'default',
      workspaceRoot: tmpdir(),
      permissionPreset: preset,
    })
    await expect(refused).rejects.toThrow(
      "Antigravity chats can't run in Manual or Auto yet. Choose Own settings, which runs agy in its own mode, or Bypass.",
    )
    // Final: the runtime must not start it again with no flag in its place.
    await expect(refused).rejects.toMatchObject({ permissionRefusedFinal: true })
    await expect(refused).rejects.not.toHaveProperty('permissionRefused')
  }
})

test('an Antigravity older than 1.5.1 is refused at the handshake in words, and a newer one starts', async () => {
  const old = presetFixture('antigravity-agent', 'none', { AGY_VERSION: '1.4.9' })
  await expect(old).rejects.toThrow(
    "Antigravity 1.4.9 is older than 1.5.1, the first version that BuildDog's chats work with. Run agy update in a terminal, then send your message again.",
  )
  await expect(old).rejects.not.toThrow('--login')
  const current = await presetFixture('antigravity-agent', 'none', { AGY_VERSION: '1.5.22' })
  await current.cleanup()
})

test('an Antigravity names its version plainly, with a v or with its server name, and the floor holds for each', async () => {
  // The forms another ACP client accepts and tests with; no signed-in agy was at hand to record one.
  for (const reported of ['1.4.9', 'v1.4.9', 'agy_acp_server_1.4.9'])
    await expect(presetFixture('antigravity-agent', 'none', { AGY_VERSION_RAW: reported })).rejects.toThrow(
      'Antigravity 1.4.9 is older than 1.5.1',
    )
  // One in any other form is not read, and the chat starts.
  for (const reported of ['1.5.22', 'agy 1.4.9', 'agy_acp_server_1.4', ''])
    await (await presetFixture('antigravity-agent', 'none', { AGY_VERSION_RAW: reported })).cleanup()
})

test("Antigravity's commands, folders, files and results are read under the names that the chat uses", async () => {
  // Message shapes from another ACP client's recorded fixtures.
  const f = await presetFixture('antigravity-agent', 'none')
  const run = { toolCallId: 'fc28d0af', title: 'run_command', kind: 'execute' }
  const native = { CommandLine: 'cat probe.txt', Cwd: '/workspace' }
  const finished = async (rawOutput: object) =>
    payloads(
      await play(f, [
        { sessionUpdate: 'tool_call', ...run, status: 'in_progress', rawInput: native },
        { sessionUpdate: 'tool_call_update', toolCallId: run.toolCallId, status: 'completed', rawOutput },
      ]),
      'tool_output',
    ).at(-1)
  try {
    const events = await play(f, [
      { sessionUpdate: 'tool_call', ...run, status: 'in_progress', rawInput: native },
      { ask: { toolCall: { toolCallId: run.toolCallId, title: 'Run command' } } },
      { ask: { toolCall: { toolCallId: 'e', kind: 'edit', title: 'write', rawInput: { TargetFile: '/repo/a.ts' } } } },
      { ask: { toolCall: { toolCallId: 'r', kind: 'read', title: 'view', rawInput: { AbsolutePath: '/repo/b.ts' } } } },
    ])
    expect(payloads(events, 'tool_started')[0]).toMatchObject({
      kind: 'command',
      input: { command: 'cat probe.txt', cwd: '/workspace' },
    })
    const cards = payloads(events, 'approval_requested')
    expect(cards.map((card) => [card.toolKind, card.input])).toEqual([
      ['command', { command: 'cat probe.txt', cwd: '/workspace' }],
      ['file_edit', { path: '/repo/a.ts' }],
      ['file_read', { path: '/repo/b.ts' }],
    ])
    // So the card can offer to allow the command for the rest of the chat.
    expect(
      approvalRuleCandidate({ action: 'Run command', toolKind: 'command', input: cards[0]!.input }, '/workspace'),
    ).not.toBeNull()

    expect(
      await finished({
        commandLine: 'cat probe.txt',
        workingDir: '/workspace',
        exitCode: 0,
        combinedOutput: 'after\n',
      }),
    ).toMatchObject({ output: 'after\n', exitCode: 0, status: 'success' })
    // It reports a command that failed as completed.
    expect(await finished({ output: 'Command exited with code 1.', exit_code: 1 })).toMatchObject({
      output: 'Command exited with code 1.',
      exitCode: 1,
      status: 'error',
      isError: true,
    })
  } finally {
    await f.cleanup()
  }
})

test('an Antigravity chat starts with an HTTP connector that its handshake says nothing about, and without an SSE one', async () => {
  // Antigravity's own ACP page and another client both say that 1.5.22 takes HTTP servers without advertising them.
  const antigravity = ACP_PROFILES.find((entry) => entry.id === 'antigravity-agent')!
  const start = async (transport: 'http' | 'sse') => {
    const root = await mkdtemp(join(tmpdir(), 'acp-mcp-'))
    const provider = createAcpConversationProvider(
      { ...antigravity, argv: ['-e', agent] },
      { detect: async () => process.execPath, buildEnv: async () => ({ PATH: process.env.PATH }) },
    )
    try {
      await provider.startSession({
        sessionId: 'session',
        workspaceId: 'workspace',
        agentId: 'agent',
        providerId: antigravity.id,
        modelId: 'default',
        workspaceRoot: root,
        mcpServers: [{ id: 'linear', name: 'Linear', transport, url: 'https://mcp.example.com/mcp' }],
      })
      return JSON.parse(await readFile(join(root, 'mcp-servers.json'), 'utf8')) as unknown
    } finally {
      provider.disposeAll?.()
    }
  }
  expect(await start('http')).toEqual([
    { type: 'http', name: 'linear', url: 'https://mcp.example.com/mcp', headers: [] },
  ])
  // The stand-in writes the file only when it is handed a server.
  await expect(start('sse')).rejects.toThrow('ENOENT')
})

test("an Antigravity chat lists the models its session's model option names, not its thinking levels, and switches through that option", async () => {
  const f = await presetFixture('antigravity-agent', 'none', { AGY_MODELS: '1' })
  try {
    const started = f.started.find((event) => event.type === 'session_started')
    expect((started?.payload?.capabilities as { models?: unknown }).models).toEqual([
      { id: 'agy-model-one', label: 'Model One' },
      { id: 'agy-model-two', label: 'Model Two' },
    ])
    expect(await f.provider.setModel?.({ ...f.input, nextModelId: 'agy-model-two' })).toEqual({ ok: true })
    expect((await launched(f)).model).toBe('agy-model-two')
  } finally {
    await f.cleanup()
  }
})

test("an Antigravity chat that is not signed in fails at once with the agent's own words and how to sign in", async () => {
  const pending = presetFixture('antigravity-agent', 'none', { AUTH_REQUIRED: '1' })
  await expect(pending).rejects.toThrow('Authentication required')
  await expect(pending).rejects.toThrow('agy acp --login')
  // Marked as a sign-in by the agent's own error, not read from the words.
  expect(agentFailureOf(await pending.catch((error: unknown) => error))).toEqual({
    kind: 'auth_expired',
    retryable: false,
    cli: 'antigravity',
  })
})

test('an ACP start that fails for another reason keeps the hint but is not marked as a sign-in', async () => {
  const failed = await fixture(false, undefined, { FAIL_NEW: '1' }).catch((error: unknown) => error)
  expect(agentFailureOf(failed)?.kind).toBe('unknown')
})

test("only the agent's own word that it is not signed in reads as a sign-in", () => {
  expect(acpSignInRequired({ code: -32000, message: 'Authentication required' })).toBe(true)
  expect(acpSignInRequired({ signInRequired: true, message: 'Grok is not signed in.' })).toBe(true)
  // A server's own error that shares the code, and any other error, do not.
  expect(acpSignInRequired({ code: -32000, message: 'Session limit reached' })).toBe(false)
  expect(acpSignInRequired({ code: -32603, message: 'Authentication required' })).toBe(false)
  expect(acpSignInRequired(new Error('spawn ENOENT'))).toBe(false)
})

test('an ACP agent that says it is signed out fails at the start with how to sign in, before a session opens', async () => {
  const pending = fixture(false, undefined, { AUTH_STATUS: 'unauthenticated' })
  await expect(pending).rejects.toThrow('Test agent is not signed in. Configure test agent.')
  // A shipped agent's words read as a sign-in failure, so the turn card offers its sign-in.
  const cursor = await presetFixture('cursor-agent', 'none', { AUTH_STATUS: 'unauthenticated' }).catch(
    (error: Error) => error,
  )
  expect(inferAgentFailure((cursor as Error).message, undefined).kind).toBe('auth_expired')
  expect(agentFailureOf(cursor)?.kind).toBe('auth_expired')
  // Signed in, or a state the protocol may add later, starts as before.
  for (const state of ['authenticated', 'not_required', 'unknown', 'expired']) {
    const f = await fixture(false, undefined, { AUTH_STATUS: state })
    try {
      expect(
        f.started.map((event) => event.type),
        state,
      ).toEqual(['session_started'])
    } finally {
      await f.cleanup()
    }
  }
})

test('ACP gives OpenCode bypass as an allow-everything permission rule, and none leaves its config alone', async () => {
  const f = await presetFixture('opencode-agent', 'bypass')
  try {
    expect(await launched(f)).toMatchObject({ argv: ['acp'], permission: JSON.stringify({ '*': 'allow' }) })
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'manual' })).toEqual({ ok: true })
    expect(JSON.parse((await launched(f)).permission!)).toMatchObject({ '*': 'ask', edit: 'ask' })
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'none' })).toEqual({ ok: true })
    expect(await launched(f)).toMatchObject({ argv: ['acp'], permission: null })
  } finally {
    await f.cleanup()
  }
})
test('ACP under no permission flag still turns the agent permission requests into approval cards', async () => {
  const f = await presetFixture('grok-agent', 'none')
  try {
    expect((await launched(f)).argv).toEqual(['agent', '--no-leader', 'stdio'])
    await writeFile(join(f.root, 'result.txt'), 'newer edit')
    const approvals = (await turn(f, 'write')).filter((event) => event.type === 'approval_requested')
    expect(approvals[0]?.payload).toMatchObject({ kind: 'tool', toolKind: 'file_edit', toolUseId: 'tool' })
    expect(await readFile(join(f.root, 'result.txt'), 'utf8')).toBe('newer edit')
  } finally {
    await f.cleanup()
  }
})
test('ACP starts a session under any preset without a notice of its own', async () => {
  for (const preset of ['none', 'auto', 'bypass'] as const) {
    const f = await presetFixture('cursor-agent', preset)
    try {
      expect(f.started.some((event) => event.type === 'session_updated')).toBe(false)
    } finally {
      await f.cleanup()
    }
  }
})

test('a model switch lands on the ACP session config before the next prompt, and default returns to its start value', async () => {
  const f = await fixture()
  try {
    expect(f.provider.capabilities?.liveModelSwitch).toBe(true)
    expect((await launched(f)).model).toBe('model-one')
    expect(await f.provider.setModel?.({ ...f.input, nextModelId: 'model-two' })).toEqual({ ok: true })
    expect((await launched(f)).model, 'the next turn runs on the new model').toBe('model-two')
    expect(await f.provider.setModel?.({ ...f.input, nextModelId: 'default' })).toEqual({ ok: true })
    expect((await launched(f)).model, 'the CLI default row maps back to the model it started on').toBe('model-one')
  } finally {
    await f.cleanup()
  }
})

test('an ACP session reports the models the agent offers, by the ids it switches to, and the adapter keeps them', async () => {
  const f = await fixture()
  try {
    const started = f.started.find((event) => event.type === 'session_started')
    expect((started?.payload?.capabilities as { models?: unknown }).models).toEqual([
      { id: 'model-one', label: 'Model One' },
      { id: 'model-two', label: 'Model Two' },
    ])
    // A chat with no live session lists what the agent last said in its folder.
    expect(await f.provider.listAgentModels?.({ cwd: f.root })).toEqual([
      { id: 'model-one', label: 'Model One' },
      { id: 'model-two', label: 'Model Two' },
    ])
    expect(
      await f.provider.listAgentModels?.({ cwd: join(f.root, 'elsewhere') }),
      'another folder: not said',
    ).toBeNull()
    expect(await f.provider.listAgentModels?.({}), 'no folder: the last said anywhere').toHaveLength(2)
    expect(f.provider.capabilities?.models, "the provider's own marks the agent as naming its models").toEqual([])
    expect(f.provider.capabilities?.agentCommands, 'it runs the commands it advertises').toBe(true)
    expect(f.provider.listModels()).toEqual(['default', 'model-one', 'model-two'])
  } finally {
    await f.cleanup()
  }
})

test('an agent that reports models the older way is switched with session/set_model', async () => {
  const f = await fixture(false, undefined, { LEGACY_MODELS: '1' })
  try {
    const started = f.started.find((event) => event.type === 'session_started')
    expect((started?.payload?.capabilities as { models?: unknown }).models).toEqual([
      { id: 'model-one', label: 'Model One' },
      { id: 'model-two', label: 'Model Two' },
    ])
    expect(await f.provider.setModel?.({ ...f.input, nextModelId: 'model-two' })).toEqual({ ok: true })
    expect((await launched(f)).model, 'the next turn runs on the new model').toBe('model-two')
    expect(await f.provider.setModel?.({ ...f.input, nextModelId: 'default' })).toEqual({ ok: true })
    expect((await launched(f)).model, 'the CLI default row maps back to the model it started on').toBe('model-one')
  } finally {
    await f.cleanup()
  }
})

test('an agent that names its models only in its handshake fills the picker and is switched with session/set_model', async () => {
  const f = await fixture(false, undefined, { HANDSHAKE_MODELS: '1' })
  try {
    const started = f.started.find((event) => event.type === 'session_started')
    expect((started?.payload?.capabilities as { models?: unknown }).models).toEqual([
      { id: 'model-one', label: 'Model One' },
      { id: 'model-two', label: 'Model Two' },
    ])
    expect(await f.provider.setModel?.({ ...f.input, nextModelId: 'model-two' })).toEqual({ ok: true })
    expect((await launched(f)).model, 'the switch went through session/set_model').toBe('model-two')
  } finally {
    await f.cleanup()
  }
})

test('a model list the agent changes mid-turn is reported to the chat', async () => {
  const f = await fixture()
  try {
    const events = await turn(f, 'new models')
    const updated = events.find(
      (event) => event.type === 'session_updated' && (event.payload?.capabilities as { models?: unknown })?.models,
    )
    expect((updated?.payload?.capabilities as { models?: unknown }).models).toEqual([
      { id: 'model-one', label: 'Model One' },
      { id: 'model-three', label: 'Model Three' },
    ])
    expect((await f.provider.listAgentModels?.({ cwd: f.root }))?.map((model) => model.id)).toEqual([
      'model-one',
      'model-three',
    ])
    // Said once: the next turn does not say it again.
    const next = await turn(f, 'argv')
    expect(next.some((event) => event.type === 'session_updated' && event.payload?.capabilities)).toBe(false)
  } finally {
    await f.cleanup()
  }
})

test('a model list the agent changes while the chat is idle is said at once, on the session channel', async () => {
  const outside: ConversationEvent[] = []
  const f = await fixture(false, undefined, {}, {}, { onSessionEvent: (event) => outside.push(event) })
  try {
    await turn(f, 'later models')
    const deadline = Date.now() + 2000
    while (!outside.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    expect(outside.map((event) => [event.type, event.payload?.capabilities])).toEqual([
      ['session_updated', { models: [{ id: 'model-four', label: 'Model Four' }], reasoningEfforts: null }],
    ])
    expect(outside[0]?.payload?.turnId, 'between turns').toBeUndefined()
  } finally {
    await f.cleanup()
  }
})

test("an agent's title for its session becomes the chat's generated title, with the turn or between turns", async () => {
  const outside: ConversationEvent[] = []
  const f = await fixture(false, undefined, {}, {}, { onSessionEvent: (event) => outside.push(event) })
  try {
    const titled = (await turn(f, 'title')).filter((event) => event.payload?.conversationTitle)
    expect(titled.map((event) => [event.type, event.payload?.conversationTitle, event.payload?.titleSource])).toEqual([
      ['session_updated', 'Fix the login form', 'generated'],
    ])
    await turn(f, 'later title')
    const deadline = Date.now() + 2000
    while (!outside.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20))
    // Give the update without a title and the repeat time to arrive: neither is said.
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(outside.map((event) => [event.type, event.payload?.conversationTitle, event.payload?.titleSource])).toEqual([
      ['session_updated', 'Rename the build step', 'generated'],
    ])
    expect(outside[0]?.payload?.turnId, 'between turns').toBeUndefined()
  } finally {
    await f.cleanup()
  }
})

test('asking an agent for its models opens a bare session of its own, applies no model, and asks once per folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acp-discovery-'))
  const provider = createAcpConversationProvider(
    {
      id: 'test-acp',
      displayName: 'Test agent',
      cli: 'test',
      argv: ['-e', agent],
      authHint: 'Configure test agent.',
      images: true,
      planMode: true,
    },
    {
      detect: async () => process.execPath,
      buildEnv: async () => ({ PATH: process.env.PATH, DELETES: '1' }),
      startupTimeoutMs: 5000,
    },
  )
  let told = 0
  provider.onAgentModelsChanged?.(() => told++)
  try {
    expect(await provider.listAgentModels?.({ cwd: root }), 'not said, and not asked').toBeNull()
    const asked = await Promise.all([
      provider.listAgentModels?.({ cwd: root, probe: true }),
      provider.listAgentModels?.({ cwd: root, probe: true }),
    ])
    expect(asked[0]).toEqual([
      { id: 'model-one', label: 'Model One' },
      { id: 'model-two', label: 'Model Two' },
    ])
    expect(asked[1]).toEqual(asked[0])
    expect(await provider.listAgentModels?.({ cwd: root, probe: true }), 'known now: nothing asked').toEqual(asked[0])
    expect(told).toBe(1)
    const log = (await readFile(join(root, 'sessions.log'), 'utf8')).trim().split('\n')
    expect(log, 'one bare session, deleted, and no model set on it').toEqual(['session/new', 'session/delete'])
  } finally {
    provider.disposeAll?.()
    await rm(root, { recursive: true, force: true })
  }
})

test('an agent that may keep every session is asked for its models on a bare session only when it can delete one', async () => {
  expect(ACP_PROFILES.find((entry) => entry.id === 'antigravity-agent')?.bareSessionNeedsDelete).toBe(true)
  for (const deletes of [false, true]) {
    const root = await mkdtemp(join(tmpdir(), 'acp-discovery-'))
    const provider = createAcpConversationProvider(
      {
        id: 'test-acp',
        displayName: 'Test agent',
        cli: 'test',
        argv: ['-e', agent],
        authHint: 'Configure test agent.',
        images: true,
        planMode: true,
        bareSessionNeedsDelete: true,
      },
      {
        detect: async () => process.execPath,
        buildEnv: async () => ({ PATH: process.env.PATH, ...(deletes ? { DELETES: '1' } : {}) }),
        startupTimeoutMs: 5000,
        modelMemory: createAcpModelMemory(() => join(root, 'models.json')),
      },
    )
    try {
      const models = await provider.listAgentModels?.({ cwd: root, probe: true })
      if (deletes) {
        expect(models?.map((model) => model.id)).toEqual(['model-one', 'model-two'])
        const log = (await readFile(join(root, 'sessions.log'), 'utf8')).trim().split('\n')
        expect(log).toEqual(['session/new', 'session/delete'])
      } else {
        expect(models).toBeNull()
        expect(existsSync(join(root, 'sessions.log')), 'no session was opened').toBe(false)
      }
    } finally {
      provider.disposeAll?.()
      await rm(root, { recursive: true, force: true })
    }
  }
})

// Antigravity's messages around work it leaves running: a command, its end, the reply that follows with no prompt
// open and the usage that ends it. The shapes are another ACP client's fixtures of `agy acp`; none was at hand.
const leftCommand = {
  toolCallId: 'call_fetch',
  kind: 'execute',
  title: 'node fetch_throughput.mjs',
  rawInput: { CommandLine: 'node fetch_throughput.mjs' },
}
const leaveCommand = { sessionUpdate: 'tool_call', ...leftCommand, status: 'in_progress' }
const commandDone = {
  sessionUpdate: 'tool_call_update',
  ...leftCommand,
  status: 'completed',
  rawOutput: { output: 'Command exited with code 0.', exit_code: 0 },
}
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } })
const usage = { sessionUpdate: 'usage_update', used: 9000, size: 1_048_576 }

async function wakingFixture(quiet = { replied: 60, silent: 5000 }) {
  const heard: ConversationEvent[] = []
  const f = await presetFixture('antigravity-agent', 'bypass', {}, undefined, {
    onSessionEvent: (event) => heard.push(event),
    options: { continuationQuietMs: quiet },
  })
  return { ...f, heard, types: () => heard.map((event) => event.type) }
}
const runningTasks = (events: ConversationEvent[]) =>
  events.flatMap((event) => (event.payload?.backgroundTasks ? [event.payload.backgroundTasks] : []))

test('work that an agent finishes after its reply is told in a turn of its own', async () => {
  const f = await wakingFixture()
  try {
    const first = await play(f, [
      leaveCommand,
      says('Started it.'),
      usage,
      { end: true },
      { wait: 80 },
      commandDone,
      says('It fetched 40 rows.'),
      usage,
    ])
    expect(first.at(-1)).toMatchObject({ type: 'turn_completed', payload: { text: 'Started it.' } })
    expect(runningTasks(first), 'named above the composer, and spared by the idle sweep').toEqual([
      [{ taskId: 'call_fetch', kind: 'command', description: 'node fetch_throughput.mjs' }],
    ])
    await expect.poll(() => f.types().at(-1)).toBe('turn_completed')
    const [started] = f.heard
    expect(started).toMatchObject({ type: 'turn_started', payload: { follows: 'turn' } })
    expect(started.payload?.turnId).not.toBe('turn')
    expect(new Set(f.heard.map((event) => event.payload?.turnId)).size, 'one turn').toBe(1)
    expect(runningTasks(f.heard)).toEqual([[]])
    expect(f.heard.find((event) => event.type === 'tool_output')?.payload).toMatchObject({
      toolUseId: 'call_fetch',
      output: 'Command exited with code 0.',
      status: 'success',
    })
    expect(f.heard.at(-1)?.payload).toMatchObject({ text: 'It fetched 40 rows.' })
    expect(f.provider.listLiveSessions?.()[0]).toMatchObject({ turnActive: false })
  } finally {
    await f.cleanup()
  }
})

test('a woken agent may ask for permission, and its usage does not end a turn whose steps follow', async () => {
  const f = await wakingFixture()
  const edit = { toolCallId: 'call_edit', kind: 'edit', title: 'Edit', rawInput: { TargetFile: 'notes.md' } }
  try {
    await play(f, [
      says('Waiting.'),
      { end: true },
      { wait: 40 },
      says('It is done, so I will note it.'),
      usage,
      { sessionUpdate: 'tool_call', ...edit, status: 'in_progress' },
      { ask: { toolCall: edit } },
      { sessionUpdate: 'tool_call_update', ...edit, status: 'completed' },
      says('Noted.'),
      usage,
    ])
    await expect.poll(() => f.types()).toContain('approval_requested')
    await new Promise((done) => setTimeout(done, 200))
    expect(f.types(), 'it waits for the person').not.toContain('turn_completed')
    const asked = f.heard.find((event) => event.type === 'approval_requested')!
    await f.provider.resolveApproval({
      ...f.input,
      turnId: String(asked.payload?.turnId),
      requestId: String(asked.payload?.requestId),
      approved: true,
    })
    await expect.poll(() => f.types().at(-1)).toBe('turn_completed')
    expect(f.types().filter((type) => type === 'turn_started')).toHaveLength(1)
    expect(f.heard.at(-1)?.payload).toMatchObject({ text: 'Noted.' })
  } finally {
    await f.cleanup()
  }
})

test('a message, a Stop and the end of the agent each end the turn it opened by itself', async () => {
  const f = await wakingFixture({ replied: 60_000, silent: 60_000 })
  const wake = [says('Waiting.'), { end: true }, { wait: 30 }, says('Awake.')]
  const awake = (count: number) =>
    expect.poll(() => f.types().filter((type) => type === 'content_delta').length).toBe(count)
  try {
    await play(f, wake)
    await awake(1)
    // The person writes: their turn runs, after the agent's own is closed.
    await play(f, [...wake, { wait: 150 }, says('More.')])
    expect(f.types().slice(0, 3)).toEqual(['turn_started', 'content_delta', 'turn_completed'])
    await awake(2)
    // Stop: it is over at once, and what the agent still says is not a new turn.
    await f.provider.interrupt({ ...f.input, turnId: 'turn', requestId: 'request' } as never)
    await expect.poll(() => f.types().at(-1)).toBe('turn_failed')
    expect(f.heard.at(-1)?.payload).toMatchObject({ reason: 'interrupted' })
    const length = f.heard.length
    await new Promise((done) => setTimeout(done, 300))
    expect(f.heard).toHaveLength(length)
    // The agent's process ends under one.
    await play(f, wake)
    await awake(3)
    process.kill(f.provider.listLiveSessions!()[0].childPid!)
    await expect.poll(() => f.types().at(-1)).toBe('turn_failed')
    expect(String(f.heard.at(-1)?.payload?.message)).toContain('Antigravity')
  } finally {
    await f.cleanup()
  }
})

test('Stop between turns ends the commands an agent left running, and the next message still works', async () => {
  const f = await wakingFixture()
  try {
    expect(await f.provider.stopBackgroundTasks?.('session'), 'nothing to stop').toBe(false)
    await play(f, [leaveCommand, says('Started it.')])
    expect(await f.provider.stopBackgroundTasks?.('session')).toBe(true)
    expect(runningTasks(f.heard)).toEqual([[]])
    expect(f.provider.listLiveSessions?.()[0]).toMatchObject({ hasChildProcess: false })
    const next = await play(f, [says('Back.')])
    expect(next.at(-1)).toMatchObject({ type: 'turn_completed', payload: { text: 'Back.' } })
  } finally {
    await f.cleanup()
  }
})

test('a session is left on the thinking level that the agent chooses, after a model switch and a reload too', async () => {
  const f = await fixture(false, undefined, { EFFORTS: '1' })
  const ran = async () => payloads(await turn(f, 'which'), 'content_delta')[0]?.text
  try {
    expect(await ran()).toBe('fake/m1 default')
    await f.provider.setModel?.({ ...f.input, nextModelId: 'fake/m2' } as never)
    expect(await ran()).toBe('fake/m2 default')
    f.provider.disposeChildProcess?.('session', { force: true })
    expect(await ran()).toBe('fake/m2 default')
  } finally {
    await f.cleanup()
  }
  // One that offers no `default` keeps the level it is on.
  const other = await fixture(false, undefined, { AGY_MODELS: '1' })
  try {
    expect(existsSync(join(other.root, 'sessions.log'))).toBe(false)
  } finally {
    await other.cleanup()
  }
})

test('a turn runs on the thinking level the chat asks for, among those of the model it is on', async () => {
  const f = await fixture(false, undefined, { EFFORTS: '1' })
  const run = async (reasoningEffort?: string) =>
    payloads(await turn({ ...f, input: { ...f.input, reasoningEffort } } as typeof f, 'which'), 'content_delta')[0]
      ?.text
  try {
    expect(f.started[0]?.payload?.capabilities).toMatchObject({ reasoningEfforts: ['low', 'medium', 'high'] })
    expect(await run('high')).toBe('fake/m1 high')
    await f.provider.setModel?.({ ...f.input, nextModelId: 'fake/m2' } as never)
    expect(await run('high')).toBe('fake/m2 high')
    f.provider.disposeChildProcess?.('session', { force: true })
    expect(await run('medium')).toBe('fake/m2 medium')
    // A level of another model's, or none, is the agent's own choice.
    expect(await run('max')).toBe('fake/m2 default')
    expect(await run()).toBe('fake/m2 default')
  } finally {
    await f.cleanup()
  }
})

test('the thinking levels are said again when a model switch changes them', async () => {
  const f = await fixture(false, undefined, { EFFORTS: '1' })
  try {
    await f.provider.setModel?.({ ...f.input, nextModelId: 'fake/plain' } as never)
    expect(payloads(await turn(f, 'which'), 'session_updated')).toContainEqual(
      expect.objectContaining({ capabilities: expect.objectContaining({ reasoningEfforts: null }) }),
    )
  } finally {
    await f.cleanup()
  }
})

test("an agent's form is asked on the question card, whatever the preset, and its answers go back to it", async () => {
  // As Kimi Code 2.1.1 builds one for its AskUserQuestion once a client takes forms (questionRequestToElicitationParams).
  const form = {
    toolCallId: '1:ask',
    message: 'Which suite?',
    requestedSchema: {
      type: 'object',
      properties: { q0: { type: 'string', title: 'Tests', oneOf: [{ const: 'Unit', title: 'Unit' }] } },
      required: ['q0'],
    },
  }
  const f = await presetFixture('kimi-code-agent', 'bypass', { KIMI_MODES: '1' })
  const said: string[] = []
  const send = async (steps: unknown[], answers?: Record<string, string>) => {
    for await (const event of await f.provider.sendTurn({
      ...f.input,
      turnId: 'turn',
      requestId: 'request',
      message: `play ${JSON.stringify(steps)}`,
    })) {
      if (event.type === 'content_delta') said.push(String(event.payload?.text))
      if (event.type !== 'approval_requested') continue
      expect(event.payload).toMatchObject({
        kind: 'question',
        toolUseId: '1:ask',
        questions: [{ question: 'Which suite?', header: 'Tests', options: [{ label: 'Unit' }] }],
      })
      await f.provider.resolveApproval({
        ...f.input,
        turnId: 'turn',
        requestId: String(event.payload?.requestId),
        approved: answers !== undefined,
        ...(answers ? { answers } : {}),
      })
    }
  }
  try {
    await send([{ form }], { 'Which suite?': 'Unit' })
    await send([{ form }])
    // Another session's, and one that no card can ask, are turned down.
    await send([
      { form: { ...form, sessionId: 'elsewhere' } },
      { form: { ...form, mode: 'url', elicitationId: '1', url: 'https://example.com' } },
    ])
    expect(said.map((text) => JSON.parse(text))).toEqual([
      { action: 'accept', content: { q0: 'Unit' } },
      { action: 'cancel' },
      { action: 'decline' },
      { action: 'decline' },
    ])
  } finally {
    await f.cleanup()
  }
})

test('an agent that is not known to carry on by itself opens no turn', async () => {
  const heard: ConversationEvent[] = []
  const f = await presetFixture('cursor-agent', 'bypass', {}, undefined, {
    onSessionEvent: (event) => heard.push(event),
  })
  try {
    const events = await play(f, [leaveCommand, says('Ok.'), { end: true }, { wait: 30 }, commandDone, says('Late.')])
    await new Promise((done) => setTimeout(done, 200))
    expect(runningTasks(events)).toEqual([])
    expect(heard).toEqual([])
  } finally {
    await f.cleanup()
  }
})

test('an agent that cannot be asked for its models offers the ones it last reported, after a restart too', async () => {
  // Antigravity's page lists load, resume, list, fork and close, and no delete; the session's model option is the
  // shape of another ACP client's fixtures, with stand-in ids.
  const root = await mkdtemp(join(tmpdir(), 'acp-memory-'))
  const antigravity = ACP_PROFILES.find((entry) => entry.id === 'antigravity-agent')!
  const run = () =>
    createAcpConversationProvider(
      { ...antigravity, argv: ['-e', agent] },
      {
        detect: async () => process.execPath,
        buildEnv: async () => ({ PATH: process.env.PATH, AGY_MODELS: '1' }),
        modelMemory: createAcpModelMemory(() => join(root, 'models.json')),
      },
    )
  const models = [
    { id: 'agy-model-one', label: 'Model One' },
    { id: 'agy-model-two', label: 'Model Two' },
  ]
  const first = run()
  expect(await first.listAgentModels?.({ cwd: root, probe: true }), 'nothing said yet').toBeNull()
  await first.startSession({
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: antigravity.id,
    modelId: 'default',
    workspaceRoot: root,
  })
  first.disposeAll?.()
  await expect.poll(() => existsSync(join(root, 'models.json'))).toBe(true)
  const restarted = run()
  expect(await restarted.listAgentModels?.({ cwd: join(root, 'elsewhere') })).toEqual(models)
  expect(await restarted.listAgentModels?.({})).toEqual(models)
  restarted.disposeAll?.()
})

test('an agent that reports no models is not asked again on the next read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acp-discovery-'))
  const provider = createAcpConversationProvider(
    {
      id: 'test-acp',
      displayName: 'Test agent',
      cli: 'test',
      argv: ['-e', agent],
      authHint: 'Configure test agent.',
      images: true,
      planMode: true,
    },
    {
      detect: async () => process.execPath,
      buildEnv: async () => ({ PATH: process.env.PATH, NO_MODELS: '1' }),
      startupTimeoutMs: 5000,
    },
  )
  try {
    expect(await provider.listAgentModels?.({ cwd: root, probe: true })).toBeNull()
    expect(await provider.listAgentModels?.({ cwd: root, probe: true })).toBeNull()
    const log = (await readFile(join(root, 'sessions.log'), 'utf8')).trim().split('\n')
    expect(log, 'one probe for two reads').toEqual(['session/new'])
  } finally {
    provider.disposeAll?.()
    await rm(root, { recursive: true, force: true })
  }
})

test("an agent's explicit empty model list replaces the folder's last one", async () => {
  const f = await fixture()
  try {
    await turn(f, 'no models')
    expect(await f.provider.listAgentModels?.({ cwd: f.root })).toEqual([])
  } finally {
    await f.cleanup()
  }
})

test('acpAgentModels reads the model option before the older models state, and checks every row', () => {
  expect(
    acpAgentModels({
      configOptions: [
        {
          id: 'mode',
          category: 'mode',
          type: 'select',
          currentValue: 'agent',
          options: [{ value: 'agent', name: 'Agent' }],
        },
        {
          id: 'model',
          category: 'model',
          type: 'select',
          currentValue: 'grok[fast=true]',
          options: [
            { value: 'default[]', name: 'Auto' },
            { group: 'more', name: 'More', options: [{ value: 'grok[fast=true]', name: 'grok' }] },
            { value: 'default', name: 'Studio owns this row' },
            { value: 7, name: 'not an id' },
            { value: 'grok[fast=true]', name: 'duplicate' },
          ],
        },
      ],
      models: { currentModelId: 'other', availableModels: [{ modelId: 'other', name: 'Other' }] },
    }),
  ).toEqual({
    options: [
      { id: 'default[]', label: 'Auto' },
      { id: 'grok[fast=true]', label: 'grok' },
    ],
    current: 'grok[fast=true]',
    via: { configId: 'model' },
  })
  expect(acpAgentModels({ models: { currentModelId: 'a', availableModels: [{ modelId: 'a' }] } })).toEqual({
    options: [{ id: 'a' }],
    current: 'a',
    via: 'set_model',
  })
  expect(acpAgentModels({ configOptions: [] })).toBeUndefined()
})

test('ACP publishes the command list the agent sends outside a turn, all of it, without touching turn state', async () => {
  const published: ConversationCommandCatalog[] = []
  const stop = onConversationCommandsChanged((catalog) => published.push(catalog))
  const f = await fixture(false, undefined, { STRAY: '1' })
  try {
    // The handshake's list, then the session's, which replaces it.
    const own = published.filter((catalog) => catalog.cwd === f.root && catalog.cli === 'test')
    expect(own[0]?.commands.map((command) => command.name)).toEqual(['handshake'])
    await expect.poll(() => conversationCommandsFor('test', f.root).commands.length).toBe(5)
    expect(conversationCommandsFor('test', f.root).commands).toEqual([
      { name: 'review', description: 'Review changes', argumentHint: '[commit|branch]', source: 'cli' },
      { name: 'triage', description: 'Sort the open issues.', source: 'skill' },
      { name: 'changelog', description: 'Draft a changelog entry.', source: 'custom' },
      { name: 'always-approve', description: 'Toggle approvals', argumentHint: 'on|off', source: 'cli' },
      { name: 'exit', description: 'Leave', source: 'cli' },
    ])
    // Text the agent streamed outside a turn is not carried into the next one.
    const events = await turn(f, 'first')
    expect(events.filter((event) => event.type === 'content_delta').map((event) => event.payload?.text)).toEqual([
      'Done',
    ])
    expect(events.at(-1)?.type).toBe('turn_completed')
  } finally {
    stop()
    await f.cleanup()
  }
})
test('ACP replaces the published command list when the agent sends a new one', async () => {
  const f = await fixture()
  try {
    await expect.poll(() => conversationCommandsFor('test', f.root).commands.length).toBe(5)
    const events = await turn(f, '/refresh')
    expect(events.at(-1)?.type).toBe('turn_completed')
    expect(conversationCommandsFor('test', f.root).commands).toEqual([
      { name: 'fresh', description: 'Replaced list', source: 'cli' },
    ])
  } finally {
    await f.cleanup()
  }
})
test('ACP sends a leading slash command as the prompt itself, and replays lost history with the next message', async () => {
  const f = await fixture(false, 'gone')
  try {
    const ran = (await turn(f, '/review HEAD~1')).find((event) => event.type === 'content_delta')?.payload?.text
    expect(ran).toBe('ran /review HEAD~1')
    const content = (await turn(f, 'inspect history')).find((event) => event.type === 'content_delta')?.payload?.text
    expect(content).toContain('persisted question')
    expect(content).toContain('inspect history')
  } finally {
    await f.cleanup()
  }
})
test('ACP lists the commands an agent gives in its handshake without opening a session', async () => {
  const root = await mkdtemp(join(tmpdir(), 'acp-probe-'))
  try {
    const commands = await probeAcpConversationCommands(
      {
        id: 'probe-acp',
        displayName: 'Test agent',
        cli: 'probe-test',
        argv: ['-e', agent],
        authHint: '',
        images: false,
        planMode: false,
      },
      { cwd: root },
      { detect: async () => process.execPath, buildEnv: async () => ({ PATH: process.env.PATH }) },
    )
    expect(commands).toEqual([{ name: 'handshake', description: 'Listed before any session', source: 'cli' }])
    expect(conversationCommandsFor('probe-test', root).commands).toEqual(commands)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

// Starts each child as asked, and keeps the environment it was given.
function recordingSpawn(envs: NodeJS.ProcessEnv[]): typeof spawn {
  return ((file: string, args: string[], options: SpawnOptions) => {
    envs.push(options.env ?? {})
    return spawn(file, args, options)
  }) as unknown as typeof spawn
}

const shippedAcpProfile = (id: string) => ({
  ...ACP_PROFILES.find((profile) => profile.id === id)!,
  argv: ['-e', agent],
  authenticate: undefined,
})

test('a program that is gone before the first question is written is said to have stopped, not that the write failed', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'acp-probe-gone-'))
  // The write hears of the end before the exit does only now and then, so here it always does. The error is the one
  // that a real program that exited at once was seen to cause.
  const gone = ((file: string, args: string[], options: SpawnOptions) => {
    const child = spawn(file, args, options)
    child.stdin!._write = (_chunk, _encoding, done) =>
      done(Object.assign(new Error('write EPIPE'), { code: 'EPIPE', syscall: 'write' }))
    return child
  }) as unknown as typeof spawn
  try {
    await expect(
      probeAcpModels(
        { ...shippedAcpProfile('grok-agent'), argv: ['-e', 'setTimeout(() => {}, 1000)'], displayName: 'Tiny' },
        cwd,
        { detect: async () => process.execPath, buildEnv: async () => ({ ...process.env }), spawnChild: gone },
      ),
    ).rejects.toThrow('Tiny stopped before it answered.')
  } finally {
    await rm(cwd, { recursive: true, force: true })
  }
})

test("Grok's command-list handshake runs with its self-updater off, and leaves the caller's environment as it was", async () => {
  const root = await mkdtemp(join(tmpdir(), 'acp-probe-grok-'))
  const envs: NodeJS.ProcessEnv[] = []
  const callerEnv = { PATH: process.env.PATH, GROK_DISABLE_AUTOUPDATER: '0' }
  try {
    const commands = await probeAcpConversationCommands(
      shippedAcpProfile('grok-agent'),
      { cwd: root },
      { detect: async () => process.execPath, buildEnv: async () => callerEnv, spawnChild: recordingSpawn(envs) },
    )
    expect(commands?.map((command) => command.name)).toEqual(['handshake'])
    expect(envs[0]?.GROK_DISABLE_AUTOUPDATER).toBe('1')
    expect(callerEnv.GROK_DISABLE_AUTOUPDATER).toBe('0')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a Grok chat the person starts keeps their environment, Grok's self-updater included", async () => {
  const root = await mkdtemp(join(tmpdir(), 'acp-grok-chat-'))
  const envs: NodeJS.ProcessEnv[] = []
  const provider = createAcpConversationProvider(shippedAcpProfile('grok-agent'), {
    detect: async () => process.execPath,
    buildEnv: async () => ({ PATH: process.env.PATH }),
    spawnChild: recordingSpawn(envs),
    startupTimeoutMs: 2000,
  })
  try {
    await provider.startSession({
      sessionId: 'session',
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'grok-agent',
      modelId: 'default',
      workspaceRoot: root,
    })
    expect(envs).toHaveLength(1)
    expect(envs[0]).not.toHaveProperty('GROK_DISABLE_AUTOUPDATER')
  } finally {
    provider.disposeAll?.()
    await rm(root, { recursive: true, force: true })
  }
})

/** The folders' variables that a chat started in a container's environment gives its agent. */
async function foldersInContainer(id: string, container: Readonly<Record<string, string>>, home: string) {
  const envs: NodeJS.ProcessEnv[] = []
  for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', ...FOLDER_VARIABLES])
    vi.stubEnv(name, undefined)
  for (const [name, value] of Object.entries(container)) vi.stubEnv(name, value)
  vi.stubEnv('HOME', home)
  vi.stubEnv('BUILDDOG_WORKSPACE_ID', 'the-app-s-own')
  // No `buildEnv`, so this is the environment that a chat really starts from.
  const provider = createAcpConversationProvider(shippedAcpProfile(id), {
    detect: async () => process.execPath,
    spawnChild: recordingSpawn(envs),
    startupTimeoutMs: 5000,
  })
  try {
    await provider.startSession({
      sessionId: 'session',
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: id,
      modelId: 'default',
      workspaceRoot: home,
    })
  } finally {
    provider.disposeAll?.()
    vi.unstubAllEnvs()
  }
  const env = envs[0]!
  expect(env.BUILDDOG_WORKSPACE_ID).toBeUndefined()
  return Object.fromEntries(FOLDER_VARIABLES.flatMap((name) => (env[name] ? [[name, env[name]]] : [])))
}
const FOLDER_VARIABLES = ['KIMI_CODE_HOME', 'GROK_HOME', 'CURSOR_CONFIG_DIR', 'OPENCODE_CONFIG_DIR']

for (const [id, variable, runtime] of [
  ['kimi-code-agent', 'KIMI_CODE_HOME', 'kimi'],
  ['grok-agent', 'GROK_HOME', 'grok'],
  ['cursor-agent', 'CURSOR_CONFIG_DIR', 'cursor'],
  ['opencode-agent', 'OPENCODE_CONFIG_DIR', 'opencode'],
] as const) {
  test(`${id} in a chat's container uses the folder in its home, and in an older container the one that its chats have used`, async () => {
    const home = await mkdtemp(join(tmpdir(), 'acp-container-'))
    try {
      expect(await foldersInContainer(id, CHAT_LOGINS_ENV, home)).toEqual({})
      const older = await foldersInContainer(id, LOGINS_ENV, home)
      expect(older[variable]).toBe(join(home, '.builddog', 'agents', runtime))
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  })
}

for (const id of ['cursor-agent', 'opencode-agent', 'kimi-code-agent']) {
  test(`${id}'s handshake is started with nothing of Grok's set`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'acp-probe-other-'))
    const envs: NodeJS.ProcessEnv[] = []
    try {
      await probeAcpConversationCommands(
        shippedAcpProfile(id),
        { cwd: root },
        {
          detect: async () => process.execPath,
          buildEnv: async () => ({ PATH: process.env.PATH }),
          spawnChild: recordingSpawn(envs),
        },
      )
      expect(envs).toHaveLength(1)
      expect(envs[0]).not.toHaveProperty('GROK_DISABLE_AUTOUPDATER')
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
}

test("ACP opens the session with the chat's own MCP servers, and without one that the agent cannot reach", async () => {
  const start = async (env: Record<string, string>, mcpServers: ConversationMcpServer[]) => {
    const root = await mkdtemp(join(tmpdir(), 'acp-mcp-'))
    const provider = createAcpConversationProvider(
      {
        id: 'test-acp',
        displayName: 'Test agent',
        cli: 'test',
        argv: ['-e', agent],
        authHint: 'Configure test agent.',
        images: true,
        planMode: true,
      },
      {
        detect: async () => process.execPath,
        buildEnv: async () => ({ PATH: process.env.PATH, ...env }),
        startupTimeoutMs: 2000,
      },
    )
    const started = Promise.resolve(
      provider.startSession({
        sessionId: 'session',
        workspaceId: 'workspace',
        agentId: 'agent',
        providerId: 'test-acp',
        modelId: 'default',
        workspaceRoot: root,
        mcpServers,
      }),
    )
    return { provider, root, started }
  }
  const stdio: ConversationMcpServer = {
    id: 'railway',
    name: 'Railway',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@railway/mcp'],
    env: { RAILWAY_ENV: 'prod' },
  }
  const http: ConversationMcpServer = {
    id: 'linear',
    name: 'Linear',
    transport: 'http',
    url: 'https://mcp.linear.app/mcp',
    headers: { 'X-Team': 'acme' },
  }

  const plain = await start({}, [stdio])
  try {
    expect(createAcpConversationProvider(ACP_PROFILES[0]!).acceptsMcpServers).toBe(true)
    await plain.started
    expect(JSON.parse(await readFile(join(plain.root, 'mcp-servers.json'), 'utf8'))).toEqual([
      { name: 'railway', command: 'npx', args: ['-y', '@railway/mcp'], env: [{ name: 'RAILWAY_ENV', value: 'prod' }] },
    ])
  } finally {
    plain.provider.disposeAll?.()
    await rm(plain.root, { recursive: true, force: true })
  }

  // An agent that says nothing about HTTP servers is not handed one, and the chat starts.
  const without = await start({}, [http, stdio])
  try {
    await without.started
    const told = JSON.parse(await readFile(join(without.root, 'mcp-servers.json'), 'utf8')) as Array<{ name: string }>
    expect(told.map((server) => server.name)).toEqual(['railway'])
  } finally {
    without.provider.disposeAll?.()
    await rm(without.root, { recursive: true, force: true })
  }

  const capable = await start({ MCP_HTTP: '1' }, [http])
  try {
    await capable.started
    expect(JSON.parse(await readFile(join(capable.root, 'mcp-servers.json'), 'utf8'))).toEqual([
      { type: 'http', name: 'linear', url: 'https://mcp.linear.app/mcp', headers: [{ name: 'X-Team', value: 'acme' }] },
    ])
  } finally {
    capable.provider.disposeAll?.()
    await rm(capable.root, { recursive: true, force: true })
  }

  // Variables a server names are read from this app's environment, since ACP names an environment outright.
  process.env.ACP_MCP_TEST_TOKEN = 'secret-token'
  try {
    expect(
      acpMcpServers(
        [
          { ...stdio, env: undefined, envVarNames: ['ACP_MCP_TEST_TOKEN', 'ACP_MCP_TEST_UNSET'] },
          { ...http, headers: undefined, envVarNames: ['ACP_MCP_TEST_TOKEN'] },
        ],
        { http: true },
        {},
      ).servers,
    ).toEqual([
      {
        name: 'railway',
        command: 'npx',
        args: ['-y', '@railway/mcp'],
        env: [{ name: 'ACP_MCP_TEST_TOKEN', value: 'secret-token' }],
      },
      {
        type: 'http',
        name: 'linear',
        url: 'https://mcp.linear.app/mcp',
        headers: [{ name: 'Authorization', value: 'Bearer secret-token' }],
      },
    ])
  } finally {
    delete process.env.ACP_MCP_TEST_TOKEN
  }
})

test('ACP branches its running session for a fork at the newest reply, and leaves any other fork to be seeded', async () => {
  const f = await fixture(false, undefined, { FORK: '1' })
  try {
    await turn(f, 'pid')
    const fork = (latest: boolean) => f.provider.fork!({ ...f.input, cursor: null, exact: false, latest })
    expect(await fork(true)).toEqual({ ok: true, cursor: { sessionId: 'branch-of-native', at: null } })
    expect(JSON.parse(await readFile(join(f.root, 'forked.json'), 'utf8'))).toMatchObject({
      sessionId: 'native',
      cwd: f.root,
    })
    // `session/fork` names no point inside the session, so an earlier one is
    // never asked of it.
    expect(await fork(false)).toEqual({ ok: true, cursor: null })
  } finally {
    await f.cleanup()
  }
  const unable = await fixture()
  try {
    expect(await unable.provider.fork!({ ...unable.input, cursor: null, exact: false, latest: true })).toEqual({
      ok: true,
      cursor: null,
    })
  } finally {
    await unable.cleanup()
  }
})

test('an ACP fork the agent could not branch hands its first message the conversation, once', async () => {
  const f = await fixture()
  try {
    const fork = {
      ...f.input,
      sessionId: 'fork-session',
      agentId: 'fork',
      seedFromHistory: true,
      fallbackHistory: [
        { role: 'user' as const, content: 'persisted question' },
        { role: 'assistant' as const, content: 'persisted answer' },
      ],
    }
    await f.provider.startSession(fork)
    const said = async (message: string) => {
      const events: ConversationEvent[] = []
      for await (const event of await f.provider.sendTurn({ ...fork, turnId: message, requestId: 'r', message }))
        events.push(event)
      return events.find((event) => event.type === 'content_delta')?.payload?.text
    }
    const first = await said('inspect history')
    expect(first).toContain('persisted answer')
    expect(first).toContain('inspect history')
    expect(await said('inspect history again')).not.toContain('persisted answer')
  } finally {
    await f.cleanup()
  }
})

test('an ACP fork whose first message the agent refused still owes the next one the conversation', async () => {
  const f = await fixture(false, undefined, { NO_IMAGES: '1' })
  try {
    const fork = {
      ...f.input,
      sessionId: 'fork-session',
      agentId: 'fork',
      seedFromHistory: true,
      fallbackHistory: [
        { role: 'user' as const, content: 'persisted question' },
        { role: 'assistant' as const, content: 'persisted answer' },
      ],
    }
    await f.provider.startSession(fork)
    const send = async (message: string, attachments?: ConversationImageAttachment[]) => {
      const events: ConversationEvent[] = []
      for await (const event of await f.provider.sendTurn({
        ...fork,
        turnId: message,
        requestId: 'r',
        message,
        ...(attachments ? { attachments } : {}),
      }))
        events.push(event)
      return events
    }
    // An image this agent does not read: the prompt carrying the conversation never goes.
    const refused = await send('inspect history first', [
      { id: 'img', mediaType: 'image/png', dataBase64: 'iVBORw0KGgo=', byteLength: 8 },
    ])
    expect(refused.some((event) => event.type === 'turn_failed')).toBe(true)
    expect(refused.some((event) => event.payload?.historySeeded === true)).toBe(false)
    const next = await send('inspect history')
    expect(next.find((event) => event.type === 'content_delta')?.payload?.text).toContain('persisted answer')
    expect(next.some((event) => event.payload?.historySeeded === true)).toBe(true)
  } finally {
    await f.cleanup()
  }
})

test('an ACP session still owed its conversation is never branched: the fork is seeded instead', async () => {
  const f = await fixture(false, undefined, { FORK: '1' })
  try {
    // A fork of this chat that has not been sent anything yet: its agent's
    // session is new and empty until the first message carries the seed.
    const seeded = {
      ...f.input,
      sessionId: 'seeded-fork',
      seedFromHistory: true,
      fallbackHistory: [{ role: 'user' as const, content: 'persisted question' }],
    }
    await f.provider.startSession(seeded)
    expect(await f.provider.fork!({ ...seeded, cursor: null, exact: false, latest: true })).toEqual({
      ok: true,
      cursor: null,
    })
    await expect(readFile(join(f.root, 'forked.json'), 'utf8')).rejects.toThrow()
  } finally {
    await f.cleanup()
  }
})

const KIMI = { KIMI_MODES: '1' }

test('Kimi Code runs Own settings, Auto and Bypass as its own session modes, with no flag, and refuses Manual', () => {
  const kimi = ACP_PROFILES.find((entry) => entry.id === 'kimi-code-agent')!
  expect(kimi).toMatchObject({ cli: 'kimi-code', argv: ['acp'], images: true, planMode: true })
  expect(createAcpConversationProvider(kimi).capabilities).toMatchObject({
    permissionPresets: ['none', 'auto', 'bypass'],
    permissionModes: [],
    questions: true,
  })
  // `kimi acp` takes no permission flag and no variable for one.
  for (const preset of ['none', 'auto', 'bypass'] as const) {
    expect(acpLaunchArgv(kimi, preset)).toEqual(['acp'])
    expect(acpLaunchEnv(kimi, preset)).toEqual({})
  }
  // Auto is Kimi's Ask When Needed (`yolo`), Bypass its Never Ask (`auto`).
  expect(acpPresetSessionMode(kimi, 'none')).toBeUndefined()
  expect(acpPresetSessionMode(kimi, 'auto')).toBe('yolo')
  expect(acpPresetSessionMode(kimi, 'bypass')).toBe('auto')
})

test('Kimi Code refuses Manual with the reason, rather than running it as something looser', async () => {
  const kimi = createAcpConversationProvider(
    ACP_PROFILES.find((entry) => entry.id === 'kimi-code-agent')!,
    {
      detect: async () => process.execPath,
      buildEnv: async () => ({}),
    },
  )
  await expect(
    kimi.startSession({
      sessionId: 'manual',
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'kimi-code-agent',
      modelId: 'default',
      workspaceRoot: tmpdir(),
      permissionPreset: 'manual',
    }),
  ).rejects.toThrow('Kimi Code edits files in a git project without asking')
})

test("each Kimi Code turn puts the agent in its preset's session mode", async () => {
  const f = await presetFixture('kimi-code-agent', 'auto', KIMI)
  try {
    expect(await launched(f)).toMatchObject({ mode: 'yolo' })
  } finally {
    await f.cleanup()
  }
  const none = await presetFixture('kimi-code-agent', 'none', KIMI)
  try {
    // Own settings is the mode Kimi opened the session in.
    expect(await launched(none)).toMatchObject({ mode: 'default' })
  } finally {
    await none.cleanup()
  }
})

test("a Kimi Code chat's Plan turn runs in Kimi's plan mode, whatever the preset", async () => {
  const f = await presetFixture('kimi-code-agent', 'bypass', KIMI)
  try {
    const events: ConversationEvent[] = []
    for await (const event of await f.provider.sendTurn({
      ...f.input,
      turnId: 'plan',
      requestId: 'request',
      message: 'argv',
      mode: 'plan',
    }))
      events.push(event)
    const said = events.filter((event) => event.type === 'content_delta').map((event) => event.payload?.text)
    expect(JSON.parse(said.join(''))).toMatchObject({ mode: 'plan' })
  } finally {
    await f.cleanup()
  }
})

test('a Kimi Code preset change between turns keeps the process and moves the session mode', async () => {
  const f = await presetFixture('kimi-code-agent', 'none', KIMI)
  try {
    const first = await launched(f)
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'bypass' })).toEqual({ ok: true })
    expect(f.provider.listLiveSessions?.()[0]).toMatchObject({ hasChildProcess: true })
    expect(await launched(f)).toMatchObject({ pid: first.pid, mode: 'auto', opened: 'session/new' })
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'none' })).toEqual({ ok: true })
    expect(await launched(f)).toMatchObject({ pid: first.pid, mode: 'default' })
  } finally {
    await f.cleanup()
  }
})

test('a Kimi Code preset change mid-turn moves the running turn to the new session mode', async () => {
  const f = await presetFixture('kimi-code-agent', 'none', KIMI)
  try {
    const iterator = (
      (await f.provider.sendTurn({
        ...f.input,
        turnId: 'slow',
        requestId: 'request',
        message: 'wait then mode',
      })) as AsyncIterable<ConversationEvent>
    )[Symbol.asyncIterator]()
    let requestId = ''
    for (;;) {
      const next = await iterator.next()
      if (next.done) break
      if (next.value.type === 'approval_requested') {
        requestId = String(next.value.payload?.requestId)
        break
      }
    }
    // No "from your next message": the mode is the agent's now.
    expect(await f.provider.setPermissionPreset?.({ ...f.input, permissionPreset: 'auto' })).toEqual({ ok: true })
    await f.provider.resolveApproval({ ...f.input, turnId: 'slow', requestId, approved: true })
    let said = ''
    for (;;) {
      const next = await iterator.next()
      if (next.done) break
      if (next.value.type === 'content_delta') said += String(next.value.payload?.text ?? '')
    }
    expect(said).toBe('yolo')
  } finally {
    await f.cleanup()
  }
})

test('a Kimi Code build without the mode a preset runs in fails the turn as a refused setting', async () => {
  const f = await presetFixture('kimi-code-agent', 'auto', { KIMI_MODES: '-yolo' })
  try {
    const failed = (await turn(f as Awaited<ReturnType<typeof fixture>>, 'argv')).find(
      (event) => event.type === 'turn_failed',
    )
    const message = String(failed?.payload?.message)
    expect(message).toContain('needs the yolo mode, which is not supported')
    // So the runtime starts the chat again with no preset, as for a refused flag.
    expect(looksLikePermissionSettingRefusal(message)).toBe(true)
  } finally {
    await f.cleanup()
  }
})

test("Kimi Code's AskUserQuestion is asked as a question and answered with the option the answer names", async () => {
  const f = await presetFixture('kimi-code-agent', 'bypass', KIMI)
  try {
    const answer = async (respond: (requestId: string) => Parameters<typeof f.provider.resolveApproval>[0]) => {
      const events: ConversationEvent[] = []
      for await (const event of await f.provider.sendTurn({
        ...f.input,
        turnId: 'turn',
        requestId: 'request',
        message: 'question',
      })) {
        events.push(event)
        if (event.type === 'approval_requested')
          events.push(...(f.provider.resolveApproval(respond(String(event.payload?.requestId))) as ConversationEvent[]))
      }
      return events
    }
    const answered = await answer((requestId) => ({
      ...f.input,
      turnId: 'turn',
      requestId,
      approved: true,
      answers: { 'Which suite?': 'End to end' },
    }))
    expect(answered.find((event) => event.type === 'approval_requested')?.payload).toMatchObject({
      kind: 'question',
      action: 'AskUserQuestion',
      summary: 'Which suite?',
      questions: [
        { question: 'Which suite?', allowFreeText: false, options: [{ label: 'Unit' }, { label: 'End to end' }] },
      ],
    })
    expect(answered.find((event) => event.type === 'approval_resolved')?.payload).toMatchObject({
      approved: true,
      answers: { 'Which suite?': 'End to end' },
    })
    expect(answered.find((event) => event.type === 'turn_completed')?.payload?.text).toBe('q0_opt_1')
    // Declined, the question is skipped rather than answered with its first option.
    const declined = await answer((requestId) => ({ ...f.input, turnId: 'turn', requestId, approved: false }))
    expect(declined.find((event) => event.type === 'approval_resolved')?.payload).toMatchObject({ approved: false })
    expect(declined.find((event) => event.type === 'turn_completed')?.payload?.text).toBe('q0_skip')
  } finally {
    await f.cleanup()
  }
})

// Cursor's question, as the ACP module of cursor-agent 2026.12.04 builds it (`ask-question-handler`) when the
// client has no `cursor/ask_question` method. Read in the installed CLI, not captured from a run.
const CURSOR_QUESTION = {
  toolCall: {
    toolCallId: 'call-3ce8f3c2_q0',
    title: 'Before I start',
    kind: 'other',
    status: 'pending',
    content: [{ type: 'content', content: { type: 'text', text: 'Which database should I use?' } }],
  },
  options: [
    { optionId: 'pg', name: 'Postgres', kind: 'allow_once' },
    { optionId: 'sqlite', name: 'SQLite', kind: 'allow_once' },
    { optionId: '__ask_question_skip__', name: 'Skip', kind: 'reject_once' },
  ],
}
// Antigravity's, as another ACP client's recorded fixtures have it: the title is the question, there is no
// way to skip, and only the call's id marks it.
const ANTIGRAVITY_QUESTION = {
  toolCall: {
    toolCallId: 'interaction_9960062f',
    status: 'pending',
    title: 'Which result label should be used for the verification?',
    rawInput: {},
  },
  options: [
    { optionId: '1', name: 'Verified', kind: 'allow_once' },
    { optionId: '2', name: 'Needs review', kind: 'allow_once' },
  ],
}

test('an agent question sent as a permission request is asked as one in every preset, and nobody answers it for the person', async () => {
  const cases = [
    {
      profile: 'cursor-agent',
      request: CURSOR_QUESTION,
      text: 'Which database should I use?',
      pick: 'SQLite',
      id: 'sqlite',
    },
    {
      profile: 'antigravity-agent',
      request: ANTIGRAVITY_QUESTION,
      text: 'Which result label should be used for the verification?',
      pick: 'Needs review',
      id: '2',
    },
  ]
  for (const { profile, request, text, pick, id } of cases) {
    const presets = ACP_PROFILES.find((entry) => entry.id === profile)!.presets ?? {}
    for (const preset of ['none', ...Object.keys(presets)] as ConversationPermissionPreset[]) {
      const f = await presetFixture(profile, preset)
      try {
        const ask = async (respond: { approved: boolean; answers?: Record<string, string> }) => {
          const events: ConversationEvent[] = []
          for await (const event of await f.provider.sendTurn({
            ...f.input,
            turnId: 'turn',
            requestId: 'request',
            message: `ask ${JSON.stringify(request)}`,
            // Ask mode refuses tools, and a question is not one.
            mode: 'ask',
          })) {
            events.push(event)
            if (event.type !== 'approval_requested') continue
            const requestId = String(event.payload?.requestId)
            await f.provider.resolveApproval({ ...f.input, turnId: 'turn', requestId, ...respond })
          }
          const card = events.find((event) => event.type === 'approval_requested')!.payload!
          return { card, outcome: JSON.parse(String(events.at(-1)?.payload?.text)) as unknown }
        }
        const answered = await ask({ approved: true, answers: { [text]: pick } })
        expect(answered.card).toMatchObject({ kind: 'question', summary: text })
        expect(
          permissionModeAllows(preset, { action: String(answered.card.action), requestKind: 'question' }, f.root),
        ).toBe(false)
        expect(answered.outcome).toEqual({ outcome: 'selected', optionId: id })
        // An Allow that names no answer, or one that was not offered, picks none.
        const skipped =
          profile === 'cursor-agent'
            ? { outcome: 'selected', optionId: '__ask_question_skip__' }
            : { outcome: 'cancelled' }
        expect((await ask({ approved: true })).outcome).toEqual(skipped)
        expect((await ask({ approved: true, answers: { [text]: 'Something else' } })).outcome).toEqual(skipped)
        expect((await ask({ approved: false })).outcome).toEqual(skipped)
      } finally {
        await f.cleanup()
      }
    }
  }
})

test('a request with several answers is a question from any agent, and one with a single answer only by its own mark', () => {
  const request = (title: string, text: string, kinds: Array<'allow_once' | 'allow_always' | 'reject_once'>) => ({
    sessionId: 'native',
    toolCall: {
      toolCallId: 'call',
      title,
      content: text ? [{ type: 'content' as const, content: { type: 'text' as const, text } }] : [],
    },
    options: kinds.map((kind, index) => ({ optionId: `o${index}`, name: 'Go', kind })),
  })
  const kimi = ACP_PROFILES.find((entry) => entry.id === 'kimi-code-agent')!.asksQuestion
  // What Kimi Code sends for a question with one answer.
  expect(
    acpQuestionRequest(request('AskUserQuestion', 'Which?', ['allow_once', 'reject_once']), kimi)?.question,
  ).toEqual({ question: 'Which?', multiSelect: false, allowFreeText: false, options: [{ label: 'Go' }] })
  // The usual options of a tool approval, as OpenCode and Cursor send them.
  expect(acpQuestionRequest(request('Bash', 'Run it', ['allow_once', 'allow_always', 'reject_once']), kimi)).toBeNull()
  expect(acpQuestionRequest(request('AskUserQuestion', 'Which?', ['reject_once']), kimi)).toBeNull()
  const several = acpQuestionRequest(request('AskUserQuestion', '', ['allow_once', 'allow_once']))!
  expect(several.question.question).toBe('The agent asks you to choose one.')
  expect([...several.answers]).toEqual([
    ['Go', 'o0'],
    ['Go (2)', 'o1'],
  ])
})

test('an agent that offers no session modes runs every turn as it is', async () => {
  const f = await fixture(false, undefined, { NO_MODES: '1' })
  try {
    for (const mode of [undefined, 'default'] as const) {
      const events: ConversationEvent[] = []
      for await (const event of await f.provider.sendTurn({
        ...f.input,
        turnId: `turn-${mode ?? 'none'}`,
        requestId: 'request',
        message: 'say hello',
        ...(mode ? { mode } : {}),
      }))
        events.push(event)
      expect(events.find((event) => event.type === 'turn_failed')).toBeUndefined()
      expect(events.filter((event) => event.type === 'content_delta').map((event) => event.payload?.text)).toEqual([
        'hello',
      ])
    }
  } finally {
    await f.cleanup()
  }
})

test('an agent that the managed policy refuses is not started to list its models', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { allow: ['codex'] } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const detect = vi.fn(async () => process.execPath)
    await expect(
      probeAcpModels(shippedAcpProfile('grok-agent'), tmpdir(), { detect, buildEnv: async () => ({}) }),
    ).rejects.toThrow(/Acme manages BuildDog on this computer and doesn’t allow grok/u)
    expect(detect).not.toHaveBeenCalled()
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('under a permission cap, an OpenCode chat leaves the configuration of the project out, and does not start on an agent of the person that has its own rules', async () => {
  const setup = await mkdtemp(join(tmpdir(), 'opencode-setup-'))
  vi.stubEnv('HOME', setup)
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { maxPermissionMode: 'manual' } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const f = await presetFixture('opencode-agent', 'manual')
    try {
      expect((await launched(f)).projectLeftOut).toBe('1')
    } finally {
      await f.cleanup()
    }
    const own = { agent: { helper: { mode: 'primary', permission: { bash: 'allow' } } } }
    await expect(
      presetFixture('opencode-agent', 'manual', { OPENCODE_CONFIG_CONTENT: JSON.stringify(own) }),
    ).rejects.toThrow(/Acme.*“helper”/u)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
    vi.unstubAllEnvs()
    await rm(setup, { recursive: true, force: true })
  }
})

test('under a permission cap, a Kimi chat asks before a dangerous command whatever the person configured', async () => {
  const guard = async (): Promise<string | null> => {
    const f = await presetFixture('kimi-code-agent', 'auto', KIMI)
    try {
      return (await launched(f)).commandGuard
    } finally {
      await f.cleanup()
    }
  }
  expect(await guard()).toBeNull()
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { maxPermissionMode: 'auto' } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    expect(await guard()).toBe('true')
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('under a permission cap, a Grok chat does not start while the Claude Code settings skip every question', async () => {
  const home = await mkdtemp(join(tmpdir(), 'grok-home-'))
  await mkdir(join(home, '.claude'))
  await writeFile(join(home, '.claude', 'settings.json'), '{"permissions":{"defaultMode":"bypassPermissions"}}')
  const start = async () => (await presetFixture('grok-agent', 'manual', { HOME: home })).cleanup()
  try {
    await start()
    setMachinePolicyForTests({
      state: 'managed',
      policy: { version: 1, organization: 'Acme', limits: { agents: { maxPermissionMode: 'manual' } } },
      source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
      fingerprint: '0123456789abcdef',
    })
    await expect(start()).rejects.toThrow(/Acme.*Grok.*settings\.json/u)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
    await rm(home, { recursive: true, force: true })
  }
})
