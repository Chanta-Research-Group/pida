import {test} from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {PidaRuntime,endpointProvider} from 'pida-core';
import {createAnalysisDelegation,openCodeAnalysis} from '../dist/index.js';
async function fixture(){
 const home=mkdtempSync(join(tmpdir(),'pida-cli-')), repo=join(home,'repo');
 mkdirSync(repo);execFileSync('git',['init','-q',repo]);
 const server=createServer(async(req,res)=>{
  let raw='';for await(const buf of req)raw+=buf;
  res.writeHead(200,{'content-type':'text/event-stream'});
  const send=(o)=>res.write('data: '+JSON.stringify(o)+'\n\n');
  const text=raw.includes('SECOND_TASK') && raw.includes('FIRST_REPLY')?'SECOND_REPLY':raw.includes('FIRST_TASK')?'FIRST_REPLY':'INPUT_MISSING';
   for(const finish_reason of [null,'stop'])send({id:'chatcmpl_1',object:'chat.completion.chunk',created:1,model:'test',choices:[{index:0,delta:finish_reason?{}:{role:'assistant',content:text},finish_reason}]});
   res.write('data: [DONE]\n\n');
  res.end();
 }).listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port+'/v1';
 const env={HOME:home,PATH:process.env.PATH,OPENCODE_DISABLE_MODELS_FETCH:'1',OPENCODE_DISABLE_AUTOUPDATE:'1',OPENCODE_CONFIG_CONTENT:JSON.stringify({model:'localtest/test',enabled_providers:['localtest'],provider:{localtest:{npm:'@ai-sdk/openai-compatible',name:'Local',options:{baseURL:base,apiKey:'test'},models:{test:{name:'Test'}}}},permission:'deny'})};
 return {env,repo,close(){server.closeAllConnections();server.close();rmSync(home,{recursive:true,force:true})}};
}


const kind = 'opencode';
 const executable=process.env[kind.toUpperCase()+'_TEST_BIN'];
 test('PidaRuntime → '+kind+' CLI → local synthetic provider → report',{skip:!executable,timeout:90000},async t=>{
  const f=await fixture(); t.after(()=>f.close());
  const tool=createAnalysisDelegation({workspaceId:'lab',agentId:'worker',targetRef:'demo',directory:join(f.env.HOME,'receipts'),
    authorize:()=>({requestId:'r1',revision:'rev1'}),
    adapter:openCodeAnalysis({executable,env:f.env,checkout:f.repo,isolatedHost:true,timeoutMs:30000})});
  const replies=[];
  let step=0;
  const parent=createServer(async(req,res)=>{
   let raw='';for await(const b of req)raw+=b;
   const body=JSON.parse(raw);
   res.writeHead(200,{'Content-Type':'text/event-stream'});
   const send=(delta,finish_reason=null)=>res.write('data: '+JSON.stringify({id:'p',object:'chat.completion.chunk',model:'test',created:1,choices:[{index:0,delta,finish_reason}]})+'\n\n');
   if(step%2===0){
    const args={mode:'new',capability:'code.analyze',targetRef:'demo',instruction:'FIRST_TASK'};
    send({role:'assistant',tool_calls:[{index:0,id:'call'+step,type:'function',function:{name:tool.name,arguments:JSON.stringify(args)}}]});
    send({},'tool_calls');
   }else{
    replies.push(JSON.stringify(body.messages.filter(m=>m.role==='tool').at(-1)));
    send({role:'assistant',content:'Done'});send({},'stop');
   }
   step++;res.end('data: [DONE]\n\n');
  }).listen(0,'127.0.0.1');
  await once(parent,'listening');t.after(()=>{parent.closeAllConnections();parent.close()});
  const provider=endpointProvider({id:'parent',api:'openai-completions',modelId:'test',apiKeyEnv:'TEST_KEY',contextWindow:32000,maxTokens:2048,allowInsecureHttp:true,authMode:'none',baseUrl:'http://127.0.0.1:'+parent.address().port+'/v1'},{});
  const runtime=new PidaRuntime({provider,tools:[tool]});t.after(()=>runtime.close());
  const user={id:'tester',permissions:[tool.permission]};
  const {sessionId}=await runtime.createSession(user);
  for (const word of ['FIRST']){
    const result=await runtime.run(sessionId,user,word);
    assert.equal(result.status,'completed');
    assert.match(replies.at(-1),new RegExp(word+'_REPLY'));
  }
  assert.equal(step,2);
 });

test('reopen OpenCode through a fresh host and recover prior assistant context',{skip:!executable,timeout:90000},async t=>{
  const f=await fixture(); t.after(()=>f.close());
  const host=requestId=>createAnalysisDelegation({workspaceId:'lab',agentId:'worker',targetRef:'demo',
    directory:join(f.env.HOME,'receipts'),authorize:()=>({requestId,revision:'rev1'}),
    adapter:openCodeAnalysis({executable,env:f.env,checkout:f.repo,isolatedHost:true,timeoutMs:30000})});
  const ctx={sessionId:'s',principal:{id:'user',permissions:['delegate:analyze']},signal:new AbortController().signal};
  const args={mode:'new',capability:'code.analyze',targetRef:'demo',instruction:'FIRST_TASK'};
  const first=await host('one').execute(args,ctx);
  const next=await host('two').execute({...args,mode:'resume',resumeRef:first.resumeRef,instruction:'SECOND_TASK'},ctx);
  assert.match(next.report,/SECOND_REPLY/);
});
