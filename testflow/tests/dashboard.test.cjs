const {test} = require('node:test')
const assert = require('node:assert/strict')
const {chromium} = require('playwright')
const pilot = require('./sample-case.json')

test('repair notification opens pending work without discarding it; long errors expand on demand', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const repairs = [1, 2].map(i => ({...pilot, id: `TC-LOCAL-00${i}`, invalid: ['bdd']}))
  const writes = []
  const status = {state: 'done', key: pilot.bug, result: {repairs}, error: ''}
  await page.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() !== 'GET') writes.push(path)
    const json = {
      '/api/analyze/status': status, '/api/repairs': repairs, '/api/cases': {items: [], skipped: []},
      '/api/sprint': {items: [], stale: true}, '/api/models': {items: []},
      '/api/connections': {servers: [], checks: {}, previous: []},
    }[path] ?? {cached: false}
    return route.fulfill({json})
  })
  await page.goto(process.env.TESTFLOW_URL || 'http://127.0.0.1:8765')
  const bar = page.locator('.analysis-bar')
  await bar.getByText(`${pilot.bug}: 2 drafts need repair`).waitFor()
  const fits = async () => {
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({width, height: 800})
      assert.ok(await bar.evaluate(el => el.scrollWidth <= el.clientWidth), `Notice overflow at ${width}`)
    }
  }
  await fits()
  await bar.getByRole('button', {name: 'Review repairs'}).press('Enter')
  const fix = page.getByRole('button', {name: 'Fix in editor'})
  await fix.first().waitFor()
  assert.equal(await fix.count(), 2)
  assert.deepEqual(writes, [])
  await bar.getByLabel('Dismiss analysis status').click()
  await bar.waitFor({state: 'detached'})
  assert.deepEqual(writes, ['/api/analyze/clear'])
  assert.equal(await fix.count(), 2)
  status.state = 'error'
  status.error = 'Connection failed: ' + 'detail'.repeat(100)
  await page.reload()
  await bar.getByRole('alert').waitFor()
  assert.doesNotMatch(await bar.innerText(), /detaildetail/)
  await bar.getByRole('button', {name: 'Details'}).click()
  await bar.getByText(status.error).waitFor()
  await fits()
})

test('saving missing labels removes one repair at a time despite stale analysis results', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(4500)
  const repairs = [1,2,3].map(i => ({...pilot, id:`TC-WMS-00${i}`, review:'Draft', xray:'', label:'', invalid:['label']}))
  const items = []
  const status = {state:'done', key:pilot.bug, result:{repairs}, error:''}
  await page.route('**/api/**', route => {
    const req = route.request(), path = new URL(req.url()).pathname
    if (req.method() === 'POST' && path === '/api/cases') {
      assert.equal(req.headers()['x-repair'],'true')
      const item = {...req.postDataJSON(),revision:'a'.repeat(64),local:true}
      items.push(item)
      return route.fulfill({json:item})
    }
    const json = {'/api/analyze/status':status,'/api/repairs':repairs.slice(items.length),
      '/api/cases':{items,skipped:[]},'/api/sprint':{items:[],stale:true},'/api/models':{items:[]},
      '/api/connections':{servers:[],checks:{},previous:[]}}[path] ?? {cached:false}
    return route.fulfill({json})
  })
  await page.goto(`${process.env.TESTFLOW_URL || 'http://127.0.0.1:8765'}/#${pilot.bug}`)
  const list = page.locator('.repair-list')
  for (let remaining=3;remaining;remaining--) {
    await list.getByText(`Pending repairs (${remaining})`).waitFor()
    assert.equal(await list.count(),1)
    if (!await list.evaluate(el=>el.open)) await list.locator('summary').click()
    await list.getByText('Fix in editor').first().click()
    const label=page.getByLabel('Label',{exact:true})
    if (!await label.isVisible()) await page.getByText(/Metadata & criteria/).click()
    await label.fill('MG2_VideoRouting')
    await page.getByRole('button',{name:'Save draft',exact:true}).click()
    await page.getByRole('button',{name:`${pilot.bug} · All tests`}).click()
  }
  assert.equal(items.length,3)
  assert.equal(await list.count(),0)
  assert.equal(await page.getByText('Review repairs').count(),0)
  await page.reload()
  await page.locator('.suite-case').nth(2).waitFor()
  assert.equal(await list.count(),0)
})

test('batch preview shares saved research and protects each draft revision', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5500)
  const cases = [1,2].map(i => ({...pilot, id:`TC-MOCK-00${i}`, revision:String(i).repeat(64),
    local:true, review:'Draft', xray:''}))
  const calls = [], writes = []
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === `/api/authoring/plan/${pilot.bug}`) {
      const ids = Object.keys(request.postDataJSON().targets)
      return route.fulfill({json:{id:'a'.repeat(64), research:false,reason:'This looks like a wording or formatting edit.',requests:2, inputTokens:10000, savedChars:400,
        evidenceTokens:2000, manifest:{available:4,included:3,partial:['screen.md'],omitted:['old.md']},
        chunks:ids.map(id => ({ids:[id],inputTokens:5000}))}})
    }
    if (request.method() === 'POST' && path === `/api/analyze/${pilot.bug}`) {
      const input = request.postDataJSON()
      calls.push(input)
      return route.fulfill({json:{batch:true, mode:'refine', targets:input.targets,
        images:{attached:2, viewed:1},
        proposals:cases.map(c => ({...c, bdd:['GIVEN offline', 'AND enabled', 'WHEN logged', 'THEN sent'],
          steps:[['Prepare the display','','Display is ready'], ...c.steps], notes:['Updated notes']}))}})
    }
    if (request.method() === 'POST' && path === '/api/cases') {
      assert.deepEqual(request.postDataJSON().bdd, ['GIVEN offline', 'AND enabled', 'WHEN logged', 'THEN sent'])
      writes.push(request.headers()['if-match'])
      return route.fulfill({json:{...request.postDataJSON(),revision:'f'.repeat(64)}})
    }
    const json = {'/api/cases':{items:cases,skipped:[]},'/api/sprint':{items:[],stale:true},
      '/api/repairs':[], '/api/models':{items:[]}, '/api/analyze/status':{state:'idle'},
      '/api/connections':{servers:[],checks:{},previous:[]}}[path] ?? {cached:false}
    return route.fulfill({json})
  })
  await page.goto(`${process.env.TESTFLOW_URL || 'http://127.0.0.1:8765'}/#${pilot.bug}`)
  const click = name => page.getByRole('button', {name,exact:true}).click()
  const selectAll = page.getByRole('checkbox', {name:'Select all',exact:true})
  await page.getByLabel('Select TC-MOCK-001').check()
  assert.ok(await selectAll.evaluate(el => el.indeterminate))
  await page.getByLabel('Filter cases').selectOption('Draft')
  assert.equal(await page.locator('.suite-case :checked').count(), 1)
  await page.getByLabel('Select visible').check()
  assert.equal(await page.locator('.suite-case :checked').count(), 2)
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({width, height:800})
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await click('Refine with AI')
  assert.equal(await page.locator('dialog .authoring-picks').count(), 0)
  assert.equal(await page.getByRole('radio',{name:'Automatic'}).isChecked(),true)
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({width, height: 800})
    const offsets = await page.getByRole('dialog').getByRole('radio').evaluateAll(radios => radios.map(radio => {
      const box = radio.getBoundingClientRect()
      const label = radio.labels[0].querySelector('strong').getBoundingClientRect()
      return Math.abs((box.top + box.bottom - label.top - label.bottom) / 2)
    }))
    assert.equal(offsets.length, 3)
    assert.ok(offsets.every(n => n <= 2), `Research alignment at ${width}px: ${offsets}`)
    assert.ok(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth))
  }
  await page.getByLabel('What should change across 2 tests?').fill('Improve wording')
  await page.getByText(/This looks like a wording/).waitFor()
  await page.getByRole('radio',{name:'Saved research only'}).check()
  await page.getByText('2 AI requests', {exact:true}).waitFor()
  assert.equal(await page.locator('.delivery-plan summary').count(), 0)
  await page.getByText('Shortened: screen.md').waitFor()
  await page.getByText('Not included: old.md').waitFor()
  assert.equal(calls.length, 0)
  await click('Refine 2 tests (2 AI requests)')
  await page.getByText(/confirms only 1 of 2 attached images/).waitFor()
  const steps = page.locator('.diff-field').filter({has: page.getByRole('heading', {name:'Steps', exact:true})}).first()
  assert.equal(await steps.locator('.diff-row.added').count(), 1)
  assert.equal(await steps.locator('.diff-row.changed, .diff-row.removed').count(), 0)
  await page.getByRole('button', {name:'Final version'}).first().click()
  assert.equal(await steps.locator('.diff-row.plain').count(), pilot.steps.length + 1)
  assert.equal(await page.locator('.batch-change').first().locator('ins, del').count(), 0)
  await page.getByRole('button', {name:'Changes', exact:true}).first().click()
  await page.getByText('Compare changes').last().click()
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({width, height:800})
    assert.ok(await page.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth), `Comparison overflow at ${width}`)
  }
  await click('Refine again')
  assert.equal(await page.getByLabel('What should change across 2 tests?').inputValue(),'Improve wording')
  await click('Back to suggestions')
  await click('Merge AND lines in all suggestions')
  assert.match(await page.getByLabel('BDD for TC-MOCK-001').inputValue(), /offline and enabled/)
  await click('Reset all BDD to suggestions')
  await page.getByLabel('BDD for TC-MOCK-002').fill('GIVEN incomplete')
  await page.getByText(/Other tests can still be saved/).waitFor()
  await page.getByRole('button', {name:'Reset BDD to suggestion', exact:true}).last().click()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].research, false)
  assert.equal(calls[0].researchMode,'saved')
  assert.equal(calls[0].approvedPlan, 'a'.repeat(64))
  assert.equal(Object.keys(calls[0].targets).length, 2)
  assert.deepEqual(writes, [])
  await page.getByRole('dialog').getByRole('checkbox', {name:/TC-MOCK-002/}).uncheck()
  await click('Save 1 draft')
  await page.getByText('Saved 1 local draft.').waitFor()
  assert.deepEqual(writes, [cases[0].revision])
})

test('Context Explorer traces both ways and previews exclusions without changing the draft', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage()
  p.setDefaultTimeout(5000)
  const writes = []
  await p.route('**/api/**', route => {
    const request = route.request()
    if (request.method() !== 'GET') writes.push(request.url())
    const json = {
      '/api/cases': {items: [pilot], skipped: []}, '/api/repairs': [],
      '/api/sprint': {items: [], stale: true}, '/api/analyze/status': {state: 'idle'},
      '/api/models': {items: []}, '/api/connections': {servers: [], checks: {}, previous: []},
    }[new URL(request.url()).pathname] ?? {cached: false}
    return route.fulfill({json})
  })
  await p.goto(`${process.env.TESTFLOW_URL || 'http://127.0.0.1:8765'}/#${pilot.bug}/${pilot.id}`)
  const click = name => p.getByRole('button', {name, exact: true}).click()
  await click('Edit test')
  const summary = p.getByLabel('Summary', {exact: true})
  await summary.fill('Keep my unsaved draft')
  await click('More')
  await click('Context Explorer (demo)')
  const dialog = p.getByRole('dialog', {name: 'Context Explorer'})
  const node = name => dialog.locator('.trace-nodes button', {hasText: name})
  const detail = dialog.locator('.trace-detail')
  await click('Rev 4')
  assert.match(await node('Route to source').innerText(), /Supported/)
  await click('Rev 5 (current)')
  assert.match(await detail.locator('ins').innerText(), /loopback/)
  await click('SB-01 / Step 4: Result conflicts')
  assert.match(await detail.innerText(), /return route is blocked/)
  await click('Return routing')
  assert.equal(await dialog.locator('.trace-lines .active').count(), 2)
  await node('Check source').click()
  await click('Display picker')
  await click('Preview exclusion')
  assert.equal(await dialog.locator('.cut').count(), 2)
  await node('Select display').click()
  assert.match(await detail.innerText(), /No active source/)
  await dialog.getByRole('button', {name: 'Cancel'}).click()
  assert.match(await detail.innerText(), /Supporting sources \(1\)/)
  await click('Display picker')
  await click('Preview exclusion')
  await click('Exclude in demo')
  await node('Check source').click()
  assert.match(await detail.innerText(), /Supporting sources \(1\)/)
  await click('Review excluded reference')
  await click('Restore reference')
  assert.equal(await dialog.locator('.cut').count(), 0)
  await node('Remote output').click()
  await click('SB-03 / Step 5: Supported')
  await p.setViewportSize({width: 320, height: 720})
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
  await p.keyboard.press('Control+s')
  await p.keyboard.press('Escape')
  await dialog.waitFor({state: 'hidden'})
  assert.equal(await summary.inputValue(), 'Keep my unsaved draft')
  assert.deepEqual(writes, [])
})

test('refine selected content, undo, inspect gaps, repair and check usage without live AI', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage({viewport: {width: 1440, height: 900}})
  p.setDefaultTimeout(4500)
  const first = {...pilot, revision: 'a'.repeat(64), local: true, review: 'Reviewed', xray: ''}
  const gap = {...first, id: 'TC-LOCAL-001', summary: 'Settings - Additional outcome', revision: undefined}
  const repair = {...gap, id: 'TC-REG-333', component: '', bdd: ['GIVEN ', 'WHEN ', 'THEN '], invalid: ['bdd', 'component']}
  const calls = []
  const errors = []
  const cases = [first]
  p.on('pageerror', err => errors.push(err.message))
  await p.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const totals = {runs: 3, tokens: 456, unknown: 1}
    if (path.startsWith('/api/authoring/plan/')) return route.fulfill({json:{id:'a'.repeat(64),research:true,reason:'No review.'}})
    if (path.startsWith('/api/executions')) {
      const run = {ticket:pilot.bug,id:'saved',batch:true,started:1000,state:'partial',recoverable:true}
      return route.fulfill({json:path === '/api/executions' ? [run] : {...run,
        request:{targets:{[first.id]:first.revision},research:true,expectations:'Use the saved instructions',model:'fixture'},
        preview:{batch:true,unfinished:[first.id],targets:{[first.id]:first.revision},proposals:[]}}})
    }
    if (path.startsWith('/api/history/')) return route.fulfill({json: [{saved: 1000, item: first}]})
    if (request.method() === 'POST') {
      const input = request.postDataJSON()
      if (path === '/api/cases') {
        const updated = {...input, revision: 'b'.repeat(64)}
        cases[0] = updated
        return route.fulfill({json: updated})
      }
      if (path === '/api/analyze/clear') return route.fulfill({json: {state:'idle'}})
      if (path !== `/api/analyze/${pilot.bug}`) return route.abort()
      calls.push(input)
      const proposal = {...first, summary: 'Settings - Changed title', notes: ['Do not apply this'],
        steps: [['Choose a room', '', 'Room appears'], ...first.steps.slice(1)]}
      return route.fulfill({json: {mode: input.mode, proposals: [input.mode === 'gaps' ? gap : proposal],
        targets: input.targets}})
    }
    const json = {
      '/api/usage': {session: totals, today: totals, recent: [{ticket: pilot.bug, purpose: 'refine',
        model: 'Fixture', duration: 4, started: 1500, tokens: 456}]},
      '/api/repairs': [repair], '/api/cases': {items: cases, skipped: []},
      '/api/models': {items: [{id: 'fixture', label: 'Fixture'}]},
      '/api/sprint': {items: [], stale: true}, '/api/connections': {servers: [], checks: {}, previous: []},
      '/api/analyze/status': {state:'idle'},
    }[path] ?? {cached:false}
    return route.fulfill({json})
  })
  await p.goto(`${process.env.TESTFLOW_URL || 'http://127.0.0.1:8765'}/#${pilot.bug}/${pilot.id}`)
  const click = name => p.getByRole('button', {name, exact: true}).first().click()
  await click('Refine with AI')
  const scope = p.getByLabel('Refinement scope')
  await scope.selectOption('steps')
  await p.locator('.authoring input[type=checkbox]').first().check()
  await click('Clarify results')
  assert.deepEqual(calls, [])
  await scope.selectOption('suite')
  await p.getByLabel('Refinement model').selectOption('fixture')
  await click('Refine test')
  await p.getByLabel('Include notes').uncheck()
  assert.deepEqual(calls[0].targets, {[pilot.id]: first.revision})
  assert.equal(calls[0].model, 'fixture')
  await click('Refine further with AI')
  await p.getByText('1 suggestion for ' + pilot.bug).waitFor()
  assert.match(calls[1].previous, /Changed title/)
  await p.getByLabel('Include notes').uncheck()
  await click('Apply selected changes to editor')
  assert.equal(cases[0].summary, pilot.summary)
  await click('Save draft')
  await p.getByRole('heading', {name: 'Settings - Changed title'}).waitFor()
  assert.equal(cases[0].review, 'Draft')
  assert.deepEqual(cases[0].notes, first.notes)
  assert.equal(cases[0].steps[0][0], 'Choose a room')
  await p.getByText(/changed. Run refinement again/).waitFor()
  await click('Discard suggestions')
  await click('Test actions')
  await click('Revision history')
  await p.getByText(/Previous version/).click()
  await click('Restore in editor')
  assert.equal(await p.getByLabel('Summary', {exact:true}).inputValue(), first.summary)
  await click('Cancel')
  await click('Discard')
  await p.setViewportSize({width:1024,height:800})
  await click('Refine with AI')
  await scope.selectOption('gaps')
  await click('Find gaps with AI')
  await p.getByText('New · ' + gap.summary).click()
  await click('Add to editor')
  await click('Cancel')
  await click('Discard')
  await click('Fix in editor')
  assert.equal(await p.getByLabel('Component', {exact: true}).inputValue(), 'matrix-app')
  await click('Save draft')
  await p.getByText('Fix the highlighted fields before saving.').waitFor()
  await click('Cancel')
  await click('Discard')
  await click('More')
  await click('Activity and usage')
  await p.getByText(/456 reported tokens.*1 unknown/).first().waitFor()
  await click('Reopen unfinished tests')
  assert.equal(await p.getByLabel(/What should change/).inputValue(),'Use the saved instructions')
  assert.equal(await p.getByLabel('Batch model').inputValue(),'fixture')
  assert.equal(await p.getByRole('dialog').getByRole('radio',{name:'Refresh research'}).isChecked(),true)
  assert.equal(calls.length, 3)
  assert.deepEqual(errors, [])
})

test('manual first case, duplicate, discard, restore and stale save', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({viewport: {width: 1024, height: 800}})
  page.setDefaultTimeout(4000)
  const writes = []
  const cases = []
  const discarded = []
  const issue = {key: 'ACTMG2-80', issueType: 'Story', title: 'Room selection', priority: 'Major',
    status: 'Open', plan: '', linkedTests: 0}
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST') {
      writes.push(path)
      if (path.endsWith('/discard')) discarded.push(cases.pop())
      else if (path.endsWith('/restore')) cases.push(discarded.pop())
      else if (path === '/api/cases') {
        if (request.headers()['if-match']) return route.fulfill({status: 409, json: {detail: 'Changed elsewhere'}})
        assert.equal(request.headers()['if-none-match'], '*')
        const item = {...request.postDataJSON(), revision: 'a'.repeat(64)}
        cases.push(item)
        return route.fulfill({json: item})
      } else return route.abort()
    }
    const json = {
      '/api/sprint': {items: [issue], sprintName: 'Sprint', stale: false},
      '/api/models': {items: []}, '/api/analyze/status': {state: 'idle'},
      '/api/connections': {servers: [], checks: {}, previous: []},
      '/api/ticket/ACTMG2-80': {...issue, cached: true, criteria: ['Select a room']},
    }[path] ?? {items: cases, discarded, skipped: []}
    return route.fulfill({json})
  })
  await page.goto(process.env.TESTFLOW_URL || 'http://127.0.0.1:8765')
  const click = name => page.getByRole('button', {name, exact: true}).first().click()
  await page.locator('.sprint-row-main').click()
  await page.getByText('Select a room').waitFor()
  await click('Write a test')
  assert.equal(await page.getByLabel('Component', {exact: true}).inputValue(), 'matrix-app')
  await page.getByLabel('Summary', {exact: true}).fill('Room - Select room')
  await page.getByRole('textbox', {name: 'Scenario', exact: true}).fill('Select a room.')
  await page.getByLabel('BDD ·').fill('GIVEN setup\nWHEN tapped\nTHEN visible')
  for (const input of await page.locator('.meta-fields input[type=text], .meta-fields input:not([type])').all()) {
    await input.fill('Fixture')
  }
  for (const [tab, field, text] of [
    ['Preconditions', 'Preconditions · one per line', 'Setup ready'],
    ['Notes', 'Coverage notes · one per line', 'Focused check'],
    ['Test Steps', 'Action 1', 'Select room\nA'],
    ['Test Steps', 'Expected result 1', 'Room A appears'],
  ]) {
    await page.locator('nav button', {hasText: tab}).click()
    await page.getByLabel(field, {exact: true}).fill(text)
  }
  await click('Save draft')
  await click('ACTMG2-80 · All tests')
  assert.equal(cases[0].bug, issue.key)
  assert.deepEqual(cases[0].context.criteria, ['Select a room'])
  await page.locator('.suite-case').getByText(/Review notes/).waitFor()
  await click('TC-LOCAL-001 actions')
  await click('Duplicate')
  await page.getByLabel('Summary', {exact: true}).fill('Room - Select another room')
  await click('Save draft')
  await click('ACTMG2-80 · All tests')
  assert.equal(cases[1].xray, '')
  assert.equal(cases[1].review, 'Draft')
  assert.notEqual(cases[1].id, cases[0].id)
  assert.deepEqual(cases[1].steps, cases[0].steps)
  await page.getByLabel('Filter cases').selectOption('Reviewed')
  await page.getByText('No matching cases.').waitFor()
  await page.getByLabel('Filter cases').selectOption('Draft')
  await click('TC-LOCAL-002 actions')
  await click('Delete test')
  await click('Confirm delete')
  await click('Restore')
  await page.locator('.suite-case').nth(1).waitFor()
  await page.locator('.suite-case .item').first().click()
  await page.locator('tbody').waitFor()
  await page.keyboard.press('e')
  const summary = page.getByLabel('Summary', {exact: true})
  await summary.fill('Room - Unsaved edits')
  await click('Save draft')
  await page.getByText('Changed elsewhere').waitFor()
  assert.equal(await summary.inputValue(), 'Room - Unsaved edits')
  assert.deepEqual(writes, ['/api/cases','/api/cases','/api/cases/ACTMG2-80/TC-LOCAL-002/discard',
    '/api/cases/ACTMG2-80/TC-LOCAL-002/restore','/api/cases'])
})

test('delete selected confirms reviewed and hidden tests locally and allows cancellation', async t => {
  const browser = await chromium.launch()
  t.after(()=>browser.close())
  const page = await browser.newPage({viewport:{width:390,height:800}})
  page.setDefaultTimeout(5000)
  const items = [1,2].map(i=>({...pilot,id:`TC-DEL-00${i}`,xray:'',local:true,
    review:i===1?'Draft':'Reviewed',revision:String(i).repeat(64)}))
  const writes = []
  await page.route('**/api/**',route=>{
    const req=route.request(), path=new URL(req.url()).pathname
    if(req.method()==='POST'){
      writes.push([path,req.postDataJSON()])
      return route.fulfill({json:{items:[],discarded:items,skipped:[]}})
    }
    const json={'/api/cases':{items,skipped:[]},'/api/repairs':[], '/api/models':{items:[]},
      '/api/sprint':{items:[],stale:true},'/api/analyze/status':{state:'idle'},
      '/api/connections':{servers:[],checks:{},previous:[]}}[path] ?? {cached:false}
    return route.fulfill({json})
  })
  await page.goto(`http://127.0.0.1:8765/#${pilot.bug}`)
  const click = name => page.getByRole('button',{name,exact:true}).click()
  await page.getByLabel('Select TC-DEL-002').check()
  await click('Delete selected')
  await click('Cancel')
  assert.deepEqual(writes,[])
  await page.getByLabel('Select TC-DEL-001').check()
  await page.getByLabel('Filter cases').selectOption('Draft')
  await click('Delete selected')
  const confirmation = page.getByRole('group',{name:'Confirm local deletion'})
  assert.match(await confirmation.innerText(),/TC-DEL-001.*TC-DEL-002/s)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await click('Confirm delete')
  await page.getByText('Deleted tests',{exact:true}).waitFor()
  assert.equal(await page.getByRole('button',{name:'Restore'}).count(),2)
  assert.deepEqual(writes,[[`/api/cases/${pilot.bug}/discard`,Object.fromEntries(items.map(c=>[c.id,c.revision]))]])
})

test('empty workspace, sprint triage, ticket context and saved evidence do not start AI', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage({viewport: {width: 1024, height: 800}, reducedMotion: 'reduce'})
  p.setDefaultTimeout(4000)
  const posts = []
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  const now = Math.floor(Date.now() / 1000)
  const cases = []
  const items = [
    {key: pilot.bug, title: 'Keyboard behavior', issueType: 'Bug', linkedTests: 1, linkedTestKeys: [pilot.xray]},
    {key: 'ACTMG2-42', title: 'Settings', issueType: 'Story', linkedTests: 0, linksKnown: true},
    {key: 'ACTMG2-43', title: 'Routing', issueType: 'Story', linkedTests: 0},
  ].map(item => ({status: 'Open', priority: 'Minor', plan: '', ...item}))
  await p.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() !== 'GET') {
      posts.push(path)
      if (path === '/api/ticket/ACTMG2-42/preview') return route.fulfill({json:{
        ...items[1], cached:true, description:'Settings from Jira', criteria:['Updated criterion'], fetchedAt:now+1
      }})
      return route.fulfill({json: {existing: 'ACTMG2-321'}})
    }
    const responses = {
      '/api/cases': {items: cases, skipped: []},
      '/api/sprint': {sprintName: 'Offline sprint', stale: true, fetchedAt: now - 3600, items},
      '/api/connections': {signedIn: false, servers: [], checks: {}, previous: []},
      '/api/models': {items: []},
      '/api/analyze/status': {state: 'idle'},
      '/api/ticket/ACTMG2-42': {...items[1], cached: true, criteria: ['Saved criterion'], fetchedAt: now},
    }
    return route.fulfill({json: responses[path] ?? {cached: false}})
  })
  const click = name => p.getByRole('button', {name, exact: true}).first().click()
  await p.goto(process.env.TESTFLOW_URL || 'http://127.0.0.1:8765')
  await p.locator('.worklist').waitFor()
  await click('More')
  await click('Connections')
  await p.getByRole('dialog').getByText('Devin CLI', {exact: true}).waitFor()
  await click('Close')
  await p.getByLabel('Work state').selectOption('unlinked')
  assert.equal(await p.locator('.sprint-row').count(), 1)
  await p.locator('.sprint-row-main').click()
  await p.getByText('Saved criterion').waitFor()
  await click('Existing tests (0)')
  await p.getByText('No direct links in snapshot.').waitFor()
  await click('Sprint')
  await p.getByLabel('Work state').selectOption('all')
  await p.locator('.sprint-row-main').last().click()
  await click('Existing tests (?)')
  await p.getByText('Links not confirmed.').waitFor()
  assert.equal(await p.getByText('Saved criterion').count(), 0)
  await p.keyboard.press('Control+k')
  const search = p.getByPlaceholder('Search by ticket, Jira URL, test ID or title')
  await search.fill('ACTMG2-999')
  await search.press('Enter')
  await p.getByText('Ticket details not cached').waitFor()
  cases.push({...pilot, bug: 'ACTMG2-80', id: 'TC-OFF-001', xray: '', review: 'Reviewed', local: true})
  cases.push({...pilot, bug: 'ACTMG2-80', id: 'TC-OFF-002', xray: '', review: 'Draft', local: true})
  cases.push({...pilot, evidence: {requirements: 'reviewed', existingTests: 'notChecked', pullRequests: [
    {url: 'https://bitbucket.org/arthrexact/example/pull-requests/1', review: 'linked'},
  ]}})
  await p.reload()
  await p.getByText('Ticket details not cached').waitFor()
  await click('Sprint')
  const state = p.getByLabel('Work state')
  for (const value of ['draft', 'reviewed']) {
    await state.selectOption(value)
    assert.equal(await p.locator('.sprint-row-main').count(), 1)
    assert.match(await p.locator('.sprint-row-main').innerText(), /1 draft · 1 reviewed/)
  }
  await p.getByLabel('Filter sprint or paste ACTMG2 key').fill('nothing matches')
  await click('Reset filters')
  assert.equal(await p.locator('.sprint-row-main').count(), 4)
  const filter = p.getByLabel('Filter sprint or paste ACTMG2 key')
  await filter.fill('ACTMG2-777')
  await click('Open ACTMG2-777')
  await p.locator('.ticket-pane a[href$="ACTMG2-777"]').waitFor()
  await click('Sprint')
  await filter.fill('')
  await p.locator('.sprint-row-main').first().click()
  await click('Sources')
  await p.getByText('Not checked').first().waitFor()
  await p.getByText(/Link only/).waitFor()
  const source = {source: 'research/index.md', kind: 'research', trust: 'Prior research', current: true,
    version: 2, captured: now, excluded: 0, body: 'Source findings', links: [{relation:'PR',target:'matrix-app#1'}]}
  await p.route('**/api/knowledge/*', r => r.fulfill({json:{records:[source,
    {...source, current:false, version:1, body:'History entry'}]}}))
  await click('Explore ticket context')
  const evidence = p.getByRole('dialog', {name:'Ticket context'})
  await evidence.getByText('Source findings').waitFor()
  await evidence.getByText('PR: matrix-app#1').click()
  await evidence.locator('summary').click()
  await evidence.getByText('History entry').waitFor()
  for (const width of [390, 1280]) {
    await p.setViewportSize({width, height:800})
    assert.ok(await evidence.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  }
  await evidence.getByLabel('Close').click()
  await click('Existing tests (1)')
  await p.locator('.ticket-pane summary').click()
  assert.equal(await p.locator('.ticket-pane details li').count(), pilot.steps.length)
  await click('Test cases (1)')
  await p.locator('.ticket-pane .item').click()
  await p.getByText(pilot.summary, {exact: true}).waitFor()
  await click(`${pilot.bug} · All tests`)
  await click('Overview')
  await p.getByRole('button', {name: 'Open saved tests'}).waitFor()
  await p.goBack()
  await p.getByText(pilot.summary, {exact: true}).waitFor()
  await p.goForward()
  await p.locator('.ticket-tabs').waitFor()
  for (const width of [1440, 1024, 390]) {
    await p.setViewportSize({width, height: 800})
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Ticket overflow at ${width}`)
  }
  await p.setViewportSize({width: 1024, height: 800})
  await click('Sprint')
  await p.locator('.sprint-row-main').filter({hasText: 'ACTMG2-42'}).click()
  await p.getByLabel('Saved criterion').check()
  assert.equal(await p.getByText('Generation options').count(), 0)
  const suggested = await p.getByLabel('Generation instructions (optional)').inputValue()
  assert.match(suggested, /one action per step/)
  await p.getByLabel('Generation instructions (optional)').fill(`${suggested}\nFocus on recovery`)
  await p.getByLabel('Include engineering verification').check()
  assert.deepEqual(posts, [])
  const generation = p.waitForRequest('**/api/analyze/ACTMG2-42')
  await click('Generate test cases')
  await p.locator('.analysis-bar a[href$="ACTMG2-321"]').waitFor()
  const sent = (await generation).postDataJSON().expectations
  assert.match(sent, /Saved criterion.*\n.*Engineering verification.*\n.*one action per step.*\nFocus on recovery/)
  assert.deepEqual(posts, ['/api/analyze/ACTMG2-42'])
  await click('Refresh ticket details')
  await p.getByText('Settings from Jira').waitFor()
  assert.equal(await p.getByLabel('Updated criterion').isChecked(),false)
  assert.equal(await p.getByLabel('Generation instructions (optional)').inputValue(),`${suggested}\nFocus on recovery`)
  assert.deepEqual(posts,['/api/analyze/ACTMG2-42','/api/ticket/ACTMG2-42/preview'])
  const outline = p.waitForRequest('**/api/analyze/ACTMG2-42')
  await click('Propose test plan')
  const planned = (await outline).postDataJSON()
  assert.equal(planned.mode,'outline')
  assert.match(planned.expectations, /Focus on recovery/)
  assert.doesNotMatch(planned.expectations, /one action per step/)
  assert.deepEqual(errors, [])
})

test('tab order, smart defaults, in-place tabbed editing, sprint worklist, background analysis and connections', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage({viewport: {width: 1440, height: 900}})
  p.setDefaultTimeout(4500)

  const cases = new Map([[pilot.id, {...pilot, review: 'Draft', xray: '', controls: {1: 'home.gear'}}]])
  let sprintState = {
    sprintName: 'MG2 Sprint 24',
    fetchedAt: Math.floor(Date.now() / 1000) - 120,
    stale: false,
    items: [
      {
        key: 'ACTMG2-5466',
        issueType: 'Bug',
        title: pilot.context.title,
        status: 'Resolved',
        priority: 'Minor',
        plan: '',
        linkedTests: 1,
      },
      {
        key: 'ACTMG2-5599',
        issueType: 'User Story',
        title: 'Routing view supports layout presets',
        status: 'In QA',
        priority: 'Major',
        plan: 'ACTMG2-5590',
        linkedTests: 2,
        linkedTestKeys: ['ACTMG2-5501', 'ACTMG2-5502'],
      },
    ],
  }
  let sprintRefreshes = 0
  let analysisStatus = {
    state: 'idle',
    key: '',
    startedAt: null,
    finishedAt: null,
    result: null,
    error: '',
    statusCode: null,
  }
  const server = {name: 'atlassian', tool: 'getJiraIssue', state: 'Configured'}
  let checks = {}
  let previous = []
  let nextCheck = 'signed_out'

  await p.route('**/api/cases', route => {
    if (route.request().method() === 'GET') return route.fulfill({json: {items: [...cases.values()], skipped: []}})
    const item = {...route.request().postDataJSON(), local: true}
    cases.set(item.id, item)
    return route.fulfill({json: item})
  })
  await p.route('**/api/sprint', route => route.fulfill({json: sprintState}))
  await p.route('**/api/models', route =>
    route.fulfill({
      json: {
        items: [
          {id: 'swe-2-1-low', label: 'SWE-2.1 Low', family: 'SWE-2.1', costTier: 'Low cost', costSummary: ''},
          {id: 'claude-sonnet-5-6-medium', label: 'Claude Sonnet 5.6 Medium', family: 'Claude Sonnet 5.6', costTier: 'Med cost', costSummary: ''},
        ],
      },
    })
  )
  const previews = []
  await p.route('**/api/ticket/**', route => {
    const url = route.request().url()
    if (url.endsWith('/preview') && route.request().method() === 'POST') {
      const key = url.split('/').slice(-2, -1)[0]
      previews.push(key)
      if (key === 'ACTMG2-5442') {
        return route.fulfill({
          json: {
            cached: true,
            key: 'ACTMG2-5442',
            issueType: 'Story',
            title: 'System Info screen UDI fields',
            status: 'OPEN',
            priority: 'Medium',
            description: 'Pending UDI mockup.',
            criteria: [],
            plan: '',
            linkedTests: 0,
            linkedTestKeys: [],
            fetchedAt: Math.floor(Date.now() / 1000),
            receipt: {sessionId: 'fast-1', model: 'SWE-2.1 Low', promptTokens: 20000, cachedTokens: 15000, completionTokens: 400, totalTokens: 20400, durationSec: 9, attempts: 1},
          },
        })
      }
      return route.fulfill({
        json: {
          cached: true,
          key,
          issueType: 'Story',
          title: 'Dynamic routing templates',
          status: 'OPEN',
          priority: 'Major',
          description: 'Routes update live.',
          criteria: ['Routes update live'],
          plan: '',
          linkedTests: 0,
          linkedTestKeys: [],
          fetchedAt: Math.floor(Date.now() / 1000),
        },
      })
    }
    return route.fulfill({json: {cached: false}})
  })
  await p.route('**/api/sprint/refresh', route => {
    sprintRefreshes++
    sprintState = {
      ...sprintState,
      fetchedAt: Math.floor(Date.now() / 1000),
      stale: false,
      receipt: {
        sessionId: 'sprint-sess',
        model: 'SWE-2.1 Low',
        promptTokens: 12400,
        cachedTokens: 0,
        completionTokens: 400,
        totalTokens: 12800,
        durationSec: 6.2,
        attempts: 1,
      },
    }
    return route.fulfill({json: sprintState})
  })
  await p.route('**/api/analyze/status', route => route.fulfill({json: analysisStatus}))
  await p.route('**/api/analyze/clear', route => {
    analysisStatus = {state: 'idle', key: '', startedAt: null, finishedAt: null, result: null, error: '', statusCode: null, receipt: null}
    return route.fulfill({json: analysisStatus})
  })
  let cancelCalls = 0
  await p.route('**/api/analyze/cancel', route => {
    cancelCalls++
    analysisStatus = {
      ...analysisStatus,
      state: 'cancelled',
      finishedAt: Date.now() / 1000,
      error: 'Analysis stopped.',
      statusCode: 499,
    }
    return route.fulfill({json: analysisStatus})
  })
  await p.route('**/api/connections', route => {
    if (route.request().method() === 'POST') {
      const {action} = route.request().postDataJSON()
      checks = {}
      server.state = action === 'disable' ? 'Disabled' : 'Configured'
    }
    return route.fulfill({
      json: {
        signedIn: true,
        previous,
        checks,
        checkedAt: checks.atlassian ? Date.now() / 1000 : null,
        servers: [
          server,
          {...server, name: 'alternate'},
          {name: 'arthrex-dev-bitbucket', tool: 'bitbucketPullRequest', state: 'Missing credential'},
          {name: 'mcp-playwright', tool: 'browser_navigate', state: 'Configured'},
        ],
      },
    })
  })
  await p.route('**/api/connections/check', route => {
    checks = {atlassian: nextCheck, alternate: 'unknown', 'mcp-playwright': 'available'}
    if (nextCheck === 'connected') previous = ['atlassian']
    return route.fulfill({json: checks})
  })
  let repoSyncs = 0
  await p.route('**/api/repositories**', route => {
    if (route.request().method() === 'POST') repoSyncs++
    const state = repoSyncs ? 'ready' : 'missing'
    const row = (name, used) => ({name, role: 'product', state: used ? state : 'missing', problem: '',
      updatedAt: used && repoSyncs ? 1 : null})
    return route.fulfill({json: {running: false, cacheDir: 'C:/cache', projects: [
      {key: 'ACTMG2', title: 'Matrix Gen 2', used: true, repositories: [row('matrix-api-linux', true)]},
      {key: 'ACTORC', title: 'OR Command', used: false, repositories: [row('or-command', false)]},
    ]}})
  })

  await p.goto(`${process.env.TESTFLOW_URL || 'http://127.0.0.1:8765'}/#${pilot.bug}/${pilot.id}`)
  const click = name => p.getByRole('button', {name, exact: true}).first().click()

  // 1. Draft case defaults to BDD tab and tab order is BDD -> Preconditions -> Test Steps -> Automation -> Notes
  await p.waitForSelector('.bdd-view')
  const tabLabels = await p.locator('nav button').evaluateAll(els =>
    els.map(el => el.childNodes[0].textContent.trim())
  )
  assert.deepEqual(tabLabels, ['BDD', 'Preconditions', 'Test Steps', 'Automation', 'Notes'])
  assert.equal(await p.locator('nav button[aria-pressed=true]').innerText(), 'BDD')

  // Verify issue type icons across Bug / Story / User Story / Task / default
  const icon = p.locator('.issue h2 [role=img]')
  for (const [type, shape] of [
    ['Story', 'bookmark'],
    ['User Story', 'bookmark'],
    ['Task', 'square-check'],
    ['', 'file-text'],
    ['Bug', 'bug'],
  ]) {
    cases.get(pilot.id).context.issueType = type
    await p.reload()
    await click('Show context')
    await icon.waitFor()
    assert.equal(await icon.getAttribute('aria-label'), type || 'Jira issue')
    assert.equal(await icon.locator(`.lucide-${shape}`).count(), 1)
  }

  // Imported / Reviewed cases default to Test Steps
  cases.get(pilot.id).xray = 'ACTMG2-5509'
  cases.get(pilot.id).local = false
  await p.reload()
  await p.waitForSelector('tbody')
  assert.match(await p.locator('nav button[aria-pressed=true]').innerText(), /^Test Steps/)
  assert.equal(await p.locator('tbody tr').count(), 12)
  assert.equal(await p.locator('tbody .data').count(), pilot.steps.filter(s => s[1]).length)
  assert.ok((await p.locator('tbody tr').first().innerText()).includes(pilot.steps[0][1]))
  await click('Show context')
  await click('Hide context')
  assert.equal(await p.locator('aside').isVisible(), false)
  await click('Show context')
  await click('Step filters')
  await p.getByLabel('Show steps').selectOption('mapped')
  assert.equal(await p.locator('tbody tr').count(), 6)
  assert.equal(await p.locator('tbody .number').first().innerText(), '05')
  await p.getByLabel('Compact', {exact: true}).check()
  assert.equal(await p.locator('.compact .reading').count(), 1)
  await p.getByLabel('Search steps').fill('no such instruction')
  await p.getByText(/No matching steps/).waitFor()
  await click('Reset')
  assert.equal(await p.locator('tbody tr').count(), 12)
  await p.getByLabel('Compact', {exact: true}).uncheck()
  await click('Step filters')
  await click('Refine with AI')
  assert.equal(await p.getByLabel('Refinement instructions').evaluate(el => document.activeElement === el), true)
  await p.evaluate(() => window.scrollTo(0, 0))

  // All above-the-fold text >= 13px
  const minFont = await p.evaluate(() => {
    const sizes = []
    for (const el of document.querySelectorAll('body *')) {
      const rect = el.getBoundingClientRect()
      if (!rect.width || !rect.height || rect.top > window.innerHeight) continue
      const hasText = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())
      if (!hasText) continue
      const s = parseFloat(getComputedStyle(el).fontSize)
      if (s > 0) sizes.push(s)
    }
    return Math.min(...sizes)
  })
  assert.ok(minFont >= 13, `Expected all above-the-fold text >= 13px, got ${minFont}px`)

  // 2. Direct AC -> step highlighting without extra modal hop, plus Coverage Matrix modal
  await p.locator('.ac').first().click()
  assert.equal(await p.locator('tr.related').count(), 6)
  await click('Clear')
  assert.equal(await p.locator('tr.related').count(), 0)
  await p.locator('.ac-tag').first().click()
  assert.equal(await p.locator('tr.related').count(), 6)
  await click('Clear')
  await click('Coverage matrix')
  assert.match(await p.locator('dialog').innerText(), /Steps 5, 6, 7, 8, 9, 10/)
  await click('Close')

  // Automation tab shows selector reference and does NOT contain hardcoded OSK keyboard copy
  await p.locator('nav button', {hasText: 'Automation'}).click()
  const autoText = await p.locator('.content').innerText()
  assert.match(autoText, /home\.gear/)
  assert.doesNotMatch(autoText, /Browser selectors alone cannot confirm native keyboard visibility/)

  // 3. In-place tabbed editing: stays on Test Steps, supports insert below, validation, Ctrl+S, preserves tab
  await p.locator('nav button', {hasText: 'Test Steps'}).click()
  await click('Edit test')
  await p.waitForSelector('.edit-bar')
  await p.locator('.step-link input').first().check()
  // Escape closes an open menu without leaving the editor.
  await click('Step 1 actions')
  await p.keyboard.press('Escape')
  assert.equal(await p.locator('.menu:popover-open').count(), 0)
  assert.equal(await p.locator('.edit-bar').count(), 1)
  await click('Step 1 actions')
  await click('Move down')
  await p.getByLabel('Action 1', {exact: true}).fill('Tap the panel.')
  await click('Step 1 actions')
  await click('Insert step below')
  assert.equal(await p.locator('tbody tr').count(), 13)
  await click('Step 2 actions')
  await click('Remove step')
  assert.equal(await p.locator('tbody tr').count(), 12)

  // Validation error blocks invalid summary inline
  const summaryInput = p.getByLabel('Summary', {exact: true})
  const origSummary = await summaryInput.inputValue()
  await summaryInput.fill('Verify bad summary')
  await click('Save draft')
  await p.locator('.field-err').first().waitFor()
  await summaryInput.fill(origSummary)

  // Switch to BDD tab during edit, then back to Test Steps, then save via Ctrl+S
  await p.locator('nav button', {hasText: 'BDD'}).click()
  await p.getByRole('textbox', {name: 'Scenario', exact: true}).waitFor()
  await p.locator('nav button', {hasText: 'Test Steps'}).click()
  await p.keyboard.press('Control+s')
  await p.locator('.edit-bar').waitFor({state: 'detached'})
  assert.match(await p.locator('nav button[aria-pressed=true]').innerText(), /^Test Steps/)
  assert.equal(cases.get(pilot.id).controls[2], 'home.gear')
  assert.deepEqual(cases.get(pilot.id).stepCriteria[2], [0])
  assert.equal(cases.get(pilot.id).steps[0][0], 'Tap the panel.')

  // 4. Direct 1-click Mark reviewed + Export & handoff
  await click('Mark reviewed')
  await p.locator('.status-tag.status-reviewed').first().waitFor()
  await click('Prepare handoff')
  assert.match(await p.locator('dialog code').innerText(), /update to ACTMG2-5509/)
  for (const name of ['Download steps CSV', 'Download test JSON']) {
    const [dl] = await Promise.all([p.waitForEvent('download'), click(name)])
    assert.ok(dl.suggestedFilename().startsWith(pilot.id))
  }
  await click('Close')

  // 5. New test opens in-place editor on BDD tab, saves, and switching cases preserves active tab
  await click('Test actions')
  await click('Write a test')
  await p.waitForSelector('.edit-bar')
  assert.equal(await p.locator('nav button[aria-pressed=true]').innerText(), 'BDD')
  await p.getByLabel('Summary', {exact: true}).fill('Wall - Select Room')
  await p.getByRole('textbox', {name: 'Scenario', exact: true}).fill('Change rooms.')
  await p.getByLabel('BDD ·').fill('GIVEN setup\nWHEN tapped\nTHEN visible')
  await p.locator('.meta-drawer input[type=checkbox]').first().check()
  await p.locator('nav button', {hasText: 'Preconditions'}).click()
  await p.getByLabel('Preconditions · one per line').fill('Setup ready')
  await p.locator('nav button', {hasText: 'Notes'}).click()
  await p.getByLabel('Coverage notes · one per line').fill('Focused check')
  await p.locator('nav button', {hasText: 'Test Steps'}).click()
  await p.getByLabel('Action 1', {exact: true}).fill('Tap room')
  await p.getByLabel('Expected result 1', {exact: true}).fill('Room visible')
  await click('Save draft')
  await p.locator('.edit-bar').waitFor({state: 'detached'})
  assert.equal(cases.size, 2)

  // Switch to BDD tab and step to previous case -> BDD tab is preserved!
  await p.locator('nav button', {hasText: 'BDD'}).click()
  await p.getByRole('button', {name: 'Previous test case'}).click()
  assert.equal(await p.locator('h1').innerText(), pilot.summary)
  assert.equal(await p.locator('nav button[aria-pressed=true]').innerText(), 'BDD')

  // 6. Sprint rail, direct generation, optional preview, model selection and receipt
  const requested = []
  const requestedBodies = {}
  await p.route('**/api/analyze/*', route => {
    const reqUrl = route.request().url()
    if (reqUrl.endsWith('/status') || reqUrl.endsWith('/clear') || reqUrl.endsWith('/cancel')) return route.fallback()
    const key = reqUrl.split('/').pop()
    requested.push(key)
    const body = route.request().postData() ? route.request().postDataJSON() : null
    if (body) requestedBodies[key] = body
    assert.equal(route.request().method(), 'POST')
    if (key === 'ACTMG2-11') return route.fulfill({status: 503, json: {detail: 'Sign in to Devin CLI'}})
    if (key === 'ACTMG2-12') return route.fulfill({json: {existing: 'ACTMG2-5509'}})
    if (key === 'ACTMG2-5442') return route.fulfill({json: {existing: 'ACTMG2-5510'}})
    const story = {...pilot.context, issueType: 'Story', title: 'Planned change'}
    if (key === 'ACTMG2-14') return route.fulfill({json: {story}})
    const item = {
      ...pilot,
      bug: key,
      id: 'TC-TEST-013',
      xray: '',
      local: false,
      review: 'Draft',
      summary: 'Workspace - Open draft',
      context: {...story, plan: 'ACTMG2-22'},
    }
    return route.fulfill({
      json: {
        items: [item, {...item, id: 'TC-TEST-014', summary: 'Workspace - Second draft'}],
        receipt: {
          sessionId: 'quiet-otter',
          model: 'Claude Sonnet 4.6',
          promptTokens: 32000,
          cachedTokens: 28000,
          completionTokens: 2200,
          totalTokens: 34200,
          durationSec: 48,
          attempts: 1,
        },
      },
    })
  })

  await click('Sprint')
  await p.getByText('MG2 Sprint 24').waitFor()
  assert.equal(await p.locator('.sprint-row').count(), 2)
  await p.getByLabel('Ticket type').selectOption('stories')
  assert.equal(await p.locator('.sprint-row').count(), 1)
  assert.match(await p.locator('.sprint-row').first().innerText(), /ACTMG2-5599/)

  // The overview exposes linked keys and generation controls without opening a second dialog.
  await p.locator('.sprint-row-main').first().click()
  const dlg = p.locator('dialog')
  await p.getByText(/2 Jira tests already linked/).waitFor()
  assert.equal(await p.getByText('Preview and AI options').count(), 0)
  assert.equal(await p.locator('.existing-warn a[href$="ACTMG2-5501"]').count(), 1)
  assert.equal(await p.locator('.existing-warn a[href$="ACTMG2-5502"]').count(), 1)
  assert.equal(await p.getByRole('button',{name:'Propose test plan'}).count(),0)
  assert.deepEqual(previews,[])
  await click('Sprint')
  await p.getByLabel('Ticket type').selectOption('all')

  // Missing criteria do not divert generation to a questions or planning request.
  await click('More')
  await click('Analyze ticket')
  const ticket = dlg.getByLabel('Jira key or URL')
  await ticket.fill('ACTMG2-5442')
  await click('Preview ticket')
  await dlg.getByText('No acceptance criteria in Jira.').waitFor()
  assert.equal(await dlg.getByText('Draft PO questions').count(), 0)
  assert.equal(await dlg.getByRole('button', {name: 'Propose test plan'}).count(), 1)
  await dlg.getByRole('button', {name: 'Generate with Devin AI', exact: true}).click()
  await dlg.locator('a[href$="ACTMG2-5510"]').waitFor()
  assert.equal(requestedBodies['ACTMG2-5442'].allowNoPlan, true)
  assert.equal(requestedBodies['ACTMG2-5442'].mode ?? 'draft', 'draft')

  // Analyze dialog error, existing, story preview (actionable), model dropdown + notes, multi-draft batch opening on BDD + receipt
  await ticket.fill('ACTMG2-other')
  assert.equal(await dlg.locator('code').count(), 0)
  await ticket.fill('https://arthrex.atlassian.net/browse/ACTMG2-11?source=test')
  await dlg.getByRole('button', {name: 'Generate with Devin AI', exact: true}).click()
  await dlg.locator('[role=alert]').waitFor()
  assert.match(await dlg.locator('code').innerText(), /ACTMG2-11 draft/)
  await ticket.fill('ACTMG2-12')
  await dlg.getByRole('button', {name: 'Generate with Devin AI', exact: true}).click()
  await dlg.locator('a[href$="ACTMG2-5509"]').waitFor()
  await ticket.fill('ACTMG2-14')
  await dlg.getByRole('button', {name: 'Generate with Devin AI', exact: true}).click()
  await dlg.getByText('No Test Plan').waitFor()
  assert.equal(await dlg.getByRole('button', {name: 'Propose test plan', exact: true}).count(), 1)
  assert.equal(await dlg.getByRole('button', {name: 'Generate with Devin AI', exact: true}).count(), 1)
  await ticket.fill('actmg2-13')
  await dlg.getByLabel('Model', {exact: true}).selectOption('claude-sonnet-5-6-medium')
  assert.match(await dlg.getByLabel('Notes (optional)').inputValue(), /one action per step/)
  await dlg.getByLabel('Notes (optional)').fill('UI steps only, skip SSH checks')
  await dlg.getByRole('button', {name: 'Generate with Devin AI', exact: true}).click()
  await p.locator('.suite-case').getByText('Workspace - Open draft').waitFor()
  assert.equal(await p.locator('.suite-case').count(),2)
  assert.deepEqual(requested, ['ACTMG2-5442', 'ACTMG2-11', 'ACTMG2-12', 'ACTMG2-14', 'ACTMG2-13'])
  assert.equal(requestedBodies['ACTMG2-13']?.expectations, 'UI steps only, skip SSH checks')
  assert.equal(requestedBodies['ACTMG2-13']?.model, 'claude-sonnet-5-6-medium')
  assert.equal(requestedBodies['ACTMG2-13'].allowNoPlan, true)
  assert.deepEqual(previews, ['ACTMG2-5442'])
  assert.equal(await p.locator('.analysis-bar .run-receipt').count(), 0)
  await p.locator('.analysis-bar').getByRole('button', {name: 'Details'}).click()
  assert.match(await p.locator('.analysis-bar .run-receipt').innerText(), /48s · 6\.2k new \+ 28\.0k cached tokens · Claude Sonnet 4\.6/)
  await p.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {value: {
      async writeText(text) {
        if (!window.allowCopy) throw new Error('Clipboard unavailable')
        window.copiedText = text
      },
    }})
  })
  await p.getByRole('button', {name: 'Copy Devin CLI command'}).click()
  await p.getByRole('button', {name: 'Copy failed. Try again'}).waitFor()
  await p.evaluate(() => {window.allowCopy = true})
  await p.locator('.analysis-bar .cli-btn').click()
  await p.getByText('Copied: devin -r quiet-otter').waitFor()
  assert.equal(await p.evaluate(() => window.copiedText), 'devin -r quiet-otter')
  await p.getByRole('button', {name: 'Dismiss analysis status'}).click()
  await p.locator('.suite-case .item').first().click()
  await p.getByTitle('Switch test').click()
  assert.equal(await p.locator('.case-list .item').count(), 2)
  await click('Show context')
  await p.getByText('Test plan ACTMG2-22').waitFor()
  await p.locator('.case-list .item').last().click()
  assert.equal(await p.locator('h1').innerText(), 'Workspace - Second draft')
  assert.match(await p.locator('nav button[aria-pressed=true]').innerText(), /Test Steps/)

  // Background analysis recovery via /api/analyze/status + Stop button (/api/analyze/cancel)
  analysisStatus = {
    state: 'running',
    key: 'ACTMG2-5599',
    startedAt: Date.now() / 1000 - 12,
    finishedAt: null,
    result: null,
    error: '',
    statusCode: null,
    receipt: null,
  }
  await p.reload()
  await p.locator('.analysis-bar.state-running').waitFor()
  assert.match(await p.locator('.analysis-bar').innerText(), /Analyzing ACTMG2-5599/)
  await p.locator('.analysis-bar .bar-stop').click()
  await p.locator('.analysis-bar.state-cancelled').waitFor()
  assert.equal(cancelCalls, 1)
  assert.match(await p.locator('.analysis-bar').innerText(), /Stopped analysis of ACTMG2-5599/)
  await p.getByRole('button', {name: 'Dismiss analysis status'}).click()

  // Find tickets and tests modal
  await click('Find tickets and tests')
  await p.getByPlaceholder('Search by ticket, Jira URL, test ID or title').fill('TC-WRS')
  assert.equal(await p.locator('dialog .item').count(), 1)
  await p.locator('dialog .item').click()
  assert.equal(await p.locator('h1').innerText(), pilot.summary)

  // 7. No silent surprise Sprint auto-refresh when stale; manual refresh displays token receipt
  sprintState = {...sprintState, stale: true}
  await p.reload()
  await p.waitForSelector('nav')
  await p.waitForTimeout(200)
  assert.equal(sprintRefreshes, 0)
  await click('Sprint')
  await p.getByRole('button', {name: 'Refresh sprint'}).click()
  await p.locator('.sprint-receipt').waitFor()
  assert.equal(sprintRefreshes, 1)
  assert.match(await p.locator('.sprint-receipt').getAttribute('title'), /12\.8k tokens · SWE-2\.1 Low/)

  // 8. Connections dialog & header indicator
  await click('More')
  await click('Connections')
  await p.locator('.connection-state').filter({hasText: 'Missing credential'}).waitFor()
  const repoRow = p.locator('.connector').filter({has: p.getByRole('heading', {name: 'Code repositories'})})
  await repoRow.getByText('0 of 1 ready.').waitFor()
  assert.deepEqual(await p.locator('.connector h3').allTextContents(),
    ['Devin CLI', 'Jira', 'Bitbucket', 'Playwright', 'Code repositories'])
  await click('Set up code access')
  await repoRow.locator('.ready').waitFor()
  assert.equal(repoSyncs, 1)
  await repoRow.getByText('1 of 1 ready.').waitFor()
  const jiraRow = p.locator('.connector').filter({has: p.getByRole('heading', {name: 'Jira'})})
  await click('Check connections with Devin AI')
  await click('Sign in')
  nextCheck = 'connected'
  await click('Check connections with Devin AI')
  await jiraRow.locator('.ready').waitFor()
  assert.equal(await p.getByRole('button', {name: 'Sign in'}).count(), 0)
  await click('Close')
  await click('More')
  await click('Connections')
  await jiraRow.locator('.ready').waitFor()
  nextCheck = 'signed_out'
  await click('Check connections with Devin AI')
  await click('Reconnect')
  await jiraRow.locator('summary').click()
  await click('Disable locally')
  await click('Enable locally')
  await click('Refresh settings')
  assert.equal(await p.locator('dialog').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await click('Close')
  await p.locator('.sprint-row-main').first().click()
  await p.locator('.suite-case .item').first().click()

  // 9. Responsive viewports: zero horizontal overflow & nav fits cleanly
  for (const width of [1440, 900, 820, 390, 320]) {
    await p.setViewportSize({width, height: 812})
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow at ${width}`)
    assert.ok(await p.locator('nav').evaluate(e => e.scrollWidth <= e.clientWidth), `Nav overflow at ${width}`)
  }
})

test('overview previews outcomes, preserves all clauses and opens only mapped tests', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(4500)
  const criteria = ['GIVEN two displays\nWHEN I route to A\nTHEN routing fails\nWHEN I route to B\nTHEN routing succeeds', 'Check both models']
  const item = {...pilot,context:{...pilot.context,criteria},mapped:[0]}
  const posts = []
  await page.route('**/api/**', route => {
    const req = route.request()
    if (req.method() !== 'GET') posts.push(req.url())
    const json = {'/api/cases':{items:[item],skipped:[]},'/api/sprint':{items:[],stale:true},
      '/api/analyze/status':{state:'idle'},'/api/models':{items:[]},'/api/repairs':[],
      '/api/connections':{servers:[],checks:{},previous:[]}}[new URL(req.url()).pathname] ?? {cached:false}
    return route.fulfill({json})
  })
  await page.goto(`http://127.0.0.1:8765/#${pilot.bug}`)
  const click = name => page.getByRole('button',{name,exact:true}).click()
  await click('Overview')
  await page.getByText('1 of 2 mapped').waitFor()
  const info = page.getByText('How Devin AI is used')
  assert.equal(await page.locator('#overview-load-info').isVisible(),false)
  await info.click()
  assert.ok(await page.locator('#overview-load-info').isVisible())
  await info.click()
  const story = await page.locator('.overview-story').boundingBox()
  assert.equal(story.width,(await page.locator('.ticket-overview').boundingBox()).width)
  assert.ok((await page.locator('.overview-work').boundingBox()).y >= story.y + story.height)
  assert.match(await page.locator('.overview-ac summary').innerText(),/routing fails/)
  await click('Expand all')
  await page.getByText('routing succeeds',{exact:true}).waitFor()
  for (const width of [1280,390,320]) {
    await page.setViewportSize({width,height:800})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  await click('Collapse all')
  await page.locator('.overview-ac summary').press('Enter')
  await page.locator('.ac-test').click()
  await page.getByRole('heading',{name:item.summary,exact:true}).waitFor()
  assert.deepEqual(posts,[])
})

test('generate on a populated ticket proposes gaps without reopening or replacing a saved test', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const saved = {...pilot, xray:'', local:true, review:'Draft', revision:'b'.repeat(64)}
  const proposal = {...saved, id:'TC-LOCAL-099', summary:'Settings - New outcome',notes:['Edge scenario: Only one source remains.']}
  const posts = []
  await page.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === 'POST') {
      const body = req.postDataJSON()
      if (path.startsWith('/api/authoring/plan/')) {
        const live = body.researchMode !== 'saved'
        return route.fulfill({json:{id:(live?'a':'b').repeat(64),research:live,
          reason:live?'Old evidence.':'Using saved sources.',requests:1,inputTokens:3400,evidenceTokens:500,
          chunks:[{ids:[saved.id]}],manifest:{included:1,available:1,partial:[],omitted:[]}}})
      }
      posts.push({path, mode:body.mode, targets:body.targets, plan:body.approvedPlan, research:body.research})
      const area = {tests:[],finding:'Behavior not specified.'}
      return route.fulfill({json:{mode:'gaps',proposals:posts.length===1?[]:[proposal],targets:body.targets,
        research:body.research, assessment:{positive:{tests:[saved.id],finding:'Normal use.'},negative:area,edge:area,
          recovery:area,questions:['What happens when the source disconnects?'],rationale:'Reconnect behavior is unknown.'}}})
    }
    const json = {
      '/api/cases':{items:[saved],skipped:[]}, '/api/sprint':{items:[],stale:true}, '/api/models':{items:[]},
      '/api/repairs':[], '/api/analyze/status':{state:'idle'}, '/api/connections':{servers:[],checks:{},previous:[]},
      [`/api/research/${pilot.bug}`]:{refresh:true,reason:'Old evidence.'},
    }[path] ?? {cached:false}
    return route.fulfill({json})
  })
  await page.goto(`http://127.0.0.1:8765/#${pilot.bug}`)
  await page.getByRole('button',{name:'Generate with AI'}).click()
  await page.getByText(/Old evidence/).waitFor()
  assert.equal(posts.length,0)
  await page.getByRole('button',{name:'Assess coverage with AI'}).click()
  const report = page.getByRole('region',{name:'Coverage assessment'})
  await report.getByText('0 tests proposed').waitFor()
  assert.equal(await report.locator('details[open]').count(),0)
  await report.getByText('Coverage findings').click()
  await report.locator('.coverage-area summary').first().press('Enter')
  await report.getByText('Normal use.').waitFor()
  await report.getByText('Open questions (1)').click()
  await page.getByText('What happens when the source disconnects?').waitFor()
  await report.getByText('Research rationale').click()
  await page.getByText('Reconnect behavior is unknown.').waitFor()
  assert.equal(posts[0].research,true)
  assert.equal(posts[0].plan,'a'.repeat(64))
  for (const width of [320,1280]) {
    await page.setViewportSize({width,height:800})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  }
  await page.getByRole('button',{name:'Generate with AI'}).click()
  await page.getByRole('radio',{name:'Saved research only'}).check()
  await page.getByText(/Using saved sources/).waitFor()
  await page.getByRole('button',{name:'Assess coverage with AI'}).click()
  await report.getByText('1 test proposed').waitFor()
  await report.getByText('Edge scenario',{exact:true}).click()
  await report.getByText('Only one source remains.').waitFor()
  await page.getByRole('button',{name:'Open in editor'}).click()
  assert.equal(await page.getByLabel('Summary',{exact:true}).inputValue(),proposal.summary)
  assert.equal(posts.length,2)
  assert.deepEqual(posts[1],{path:`/api/analyze/${pilot.bug}`,mode:'gaps',targets:{[saved.id]:saved.revision},
    plan:'b'.repeat(64),research:false})
})

test('review notes do not exclude reviewed tests but technical problems and drafts do', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({viewport:{width:320,height:800},hasTouch:true})
  page.setDefaultTimeout(5000)
  const ticket = pilot.bug
  const items = [1,2,3].map(n => ({...pilot,id:`TC-MIX-00${n}`,revision:String(n).repeat(64),local:true,
    review:n===3?'Draft':'Reviewed',xray:'',preconditions:n===1?['Blocked: confirm model']:['Display connected']}))
  const cases = items.map((c,i)=>({...c,description:'Scenario: Saved scenario\n\nGIVEN ready\nWHEN used\nTHEN shown',
    problem:['','Invalid metadata','Review this test first'][i]}))
  const view = {ticket,cases,history:[],job:{state:'idle'}}
  const posts = []
  await page.route('**/api/**',route=>{
    const req=route.request(), path=new URL(req.url()).pathname
    if(req.method()==='POST') {
      posts.push([path,req.postDataJSON()])
      return route.fulfill({json:view})
    }
    const json = {'/api/cases':{items,skipped:[]},'/api/sprint':{items:[],stale:true},'/api/models':{items:[]},
      '/api/analyze/status':{state:'idle'},'/api/repairs':[],[`/api/publish/${ticket}`]:view,
      '/api/connections':{servers:[],checks:{},previous:[]}}[path] ?? {cached:false}
    return route.fulfill({json})
  })
  const button = name => page.getByRole('button',{name,exact:true})
  await page.goto(`http://127.0.0.1:8765/#${ticket}`)
  await page.getByLabel('Select all').check()
  const first = page.locator('.suite-case').first()
  await first.getByText(/Review notes/).tap()
  await first.getByText('confirm model',{exact:true}).waitFor()
  assert.equal(await first.getByText(/Publishing blockers/).count(),0)
  await button('Refine with AI').tap()
  await page.getByLabel('Investigate unresolved prerequisites').waitFor()
  await page.getByLabel('What should change across 3 tests?').waitFor()
  await page.keyboard.press('Escape')
  await button('Review selected').tap()
  await page.locator('.review-meta').getByText('Reviewed').waitFor()
  assert.equal(await page.locator('.review-context details[open]').count(),0)
  await page.getByText('Review notes (1)').tap()
  await page.getByText('confirm model',{exact:true}).waitFor()
  await button('Next test').click()
  await page.getByText('Publishing blockers (1)').tap()
  await page.getByText('Invalid metadata').waitFor()
  await button('Previous test').click()
  await page.locator('.review-picker button').last().click()
  const include = page.locator('.batch-review input[type=checkbox]')
  assert.equal(await include.count(),1)
  await include.uncheck()
  assert.ok(await button('Mark 0 tests reviewed').isDisabled())
  await page.reload()
  await button('Mark 0 tests reviewed').waitFor()
  await page.locator('.review-meta').getByText('Draft').waitFor()
  assert.equal(await include.isChecked(),false)
  await button('Edit test').first().click()
  await page.locator('.edit-bar').waitFor()
  await button('Cancel').click()
  await button('Mark 0 tests reviewed').waitFor()
  assert.equal(await include.isChecked(),false)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  await button('Back to tests').click()
  assert.deepEqual(posts,[])
  await button('Publish ready (1)').click()
  await button('Check Jira').waitFor()
  assert.deepEqual(posts,[[`/api/publish/${ticket}/check`,{cases:[{id:items[0].id,revision:items[0].revision,distinct:{}}]}]])
})

test('review saves only selected drafts before Jira checks and stops on revision conflicts', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const ticket = pilot.bug
  const items = [1, 2, 3].map(i => ({...pilot, id:`TC-BATCH-00${i}`, summary:`Batch - Outcome ${i}`,
    xray:'', local:true, review:i === 3 ? 'Reviewed' : 'Draft', revision:String(i).repeat(64)}))
  const posts = []
  let conflict = true
  await page.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const view = () => ({ticket, history:[], job:{state:'idle'}, cases:items.map(c => ({...c,
      description:c.scenario, problem:c.review === 'Draft' ? 'Review this test first' : ''}))})
    if (request.method() === 'POST') {
      const body = request.postDataJSON()
      posts.push({path, body})
      if (path === '/api/cases') {
        const row = items.find(c => c.id === body.id)
        if ((conflict && row === items[1]) || request.headers()['if-match'] !== row.revision)
          return route.fulfill({status:409, json:{detail:'Conflict'}})
        Object.assign(row, {review:body.review, revision:'a'.repeat(64)})
        return route.fulfill({json:row})
      }
      if (path.endsWith('/check')) return route.fulfill({json:{...view(), job:{
        state:'done', approval:'checked', approves:'create', approvedIds:body.cases.map(c => c.id),
        expiresAt:Date.now()/1000+600,
      }}})
      if (path.endsWith('/approve')) {
        const history = items.slice(0,2).map((c,i) => {
          Object.assign(c,{published:true,xray:`ACTMG2-${800+i}`})
          return {case_id:c.id, key:c.xray, state:'verified', title:c.summary}
        })
        return route.fulfill({json:{...view(),history,job:{state:'done',kind:'publish'}}})
      }
      return route.abort()
    }
    const json = {
      '/api/cases':{items,skipped:[]}, '/api/sprint':{items:[],stale:true}, '/api/models':{items:[]},
      '/api/repairs':[], '/api/analyze/status':{state:'idle'}, [`/api/publish/${ticket}`]:view(),
      '/api/connections':{servers:[],checks:{},previous:[]},
    }[path] ?? {cached:false}
    return route.fulfill({json})
  })
  await page.goto(`${process.env.TESTFLOW_URL || 'http://127.0.0.1:8765'}/#${ticket}`)
  const button = name => page.getByRole('button', {name, exact:true})
  await page.getByLabel('Filter cases').selectOption('Draft')
  assert.equal(await button('Publish status').count(),0)
  assert.equal(await button('Review next').count(),0)
  assert.ok(await button('Generate with AI').isEnabled())
  await page.getByLabel('Select visible').check()
  await page.getByLabel('Filter cases').selectOption('Reviewed')
  await page.getByText('2 selected (2 hidden)').waitFor()
  await page.getByLabel('Filter cases').selectOption('All')
  await page.locator('.suite-case .item').first().click()
  await page.getByText(/1 of 2/).first().waitFor()
  await page.goBack()
  await page.getByText('2 selected',{exact:true}).waitFor()
  await page.reload()
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({width,height:800})
    assert.ok(await button('Refine with AI').isEnabled())
    assert.equal(await button('Publish selected').count(),0)
    assert.ok(await button('Review selected').isEnabled())
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  await button('Review selected').click()
  assert.equal(await page.locator('.review-picker button').count(),2)
  assert.equal(await page.locator('.review-reader h2').count(),1)
  assert.equal(await page.getByText(/TC-BATCH-003/).count(),0)
  await page.reload()
  await button('Mark 2 tests reviewed').click()
  await page.getByText(/Check remaining drafts/).waitFor()
  assert.deepEqual(posts.map(p => p.path), ['/api/cases','/api/cases'])
  conflict = false
  await button('Mark 1 test reviewed').click()
  await button('Publish selected').click()
  await page.getByText('Selected tests', {exact:true}).waitFor()
  const approve = button('Approve and publish 2 tests')
  await approve.waitFor()
  assert.deepEqual(posts.map(p => p.path), ['/api/cases','/api/cases','/api/cases',`/api/publish/${ticket}/check`])
  assert.deepEqual(posts.at(-1).body.cases, items.slice(0,2).map(({id,revision}) => ({id,revision,distinct:{}})))
  assert.equal(await page.locator('.publish-list input:checked').count(), 2)
  assert.equal(await page.getByText(/TC-BATCH-003/).count(), 0)
  await page.reload()
  await button('Check Jira').click()
  await approve.click()
  await page.locator('.suite-case-actions a').nth(1).waitFor()
  assert.equal(await page.locator('.suite-case-actions [aria-label="Verified in Xray"]').count(),2)
  assert.deepEqual(posts.slice(4).map(p => p.path), [`/api/publish/${ticket}/check`,`/api/publish/${ticket}/approve`])
})

test('publish: preview, duplicate reason, approval, progress and recovery', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage({viewport: {width: 1440, height: 900}})
  p.setDefaultTimeout(4500)
  const ticket = 'ACTMG2-80'
  const make = (id, review) => ({...pilot, bug: ticket, id, xray: '', review, local: true, revision: id.slice(-1).repeat(64)})
  const saved = [make('TC-PUB-001', 'Reviewed'), make('TC-PUB-002', 'Draft')]
  const cases = saved.map(c => ({...c, description: 'Scenario: Saved scenario', problem: c.review === 'Draft' ? 'Review this test first' : ''}))
  const view = {ticket, cases, history: [], job: {state: 'idle'}}
  const posts = []
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  const passed = {name: 'Signed in as Sam', ok: true, detail: ''}
  const approve = approves => ({state: 'done', kind: 'check', checks: [passed], approval: 'once', approves,
    approvedIds: ['TC-PUB-001'], expiresAt: Date.now() / 1000 + 600})
  await p.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === 'POST') {
      const body = req.postDataJSON()
      posts.push([path.split('/').pop(), body])
      if (path.endsWith('/check')) view.job = body.cases[0].distinct['ACTMG2-7'] ? approve('create') : {
        state: 'done', kind: 'check', checks: [passed, {name: 'No unresolved duplicates', ok: false, detail: '1 possible match to resolve.'}],
        matches: {'TC-PUB-001': [{key: 'ACTMG2-7', title: 'Close title', linked: false, exact: false}]},
      }
      if (path.endsWith('/approve')) view.job = {state: 'running', kind: 'publish', stage: 'Creating TC-PUB-001'}
      if (path.endsWith('/reconcile')) view.job = approve('steps')
      return route.fulfill({json: view})
    }
    if (path === `/api/publish/${ticket}`) return route.fulfill({json: view})
    const responses = {
      '/api/cases': {items: saved, skipped: []},
      '/api/sprint': {sprintName: 'Offline', stale: false, fetchedAt: Date.now() / 1000, items: []},
      '/api/connections': {signedIn: false, servers: [], checks: {}, previous: []},
      '/api/models': {items: []}, '/api/repairs': [], '/api/analyze/status': {state: 'idle'},
    }
    return route.fulfill({json: responses[path] ?? {cached: false}})
  })
  const click = name => p.getByRole('button', {name, exact: true}).click()
  await p.goto(`${process.env.TESTFLOW_URL || 'http://127.0.0.1:8765'}/#${ticket}`)
  await click('Test cases (2)')
  await p.getByLabel('Select TC-PUB-001').check()
  await click('Publish selected')
  await p.getByRole('heading', {name: 'Publish to Jira'}).waitFor()
  await p.locator('.publish input[type=checkbox]').first().waitFor()
  assert.equal(await p.locator('.publish input[type=checkbox]').count(), 1)
  await p.locator('.publish summary').click()
  await p.getByText('Scenario: Saved scenario').waitFor()
  await p.getByText('1 possible match to resolve.').waitFor()
  assert.equal(await p.getByRole('button', {name: /Approve/}).count(), 0)
  const reason = p.getByLabel(/What does TC-PUB-001 cover/)
  await reason.fill('Covers the other room')
  await click('Check Jira')
  const go = p.getByRole('button', {name: 'Approve and publish 1 test'})
  await go.waitFor()
  assert.equal(posts[1][1].cases[0].distinct['ACTMG2-7'], 'Covers the other room')
  // Changing the selection takes the approval away until Jira is checked again.
  await p.locator('.publish input[type=checkbox]:enabled').uncheck()
  assert.equal(await go.count(), 0)
  await p.locator('.publish input[type=checkbox]:enabled').check()
  await click('Check Jira')
  await go.click()
  await p.getByText('Creating TC-PUB-001').waitFor()
  await p.getByRole('button', {name: 'Stop after this test'}).waitFor()
  assert.deepEqual(posts.at(-1), ['approve', {approval: 'once'}])
  cases[0].problem = 'Check its status in Jira first'
  view.history = [{case_id: 'TC-PUB-001', title: pilot.summary, state: 'steps_missing', key: 'ACTMG2-9001', detail: 'Created, but it has no steps yet.'}]
  view.job = {state: 'error', kind: 'publish', error: 'ACTMG2-9001 has no steps yet.'}
  await p.getByRole('alert').getByText('ACTMG2-9001 has no steps yet.').waitFor()
  await click('Check status in Jira')
  await p.getByRole('button', {name: 'Approve and import steps for 1 test'}).waitFor()
  for (const width of [1440, 1024, 390]) {
    await p.setViewportSize({width, height: 900})
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Publish overflow at ${width}`)
    if (process.env.SHOTS) await p.screenshot({path: `${process.env.SHOTS}/recover-${width}.png`})
  }
  await click(`Back to ${ticket}`)
  await p.getByRole('button', {name: 'View publishing details'}).waitFor()
  view.history[0].state = 'unknown'
  view.job = {state: 'idle'}
  await p.goBack()
  await p.getByText('Needs checking').waitFor()
  assert.equal(await p.getByRole('button', {name: /^Approve/}).count(), 0)
  assert.equal(posts.at(-1)[0], 'reconcile')
  view.job = {...approve('steps'), expiresAt: Date.now() / 1000 - 1}
  await p.reload()
  await p.getByText(/Approval expired/).waitFor()
  assert.equal(await p.getByRole('button', {name: /^Approve/}).count(), 0)
  assert.deepEqual(errors, [])
})

test('saving never raises a false navigation error, toasts dismiss themselves, and blocked navigation asks in context', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage({viewport: {width: 1280, height: 800}})
  p.setDefaultTimeout(4500)
  const first = {...pilot, revision: 'a'.repeat(64), local: true, review: 'Draft', xray: ''}
  const cases = [first]
  const errors = []
  p.on('pageerror', err => errors.push(err.message))
  await p.route('**/api/**', route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST') {
      if (path === '/api/cases') {
        const input = request.postDataJSON()
        const saved = {...input, id: input.id || 'TC-NEW-001', revision: 'b'.repeat(64)}
        const at = cases.findIndex(x => x.id === saved.id)
        if (at >= 0) cases[at] = saved
        else cases.push(saved)
        return route.fulfill({json: saved})
      }
      return route.fulfill({json: {state: 'idle'}})
    }
    const json = {
      '/api/repairs': [], '/api/cases': {items: cases, skipped: []},
      '/api/models': {items: []},
      '/api/sprint': {items: [], stale: true}, '/api/connections': {servers: [], checks: {}, previous: []},
      '/api/analyze/status': {state: 'idle'}, '/api/usage': {session: {}, today: {}, recent: []},
    }[path] ?? {cached: false}
    return route.fulfill({json})
  })
  await p.goto(`${process.env.TESTFLOW_URL || 'http://127.0.0.1:8765'}/#${pilot.bug}/${pilot.id}`)
  const click = name => p.getByRole('button', {name, exact: true}).first().click()
  await p.locator('h1').waitFor()

  // Saving a duplicated draft changes the route hash: the navigation guard must not mistake
  // the app's own hash update for the user leaving mid-edit.
  await click('Test actions')
  await click('Write a test')
  await p.getByLabel('Summary', {exact: true}).fill('Settings - Copied regression check')
  await p.getByRole('textbox', {name: 'Scenario', exact: true}).fill('Copied scenario.')
  await p.locator('nav button', {hasText: 'BDD'}).click()
  await p.getByLabel('BDD ·').fill('GIVEN setup\nWHEN acted\nTHEN outcome')
  for (const input of await p.locator('.meta-fields input[type=text], .meta-fields input:not([type])').all()) {
    await input.fill('Fixture')
  }
  for (const [tab, field, text] of [
    ['Preconditions', 'Preconditions · one per line', 'Setup ready'],
    ['Notes', 'Coverage notes · one per line', 'Focused check'],
    ['Test Steps', 'Action 1', 'Select room A'],
    ['Test Steps', 'Expected result 1', 'Room A appears'],
  ]) {
    await p.locator('nav button', {hasText: tab}).click()
    await p.getByLabel(field, {exact: true}).fill(text)
  }
  await click('Save draft')
  await p.getByText(/Saved locally/).waitFor()
  assert.equal(await p.getByText(/before leaving/).count(), 0)
  assert.equal(await p.locator('.edit-bar').count(), 0)

  // The confirmation dismisses itself instead of lingering over the next task.
  await p.getByText(/Saved locally/).waitFor({state: 'detached', timeout: 8000})

  // Leaving with unsaved edits asks in the edit bar instead of showing a detached error.
  await click('Edit test')
  await p.getByLabel('Summary', {exact: true}).fill('Settings - Unsaved change')
  await p.evaluate(() => {location.hash = '#ACTMG2-5466'})
  await p.getByText('Discard edits and leave?').waitFor()
  assert.equal(await p.locator('.edit-bar').count(), 1)
  assert.equal(await p.getByText(/before leaving/).count(), 0)
  await click('Keep editing')
  assert.equal(await p.getByText('Discard edits and leave?').count(), 0)
  assert.equal(await p.locator('.edit-bar').count(), 1)

  // The logo goes home through the same unsaved-edit guard.
  const home = p.getByRole('link', {name: 'TestFlow home'})
  await home.click()
  await p.getByText('Discard edits and leave?').waitFor()
  await click('Keep editing')
  assert.equal(await p.locator('.edit-bar').count(), 1)

  // Choosing Discard completes the navigation the user originally asked for.
  await p.evaluate(() => {location.hash = '#ACTMG2-5466'})
  await p.getByText('Discard edits and leave?').waitFor()
  await click('Discard')
  await p.locator('.ticket-tabs').waitFor()
  assert.equal(await p.locator('.edit-bar').count(), 0)
  await home.click()
  await p.locator('.ticket-tabs').waitFor({state: 'detached'})
  assert.equal(await p.evaluate(() => location.hash), '')
  assert.deepEqual(errors, [])
})

test('sprint keeps position and review advances only on successful review, never publishes on save', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage({viewport: {width: 1280, height: 760}})
  p.setDefaultTimeout(5000)
  const cases = [1, 2, 3].map(n => ({...pilot, id: `TC-LOCAL-00${n}`, local: true,
    summary: `Settings - Outcome ${n}`, review: 'Draft', xray: '',revision:String(n).repeat(64)}))
  const items = Array.from({length: 28}, (_, i) => ({key: i === 24 ? pilot.bug : `ACTMG2-${100 + i}`,
    title: i === 24 ? pilot.summary : `Room ${i} ${'LongTitle'.repeat(12)}`, issueType: 'Story',
    status: 'Open', linkedTests: 0, linksKnown: false}))
  const posts = []
  let reject = true
  await p.route('**/api/**', route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (req.method() === 'POST') {
      posts.push(path)
      if (reject) return route.fulfill({status: 400, json: {detail: 'Save failed'}})
      const data = req.postDataJSON()
      cases[cases.findIndex(c => c.id === data.id)] = data
      return route.fulfill({json: data})
    }
    const json = {
      '/api/cases': {items: cases, skipped: []}, '/api/sprint': {items, stale: true},
      [`/api/publish/${pilot.bug}`]: {ticket:pilot.bug,cases:cases.map(c=>({...c,problem:c.review==='Draft'?'Review this test first':''})),job:{state:'idle'},history:[]},
      '/api/models': {items: []}, '/api/repairs': [], '/api/analyze/status': {state: 'idle'},
      '/api/connections': {servers: [], checks: {}, previous: []},
    }[path] ?? {cached: false}
    return route.fulfill({json})
  })
  const press = name => p.getByRole('button', {name, exact: true}).press('Enter')
  await p.goto(process.env.TESTFLOW_URL || 'http://127.0.0.1:8765')
  const row = p.locator(`[data-ticket="${pilot.bug}"]`)
  await row.waitFor()
  for (const width of [390, 1440, 1280]) {
    await p.setViewportSize({width, height: 760})
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Sprint overflow at ${width}`)
  }
  await p.getByLabel('Ticket type').selectOption('stories')
  await row.focus()
  const y = await p.evaluate(() => scrollY)
  assert.ok(y > 0)
  await row.press('Enter')
  await p.locator('.suite-case .item').nth(1).press('Enter')
  await press('Mark reviewed & next')
  await p.getByText('Save failed').waitFor()
  assert.equal(await p.locator('h1').innerText(), cases[1].summary)
  reject = false
  for (const i of [2, 0]) {
    await press('Mark reviewed & next')
    await p.getByRole('heading',{name:cases[i].summary,exact:true}).waitFor()
    await p.locator('tbody').waitFor()
  }
  await press('Mark reviewed')
  await p.getByRole('button', {name: 'Publish ready (3)'}).waitFor()
  assert.deepEqual(posts, Array(4).fill('/api/cases'))
  await press('Edit test')
  await p.getByLabel('Summary', {exact: true}).fill('Settings - Changed outcome')
  await press('Save draft')
  await p.getByRole('button', {name: 'Mark reviewed'}).waitFor()
  await press('Edit test')
  await p.getByLabel('Summary', {exact: true}).fill('Settings - Unsaved')
  await p.evaluate(() => {location.hash = ''})
  await p.getByText('Discard edits and leave?').waitFor()
  await press('Discard')
  await row.waitFor()
  assert.equal(await p.getByLabel('Ticket type').inputValue(), 'stories')
  assert.equal(await row.evaluate(el => document.activeElement === el), true)
  assert.equal(await p.evaluate(() => scrollY), y)
})

test('attach, remove and submit screenshots when refining and generating', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const p = await browser.newPage({viewport: {width: 1440, height: 900}})
  p.setDefaultTimeout(4500)
  const saved = {...pilot, revision: 'a'.repeat(64), local: true, review: 'Draft', xray: ''}
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const plans = [], calls = [], removed = [], errors = []
  let uploads = 0
  let release
  p.on('pageerror', err => errors.push(err.message))
  await p.route('**/api/**', async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path === '/api/attachments') {
      const id = String(++uploads).repeat(64) + '.png'
      if (uploads === 1) await new Promise(resolve => {release = resolve})
      return route.fulfill({json: {id}})
    }
    if (path.startsWith('/api/attachments/')) {
      if (request.method() === 'DELETE') removed.push(path.split('/').pop())
      return route.fulfill({body: png, contentType: 'image/png'})
    }
    if (path.startsWith('/api/authoring/plan/')) {
      plans.push(request.postDataJSON())
      return route.fulfill({json: {id: 'b'.repeat(64), research: false, reason: ''}})
    }
    if (path.startsWith('/api/analyze/ACTMG2')) {
      calls.push(request.postDataJSON())
      return route.fulfill({status: 409, json: {detail: 'Devin could not view an attached image.'}})
    }
    const json = {
      '/api/repairs': [], '/api/cases': {items: [saved], skipped: []}, '/api/models': {items: []},
      '/api/sprint': {items: [], stale: true}, '/api/connections': {servers: [], checks: {}, previous: []},
      '/api/analyze/status': {state: 'idle'},
    }[path] ?? {cached: false}
    return route.fulfill({json})
  })
  const paste = (label, text) => p.getByLabel(label).evaluate((el, {text, bytes}) => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], 'image.png', {type: 'image/png'}))
    if (text) data.setData('text/plain', text)
    return el.dispatchEvent(new ClipboardEvent('paste', {clipboardData: data, bubbles: true, cancelable: true}))
  }, {text, bytes: [...png]})
  const url = process.env.TESTFLOW_URL || 'http://127.0.0.1:8765'
  await p.goto(`${url}/#${pilot.bug}/${pilot.id}`)
  await p.getByRole('button', {name: 'Refine with AI', exact: true}).click()
  const notes = 'Refinement instructions'
  const send = p.getByRole('button', {name: 'Refine test', exact: true})
  await p.getByLabel(notes).fill('Use the labels shown')
  await p.waitForFunction(() => [...document.querySelectorAll('.authoring .primary')].some(b => !b.disabled))
  assert.equal(await paste(notes, 'copied cells'), true)
  assert.equal(uploads, 0)
  assert.equal(await paste(notes), false)
  await p.getByText('Attaching image...').waitFor()
  assert.equal(await send.isDisabled(), true)
  release()
  await p.getByAltText('Attached image 1').waitFor()
  const picker = p.locator('.authoring input[type=file]')
  assert.equal(await picker.isVisible(), false)
  await picker.setInputFiles({name: 'phone.heic', mimeType: 'image/heic', buffer: png})
  await p.getByText('Use a PNG, JPEG or WebP image.').waitFor()
  await picker.setInputFiles(Array.from({length: 4}, (_, i) => ({name: `${i}.png`, mimeType: 'image/png', buffer: png})))
  await p.getByText(/Attach up to 4 images/).waitFor()
  await p.getByAltText('Attached image 4').waitFor()
  assert.equal(await p.getByRole('button', {name: 'Add images'}).isDisabled(), true)
  for (const width of [390, 1440]) {
    await p.setViewportSize({width, height: 900})
    assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow at ${width}`)
  }
  for (let i = 0; i < 3; i++) await p.getByRole('button', {name: 'Remove image 2'}).click()
  await p.waitForFunction(() => document.activeElement?.textContent === 'Add images')
  assert.equal(removed.length, 3)
  const kept = ['1'.repeat(64) + '.png']
  await send.click()
  await p.getByText('Analysis failed for ' + pilot.bug).waitFor()
  assert.deepEqual(calls[0].images, kept)
  assert.deepEqual(plans.at(-1).images, kept)
  await p.getByAltText('Attached image 1').waitFor()

  await p.goto(`${url}/#ACTMG2-42`)
  await paste('Generation instructions (optional)')
  await p.getByAltText('Attached image 1').waitFor()
  await p.getByRole('button', {name: 'Generate test cases', exact: true}).click()
  await p.waitForFunction(() => document.querySelector('.analysis-bar'))
  assert.equal(calls[1].images.length, 1)
  assert.deepEqual(errors, [])
})
