import React, {useCallback, useEffect, useRef, useState} from 'react'
import {Check, CircleAlert, ExternalLink, RefreshCw} from 'lucide-react'
import {BddLines, StepList} from './ProposalDiff'
import {Step, Test, jira, publishSelection} from '../types'

type Case = {
  id: string; revision: string; summary: string; priority: string; type: string; version: string
  component: string; label: string; preconditions: string[]; steps: Step[]; description: string; problem: string
}
type Row = {case_id: string; title: string; state: string; key: string; detail: string}
type Match = {key: string; title: string; linked: boolean; exact: boolean}
type Job = {
  sprintWarning?: string
  state: 'idle' | 'busy' | 'running' | 'done' | 'error'
  ticket?: string; kind?: string; stage?: string; error?: string; stopping?: boolean
  checks?: {name: string; ok: boolean; detail: string}[]
  matches?: Record<string, Match[]>; warnings?: string[]
  approval?: string; approves?: 'create' | 'steps'; approvedIds?: string[]; expiresAt?: number
}
type View = {ticket: string; cases: Case[]; history: Row[]; job: Job}

const stateLabels: Record<string, string> = {
  verified: 'Published and verified', failed: 'Not submitted', absent: 'Not in Jira', unknown: 'Needs checking',
  mismatch: 'Does not match', steps_missing: 'Steps missing', submitting: 'Creating', created: 'Created',
  importing: 'Importing steps',
}
const settled = ['verified', 'failed', 'absent']
const active = ['submitting', 'created', 'importing']
const tests = (n: number) => `${n} ${n === 1 ? 'test' : 'tests'}`

export function useReadiness(ticket: string, items: Test[], refresh: () => void) {
  const [view, setView] = useState<View>()
  const [failed, setFailed] = useState(false)
  const changed = useRef(refresh)
  changed.current = refresh
  useEffect(() => {
    if (!ticket) return
    setFailed(false)
    let timer: number | undefined
    let active = true
    let polling = false
    async function read() {
      try {
        const response = await fetch(`/api/publish/${ticket}`)
        if (!response.ok) throw Error()
        const data: View = await response.json()
        if (!active || !data.job || !Array.isArray(data.history)) return
        setView(data)
        if (data.job.state === 'running') {
          polling = true
          timer = window.setTimeout(read, 1500)
          return
        }
        if (polling) changed.current()
      } catch {
        if (active) setFailed(true)
      }
    }
    void read()
    return () => {active = false; window.clearTimeout(timer)}
  }, [ticket, items])
  const data = view?.ticket === ticket ? view : undefined
  const issue = data?.history.find(r => !settled.includes(r.state))
  const running = data?.job.state === 'running'
  const message = failed ? 'Could not check readiness. Reload to retry.'
    : running ? data.job.stage || 'Checking Jira…'
    : issue ? `${issue.case_id}: ${issue.detail || stateLabels[issue.state]}`
    : data?.job.state === 'error' ? data.job.error || 'Publishing stopped.'
    : data?.history.some(r => r.state === 'failed') ? 'Some tests were not submitted.' : ''
  return {message, previews: failed || issue || running || data?.job.state === 'busy' ? [] : data?.cases ?? []}
}

function ExportPreview({item}: {item: Case}) {
  const [intro, ...rest] = item.description.split('\n\n')
  const scenario = intro.replace(/^Scenario:\s*/, '')
  const bdd = rest.join('\n').split('\n')
  return <div className="diff export-preview">
    <dl>{Object.entries({
      Priority: item.priority, 'Test type': item.type, 'Fix version': item.version, Component: item.component, Label: item.label,
    }).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value || 'None'}</dd></div>)}</dl>
    <section className="diff-field">
      <div className="diff-head"><h3>Description</h3></div>
      <p className="export-scenario"><strong>Scenario:</strong> {scenario}</p>
      <BddLines lines={bdd} />
    </section>
    <section className="diff-field">
      <div className="diff-head"><h3>Steps</h3><span>{item.steps.length}</span></div>
      <StepList steps={item.steps} />
    </section>
    {item.preconditions.length > 0 && <section className="export-local">
      <h3>Not sent to Jira</h3>
      <p>These preconditions stay in TestFlow.</p>
      <ul>{item.preconditions.map(text => <li key={text}>{text}</li>)}</ul>
    </section>}
  </div>
}

export function Publish({ticket, only, saved, autoCheck, onBack, onOpen, onChanged}: {
  autoCheck?: boolean
  ticket: string
  only?: string
  saved: Test[]
  onBack: (verified?: string[]) => void
  onOpen: (id: string) => void
  onChanged: () => void
}) {
  const [view, setView] = useState<View>()
  const [picked, pick] = useState<string[]>()
  const [reasons, setReasons] = useState<Record<string, Record<string, string>>>({})
  // A check from a previous visit may describe a different selection or revision.
  const [stale, setStale] = useState(true)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [now, setNow] = useState(Date.now())
  const changed = useRef(onChanged)
  const initialCheck = useRef(autoCheck)
  const submitted = useRef<string[]>([])
  changed.current = onChanged

  const show = useCallback((next: View) => {
    setView(next)
    pick(old => old ?? only?.split(',') ?? next.cases.filter(c => !c.problem).map(c => c.id))
  }, [only])
  useEffect(() => {
    if (view?.job.state !== 'done' || !submitted.current.length) return
    if (submitted.current.every(id => view.history.some(r => r.case_id === id && r.state === 'verified'))) {
      const verified = submitted.current
      submitted.current = []
      changed.current()
      onBack(verified)
    }
  }, [view, onBack])
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/publish/${ticket}`)
      if (!r.ok) throw Error()
      show(await r.json())
      setError('')
    } catch {
      setError('Could not reach TestFlow. Reload to see the latest status.')
    }
  }, [ticket, show])
  useEffect(() => {void load()}, [load])

  const job: Job = view?.job ?? {state: 'idle'}
  const running = job.state === 'running'
  const waiting = running || job.state === 'busy'
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(load, 1000)
    return () => {
      clearInterval(timer)
      changed.current()
    }
  }, [waiting, load])
  useEffect(() => {
    if (!job.approval) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [job.approval])

  async function send(action: string, body = {}) {
    setSending(true)
    setError('')
    try {
      const r = await fetch(`/api/publish/${ticket}/${action}`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(body),
      })
      const data = await r.json()
      if (!r.ok) throw Error(typeof data.detail === 'string' ? data.detail : 'That request was not accepted.')
      setStale(false)
      show(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work.')
    } finally {
      setSending(false)
    }
  }

  // Only an explicit publish action starts Chrome. Reload and history navigation stay local.
  useEffect(() => {
    if (!view || !initialCheck.current) return
    initialCheck.current = false
    if (waiting || view.history.some(r => !settled.includes(r.state))) return
    const rows = publishSelection(view.cases, only, saved, ticket).filter(c => picked?.includes(c.id))
    if (rows.length && rows.length === picked?.length && rows.every(c => !c.problem))
      void checkRows(rows, {})
  }, [view, picked, waiting, only, saved, ticket])

  function checkRows(rows: Case[], answers: typeof reasons) {
    return send('check', {
      cases: rows.map(c => ({id: c.id, revision: c.revision, distinct: answers[c.id] ?? {}}))})
  }

  if (!view) return <div className="ticket-pane">
    <h1>Publish to Jira</h1>
    {error ? <p role="alert">{error}</p> : <p>Loading…</p>}
  </div>

  const scoped = publishSelection(view.cases, only, saved, ticket)
  const unpublished = scoped.filter(c => !view.history.some(r => r.case_id === c.id && r.state === 'verified'))
  const chosen = unpublished.filter(c => picked?.includes(c.id) && !c.problem)
  const missing = only?.split(',').filter(id => !scoped.some(c => c.id === id))
  const verified = view.history.filter(r => r.state === 'verified')
  const attention = view.history.filter(r => r.state !== 'verified')
  const unresolved = attention.some(r => !settled.includes(r.state))
  const expired = !!job.approval && (job.expiresAt ?? 0) * 1000 <= now
  const approved = !!job.approval && !stale && !expired && !waiting && !!job.approvedIds?.length
    && (job.approves === 'steps' || job.approvedIds?.join() === chosen.map(c => c.id).join())
  const unanswered = chosen.flatMap(c => (job.matches?.[c.id] ?? [])
    .filter(m => !m.exact && !reasons[c.id]?.[m.key]?.trim()).map(m => `reason-${c.id}-${m.key}`))
  const check = () => {
    if (unanswered.length) return document.getElementById(unanswered[0])?.focus()
    void checkRows(chosen, reasons)
  }
  const approve = async () => {
    if ((job.expiresAt ?? 0) * 1000 <= Date.now()) return setNow(Date.now())
    submitted.current = job.approvedIds ?? []
    await send('approve', {approval: job.approval})
  }

  return <div className="ticket-pane publish">
    <button className="ticket-back" onClick={() => onBack()}>Back to {ticket}</button>
    <h1>Publish to Jira</h1>
    <p role="status">{running ? job.stage
      : approved ? `${job.approves === 'steps' ? 'Import steps only' : 'Create new Xray tests'}: ${job.approvedIds?.join(', ')}`
      : unresolved ? 'Check the unresolved tests in Jira before creating more tests.'
      : unpublished.length ? `${tests(chosen.length)} selected for ${ticket}. Existing Jira tests are not changed.`
      : verified.length ? 'All submitted tests verified in Xray.' : 'No saved tests for this ticket.'}</p>
    {expired && <p role="alert">Approval expired. Check Jira again before approving.</p>}
    {job.state === 'error' && <p role="alert">{job.error}</p>}
    {job.sprintWarning && <p role="alert">{job.sprintWarning}</p>}
    {error && <p role="alert">{error}</p>}
    {!!missing?.length && <p role="alert">No longer available: {missing.join(', ')}. Return to the ticket to check your selection.</p>}
    {job.state === 'busy' && <p role="status">Chrome is busy with {job.ticket}. You can continue here when it finishes.</p>}

    {attention.length > 0 && <section>
      <h2>{running ? 'Progress' : 'Needs attention'}</h2>
      <ul className="publish-list">{attention.map(r => {
        const moving = active.includes(r.state)
        return <li key={r.case_id}>
          <div className="row">
            <strong className="mono">{r.case_id}</strong>
            <span className={`publish-state${moving || settled.includes(r.state) ? '' : ' warn'}`}>
              {moving ? <RefreshCw className="spin" /> : <CircleAlert />}
              {stateLabels[r.state] ?? r.state}
            </span>
            {r.key && <a className="mono" href={jira(r.key)} target="_blank" rel="noreferrer">{r.key} <ExternalLink /></a>}
          </div>
          <span>{r.title}</span>
          {r.detail && <span className="publish-detail">{r.detail}</span>}
        </li>
      })}</ul>
      {unresolved && !running && !(approved && job.approves === 'steps') &&
        <button className="outline" disabled={sending || waiting} onClick={() => send('reconcile')}>Check status in Jira</button>}
    </section>}

    {unpublished.length > 0 && (!running || job.kind === 'check') && !unresolved && <section>
      <h2>{only ? 'Selected tests' : 'Choose tests'}</h2>
      <p>Jira receives the scenario and steps. Notes, control references and preconditions stay local. Put required setup in the step data before approving.</p>
      <ul className="publish-list">{unpublished.map(c => <li key={c.id}>
        <label className="criterion-focus">
          <input type="checkbox" disabled={!!c.problem || waiting || sending} checked={!c.problem && !!picked?.includes(c.id)}
            onChange={e => {
              pick(e.target.checked ? [...picked ?? [], c.id] : picked?.filter(id => id !== c.id))
              setStale(true)
            }} />
          <span><strong className="mono">{c.id}</strong> {c.summary}</span>
        </label>
        {c.problem ? <div className="row publish-note">
          {c.problem}
          <button onClick={() => onOpen(c.id)}>Open test</button>
        </div> : <details>
          <summary>What Jira will receive · {c.steps.length} steps</summary>
          <ExportPreview item={c} />
        </details>}
        {!c.problem && (job.matches?.[c.id] ?? []).map(m => <div className="publish-match" key={m.key}>
          <span>
            {m.exact ? 'Same title as ' : 'Similar to '}
            <a href={jira(m.key)} target="_blank" rel="noreferrer">{m.key}</a>
            {m.linked && `, already linked to ${ticket}`}: {m.title}
          </span>
          {m.exact ? <span>Deselect this test, or rename it if it covers something different.</span>
            : <label>
              What does {c.id} cover that {m.key} does not?
              <input id={`reason-${c.id}-${m.key}`} value={reasons[c.id]?.[m.key] ?? ''} maxLength={500} disabled={waiting || sending} onChange={e => {
                setReasons({...reasons, [c.id]: {...reasons[c.id], [m.key]: e.target.value}})
                setStale(true)
              }} />
            </label>}
        </div>)}
      </li>)}</ul>
    </section>}

    {!!job.checks?.length && !running && <section>
      <h2>Jira checks</h2>
      <ul className="publish-list publish-checks">{job.checks.map(x => <li key={x.name} className={x.ok ? 'ok' : 'bad'}>
        {x.ok ? <Check aria-label="Passed" /> : <CircleAlert aria-label="Needs attention" />}
        <span>{x.name}{x.detail && <span className="publish-detail">{x.detail}</span>}</span>
      </li>)}</ul>
    </section>}
    {job.warnings?.map(w => <p key={w}>{w}</p>)}

    {verified.length > 0 && <details className="verified-results" open={!attention.length && !chosen.length}>
      <summary>{verified.length} verified in Xray</summary>
      <ul className="publish-list">{verified.map(r => <li key={r.case_id}>
        <div className="row"><strong>{r.case_id}</strong>
          <span className="publish-state ok"><Check />Published and verified</span>
          {r.key && <a href={jira(r.key)} target="_blank" rel="noreferrer">{r.key} <ExternalLink /></a>}
        </div>
        <span>{r.title}</span>
      </li>)}</ul>
    </details>}
    {(running || approved || (!unresolved && chosen.length > 0)) && <div className="row publish-actions">
      {running ? <>
        <span className="row"><RefreshCw className="spin" />{job.stopping ? 'Stopping when it is safe' : 'In progress'}</span>
        <button className="outline push" disabled={sending || job.stopping} onClick={() => send('cancel')}>
          {job.kind === 'publish' ? 'Stop after this test' : 'Stop'}
        </button>
      </> : approved ? <>
        <button className="primary" disabled={sending} onClick={approve}>
          {job.approves === 'steps'
            ? `Approve and import steps for ${tests(job.approvedIds?.length ?? 0)}`
            : `Approve and publish ${tests(chosen.length)}`}
        </button>
        <span>This writes to Jira. Approval expires in {Math.ceil(((job.expiresAt ?? 0) * 1000 - now) / 60000)} min.
          {' '}After verification, Devin AI refreshes the sprint once per batch.</span>
      </> : <>
        <button className="primary" disabled={sending || waiting} onClick={check}>
          {sending ? 'Checking Jira…' : 'Check Jira'}
        </button>
        <span>{unanswered.length ? 'Answer the highlighted question above first, or deselect that test.'
          : 'Opens Chrome and only reads. Nothing is created yet.'}</span>
      </>}
    </div>}
  </div>
}
