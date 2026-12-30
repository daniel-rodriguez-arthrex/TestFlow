import React, {useEffect, useRef, useState} from 'react'
import {Check, ChevronDown, ChevronLeft, ChevronRight} from 'lucide-react'
import {PublishCandidate, Test, markReviewed, readiness, statusOf, workingBatch} from '../types'

type Session = {picked: string[]; filter: string; reviewing: string[]; skip: string[]; current?: string}
const empty: Session = {picked: [], filter: 'All', reviewing: [], skip: []}
const storageKey = 'testflow.workingBatches'

export function useWorkingBatch(ticket: string, items: Test[]) {
  const [sessions, setSessions] = useState<Record<string, Session>>(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) || '{}') ?? {} }
    catch { return {} }
  })
  useEffect(() => {
    try { sessionStorage.setItem(storageKey, JSON.stringify(sessions)) }
    catch { /* Keep the in-memory selection when browser storage is unavailable. */ }
  }, [sessions])
  const session = sessions[ticket] ?? empty
  const tests = items.filter(c => c.bug === ticket)
  const selected = workingBatch(tests, session.picked)
  const reviewing = workingBatch(tests, session.reviewing)
  function update(change: Partial<Session>) {
    setSessions(old => ({...old, [ticket]: {...old[ticket] ?? empty, ...change}}))
  }
  useEffect(() => {
    if (session.picked.length !== selected.length || session.reviewing.length !== reviewing.length)
      update({picked: selected.map(c => c.id), reviewing: reviewing.map(c => c.id)})
  }, [ticket, items, session])
  return {selected, reviewing, current:session.current, filter: session.filter, skip: session.skip ?? [], update}
}

export type Workspace = ReturnType<typeof useWorkingBatch>

export function BatchReview({items, previews, edit, refine, saved, finish, refresh, skip, setSkip, busy, current, choose}: {
  current?: string; choose: (id: string) => void
  skip: string[]; setSkip: (ids: string[]) => void; busy: boolean
  items: Test[]; previews: PublishCandidate[]
  edit: (item: Test) => void; refine: (ids: string[]) => void
  saved: (item: Test) => void; finish: () => void; refresh: () => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const eligible = items.filter(c => statusOf(c) === 'Draft')
  const chosen = eligible.filter(c => !skip.includes(c.id))
  const index = Math.max(0, items.findIndex(c => c.id === current))
  const item = items[index]
  const {issues} = readiness(item, previews)
  const setup = item.preconditions.filter(s => !/^blocked:/i.test(s))
  const notes = item.preconditions.filter(s => /^blocked:/i.test(s))
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {back.current?.focus()}, [])
  async function confirm() {
    setSaving(true)
    setError('')
    try {
      await markReviewed(chosen, saved)
      finish()
    } catch (err) {
      await refresh()
      setError(`${err instanceof Error ? err.message : 'Review interrupted.'} Check remaining drafts before retrying.`)
    } finally { setSaving(false) }
  }
  return <section className="batch-review" aria-label="Review tests">
    <div className="row review-bar">
      <button ref={back} className="ticket-back" disabled={saving} onClick={finish}><ChevronLeft />Back to tests</button>
      <span role="status">{items.length - eligible.length} of {items.length} reviewed</span>
      {items.length > 1 && <button className="outline push" disabled={busy || saving || items.length > 100}
        onClick={() => refine(items.map(c => c.id))}>Refine all {items.length} with AI</button>}
      {eligible.length ? <button className="primary" disabled={busy || !chosen.length || saving} onClick={confirm}>
        {saving ? 'Saving reviews…' : `Mark ${chosen.length} ${chosen.length === 1 ? 'test' : 'tests'} reviewed`}
      </button> : <button className="primary" onClick={finish}>Done</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {items.length > 100 && <p>Refine up to 100 tests at a time. Select a smaller batch in Test cases.</p>}
    <div className="review-layout">
      <div className="review-picker">
        {!!eligible.length && <p>Check drafts to mark reviewed as written. This won’t publish them.</p>}
        {items.map(c => <div key={c.id} className={c === item ? 'active' : ''}>
          {statusOf(c) === 'Draft' ?
            <input type="checkbox" aria-label={`Include ${c.id} in review`} disabled={saving} checked={!skip.includes(c.id)}
              onChange={e => setSkip(e.target.checked ? skip.filter(id => id !== c.id) : [...skip, c.id])} />
            : <Check aria-label="Reviewed" />}
          <button aria-current={c === item ? 'true' : undefined} onClick={() => choose(c.id)}>
            <span className="mono">{c.id}</span><span>{c.summary}</span>
          </button>
        </div>)}
      </div>
      <div className="review-reader">
        <div className="row review-controls">
          <button className="icon-btn" aria-label="Previous test" disabled={!index} onClick={() => choose(items[index-1].id)}><ChevronLeft /></button>
          <span className="num">{index+1} / {items.length}</span>
          <button className="icon-btn" aria-label="Next test" disabled={index === items.length-1} onClick={() => choose(items[index+1].id)}><ChevronRight /></button>
          <button className="outline push" disabled={saving} onClick={() => edit(item)}>Edit test</button>
          <button className="quiet" disabled={busy || saving} onClick={() => refine([item.id])}>Refine with AI</button>
        </div>
        <div key={item.id}>
          <h2 aria-live="polite">{item.summary}</h2>
          <div className="row review-meta">
            <strong className={`status-tag status-${statusOf(item).toLowerCase()}`}>{statusOf(item)}</strong>
            {item.priority} · {item.steps.length} steps
          </div>
          <div className="review-context">
            {issues.length > 0 && <details className="review-issues">
              <summary>Publishing blockers ({issues.length}) <ChevronDown /></summary>
              <ul>{issues.map((s,i) => <li key={i}>{s}</li>)}</ul>
            </details>}
            {!!notes.length && <details>
              <summary>Review notes ({notes.length}) <ChevronDown /></summary>
              <ul>{notes.map((s,i) => <li key={i}>{s.replace(/^blocked:\s*/i,'')}</li>)}</ul>
            </details>}
            <details><summary>Scenario & BDD <ChevronDown /></summary><p>{item.scenario}</p><p>{item.bdd.join('\n')}</p></details>
            {!!setup.length && <details><summary>Preconditions ({setup.length}) <ChevronDown /></summary>
              {setup.map((s,i) => <p key={i}>{s}</p>)}</details>}
            {!!item.mapped.length && <details><summary>Acceptance criteria ({item.mapped.length}) <ChevronDown /></summary>
              {item.mapped.map(i => <p key={i}>{item.context.criteria[i]}</p>)}</details>}
            {!!item.notes.length && <details><summary>Notes <ChevronDown /></summary><p>{item.notes.join('\n')}</p></details>}
          </div>
          <ol className="review-steps">{item.steps.map(([action,data,expected],i) => <li key={i}>
            <span className="num">{i+1}</span>
            <div><strong>{action}</strong>{data && <p>Data: {data}</p>}</div>
            <div><span>Expected</span>{expected}</div>
          </li>)}</ol>
        </div>
      </div>
    </div>
  </section>
}
