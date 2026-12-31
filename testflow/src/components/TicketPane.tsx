import React, {useEffect, useState} from 'react'
import {Check, Copy, ExternalLink, Pencil, RefreshCw, Trash2, Wand2} from 'lucide-react'
import {BatchReview, Workspace} from './Review'
import {Menu} from './Menu'
import {ImageField, ImageStatus, useImages} from './Attachments'
import {ProposedTest} from './ProposalDiff'
import {GapPlanner, GapReport, ProposalRequest, ResearchMode, ResearchModes} from './Authoring'
import type {AnalysisResult} from '../types'
import {ResearchContext} from './ExecutionReview'
import {DEFAULT_INSTRUCTIONS, ModelOption, PublishCandidate, SprintData, Test, TicketPreview, formatRelativeTime, issueKind, jira, readiness, reviewNotes, statusOf} from '../types'

type Props = {
  ticket: string
  sprint: SprintData
  all: Test[]
  busy: boolean
  onGenerate: (expectations: string, mode: ResearchMode, images: string[]) => void
  onPlan: (expectations: string, images: string[]) => void
  models: ModelOption[]
  model: string
  onModel: (model: string) => void
  onExplore: () => void
  onRefine: (ids: string[]) => void
  onRefresh: () => Promise<void>
  workspace: Workspace
  activity: {message: string; previews: PublishCandidate[]}
  onEdit: (item: Test) => void
  onSaved: (item: Test) => void
  assessment?: AnalysisResult
  onAssess: (request:ProposalRequest) => void
  onAccept: (item: Test) => void
  onOpen: (item: Test, reviewing?: boolean) => void
  onNew: (context: Test['context']) => void
  onDuplicate: (item: Test) => void
  onDiscard: (items: Test[], restore: boolean) => Promise<void>
  discarded: Test[]
  startInSuite: boolean
  onPublish: (ids?: string[]) => void
}

const labels: Record<string, string> = {
  notChecked: 'Not checked', priorObservation: 'Prior observation', priorResearch: 'Prior research',
  diff: 'Diff reviewed', source: 'Source reviewed', linked: 'Link only',
}

export function TicketPane({ticket, sprint, all, busy, onGenerate, onPlan, models, model, onModel, onExplore, onOpen, onNew, onDuplicate,
  onDiscard, discarded, startInSuite, onPublish, onRefine, onRefresh, assessment, onAssess, onAccept, workspace, activity, onEdit, onSaved}: Props) {
  const [planning, setPlanning] = useState(false)
  const cases = all.filter(c => c.bug === ticket)
  const research = React.useContext(ResearchContext)
  const [mode, setMode] = useState<ResearchMode>('automatic')
  const [tab, select] = useState(startInSuite || cases.length ? 'Test cases' : 'Overview')
  const {filter, selected: batch, reviewing, update} = workspace
  const pick = (picked: string[]) => update({picked})
  useEffect(() => {if (cases.length && startInSuite) select('Test cases')}, [startInSuite, cases.length])
  const [deleting, setDeleting] = useState<Test[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [engineering, includeEngineering] = useState(false)
  const [instructions, setInstructions] = useState(DEFAULT_INSTRUCTIONS)
  const images = useImages()
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [preview, setPreview] = useState<TicketPreview>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(`/api/ticket/${ticket}`, {signal: controller.signal})
      .then(async r => {
        if (!r.ok) throw Error()
        const data: TicketPreview = await r.json()
        if (data.cached && data.key !== ticket) throw Error()
        setPreview(current => current ?? data)
      })
      .catch(() => {if (!controller.signal.aborted) fail(true)})
    return () => controller.abort()
  }, [ticket])

  async function loadDetails() {
    setLoading(true)
    setLoadError('')
    try {
      const response = await fetch(`/api/ticket/${ticket}/preview`, {method:'POST'})
      const data = await response.json()
      if (!response.ok || !data.cached || data.key !== ticket) {
        setLoadError(typeof data.detail === 'string' ? data.detail : 'Could not load ticket details. Check your connection and try again.')
        return
      }
      setPreview(data)
      setSelected(previous => previous.filter(text => data.criteria?.includes(text)))
      fail(false)
    } catch {
      setLoadError('Could not reach TestFlow. Try loading the ticket again.')
    } finally {
      setLoading(false)
    }
  }

  const issue = sprint.items.find(i => i.key === ticket)
  const context = cases[0]?.context
  const cached = preview?.cached ? preview : undefined
  const latest = (cached?.fetchedAt ?? 0) >= (sprint.fetchedAt ?? 0) ? cached ?? issue : issue ?? cached
  const criteria = cached?.criteria ?? context?.criteria
  const focus = criteria?.filter(text => selected.includes(text)) ?? []
  const expectations = [
    focus.length ? `Focus on these acceptance criteria, preserving their original traceability: ${JSON.stringify(focus)}` : '',
    engineering ? 'Include relevant device checks labeled (Engineering verification). Explain their purpose in notes.' : '',
    instructions.trim(),
  ].filter(Boolean).join('\n')
  const description = cached?.description ?? context?.description
  const links = new Set([...(latest?.linkedTestKeys ?? []), ...cases.map(c => c.xray).filter(Boolean)])
  const knownEmpty = latest?.linksKnown && latest.linkedTests === 0
  const count = Math.max(links.size, latest?.linkedTests ?? 0)
  const existing = `Existing tests (${count || (knownEmpty ? '0' : '?')})`
  const local = `Test cases (${cases.length})`
  const plan = latest?.plan ?? context?.plan
  const canPlan = issueKind(latest?.issueType ?? context?.issueType) === 'story' && !plan
  const blocked = busy || loading || images.uploading || expectations.length > 2000
  const newCase = () => onNew({
    title: latest?.title || context?.title || ticket, issueType: latest?.issueType || context?.issueType,
    status: latest?.status || context?.status || '', description: description || '', criteria: criteria ?? [],
    plan, workflow: context?.workflow ?? [], developer: context?.developer ?? '', pr: context?.pr ?? '',
  })
  const state = (c: Test) => readiness(c, activity.previews)
  const attention = cases.filter(c => !c.xray && state(c).issues.length)
  const drafts = cases.filter(c => state(c).label === 'Draft')
  const ready = cases.filter(c => state(c).ready)
  const linkedCount = cases.filter(c => c.xray).length
  const visible = cases.filter(c => filter === 'All' || (filter === 'Linked' ? !!c.xray
    : filter === 'Needs attention' ? attention.includes(c) : filter === 'Ready' ? state(c).ready : statusOf(c) === filter))
  const editable = visible.filter(c => c.revision && statusOf(c) !== 'Imported').map(c => c.id)
  const selection = batch.map(c => c.id)
  const hidden = selection.filter(id => !editable.includes(id))
  const allPicked = editable.length > 0 && editable.every(id => selection.includes(id))
  const scope = batch.length ? batch : visible.filter(c => editable.includes(c.id))
  const eligible = scope.filter(c => state(c).ready)
  const remaining = scope.filter(c => statusOf(c) === 'Draft')
  const review = batch.length ? scope : remaining
  const partial = eligible.length !== scope.length
  const reviewLabel = batch.length ? 'Review selected' : filter !== 'All' ? 'Review visible'
    : remaining.length === scope.length ? 'Review all' : 'Continue review'
  const publishLabel = partial ? `Publish ready (${eligible.length})` : batch.length ? 'Publish selected'
    : filter === 'All' ? 'Publish all' : 'Publish visible'
  const archived = discarded.filter(c => c.bug === ticket)
  const matching = cases.filter(c => JSON.stringify(c.context.criteria) === JSON.stringify(criteria))
  const mapped = new Set(matching.flatMap(c => c.mapped))
  const [expanded, setExpanded] = useState<number[]>([])
  const expandable = criteria?.flatMap((text,i) => text.includes('\n') || mapped.has(i) ? [i] : []) ?? []
  const allOpen = expandable.every(i => expanded.includes(i))

  const deletable = (c:Test) => !!c.revision && !c.xray && !c.published
  async function changeVisibility(items: Test[], restore: boolean) {
    setPending(true)
    setError('')
    try {
      await onDiscard(items, restore)
      setDeleting([])
      update({filter:'All'})
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update local tests.')
    } finally {
      setPending(false)
    }
  }
  return (
    <div className="ticket-pane">
      <div className="meta">
        <a href={jira(ticket)} target="_blank" rel="noreferrer">{ticket} <ExternalLink /></a>
        {latest?.issueType || context?.issueType} · {latest?.status || context?.status || 'Status unknown'}
      </div>
      <h1>{latest?.title || context?.title || 'Ticket details not cached'}</h1>
      {activity.message && <div className="row suite-confirm" role="status">{activity.message}
        <button className="outline push" onClick={() => onPublish()}>View publishing details</button>
      </div>}
      <div className="ticket-tabs">
        {Object.entries({Overview: 'Overview', 'Test cases': local, 'Existing tests': existing, Sources: 'Sources'}).map(([id, name]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => select(id)}>
            {name}
          </button>
        ))}
      </div>
      {failed && <p role="alert">Could not read saved ticket details. Saved tests are still available.</p>}
      {tab === 'Overview' && <div className="ticket-overview">
        <div className="row overview-meta">
          <span>{latest?.priority ? `${latest.priority} priority` : 'Priority unknown'}</span>
          {plan && <a href={jira(plan)} target="_blank" rel="noreferrer">Plan {plan}<ExternalLink /></a>}
          <span>{cached ? `Jira · ${formatRelativeTime(cached.fetchedAt ?? null)}${cached.stale ? ' · stale' : ''}`
            : context ? 'From saved tests' : preview || failed ? 'No saved details' : 'Checking…'}</span>
          <button className="outline push" disabled={busy || loading} onClick={loadDetails} aria-describedby="overview-load-info">
            <RefreshCw className={loading ? 'spin' : ''} />
            {loading ? 'Loading ticket details…' : cached ? 'Refresh ticket details' : 'Load ticket details'}
          </button>
          <details>
            <summary>How Devin AI is used</summary>
            <p id="overview-load-info">Loading ticket details uses Devin AI to read Jira without creating tests.</p>
            {canPlan && <p id="overview-plan-info">Proposing a plan uses Devin AI to check Jira and outline coverage without creating tests.</p>}
          </details>
        </div>
        {loadError && <p role="alert">{loadError}</p>}
        <section className="overview-story">
          <h2>Description</h2>
          <p>{description || 'No description saved.'}</p>
          <div className="row criteria-heading">
            <h2>Acceptance criteria</h2>
            {!!criteria?.length && <>
              <span>{cases.length ? `${mapped.size} of ${criteria.length} mapped` : criteria.length}</span>
              {!!expandable.length && <button className="quiet push" onClick={() => setExpanded(allOpen ? [] : expandable)}>
                {allOpen ? 'Collapse all' : 'Expand all'}
              </button>}
            </>}
          </div>
          {criteria?.length ? criteria.map((text, i) => {
            const lines = text.trim().split(/\r?\n/)
            const outcomes = lines.filter(line => /^\s*THEN\s+/i.test(line))
            const action = lines.find(line => /^\s*WHEN\s+/i.test(line))
            const linkedCases = matching.filter(c => c.mapped.includes(i))
            const open = expanded.includes(i)
            const checkbox = !cases.length && !archived.length && <input type="checkbox" aria-label={`Focus on AC ${i+1}: ${text}`}
              checked={selected.includes(text)} onChange={event =>
                setSelected(event.target.checked ? [...selected,text] : selected.filter(x => x !== text))} />
            if (!expandable.includes(i)) return <div className="overview-ac" key={i}>
              <label className="criterion-focus">{checkbox}<span className="mono">AC {i+1}</span><span>{text}</span></label>
            </div>
            return <div className="overview-ac" key={i}>
              {checkbox}
              <details open={open} onToggle={event => {
                const shown = event.currentTarget.open
                setExpanded(old => old.includes(i) === shown ? old : shown ? [...old,i] : old.filter(n => n !== i))
              }}>
                <summary>
                  <span className="mono">AC {i+1}</span>
                  <span className="ac-outcome">
                    {action && outcomes.length > 0 && <span>{action.replace(/^\s*WHEN\s+/i,'When ')}</span>}
                    {outcomes.length ? outcomes[0].replace(/^\s*THEN\s+/i,'') : lines[0]}
                    {outcomes.length > 1 && <small> +{outcomes.length-1} more</small>}
                  </span>
                  {!!cases.length && <span className="ac-count">{linkedCases.length || 'No'} {linkedCases.length === 1 ? 'test' : 'tests'}</span>}
                </summary>
                <div className="ac-body">
                  {lines.length > 1 && lines.map((line,n) => {
                    const step = line.match(/^\s*(GIVEN|WHEN|THEN|AND|BUT)\s+(.+)$/i)
                    return step ? <div key={n}><strong>{step[1]}</strong><span>{step[2]}</span></div> : <p key={n}>{line}</p>
                  })}
                  {linkedCases.map(c => <button className="ac-test" key={c.id} onClick={() => onOpen(c,true)}>
                    <span className="mono">{c.id}</span>{c.summary}
                  </button>)}
                </div>
              </details>
            </div>
          })
            : <p>{criteria ? 'No criteria supplied in this snapshot.' : 'No criteria saved.'}</p>}
        </section>
        <div className="overview-work">
        {!cases.length && !archived.length && <>
          <ResearchModes mode={mode} change={setMode} disabled={busy} drafting/>
          {count > 0 && <div className="existing-warn">
            <strong>{count} Jira {count === 1 ? 'test' : 'tests'} already linked to {ticket}</strong>
            <div className="jira-key-links">{Array.from(links, key => <a className="jira-key-chip" key={key}
              href={jira(key)} target="_blank" rel="noreferrer">{key}</a>)}</div>
          </div>}
          <div className="analyze-controls">
            <label className="model-field">Model
              <select value={model} disabled={busy} onChange={e => onModel(e.target.value)}>
                <option value="">Devin default</option>
                {models.map(m => <option key={m.id} value={m.id}>{m.label}{m.costTier ? ` · ${m.costTier}` : ''}</option>)}
              </select>
            </label>
            <ImageField images={images} disabled={busy}>
              <label>Generation instructions (optional)
                <textarea rows={5} value={instructions} maxLength={2000} disabled={busy}
                  placeholder="Focus on specific workflows or edge cases" onChange={e => setInstructions(e.target.value)}/>
              </label>
            </ImageField>
          </div>
          <label className="criterion-focus">
            <input type="checkbox" checked={engineering} disabled={busy} onChange={e => includeEngineering(e.target.checked)} />
            Include engineering verification
          </label>
          {!!criteria?.length && <p className="ticket-hint">{focus.length ? `${focus.length} of ${criteria.length} criteria selected` : 'All criteria included'} for generation.</p>}
          {expectations.length > 2000 && <p role="alert">Over the 2,000-character limit. Shorten the instructions or select fewer criteria.</p>}
          {mode === 'saved' && !cached && <p role="status">Load ticket details first or switch to Automatic.</p>}
        </>}
        <div className="row actions">
          {canPlan && <button className="quiet" disabled={blocked} onClick={() => onPlan(expectations,images.ids)} aria-describedby="overview-plan-info">Propose test plan</button>}
          <button className="outline" onClick={newCase}><Pencil />Write a test</button>
          {cases.length ? <button className="primary" onClick={() => cases.length > 1 ? select('Test cases') : onOpen(cases[0])}>Open saved tests</button>
            : archived.length ? <button className="primary" onClick={() => select('Test cases')}>View deleted tests</button>
            : <button className="primary" disabled={blocked || (mode === 'saved' && !cached)}
              onClick={() => onGenerate(expectations,mode,images.ids)}>Generate test cases</button>}
        </div>
        </div>
      </div>}
      {tab === 'Test cases' && !!reviewing.length && <BatchReview items={reviewing} previews={activity.previews}
        current={workspace.current} choose={current => update({current})}
        skip={workspace.skip} setSkip={skip => update({skip})} busy={busy}
        edit={onEdit} refine={onRefine} saved={onSaved} refresh={onRefresh} finish={() => update({reviewing:[], filter:'All'})} />}
      {tab === 'Test cases' && !reviewing.length && <section>
        {cases.length > 0 && <p className="suite-summary num">
          {[
            drafts.length && `${drafts.length} to review`,
            attention.length && `${attention.length} blocked from publishing`,
            ready.length && `${ready.length} ready`,
            linkedCount && `${linkedCount} linked to Jira`,
            criteria?.length ? `${mapped.size} of ${criteria.length} criteria mapped` : 'No acceptance criteria to map',
          ].filter(Boolean).join(' · ')}
        </p>}
        {!!deleting.length && <div className="row suite-confirm delete-confirm" role="group" aria-label="Confirm local deletion">
          <div>
            <strong>Delete {deleting.length === 1 ? 'this test' : `${deleting.length} tests`} locally?</strong>
            <ul>{deleting.map(c => <li key={c.id}>{c.id} · {c.summary}</li>)}</ul>
            Restore from Deleted tests below. Jira and Xray will not change.
          </div>
          <button className="outline push" autoFocus disabled={pending} onClick={() => setDeleting([])}>Cancel</button>
          <button className="danger-btn" disabled={pending || busy} onClick={() => changeVisibility(deleting,false)}>Confirm delete</button>
        </div>}
        {!deleting.length && <div className="row suite-tools">
          {!!editable.length && <label className="suite-pick" title="Select all editable tests in the current filter">
            <input type="checkbox" checked={allPicked}
              ref={box => {if (box) box.indeterminate = selection.length > hidden.length && !allPicked}}
              onChange={e => pick(e.target.checked ? [...hidden,...editable] : hidden)} />
            {filter === 'All' ? 'Select all' : 'Select visible'}
          </label>}
          {(cases.length > 1 || filter !== 'All') && <><select aria-label="Filter cases" value={filter} onChange={e => update({filter:e.target.value})}>
            {Object.entries({All: 'All tests', Draft: 'Drafts', Reviewed: 'Reviewed', Ready:'Ready', 'Needs attention':'Publishing blocked', Linked: 'Linked to Jira'}).map(([value, text]) =>
              <option key={value} value={value}>{text}</option>)}
          </select>
          {filter !== 'All' && <span>{visible.length} of {cases.length}</span>}</>}
          {selection.length > 0 ? <>
            <span role="status">{selection.length} selected{hidden.length > 0 && ` (${hidden.length} hidden)`}</span>
            <button className="quiet" onClick={() => pick([])}>Clear selection</button>
          </> : null}
          <div className="row selection-actions">
          {!selection.length && <>
          <button className="quiet" onClick={newCase}><Pencil />Write a test</button>
          <button className={scope.length ? 'outline' : 'primary'} disabled={blocked || cases.length > 100 || (!cases.length && (!!archived.length || (mode === 'saved' && !cached)))}
            title={cases.length ? 'Review research and estimate before checking coverage' : 'Generate drafts with Devin AI'}
            onClick={() => cases.length ? setPlanning(true) : onGenerate(expectations,mode,images.ids)}><Wand2 />Generate with AI</button>
          </>}
            {!!selection.length && batch.every(deletable) && <button className="outline" disabled={busy || pending}
              onClick={() => setDeleting(batch)}><Trash2 />Delete selected</button>}
            {!!selection.length && <button className="outline" disabled={busy || pending || selection.length > 100}
              onClick={() => onRefine(selection)}>Refine with AI</button>}
            {!!review.length && <button className={remaining.length ? 'primary' : 'outline'} disabled={busy || pending}
              onClick={() => {
                const ids = review.map(c => c.id)
                update({reviewing:ids, current:ids[0], skip:[], picked:batch.length || filter === 'All' ? selection : ids})
              }}>{reviewLabel}</button>}
            {!!eligible.length && <button className={remaining.length ? 'outline' : 'primary'}
              disabled={busy || pending || eligible.length > 50}
              onClick={() => onPublish(eligible.map(c => c.id))}>{publishLabel}</button>}
          </div>
          {selection.length > 100 && <span className="selection-note">Select up to 100 tests to refine together.</span>}
          {eligible.length > 50 && <span className="selection-note">Select up to 50 ready tests to publish together.</span>}
          {batch.some(c => c.xray) && <span className="selection-note">Linked tests can be refined but cannot be published again.</span>}
          {batch.some(c => !deletable(c)) && <span className="selection-note">Select only unlinked tests to delete locally.</span>}
        </div>}
        {error && <p role="alert">{error}</p>}
        {!!cases.length && !selection.length && !busy && planning &&
          <GapPlanner suite={cases} model={model} cancel={() => setPlanning(false)}
            run={request => {setPlanning(false); onAssess(request)}}/>}
        {!!cases.length && !selection.length && !planning && !assessment &&
          <p className="ticket-hint">Mapping criteria does not confirm negative, edge or recovery coverage. Generate with AI checks for gaps without changing saved tests.</p>}
        <ImageStatus report={assessment?.images} />
        {assessment && <GapReport result={assessment}>
          {assessment.proposals?.filter(item => !cases.some(c => c.id === item.id)).map(item => {
            const notes = item.notes.filter(note => /^(positive|negative|edge|recovery) scenario:/i.test(note))
            return <div className="coverage-proposal" key={item.id}>
              <div>
                <strong>{item.summary}</strong>
                {notes.map((note,i) => <details key={i}>
                  <summary>{note.split(':',1)[0]}</summary>
                  <p>{note.slice(note.indexOf(':')+1).trim()}</p>
                </details>)}
                <details><summary>Preview steps ({item.steps.length})</summary><ProposedTest item={item} /></details>
              </div>
              <button className="outline" onClick={() => onAccept(item)}>Open in editor</button>
            </div>
          })}
        </GapReport>}
        {assessment && !!visible.length && <h2>Saved tests ({visible.length})</h2>}
        {!visible.length && <p>{cases.length ? 'No matching cases.' : 'No active cases. Write a test or return to Overview.'}</p>}
        {visible.map(c => {
          const {issues, label} = state(c)
          const notes = reviewNotes(c, criteria, research).filter(note => !issues.includes(note))
          return <div className={`suite-case${editable.length ? ' selectable' : ''}${selection.includes(c.id) ? ' picked' : ''}`} key={c.id}>
            {!!editable.length && <label className="suite-pick">
              <input type="checkbox" aria-label={`Select ${c.id}`} disabled={!!deleting.length || !editable.includes(c.id)}
                checked={selection.includes(c.id)}
                onChange={e => pick(e.target.checked ? [...selection, c.id] : selection.filter(id => id !== c.id))} />
            </label>}
            <button className="item" onClick={() => onOpen(c, statusOf(c) === 'Draft')}>
              <div className="row suite-case-meta num">
                <strong className="mono">{c.id}</strong>
                <span className={`status-tag status-${statusOf(c).toLowerCase()}`}>{label}</span>
                <span className="suite-case-sub">{c.priority} · {c.steps.length} {c.steps.length === 1 ? 'step' : 'steps'}</span>
              </div>
              <span className="suite-case-title">{c.summary}</span>
            </button>
            <div className="row suite-case-actions">
              {c.xray && <a className="mono" href={jira(c.xray)} target="_blank" rel="noreferrer">
                {c.published && <Check aria-label="Verified in Xray" />}{c.xray}<ExternalLink />
              </a>}
              <Menu label={`${c.id} actions`}>
                <button onClick={() => onDuplicate(c)}><Copy />Duplicate</button>
                {deletable(c) && <button disabled={busy || pending || !!deleting.length} onClick={() => setDeleting([c])}><Trash2 />Delete test</button>}
              </Menu>
            </div>
            {issues.length > 0 && <details className="execution-review review-issues">
              <summary>Publishing blockers ({issues.length})</summary>
              <ul>{issues.map((s,i) => <li key={i}>{s}</li>)}</ul>
              <button className="outline" onClick={() => onEdit(c)}>Edit test</button>
            </details>}
            {notes.length > 0 && <details className="execution-review">
              <summary>Review notes ({notes.length})</summary>
              <ul>{notes.map(note => <li key={note}>{note}</li>)}</ul>
            </details>}
          </div>
        })}
        {archived.length > 0 && <section>
          <h3>Deleted tests</h3>
          {archived.map(c => <div key={c.id} className="row suite-confirm">
            {c.id} · {c.summary}
            <button disabled={pending || busy || !!deleting.length} onClick={() => changeVisibility([c], true)}>Restore</button>
          </div>)}
        </section>}
      </section>}
      {tab === 'Existing tests' && <section>
        <p>Local snapshots only. Jira links do not confirm coverage or current steps.</p>
        {!count && <p>{knownEmpty ? 'No direct links in snapshot.' : 'Links not confirmed.'}</p>}
        {count > links.size && <p>Some linked keys were not cached.</p>}
        {[...links].map(key => {
          const saved = all.find(c => c.xray === key)
          return <section key={key}>
            <a href={jira(key)} target="_blank" rel="noreferrer">{key} <ExternalLink /></a>
            {saved ? <details><summary>{saved.summary} · {saved.steps.length} saved steps</summary>
              <ol>{saved.steps.map(([action, data, expected], i) => <li key={i}>
                {action} {data && <span>Data: {data}</span>} <strong>Expected:</strong> {expected}
              </li>)}</ol>
            </details> : <p>Steps not saved locally. Open in Jira to inspect.</p>}
          </section>
        })}
      </section>}
      {tab === 'Sources' && <section>
        <button onClick={onExplore}>Explore ticket context</button>
        <h2>Saved sources</h2>
        <p>{issue ? `Sprint snapshot: ${formatRelativeTime(sprint.fetchedAt)}${sprint.stale ? ' · stale' : ''}` : 'Not in the cached sprint.'}</p>
        {cached && <p>Ticket details: {formatRelativeTime(cached.fetchedAt ?? null)}{cached.stale && ' · stale'}</p>}
        {!cases.length && <p>No case research saved.</p>}
        {cases.map(c => {
          const e = c.evidence
          return <section key={c.id}>
            <h3>{c.id} · {e ? 'Reported by Devin' : 'No evidence receipt'}</h3>
            {c.context.developer && <p>{c.context.developer}</p>}
            {e && <>
              <dl>{Object.entries({Requirements: e.requirements, Criteria: e.criteria, Comments: e.comments,
                'Existing tests': e.existingTests, Bitbucket: e.bitbucket, 'Local git (TestFlow)': e.localGit ?? 'notChecked',
                Application: e.application})
                .map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{labels[value] ?? value}</dd></div>)}</dl>
              {e.pullRequests.map(pr => <p key={pr.url}><a href={pr.url} target="_blank" rel="noreferrer">{pr.url}</a> · {labels[pr.review]} {pr.commit}</p>)}
            </>}
          </section>
        })}
      </section>}
    </div>
  )
}
