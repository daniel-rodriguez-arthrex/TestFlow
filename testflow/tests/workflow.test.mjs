import assert from 'node:assert/strict'
import {test} from 'node:test'
import {alignRows, diffWords, stepLikeness, textLikeness} from '../src/diff.ts'
import {analysisSummary, executionChecks, publishHash, publishSelection, readRoute, markReviewed, readiness, workingBatch, reviewQueue, stepOrigins, writingChecks} from '../src/types.ts'
import pilot from './sample-case.json' with {type: 'json'}

test('writing checks flag invented labels, combined actions and borrowed setup', () => {
  const item = {id:'TC-WALL-002', bdd:[], preconditions:['A layout is routed (as in TC-WALL-001).'], steps:[
    ['Assign <SOURCE_A> to slot one and send the request.', '<SOURCE_A>', 'Source B appears'],
    ['Close and reopen the source selection.', '', 'The layout and source selection opens']]}
  assert.deepEqual(writingChecks(item), [
    'Replace invented labels with real names or descriptions: <SOURCE_A>, Source B.',
    'Split combined actions in step 1, 2.',
    'Set up this test on its own instead of relying on TC-WALL-001.'])
  assert.deepEqual(writingChecks({id:'TC-1', bdd:[], preconditions:[], steps:[
    ['On the matrix-app, tap the Displays tab.', '<MATRIX_IP>', 'Position and size match the layout']]}), [])
})

test('preserve unambiguous links across insertion, reordering and result edits', () => {
  const a=['Open','A','Visible'], b=['Select','B','Selected']
  assert.deepEqual(stepOrigins([a,b],[['Start','','Ready'],b,['Open','A','Displayed']]),[-1,1,0])
  assert.deepEqual(stepOrigins([a,a,b],[b,a]),[2,-1])
  assert.deepEqual(stepOrigins([a],[['Open','B','Visible']]),[-1])
})

test('execution review distinguishes missing instructions, product evidence and unresolved lab decisions', () => {
  const record = {kind:'research', current:true, source:'screen.md',
    body:'Label "Audit Logging" data-testid="audit-logging". Optimistic update.'}
  const item = {preconditions:['Blocked: choose a lab build'], controls:{}, steps:[
    ['Enable logging', '', 'The switch is on'], ['Perform the confirmed action', '', 'The confirmed outcome appears']]}
  assert.equal(executionChecks(item, [record]).length, 4)
  assert.equal(executionChecks(item, [{...record, excluded:1}]).length, 2)
  assert.equal(executionChecks(item, [{...record, current:false}]).length, 2)
  assert.equal(executionChecks(item, [{...record, state:'approved', proposal:'Other behavior'}]).length, 2)
  item.steps = [['Enable Audit Logging', '', 'The success notification appears']]
  assert.match(executionChecks(item, [record])[1], /static selector/)
  item.controls = {'1':'[data-testid="audit-logging"]'}
  assert.deepEqual(executionChecks(item, [record]), item.preconditions)
  record.body = '| Entry | Guide | Settings > Admin App. |\n| Feedback | Code | "Logging enabled". Optimistic change. |'
  item.steps = [['Open the logging setting', '', 'Off'], ['Enable logging', '', 'On']]
  assert.match(executionChecks(item, [record]).join(' '), /Settings > Admin App.*Logging enabled/)
  item.steps = [['Open Admin App', '', 'Settings'], ['Enable logging', '', '"Logging enabled" appears.']]
  assert.deepEqual(executionChecks(item, [record]), item.preconditions)
})

const bug = 'ACTMG2-42'
const first = {bug, id: 'TC-001', review: 'Draft', local: true}
const second = {...first, id: 'TC-002', review: 'Reviewed'}
const last = {...first, id: 'TC-003'}
const cases = [first, second, last]

test('analysis distinguishes incomplete batches, resolved repairs and linked tests', () => {
  const done = result => ({state: 'done', key: bug, result})
  assert.equal(analysisSummary(done({items: []}), 1), `${bug}: 1 draft needs repair`)
  assert.equal(analysisSummary(done({items: [first]}), 2), `${bug}: 1 saved, 2 drafts need repair`)
  assert.equal(analysisSummary(done({repairs: [first]}), 0), '')
  assert.equal(analysisSummary(done({items: [first]}), 0), `Draft ready for ${bug}`)
  assert.equal(analysisSummary(done({items: cases}), 0), `3 drafts ready for ${bug}`)
  assert.equal(analysisSummary(done({existing: 'ACTMG2-98'}), 0), `Existing tests for ${bug}`)
  assert.equal(analysisSummary(done({proposals: []}), 0), `No suggestions for ${bug}`)
  assert.equal(analysisSummary(done({mode:'gaps',proposals:[]}),0),`Incomplete assessment for ${bug}`)
  assert.equal(analysisSummary(done({mode:'gaps',proposals:[],assessment:{questions:['What should happen?']}}),0),
    `Coverage assessment for ${bug}: 0 proposed, 1 open questions`)
  assert.equal(analysisSummary(done({proposals: [first]}), 0), `1 suggestion for ${bug}`)
  assert.equal(analysisSummary(done({outline: ['Case']}), 0), `Test plan outline ready for ${bug}`)
  assert.equal(analysisSummary(done({questions: ['Question']}), 0), `PO questions ready for ${bug}`)
  assert.equal(analysisSummary(done({story: {}}), 0), `No linked test plan for ${bug}`)
  assert.equal(analysisSummary({state: 'idle'}, 0), '')
  assert.match(analysisSummary({state: 'running', key: bug}, 0), /Analyzing ACTMG2-42/)
  assert.match(analysisSummary({state: 'cancelled', key: bug}, 0), /Stopped analysis/)
  assert.match(analysisSummary({state: 'error', key: bug}, 0), /Analysis failed/)
})

test('an empty or missing case link never substitutes another test', () => {
  for (const hash of ['', `${bug}/missing`, 'publish/invalid']) {
    assert.deepEqual(readRoute(hash, cases), {ticket: '', item: undefined, publish: undefined})
  }
  assert.equal(readRoute(bug, cases).ticket, bug)
  assert.equal(readRoute(`${bug}/TC-002`, cases).item, second)
})

test('publish routes preserve single-case scope even if that case is no longer available', () => {
  assert.deepEqual(readRoute(publishHash(bug), cases).publish, {ticket: bug, only: undefined})
  assert.deepEqual(readRoute(publishHash(bug, second.id), []).publish, {ticket: bug, only: second.id})
})

test('selected publish scope survives reload and never unlocks stale, linked or invalid drafts', () => {
  const draft = {...pilot, ...first, xray: '', revision: 'a'}
  const rows = [{...first, revision: 'a', problem: 'Review this test first'}, {...second, revision: 'b', problem: ''},
    {...last, revision: 'c', problem: ''}]
  const {only} = readRoute(publishHash(bug, `${first.id},${second.id}`), []).publish
  const selected = publishSelection(rows, only, [draft], bug)
  assert.deepEqual(selected.map(c => c.id), [first.id, second.id])
  assert.equal(selected[0].problem, rows[0].problem)
  assert.ok(selected[1].problem)
  assert.equal(publishSelection(rows, only, [{...second,revision:'b'}], bug)[1].problem,'')
  assert.equal(publishSelection(rows, undefined, [draft], bug)[0].problem, rows[0].problem)
  for (const change of [{revision: 'old'}, {xray: 'ACTMG2-5'}, {bug: 'ACTMG2-9'}, {summary: ''}]) {
    const [row] = publishSelection(rows, only, [{...draft, ...change}], bug)
    assert.ok(row.problem)
    assert.equal(row.draft, undefined)
  }
  assert.deepEqual(publishSelection(rows, 'TC-404', [draft], bug), [])
})

test('readiness requires an exact local preflight and distinguishes fixes from linked tests', () => {
  const item = {...second, revision:'a',preconditions:[]}
  const check = {id:item.id, revision:'a',problem:''}
  assert.deepEqual(readiness(item,[check]),{label:'Reviewed',ready:true,issues:[]})
  assert.equal(readiness(item,[{...check,revision:'b'}]).ready,false)
  assert.equal(readiness({...item,review:'Draft'},[check]).ready,false)
  assert.deepEqual(readiness(item,[{...check,problem:'Invalid metadata'}]),{label:'Reviewed',issues:['Invalid metadata'],ready:false})
  const blocked = {...item,preconditions:['Blocked: model','Blocked: version']}
  assert.deepEqual(readiness(blocked,[check]),{label:'Reviewed',issues:[],ready:true})
  assert.equal(readiness(blocked,[]).ready,false)
  assert.equal(readiness(blocked,[{...check,problem:'Invalid metadata'}]).ready,false)
  const linked = {...item,xray:'ACTMG2-72',local:false}
  assert.equal(readiness(linked,[check]).label,'Linked')
  assert.equal(readiness({...linked,published:true},[check]).label,'Published')
  const other = {...item,id:first.id}
  assert.deepEqual(workingBatch([first,other,item,linked], [item.id,other.id]),[other,item])
})

test('batch review writes only drafts with their original revision and stops on conflicts', async t => {
  const rows = [{...second, revision: 'b'}, {...first, revision: 'a', preconditions:['Blocked: setup']}]
  const write = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, '/api/cases')
    assert.equal(opts.headers['If-Match'], 'a')
    assert.deepEqual(JSON.parse(opts.body), {...rows[1], review: 'Reviewed'})
    return Response.json({...first, review: 'Reviewed', revision: 'new'})
  })
  const saved = []
  await markReviewed(rows, item => saved.push(item.revision))
  assert.deepEqual(saved,['new'])
  await assert.rejects(markReviewed([first],assert.fail),/before review/)
  assert.equal(write.mock.callCount(), 1)
  write.mock.mockImplementationOnce(async () => new Response(null, {status: 409}))
  await assert.rejects(markReviewed([...rows, ...rows],assert.fail), /Could not mark TC-001/)
  assert.equal(write.mock.callCount(), 2)
  write.mock.mockImplementationOnce(async () => Response.json(first))
  await assert.rejects(markReviewed(rows,assert.fail), /Could not confirm/)
})

test('review order wraps around, skips imported tests and separates linked updates from new tests', () => {
  const imported = {...first, id: 'TC-004', xray: 'ACTMG2-92', local: false}
  const update = {...second, id: 'TC-005', xray: 'ACTMG2-93'}
  const suite = [first, imported, second, last, update]
  assert.equal(reviewQueue(suite).next, first)
  assert.equal(reviewQueue(suite, {...second}).next, last)
  assert.equal(reviewQueue(suite, update).next, first)
  assert.equal(reviewQueue([first, second], first).next, undefined)
  assert.deepEqual(reviewQueue([imported, second, update]), {drafts: [], next: undefined})
  assert.equal(reviewQueue([]).next, undefined)
})

test('comparison pairs moved steps and marks only the words that changed', () => {
  const [a, b, c] = [['Open Settings','','Settings appears'], ['Select Logs','','Logs appears'], ['Close the panel','','Panel closes']]
  const added = ['Record the serial number','','Serial number is noted']
  const kinds = (x, y) => alignRows(x, y, stepLikeness).map(r => [r.kind, r.from, r.to])
  assert.deepEqual(kinds([a,b], [a,added,b]), [['same',0,0],['added',undefined,1],['same',1,2]])
  assert.deepEqual(kinds([a,b,c], [a,c]), [['same',0,0],['removed',1,undefined],['same',2,1]])
  assert.deepEqual(kinds([a,b], [a,['Select System Logs','','Logs appears']]), [['same',0,0],['changed',1,1]])
  assert.deepEqual(kinds([], [a]), [['added',undefined,0]])
  assert.deepEqual(alignRows(['x y z'], ['unrelated'], textLikeness).map(r => r.kind).sort(), ['added','removed'])
  assert.deepEqual(diffWords('Select the Logs menu', 'Select the System Info menu'), [
    {kind:'same',text:'Select the '},{kind:'removed',text:'Logs '},{kind:'added',text:'System Info '},{kind:'same',text:'menu'}])
  assert.deepEqual(diffWords('Open the panel', 'Nothing alike here'), [
    {kind:'removed',text:'Open the panel'},{kind:'added',text:'Nothing alike here'}])
  assert.deepEqual(diffWords('', 'New'), [{kind:'added',text:'New'}])
})
