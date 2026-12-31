export type Step = [string, string, string]

export function stepOrigins(before: Step[], after: Step[]) {
  const signature = ([action, data]: Step) => JSON.stringify([action, data])
  const old = before.map(signature), current = after.map(signature)
  const exact = before.map(s => JSON.stringify(s)), next = after.map(s => JSON.stringify(s))
  return next.map((value, i) => {
    const match = exact.indexOf(value)
    if (match >= 0 && match === exact.lastIndexOf(value) && next.indexOf(value) === next.lastIndexOf(value)) return match
    const key = current[i], index = old.indexOf(key)
    if (index >= 0 && old.lastIndexOf(key) === index && current.indexOf(key) === current.lastIndexOf(key)) return index
    return exact.length === next.length && exact.every((s,j) => s === next[j]) ? i : -1
  })
}

export type RepositoryRow = {
  name: string
  role: 'product' | 'legacy' | 'automation'
  state: 'ready' | 'stale' | 'missing' | 'failed' | 'updating'
  problem: string
  updatedAt: number | null
}

export type RepositoryStatus = {
  running: boolean
  cacheDir: string
  projects: {key: string; title: string; used: boolean; repositories: RepositoryRow[]}[]
}

export type AnalysisEvidence = {
  requirements: string
  criteria: string
  comments: string
  existingTests: string
  bitbucket: string
  localGit?: string
  application: string
  pullRequests: {url: string; review: string; commit?: string}[]
}

export type Test = {
  revision?: string
  sourceRevision?: string
  evidence?: AnalysisEvidence | null
  id: string
  bug: string
  summary: string
  version: string
  priority: string
  label: string
  component: string
  type: string
  scenario: string
  bdd: string[]
  steps: Step[]
  stepIds?: string[]
  criterionIds?: string[]
  preconditions: string[]
  notes: string[]
  mapped: number[]
  controls: Record<string, string>
  stepCriteria?: Record<string, number[]>
  review: string
  xray: string
  local: boolean
  published?: boolean
  context: {
    plan?: string
    issueType?: string
    title: string
    status: string
    description: string
    criteria: string[]
    workflow: string[]
    developer: string
    pr: string
  }
}

export type SprintIssue = {
  key: string
  issueType: 'Bug' | 'Story' | 'User Story'
  title: string
  status: string
  priority: string
  plan: string
  linkedTests: number
  linksKnown?: boolean
  linkedTestKeys?: string[]
}

export type RunReceipt = {
  unknown?: number
  sessionId: string
  model: string
  promptTokens: number
  cachedTokens: number
  completionTokens: number
  totalTokens: number
  durationSec: number
  attempts: number
}

export type SprintData = {
  refreshing?: boolean
  refreshWarning?: string
  sprintName: string
  fetchedAt: number | null
  stale: boolean
  items: SprintIssue[]
  receipt?: RunReceipt | null
}

export type ModelOption = {
  id: string
  label: string
  family: string
  costTier: string
  costSummary: string
}

export type TicketPreview = {
  labels?: string[]
  versions?: string[]
  components?: string[]
  cached: boolean
  key?: string
  issueType?: string
  title?: string
  status?: string
  priority?: string
  description?: string
  criteria?: string[]
  plan?: string
  linkedTests?: number
  linksKnown?: boolean
  linkedTestKeys?: string[]
  fetchedAt?: number
  stale?: boolean
  receipt?: RunReceipt | null
}

export type OutlineItem = {
  category: 'Positive' | 'Negative' | 'Edge'
  title: string
  intent: string
  criteria: number[]
}

export type AnalyzeMode = 'draft' | 'outline' | 'questions' | 'refine' | 'gaps'

export type DeliveryPlan = {
  research?: boolean
  reason?: string
  id: string; requests: number; inputTokens: number; savedChars: number; evidenceTokens: number
  chunks: {ids: string[]; inputTokens: number}[]
  manifest: {available: number; included: number; omitted: string[]; partial: string[]}
}

/** viewed is null when Devin's log could not be read. */
export type ImageReport = {attached: number; viewed: number | null}

export type AnalysisResult = {
  images?: ImageReport
  runId?: string
  unfinished?: string[]
  plan?: DeliveryPlan
  recovered?: boolean
  recoveryWarning?: string
  issues?: Record<string, string>
  batch?: boolean
  research?: boolean
  selectorCandidates?: string[]
  evidence?: AnalysisEvidence
  mode?: 'refine' | 'gaps'
  proposals?: Test[]
  coverageWarning?: string
  duplicates?: number
  assessment?: Record<'positive' | 'negative' | 'edge' | 'recovery', {tests:string[]; finding:string}> &
    {questions:string[]; rationale:string}
  targets?: Record<string, string>
  repairs?: (Test & {invalid: string[]})[]
  items?: Test[]
  reused?: boolean
  story?: Test['context']
  existing?: string | string[]
  questions?: string[]
  outline?: OutlineItem[]
  receipt?: RunReceipt | null
}

export type AnalysisStatus = {
  stage?: string
  runId?: string
  deadline?: number
  state: 'idle' | 'running' | 'done' | 'error' | 'cancelled'
  key: string
  startedAt: number | null
  finishedAt: number | null
  result: AnalysisResult | null
  error: string
  statusCode: number | null
  receipt?: RunReceipt | null
}

export function analysisSummary({state, key, result}: AnalysisStatus, pending: number) {
  if (state === 'running') return `Analyzing ${key}…`
  if (state === 'error') return `Analysis failed for ${key}`
  if (state === 'cancelled') return `Stopped analysis of ${key}.`
  if (!result) return ''
  const saved = result.items?.length ?? 0
  if (pending) {
    const issue = pending === 1 ? '1 draft needs repair' : `${pending} drafts need repair`
    return `${key}: ${saved ? `${saved} saved, ` : ''}${issue}`
  }
  if (saved) return `${saved === 1 ? 'Draft' : `${saved} drafts`} ready for ${key}`
  if (result.proposals) {
    const n = result.proposals.length
    if (result.mode === 'gaps') return !result.assessment ? `Incomplete assessment for ${key}` :
      `Coverage assessment for ${key}: ${n} proposed, ${result.assessment?.questions.length ?? 0} open questions`
    if (result.batch && result.recovered) return `Recovered refinement for ${key}`
    if (result.batch && Object.keys(result.issues ?? {}).length) return `Review refinement for ${key}`
    return `${n || 'No'} ${n === 1 ? 'suggestion' : 'suggestions'} for ${key}`
  }
  if (result.outline) return `Test plan outline ready for ${key}`
  if (result.questions) return `PO questions ready for ${key}`
  if (existingKeysOf(result.existing).length) return `Existing tests for ${key}`
  if (result.story) return `No linked test plan for ${key}`
  return ''
}

export type Connector = {
  name: string
  tool: string
  state: string
}

export type ConnectionSettings = {
  signedIn: boolean
  servers: Connector[]
  checkedAt: number | null
  checks: Record<string, string>
  previous: string[]
}

export const TABS = ['BDD', 'Preconditions', 'Test Steps', 'Automation', 'Notes'] as const
export type Tab = typeof TABS[number]

export const jira = (key: string) => `https://arthrex.atlassian.net/browse/${key}`
export const existingKeysOf = (existing?: string | string[]) =>
  !existing ? [] : Array.isArray(existing) ? existing : [existing]
export const keyOf = (t: Test) => `${t.bug}/${t.id}`

export function publishHash(ticket: string, only?: string) {
  return `publish/${ticket}${only ? `/${only}` : ''}`
}

export type PublishCandidate = {id: string; revision: string; problem: string}

export function publishSelection<T extends PublishCandidate>(cases: T[], only: string | undefined, saved: Test[], ticket: string) {
  const ids = only?.split(',')
  return cases.filter(c => !ids || ids.includes(c.id)).map(c => {
    const item = saved.find(t => t.bug === ticket && t.id === c.id)
    if (c.problem || (item?.revision === c.revision && !item.xray && item.review === 'Reviewed')) return c
    return {...c, problem: 'Return to the ticket and review the latest saved version.'}
  })
}

export function readiness(item: Test, previews: PublishCandidate[]) {
  const preview = previews.find(c => c.id === item.id && c.revision === item.revision)
  const issues = !item.xray && preview?.problem && preview.problem !== 'Review this test first' ? [preview.problem] : []
  const ready = !item.xray && statusOf(item) === 'Reviewed' && !!item.revision && preview?.problem === ''
  const label = item.published ? 'Published' : statusOf(item) === 'Imported' ? 'Linked' : statusOf(item)
  return {issues, ready, label}
}

export function workingBatch(items: Test[], picked: string[]) {
  return items.filter(c => c.revision && statusOf(c) !== 'Imported' && picked.includes(c.id))
}

export async function markReviewed(cases: Test[], saved: (item: Test) => void) {
  for (const draft of cases) {
    const {id, revision} = draft
    if (statusOf(draft) !== 'Draft') continue
    if (!revision) throw Error(`Check ${id} before review.`)
    const response = await fetch('/api/cases', {
      method: 'POST', headers: {'Content-Type': 'application/json', 'If-Match': revision},
      body: JSON.stringify({...draft, review: 'Reviewed'}),
    })
    if (!response.ok) throw Error(`Could not mark ${id} reviewed. Check the latest saved test.`)
    const updated: Test = await response.json()
    if (updated.id !== id || updated.bug !== draft.bug || !updated.revision || updated.review !== 'Reviewed')
      throw Error(`Could not confirm review of ${id}.`)
    saved(updated)
  }
}

export function readRoute(hash: string, items: Test[]) {
  const match = /^publish\/(ACTMG2-[1-9]\d{0,11})(?:\/([^/?#]+))?$/.exec(hash)
  const publish = match ? {ticket: match[1], only: match[2]} : undefined
  const item = items.find(x => keyOf(x) === hash)
  return {ticket: publish?.ticket ?? parseTicketKey(hash) ?? '', publish, item}
}

export const group = (x: Test) => (!x.xray ? 'New' : x.local && !x.published ? 'Updated' : 'Existing')
export const statusOf = (t: Test) => (t.local && !t.published ? t.review : t.xray ? 'Imported' : t.review)

export function reviewQueue(cases: Test[], current?: Test) {
  const drafts = cases.filter(c => statusOf(c) === 'Draft')
  const index = current ? cases.findIndex(c => keyOf(c) === keyOf(current)) : -1
  const next = cases.slice(index + 1).find(c => statusOf(c) === 'Draft') ?? cases.slice(0, index).find(c => statusOf(c) === 'Draft')
  return {drafts, next}
}

export const matchingSteps = (x: Test, id: number) =>
  Object.entries(x.stepCriteria ?? {})
    .filter(([, ids]) => ids.includes(id))
    .map(([n]) => n)

export function defaultTabFor(t: Test): Tab {
  return statusOf(t) === 'Draft' ? 'BDD' : 'Test Steps'
}

export function parseTicketKey(input: string): string | undefined {
  return input
    .trim()
    .match(/^(?:https:\/\/arthrex\.atlassian\.net\/browse\/)?(ACTMG2-[1-9][0-9]{0,11})\/?(?:[?#].*)?$/i)?.[1]
    .toUpperCase()
}

export function issueKind(type = ''): 'bug' | 'story' | 'task' | 'other' {
  const norm = type.trim().toLowerCase()
  if (norm === 'bug') return 'bug'
  if (norm === 'story' || norm === 'user story' || norm === 'us') return 'story'
  if (norm === 'task') return 'task'
  return 'other'
}

export function priorityKind(priority = ''): 'critical' | 'major' | 'minor' | 'idea' {
  const norm = priority.trim().toLowerCase()
  if (norm === 'critical' || norm === 'blocker') return 'critical'
  if (norm === 'major' || norm === 'high') return 'major'
  if (norm === 'idea' || norm === 'low') return 'idea'
  return 'minor'
}

export function connectionHealth(settings?: ConnectionSettings): 'ready' | 'attention' | 'neutral' {
  if (!settings) return 'neutral'
  if (!settings.signedIn) return 'attention'
  const jiraRows = settings.servers.filter(s => s.tool === 'getJiraIssue')
  const jiraConnected = jiraRows.some(s => s.state === 'Configured' && settings.checks[s.name] === 'connected')
  const jiraProblem = jiraRows.some(
    s =>
      s.state === 'Configured' &&
      ['signed_out', 'expired', 'error', 'missing'].includes(settings.checks[s.name] ?? '')
  )
  if (jiraProblem) return 'attention'
  if (jiraConnected) return 'ready'
  return 'neutral'
}

export type FieldErrors = Record<string, string>

export type ResearchRecord = {kind: string; current: boolean; excluded: number; source: string; body: unknown;
  state?: string; proposal?: string}

export function executionChecks(test: Test, records: ResearchRecord[] = []) {
  const findings = test.preconditions.filter(line => /^blocked:/i.test(line))
  const manual = test.steps.flat().join(' ').toLowerCase()
  const placeholders: number[] = []
  test.steps.forEach(([action, data, expected], index) => {
    const text = `${action} ${data} ${expected}`
    const vague = /\b(?:confirmed|identified|supported) (?:matrix ui |event-generating |navigation |update |software update )?(?:action|outcome|path|workflow|method)\b/i
    if (vague.test(text) || action.trim().toLowerCase() === expected.trim().toLowerCase() ||
        (/\bagreed (?:observation )?interval\b/i.test(text) && !test.preconditions.some(p => /^blocked:.*(?:interval|window)/i.test(p)))) {
      placeholders.push(index + 1)
    }
  })
  if (placeholders.length) findings.push(`${placeholders.length === 1 ? 'Step' : 'Steps'} ${placeholders.join(', ')}: specify the action, test data and visible result instead of referring to an unspecified procedure.`)
  for (const row of records) {
    if (!row.current || row.excluded || row.kind !== 'research') continue
    const text = row.state === 'approved' ? row.proposal : row.body
    if (typeof text !== 'string') continue
    const labels = [...text.matchAll(/\blabel\s*[:=]?\s*["“]([^"”\n]{2,70})["”]/gi)]
    for (const [, label] of labels) {
      const words = label.toLowerCase().split(/\s+/).filter(w => w.length > 3)
      if (!words.some(word => manual.includes(word))) continue
      if (!manual.includes(label.toLowerCase())) findings.push(`Check the control name against "${label}" in ${row.source}.`)
      if (manual.includes(label.toLowerCase()) && /\bdata-test-?id=/.test(text) &&
          !Object.values(test.controls).some(ref => ref.toLowerCase().includes(label.toLowerCase().replace(/\s+/g, '-')))) {
        findings.push(`Check static selector candidates for "${label}" in ${row.source} before linking automation.`)
      }
    }
    const entry = text.match(/^\| Entry \|.*?\| ([^|.]+>[^|.]+)\./mi)?.[1]
    if (entry && !manual.includes(entry.split('>').at(-1)!.trim().toLowerCase()) &&
        test.steps.some(([action]) => /^open .*setting/i.test(action))) {
      findings.push(`Check the entry path: ${entry} (${row.source}).`)
    }
    const feedback = text.match(/^\| Feedback \|.*$/mi)?.[0] ?? ''
    const messages = [...feedback.matchAll(/"([^"]+)"/g)].map(match => match[1])
    if (/optimistic/i.test(feedback || text)) test.steps.forEach(([action,,expected], i) => {
      if (!/^(?:enable|disable|turn (?:on|off)|toggle)\b/i.test(action)) return
      const state = /^(?:enable|turn on)\b/i.test(action) ? 'enabled' :
        /^(?:disable|turn off)\b/i.test(action) ? 'disabled' : ''
      const message = state && messages.find(m => m.toLowerCase().endsWith(state))
      if (message ? !expected.toLowerCase().includes(message.toLowerCase()) : !/notification|message|toast|complet|success/i.test(expected)) {
        findings.push(`Step ${i+1}: check ${message ? `"${message}"` : 'completion feedback'}, not just the initial switch position (${row.source}).`)
      }
    })
  }
  return [...new Set(findings)]
}

// Prompt rules are not always followed, so flag the misses a tester would otherwise have to spot by eye.
export function writingChecks(test: Test) {
  const notes: string[] = []
  const found = (lines: string[], pattern: RegExp) => [...new Set<string>(lines.join('\n').match(pattern) ?? [])]
  const labels = found([...test.preconditions, ...test.bdd, ...test.steps.flat()],
    /<[A-Z]+_(?:[A-Z]|\d+)>|\b(?:Source|Baseline|Sign-in|Event) [A-H]\b/g)
  if (labels.length) notes.push(`Replace invented labels with real names or descriptions: ${labels.join(', ')}.`)
  const combined = test.steps.flatMap((step, i) =>
    /\b(?:and|then)\s+(?:then\s+)?(?:tap|click|select|choose|assign|send|enter|press|open|close|reopen|save|toggle|power|restart|reconnect|disconnect|wait|record|note|observe|verify|confirm|check)\b/i
      .test(step[0]) ? [i + 1] : [])
  if (combined.length) notes.push(`Split combined actions in step ${combined.join(', ')}.`)
  const others = found([...test.preconditions, ...test.steps.flat()], /\bTC(?:-[A-Z0-9]+)*-\d+\b/g)
    .filter(id => id !== test.id)
  if (others.length) notes.push(`Set up this test on its own instead of relying on ${others.join(', ')}.`)
  return notes
}

export function reviewNotes(test: Test, criteria = test.context.criteria, records: ResearchRecord[] = []) {
  const notes: string[] = writingChecks(test)
  if (!criteria.length) notes.push('No acceptance criteria supplied. Confirm the expected behavior against the source.')
  if (JSON.stringify(criteria) !== JSON.stringify(test.context.criteria)) {
    notes.push('Criteria differ from the ticket snapshot. Review mappings before relying on them.')
  } else if (criteria.length && !test.mapped.length) {
    notes.push('No criteria mapped. Confirm whether this is supplemental coverage.')
  } else {
    const missing = test.mapped.filter(id => !matchingSteps(test, id).length)
    if (missing.length) notes.push(`No step linked to ${missing.map(i => `AC ${i + 1}`).join(', ')}.`)
  }
  if (test.evidence?.existingTests !== 'reviewed') notes.push('Existing test review is unconfirmed. Check for overlap.')
  if (!test.evidence) notes.push('No analysis receipt. Confirm the source of expected results.')
  return [...executionChecks(test, records).map(s => s.replace(/^blocked:\s*/i, '')), ...notes]
}

export function validateDraft(t: Test): FieldErrors {
  const errors: FieldErrors = {}
  const summary = t.summary.trim()
  if (!summary || !summary.includes(' - ') || /\b(verify|supplemental)\b/i.test(summary)) {
    errors.summary = 'Use "Feature - Observable Outcome" without Verify or Supplemental.'
  }
  if (!t.scenario.trim()) errors.scenario = 'Add a short scenario statement.'
  const bddLines = t.bdd.map(s => s.trim()).filter(Boolean)
  const keywords = bddLines.map(s => {
    const idx = s.indexOf(' ')
    return idx > 0 && s.slice(idx + 1).trim() ? s.slice(0, idx) : ''
  })
  const validBdd =
    bddLines.length === t.bdd.length &&
    keywords.every(Boolean) &&
    /^GIVEN( AND)* WHEN( AND)* THEN( AND)*$/.test(keywords.join(' '))
  if (!validBdd) {
    errors.bdd = 'Use GIVEN, WHEN, THEN in order. AND may follow each clause. Use one line per clause.'
  }
  if (!t.preconditions.length || t.preconditions.some(s => !s.trim())) {
    errors.preconditions = 'Enter at least one precondition with no empty lines.'
  }
  if (!t.notes.length || t.notes.some(s => !s.trim())) {
    errors.notes = 'Enter at least one coverage note with no empty lines.'
  }
  if (!t.label.trim()) errors.label = 'Label is required.'
  if (!t.component.trim()) errors.component = 'Component is required.'
  if (!t.type.trim()) errors.type = 'Type is required.'
  if (!t.version.trim()) errors.version = 'Version is required.'
  t.steps.forEach((step, i) => {
    if (!step[0].trim()) errors[`steps.${i}.0`] = 'Action is required.'
    if (!step[2].trim()) errors[`steps.${i}.2`] = 'Expected result is required.'
  })
  return errors
}

export function errorsByTab(errors: FieldErrors): Partial<Record<Tab, number>> {
  const counts: Partial<Record<Tab, number>> = {}
  for (const key of Object.keys(errors)) {
    if (key === 'bdd' || key === 'scenario') counts['BDD'] = (counts['BDD'] ?? 0) + 1
    else if (key === 'preconditions') counts['Preconditions'] = (counts['Preconditions'] ?? 0) + 1
    else if (key === 'notes') counts['Notes'] = (counts['Notes'] ?? 0) + 1
    else if (key.startsWith('steps') || key === 'stepCriteria' || key === 'controls') {
      counts['Test Steps'] = (counts['Test Steps'] ?? 0) + 1
    }
  }
  return counts
}

export function mapServerErrors(detail: unknown): FieldErrors {
  const out: FieldErrors = {}
  if (!Array.isArray(detail)) return out
  for (const item of detail) {
    if (!item || typeof item !== 'object') continue
    const loc = Array.isArray((item as {loc?: unknown}).loc) ? (item as {loc: unknown[]}).loc : []
    const msg = String((item as {msg?: unknown}).msg ?? 'Invalid value').replace(/^Value error,\s*/i, '')
    const path = loc[0] === 'body' ? loc.slice(1) : loc
    if (!path.length) {
      out._form = msg
      continue
    }
    const key = path.map(String).join('.')
    if (key.startsWith('bdd.')) out.bdd = msg
    else if (key.startsWith('preconditions.')) out.preconditions = msg
    else if (key.startsWith('notes.')) out.notes = msg
    else out[key] = msg
  }
  return out
}

export function formatRelativeTime(epochSec: number | null): string {
  if (!epochSec) return ''
  const diff = Math.max(0, Math.floor(Date.now() / 1000 - epochSec))
  if (diff < 60) return 'just now'
  const mins = Math.floor(diff / 60)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  return `${hrs}h ago`
}

export function formatElapsed(startedAt: number | null, nowMs: number): string {
  if (!startedAt) return '0:00'
  const sec = Math.max(0, Math.floor(nowMs / 1000 - startedAt))
  const m = Math.floor(sec / 60)
  const s = String(sec % 60).padStart(2, '0')
  return `${m}:${s}`
}

export function formatTokens(n: number): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(2)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(n)
}

// Cached input is billed far below new input, so lead with new tokens rather than a combined total.
export function formatTokenUsage(r?: RunReceipt | null): string {
  if (!r || r.totalTokens <= 0) return ''
  const cached = Math.min(r.cachedTokens, r.totalTokens)
  if (cached <= 0) return `${formatTokens(r.totalTokens)} tokens`
  return `${formatTokens(r.totalTokens - cached)} new + ${formatTokens(cached)} cached tokens`
}

export function formatReceipt(r?: RunReceipt | null): string {
  if (!r) return ''
  const parts: string[] = []
  if (r.durationSec > 0) parts.push(`${Math.round(r.durationSec)}s`)
  const usage = formatTokenUsage(r)
  if (usage) parts.push(usage)
  if (r.model) parts.push(r.model)
  if (r.attempts > 1) parts.push(`${r.attempts} attempts`)
  if (r.unknown) parts.push(`Partial total: ${r.unknown} missing receipts`)
  return parts.join(' · ')
}
