import React, {useEffect, useRef, useState} from 'react'
import {X} from 'lucide-react'
import {ImageField, ImageStatus, useImages} from './Attachments'
import {DiffView, Field, ProposedTest, changeSummary, fields} from './ProposalDiff'
import {ExecutionReview} from './ExecutionReview'
import {AnalysisResult, AnalysisStatus, DeliveryPlan, ModelOption, Test, keyOf, statusOf, stepOrigins, validateDraft} from '../types'

type Revision = {saved: number; item: Test}
type Totals = {runs: number; tokens: number; unknown: number}
type Usage = {session: Totals; today: Totals; recent: {
  started: number; ticket: string; purpose: string; tokens: number | null; model: string; duration: number
}[]}
export type ProposalRequest = {
  researchMode?: ResearchMode
  approvedPlan?: string
  batch?: boolean
  research?: boolean
  mode: 'refine' | 'gaps'
  targets: Record<string, string>
  steps: number[]
  expectations: string
  previous: string
  model: string
  images?: string[]
}

function useLocal<T>(url: string, every = 0) {
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    const load = () => fetch(url, {signal: controller.signal}).then(async r => {
      if (!r.ok) throw Error()
      setData(await r.json())
    }).catch(() => {if (!controller.signal.aborted) setFailed(true)})
    void load()
    const timer = every ? setInterval(load, every) : 0
    return () => {
      clearInterval(timer)
      controller.abort()
    }
  }, [url, every])
  return {data, failed}
}

type Run = {id: string; ticket: string; state: string; started: number; recoverable: boolean; batch: boolean; mode: string; staged: boolean}
export type SavedRun = Run & {request: ProposalRequest; preview?: AnalysisResult}

export function Activity({open, recover}: {open: (run: SavedRun, resume: boolean) => void; recover: (ticket:string, rows: NonNullable<AnalysisResult['repairs']>) => void}) {
  const history = useLocal<Run[]>('/api/executions', 3000)
  const [error, setError] = useState('')
  const runs = Array.isArray(history.data) ? history.data.filter(r =>
    r.batch || r.recoverable || (r.staged && ['interrupted','error'].includes(r.state))) : []
  async function restore(row: Run) {
    try {
      const res = await fetch(`/api/executions/${row.id}/recover`, {method:'POST'})
      const result = await res.json()
      if (res.ok) recover(row.ticket,result.repairs)
      else setError(result.detail)
    } catch {setError('Check pending repairs before retrying.')}
  }
  async function load(id: string, resume: boolean) {
    try {
      const response = await fetch(`/api/executions/${id}`)
      if (!response.ok) throw Error()
      open(await response.json(), resume)
    } catch { setError('Could not open this run. Refresh Activity and try again.') }
  }
  const {data, failed} = useLocal<Usage>('/api/usage', 3000)
  if (!data) return <p>{failed ? 'Usage unavailable.' : 'Loading activity…'}</p>
  const peak = Math.max(1, ...data.recent.map(run => run.tokens ?? 0))
  return <>
    <div className="usage-totals">{Object.entries({Session: data.session, Today: data.today}).map(([label, stats]) =>
      <div className="usage-card" key={label}>
        <strong>{label}</strong>
        <span className="num">{stats.tokens.toLocaleString()} reported tokens in {stats.runs} {stats.runs === 1 ? 'run' : 'runs'}{stats.unknown > 0 && ` · ${stats.unknown} unknown`}</span>
      </div>)}</div>
    <p className="ticket-hint">Usage shows reported tokens, not ACUs. Browsing and editing do not use AI. After publishing, TestFlow uses AI to refresh the sprint if any tests were verified. Restarting the app resets the session count.</p>
    {runs.length > 0 && <>
      <h3>Authoring history</h3>
      {error && <p role="alert">{error}</p>}
      {runs.map(r => <div className="item" key={r.id}>
        <strong>{r.ticket}</strong> · {new Date(r.started*1000).toLocaleString()} · {r.state}
        <div className="row actions">
          {!!r.recoverable && <button onClick={() => load(r.id, false)}>Review saved suggestions</button>}
          {!!r.batch && !['done','running'].includes(r.state) && <button onClick={() => load(r.id, true)}>Reopen unfinished tests</button>}
          {!!r.staged && <button onClick={() => restore(r)}>Recover missing drafts</button>}
        </div>
      </div>)}
    </>}
    <h3>Recent requests</h3>
    {!data.recent.length && <p className="usage-empty">No AI requests recorded yet.</p>}
    {data.recent.map((run, i) => <div className="item usage-row" key={i}>
      <div className="row usage-row-head">
        <strong className="mono">{run.ticket || 'Workspace'}</strong>
        <span className="usage-purpose">{run.purpose}</span>
        <span className="push num usage-tokens">{run.tokens?.toLocaleString() ?? 'Unknown'} tokens</span>
      </div>
      {run.tokens !== null && <div className="usage-track" aria-hidden="true">
        <span style={{width: `${Math.max(4, (100 * run.tokens) / peak)}%`}} />
      </div>}
      <span className="usage-meta num">{new Date(run.started * 1000).toLocaleString()} · {run.model} · {run.duration}s</span>
    </div>)}
  </>
}

function changedFields(before: Test, after: Test) {
  return fields.filter(k => JSON.stringify(before[k]) !== JSON.stringify(after[k]))
}

function refined(before: Test, after: Test, selected: Field[]) {
    const next = {...before, review: 'Draft'}
    for (const name of selected) Object.assign(next, {[name]: after[name]})
    if (selected.includes('steps')) {
      next.controls = {}
      next.stepCriteria = {}
      const origins = stepOrigins(before.steps, next.steps)
      next.stepIds = origins.map(index => before.stepIds?.[index] ?? crypto.randomUUID())
      origins.forEach((index, i) => {
        const n = String(index+1)
        if (before.controls?.[n]) next.controls[i+1] = before.controls[n]
        if (before.stepCriteria?.[n]) next.stepCriteria![i+1] = before.stepCriteria[n]
      })
    }
    return next
}

function LinkChanges({before, after}: {before: Test; after: Test}) {
  const origins = stepOrigins(before.steps, after.steps)
  const lost = before.steps.flatMap((_,i) => !origins.includes(i) &&
    (before.controls?.[i+1] || before.stepCriteria?.[i+1]?.length) ? [i+1] : [])
  return lost.length ? <p role="alert">Saving removes control or AC links from original steps {lost.join(', ')}.
    Review the changed actions before accepting.</p> : null
}

export function ChangeSet({before, after, apply}: {before: Test; after: Test; apply: (item: Test) => void}) {
  const changed = changedFields(before, after)
  const [selected, setSelected] = useState<Field[]>(changed)
  if (!changed.length) return <p>No edits suggested for {before.id}.</p>
  const accept = () => apply(refined(before, after, selected))
  return <section>
    <h3>{before.id} · {changed.length} changed {changed.length === 1 ? 'field' : 'fields'}</h3>
    <ExecutionReview item={refined(before, after, selected)} />
    {selected.includes('steps') && <LinkChanges before={before} after={after} />}
    <DiffView before={before} after={after} changed={changed} excluded={changed.filter(k => !selected.includes(k))}
      heading={name => <label className="criterion-focus"><input type="checkbox" checked={selected.includes(name)}
        onChange={e => setSelected(e.target.checked ? [...selected, name] : selected.filter(k => k !== name))} />
        Include {name === 'bdd' ? 'BDD' : name}</label>} />
    <button className="primary" disabled={!selected.length} onClick={accept}>Apply selected changes to editor</button>
  </section>
}

export type ResearchMode = 'automatic' | 'refresh' | 'saved'

function ResearchAdvice({ticket}: {ticket: string}) {
  const {data} = useLocal<{refresh: boolean; reason: string}>(`/api/research/${ticket}`)
  return data?.refresh ? <span>Live research recommended: {data.reason} </span> : null
}

export function ResearchModes({mode, change, disabled, drafting, plan, ticket}: {
  ticket?: string
  mode: ResearchMode; change: (value: ResearchMode) => void; disabled: boolean; drafting?: boolean; plan?: DeliveryPlan
}) {
  const group = React.useId()
  const options = [
    ['automatic','Automatic', drafting ? 'Check Jira for existing tests before drafting. Drafts that fail quality checks get one repair request.' : 'Use saved research unless the requested changes need a live check.'],
    ['refresh','Refresh research','Check Jira, comments, available pull requests and repository examples when you submit.'],
    ['saved','Saved research only',drafting ? 'Requires a saved ticket preview. Skips the live duplicate check.' : 'Use local evidence without live lookups.'],
  ] as const
  return <fieldset className="research-modes" disabled={disabled}>
    <legend>Research mode</legend>
    {options.map(([value,title,hint]) => <label key={value}>
      <input type="radio" name={group} checked={mode === value} onChange={() => change(value)} aria-label={title}/>
      <span><strong>{title}:</strong> <span>{hint}</span></span>
    </label>)}
    <div role="status">
      {ticket && mode === 'automatic' && !plan && <ResearchAdvice ticket={ticket} />}
      {plan && <><strong>{plan.research ? 'Live research' : 'Saved research only'}.</strong> {plan.reason} </>}
      Submitting uses Devin AI in every mode. Live checks may take longer and use more tokens.
    </div>
  </fieldset>
}

function initialMode(seed?: ProposalRequest): ResearchMode {
  return seed?.researchMode ?? (seed ? seed.research ? 'refresh' : 'saved' : 'automatic')
}

function usePlan(ticket: string, payload: string) {
  const [estimate, setEstimate] = useState<{payload:string;plan?:DeliveryPlan;error?:string}>()
  useEffect(() => {
    if (!payload) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/authoring/plan/${ticket}`, {method:'POST', signal:controller.signal,
          headers:{'Content-Type':'application/json'}, body:payload})
        const data = await response.json()
        if (response.ok && typeof data.research !== 'boolean') throw Error('This server needs an update. Open the latest TestFlow instance.')
        if (!response.ok || !data.id) throw Error(typeof data.detail === 'string' ? data.detail : 'Cannot prepare context. Check the backend.')
        setEstimate({payload, plan:data})
      } catch (error) {
        if (!controller.signal.aborted) setEstimate({payload, error:(error as Error).message})
      }
    }, 450)
    return () => {clearTimeout(timer); controller.abort()}
  }, [payload, ticket])
  return estimate?.payload === payload ? estimate : undefined
}

function refineLabel(count: number) {
  return count === 1 ? 'Refine test' : `Refine ${count} tests`
}

function PlanDetails({plan}: {plan: DeliveryPlan}) {
  const {manifest, requests} = plan
  return <section className="delivery-plan" aria-label="AI request estimate">
    <div className="delivery-stats">
      <strong>{requests} AI {requests === 1 ? 'request' : 'requests'}</strong>
      <strong>~{plan.inputTokens.toLocaleString()} input tokens</strong>
      <strong>{manifest.included} of {manifest.available} saved sources</strong>
    </div>
    {plan.chunks.map((chunk, i) => <p key={i}>
      {requests === 1 ? 'Selected tests' : `Request ${i+1} (~${chunk.inputTokens.toLocaleString()} tokens)`}:{' '}
      <span className="mono">{chunk.ids.join(', ')}</span></p>)}
    {manifest.omitted.length > 0 && <p>Not included: {manifest.omitted.join(', ')}</p>}
    {manifest.partial.length > 0 && <p>Shortened: {manifest.partial.join(', ')}</p>}
    <p>Includes ~{plan.evidenceTokens.toLocaleString()} tokens of saved research per request.
      {plan.savedChars > 0 && ` Removed ${plan.savedChars.toLocaleString()} duplicate characters.`}
      {' '}Devin instructions, live research and responses are extra.</p>
  </section>
}

export function GapPlanner({suite, model, run, cancel}: {
  suite: Test[]; model: string; run: (request: ProposalRequest) => void; cancel: () => void
}) {
  const [mode, change] = useState<ResearchMode>('automatic')
  const [focus, write] = useState('')
  const images = useImages()
  const request: ProposalRequest = {mode:'gaps', researchMode:mode, model, expectations:focus.trim(), images:images.ids,
    targets:Object.fromEntries(suite.map(c => [c.id,c.revision!])), steps:[], previous:''}
  const estimate = usePlan(suite[0].bug,JSON.stringify(request))
  const plan = estimate?.plan
  return <section className="authoring">
    <h2>Check coverage across {suite.length} saved {suite.length === 1 ? 'test' : 'tests'}</h2>
    <ImageField images={images}>
      <label>Focus (optional)
        <textarea rows={2} maxLength={2000} value={focus} onChange={e => write(e.target.value)}
          placeholder="For example, missing thumbnails or interrupted loading"/>
      </label>
    </ImageField>
    <ResearchModes mode={mode} change={change} disabled={false} plan={plan}/>
    {plan ? <PlanDetails plan={plan}/> : <p role="status">{estimate?.error || 'Checking local evidence...'}</p>}
    <div className="row actions">
      <button className="outline" onClick={cancel}>Cancel</button>
      <button className="primary push" disabled={!plan || images.uploading} onClick={() => plan &&
        run({...request, research:plan.research, approvedPlan:plan.id})}>Assess coverage with AI</button>
    </div>
  </section>
}

function FindingText({text}: {text:string}) {
  const sentences = text.split(/(?<=[.!?])\s+(?=[A-Z])/)
  return <div className="finding-text">{sentences.map((line,i) => <p key={i}>{line}</p>)}</div>
}

export function GapReport({result, children}: {result:AnalysisResult; children?:React.ReactNode}) {
  const report = result.assessment
  const count = result.proposals?.length ?? 0
  return <section className="coverage-report" aria-label="Coverage assessment">
    <div className="coverage-title">
      <h2>Coverage assessment</h2>
      <strong>{count} {count === 1 ? 'test' : 'tests'} proposed</strong>
      <span>{result.research ? 'Live research requested' : 'Saved research only'}</span>
    </div>
    {!report && <p role="alert">{result.coverageWarning || 'This run has no assessment. Coverage remains unconfirmed.'}</p>}
    {!!result.duplicates && <p>Skipped matching test titles: {result.duplicates}</p>}
    {children}
    {report && <div className="coverage-sections">
      <details>
        <summary>Coverage findings</summary>
        {(['positive','negative','edge','recovery'] as const).map(area =>
          <details className="coverage-area" key={area}>
            <summary>{area}<span>{report[area].tests.length ? report[area].tests.join(', ') : 'No saved tests cited'}</span></summary>
            <FindingText text={report[area].finding}/>
          </details>)}
      </details>
      {!!report.questions.length && <details>
        <summary>Open questions ({report.questions.length})</summary>
        <ol>{report.questions.map((q,i) => <li key={i}>{q}</li>)}</ol>
      </details>}
      <details>
        <summary>Research rationale</summary>
        <FindingText text={report.rationale}/>
      </details>
    </div>}
  </section>
}

function compactBDD(lines: string[]) {
  const out: string[] = []
  for (const line of lines) {
    if (line.startsWith('AND ') && out.length) out[out.length-1] += ` and ${line.slice(4)}`
    else out.push(line)
  }
  return out
}

export function BatchRefine({suite, analysis, run, model, models, dismiss, saved, seed}: {
  seed?: ProposalRequest
  suite: Test[]; analysis: AnalysisStatus; run: (request: ProposalRequest) => void
  model: string; models: ModelOption[]; dismiss: () => void; saved: (item: Test) => void
}) {
  const selected = suite.filter(c => c.revision && statusOf(c) !== 'Imported')
  const blockers = selected.flatMap(c => c.preconditions.filter(s => /^blocked:/i.test(s)))
  const [text, write] = useState(seed?.expectations ?? '')
  const images = useImages(seed?.images)
  const [investigate, setInvestigate] = useState(false)
  const [again, setAgain] = useState(false)
  const [chosen, choose] = useState(seed?.model ?? model)
  const [mode, setMode] = useState(() => initialMode(seed))
  const [skip, omit] = useState<string[]>([])
  const [edits, edit] = useState<Record<string, string>>({})
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [saving, setSaving] = useState(false)
  const [message, report] = useState<{text: string; failed: boolean}>()
  const running = analysis.state === 'running'
  const result = !again && analysis.result?.batch ? analysis.result : null
  const ticket = selected[0]?.bug
  const instructions = [investigate && 'Investigate blocked prerequisites using evidence. Keep unresolved items explicitly marked Blocked: and do not guess.',text.trim()].filter(Boolean).join('\n')
  const request: ProposalRequest = {batch: true, mode: 'refine', researchMode:mode, model: chosen, expectations: instructions, images: images.ids,
    steps: [], previous: '', targets: Object.fromEntries(selected.map(c => [c.id, c.revision!]))}
  const payload = !ticket || !instructions || instructions.length > 2000 || running || result ? '' : JSON.stringify(request)
  const estimate = usePlan(ticket,payload)
  const plan = estimate?.plan
  const changes = (result?.proposals ?? []).flatMap(original => {
    const before = suite.find(c => c.id === original.id)
    if (!before || before.revision !== original.revision) return []
    const changed = changedFields(before, original)
    const value = edits[original.id]
    const after = value === undefined ? original : {...original, bdd: value.split('\n')}
    const invalid = validateDraft(after).bdd
    return changed.length ? [{before, after, changed, original, invalid}] : []
  })
  const accepted = changes.filter(c => !c.invalid && !skip.includes(c.before.id) && changedFields(c.before, c.after).length)
  const compound = changes.filter(c => c.changed.includes('bdd') && !validateDraft(c.original).bdd &&
    c.original.bdd.some(line => line.startsWith('AND ')))
  async function saveSelected() {
    setSaving(true)
    const failed: string[] = []
    for (const {before, after, changed} of accepted) {
      try {
        const response = await fetch('/api/cases', {
          method: 'POST', headers: {'Content-Type': 'application/json', 'If-Match': before.revision!},
          body: JSON.stringify(refined(before, after, changed)),
        })
        if (!response.ok) throw Error()
        saved(await response.json())
      } catch { failed.push(before.id) }
    }
    setSaving(false)
    const count = accepted.length - failed.length
    const success = count ? `Saved ${count} local ${count === 1 ? 'draft' : 'drafts'}.` : ''
    report({failed: !!failed.length, text: failed.length
      ? `${success} Save unconfirmed: ${failed.join(', ')}. Reload and compare before retrying.`.trim()
      : success})
    if (!result?.unfinished?.length && !failed.length && !changes.some(c => c.invalid) && !Object.keys(result?.issues ?? {}).some(id =>
      !result?.proposals?.some(p => p.id === id))) dismiss()
  }
  return <div className="batch-refine">
    {message && <p role={message.failed ? 'alert' : 'status'} className={message.failed ? '' : 'notice tone-success'}>{message.text}</p>}
    {result ? <>
      {result.recovered && <p role="status">Recovered locally. No new AI request was made.</p>}
      <ImageStatus report={result.images} />
      {result.recoveryWarning && <p role="alert">{result.recoveryWarning}</p>}
      <p>Ready to save: {accepted.length} of {Object.keys(result.targets ?? {}).length} selected tests.
        {' '}Unchanged or outdated suggestions are skipped.</p>
      {Object.entries(result.issues ?? {}).filter(([id]) => !result.proposals?.some(p => p.id === id))
        .map(([id, issue]) => <p role="alert" key={id}>{id}: {issue}</p>)}
      {compound.length > 1 && <div className="row actions">
        <button disabled={saving} onClick={() => edit(old => ({...old, ...Object.fromEntries(compound.map(
          c => [c.before.id, c.original.bdd.join('\n')]))}))}>Reset all BDD to suggestions</button>
        <button disabled={saving} onClick={() => edit(old => ({...old, ...Object.fromEntries(compound.map(
          c => [c.before.id, compactBDD(c.original.bdd).join('\n')]))}))}>Merge AND lines in all suggestions</button>
      </div>}
      <details><summary>Research and control references</summary>
        <p>{result.research ? `Bitbucket: ${result.evidence?.bitbucket ?? 'no receipt'} · Local git: ${result.evidence?.localGit ?? 'notChecked'}` : 'Saved context only.'}</p>
        {result.evidence?.pullRequests.map(pr => <p key={pr.url}>{pr.url} ({pr.review})</p>)}
        <p>{result.selectorCandidates?.length ? 'Static candidates, not verified on the device:' : 'No matching static selectors found. Device verification pending.'}</p>
        {result.selectorCandidates?.map(ref => <p key={ref}>{ref}</p>)}
      </details>
      {changes.map(({before, after, changed, original, invalid}, index) => <div className="batch-change" key={before.id}>
        <label className="criterion-focus"><input type="checkbox" disabled={saving || !!invalid}
          checked={!invalid && !skip.includes(before.id)} onChange={e => omit(e.target.checked
            ? skip.filter(id => id !== before.id) : [...skip, before.id])} />
          <span><strong className="mono">{before.id}</strong> {before.summary}
            <span className="batch-summary">{changeSummary(before, after, changedFields(before, after))}</span></span></label>
        <ExecutionReview item={refined(before, after, changed)} />
        <LinkChanges before={before} after={after} />
        <details className="batch-diff" open={open[before.id] ?? index === 0}
          onToggle={e => {
            const shown = e.currentTarget.open
            setOpen(old => (old[before.id] ?? index === 0) === shown ? old : {...old, [before.id]: shown})
          }}>
          <summary>Compare changes<span className="sr-only"> for {before.id}</span></summary>
          <DiffView before={before} after={after} changed={changed} />
        </details>
        {changed.includes('bdd') && <>
          <div className="row batch-bdd">
            {edits[before.id] === undefined && <button className="chip-btn" disabled={saving}
              onClick={() => edit({...edits, [before.id]: after.bdd.join('\n')})}>Edit BDD</button>}
            {after.bdd.join('\n') !== original.bdd.join('\n') && <button className="chip-btn" disabled={saving}
              onClick={() => edit({...edits, [before.id]: original.bdd.join('\n')})}>Reset BDD to suggestion</button>}
            {compound.some(c => c.original === original) && <button className="chip-btn" disabled={saving}
              onClick={() => edit({...edits, [before.id]: compactBDD(original.bdd).join('\n')})}>Merge AND lines</button>}
          </div>
          {invalid && <p role="alert">{invalid} Other tests can still be saved.</p>}
          {(invalid || edits[before.id] !== undefined) && <textarea rows={Math.max(4, after.bdd.length)}
            aria-label={`BDD for ${before.id}`} disabled={saving} value={after.bdd.join('\n')}
            onChange={e => edit({...edits, [before.id]: e.target.value})} />}
        </>}
      </div>)}
      {result.plan && <details><summary>AI request details</summary><PlanDetails plan={result.plan} /></details>}
      <div className="row actions">
        <button className="quiet" disabled={saving} onClick={dismiss}>Discard suggestions</button>
        <button className="outline" disabled={saving} onClick={() => setAgain(true)}>Refine again</button>
        <button className="primary push" disabled={!accepted.length || saving} onClick={saveSelected}>
          {saving ? 'Saving…' : `Save ${accepted.length} ${accepted.length === 1 ? 'draft' : 'drafts'}`}</button>
      </div>
    </> : <>
      {again && <p>Starts from saved tests, not unsaved suggestions. <button onClick={() => setAgain(false)}>Back to suggestions</button></p>}
      {!!blockers.length && <>
        <details><summary>Unresolved prerequisites ({blockers.length})</summary>
          <ul>{[...new Set(blockers)].map(s => <li key={s}>{s}</li>)}</ul>
        </details>
        <label className="suite-pick"><input type="checkbox" checked={investigate} disabled={running}
          onChange={e => setInvestigate(e.target.checked)}/>Investigate unresolved prerequisites</label>
      </>}
      {instructions.length > 2000 && <p role="alert">Shorten the instructions by {instructions.length - 2000} characters.</p>}
      <ImageField images={images} disabled={running}>
        <label>What should change {selected.length === 1 ? `in ${selected[0].id}` : `across ${selected.length} tests`}?
          <textarea autoFocus rows={3} value={text} maxLength={2000} disabled={running}
            placeholder="Clarify setup, separate actions and make each expected result observable."
            onChange={e => write(e.target.value)} /></label>
      </ImageField>
      <ResearchModes mode={mode} change={setMode} disabled={running} plan={plan} ticket={ticket}/>
      {seed && Object.keys(seed.targets).length > 0 && <p role="status">Restored instructions and unfinished tests. Check the latest revisions before starting a new paid request.</p>}
      <p>Review the suggestions before saving. Saving changes resets those tests to Draft.</p>
      {plan ? <PlanDetails plan={plan} /> : payload && (estimate?.payload === payload && estimate.error
        ? <p role="alert">{estimate.error}</p> : <p role="status">Checking context locally...</p>)}
      {analysis.state === 'error' && <p role="alert">{analysis.error}</p>}
      <div className="row actions">
        <select aria-label="Batch model" disabled={running} value={chosen} onChange={e => choose(e.target.value)}>
          <option value="">Default (Sonnet 5.5)</option>
          {models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <button className="primary push" disabled={!plan || images.uploading}
          onClick={() => {
            report(undefined)
            omit([])
            edit({})
            setOpen({})
            if (plan) {
              setAgain(false)
              run({...request, research:!!plan.research, approvedPlan: plan.id})
            }
          }}>{running ? 'Refining tests...' : refineLabel(selected.length) +
            (plan && plan.requests > 1 ? ` (${plan.requests} AI requests)` : '')}</button>
      </div>
    </>}
  </div>
}

function History({item, apply}: {item: Test; apply: (next: Test) => void}) {
  const {data, failed} = useLocal<Revision[]>(`/api/history/${keyOf(item)}`)
  if (!data) return <p>{failed ? 'History unavailable.' : 'Loading revisions…'}</p>
  if (!data.length) return <p>No earlier saved revisions.</p>
  return <>{data.map(({item: previous, saved}, i) =>
    <details key={saved}>
      <summary>{i === 0 ? 'Previous version' : 'Earlier version'} · {new Date(saved * 1000).toLocaleString()} · {previous.summary}</summary>
      <p>Opens the earlier content as a draft. Save to keep it. Current Jira links are preserved.</p>
      <button className="outline" onClick={() => apply({...previous, xray: item.xray, revision: item.revision,
        local: item.local, review: 'Draft'})}>Restore in editor</button>
    </details>)}</>
}

type Props = {
  seed?: ProposalRequest
  item: Test
  suite: Test[]
  models: ModelOption[]
  model: string
  busy: boolean
  result?: AnalysisResult | null
  run: (request: ProposalRequest) => void
  apply: (item: Test, fresh: boolean) => void
  dismiss: () => void
  history: boolean
  close: () => void
}

export function Authoring({item, suite, models, model, busy, result, run, apply, dismiss, history, close, seed}: Props) {
  const top = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const field = top.current?.querySelector('textarea') ?? top.current?.querySelector('button')
    top.current?.scrollIntoView({block: 'center'})
    field?.focus({preventScroll: true})
  }, [])
  const [scope, setScope] = useState(seed?.mode === 'gaps' ? 'gaps' : seed?.steps.length ? 'steps' :
    seed && Object.keys(seed.targets).length > 1 ? 'suite' : 'case')
  const [text, setText] = useState(seed?.expectations ?? '')
  const images = useImages(seed?.images)
  const [steps, setSteps] = useState<number[]>(seed?.steps ?? [])
  const [cases, selectCases] = useState(seed ? Object.keys(seed.targets) : [item.id])
  const [chosen, choose] = useState(seed?.model ?? model)
  const targets = scope === 'gaps' || scope === 'new' ? suite :
    scope === 'suite' ? suite.filter(c => cases.includes(c.id)) : [item]
  const gap = scope === 'gaps' || scope === 'new'
  const [mode, setMode] = useState(() => initialMode(seed))
  const proposals = result?.proposals
  const locked = busy || images.uploading || !targets.length || targets.some(t => !t.revision) ||
    (scope === 'steps' && !steps.length) || (scope !== 'gaps' && !text.trim())
  function buildRequest(further: boolean): ProposalRequest {
    const previous = further ? JSON.stringify(proposals?.filter(p => gap || targets.some(t => t.id === p.id)).map(p =>
      scope === 'steps' ? {id: p.id, steps: Object.fromEntries(steps.map(i => [i, p.steps[i-1]]))} :
        Object.fromEntries(['id', ...fields].map(k => [k, p[k as keyof Test]])))) : ''
    return {mode: gap ? 'gaps' : 'refine', steps: scope === 'steps' ? steps : [], model: chosen,
      researchMode:mode, images: images.ids,
      expectations: ((scope === 'new' ? 'Propose one new case. ' : '') + text).trim(),
      targets: Object.fromEntries(targets.map(t => [t.id, t.revision!])), previous}
  }
  const payload = locked || history ? '' : JSON.stringify(buildRequest(false))
  const estimate = usePlan(item.bug,payload)
  const plan = estimate?.plan
  const furtherEstimate = usePlan(item.bug,payload && proposals?.length ? JSON.stringify(buildRequest(true)) : '')
  function send(further: boolean) {
    const selected = further ? furtherEstimate?.plan : plan
    if (!selected) return
    run({...buildRequest(further), research:selected.research, approvedPlan:selected.id})
  }
  const closeButton = <button className="icon-btn push" aria-label="Close panel" title="Close" onClick={close}><X /></button>
  if (history && !proposals) return <div className="authoring" ref={top}>
    <div className="row authoring-head"><h2>Revision history</h2>{closeButton}</div>
    <History item={item} apply={c => apply(c, false)} />
  </div>
  return <div className="authoring" ref={top}>
    <div className="row authoring-head">
      <h2>Refine with AI</h2>
      <div className="row authoring-controls">
        <select aria-label="Refinement scope" value={scope} onChange={e => setScope(e.target.value)}>
          <option value="case">This test</option><option value="steps">Selected steps</option>
          <option value="suite">Selected tests</option><option value="new">Propose a new test</option>
          <option value="gaps">Find coverage gaps</option>
        </select>
        <select aria-label="Refinement model" value={chosen} onChange={e => choose(e.target.value)}>
          <option value="">Default (Sonnet 5.5)</option>
          {models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </div>
      {!proposals && closeButton}
    </div>
    {scope === 'steps' && <div className="authoring-picks">{item.steps.map(([action], i) =>
      <label className="criterion-focus" key={i}><input type="checkbox" checked={steps.includes(i+1)}
        onChange={e => setSteps(e.target.checked ? [...steps, i+1] : steps.filter(n => n !== i+1))} />
        <span><strong className="mono">{String(i+1).padStart(2, '0')}</strong> {action}</span></label>)}</div>}
    {scope === 'suite' && <div className="authoring-picks">{suite.map(c =>
      <label key={c.id} className="criterion-focus"><input type="checkbox" checked={cases.includes(c.id)}
        onChange={e => selectCases(e.target.checked ? [...cases, c.id] : cases.filter(id => id !== c.id))} />
        {c.summary}</label>)}</div>}
    <ImageField images={images} disabled={busy}>
      <textarea aria-label="Refinement instructions" value={text} maxLength={1950} rows={2}
        placeholder={scope === 'new' ? 'Describe the test you want to add' : gap ? 'Optional: focus on specific outcomes' : 'Describe what you want to refine or clarify…'}
        onChange={e => setText(e.target.value)} />
    </ImageField>
    <ResearchModes mode={mode} change={setMode} disabled={busy} plan={plan} ticket={item.bug}/>
    {gap && plan?.manifest && <PlanDetails plan={plan}/>}
    {payload && !plan && <p role="status">{estimate?.payload === payload && estimate.error || 'Checking local evidence...'}</p>}
    <div className="row authoring-foot">
      <button className="chip-btn" onClick={() => setText('Split combined actions into detailed individual steps.')}>Split steps</button>
      <button className="chip-btn" onClick={() => setText('Make expected results specific and observable.')}>Clarify results</button>
      <button className="primary push" disabled={locked || !plan} onClick={() => send(false)}>
        {scope === 'new' ? 'Propose test with AI' : gap ? 'Find gaps with AI' : scope === 'steps' ? 'Refine selected steps' : refineLabel(targets.length)}</button>
    </div>
    <p className="ticket-hint">{gap ? 'Tests for comparison: ' : 'Selected tests: '}{targets.map(t => t.id).join(', ') || 'none'}</p>
    {proposals && <>
      <ImageStatus report={result?.images} />
      {result?.mode === 'gaps' ? <GapReport result={result}/> : !proposals.length && <p>No supported changes found in this snapshot.</p>}
      {proposals.map(p => {
        const before = suite.find(c => c.id === p.id)
        if (result?.mode === 'gaps') return <details key={p.id}>
          <summary>New · {p.summary}</summary>
          <ProposedTest item={p} />
          <button className="outline" disabled={!!before} onClick={() => apply(p, true)}>
            {before ? 'Already added' : 'Add to editor'}</button>
        </details>
        if (!before || before.revision !== p.revision) return <p key={p.id}>{p.id} changed. Run refinement again to use the latest version.</p>
        return <ChangeSet key={JSON.stringify(p)} before={before} after={p} apply={c => apply(c, false)} />
      })}
      <div className="row">
        <button className="outline" onClick={dismiss}>Discard suggestions</button>
        {furtherEstimate?.error && <p role="alert">{furtherEstimate.error}</p>}
        {!!proposals.length && <button className="outline" disabled={locked || !furtherEstimate?.plan} onClick={() => send(true)}>Refine further with AI</button>}
      </div>
    </>}
  </div>
}
