import React, {useMemo, useState} from 'react'
import {ArrowUpRight, Bookmark, Bug, RefreshCw, Search} from 'lucide-react'
import {
  SprintData,
  SprintIssue,
  Test,
  formatReceipt,
  formatRelativeTime,
  issueKind,
  parseTicketKey,
  priorityKind,
  statusOf,
} from '../types'

type Filter = 'all' | 'bugs' | 'stories' | 'local'

type Props = {
  visible: boolean
  sprint: SprintData
  refreshing: boolean
  error: string
  all: Test[]
  analyzingKey: string
  onRefresh: () => void
  onBrowse: (key: string) => void
  onOpenConnections: () => void
}

function SprintTypeIcon({type}: {type: string}) {
  const kind = issueKind(type)
  const Icon = kind === 'bug' ? Bug : Bookmark
  return (
    <span className={`issue-badge kind-${kind}`} role="img" aria-label={type} title={type}>
      <Icon aria-hidden="true" />
    </span>
  )
}

function localSummary(tests: Test[]) {
  if (!tests.length) return null
  const statuses = tests.map(statusOf)
  const state = statuses.includes('Draft')
    ? 'Draft'
    : statuses.includes('Reviewed')
      ? 'Reviewed'
      : 'Imported'
  const label = ['Draft', 'Reviewed', 'Imported'].flatMap(status => {
    const n = statuses.filter(s => s === status).length
    return n ? [`${n} ${status === 'Imported' ? 'linked' : status === 'Draft' && n > 1 ? 'drafts' : status.toLowerCase()}`] : []
  }).join(' · ')
  return {state, label}
}

export function SprintPanel({
  visible,
  sprint,
  refreshing,
  error,
  all,
  analyzingKey,
  onRefresh,
  onBrowse,
  onOpenConnections,
}: Props) {
  const [filter, setFilter] = useState<Filter>('all')
  const [query, setQuery] = useState('')
  const [work, setWork] = useState('all')

  const byBug = useMemo(() => {
    const map = new Map<string, Test[]>()
    for (const item of all) {
      const list = map.get(item.bug) ?? []
      list.push(item)
      map.set(item.bug, list)
    }
    return map
  }, [all])

  const sprintKeys = useMemo(() => new Set(sprint.items.map(i => i.key)), [sprint.items])

  const otherLocalIssues = useMemo(() => {
    const rows: {key: string; issueType: string; title: string; status: string; tests: Test[]}[] = []
    for (const [bug, tests] of byBug.entries()) {
      if (sprintKeys.has(bug)) continue
      const first = tests[0]
      rows.push({
        key: bug,
        issueType: first.context.issueType || 'Bug',
        title: first.context.title || bug,
        status: first.context.status || '',
        tests,
      })
    }
    return rows
  }, [byBug, sprintKeys])

  const counts = useMemo(() => {
    let bugs = 0
    let stories = 0
    let local = 0
    for (const item of sprint.items) {
      if (issueKind(item.issueType) === 'bug') bugs++
      else stories++
      if (byBug.has(item.key)) local++
    }
    return {all: sprint.items.length, bugs, stories, local: local + otherLocalIssues.length}
  }, [sprint.items, byBug, otherLocalIssues.length])

  const q = query.trim().toLowerCase()
  const parsedKey = parseTicketKey(query)
  const keyInSprint = parsedKey ? sprintKeys.has(parsedKey) : false
  const keyInLocal = parsedKey ? byBug.has(parsedKey) : false

  const matchesWork = useMemo(() => (key: string, issue?: SprintIssue) => {
    const cases = byBug.get(key) ?? []
    if (work === 'unlinked') return issue?.linksKnown && !issue.linkedTests
    if (work === 'draft') return cases.some(t => statusOf(t) === 'Draft')
    if (work === 'reviewed') return cases.some(t => statusOf(t) === 'Reviewed')
    return true
  }, [work, byBug])

  const filteredSprint = useMemo(() => {
    return sprint.items.filter((item: SprintIssue) => {
      if (!matchesWork(item.key, item)) return false
      if (filter === 'bugs' && issueKind(item.issueType) !== 'bug') return false
      if (filter === 'stories' && issueKind(item.issueType) !== 'story') return false
      if (filter === 'local' && !byBug.has(item.key)) return false
      if (!q) return true
      const localMatches = (byBug.get(item.key) ?? []).some(
        t => t.id.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q)
      )
      return (
        item.key.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.status.toLowerCase().includes(q) ||
        localMatches
      )
    })
  }, [sprint.items, filter, q, byBug, matchesWork])

  const filteredLocal = useMemo(() => {
    return otherLocalIssues.filter(item => {
      if (!matchesWork(item.key)) return false
      if (filter === 'bugs' && issueKind(item.issueType) !== 'bug') return false
      if (filter === 'stories' && issueKind(item.issueType) !== 'story') return false
      if (!q) return true
      return (
        item.key.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.tests.some(t => t.id.toLowerCase().includes(q) || t.summary.toLowerCase().includes(q))
      )
    })
  }, [otherLocalIssues, filter, q, matchesWork])

  if (!visible) return null

  const authIssue = /sign-in|connections|signed in|auth/i.test(error)

  return (
    <div className="sprint-panel">
      <div className="sprint-head">
        <div className="sprint-title-wrap">
          <h1 tabIndex={-1}>{sprint.sprintName || 'Active sprint'}</h1>
          <span className="sprint-meta num">
            {refreshing
              ? 'Syncing Jira…'
              : sprint.fetchedAt
                ? `Updated ${formatRelativeTime(sprint.fetchedAt)}${sprint.stale ? ' · stale' : ''}`
                : 'Not loaded yet'}
            {!refreshing && sprint.receipt && formatReceipt(sprint.receipt) && <span className="sprint-receipt" title={formatReceipt(sprint.receipt)}>
              Last refresh used {formatReceipt(sprint.receipt).match(/[\d.]+k? tokens/)?.[0]}
            </span>}
          </span>
        </div>
        {(!!sprint.items.length || refreshing || !!error) && <button
          className="outline sync-sprint"
          aria-label="Refresh sprint with Devin AI"
          title="Uses Devin AI, often several hundred thousand tokens"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw className={refreshing ? 'spin' : ''} />
          {refreshing ? 'Refreshing sprint…' : 'Refresh sprint with Devin AI'}
        </button>}
      </div>

      <div className="sprint-tools">
        <div className="sprint-search">
          <Search aria-hidden="true" />
          <input
            aria-label="Filter sprint or paste ACTMG2 key"
            placeholder="Filter sprint or paste ACTMG2-…"
            value={query}
            onChange={e => setQuery(e.target.value)}
          />
        </div>

        <div className="row sprint-filters num">
          <select aria-label="Ticket type" value={filter} onChange={e => setFilter(e.target.value as Filter)}>
            <option value="all">All types ({counts.all})</option>
            <option value="bugs">Bugs ({counts.bugs})</option>
            <option value="stories">Stories ({counts.stories})</option>
            <option value="local">Saved locally ({counts.local})</option>
          </select>
          <select aria-label="Work state" value={work} onChange={e => setWork(e.target.value)}>
            <option value="all">All work states</option>
            <option value="unlinked">No linked tests (confirmed)</option>
            <option value="draft">Has drafts</option>
            <option value="reviewed">Has reviewed tests</option>
          </select>
        </div>
      </div>
      {parsedKey && !keyInSprint && !keyInLocal && (
        <div className="quick-analyze">
          <span>
            <strong>{parsedKey}</strong> isn&apos;t in the sprint list.
          </span>
          <button
            className="primary"
            onClick={() => onBrowse(parsedKey)}
          >
            <ArrowUpRight />
            Open {parsedKey}
          </button>
        </div>
      )}

      {sprint.items.length >= 50 && <span className="sprint-meta">Showing the first 50 tickets.</span>}
      {error && (
        <div className="sprint-alert" role="alert">
          <span>{error}</span>
          {authIssue && (
            <button className="inline-link" onClick={onOpenConnections}>
              Open Connections
            </button>
          )}
        </div>
      )}

      {!sprint.items.length && !refreshing && !error && (
        <div className="sprint-empty">
          <p>Load bugs and stories from the active Jira sprint.</p>
          <button className="outline" onClick={onRefresh}>
            <RefreshCw />
            Load sprint with Devin AI
          </button>
        </div>
      )}

      {filteredSprint.length > 0 && (
        <div className="sprint-list">
          {filteredSprint.map(item => {
            const tests = byBug.get(item.key) ?? []
            const local = localSummary(tests)
            const isRunning = analyzingKey === item.key
            const pKind = priorityKind(item.priority)
            return (
              <div
                key={item.key}
                className={`sprint-row ${local ? 'has-local' : ''}`}
              >
                <button
                  className="sprint-row-main" data-ticket={item.key}
                  onClick={() => onBrowse(item.key)}
                >
                  <div className="sprint-row-top num">
                    <SprintTypeIcon type={item.issueType} />
                    <strong>{item.key}</strong>
                    {item.priority && (
                      <span className={`prio-dot prio-${pKind}`} title={`${item.priority} priority`} />
                    )}
                    {item.status && <span className="sprint-status push">{item.status}</span>}
                  </div>
                  <div className="sprint-row-title">{item.title}</div>
                  <div className="row sprint-signals">
                    {local && (
                      <span className={`status-tag status-${local.state.toLowerCase()} push`}>
                        {local.label}
                      </span>
                    )}
                    {isRunning ? (
                      <span className="status-tag status-running push">Analyzing…</span>
                    ) : item.linkedTests > 0 ? (
                      <span
                        className="sprint-jira-count has-tests push"
                        title={
                          item.linkedTestKeys?.length
                            ? `Linked Jira tests: ${item.linkedTestKeys.join(', ')}`
                            : `${item.linkedTests} linked Jira test(s)`
                        }
                      >
                        {item.linkedTests} in Jira
                      </span>
                    ) : <span className="push">{item.linksKnown ? '0 linked' : 'Links unknown'}</span>}
                  </div>
                </button>
              </div>
            )
          })}
        </div>
      )}

      {(sprint.items.length > 0 || all.length > 0) && !filteredSprint.length && !filteredLocal.length && (
        <div className="sprint-none">No matching tickets. <button onClick={() => {
          setQuery('')
          setWork('all')
          setFilter('all')
        }}>Reset filters</button></div>
      )}

      {filteredLocal.length > 0 && (
        <div className="sprint-section">
          <h3>Other local issues</h3>
          <div className="sprint-list">
            {filteredLocal.map(item => {
              const local = localSummary(item.tests)
              return (
                <div key={item.key} className="sprint-row has-local">
                  <button
                    className="sprint-row-main" data-ticket={item.key}
                    onClick={() => onBrowse(item.key)}
                  >
                    <div className="sprint-row-top num">
                      <SprintTypeIcon type={item.issueType} />
                      <strong>{item.key}</strong>
                      {item.status && <span className="sprint-status">{item.status}</span>}
                    </div>
                    <div className="sprint-row-title">{item.title}</div>
                    {local && <div className="row sprint-signals">
                      <span className={`status-tag status-${local.state.toLowerCase()}`}>{local.label}</span>
                    </div>}
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
