import React, {useEffect, useState} from 'react'
import {formatRelativeTime} from '../types'

type RecordRow = {
  ticket: string; state?: string; proposal?: string
  source: string; trust: string; version: number; current: boolean; excluded: number
  captured: number; body: unknown; kind: string; links: {relation: string; target: string}[]
}

function describe(body: unknown) {
  return typeof body === 'string' ? body || 'Source removed' : JSON.stringify(body, null, 2)
}

export function KnowledgeExplorer({ticket}: {ticket: string}) {
  const [rows, update] = useState<RecordRow[]>([])
  const [source, select] = useState('')
  const [related, filter] = useState('')
  const [loading, wait] = useState(true)
  const [error, fail] = useState('')
  const [proposal, write] = useState('')
  async function load(action = '', data?: object) {
    wait(true)
    fail('')
    try {
      const response = await fetch(`/api/knowledge/${ticket}${action}`, action ? {
        method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data ?? {}),
      } : {})
      const result = await response.json()
      if (!response.ok || !Array.isArray(result.records)) throw Error(typeof result.detail === 'string'
        ? result.detail : 'Could not load local evidence. Check the TestFlow server.')
      update(result.records)
    } catch (e) {fail((e as Error).message)}
    finally {wait(false)}
  }
  useEffect(() => {void load()}, [ticket])
  const latest = rows.filter(r => r.current)
  const visible = latest.filter(r => !related || r.links.some(l => l.target === related))
  const active = visible.find(r => r.source === source) ?? visible.find(r => r.kind === 'research') ?? visible[0]
  function review(action: string) {
    if (!active) return
    void load('/review', {source: active.source, version: active.version, action,
      proposal: action === 'propose' ? proposal.trim() : active.proposal ?? ''})
    write('')
  }
  const prs = new Set(latest.flatMap(r => r.links.filter(l => l.relation === 'PR').map(l => l.target)))
  return <div className="knowledge">
    <div className="row"><strong>{ticket}</strong>
      <button className="outline push" disabled={loading} onClick={() => void load('/collect')}>
        {loading ? 'Reading...' : 'Refresh local evidence'}</button></div>
    <p>Local files and Git history only. No AI request or live device check.</p>
    {error && <p role="alert">{error}</p>}
    {!loading && !latest.length && <p>No saved evidence. Refresh to index this ticket.</p>}
    {!!latest.length && <>
      <div className="row"><strong>{latest.length} sources</strong> · {prs.size} PR references
        {related && <button onClick={() => filter('')}>Clear filter: {related}</button>}</div>
      <div className="knowledge-map">
        <nav aria-label="Ticket sources">{visible.map(r => <button key={r.source}
          aria-pressed={r === active} onClick={() => {select(r.source); write('')}}>
          <strong>{r.excluded ? 'Excluded · ' : ''}{r.trust}</strong>{r.source}</button>)}</nav>
        {active && <section key={active.source}>
          <strong>{active.source}</strong>
          <p>Revision {active.version} · {formatRelativeTime(active.captured)}</p>
          <div className="row">{active.links.map(link => <button className="outline" key={link.relation+link.target}
            onClick={() => filter(link.target)}>{link.relation}: {link.target}</button>)}</div>
          <pre>{describe(active.body)}</pre>
          {active.ticket === ticket && <fieldset disabled={loading}>
            <legend>Local authoring only</legend>
            <button className="outline" onClick={() => review(active.excluded ? 'restore' : 'exclude')}>
              {active.excluded ? 'Restore source' : 'Exclude source'}</button>
            {active.kind !== 'team' && (active.state ? <>
              <p>Replacement · {active.state}</p><pre>{active.proposal}</pre>
              {active.state === 'pending' ? <div className="row">
                <button className="primary" onClick={() => review('approve')}>Approve replacement locally</button>
                <button onClick={() => review('reject')}>Reject</button></div>
                : <button onClick={() => review('withdraw')}>Withdraw replacement</button>}
            </> : <details><summary>Propose replacement</summary>
              <p>Once approved, this replaces the entire source in future local prompts until the revision changes.</p>
              <textarea aria-label="Replacement text" maxLength={3000} value={proposal} onChange={e => write(e.target.value)} />
              <button disabled={!proposal.trim()} onClick={() => review('propose')}>Save local proposal</button>
            </details>)}
          </fieldset>}
          {rows.filter(r => !r.current && r.source === active.source).map(r => <details key={r.version}>
            <summary>Revision {r.version} · {formatRelativeTime(r.captured)}</summary>
            <pre>{describe(r.body)}</pre>
          </details>)}
        </section>}
      </div>
    </>}
  </div>
}
