import { rejectedSubmission, revise, revisionTask } from '../model/revision.js';
import test from 'node:test';
import { checkOperands, needsModel } from '../model/tools.js';
import { TOOL_ARGUMENTS_INVALID } from '../../../agent-core/runtime/tool-arguments.js';
import { createUpdateRetries } from '../model/retry.js';
import { diagnosticFacts } from '../engine/diagnostic-facts.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { fixture, accepted } from './fixture.js';
import { extensionExample as diceExample, marketToolExample } from '../extensions/example.js';
import { createSettlementService } from '../runtime/service.js';
import { attemptCheck, detachFailure, failureRecord, itemChecks, type Basis, type ObserveUpdate } from '../runtime/failure-record.js';
import { regressionCase, replayRecord } from '../verification/replay.js';
import { compileDefinition } from '../definition/compile.js';
import { initialize, settle, trySettlement } from '../engine/settle.js';
import { createExtensionRun } from '../extensions/runtime.js';
import { activeTools, extensionPath, TOOL_CALL_LIMIT } from '../extensions/definition.js';
import { inspectInput } from '../engine/input.js';
import { buildUpdateTask } from '../model/prompts.js';
import { equipmentExample } from '../definition/example.js';
import { createPublicAgentApi, type AgentChatInput, type AgentChatResult, type PublicAgentApi } from '../../../agent-core/public-api.js';
import * as agentCore from '../../../agent-core/browser-entry.js';
import { projectVariableFiles, variableBundleFromFiles, prepareVariableWrite } from '../definition/card-files.js';
import { diagnostic, reject } from '../engine/diagnostics.js';
import { digest } from '../definition/digest.js';
import { modelSource } from '../definition/stages.js';
import { beforeOutcome, beforeReceipt, beforeFloorOutcome } from '../runtime/before-result.js';
import { mergeAbortSignals } from '../../../../shared/common/abort-utils.js';
import { correctionTask } from '../../updater/correction.js';
import { handoffReceipt } from '../../updater/handoff.js';
import type { Json, Result, Success, ExtensionTrace } from '../types.js';
import { recordResult } from '../runtime/history.js';
import { replayExtension } from '../extensions/replay.js';
import { createFunctionRunner } from '../engine/functions.js';
import { clone } from '../engine/data.js';
import { buildDescriptionView, buildUpdateView } from '../model/views.js';
import { memberRulesExample } from '../skill/references/examples/member-rules.js';

// X1–X8 correspond to the approved acceptance contracts: protocol/cost,
// stable facts, atomicity, one-time effects, context isolation and package loss.
function extensionExample() {
    const bundle = diceExample();
    // Synthetic instrumentation covers the runtime phases without teaching
    // authors to add a redundant tool or script to the dice example.
    bundle.definition.extensions!.tools = {inspect_party:{title:'Fixture',description:'Fixture state read',enabled:true,
        stages:['before','after'],parameters:{type:'object',properties:{},additionalProperties:false}}};
    bundle.tools = {inspect_party:'return run.state.party;'};
    bundle.definition.extensions!.scripts!.calculate={title:'Fixture',description:'Fixture calculation',enabled:true};
    bundle.scripts!.calculate='input => input.submission.some(item => item.action === "march") ? [{op:"inc",path:["party","stamina"],delta:1}] : []';
    return bundle;
}
async function harness() {
    const f = fixture(), bundle = extensionExample();
    const counters = { prepare: 0, after: 0 };
    bundle.scripts!.prepare = 'ctx.prepare++; return {roll: 3};';
    bundle.scripts!.committed = 'ctx.after++; return input;';
    accepted(await f.service.enable(bundle));
    const host = { authorize: async () => {}, context: () => counters, passage: () => 'March.' };
    return { ...f, bundle, counters, host, service: createSettlementService(f.adapter, host) };
}
const march = [{ action: 'march', params: {} }];

test('authoring examples resolve external prices and preserve dynamic member rules', async () => {
    const bundle=diceExample();
    bundle.definition.extensions!.tools={market_prices:marketToolExample.declaration};
    bundle.tools={market_prices:marketToolExample.source};
    const quotes={entries:{0:{comment:'Camel',content:'Buy 40; sell 30',disable:false},1:{comment:'Old',content:'obsolete',disable:true}}};
    const run=createExtensionRun(bundle,{state:bundle.definition.initial,target:{floor:0,swipeId:0},assertCurrent(){}},
        {authorize:async()=>{},context:()=>({loadWorldInfo:async(name:string)=>{assert.equal(name,'Market');return quotes;}}),passage:()=>''});
    assert.deepEqual(await run.tool('market_prices',{book:'Market'},'before'),[{name:'Camel',prices:'Buy 40; sell 30'}]);
    const compiled=compileDefinition(memberRulesExample());
    const initial=accepted(await initialize(compiled));
    const joined=accepted(await settle(compiled,initial.state,[
        {op:'set',path:['guild','members','A'],value:{identity:'guard',mood:20}},
        {op:'set',path:['guild','members','B'],value:{identity:'merchant',mood:-20}},
        {op:'inc',path:['guild','reputation'],delta:4},
    ]));
    assert.deepEqual(joined.state,{guild:{members:{A:{identity:'guard',mood:5},B:{identity:'merchant',mood:-5}},reputation:4}});
    const unchanged=accepted(await settle(compiled,joined.state,[{op:'set',path:['guild','reputation'],value:1}]));
    assert.deepEqual(unchanged.state,joined.state);
    assert.equal((await settle(compiled,joined.state,[{op:'set',path:['guild','members','A','identity'],value:'mage'}])).ok,false);
});

test('X2/X3: pure preview, one preparation across correction, identical preflight and commit, compact receipt', async () => {
    const h = await harness();
    const preview = accepted(await h.service.preview(march, { stage: 'before', prepared: { roll: 3 } }));
    assert.deepEqual(h.counters, { prepare: 0, after: 0 });
    const staged = await h.service.stage();
    await staged.prepare(march, 'before');
    assert.equal((await staged.run([{action:'missing',params:{}}], { stage:'before' })).ok, false);
    await staged.prepare(march, 'before');
    const preflight = accepted(await staged.run(march, { stage: 'before', prepared: {roll:3} }));
    const committed = accepted(await staged.run(march, { preview:false, stage:'before', source:'model:before' }));
    assert.deepEqual(committed.state, preflight.state); assert.deepEqual(committed.state, preview.state);
    assert.deepEqual(h.counters, { prepare:1, after:1 });
    assert.deepEqual(committed.actions[0].params, {roll:3});
    assert.deepEqual(committed.extensions!.calls.map(call=>call.kind), ['prepare','calculate','committed']);
    assert.equal('extensions' in h.saved().records[0].entries[0], false);
    assert.deepEqual(h.saved().records[0].entries[0].actions[0], {id:'march',params:{roll:3}});
});

test('X3: calculation bypasses direct switch but retains derived protection, final checks and atomicity', async () => {
    const h = await harness();
    for (const [source, code] of [
        ['() => [{op:"inc",path:["party","stamina"],delta:-100}]','state-schema'],
        ['() => [{op:"set",path:["outside"],value:1}]','unowned-root'],
    ]) {
        h.bundle.scripts!.calculate = source; h.setCard(h.bundle);
        const before = h.saved();
        let result: Result;
        try {result = await h.service.apply([], {stage:'before'});} catch(error) {result={ok:false,diagnostics:[diagnostic(error)]};}
        assert.equal(result.ok,false); assert.equal(result.diagnostics[0].code,'extension-calculation'); assert.equal((result.diagnostics[0].cause as {code:string}).code,code);
        assert.deepEqual(h.saved(),before);
    }
    h.bundle.definition.rules.push({id:'fixed',kind:'derive',path:['party','roll'],value:{literal:0},description:'Fixed die.'});
    h.bundle.scripts!.calculate = '() => [{op:"set",path:["party","roll"],value:2}]'; h.setCard(h.bundle);
    const denied = await h.service.apply([]);
    assert.equal(denied.ok,false); assert.equal(denied.diagnostics[0].code,'extension-calculation'); assert.equal((denied.diagnostics[0].cause as {code:string}).code,'derived-write');
});

test('X4/X5: publication executes effect once even if save fails; restore/reopen do not; stale await cannot publish', async () => {
    const h = await harness(); h.failSave();
    const result = accepted(await h.service.apply(march)); assert.equal(result.saved,false);
    assert.equal(h.counters.after,1);
    await h.service.undo(); h.load(h.saved()); await h.service.inspect();
    assert.equal(h.counters.after,1);
    let release!:()=>void;
    const wait = new Promise<void>(resolve=>{release=resolve;});
    h.bundle.scripts!.prepare='await ctx.wait; return {roll:3};'; h.setCard(h.bundle);
    const service=createSettlementService(h.adapter,{...h.host, context:()=>({wait})});
    const pending=service.apply(march); await new Promise(resolve=>setImmediate(resolve));
    h.switch(); const untouched=h.saved(); release();
    const stale=await pending; assert.equal(stale.ok,false); assert.equal(stale.diagnostics[0].code,'stale-target'); assert.deepEqual(h.saved(),untouched);
});

test('X4: after failure reports committed values without repeating the batch', async () => {
    const h=await harness(); h.bundle.scripts!.committed='ctx.after++; throw new Error("speaker disconnected");'; h.setCard(h.bundle);
    const result=accepted(await h.service.apply(march));
    assert.equal(result.committed,true); assert.equal(result.diagnostics[0].code,'extension-after-failed');
    assert.equal(h.counters.after,1); assert.deepEqual(h.saved().state,result.state);
});

test('X3/X4/X5: committed follow-up uses a separate checked receipt and remains bound to its target', async () => {
    const h = await harness();
    h.bundle.scripts!.committed = 'ctx.after++; return await run.apply([{op:"inc",path:["party","stamina"],delta:1}]);';
    h.setCard(h.bundle);
    const result = accepted(await h.service.apply(march));
    assert.equal(result.diagnostics.length, 0);
    assert.deepEqual(result.state, h.saved().state);
    assert.equal(h.saved().records[0].entries.length, 2);
    assert.equal(h.counters.after, 1);
    const committed = result.extensions!.calls.find(call => call.kind === 'committed')!.output as {ok: boolean};
    assert.equal(committed.ok, true);
    accepted(await h.service.undo({ all: true }));
    assert.deepEqual(h.saved().state, h.bundle.definition.initial);
    assert.equal(h.counters.after, 1);
    h.bundle.scripts!.committed = 'ctx.switch(); return await run.apply([]);'; h.setCard(h.bundle);
    const service = createSettlementService(h.adapter, {...h.host, context: () => ({switch: h.switch})});
    const stale = accepted(await service.apply(march));
    assert.equal(stale.diagnostics[0].code, 'extension-after-failed');
    assert.equal(h.saved().records[0].entries.length, 1);
});

// Review contracts: live/prose/reloaded totals agree; cancellation buys no new calls;
// failed tests reuse their true context (wrong story, unintended operations, false assurance).
test('follow-up totals and before ownership survive reload and undo without another script execution', async () => {
    const h = await harness();
    h.bundle.scripts!.committed = 'ctx.after++; if(input.actions.length) return await run.apply([{op:"inc",path:["party","stamina"],delta:5}]); return null;';
    h.bundle.definition.access[0].stages = ['before', 'after'];
    h.setCard(h.bundle);
    const live = accepted(await h.service.apply(march, { source:'model:before', stage:'before', beforeUpdate:{inputDigest:'turn',outcome:'applied',diagnostics:[]} }));
    assert.deepEqual(live.state, h.saved().state);
    const saved = h.saved(); h.load(saved);
    const restored = recordResult(saved.state, saved.records, 0)!;
    assert.deepEqual(restored.changes, live.changes);
    assert.deepEqual(beforeFloorOutcome(h.adapter.capture(), 0)!.changes, live.changes);
    assert.equal(restored.receipt!.beforeUpdate!.outcome,'applied');
    assert.equal(h.counters.after,1);
    accepted(await h.service.undo());
    assert.equal(h.saved().records[0].entries.length,1);
    accepted(await h.service.undo());
    assert.deepEqual(h.saved().state, h.bundle.definition.initial);
    assert.equal(h.counters.after,1);
});

test('stage cancellation stops preparation/tools and permission denial ends the updater session', async () => {
    const h=await harness(), controller=new AbortController();
    const staged=await h.service.stage({signal:controller.signal}); controller.abort();
    assert.equal((await staged.prepare(march,'before')).ok,false);
    await assert.rejects(staged.extensions.tool('inspect_party',{},'before'));
    assert.deepEqual(h.counters,{prepare:0,after:0});
    const denied=await updaterHarness('before',[response([tool]),response([write(march)])]);
    denied.host.authorize=async()=>{reject('extension-untrusted');};
    const result=await denied.updater.update({stage:'before',index:0});
    assert.equal(result.ok,false); assert.equal(result.diagnostics[0].code,'extension-untrusted');
    assert.equal(denied.tasks.length,0); assert.deepEqual(denied.counters,{prepare:0,after:0});
});

test('single-entry retries preserve phase, text, prepared data, tools and both calculation states', async () => {
    const bundle=extensionExample(), state={party:{stamina:4,roll:2}}, target={floor:8,swipeId:2};
    const tools=[{name:'earlier',input:{},output:7}];
    bundle.tools!.inspect_party='return {state:run.state,stage:run.stage,text:run.text,target:run.target,prepared:run.prepared,tools:run.tools};';
    const host={authorize:async()=>{},context:()=>({}),passage:()=> 'Current story'};
    const run=createExtensionRun(bundle,{state,target,tools,assertCurrent(){}},host,{roll:6});
    const actual=await run.tool('inspect_party',{},'after');
    const source=ts.transpileModule(readFileSync(new URL('../extensions/testing.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText.replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'');
    const testExtension=runInNewContext(source+'\ntestDraftExtension',{compileDefinition,draftBundle:()=>bundle,initialize,trySettlement,inspectInput,createFunctionRunner,clone,diagnostic,reject,createExtensionRun,extensionPath});
    const retested=await testExtension({},replayExtension(run.calls[0]),{},host,()=>{});
    assert.equal(retested.ok,true); assert.deepEqual(retested.output,actual);
    bundle.scripts!.calculate='(input,{get,before}) => [{op:"inc",path:["party","stamina"],delta:before(["party","stamina"])-get(["party","stamina"])}]';
    const result=accepted(await settle(compileDefinition(bundle),bundle.definition.initial,march,{prepared:{roll:3},stage:'before'}));
    const call=result.extensions!.calls[0];
    const calculation=await testExtension({},replayExtension(call),{},host,()=>{});
    assert.equal(calculation.ok,true); assert.deepEqual(calculation.output,call.output);
    assert.notDeepEqual(call.context!.state,call.context!.beforeState);
    // A committed test's follow-up batch settles the draft from the test state and never publishes.
    bundle.scripts!.prepare='return {roll:3};'; bundle.scripts!.calculate='() => []';
    bundle.scripts!.committed='const first=await run.apply([{action:"march",params:{}}]); const second=await run.apply([{action:"march",params:{}}]); return {committed:first.committed,first:first.state.party.stamina,second:second.state.party.stamina};';
    const followUp=await testExtension({},{kind:'committed',input:{},stage:'before'},{},host,()=>{});
    assert.equal(followUp.ok,true);
    assert.deepEqual(followUp.output,{committed:false,first:7,second:4});
    assert.deepEqual(followUp.extensions.calls.filter((entry:ExtensionTrace)=>entry.kind==='prepare').length,2);
});

test('enabled script descriptions reach updater and prose from the same definitions', () => {
    const bundle=extensionExample(), compiled=compileDefinition(bundle);
    const expected=Object.entries(bundle.definition.extensions!.scripts!).filter(([,entry])=>entry.enabled).map(([phase,entry])=>({phase,description:entry.description}));
    assert.deepEqual(buildUpdateView(compiled,bundle.definition.initial,'before').scripts,expected);
    assert.deepEqual(buildDescriptionView(compiled).scripts,expected);
    bundle.definition.extensions!.scripts!.calculate!.enabled=false;
    assert.equal(buildUpdateView(compileDefinition(bundle),bundle.definition.initial).scripts!.some(entry=>entry.phase==='calculate'),false);
});

test('X6/X7: local authorization follows card and source digest; revoke and deletion clear it', async () => {
    const bundle = extensionExample(), settings: {state3ExtensionTrust?: Record<string,string>} = {};
    const characters = [{avatar:'one.png',name:'One'},{avatar:'two.png',name:'Two'}];
    let characterId = 0, confirmations = 0;
    const source = ts.transpileModule(readFileSync(new URL('../extensions/trust.ts', import.meta.url), 'utf8'),
        {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText.replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'');
    const trust = runInNewContext(source+'\n({authorizeExtensions,revokeExtensionTrust,assertExtensionTrust,extensionTrust})', {
        extension_settings:{LittleWhiteBox:settings}, getContext:()=>({characters,characterId}), saveSettingsDebounced(){},
        digest,reject,requestExtensionConsent:async()=>{confirmations++;return true;},
    });
    await Promise.all([trust.authorizeExtensions(bundle), trust.authorizeExtensions(bundle)]);
    assert.equal(confirmations,1);
    bundle.scripts!.calculate='() => []'; await trust.authorizeExtensions(bundle); assert.equal(confirmations,1);
    const previous = [...characters]; characters.length=0;
    assert.ok(settings.state3ExtensionTrust?.['one.png']); characters.push(...previous);
    bundle.scripts!.prepare='return {roll:4};'; await trust.authorizeExtensions(bundle); assert.equal(confirmations,2);
    characterId=1; await trust.authorizeExtensions(bundle); assert.equal(confirmations,3);
    trust.revokeExtensionTrust(); assert.equal(settings.state3ExtensionTrust?.['two.png'],undefined);
    characters.splice(0,1); trust.revokeExtensionTrust('one.png'); assert.equal(settings.state3ExtensionTrust,undefined);
});

test('X5/X6: cancelled host code stops at await and the example executes using its real inputs', async t => {
    const bundle=extensionExample(), controller=new AbortController();
    let effects=0, release!:()=>void;
    const pending=new Promise<void>(resolve=>{release=resolve;});
    const host={authorize:async()=>{},context:()=>({pending,effect(){effects++;}}),passage:()=>''};
    bundle.tools!.inspect_party='await ctx.pending; ctx.effect(); return null;';
    const run=createExtensionRun(bundle,{state:bundle.definition.initial,target:{floor:0,swipeId:0},assertCurrent(){}},host);
    const call=run.tool('inspect_party',{},'before',controller.signal); await new Promise(resolve=>setImmediate(resolve));
    controller.abort(); release(); await assert.rejects(call); assert.equal(effects,0);
    const example=diceExample();
    const originalDocument=globalThis.document, originalEvent=globalThis.CustomEvent;
    globalThis.document={dispatchEvent(){effects++;return true;}} as unknown as Document;
    globalThis.CustomEvent=class { constructor(public type:string,public options:unknown){} } as unknown as typeof CustomEvent;
    t.after(()=>{globalThis.document=originalDocument;globalThis.CustomEvent=originalEvent;});
    const active=createExtensionRun(example,{state:example.definition.initial,target:{floor:0,swipeId:0},assertCurrent(){}},host);
    const prepared=await active.prepare(march); assert.ok((prepared as {roll:number}).roll>=1);
    const result=accepted(await settle(compileDefinition(example),example.definition.initial,march,{prepared}));
    await active.committed(result); assert.equal(effects,1);
});

test('X7: complete package round trip, disabled sources and deletion preserve conflict identity', () => {
    const bundle=extensionExample(), root='local/cards/example.png/';
    bundle.definition.extensions!.tools!.inspect_party.enabled=false;
    const files=projectVariableFiles(root,bundle);
    assert.deepEqual(variableBundleFromFiles(root,files),bundle);
    delete bundle.definition.extensions!.tools!.inspect_party; delete bundle.tools!.inspect_party;
    delete bundle.tools;
    const edited=files.filter(file=>!file.path.includes('/tools/')).map(file=>file.path.endsWith('/definition.json')?{...file,content:JSON.stringify(bundle.definition)}:file);
    const original=extensionExample(); original.definition.extensions!.tools!.inspect_party.enabled=false;
    assert.deepEqual(prepareVariableWrite(root,edited,original).bundle,bundle);
    const remote=extensionExample(); remote.scripts!.prepare='return {roll:6};';
    assert.throws(()=>prepareVariableWrite(root,edited,remote));
});

async function updaterHarness(stage:'before'|'after', answers:AgentChatResult[], api?: PublicAgentApi, observe?: ObserveUpdate) {
    const h=await harness(), tasks:AgentChatInput[]=[], reservations:AgentChatInput[]=[];
    const ctx={chat:[{mes:'March.',is_user:stage==='before'}]};
    const source=ts.transpileModule(readFileSync(new URL('../model/updater.ts',import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText.replace(/^import .*;\r?\n/gm,'').replace(/^export /gm,'');
    const factory=runInNewContext(source+'\ncreateState3Updater',{
        getContext:()=>ctx, latestUserIndex:()=>0, captureContext:async(_ctx:unknown,_target:unknown,task:AgentChatInput)=>{reservations.push(task);return {};}, exposeVariableReads:()=>()=>{}, passageText:(text:string)=>text,
        compileDefinition,buildUpdateTask,SUBMIT_TOOL:'write',variableModel:async()=>({modelId:(await api?.getStatus?.())?.main.id,label:'main'}),reject,diagnostic,digest,modelSource,beforeOutcome,beforeReceipt,beforeFloorOutcome,
        mergeAbortSignals,activeTools,TOOL_CALL_LIMIT,correctionTask,handoffReceipt,AbortController,structuredClone,createUpdateRetries, diagnosticFacts, needsModel, checkOperands, rejectedSubmission, revise, revisionTask, TOOL_ARGUMENTS_INVALID,
        window:{xiaobaixAgent:api??{openSession:async()=>({chat:async(task:AgentChatInput)=>{tasks.push(task);return answers.shift();},
            toolResult:(call:{id:string},value:Json)=>({role:'tool',tool_call_id:call.id,content:JSON.stringify(value)}),dispose(){}})}},
    });
    const phases:string[]=[];
    const updater=factory({service:h.service,adapter:h.adapter,observe,available(){},track(_index:number,_stage:string,phase:string){phases.push(phase);}});
    return {...h,tasks,reservations,updater,phases};
}
const response=(calls:{name:string;arguments:string;id?:string}[]):AgentChatResult=>({completion:'complete',truncated:false,text:'',toolCalls:calls,
    reply:{role:'assistant',content:'',tool_calls:calls.map((call,index)=>({id:call.id||String(index),type:'function',function:{name:call.name,arguments:call.arguments}}))},usage:{}} as AgentChatResult);
const write=(input:unknown[])=>({name:'write',arguments:JSON.stringify(input.length ? {state:input} : {state:[],noChangeReason:'The party rested without marching.'})});
const tool={name:'inspect_party',id:'lookup',arguments:'{}'};

// A revised choice cannot inherit a price bound to the first one. Unbound facts
// stay usable across the same change without another draw or external request.
test('preparation separates fixed facts from a quote selected using the rejected submission', async () => {
    const buy = (id:string) => ({action:'buy',params:{id}});
    for (const partial of [true,false]) {
        const patch = partial ? {draft:1,targets:[{replace:0}]} : undefined;
        const answers = () => [response([write([buy('A')])]), response([{name:'write',arguments:JSON.stringify({state:[buy('B')],patch})}])];
        for (const bound of [true,false]) {
            const h = await updaterHarness('after',answers());
            h.bundle.definition.actions.push({ id:'buy',title:'Buy',description:'Buy',stages:['after'],
                parameters:{type:'object',properties:{id:{type:'string'}},required:['id']}, conversions:[],
                requires:{op:'ne',args:[{param:['id']},{literal:'A'}]}, effects:[{path:['party','roll'],value:{literal:1}}] });
            h.bundle.scripts!.prepare = bound
                ? 'ctx.prepare++; return {price:input[0].params.id === "A" ? 1 : 6};'
                : 'ctx.prepare++; return {prices:{A:1,B:6}};';
            h.bundle.scripts!.calculate = '({submission,prepared}) => [{op:"inc",path:["party","stamina"],delta:-(prepared.price ?? prepared.prices[submission[0].params.id])}]';
            h.setCard(h.bundle);
            const before = h.saved();
            const result = await h.updater.update({index:0});
            assert.equal(h.counters.prepare,1);
            if (bound) {
                assert.equal(result.ok,false);
                assert.equal(result.diagnostics[0].code,'prepared-stale');
                assert.deepEqual(h.saved(),before);
            } else {
                assert.deepEqual(accepted(result).state,{party:{stamina:4,roll:1}});
            }
        }
    }
    const h = await harness();
    h.bundle.scripts!.prepare = 'return {last:run.tools.at(-1)?.output ?? null}';
    h.setCard(h.bundle);
    const staged = await h.service.stage();
    assert.ok((await staged.prepare([], 'after')).ok);
    await staged.extensions.tool('inspect_party',{},'after');
    const changed = await staged.prepare([], 'after');
    assert.ok(!changed.ok && changed.diagnostics[0].code === 'prepared-stale');
});

// A repair can remove a previously valid charge, change the rejected item, and keep
// an unchecked neighbour. Bad indices must not discard the draft or publish twice.
test('partial corrections address one rejected draft and publish only the complete repaired batch', async () => {
    const cost = { op: 'inc', path: ['party', 'stamina'], delta: -1 };
    const patch = (draft: number, targets: unknown[], state: unknown[], remove: number[] = []) =>
        response([{ name: 'write', arguments: JSON.stringify({ state, patch: { draft, targets, remove } }) }]);
    const broken = { ...cost, path: ['party', 'bad'] };
    const h = await updaterHarness('after', [
        response([write([cost, broken, {...cost, delta: -2}])]),
        patch(1, [{replace: 1}], [broken], [0]),
        patch(1, [{replace: 0}], [cost]),
        patch(2, [{replace: 0}, {before: 1}], [cost, {...cost, delta: -3}]),
    ]);
    const saved = h.counts().saves;
    const result = accepted(await h.updater.update({stage:'after',index:0}));
    assert.deepEqual(result.state, {party:{stamina:4,roll:0}});
    assert.equal(h.tasks.length,4);
    assert.equal(h.counts().saves, saved + 1);
    assert.equal(h.saved().records[0].entries.length,1);
    assert.deepEqual(h.counters,{prepare:1,after:1});
});

// A replacement or successful deletion retires the former charge, even when
// the explanation is missing. Reusing its indices would silently charge the player.
test('a stale patch cannot revive an abandoned update or review', async () => {
    const cost = { op: 'inc', path: ['party','stamina'], delta: -1 };
    const broken = { ...cost, path: ['party','bad'] };
    const submit = (args: object) => response([{ name: 'write', arguments: JSON.stringify(args) }]);
    for (const reviewing of [false, true]) {
        const note = reviewing ? { findings: 'Checked.' } : { noChangeReason: 'No charge.' };
        for (const replacement of [
            submit({ state: [] }),
            submit({ state: [], patch: { draft: 1, targets: [], remove: [0, 1] } }),
            submit({ state: [{ ...cost, delta: 0 }] }),
            response([{ name: 'write', arguments: '{"state":[' }]),
        ]) {
            const h = await updaterHarness('after', [
                ...(reviewing ? [response([write([])])] : []),
                submit({ ...note, state: [cost, broken] }), replacement,
                submit({ ...note, state: [], patch: { draft: 1, targets: [], remove: [1] } }),
                submit({ ...note, state: [] }),
            ]);
            if (reviewing) {accepted(await h.updater.update({ index: 0 }));}
            const before = h.saved(), saves = h.counts().saves;
            const review = reviewing ? { request: '', confirm: async () => true } : undefined;
            const result = accepted(await h.updater.update({ index: 0, review }));
            assert.deepEqual(result.state, before.state);
            assert.equal(h.counts().saves, saves + Number(!reviewing));
            const schema = h.tasks[Number(reviewing) + 2].tools!.find(t => t.function.name === 'write')!.function.parameters;
            assert.equal(Object.hasOwn(schema.properties as object, 'patch'), false);
        }
    }
});

// A lookup must retain the rejection that motivated it. Only the newest
// draft can accept edits, even if an intervening response had no draft.
test('a lookup keeps its correction context without reusing expired draft numbers', async () => {
    const cost = { op: 'inc', path: ['party','stamina'], delta: -1 };
    const broken = { ...cost, path: ['party','bad'] };
    const h = await updaterHarness('after', [
        response([write([cost, broken])]), response([tool]),
        response([{ name: 'write', arguments: '{"state":[]}' }]), response([write([broken])]),
        response([{ name: 'write', arguments: JSON.stringify({ state: [cost], patch: { draft: 2, targets: [{ replace: 0 }] } }) }]),
    ]);
    const result = accepted(await h.updater.update({ index: 0 }));
    assert.deepEqual(result.state, { party: { stamina: 9, roll: 0 } });
    const afterQuery = h.tasks[2].messages;
    assert.deepEqual(h.tasks[4].messages.slice(0, -1), [...afterQuery]);
    const lookup = afterQuery.at(-1);
    assert.ok(lookup?.role === 'tool');
    assert.equal(lookup.tool_call_id, tool.id);
    assert.deepEqual(h.counters, { prepare: 1, after: 1 });
});

// An unchanged quote must survive reordering JSON keys; exchanging operations
// changes the selected item and must still stop the transaction.
test('preparation uses JSON value equality without changing batch order', async () => {
    const h = await harness();
    h.bundle.scripts!.prepare = 'ctx.prepare++; return {quote:input[0].params.id};';
    h.setCard(h.bundle);
    const run = (await h.service.stage()).extensions;
    const a = { action: 'buy', params: { id: 'A', count: 1 } };
    const b = { action: 'buy', params: { id: 'B', count: 1 } };
    const first = await run.prepare([a,b], 'after');
    assert.deepEqual(await run.prepare([{ params: { count: 1, id: 'A' }, action: 'buy' },b], 'after'), first);
    await assert.rejects(run.prepare([b,a], 'after'), { code: 'prepared-stale' });
    assert.equal(h.counters.prepare, 1);
});

function offlineApi(toolMode: string, provider = 'openai-compatible', core = agentCore) {
    const settings = agentCore.normalizeAgentSettings({ currentPresetName: 'fixture', presets: { fixture: {
        provider, model: 'fixture', apiKey: 'offline', baseUrl: 'https://offline.invalid', toolMode,
        ...(provider === 'google-vertex' ? { vertex: { authMode: 'relay' } } : {}),
    } } });
    return createPublicAgentApi({ isEnabled: () => true, loadSettings: () => settings, loadCore: async () => core }).api;
}

// Only a real proposal settles. Skipping a rule or running one twice silently changes the cost.
test('review mounts the selected receipt, skips empty writes and commits only the approved preview', async () => {
    const path = ['party','stamina'];
    const charge = {op:'inc',path,delta:-1};
    const report = (findings: string, state: unknown[]) => response([{ name: 'write', arguments: JSON.stringify({ findings, state }) }]);
    const consistent = 'The full charge is recorded.', unclear = 'The passage does not specify the extra cost.';
    const missing = 'The extra step cost one stamina and was missed.';
    const h = await updaterHarness('after', [response([write([charge])]), report(consistent, []), report(unclear, []),
        response([write([charge])]), report('  ', [charge]), response([tool]), report(missing, [charge])]);
    h.bundle.scripts!.calculate = '() => [{op:"inc",path:["party","stamina"],delta:-2}]';
    h.bundle.definition.triggers = [{ id:'clock', description:'One step per batch.', timing:'batch',
        when:{op:'eq',args:[{get:['party','roll']},{before:['party','roll']}]},
        effects:[{path:['party','roll'],value:{op:'add',args:[{get:['party','roll']},{literal:1}]}}] }];
    h.setCard(h.bundle);
    accepted(await h.updater.update({index:0}));
    const original=h.saved();
    assert.deepEqual(original.state,{party:{stamina:7,roll:1}});
    // A request to check can be mistaken. Only a proposal with its own findings
    // may reach the player; blank/missing findings must never publish an edit.
    const shown: string[] = [];
    const review={request:'Check the charge',confirm:async (_preview: unknown, findings: string) => {shown.push(findings); return true;}};
    for (const note of [consistent, unclear]) {
        accepted(await h.updater.update({index:0,review}));
        assert.equal(shown.at(-1), note);
        assert.deepEqual(h.saved(),original);
    }
    assert.deepEqual(h.counters,{prepare:1,after:1});
    const ordinary = await harness();
    ordinary.load(original);
    const expected = accepted(await ordinary.service.apply([charge], {stage:'after'}));
    const result=accepted(await h.updater.update({index:0,review}));
    assert.deepEqual(shown, [consistent, unclear, missing]);
    assert.deepEqual(result.state, expected.state);
    assert.deepEqual(result.changes, expected.changes);
    assert.deepEqual(result.state,{party:{stamina:4,roll:2}});
    assert.deepEqual(h.counters,{prepare:2,after:2});
    assert.deepEqual(result.extensions!.calls.map((call: ExtensionTrace) => call.kind), ['tool','prepare','calculate','committed']);
    assert.equal(h.saved().records[0].entries.length,2);
    assert.equal('findings' in h.saved().records[0].entries[1],false);
    for (const task of [h.reservations.at(-1)!,h.tasks.at(-1)!]) {
        const schema = task.tools!.find(tool => tool.function.name === 'write')!.function.parameters;
        assert.deepEqual(Object.keys(schema.properties as object), ['findings', 'state']);
        assert.deepEqual(schema.required, ['findings', 'state']);
        const data = (name:string) => JSON.parse(task.tools!.find(tool=>tool.function.name===name)!.function.description!.split('\n\n').at(-1)!);
        const material = data('read_manuscript').review;
        assert.equal(material.request,review.request);
        assert.deepEqual(material.entries[0].changes.find((change: {path:string[]})=>change.path.at(-1)==='stamina'),{path,before:10,after:7,removed:false});
        assert.deepEqual(data('read_writing_guide').state,original.state);
    }
});

// A follow-up can touch the same field twice. A partial undo leaves an invisible balance error.
test('review with a prepared action undoes its own script writes together, even after reload', async () => {
    const report = response([{name:'write',arguments:JSON.stringify({findings:'A march was missing.', state:march})}]);
    const h = await updaterHarness('after', [report]);
    h.bundle.definition.actions[0].stages = ['before','after'];
    h.bundle.scripts!.committed = 'ctx.after++; if (input.actions.length) for (const delta of [1,2]) await run.apply([{op:"inc",path:["party","stamina"],delta}]);';
    h.setCard(h.bundle);
    accepted(await h.service.apply([], {stage:'after',source:'model:after'}));
    const original = h.saved();
    const result = accepted(await h.updater.update({index:0,review:{request:'',confirm:async (preview: Success) => {
        assert.deepEqual(preview.state,{party:{stamina:8,roll:3}});
        assert.deepEqual(h.saved(),original);
        return true;
    }}}));
    assert.deepEqual(result.state,{party:{stamina:11,roll:3}});
    assert.equal(h.counters.after,2);
    h.load(JSON.parse(JSON.stringify(h.saved())));
    accepted(await h.service.undo());
    assert.deepEqual(h.saved().state,original.state);
    assert.deepEqual(h.saved().records,original.records);
    await assert.rejects(h.service.apply([], {source:'script:committed'}), {code:'source-reserved'});
});

// A zero-delta action can still own a follow-up. Conversely, a script rejection
// must never offer a confirmable preview or publish part of the proposal.
test('a review follows ordinary validation and distinguishes a proposed action from an empty report', async () => {
    const check = {action:'check',params:{}};
    const report = response([{name:'write',arguments:JSON.stringify({findings:'A check was missed.',state:[check]})}]);
    const h = await updaterHarness('after',[report,report]);
    h.bundle.definition.actions.push({id:'check',title:'Check',description:'Check',stages:['after'],conversions:[],
        parameters:{type:'object',properties:{}}, requires:{literal:true}, effects:[{path:['party','roll'],value:{literal:0}}]});
    h.bundle.scripts!.committed = 'if(input.actions.length) return await run.apply([{op:"inc",path:["party","stamina"],delta:-1}]);';
    h.setCard(h.bundle);
    accepted(await h.service.apply([],{stage:'after',source:'model:after'}));
    const approved = accepted(await h.updater.update({index:0,review:{request:'',confirm:async (preview:Success) => {
        assert.deepEqual(preview.changes,[]);
        return true;
    }}}));
    assert.deepEqual(approved.state,{party:{stamina:9,roll:0}});
    h.bundle.scripts!.calculate = '() => [{op:"inc",path:["party","stamina"],delta:-20}]';
    h.setCard(h.bundle);
    const before = h.saved();
    const expected = await h.service.apply([check],{stage:'after'});
    assert.equal(expected.ok,false);
    const denied = await h.updater.update({index:0,review:{request:'',confirm:async () => assert.fail('invalid proposal')}});
    assert.equal(denied.ok,false);
    assert.deepEqual(denied.diagnostics,expected.diagnostics);
    assert.deepEqual(h.saved(),before);
});

// Only the corrected batch may change the save. Guessing which earlier
// edits to keep can corrupt the card's result or buy an unnecessary retry.
test('corrections execute the complete replacement once, under the same card rules as a first write', async () => {
    const cost = {op:'inc', path:['party','stamina'], delta:-1};
    const wrong = {op:'remove', path:['party','typo']};
    const mark = {op:'set', path:['party','roll'], value:1};
    const fire = {action:'fire', params:{}};
    const rest = {...cost, delta:0};
    for (const [steps, stamina, roll] of [
        [[write([cost, wrong]), write([mark])], 10, 1],
        [[write([cost, wrong]), write([cost])], 9, 0],
        [[write([cost, wrong]), write([fire])], 9, 1],
        [[write([cost, fire])], 8, 1],
        [[write([cost, wrong]), write([cost, fire])], 8, 1],
        [[write([cost, wrong]), write([fire, cost])], 8, 1],
        [[write([cost, wrong]), write([])], 10, 0],
        [[write([rest]), {name:'write',arguments:JSON.stringify({state:[rest],noChangeReason:'rest'})}], 10, 0],
        [[write([cost, {...mark,delta:2}]), write([mark])], 10, 1],
        [[write([wrong]), write([{...cost,delta:-100}]), write([cost])], 9, 0],
        [[write([{...fire,...cost}]),write([cost])],9,0],
    ] as const) {
        const h = await updaterHarness('after',steps.map(step => response([step])));
        h.bundle.definition.access.push({path:mark.path, direct:true, stages:['after'], description:'Hit marker.'});
        h.bundle.definition.actions.push({ id:'fire', title:'Fire', description:'Use one stamina and mark hit.', stages:['after'],
            parameters:{type:'object',properties:{}}, conversions:[], requires:{literal:true}, effects:[
                {path:cost.path,value:{op:'subtract',args:[{get:cost.path},{literal:1}]}}, {path:mark.path,value:{literal:1}},
            ] });
        h.setCard(h.bundle);
        const result = accepted(await h.updater.update({stage:'after',index:0}));
        assert.deepEqual(result.state, {party:{stamina,roll}});
        assert.deepEqual(h.saved().state, result.state);
        assert.equal(h.tasks.length,steps.length);
        assert.deepEqual(h.counters,{prepare:1,after:1});
        assert.equal(h.saved().records[0].entries.length,1);
    }
});

// No decision to buy. Local-only stages must still run the scripts and save once.
test('no model choices runs locally with scripts, no session or context capture', async () => {
    const h = await updaterHarness('after', [], {openSession() {throw Error('unexpected request');}} as unknown as PublicAgentApi);
    h.bundle.definition.access[0].direct = false;
    h.bundle.definition.extensions!.tools!.inspect_party.enabled = false;
    h.bundle.scripts!.calculate = '() => [{op:"inc",path:["party","stamina"],delta:-2}]';
    h.setCard(h.bundle);
    const result = accepted(await h.updater.update({stage:'after',index:0}));
    assert.deepEqual(result.state, {party:{stamina:8,roll:0}});
    assert.deepEqual(h.counters,{prepare:1,after:1});
    assert.deepEqual(h.saved().state,result.state);
    assert.equal(h.reservations.length,0);
});

// Both transports must carry the explanation without billing for a correction or changing the card script input.
test('native and simplified writes accept explained empty batches and pass only operations to the card', async t => {
    const args = write([]).arguments;
    let sends = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        const payload = ++sends === 1 ? args : JSON.stringify({ input_json: args });
        return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '',
            tool_calls: [{ id: 'rest', type: 'function', function: { name: 'write', arguments: payload } }],
        } }] });
    });
    for (const mode of ['native', 'native-simple']) {
        const h = await updaterHarness('after', [], offlineApi(mode));
        const result = accepted(await h.updater.update({ stage: 'after', index: 0 }));
        const script = result.extensions!.calls.find((call: ExtensionTrace) => call.kind === 'calculate')!;
        assert.deepEqual((script.input as { submission: unknown }).submission, []);
        assert.equal(result.extensions!.modelRequests, 1);
    }
    assert.equal(sends, 2);
});

// Invalid envelopes and broken arguments must be correctable without an extra manual run.
test('both wire modes correct malformed tools and count only actual dispatches', async t => {
    let sends = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        const n = ++sends;
        const args = write([{op:'inc',path:['party','stamina'],delta:-2}]).arguments;
        const payload = n % 3 === 1 ? '{"state":[' : n % 3 === 2 ? JSON.stringify({state:[]})
            : n === 3 ? args : JSON.stringify({input_json:args});
        return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:'',
            tool_calls:[{id:'w',type:'function',function:{name:'write',arguments:payload}}]}}]});
    });
    for (const mode of ['native','native-simple']) {
        const h = await updaterHarness('after', [], offlineApi(mode));
        const result = accepted(await h.updater.update({stage:'after',index:0}));
        assert.deepEqual(result.state,{party:{stamina:8,roll:0}});
        assert.equal(result.extensions!.modelRequests,3);
        assert.deepEqual(h.counters,{prepare:1,after:1});
    }
    assert.equal(sends,6);
});

// An invalid argument must go only to its own correction. Misclassifying a
// broken envelope as a rule error buys retries without a usable diagnosis.
test('native arguments and both simple layers retain the correct syntax fault through the Agent API', async t => {
    const bodies: string[] = [];
    let payload = '';
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
        bodies.push(await new Request(input, init).text());
        return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '',
            tool_calls: [{ id: 'w', type: 'function', function: { name: 'write', arguments: payload } }] } }] });
    });
    for (const [mode, field, raw, kind] of [
        ['native', 'arguments', '{"state":["secret\\q"]}', 'invalid-escape'],
        ['native', 'arguments', '{"state":[]}{"secret":1}', 'trailing-data'],
        ['native-simple', 'arguments', '{"input_json":"secret', 'unclosed-string'],
        ['native-simple', 'input_json', '{"state":["secret"]', 'unclosed-object'],
    ] as const) {
        bodies.length = 0;
        payload = field === 'input_json' ? JSON.stringify({ input_json: raw }) : raw;
        const h = await updaterHarness('after', [], offlineApi(mode));
        const original = h.saved();
        const result: Result = await h.updater.update({ stage: 'after', index: 0 });
        assert.equal(result.ok, false);
        assert.equal(bodies.length, 4);
        for (const body of bodies.slice(1)) {
            const message = JSON.parse(body).messages.at(-1).content;
            const { errors: [error] } = JSON.parse(message.slice(message.indexOf('\n\n') + 2));
            assert.equal(error.arguments, raw);
            assert.equal(error.syntax.field, field);
            assert.equal(error.syntax.kind, kind);
        }
        assert.equal(result.diagnostics[0].syntax?.repeat?.match, 'identical');
        assert.equal(JSON.stringify(result).includes('secret'), false);
        assert.deepEqual(h.saved(), original);
        assert.equal(h.counters.prepare, 0);
    }
});

// A short order can violate the same long enum at every index. Copying the
// catalog into each issue floods paid corrections and used to evict the scene.
test('the card owns large choice lists; each rejected field remains diagnosable without copying them', async () => {
    const choices = Array.from({ length: 1000 }, (_, i) => '商品' + String(i).padStart(4, '0'));
    const state = [{ action: 'purchase', params: { goods: choices.slice(0, 60).map(item => item.replace('商品', '货物')) } }];
    const call = write(state);
    assert.ok(new TextEncoder().encode(call.arguments).length < 1024);
    let basis!: Basis;
    const checks: ReturnType<typeof attemptCheck>[] = [];
    const h = await updaterHarness('after', Array.from({ length: 4 }, () => response([call])), undefined, (_index, event) => {
        if ('staged' in event) {basis = event.staged;}
        else {checks.push(attemptCheck(event.point, event.result));}
    });
    h.bundle.definition.actions.push({ id: 'purchase', title: 'Buy', description: 'Buy', stages: ['after'],
        parameters: { type: 'object', properties: { goods: { type: 'array', items: { type: 'string', enum: choices } } }, required: ['goods'] },
        conversions: [], requires: { literal: true }, effects: [{ path: ['party', 'roll'], value: { literal: 1 } }] });
    h.setCard(h.bundle);
    const failure: Result = await h.updater.update({ stage: 'after', index: 0 });
    assert.equal(checks.length, 4);
    for (const task of h.tasks.slice(1)) {
        const content = String(task.messages.at(-1)!.content);
        const { errors } = JSON.parse(content.slice(content.indexOf('\n\n') + 2));
        assert.deepEqual(errors[0].items[0].item, state[0]);
        assert.equal(JSON.stringify(errors).includes(choices[0]), false);
    }
    const record = detachFailure(failureRecord({ stage: 'after', finished: true, steps: checks.flatMap(check => [
        { phase: 'sent', at: 1 }, { phase: 'submitted', at: 2, submission: { state: structuredClone(state) }, check },
    ]) }, basis, failure.diagnostics, false));
    assert.equal('bundle' in record, false);
    assert.equal(JSON.stringify(record).includes(choices[0]), false);
    assert.equal(record.attempts[0].submission!.state[0], record.attempts[3].submission!.state[0]);
    for (const { check } of record.attempts) {
        const fields = check!.diagnostics[0].parameters!;
        assert.equal(fields.length, 60);
        assert.deepEqual(fields[59].path, ['goods', '59']);
        assert.equal(fields[59].keyword, 'enum');
    }
    assert.equal((await replayRecord(record, basis.bundle)).status, 'reproduced');
});

// The wire format must not decide whether an already paid batch can be replayed.
test('both wire modes preserve engine parameter errors for replay and regression export', async t => {
    const state = [{ op: 'inc', path: ['party', 'stamina'], delta: -1 }, { action: 'buy', params: { age: '40' } }];
    let payload = '';
    t.mock.method(globalThis, 'fetch', async () => Response.json({ choices: [{ finish_reason: 'tool_calls',
        message: { role: 'assistant', content: '', tool_calls: [{ id: 'w', type: 'function', function: { name: 'write', arguments: payload } }] } }] }));
    for (const mode of ['native', 'native-simple']) {
        const batches = [
            { batch: state, expected: ['action-parameters'] },
            { batch: [state[0], { ...state[1], reason: 5, path: ['party'] }], expected: ['invalid-reason', 'conflicting-operands', 'action-parameters'] },
            { batch: [state[0], { ...state[1], params: { age: 40 }, reason: 5 }], expected: ['invalid-reason'] },
        ];
        let basis!: Basis;
        const checks: ReturnType<typeof attemptCheck>[] = [];
        const h = await updaterHarness('after', [], offlineApi(mode), (_index, event) => {
            if ('staged' in event) {basis = event.staged;}
            else {checks.push(attemptCheck(event.point, event.result));}
        });
        h.bundle.definition.actions.push({ id: 'buy', title: 'Buy', description: 'Buy', stages: ['after'],
            parameters: { type: 'object', properties: { age: { type: 'integer' } }, required: ['age'] }, conversions: [],
            requires: { literal: true }, effects: [{ path: ['party', 'roll'], value: { literal: 1 } }] });
        h.setCard(h.bundle);
        for (const { batch, expected } of batches) {
            const args = write(batch).arguments;
            payload = mode === 'native' ? args : JSON.stringify({ input_json: args });
            checks.length = 0;
            const result: Result = await h.updater.update({ stage: 'after', index: 0 });
            assert.equal(checks.length, 4);
            for (const check of checks) {
                assert.deepEqual(itemChecks(check)![1].diagnostics!.map(issue => issue.reason ?? issue.code), expected);
            }
            const record = failureRecord({ stage: 'after', finished: true, steps: checks.flatMap(check => [
                { phase: 'sent', at: 1 }, { phase: 'submitted', at: 2, submission: { state: batch }, check },
            ]) }, basis, result.diagnostics, false);
            const replay = await replayRecord(record, basis.bundle);
            assert.equal(replay.status, 'reproduced');
            assert.deepEqual('statuses' in replay && replay.statuses, ['static-passed', 'rejected']);
            if (batch === state) {assert.equal((await regressionCase(record, basis.bundle)).cases[0].steps[0].input.length, 2);}
            else {await assert.rejects(regressionCase(record, basis.bundle), { code: 'failure-no-check' });}
        }
        if (mode === 'native-simple') {
            const buy = h.bundle.definition.actions.at(-1)!;
            buy.parameters = { type: 'object', properties: { age: { type: 'integer' }, roll: { type: 'integer' } }, required: ['age', 'roll'] };
            buy.conversions = [{ path: ['roll'], value: { literal: 1 } }];
            h.setCard(h.bundle);
            const item = { action: 'buy', params: { age: '40' }, reason: 5 };
            payload = JSON.stringify({ input_json: write([item]).arguments });
            checks.length = 0;
            await h.updater.update({ stage: 'after', index: 0 });
            assert.equal(checks[0].point, 'submission');
            const issues = itemChecks(checks[0])![0].diagnostics!;
            assert.deepEqual(issues.map(issue => issue.reason), ['invalid-reason', 'invalid-arguments']);
            assert.ok(Array.isArray(issues[1].errors) && issues[1].errors.some(error => error.instancePath === '/params/age'));
        }
        assert.equal(h.counters.prepare, 0);
    }
});

// A decoded rejection is editable, never executable. Leaving a malformed item
// untouched must still fail the complete tool contract before scripts or saving.
test('a simplified write can repair by index and validates all retained items before one commit', async t => {
    const cost = {op:'inc',path:['party','stamina'],delta:-1};
    const submissions = [
        { state:[cost,{...cost,delta:'-2'},{...cost,reason:5}] },
        { state:[{...cost,delta:-2}], patch:{draft:1,targets:[{replace:1}]} },
        { state:[cost], patch:{draft:2,targets:[{replace:2}]} },
    ];
    let sends = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        const payload = JSON.stringify({input_json:JSON.stringify(submissions[sends++])});
        return Response.json({choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:'',
            tool_calls:[{id:'w',type:'function',function:{name:'write',arguments:payload}}]}}]});
    });
    const h = await updaterHarness('after', [], offlineApi('native-simple'));
    const saved = h.counts().saves;
    const result = accepted(await h.updater.update({stage:'after',index:0}));
    assert.deepEqual(result.state,{party:{stamina:6,roll:0}});
    assert.equal(sends,3);
    assert.equal(h.counts().saves,saved+1);
    assert.deepEqual(h.counters,{prepare:1,after:1});
});

// Real adapter fallbacks must share the model budget, or four attempts can bill eight sends.
test('host native tool fallback and empty replies share four sends', async () => {
    let sends = 0;
    const hostClient = {
        buildHostChatCompletionGenerateRequest() {throw Error('unexpected inspection');},
        streamHostChatCompletion() {throw Error('unexpected stream');},
        async createHostChatCompletion(body: unknown, options: { onRequest(request: unknown): void }) {
            options.onRequest({body});
            if (++sends % 2) {throw new Error("Cannot read properties of null (reading 'function')");}
            return {choices:[{finish_reason:'stop', message:{role:'assistant',content:''}}]};
        },
    };
    const api = offlineApi('native', 'sillytavern-openai-compatible', {
        ...agentCore, createAgentAdapter: config => agentCore.createAgentAdapter(config, {hostClient}),
    });
    const h = await updaterHarness('after', [], api);
    const initial = h.saved(), result = await h.updater.update({ stage: 'after', index: 0 });
    assert.equal(sends, 4); assert.equal(result.extensions.modelRequests, sends);
    assert.equal(result.ok, false); assert.deepEqual(h.saved(), initial);
});

// Transport retries must repeat only the unanswered turn. Replaying a tool or
// publishing twice would duplicate card effects; an explicit quota error must stop.
test('public Agent retries the pending turn after a tool and honors quota codes over HTTP 429', async t => {
    const bodies: string[] = [];
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
        bodies.push(await new Request(input, init).text());
        if (bodies.length === 2) {return Response.json({ error: { message: 'temporary' } }, { status: 503, headers: { 'retry-after-ms': '1' } });}
        if (bodies.length >= 4) {return Response.json({ error: { code: 'insufficient_user_quota', message: 'account exhausted' } },
            { status: 429, headers: { 'retry-after-ms': '1' } });}
        const call = bodies.length === 1 ? tool : write([]);
        return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '',
            tool_calls: [{ id: 'call' + bodies.length, type: 'function', function: { name: call.name, arguments: call.arguments } }] } }] });
    });
    const h = await updaterHarness('after', [], offlineApi('native'));
    const result = accepted(await h.updater.update({ stage: 'after', index: 0 }));
    assert.equal(bodies.length, 3);
    assert.deepEqual(JSON.parse(bodies[1]).messages, JSON.parse(bodies[2]).messages);
    assert.equal(result.extensions!.calls.filter((call: ExtensionTrace) => call.kind === 'tool').length, 1);
    assert.deepEqual(h.counters, { prepare: 1, after: 1 });
    const denied = await updaterHarness('after', [], offlineApi('native'));
    const initial = denied.saved();
    const failure = await denied.updater.update({ stage: 'after', index: 0 });
    assert.equal(failure.ok, false);
    assert.equal(bodies.length, 4);
    assert.equal(failure.diagnostics[0].cause.code, 'insufficient_user_quota');
    assert.deepEqual(denied.saved(), initial);
});

// Provider failures must stop before submission correction: extra requests and
// publishing an empty settlement would both lose the player's original result.
test('in-band quota errors and long Vertex cooldowns reach settlement intact on one send', async t => {
    const quota = { code: 'insufficient_user_quota', message: 'quota unavailable [Q17]' };
    const busy = { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'busy [Q18]' };
    let sends = 0, response: Response;
    t.mock.method(globalThis, 'fetch', async () => {sends++; return response.clone();});
    for (const [provider, body] of [
        ['openai-compatible', { error: quota }],
        ['openai-responses', { status: 'failed', output: [], error: quota }],
        ['google-vertex', { error: busy }],
    ] as const) {
        sends = 0;
        response = Response.json(body, provider === 'google-vertex' ? { status: 429, headers: { 'Retry-After': '60' } } : {});
        const h = await updaterHarness('after', [], offlineApi('native', provider));
        const initial = h.saved();
        const result = await h.updater.update({ stage: 'after', index: 0 });
        assert.equal(sends, 1, provider);
        assert.equal(result.ok, false);
        const issue = result.diagnostics[0];
        assert.equal(issue.code, 'model-request');
        assert.equal(issue.cause.message, body.error.message);
        if (provider === 'google-vertex') {
            assert.equal(issue.cause.status, 429);
            assert.equal(issue.retryAfterMs, 60000);
        } else {assert.equal(issue.cause.code, quota.code);}
        assert.deepEqual(h.saved(), initial);
    }
});

test('Responses compatibility, rate limiting and empty submissions share four sends', async t => {
    let sends = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        sends++;
        if (sends === 1) {return Response.json({ error: { message: 'busy' } }, { status: 429, headers: { 'retry-after-ms': '1' } });}
        return Response.json({ id: 'fixture', object: 'response', status: 'completed', output: [] });
    });
    const h = await updaterHarness('after', [], offlineApi('native', 'openai-responses'));
    const initial = h.saved(), result = await h.updater.update({ stage: 'after', index: 0 });
    assert.equal(sends, 4); assert.equal(result.extensions.modelRequests, sends);
    assert.equal(result.ok, false); assert.deepEqual(h.saved(), initial);
});

// The real card supplies the roll. Checking its result before preparation loses
// a valid move; accepting an invalid result would corrupt the saved state.
test('simplified wire lets march prepare its own die and settlement checks the converted value', async t => {
    let requests = 0;
    t.mock.method(globalThis, 'fetch', async (input:RequestInfo, init?:RequestInit) => {
        const req = new Request(input, init);
        assert.equal(new URL(req.url).hostname, 'offline.invalid');
        requests++;
        return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '',
            tool_calls: [{ id: 'march', type: 'function', function: { name: 'write', arguments: JSON.stringify({ input_json: JSON.stringify({ state: march }) }) } }],
        } }] });
    });
    const h = await updaterHarness('before', [], offlineApi('native-simple'));
    const card = diceExample(); card.scripts!.prepare = h.bundle.scripts!.prepare; card.scripts!.committed = h.bundle.scripts!.committed;
    h.setCard(card);
    const result = accepted(await h.updater.update({stage:'before',index:0}));
    assert.deepEqual(result.state, {party:{stamina:7,roll:3}}); assert.deepEqual(h.saved().state, result.state);
    assert.deepEqual(h.counters,{prepare:1,after:1}); assert.equal(requests,1);
    const invalid = await updaterHarness('before', [], offlineApi('native-simple'));
    card.scripts!.prepare = 'ctx.prepare++; return {roll:7};'; invalid.setCard(card);
    const before = invalid.saved(), rejected = await invalid.updater.update({stage:'before',index:0});
    assert.equal(rejected.ok,false); assert.equal(rejected.diagnostics[0].code,'action-parameters');
    assert.deepEqual(invalid.saved(),before); assert.deepEqual(invalid.counters,{prepare:1,after:0});
});

// Fabricated edits bias the model and waste context.
test('all modes reserve the same real card inputs without invented edits', async () => {
    const reservations = [];
    const initial = fixture(); accepted(await initial.service.enable(equipmentExample()));
    for (const mode of ['native','tagged-json','native-simple']) {
        const h = await updaterHarness('after', [], offlineApi(mode));
        h.load(initial.saved());
        const preview = await h.updater.previewRequest({stage:'after',index:0});
        const [reservation] = h.reservations;
        assert.equal(reservation.simpleNative?.examples, undefined);
        assert.equal(Boolean(preview.wireTools), mode === 'native-simple');
        reservations.push(JSON.stringify(reservation));
    }
    assert.equal(reservations[0],reservations[1]);
});

test('X1/X2: both stages use same-session tools, one correction and one preparation; mixed submission executes nothing', async () => {
    for(const stage of ['before','after'] as const){
        const replies=[response([tool]),response([write(stage==='before'?[{action:'march',params:{}}]:[]),tool]),response([write(stage==='before'?march:[])])];
        const h=await updaterHarness(stage,replies);
        const result=accepted(await h.updater.update({stage,index:0}));
        assert.equal(h.tasks.length,3); assert.equal(result.extensions!.modelRequests,3);
        assert.deepEqual(h.phases.filter(phase=>['prepare','committed'].includes(phase)),['prepare','committed']);
        assert.deepEqual(h.counters,{prepare:1,after:1});
        assert.equal(result.extensions!.calls.filter((call:ExtensionTrace)=>call.kind==='tool').length,1);
        assert.equal(h.tasks[1].messages.at(-1)!.role,'tool');
        assert.equal(h.tasks[1].messages.at(-2)!.role,'assistant');
    }
});

// Duplicate reads must share the correction budget without running card code.
test('X1: a repeated handoff call is corrected without running card code, then write settles', async () => {
    const repeat={name:'read_work_requirements',id:'again',arguments:'{}'};
    const h=await updaterHarness('before',[response([repeat]),response([write(march)])]);
    const result=accepted(await h.updater.update({stage:'before',index:0}));
    assert.equal(h.tasks.length,2); assert.equal(result.extensions!.calls.filter((call:ExtensionTrace)=>call.kind==='tool').length,0);
    assert.equal(h.phases.filter(phase => phase === 'correcting').length, 1);
    const together = await updaterHarness('before', [response([repeat,write(march)])]);
    accepted(await together.updater.update({stage:'before',index:0}));
    assert.equal(together.tasks.length,1);
    const loop = await updaterHarness('before', Array.from({length:5}, () => response([repeat])));
    const initial = loop.saved();
    assert.equal((await loop.updater.update({stage:'before',index:0})).ok,false);
    assert.equal(loop.tasks.length,4);
    assert.deepEqual(loop.saved(), initial);
});
test('X1: sixth tool call stops without publication and no-extension cards retain one request',async()=>{
    const h=await updaterHarness('before',Array.from({length:6},()=>response([tool])));
    const before=h.saved(); const result=await h.updater.update({stage:'before',index:0});
    assert.equal(result.ok,false); assert.equal(result.diagnostics[0].code,'extension-limit'); assert.deepEqual(h.saved(),before);
    assert.equal(h.tasks.length,6); assert.equal(result.extensions.calls.length,5);
    const plain=await updaterHarness('after',[response([write([])])]);
    delete plain.bundle.definition.extensions; delete plain.bundle.scripts; delete plain.bundle.tools;
    plain.bundle.definition.actions[0].conversions=[]; plain.setCard(plain.bundle);
    accepted(await plain.updater.update({stage:'after',index:0})); assert.equal(plain.tasks.length,1); assert.deepEqual(plain.counters,{prepare:0,after:0});
});

// Technical faults must not buy a correction request; scripted follow-ups cannot
// bypass stage rules or repeat their host operation (cost / corrupted state).
test('calculation faults stop after one model request; follow-ups retain their phase', async () => {
    for (const code of ['() => [{op:"inc",path:["party","stamina"],delta:"bad"}]',
        '() => [{op:"inc",path:["party","stamina"],delta:-100}]', '() => [{op:"set",path:["outside"],value:1}]']) {
        const h=await updaterHarness('before',[response([write(march)]),response([write(march)])]);
        h.bundle.scripts!.calculate=code; h.setCard(h.bundle);
        const initial=h.saved(), result=await h.updater.update({stage:'before',index:0});
        assert.equal(result.ok,false); assert.equal(result.diagnostics[0].code,'extension-calculation');
        assert.equal(h.tasks.length,1); assert.deepEqual(h.saved(),initial);
    }
    const corrected=await updaterHarness('after',[response([write([{op:'inc',path:['party','stamina'],delta:-100}])]),response([write([])])]);
    corrected.bundle.scripts!.calculate='() => [{op:"set",path:["party","roll"],value:2}]'; corrected.setCard(corrected.bundle);
    const correctedResult=accepted(await corrected.updater.update({stage:'after',index:0}));
    assert.equal(corrected.tasks.length,2); assert.deepEqual(correctedResult.state,{party:{stamina:10,roll:2}});
    const h=await harness();
    h.bundle.scripts!.committed='ctx.after++; return await run.apply([{op:"inc",path:["party","stamina"],delta:1}]);'; h.setCard(h.bundle);
    const result=accepted(await h.service.apply(march,{stage:'before'}));
    const nested=result.extensions!.calls.find(call=>call.kind==='committed')!.output as unknown as Result;
    assert.equal(nested.ok,false); assert.equal(nested.diagnostics[0].code,'direct-other-stage');
    assert.equal(h.counters.after,1); assert.equal(h.saved().records[0].entries.length,1);
});

test('missing preparation is rejected before save and simulated facts cannot enter a real commit', async () => {
    const h=await harness();
    h.bundle.definition.extensions!.scripts!.prepare!.enabled=false;
    assert.throws(()=>compileDefinition(h.bundle),error=>diagnostic(error).code==='prepared-unavailable');
    h.bundle.definition.extensions!.scripts!.prepare!.enabled=true;
    const before=h.saved();
    await assert.rejects(h.service.apply(march,{prepared:{roll:6}}),error=>diagnostic(error).code==='prepared-preview-only');
    assert.deepEqual(h.saved(),before); assert.deepEqual(h.counters,{prepare:0,after:0});
    accepted(await h.service.preview(march,{prepared:{roll:6}}));
    assert.deepEqual(h.counters,{prepare:0,after:0});
});
