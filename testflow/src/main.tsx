import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Bookmark,
  Bug,
  Check,
  CircleAlert,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CodeXml,
  Copy,
  Download,
  ExternalLink,
  FileText,
  GitPullRequest,
  Layers,
  PanelLeft,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Wand2,
  Workflow,
  Square,
  SquareCheck,
  Terminal,
  Trash2,
  X,
} from 'lucide-react'
import '@fontsource-variable/ibm-plex-sans'
import '@fontsource/ibm-plex-mono/500.css'
import '@fontsource/ibm-plex-mono/600.css'
import {Connections} from './components/Connections'
import {SprintPanel} from './components/SprintPanel'
import {TicketPane} from './components/TicketPane'
import {ImageField, ImageStatus, imagesConfirmed, useImages} from './components/Attachments'
import {Activity, Authoring, BatchRefine, ChangeSet, ProposalRequest, ResearchMode, ResearchModes, SavedRun} from './components/Authoring'
import {
  AnalysisResult,
  AnalysisStatus,
  AnalyzeMode,
  ConnectionSettings,
  DEFAULT_INSTRUCTIONS,
  FieldErrors,
  ModelOption,
  OutlineItem,
  SprintData,
  TABS,
  Tab,
  Test,
  TicketPreview,
  analysisSummary,
  connectionHealth,
  defaultTabFor,
  errorsByTab,
  existingKeysOf,
  formatElapsed,
  formatReceipt,
  group,
  issueKind,
  jira,
  keyOf,
  mapServerErrors,
  matchingSteps,
  parseTicketKey,
  priorityKind,
  publishHash,
  readRoute,
  reviewQueue,
  readiness,
  reviewNotes,
  statusOf,
  validateDraft,
} from './types'
import {Menu} from './components/Menu'
import {Publish, useReadiness} from './components/Publish'
import {useWorkingBatch} from './components/Review'
import './styles/style.css'
import {ContextExplorer} from './components/ContextExplorer'
import {KnowledgeExplorer} from './components/KnowledgeExplorer'
import {ResearchContext, useTicketResearch} from './components/ExecutionReview'

const columns = ['Action', 'Data', 'Expected result']
const DEFAULT_COMPONENT = 'matrix-app'
const IDLE_ANALYSIS: AnalysisStatus = {
  state: 'idle',
  key: '',
  startedAt: null,
  finishedAt: null,
  result: null,
  error: '',
  statusCode: null,
  receipt: null,
}
const EMPTY_SPRINT: SprintData = {sprintName: '', fetchedAt: null, stale: true, items: []}

function IssueIcon({type = ''}: {type?: string}) {
  const kind = issueKind(type)
  const Icon = kind === 'bug' ? Bug : kind === 'story' ? Bookmark : kind === 'task' ? SquareCheck : FileText
  const label = type.trim() || 'Jira issue'
  return (
    <span className={`issue-badge kind-${kind}`} role="img" aria-label={label} title={label}>
      <Icon aria-hidden="true" />
    </span>
  )
}

function AutoTextarea({
  value,
  minRows = 2,
  className = '',
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & {minRows?: number}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.max(el.scrollHeight, minRows * 22 + 18)}px`
  }, [value, minRows])
  return <textarea ref={ref} rows={minRows} className={`auto-ta ${className}`} value={value} {...props} />
}

function download(t: Test, json: boolean) {
  const csv = [['Step', 'Action', 'Data', 'Expected Result'], ...t.steps.map((r, i) => [String(i + 1), ...r])]
    .map(r => r.map(v => `"${v.replaceAll('"', '""')}"`).join(','))
    .join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([json ? JSON.stringify(t, null, 2) : csv], {
      type: json ? 'application/json' : 'text/csv;charset=utf-8',
    })
  )
  a.download = `${t.id}.${json ? 'json' : 'csv'}`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function Sheet({
  title,
  wide = false,
  close,
  children,
}: {
  title: string
  wide?: boolean
  close: () => void
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
  }, [])
  return (
    <dialog ref={ref} aria-label={title} className={wide ? 'sheet-wide' : undefined} onCancel={close}>
      <div className="row sheet-head">
        <h2>{title}</h2>
        <button className="icon-btn" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}

function Command({text}: {text: string}) {
  const [feedback, setFeedback] = useState('')
  return (
    <>
      <code>{text}</code>
      <button
        className="primary"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            setFeedback('Copied. Paste into Devin in this workspace.')
          } catch {
            setFeedback('Select the command above and copy it manually.')
          }
        }}
      >
        <Copy />
        Copy for Devin
      </button>
      {feedback && <p role="status">{feedback}</p>}
    </>
  )
}

type AnalyzeOptions = {
  proposal?: ProposalRequest
  expectations?: string
  model?: string
  mode?: AnalyzeMode
  allowNoPlan?: boolean
  researchMode?: ResearchMode
  images?: string[]
}

function useCopyFeedback() {
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(''), 3000)
    return () => window.clearTimeout(timer)
  }, [feedback])
  async function copy(text: string, success = 'Copied') {
    try {
      await navigator.clipboard.writeText(text)
      setFeedback(success)
    } catch {
      setFeedback('Copy failed. Try again')
    }
  }
  return {feedback, copy}
}

function CopyJiraButton({text, label = 'Copy for Jira'}: {text: string; label?: string}) {
  const {feedback, copy} = useCopyFeedback()
  return (
    <button
      className="primary"
      onClick={() => void copy(text)}
    >
      {feedback === 'Copied' ? <Check /> : <Copy />}
      {feedback || label}
    </button>
  )
}

function formatQuestionsMarkdown(key: string, questions: string[]) {
  return `Clarification questions for ${key}:\n` + questions.map((q, i) => `${i + 1}. ${q}`).join('\n')
}

function formatOutlineMarkdown(key: string, outline: OutlineItem[], questions: string[] = []) {
  const lines = [
    `Test plan outline for ${key}:`,
    ...outline.map(
      o =>
        `- [${o.category}] ${o.title} — ${o.intent}${
          o.criteria.length ? ` (AC ${o.criteria.map(n => n + 1).join(', ')})` : ''
        }`
    ),
  ]
  if (questions.length) {
    lines.push('', 'Open questions:', ...questions.map((q, i) => `${i + 1}. ${q}`))
  }
  return lines.join('\n')
}

function StoryPreview({
  ticketKey,
  story,
  busy,
  onAction,
}: {
  ticketKey: string
  story: Test['context']
  busy: boolean
  onAction: (mode: AnalyzeMode) => void
}) {
  const missingAc = !story.criteria.length
  return (
    <div className="ticket-card">
      <div className="ticket-card-head">
        <IssueIcon type={story.issueType || 'Story'} />
        <a className="num ticket-key-link" href={jira(ticketKey)} target="_blank" rel="noreferrer">
          {ticketKey} <ExternalLink />
        </a>
        {story.status && <span className="status-tag status-draft">{story.status}</span>}
        <span className="ticket-meta-pill warn">No Test Plan</span>
      </div>
      <div className="ticket-card-title">{story.title}</div>
      {story.description && <p className="ticket-card-desc">{story.description}</p>}
      <div className="ticket-card-section">
        <div className="ticket-section-label">Acceptance criteria</div>
        {missingAc ? (
          <div className="ac-missing">No acceptance criteria in Jira.</div>
        ) : (
          <ol className="ticket-ac-list">
            {story.criteria.map((ac, i) => (
              <li key={i}>{ac}</li>
            ))}
          </ol>
        )}
      </div>
      <div className="row actions">
        <button className="primary" disabled={busy} onClick={() => onAction('draft')}>
          Generate with Devin AI
        </button>
        <button className="outline" disabled={busy} onClick={() => onAction('outline')}>
          Propose test plan
        </button>
      </div>
    </div>
  )
}

function ContinueInCli({sessionId}: {sessionId?: string}) {
  const {feedback, copy} = useCopyFeedback()
  if (!sessionId) return null
  const cmd = `devin -r ${sessionId}`
  return (
    <button
      className="bar-action cli-btn"
      title={`Copy "${cmd}" to continue this exact session in Devin CLI`}
      onClick={() => void copy(cmd, `Copied: ${cmd}`)}
    >
      <Terminal />
      {feedback || 'Copy Devin CLI command'}
    </button>
  )
}

function Analyze({
  all,
  sprintItems = [],
  models = [],
  selectedModel,
  onSelectModel,
  initialKey = '',
  initialTitle = '',
  initialExpectations = '',
  initialImages,
  analysis,
  stopping,
  go,
  onAnalyze,
  onStop,
  onOpenConnections,
  onContinueBackground,
}: {
  all: Test[]
  sprintItems?: SprintData['items']
  models?: ModelOption[]
  selectedModel: string
  onSelectModel: (model: string) => void
  initialKey?: string
  initialTitle?: string
  initialExpectations?: string
  initialImages?: string[]
  analysis: AnalysisStatus
  stopping: boolean
  go: (x: Test) => void
  onAnalyze: (key: string, opts: AnalyzeOptions) => void
  onStop: () => void
  onOpenConnections: () => void
  onContinueBackground?: () => void
}) {
  const [input, setInput] = useState(initialKey)
  const [expectations, setExpectations] = useState(initialExpectations)
  const images = useImages(initialImages)
  const [snapshot, setPreview] = useState<TicketPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const key = parseTicketKey(input)
  const [researchMode, setResearchMode] = useState<ResearchMode>('automatic')
  const preview = snapshot?.key === key ? snapshot : null
  const found = all.filter(x => x.bug === key)
  const sprintMatch = key ? sprintItems.find(item => item.key === key) : undefined

  useEffect(() => {
    setPreviewError('')
    if (!key) {
      setPreview(null)
      return
    }
    let alive = true
    setPreview(null)
    fetch(`/api/ticket/${key}`)
      .then(r => (r.ok ? r.json() : {cached: false}))
      .then((data: TicketPreview) => {
        if (alive && data.cached) setPreview(prev => prev ?? data)
      })
      .catch(() => {
        if (alive) setPreview(null)
      })
    return () => {
      alive = false
    }
  }, [key])

  const loadPreview = async () => {
    if (!key || previewLoading) return
    setPreviewLoading(true)
    setPreviewError('')
    try {
      const r = await fetch(`/api/ticket/${key}/preview`, {method: 'POST'})
      const data = await r.json()
      if (!r.ok) {
        setPreviewError(data.detail || 'Could not load ticket from Jira.')
        return
      }
      setPreview(data)
    } catch {
      setPreviewError('Could not reach TestFlow.')
    } finally {
      setPreviewLoading(false)
    }
  }

  const displayTitle = preview?.title || sprintMatch?.title || (key === parseTicketKey(initialKey) ? initialTitle : '')
  const displayType = preview?.issueType || sprintMatch?.issueType || ''
  const displayStatus = preview?.status || sprintMatch?.status || ''
  const displayPlan = preview?.plan ?? sprintMatch?.plan ?? ''
  const knownTestKeys = preview?.linkedTestKeys?.length
    ? preview.linkedTestKeys
    : sprintMatch?.linkedTestKeys ?? []
  const knownTestCount = Math.max(
    preview?.linkedTests ?? 0,
    sprintMatch?.linkedTests ?? 0,
    knownTestKeys.length
  )
  const isStory = issueKind(displayType) === 'story'

  const isThisKey = !!key && analysis.key === key
  const pending = analysis.state === 'running'
  const questions = isThisKey && analysis.state === 'done' ? analysis.result?.questions : undefined
  const outline = isThisKey && analysis.state === 'done' ? analysis.result?.outline : undefined
  const story = isThisKey && analysis.state === 'done' && !questions && !outline ? analysis.result?.story : undefined
  const existingKeys = isThisKey && analysis.state === 'done' ? existingKeysOf(analysis.result?.existing) : []
  const error = isThisKey && analysis.state === 'error' ? analysis.error : ''
  const cancelled = isThisKey && analysis.state === 'cancelled'
  const receipt = isThisKey ? analysis.receipt ?? analysis.result?.receipt : null
  const receiptText = formatReceipt(receipt)
  const previewReceiptText = formatReceipt(preview?.receipt)
  const unsupported = isThisKey && analysis.state === 'error' && analysis.statusCode === 422
  const authIssue =
    isThisKey &&
    analysis.state === 'error' &&
    (analysis.statusCode === 503 || /sign in|jira|bitbucket|connections/i.test(error))
  const manualPrompt = `Read ${key} in Jira. For a Bug use /sqa-regression ${key} draft. For a Story use the linked plan if available. Check existing coverage and draft only missing UI tests supported by requirements, description or comments. Note ambiguities without guessing. No Jira or Xray writes.${
    expectations.trim() ? ` Focus / expectations: ${expectations.trim()}` : ''
  }`

  const [activeMode, setActiveMode] = useState<AnalyzeMode | null>(null)
  useEffect(() => {
    if (!pending) setActiveMode(null)
  }, [pending])

  const run = (mode: AnalyzeMode) => {
    if (!key) return
    setActiveMode(mode)
    onAnalyze(key, {expectations, images: images.ids, model: selectedModel, mode, allowNoPlan: mode === 'draft',
      researchMode:mode === 'draft' ? researchMode : undefined})
  }

  return (
    <>
      {isThisKey && analysis.state === 'done' && <ImageStatus report={analysis.result?.images} />}
      <div className="analyze-key-row">
        <label className="analyze-key-field">
          Jira key or URL
          <input
            autoFocus={!initialKey}
            disabled={pending || previewLoading}
            placeholder="ACTMG2-5466"
            value={input}
            onChange={e => setInput(e.target.value)}
          />
        </label>
        {key && !unsupported && (
          <button
            className="outline preview-btn"
            disabled={pending || previewLoading}
            title="Fetch title, acceptance criteria, and links using fast model (cached locally)"
            onClick={() => void loadPreview()}
          >
            <RefreshCw className={previewLoading ? 'spin' : ''} />
            {previewLoading ? 'Loading…' : preview ? 'Refresh preview' : 'Preview ticket'}
          </button>
        )}
      </div>

      {input && !key && <p role="alert">Enter an ACTMG2 key or its Arthrex Jira link.</p>}
      <p className="ticket-hint">Previewing a ticket, planning and generating tests use Devin AI. Opening saved tests does not.</p>
      {previewError && <p role="alert">{previewError}</p>}

      {key && (preview || displayTitle) && !story && (
        <div className="ticket-card">
          <div className="ticket-card-head">
            {displayType && <IssueIcon type={displayType} />}
            <a className="num ticket-key-link" href={jira(key)} target="_blank" rel="noreferrer">
              {key} <ExternalLink />
            </a>
            {displayStatus && <span className="status-tag status-draft">{displayStatus}</span>}
            {isStory && (
              <span className={`ticket-meta-pill ${displayPlan ? 'ok' : 'warn'}`}>
                {displayPlan ? `Plan ${displayPlan}` : 'No Test Plan'}
              </span>
            )}
          </div>
          {displayTitle && <div className="ticket-card-title">{displayTitle}</div>}
          {preview?.description && <p className="ticket-card-desc">{preview.description}</p>}
          {preview && (
            <div className="ticket-card-section">
              <div className="ticket-section-label num">
                Acceptance criteria {preview.criteria?.length ? `(${preview.criteria.length})` : ''}
              </div>
              {preview.criteria?.length ? (
                <ol className="ticket-ac-list">
                  {preview.criteria.map((ac, i) => (
                    <li key={i}>{ac}</li>
                  ))}
                </ol>
              ) : (
                <div className="ac-missing">No acceptance criteria in Jira.</div>
              )}
            </div>
          )}
          {previewReceiptText && (
            <div className="ticket-preview-cost num" title="Jira preview cost (cached locally)">
              Jira preview · {previewReceiptText}
            </div>
          )}
        </div>
      )}

      {found.length > 0 && (
        <>
          <h3>Already in TestFlow</h3>
          {found.map(x => (
            <button className="item" key={x.id} onClick={() => go(x)}>
              <strong>{x.id}</strong>
              <span>{x.summary}</span>
            </button>
          ))}
        </>
      )}

      {outline && key ? (
        <div className="result-panel">
          <div className="row result-head">
            <h3>Proposed test plan outline ({outline.length})</h3>
            <CopyJiraButton text={formatOutlineMarkdown(key, outline, questions)} />
          </div>
          <ul className="outline-list">
            {outline.map((item, i) => (
              <li key={i} className="outline-item">
                <div className="row outline-item-head">
                  <span className={`cat-pill cat-${item.category.toLowerCase()}`}>{item.category}</span>
                  <strong>{item.title}</strong>
                  {item.criteria.length > 0 && (
                    <span className="ac-ref num">AC {item.criteria.map(n => n + 1).join(', ')}</span>
                  )}
                </div>
                <p>{item.intent}</p>
              </li>
            ))}
          </ul>
          {questions && questions.length > 0 && (
            <div className="ticket-card-section">
              <div className="ticket-section-label">Open questions</div>
              <ol className="ticket-ac-list">
                {questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ol>
            </div>
          )}
          <div className="row actions">
            <button className="primary" disabled={pending} onClick={() => run('draft')}>
              Generate with Devin AI
            </button>
            <button className="outline" disabled={pending} onClick={() => run('outline')}>
              Regenerate outline
            </button>
          </div>
          {(receiptText || receipt?.sessionId) && (
            <div className="row receipt-row num">
              {receiptText && <span className="run-receipt">{receiptText}</span>}
              <ContinueInCli sessionId={receipt?.sessionId} />
            </div>
          )}
        </div>
      ) : questions && key ? (
        <div className="result-panel">
          <div className="row result-head">
            <h3>PO clarification questions ({questions.length})</h3>
            <CopyJiraButton text={formatQuestionsMarkdown(key, questions)} />
          </div>
          <ol className="ticket-ac-list">
            {questions.map((q, i) => (
              <li key={i}>{q}</li>
            ))}
          </ol>
          <div className="row actions">
            <button className="primary" disabled={pending} onClick={() => run('draft')}>
              Generate with Devin AI
            </button>
          </div>
          {(receiptText || receipt?.sessionId) && (
            <div className="row receipt-row num">
              {receiptText && <span className="run-receipt">{receiptText}</span>}
              <ContinueInCli sessionId={receipt?.sessionId} />
            </div>
          )}
        </div>
      ) : story && key ? (
        <>
          <StoryPreview
            ticketKey={key}
            story={story}
            busy={pending}
            onAction={run}
          />
          {(receiptText || receipt?.sessionId) && (
            <div className="row receipt-row num">
              {receiptText && <span className="run-receipt">{receiptText}</span>}
              <ContinueInCli sessionId={receipt?.sessionId} />
            </div>
          )}
        </>
      ) : existingKeys.length > 0 ? (
        <>
          <p>
            Found {existingKeys.length} existing Jira {existingKeys.length === 1 ? 'test' : 'tests'}. No draft created.
          </p>
          <div className="jira-key-links num">
            {existingKeys.map(k => (
              <a key={k} className="jira-key-chip" href={jira(k)} target="_blank" rel="noreferrer">
                {k}
                <ExternalLink />
              </a>
            ))}
          </div>
          {(receiptText || receipt?.sessionId) && (
            <div className="row receipt-row num">
              {receiptText && <span className="run-receipt">{receiptText}</span>}
              <ContinueInCli sessionId={receipt?.sessionId} />
            </div>
          )}
        </>
      ) : (
        !found.length && (
          <>
            {key && knownTestCount > 0 && !pending && (
              <div className="existing-warn" role="status">
                <strong>
                  {knownTestCount} Jira {knownTestCount === 1 ? 'test' : 'tests'} already linked to {key}
                </strong>
                <p>Linked tests may not cover every requirement. Review them before generating drafts.</p>
                <div className="jira-key-links num">
                  {knownTestKeys.map(k => (
                    <a key={k} className="jira-key-chip" href={jira(k)} target="_blank" rel="noreferrer">
                      {k}
                      <ExternalLink />
                    </a>
                  ))}
                  <a className="jira-key-chip" href={jira(key)} target="_blank" rel="noreferrer">
                    Open {key}
                    <ExternalLink />
                  </a>
                </div>
              </div>
            )}

            {key && !unsupported && (
              <div className="analyze-controls">
                <label className="model-field">
                  Model
                  <select
                    aria-label="Model"
                    disabled={pending}
                    value={selectedModel}
                    onChange={e => onSelectModel(e.target.value)}
                  >
                    <option value="">Devin default</option>
                    {models.map(m => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.costTier ? ` · ${m.costTier}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <ImageField images={images} disabled={pending}>
                  <label className="expect-field">
                    Notes (optional)
                    <textarea
                      rows={5}
                      maxLength={2000}
                      disabled={pending}
                      placeholder="Scope, exclusions, or edge cases"
                      value={expectations}
                      onChange={e => setExpectations(e.target.value)}
                    />
                  </label>
                </ImageField>
              </div>
            )}

            {key && !unsupported && <ResearchModes mode={researchMode} change={setResearchMode} disabled={pending} drafting/>}
            {pending && (
              <p role="status" className="analyze-status-line">
                Running {analysis.key}… Stop anytime or continue in the background.
              </p>
            )}
            {cancelled && (
              <p role="status" className="analyze-status-line">
                Stopped {analysis.key}.
              </p>
            )}

            <div className="row actions">
              <button className="primary" disabled={!key || pending || unsupported || previewLoading || images.uploading} onClick={() => run('draft')}>
                {pending && activeMode === 'draft' ? 'Generating…' : 'Generate with Devin AI'}
              </button>
              {isStory && !displayPlan && (
                <button className="outline" disabled={pending || unsupported || previewLoading || images.uploading} onClick={() => run('outline')}>
                  {pending && activeMode === 'outline' ? 'Running…' : 'Propose test plan'}
                </button>
              )}
              {pending && (
                <button className="danger-btn" disabled={stopping} onClick={onStop}>
                  <Square />
                  {stopping ? 'Stopping…' : 'Stop'}
                </button>
              )}
              {pending && onContinueBackground && (
                <button className="outline" onClick={onContinueBackground}>
                  Continue in background
                </button>
              )}
              {authIssue && (
                <button className="outline" onClick={onOpenConnections}>
                  Open Connections
                </button>
              )}
            </div>
            {error && <p role="alert">{error}</p>}
            {(receiptText || receipt?.sessionId) && !pending && (
              <div className="row receipt-row num">
                {receiptText && <span className="run-receipt">{receiptText}</span>}
                <ContinueInCli sessionId={receipt?.sessionId} />
              </div>
            )}
            {key && !pending && !unsupported && (
              <details key={key} open={!!error}>
                <summary>Run manually in Devin</summary>
                <Command text={manualPrompt} />
              </details>
            )}
          </>
        )
      )}
    </>
  )
}

function Steps({
  filters, compact, onCompact,
  test,
  update,
  focus,
  onFocusCriterion,
  fieldErrors = {},
}: {
  filters: boolean
  compact: boolean
  onCompact: (value: boolean) => void
  test: Test
  update?: (v: Partial<Test>) => void
  focus: number | null
  onFocusCriterion?: (id: number) => void
  fieldErrors?: FieldErrors
}) {
  const [term, setTerm] = useState('')
  const [kind, setKind] = useState('all')
  const needle = term.trim().toLowerCase()
  const visible = test.steps.map((step, i) => {
    const mapped = !!test.stepCriteria?.[i+1]?.length
    const matches = kind === 'all' || (kind === 'data' ? !!step[1].trim() : kind === 'mapped' ? mapped : !mapped)
    return matches && step.some(value => value.toLowerCase().includes(needle))
  })
  const shown = visible.filter(Boolean).length
  function mutateRows(transform: (rows: {step: [string, string, string]; id: string; ref?: string; ids?: number[]}[]) => void) {
    const rows = test.steps.map((step, i) => ({
      step,
      id: test.stepIds?.[i] ?? crypto.randomUUID(),
      ref: test.controls?.[i + 1],
      ids: test.stepCriteria?.[i + 1],
    }))
    transform(rows)
    const controls: Record<string, string> = {}
    rows.forEach(({ref}, i) => {
      if (ref) controls[i + 1] = ref
    })
    const stepCriteria: Record<string, number[]> = {}
    rows.forEach(({ids}, i) => {
      if (ids?.length) stepCriteria[i + 1] = ids
    })
    update?.({steps: rows.map(r => r.step), stepIds: rows.map(r => r.id), controls, stepCriteria})
  }

  function move(from: number, to: number | null) {
    mutateRows(rows => {
      const [item] = rows.splice(from, 1)
      if (to !== null) rows.splice(to, 0, item)
    })
  }

  function insertBelow(index: number) {
    mutateRows(rows => {
      rows.splice(index + 1, 0, {step: ['', '', ''], id: crypto.randomUUID()})
    })
  }

  return (
    <>
      {filters && <div className="row step-filters">
        <input type="search" aria-label="Search steps" placeholder="Search actions, data, results" value={term}
          onChange={e => setTerm(e.target.value)} />
        <select aria-label="Show steps" value={kind} onChange={e => setKind(e.target.value)}>
          <option value="all">All steps</option><option value="mapped">Mapped to criteria</option>
          <option value="unmapped">No criteria mapped</option><option value="data">With step data</option>
        </select>
        <label className="check"><input type="checkbox" checked={compact} onChange={e => onCompact(e.target.checked)} />Compact</label>
        <span role="status">{shown} of {test.steps.length}</span>
        {(term || kind !== 'all') && <button onClick={() => {setTerm(''); setKind('all')}}>Reset</button>}
      </div>}
      {!shown && <p className="no-rows">No matching steps. Clear the search or change the filter.</p>}
      <table aria-label="Test steps" className={update ? 'editing' : 'reading'}>
        <thead>
          <tr>
            <th className="num">#</th>
            {columns.map((c, j) => (j !== 1 || update ? <th key={c}>{c}</th> : null))}
            {update && <th><span className="sr-only">Actions</span></th>}
          </tr>
        </thead>
        <tbody>
          {test.steps.map((step, i) => {
            if (!visible[i]) return null
            const linkedIds = test.stepCriteria?.[i + 1] ?? []
            const related = focus !== null && linkedIds.includes(focus)
            return (
              <tr key={test.stepIds?.[i] ?? i} id={`step-${i + 1}`} className={related ? 'related' : ''}>
                <td className="number num"><span>{String(i + 1).padStart(2, '0')}</span></td>
                {step.map((value, j) => {
                  if (!update && j === 1) return null
                  const err = fieldErrors[`steps.${i}.${j}`]
                  return (
                    <td key={j} data-label={columns[j]}>
                      {update ? (
                        <>
                          <AutoTextarea
                            aria-label={`${columns[j]} ${i + 1}`}
                            aria-invalid={!!err}
                            className={err ? 'invalid' : ''}
                            value={value}
                            minRows={2}
                            onChange={e => {
                              const steps = structuredClone(test.steps)
                              steps[i][j] = e.target.value
                              const controls = {...test.controls}
                              if (j === 0) delete controls[i + 1]
                              update({steps, controls})
                            }}
                          />
                          {err && <span className="field-err">{err}</span>}
                          {j === 2 && test.mapped.length > 0 && (
                            <div className="step-ac-row">
                              {test.mapped.map(id => {
                                const ids = test.stepCriteria?.[i + 1] ?? []
                                return (
                                  <label className="step-link" key={id} title={test.context.criteria[id]}>
                                    <input
                                      type="checkbox"
                                      checked={ids.includes(id)}
                                      onChange={e =>
                                        update({
                                          stepCriteria: {
                                            ...test.stepCriteria,
                                            [i + 1]: e.target.checked
                                              ? [...ids, id]
                                              : ids.filter(n => n !== id),
                                          },
                                        })
                                      }
                                    />{' '}
                                    AC {id + 1}
                                  </label>
                                )
                              })}
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          {value}
                          {j === 0 && step[1] && (
                            <div className="data">
                              <b>Data</b> {step[1]}
                            </div>
                          )}
                          {j === 2 && linkedIds.length > 0 && (
                            <div className="step-tags num">
                              {linkedIds.map(id => (
                                <button
                                  key={id}
                                  className={`ac-tag ${focus === id ? 'active' : ''}`}
                                  title={test.context.criteria[id]}
                                  onClick={() => onFocusCriterion?.(id)}
                                >
                                  AC {id + 1}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </td>
                  )
                })}
                {update && (
                  <td>
                    <Menu label={`Step ${i + 1} actions`}>
                      <button disabled={!i} onClick={() => move(i, i - 1)}><ArrowUp />Move up</button>
                      <button disabled={i === test.steps.length - 1} onClick={() => move(i, i + 1)}><ArrowDown />Move down</button>
                      <button onClick={() => insertBelow(i)}><Plus />Insert step below</button>
                      <button disabled={test.steps.length === 1} onClick={() => move(i, null)}><Trash2 />Remove step</button>
                    </Menu>
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      {update && (
        <button className="outline add" onClick={() => update({steps: [...test.steps, ['', '', '']]})}>
          <Plus />
          Add step
        </button>
      )}
    </>
  )
}

function BddView({test}: {test: Test}) {
  return (
    <div className="content bdd-view">
      <h2>{test.scenario}</h2>
      <div className="bdd-list">
        {test.bdd.map((line, i) => {
          const space = line.indexOf(' ')
          const kw = space > 0 ? line.slice(0, space) : line
          const rest = space > 0 ? line.slice(space + 1) : ''
          return (
            <div className="bdd-line" key={i}>
              <span className={`bdd-kw kw-${kw.toLowerCase()}`}>{kw}</span>
              <span className="bdd-text">{rest}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// In-app transitions already update React state. Only browser navigation should
// resolve a hash against the current case list, which may still be saving.
function pushRoute(target: string) {
  if (target !== location.hash.slice(1)) history.pushState(null, '', `${location.pathname}${location.search}${target ? `#${target}` : ''}`)
}

function App() {
  const [all, setAll] = useState<Test[]>([])
  const [discarded, setDiscarded] = useState<Test[]>([])
  const [startInSuite, setStartInSuite] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [key, select] = useState('')
  const [browsing, browse] = useState('')
  const [publishing, setPublishing] = useState<{ticket: string; only?: string; autoCheck?: boolean}>()
  const activeRoute = useRef('')
  const route = publishing ? publishHash(publishing.ticket, publishing.only) : browsing || key
  activeRoute.current = route
  const sprintPosition = useRef({key: '', y: 0})
  const article = useRef<HTMLElement>(null)
  const [draft, edit] = useState<Test | null>(null)
  const [conflict, setConflict] = useState<Test>()
  const [metadata, setMetadata] = useState<TicketPreview>()
  const [repairRows, setRepairs] = useState<NonNullable<AnalysisResult['repairs']>>([])
  const repairs = useMemo(() => {
    const saved = new Set(all.map(keyOf))
    return repairRows.filter(row => !saved.has(keyOf(row)))
  }, [repairRows, all])
  const repairVersion = useRef(0)
  const mergeRepairs = useCallback((incoming: NonNullable<AnalysisResult['repairs']>) => {
    repairVersion.current++
    setRepairs(rows => [...rows.filter(row => !incoming.some(item => keyOf(item) === keyOf(row))), ...incoming])
  }, [])
  const refreshRepairs = useCallback(async () => {
    const version = ++repairVersion.current
    try {
      const response = await fetch('/api/repairs')
      if (!response.ok) return
      const rows = await response.json()
      if (version === repairVersion.current && Array.isArray(rows)) setRepairs(rows)
    } catch { /* Keep the last confirmed list while offline. */ }
  }, [])
  useEffect(() => {
    if (!draft?.bug) return
    const controller = new AbortController()
    fetch(`/api/ticket/${draft.bug}`, {signal: controller.signal}).then(r => r.json())
      .then(data => {if (data.cached) setMetadata(data)}).catch(() => {})
    return () => controller.abort()
  }, [draft?.bug])
  const [editBase, setEditBase] = useState<Test | null>(null)
  const [isNewDraft, setIsNewDraft] = useState(false)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [tab, setTab] = useState<Tab>('Test Steps')
  const [stepTools, setStepTools] = useState(false)
  const [compact, setCompact] = useState(false)
  const [modal, show] = useState('')
  const [batchTicket, setBatchTicket] = useState('')
  const [batchIds, setBatchIds] = useState<string[]>([])
  const [viewBatch, setViewBatch] = useState(false)
  const [batchSeed, setBatchSeed] = useState<ProposalRequest>()
  const [retrySeed, setRetrySeed] = useState<SavedRun>()
  const [archive, setArchive] = useState<SavedRun>()
  function openBatch(ticket: string, ids: string[], preview = false, seed?: ProposalRequest) {
    setBatchSeed(seed)
    setArchive(undefined)
    setBatchTicket(ticket)
    setBatchIds(ids)
    setViewBatch(preview)
    show('Refine tests')
  }
  function openSavedRun(row: SavedRun, resume: boolean) {
    const ids = (resume && row.preview?.unfinished) || Object.keys(row.request.targets)
    if (analysis.state === 'running' || !ids.every(id => all.some(c => c.bug === row.ticket && c.id === id))) {
      show('')
      fail('Wait for the active run or reload the selected tests before reopening this request.')
      return
    }
    openBatch(row.ticket, ids, !resume, resume ? row.request : undefined)
    if (!resume) setArchive(row)
  }
  const [collapsed, setCollapsed] = useState(true)
  const [analyzeSeed, setAnalyzeSeed] = useState('')
  const [analyzeSeedTitle, setAnalyzeSeedTitle] = useState('')
  const [analyzeSeedExpectations, setAnalyzeSeedExpectations] = useState(DEFAULT_INSTRUCTIONS)
  const [analyzeSeedImages, setAnalyzeSeedImages] = useState<string[]>([])
  const [query, search] = useState('')
  const [message, notify] = useState('')
  const [noticeTone, setNoticeTone] = useState<'info' | 'success'>('info')
  const [busy, setBusy] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [error, fail] = useState('')
  const [expanded, expand] = useState(false)
  const [panel, setPanel] = useState<'' | 'refine' | 'history'>('')
  const [criterion, focus] = useState<number | null>(null)
  const [filter, filterBy] = useState<number | null>(null)
  const [conn, setConn] = useState<ConnectionSettings | undefined>(undefined)
  const [sprint, setSprint] = useState<SprintData>(EMPTY_SPRINT)
  const [sprintRefreshing, setSprintRefreshing] = useState(false)
  const [sprintError, setSprintError] = useState('')
  const [models, setModels] = useState<ModelOption[]>([])
  const [selectedModel, setSelectedModel] = useState(() => {
    try {
      return localStorage.getItem('testflow.model') ?? ''
    } catch {
      return ''
    }
  })
  const [analysis, setAnalysis] = useState<AnalysisStatus>(IDLE_ANALYSIS)
  const [nowMs, setNowMs] = useState(Date.now())

  const updateModel = useCallback((m: string) => {
    setSelectedModel(m)
    try {
      localStorage.setItem('testflow.model', m)
    } catch {
      /* ignore */
    }
  }, [])

  const lastExpectations = useRef('')
  const lastImages = useRef<string[]>([])
  const draftRef = useRef<Test | null>(null)
  draftRef.current = draft
  const editingRef = useRef(false)
  const dirtyRef = useRef(false)
  const isNewRef = useRef(false)
  const [pendingNav, setPendingNav] = useState<string>()
  const modalRef = useRef('')
  modalRef.current = modal

  const dirty = useMemo(() => {
    if (!draft || !editBase) return false
    return JSON.stringify(draft) !== JSON.stringify(editBase)
  }, [draft, editBase])
  dirtyRef.current = dirty
  isNewRef.current = isNewDraft

  const loadCases = useCallback(async (initial = false) => {
    const r = await fetch('/api/cases')
    const {items, skipped, discarded = []}: {items: Test[]; skipped: string[]; discarded?: Test[]} = await r.json()
    setAll(items)
    setDiscarded(discarded)
    if (initial) {
      const {ticket, item: chosen, publish} = readRoute(location.hash.slice(1), items)
      browse(ticket)
      setPublishing(publish)
      if (chosen) {
        select(keyOf(chosen))
        setTab(defaultTabFor(chosen))
      }
      if (skipped.length) {
        setNoticeTone('info')
        notify(`Skipped invalid files: ${skipped.join(', ')}`)
      }
      setLoaded(true)
    }
    return items
  }, [])

  const refreshSprint = useCallback(async () => {
    setSprintRefreshing(true)
    setSprintError('')
    try {
      const r = await fetch('/api/sprint/refresh', {method: 'POST'})
      const data = await r.json()
      if (!r.ok) {
        setSprintError(data.detail || 'Could not load active sprint from Jira.')
        return
      }
      setSprint(data)
    } catch {
      setSprintError('Could not reach TestFlow while refreshing the sprint.')
    } finally {
      setSprintRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void refreshRepairs()
    window.addEventListener('focus', refreshRepairs)
    void loadCases(true).catch(() => {
      fail('Unable to load the local workspace. Check the TestFlow server.')
      setLoaded(true)
    })
    fetch('/api/connections')
      .then(r => (r.ok ? r.json() : undefined))
      .then(data => {
        if (data) setConn(data)
      })
      .catch(() => {})
    fetch('/api/models')
      .then(r => (r.ok ? r.json() : {items: []}))
      .then((data: {items?: ModelOption[]}) => {
        if (data?.items) setModels(data.items)
      })
      .catch(() => {})
    fetch('/api/analyze/status')
      .then(r => (r.ok ? r.json() : IDLE_ANALYSIS))
      .then((st: AnalysisStatus) => {
        if (st && st.state !== 'idle') setAnalysis(st)
      })
      .catch(() => {})
    return () => window.removeEventListener('focus', refreshRepairs)
  }, [loadCases, refreshRepairs])

  // Read only the local snapshot. The server owns post-publish work even if this tab closes.
  useEffect(() => {
    if (sprintRefreshing) return
    let disposed = false
    let timer: number | undefined
    async function readCache() {
      let delay = 15000
      try {
        const response = await fetch('/api/sprint')
        if (response.ok && !disposed) {
          const data: SprintData = await response.json()
          if (disposed) return
          setSprint(data)
          if (data.refreshing) delay = 3000
        }
      } catch { /* Keep the last snapshot on transient local failures. */ }
      if (!disposed && (!route || delay === 3000)) timer = window.setTimeout(readCache, delay)
    }
    void readCache()
    return () => {disposed = true; window.clearTimeout(timer)}
  }, [route, sprintRefreshing])

  useEffect(() => {
    if (analysis.state !== 'running') return
    const clock = setInterval(() => setNowMs(Date.now()), 1000)
    let disposed = false
    const poll = setInterval(async () => {
      try {
        const r = await fetch('/api/analyze/status')
        if (!r.ok) return
        const st: AnalysisStatus = await r.json()
        if (disposed || st.key !== analysis.key || (analysis.runId && st.runId !== analysis.runId)) return
        setAnalysis(st)
        if (st.state === 'done' && st.result?.repairs?.length) void refreshRepairs()
        if (st.state === 'done' && st.result?.items?.length) {
          await loadCases(false)
        }
      } catch {
        /* ignore transient poll error */
      }
    }, 2500)
    return () => {
      disposed = true
      clearInterval(clock)
      clearInterval(poll)
    }
  }, [analysis.state, analysis.key, analysis.runId, loadCases, refreshRepairs])

  useEffect(() => {
    if (!draft || (!dirty && !isNewDraft)) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [draft, dirty, isNewDraft])

  const current = all.find(t => keyOf(t) === key)
  const t = draft ?? current

  const openDraftBatch = useCallback((incoming: Test[], openNow = true) => {
    const batch = incoming.filter(x => !discarded.some(y => keyOf(y) === keyOf(x)))
    if (!batch.length) return
    setAll(items => [...items, ...batch.filter(x => !items.some(y => keyOf(y) === keyOf(x)))])
    if (openNow && !draftRef.current) {
      const first = batch[0]
      browse(first.bug)
      pushRoute(first.bug)
      select('')
      setStartInSuite(true)
      setPublishing(undefined)
      expand(false)
      focus(null)
      show('')
      search('')
      fail('')
      notify('')
      window.scrollTo(0, 0)
    }
  }, [discarded])

  useEffect(() => {
    if (!message || noticeTone !== 'success') return
    const timer = window.setTimeout(() => notify(''), 5000)
    return () => window.clearTimeout(timer)
  }, [message, noticeTone])

  const clearAnalysis = useCallback(async () => {
    try {
      await fetch('/api/analyze/clear', {method: 'POST'})
    } catch {
      /* ignore */
    }
    setAnalysis(IDLE_ANALYSIS)
  }, [])

  const openAnalyze = useCallback((ticketKey = '', title = '', expectations = DEFAULT_INSTRUCTIONS, images: string[] = []) => {
    setAnalyzeSeed(ticketKey)
    setAnalyzeSeedTitle(title)
    setAnalyzeSeedExpectations(expectations)
    setAnalyzeSeedImages(images)
    show('Analyze ticket')
  }, [])

  const stopAnalysis = useCallback(async () => {
    setStopping(true)
    try {
      const r = await fetch('/api/analyze/cancel', {method: 'POST'})
      if (r.ok) {
        const st: AnalysisStatus = await r.json()
        setAnalysis(st)
      }
    } catch {
      /* polling will reconcile */
    } finally {
      setStopping(false)
    }
  }, [])

  const startAnalysis = useCallback(
    async (targetKey: string, opts: AnalyzeOptions = {}) => {
      const mode: AnalyzeMode = opts.mode ?? 'draft'
      if (mode === 'draft') {
        const existingLocal = all.filter(x => x.bug === targetKey)
        if (existingLocal.length) {
          browse('')
          pushRoute(keyOf(existingLocal[0]))
          select(keyOf(existingLocal[0]))
          setPublishing(undefined)
          show('')
          return
        }
      }
      if (analysis.state === 'running') return
      const startedFrom = activeRoute.current
      const startedInDialog = modalRef.current === 'Analyze ticket'
      const cleanExpectations = (opts.expectations ?? '').trim()
      const cleanModel = (opts.model ?? selectedModel).trim()
      const allowNoPlan = !!opts.allowNoPlan
      lastExpectations.current = cleanExpectations
      lastImages.current = opts.images ?? []
      const startedAt = Date.now() / 1000
      setNowMs(Date.now())
      setAnalysis({
        state: 'running',
        key: targetKey,
        startedAt,
        finishedAt: null,
        result: null,
        error: '',
        statusCode: null,
        receipt: null,
      })
      try {
        const body: Record<string, unknown> = {}
        if (opts.proposal) Object.assign(body, opts.proposal)
        if (opts.researchMode) body.researchMode = opts.researchMode
        if (opts.images?.length) body.images = opts.images
        // The default describes test steps, so plans and questions only get the tester's own text.
        const notes = mode === 'outline' || mode === 'questions'
          ? cleanExpectations.replace(DEFAULT_INSTRUCTIONS, '').trim() : cleanExpectations
        if (notes) body.expectations = notes
        if (cleanModel) body.model = cleanModel
        if (mode !== 'draft') body.mode = mode
        if (allowNoPlan) body.allowNoPlan = true
        const hasBody = Object.keys(body).length > 0
        const r = await fetch(`/api/analyze/${targetKey}`, {
          method: 'POST',
          ...(hasBody
            ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}
            : {}),
        })
        const result = await r.json()
        if (r.status === 499) {
          setAnalysis(prev => ({
            ...prev,
            state: 'cancelled',
            key: targetKey,
            finishedAt: Date.now() / 1000,
            error: result.detail || 'Analysis stopped.',
            statusCode: 499,
          }))
          return
        }
        if (!r.ok) {
          let latestReceipt = null
          let runId
          try {
            const stRes = await fetch('/api/analyze/status')
            if (stRes.ok) {
              const state = await stRes.json()
              if (state.key === targetKey) {
                latestReceipt = state.receipt ?? null
                runId = state.runId
              }
            }
          } catch {
            /* optional */
          }
          setAnalysis({
            state: 'error',
            key: targetKey,
            startedAt,
            finishedAt: Date.now() / 1000,
            result: null,
            error: typeof result.detail === 'string' && result.detail ? result.detail : 'Check the ticket and try again.',
            statusCode: r.status,
            runId,
            receipt: latestReceipt,
          })
          return
        }
        const donePayload: AnalysisResult = result
        if (donePayload.repairs?.length) {
          mergeRepairs(donePayload.repairs)
          if (!donePayload.items?.length && startedInDialog && modalRef.current === 'Analyze ticket'
            && startedFrom === activeRoute.current) show('')
        }
        const receipt = donePayload.receipt ?? null
        setAnalysis({
          state: 'done',
          key: targetKey,
          startedAt,
          finishedAt: Date.now() / 1000,
          result: donePayload,
          runId: donePayload.runId,
          error: '',
          statusCode: 200,
          receipt,
        })
        if (donePayload.items?.length) {
          const autoOpen = !draftRef.current && startedFrom === activeRoute.current &&
            modalRef.current === (startedInDialog ? 'Analyze ticket' : '')
          openDraftBatch(donePayload.items, autoOpen)
          if (autoOpen && !receipt && !donePayload.repairs?.length && !donePayload.images) {
            setNoticeTone('success')
            notify(donePayload.items.length === 1 ? '1 draft saved.' : `${donePayload.items.length} drafts saved.`)
            void clearAnalysis()
          }
        }
      } catch {
        const status = await fetch('/api/analyze/status').then(r => r.ok ? r.json() : null).catch(() => null)
        if (status?.key === targetKey && status.startedAt >= startedAt - 1) {
          setAnalysis(status)
          if (status.result?.items?.length) await loadCases(false)
          return
        }
        setAnalysis({
          state: 'error',
          key: targetKey,
          startedAt,
          finishedAt: Date.now() / 1000,
          result: null,
          error: 'Could not reach TestFlow. Check the local server and reload.',
          statusCode: 0,
          receipt: null,
        })
      }
    },
    [all, analysis.state, selectedModel, openDraftBatch, clearAnalysis, mergeRepairs]
  )

  const go = useCallback(
    (x: Test, id: number | null = null, opts?: {tab?: Tab}) => {
      browse('')
      expand(false)
      focus(id)
      pushRoute(keyOf(x))
      select(keyOf(x))
      show('')
      search('')
      editingRef.current = false
      edit(null)
      setEditBase(null)
      setIsNewDraft(false)
      setConfirmDiscard(false)
      setFieldErrors({})
      fail('')
      notify('')
      if (id !== null) setTab('Test Steps')
      else if (opts?.tab) setTab(opts.tab)
      setPublishing(undefined)
      if (id !== null) {
        const first = matchingSteps(x, id)[0]
        if (first) requestAnimationFrame(() => document.getElementById(`step-${first}`)?.scrollIntoView({block: 'center'}))
      }
    },
    []
  )

  const applyRoute = useCallback((target: string) => {
    const {ticket, item, publish} = readRoute(target, all)
    if (item) {
      go(item, null, {tab: defaultTabFor(item)})
      return
    }
    fail('')
    setPublishing(publish)
    browse(ticket)
    select('')
    setStartInSuite(false)
    show('')
    search('')
    if (!ticket && target) history.replaceState(null, '', location.pathname + location.search)
  }, [all, go])

  const discardEdit = useCallback(() => {
    editingRef.current = false
    edit(null)
    setEditBase(null)
    setIsNewDraft(false)
    setConfirmDiscard(false)
    setFieldErrors({})
    fail('')
    if (pendingNav !== undefined) {
      pushRoute(pendingNav)
      applyRoute(pendingNav)
      setPendingNav(undefined)
    }
  }, [pendingNav, applyRoute])

  useEffect(() => {
    const restoreRoute = () => {
      const target = location.hash.slice(1)
      if (target === activeRoute.current) return
      if (editingRef.current) {
        if (dirtyRef.current || isNewRef.current) {
          history.replaceState(null, '', `#${activeRoute.current}`)
          setPendingNav(target)
          setConfirmDiscard(true)
          return
        }
        discardEdit()
      }
      applyRoute(target)
    }
    window.addEventListener('hashchange', restoreRoute)
    return () => window.removeEventListener('hashchange', restoreRoute)
  }, [applyRoute, discardEdit])
  const startEdit = useCallback(
    (source: Test, isNew = false) => {
      const clone = structuredClone(source)
      if (isNew && !clone.component?.trim()) clone.component = DEFAULT_COMPONENT
      setConflict(undefined)
      editingRef.current = true
      edit(clone)
      setEditBase(structuredClone(source))
      setIsNewDraft(isNew)
      setConfirmDiscard(false)
      setFieldErrors({})
      fail('')
      notify('')
    },
    []
  )



  const requestDiscard = useCallback(() => {
    if (!dirty && !isNewDraft) {
      discardEdit()
    } else {
      setConfirmDiscard(true)
    }
  }, [dirty, isNewDraft, discardEdit])

  const save = useCallback(
    async (value: Test, opts?: {notice?: string; exitEdit?: boolean; advance?: Test}) => {
      const clientErrors = validateDraft(value)
      if (Object.keys(clientErrors).length > 0 && opts?.exitEdit !== false) {
        setFieldErrors(clientErrors)
        const tabCounts = errorsByTab(clientErrors)
        if (!tabCounts[tab]) {
          const firstErrTab = TABS.find(name => tabCounts[name])
          if (firstErrTab) setTab(firstErrTab)
        }
        fail('Fix the highlighted fields before saving.')
        return
      }
      setBusy(true)
      fail('')
      setFieldErrors({})
      try {
        const headers: Record<string, string> = {'Content-Type': 'application/json'}
        if (isNewDraft) headers['If-None-Match'] = '*'
        else if (value.revision) headers['If-Match'] = value.revision
        if (value.sourceRevision) headers['X-Source-Revision'] = value.sourceRevision
        if (repairs.some(x => keyOf(x) === keyOf(value))) headers['X-Repair'] = 'true'
        const r = await fetch('/api/cases', {
          method: 'POST',
          headers,
          body: JSON.stringify(value),
        })
        const data = await r.json()
        if (!r.ok) {
          if (r.status === 409 && !isNewDraft) {
            const latest = await loadCases()
            setConflict(latest.find(x => keyOf(x) === keyOf(value)))
          }
          if (typeof data.detail === 'string') throw Error(data.detail)
          const mapped = mapServerErrors(data.detail)
          setFieldErrors(mapped)
          const tabCounts = errorsByTab(mapped)
          if (!tabCounts[tab]) {
            const firstErrTab = TABS.find(name => tabCounts[name])
            if (firstErrTab) setTab(firstErrTab)
          }
          const detail = data.detail?.[0]
          const cleanMsg = detail?.msg ? String(detail.msg).replace(/^Value error,\s*/i, '') : 'Check the draft fields.'
          throw Error(detail?.loc ? `${detail.loc.slice(1).join(' ')}: ${cleanMsg}` : cleanMsg)
        }
        setAll(items => items.some(x => keyOf(x) === keyOf(data))
          ? items.map(x => keyOf(x) === keyOf(data) ? data : x) : [...items, data])
        setPendingNav(undefined)
        setPublishing(undefined)
        repairVersion.current++
        setRepairs(rows => rows.filter(x => keyOf(x) !== keyOf(data)))
        if (opts?.advance) {
          go(opts.advance, null, {tab: 'Test Steps'})
          return
        }
        if (!browsing || isNewDraft) {
          browse('')
          pushRoute(keyOf(data))
          select(keyOf(data))
        }
        editingRef.current = false
        edit(null)
        setEditBase(null)
        setIsNewDraft(false)
        setConfirmDiscard(false)
        setFieldErrors({})
        show('')
        setNoticeTone('success')
        notify(opts?.notice ?? 'Saved locally.')
        if (data.review === 'Reviewed') requestAnimationFrame(() => {
          document.querySelector<HTMLButtonElement>('.title-actions .primary')?.focus()
        })
      } catch (err) {
        fail(err instanceof Error ? err.message : String(err))
      } finally {
        setBusy(false)
      }
    },
    [tab, isNewDraft, loadCases, repairs, go, browsing]
  )

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !draftRef.current && !modalRef.current) {
        e.preventDefault()
        show('Find tickets and tests')
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (modalRef.current === 'Context Explorer') {
          e.preventDefault()
          return
        }
        if (draftRef.current) {
          e.preventDefault()
          void save(draftRef.current)
        }
        return
      }
      if (e.key === 'Escape' && draftRef.current && !modalRef.current && !document.querySelector('.menu:popover-open')) {
        e.preventDefault()
        requestDiscard()
        return
      }
      if (
        e.key.toLowerCase() === 'e' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !draftRef.current &&
        !modalRef.current &&
        current && !browsing
      ) {
        const tag = (e.target as HTMLElement | null)?.tagName
        if (tag && ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(tag)) return
        e.preventDefault()
        startEdit(current, false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [save, requestDiscard, startEdit, current, browsing])

  function navigate(target: string) {
    if (draft && (dirty || isNewDraft)) {
      setPendingNav(target)
      setConfirmDiscard(true)
      return
    }
    if (draft) discardEdit()
    pushRoute(target)
    applyRoute(target)
  }

  function openPublish(ticket: string, only?: string, autoCheck = true) {
    navigate(publishHash(ticket, only))
    if (autoCheck) setPublishing({ticket, only, autoCheck})
  }

  function openTicket(ticket: string, suite = false) {
    navigate(ticket)
    setStartInSuite(suite)
  }

  useEffect(() => {
    if (!loaded) return
    setPanel('')
    setCollapsed(true)
    setStepTools(false)
    if (route) {
      window.scrollTo(0, 0)
      article.current?.focus({preventScroll: true})
    } else {
      const {key, y} = sprintPosition.current
      window.scrollTo(0, y)
      const row = document.querySelector<HTMLButtonElement>(`[data-ticket="${CSS.escape(key)}"]`)
      const target = row ?? document.querySelector<HTMLElement>('.sprint-head h1')
      if (key) target?.focus({preventScroll: true})
    }
  }, [route, loaded])

  const c = t?.context
  const tests = all.filter(x => x.bug === t?.bug)
  const activeTicket = browsing || t?.bug || ''
  const workspace = useWorkingBatch(activeTicket, all)
  const activity = useReadiness(publishing ? '' : activeTicket, all, refreshCases)
  const state = (item: Test) => readiness(item, activity.previews)
  const scope = workspace.reviewing.length ? workspace.reviewing : workspace.selected
  const navigation = scope.length && current ? (scope.includes(current) ? scope : [current]) : tests
  const caseIndex = Math.max(0, navigation.findIndex(x => keyOf(x) === key))
  const {drafts, next} = reviewQueue(navigation, current)
  const readyIds = navigation.filter(x => state(x).ready).map(x => x.id)
  const ready = readyIds.length
  const linked = (i: number) => tests.filter(x => x.mapped.includes(i) && x.context.criteria[i] === c?.criteria[i])
  const covered = c?.criteria.filter((_, i) => linked(i).length).length
  const fullCoverage = c && c.criteria.length > 0 && covered === c.criteria.length

  const update = (v: Partial<Test>) => {
    if (!t) return
    const next = {...t, ...v, review: 'Draft'}
    edit(next)
    setConfirmDiscard(false)
    if (Object.keys(fieldErrors).length) {
      setFieldErrors(validateDraft(next))
    }
  }

  async function refreshCases() {
    try {
      const r = await fetch('/api/cases')
      if (!r.ok) throw Error()
      const data = await r.json()
      setAll(data.items)
      setDiscarded(data.discarded ?? [])
    } catch {
      fail('Could not refresh saved tests. Reload to see the latest Jira links.')
    }
  }

  async function changeVisibility(items: Test[], restore: boolean) {
    const [item] = items
    const multiple = items.length > 1
    const path = multiple ? `${item.bug}/discard` : `${keyOf(item)}/${restore ? 'restore' : 'discard'}`
    const response = await fetch(`/api/cases/${path}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(multiple ? Object.fromEntries(items.map(c => [c.id,c.revision])) : {revision:item.revision}),
    })
    const result = await response.json()
    if (!response.ok) throw Error(typeof result.detail === 'string' ? result.detail : 'Reload to check which tests changed.')
    setAll(result.items)
    setDiscarded(result.discarded ?? [])
  }

  function add(context: Test['context'], source?: Test, duplicate = false) {
    const n = 1 + Math.max(0, ...[...all, ...discarded, ...repairs].map(x => Number(x.id.match(/^TC-LOCAL-(\d+)$/)?.[1] ?? 0)))
    const contextTicket = browsing || current?.bug
    if (!contextTicket) return
    const fresh: Test = {
      bug: contextTicket,
      context,
      version: source?.version ?? '',
      label: source?.label ?? '',
      priority: source?.priority ?? 'Minor',
      component: source?.component ?? '',
      type: source?.type ?? '',
      id: `TC-LOCAL-${String(n).padStart(3, '0')}`,
      summary: '',
      scenario: '',
      bdd: ['GIVEN ', 'WHEN ', 'THEN '],
      notes: [''],
      preconditions: [''],
      steps: [['', '', '']],
      mapped: [],
      controls: {},
      stepCriteria: {},
      review: 'Draft',
      xray: '',
      local: true,
    }
    if (duplicate && source) {
      fresh.summary = source.summary
      fresh.scenario = source.scenario
      fresh.bdd = source.bdd
      fresh.steps = source.steps
      fresh.preconditions = source.preconditions
      fresh.notes = source.notes
    }
    startEdit(fresh, true)
    setTab('BDD')
    show('')
  }

  function editProposal(item: Test, fresh: boolean) {
    if (draft || busy) return
    if (!fresh) {
      select(keyOf(item))
      pushRoute(keyOf(item))
      browse('')
    }
    startEdit({...item, review: 'Draft', local: true}, fresh)
    if (!fresh) setEditBase(all.find(x => keyOf(x) === keyOf(item)) ?? null)
    setTab('BDD')
    show('')
    window.scrollTo(0, 0)
  }

  function handleCriterionClick(i: number) {
    if (draft) {
      filterBy(i)
      show('Criterion coverage')
      return
    }
    if (criterion === i) {
      focus(null)
      return
    }
    if (!t) return
    if (t.mapped.includes(i)) {
      focus(i)
      setTab('Test Steps')
      const first = matchingSteps(t, i)[0]
      if (first) {
        requestAnimationFrame(() => document.getElementById(`step-${first}`)?.scrollIntoView({block: 'center'}))
      }
    } else {
      filterBy(i)
      show('Criterion coverage')
    }
  }

  const status = t ? statusOf(t) : ''
  const reviewed = status === 'Reviewed'
  const pKind = priorityKind(t?.priority)
  const research = useTicketResearch(modal === 'Refine tests' ? batchTicket : browsing || t?.bug || '',
    `${analysis.state}:${modal === 'Ticket context'}`)
  const checkNotes = t && !browsing ? reviewNotes(t, undefined, research).filter(s => !state(t).issues.includes(s)) : []
  const connHealth = connectionHealth(conn)
  const tabErrCounts = draft ? errorsByTab(fieldErrors) : {}
  const selectorCount = Object.keys(t?.controls ?? {}).length
  const handoff = !t ? '' : `${t.context.issueType === 'Bug' ? '/sqa-regression' : 'For story'} ${t.bug} preview ${
    t.xray ? `update to ${t.xray}` : 'import'
  } from testflow/data/local/${t.bug}-${t.id}.json. Check duplicates and wait for approval.`

  const tabCount = (name: Tab) => {
    if (!t) return null
    if (name === 'Test Steps') return t.steps.length
    if (name === 'Preconditions') return t.preconditions.filter(Boolean).length || null
    if (name === 'Notes') return t.notes.filter(Boolean).length || null
    if (name === 'Automation') return selectorCount || null
    return null
  }

  const stepByDelta = (delta: number) => {
    if (navigation.length < 2 || draft) return
    const next = navigation[(caseIndex + delta + navigation.length) % navigation.length]
    go(next)
  }

  const [detailsOpen, setDetailsOpen] = useState(false)
  useEffect(() => setDetailsOpen(false), [analysis.key, analysis.state, analysis.startedAt])
  const result = analysis.state === 'done' ? analysis.result : null
  const pending = repairs.filter(row => result?.repairs?.some(item => keyOf(item) === keyOf(row))).length
  const ticketRepairs = repairs.filter(item => item.bug === (browsing || t?.bug))
  const repairList = useRef<HTMLDetailsElement>(null)
  const summary = analysisSummary(analysis, pending)
  const running = analysis.state === 'running'
  const failed = analysis.state === 'error'
  const tone = pending || !imagesConfirmed(result?.images) || (result?.mode === 'gaps' && !result.assessment) ? 'warning' : analysis.state
  const receipt = analysis.receipt ?? result?.receipt
  const receiptText = formatReceipt(receipt ?? null)
  const existing = existingKeysOf(result?.existing)
  const hasDetails = failed || receiptText || receipt?.sessionId || existing.length > 1
  const connectionIssue = failed && (analysis.statusCode === 503 || /sign in|jira|bitbucket|connections/i.test(analysis.error))
  const retryAnalysis = async () => {
    if (analysis.runId) {
      const row = await fetch(`/api/executions/${analysis.runId}`).then(r => r.ok ? r.json() : null).catch(() => null)
      if (row?.request?.batch) return openSavedRun(row, true)
      if (row?.request?.mode === 'refine' || row?.request?.mode === 'gaps') {
        const item = all.find(c => c.bug === row.ticket && c.id in row.request.targets)
        if (!item) return fail('Reload the test before refining again.')
        if (row.request.steps.length && item.revision !== row.request.targets[item.id])
          return fail('The original steps changed. Select the steps again.')
        go(item)
        setRetrySeed(row)
        setPanel('refine')
        return
      }
    }
    openAnalyze(analysis.key, '', lastExpectations.current, lastImages.current)
  }
  const alreadyShowing = result?.items?.some(item => browsing ? item.bug === browsing : t && keyOf(item) === keyOf(t))
  const notice = message && (
    <div role="status" className={`notice tone-${noticeTone}`}>
      {noticeTone === 'success' ? <Check /> : <CircleAlert />}
      <span>{message}</span>
      <button className="icon-btn" aria-label="Dismiss" onClick={() => notify('')}><X /></button>
    </div>
  )

  return (
    <ResearchContext.Provider value={research}>
      <header>
        <div className="bar">
          <a className="brand" href={`${location.pathname}${location.search}`} aria-label="TestFlow home"
            onClick={e => {
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
              e.preventDefault()
              navigate('')
            }}>
            <img src="/mark.svg" alt="" width="26" height="26" />
            TestFlow
          </a>
          <div className="project">Matrix Gen 2</div>
          <button
            className="finder"
            aria-label="Find tickets and tests"
            aria-keyshortcuts="Control+k Meta+k"
            disabled={!!draft}
            onClick={() => {
              show('Find tickets and tests')
            }}
          >
            <Search />
            <span>Find tickets and tests</span><kbd>Ctrl K</kbd>
          </button>
          <Menu label="More" alert={connHealth === 'attention'}>
            <button onClick={() => show('Context Explorer')}><Workflow />Context Explorer (demo)</button>
            <button disabled={!!draft} onClick={() => openAnalyze()}><Wand2 />Analyze ticket</button>
            <button aria-label="Activity and usage" onClick={() => show('Activity and usage')}><Clock />Activity and usage</button>
            <button aria-label="Connections" aria-description={connHealth === 'attention' ? 'Needs attention' : undefined} onClick={() => show('Connections')}>
              <Plug />Connections
              {connHealth === 'attention' && <span className="menu-note">Needs attention</span>}
            </button>
          </Menu>
        </div>
      </header>

      {summary && <div className={`analysis-bar state-${tone}`}>
        <div className="bar-summary" role={failed ? 'alert' : 'status'}>
          {running ? <RefreshCw className="spin" /> : tone === 'done' ? <Check /> : <CircleAlert />}
          <strong>{summary}</strong>
          {running && <span className="num elapsed">{analysis.stage && `${analysis.stage} · `}
            {formatElapsed(analysis.startedAt, nowMs)}
            {!!analysis.deadline && ` · ${Math.max(0, Math.ceil(analysis.deadline - nowMs/1000))}s until timeout`}</span>}
          {result?.images && <span>{imagesConfirmed(result.images)
            ? `Devin viewed ${result.images.viewed} of ${result.images.attached} attached ${result.images.attached === 1 ? 'image' : 'images'}`
            : 'Attached images not fully confirmed as viewed. Check the results.'}</span>}
        </div>
        {running ? <button className="bar-stop push" disabled={stopping} onClick={() => void stopAnalysis()}>
          <Square />{stopping ? 'Stopping…' : 'Stop'}
        </button> : <>
          <div className="bar-actions">
            {pending > 0 && <button className="bar-action" disabled={!!draft} onClick={() => {
              openTicket(analysis.key)
              requestAnimationFrame(() => {
                if (repairList.current) repairList.current.open = true
                document.querySelector<HTMLButtonElement>('.repair-action')?.focus()
              })
            }}>Review repairs</button>}
            {!!result?.items?.length && !alreadyShowing && <button className="bar-action" disabled={!!draft}
              onClick={() => {
                openDraftBatch(result.items!, true)
                if (!receipt && !pending) void clearAnalysis()
              }}>Open {result.items.length === 1 ? 'draft' : 'drafts'}</button>}
            {result?.mode === 'gaps' ? <button className="bar-action" disabled={!!draft}
              onClick={() => openTicket(analysis.key,true)}>View assessment</button> :
            (!!result?.proposals?.length || result?.batch) && <button className="bar-action" disabled={!!draft} onClick={() => {
              if (result.batch) return openBatch(analysis.key, Object.keys(result.targets ?? {}), true)
              const item = all.find(c => c.bug === analysis.key && result.targets?.[c.id])
              if (item && (browsing || keyOf(item) !== key)) go(item)
              requestAnimationFrame(() => document.querySelector('.authoring')?.scrollIntoView({block: 'center'}))
            }}>View suggestions</button>}
            {result && (result.outline || result.questions || (result.story && !existing.length)) &&
              <button className="bar-action" onClick={() => openAnalyze(analysis.key)}>
                {result.outline ? 'Open outline' : result.questions ? 'View questions' : 'View requirements'}
              </button>}
            {existing.length === 1 && <a href={jira(existing[0])} target="_blank" rel="noreferrer">{existing[0]} <ExternalLink /></a>}
            {connectionIssue && <button className="bar-action" onClick={() => show('Connections')}>Open Connections</button>}
            {(failed || analysis.state === 'cancelled') && !connectionIssue && <button className="bar-action"
              disabled={!!draft} onClick={retryAnalysis}>Review request</button>}
            {hasDetails && <button className="quiet" aria-expanded={detailsOpen} aria-controls="analysis-details"
              onClick={() => setDetailsOpen(!detailsOpen)}>Details <ChevronDown /></button>}
          </div>
          <button className="icon-btn dismiss-status" aria-label={result?.proposals ? 'Dismiss suggestions' : 'Dismiss analysis status'}
            onClick={() => void clearAnalysis()}><X /></button>
          {hasDetails && detailsOpen && <div id="analysis-details">
            {failed && <span>{analysis.error}</span>}
            {connectionIssue && <button className="bar-action" disabled={!!draft} onClick={retryAnalysis}>Review request</button>}
            {existing.length > 1 && existing.map(id => <a key={id} href={jira(id)} target="_blank" rel="noreferrer">{id} <ExternalLink /></a>)}
            {receiptText && <span className="run-receipt num">{receiptText}</span>}
            <ContinueInCli sessionId={receipt?.sessionId} />
          </div>}
        </>}
      </div>}

      <main>
        <div hidden={!!route || !!draft} className="worklist">
          {!route && !draft && notice}
          {!route && !draft && error && <p role="alert">{error}</p>}
          {loaded ? <SprintPanel visible={!route && !draft} sprint={sprint} refreshing={sprintRefreshing || !!sprint.refreshing}
            error={sprintError || sprint.refreshWarning || ''}
            all={all} analyzingKey={analysis.state === 'running' ? analysis.key : ''}
            onRefresh={() => void refreshSprint()}
            onBrowse={ticket => {
              sprintPosition.current = {key: ticket, y: window.scrollY}
              openTicket(ticket)
            }}
            onOpenConnections={() => show('Connections')} /> : <p>Opening TestFlow…</p>}
        </div>
        {(route || draft) && <div className={`grid${collapsed || !t ? ' focus-mode' : ''}`}>
          <aside id="workspace-context" aria-label="Ticket context" hidden={collapsed}>
            {t && c && (
              <>
                <section className="issue">
                  <h2>
                    <IssueIcon type={c.issueType} />
                    {c.title || t.bug}
                  </h2>
                  <div className="meta num">
                    <a href={jira(t.bug)} target="_blank" rel="noreferrer">
                      {t.bug}
                      <ArrowUpRight />
                    </a>
                    <span>{[c.issueType, c.status].filter(Boolean).join(' · ')}</span>
                  </div>
                  <div className="meta num issue-sub">
                    <span>{[t.version, t.component].filter(Boolean).join(' · ')}</span>
                  </div>
                  {c.description && (
                    <details>
                      <summary>Issue description</summary>
                      <p>{c.description}</p>
                    </details>
                  )}
                  {c.plan && (
                    <a className="pr" href={jira(c.plan)} target="_blank" rel="noreferrer">
                      Test plan {c.plan}
                      <ExternalLink />
                    </a>
                  )}
                </section>
                <section className="criteria">
                  <div className="row section-head">
                    <h3>Acceptance criteria</h3>
                    {!!c.criteria.length && <span className={`metric num push ${fullCoverage ? 'cov-full' : 'cov-gap'}`}>
                      {covered}/{c.criteria.length} mapped
                    </span>}
                  </div>
                  {!c.criteria.length && <p>No criteria supplied.</p>}
                  {c.criteria.map((ac, i) => {
                    const count = linked(i).length
                    const isActive = criterion === i
                    return (
                      <button
                        key={i}
                        className={`ac ${count ? 'mapped' : 'unmapped'} ${isActive ? 'selected' : ''}`}
                        onClick={() => handleCriterionClick(i)}
                      >
                        <span className="ac-text">{ac}</span>
                        <span className="ac-foot num">
                          AC {i + 1} · {count ? `${count} ${count === 1 ? 'test' : 'tests'}` : 'Unmapped'}
                        </span>
                      </button>
                    )
                  })}
                  {!!c.criteria.length && <button
                    className="matrix"
                    onClick={() => {
                      filterBy(null)
                      show('Coverage matrix')
                    }}
                  >
                    Coverage matrix
                  </button>}
                </section>
                <section>
                  <h3>Application workflow</h3>
                  <ol className="workflow">
                    {c.workflow.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ol>
                  {!c.workflow.length && <p>Workflow not supplied.</p>}
                </section>
                <section>
                  <h3>Developer context</h3>
                  {c.pr && (
                    <a className="pr num" href={c.pr} target="_blank" rel="noreferrer">
                      <GitPullRequest />
                      Bitbucket PR #{c.pr.split('/').filter(Boolean).pop()} <ExternalLink />
                    </a>
                  )}
                  <p>{c.developer || 'No developer notes supplied.'}</p>
                </section>
              </>
            )}
          </aside>

          <article ref={article} tabIndex={-1}>
            <div className="workspace-path">
              <button className="ticket-back" onClick={() => navigate('')}><Layers />Sprint</button>
              <span className="crumb-sep" aria-hidden="true">/</span>
              {!draft && t && !browsing ? <>
                <button className="ticket-back mono" aria-label={`${t.bug} · All tests`} onClick={() => openTicket(t.bug, true)}>
                  {t.bug}
                </button>
                <span className="crumb-sep" aria-hidden="true">/</span>
                {navigation.length > 1 ? <>
                  <button className="ticket-back case-switch num" aria-expanded={expanded} title="Switch test" onClick={() => expand(!expanded)}>
                    <strong className="mono">{t.id}</strong> {caseIndex + 1} of {navigation.length}
                    <ChevronDown />
                  </button>
                  <div className="case-stepper">
                    <button className="icon-btn" aria-label="Previous test case" title="Previous test case" onClick={() => stepByDelta(-1)}>
                      <ChevronLeft />
                    </button>
                    <button className="icon-btn" aria-label="Next test case" title="Next test case" onClick={() => stepByDelta(1)}>
                      <ChevronRight />
                    </button>
                  </div>
                </> : <strong className="mono">{t.id}</strong>}
                <span className="num">{drafts.length} to review</span>
              </> : <strong>{draft ? `${draft.bug} / Test editor` : publishing ? 'Publish' : 'Ticket'}</strong>}
              {t && <button className="ticket-back push" aria-controls="workspace-context" aria-expanded={!collapsed}
                onClick={() => {
                  setCollapsed(v => !v)
                  if (collapsed && window.matchMedia('(max-width:820px)').matches) window.scrollTo(0, 0)
                }}><PanelLeft />{collapsed ? 'Show context' : 'Hide context'}</button>}
            </div>
            {notice}
            {error && !modal && <p role="alert">{error}</p>}
            {!draft && ticketRepairs.length > 0 && <details className="repair-list" ref={repairList}
              key={`repairs:${ticketRepairs[0].bug}`} open={ticketRepairs.length === 1}>
              <summary>Pending repairs ({ticketRepairs.length})</summary>
              {ticketRepairs.map(item => <div className="row suite-confirm" key={keyOf(item)}>
              <span><strong className="mono">{item.id}</strong> {item.invalid.length === 1 && item.invalid[0] === 'component'
                ? `is ready to review with ${DEFAULT_COMPONENT} as the default component.`
                : `Missing: ${item.invalid.join(', ')}.`}</span>
              <button className="repair-action" onClick={() => editProposal(item, true)}>Fix in editor</button>
              <button className="quiet" onClick={async () => {
                if (!window.confirm(`Discard the incomplete ${item.id} proposal?`)) return
                try {
                  const r = await fetch(`/api/repairs/${keyOf(item)}/dismiss`, {method: 'POST'})
                  if (!r.ok) throw Error()
                  repairVersion.current++
                  setRepairs(rows => rows.filter(row => keyOf(row) !== keyOf(item)))
                } catch {fail('Could not discard the repair.')}
              }}>Discard</button>
              </div>)}
            </details>}
            {browsing && publishing?.ticket === browsing && !draft ? (
              <Publish key={route} ticket={browsing} only={publishing.only} saved={all} autoCheck={publishing.autoCheck}
                onBack={verified => {
                  if (verified) {
                    workspace.update({filter:'All', reviewing:[], picked: workspace.selected.map(c => c.id).filter(id => !verified.includes(id))})
                    setNoticeTone('success')
                    notify(`${verified.length} ${verified.length === 1 ? 'test' : 'tests'} published and verified.`)
                  }
                  openTicket(browsing, true)
                }}
                onChanged={() => void refreshCases()}
                onOpen={id => {
                  const item = all.find(x => x.bug === browsing && x.id === id)
                  if (item) go(item)
                }} />
            ) : browsing && !draft ? (
              <TicketPane key={browsing} ticket={browsing} sprint={sprint} all={all}
                startInSuite={startInSuite} discarded={discarded}
                onNew={context => add(context, all.find(item => item.bug === browsing))}
                onDuplicate={item => add(item.context, item, true)}
                onDiscard={changeVisibility}
                onPublish={ids => openPublish(browsing, ids?.join(','), !!ids)}
                activity={activity} workspace={workspace} onRefresh={refreshCases}
                onSaved={item => setAll(rows => rows.map(c => keyOf(c) === keyOf(item) ? item : c))}
                onEdit={item => {
                  setTab('Test Steps')
                  startEdit(item)
                }}
                assessment={analysis.key === browsing && result?.mode === 'gaps' ? result : undefined}
                onAccept={item => editProposal(item, true)}
                busy={analysis.state === 'running'}
                onOpen={(item, reviewing) => go(item, null, {tab: reviewing ? 'Test Steps' : defaultTabFor(item)})}
                model={selectedModel} models={models} onModel={updateModel}
                onPlan={(expectations,images) => void startAnalysis(browsing, {mode:'outline', expectations, images})}
                onExplore={() => show('Ticket context')}
                onRefine={ids => openBatch(browsing, ids)}
                onGenerate={(expectations,researchMode,images) => void startAnalysis(browsing, {allowNoPlan:true, expectations, researchMode, images})}
                onAssess={proposal => void startAnalysis(browsing, {mode:'gaps', proposal, expectations:proposal.expectations})} />
            ) : !t || !c ? null : (
            <div className="canvas">
              {draft && conflict && <div className="authoring">
                <h2>Compare saved version with your edits</h2>
                <p>Apply selected content to the latest saved version. Check metadata and mappings again before saving.</p>
                <ChangeSet before={conflict} after={draft} apply={item => startEdit(item, false)} />
              </div>}

              {draft && (
                <div className="edit-bar">
                  <div className="row edit-bar-left">
                    <strong className="num">Editing {t.id}</strong>
                    <span className={`dirty-flag ${dirty || isNewDraft ? 'dirty' : ''}`}>
                      {dirty || isNewDraft ? 'Unsaved changes' : 'No changes yet'}
                    </span>
                  </div>
                  <div className="row edit-bar-actions">
                    {confirmDiscard ? (
                      <>
                        <span className="discard-prompt">{pendingNav !== undefined ? 'Discard edits and leave?' : 'Discard edits?'}</span>
                        <button className="quiet" onClick={() => {setConfirmDiscard(false); setPendingNav(undefined)}}>
                          Keep editing
                        </button>
                        <button className="danger-btn" onClick={discardEdit}>
                          Discard
                        </button>
                      </>
                    ) : (
                      <>
                        <button className="quiet" disabled={busy} onClick={requestDiscard}>
                          Cancel
                        </button>
                        <button
                          className="primary"
                          disabled={busy}
                          title="Save draft locally (Ctrl+S)"
                          onClick={() => void save(t)}
                        >
                          {busy ? 'Saving…' : 'Save draft'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {!draft ? (
                <div className="summary">
                  <div className="title-row">
                    <h1>{t.summary}</h1>
                    <div className="row title-actions">
                      <button className="outline" title="Edit test (E)" onClick={() => startEdit(t, false)}>Edit test</button>
                      <button className="quiet" id="refine-test" onClick={() => {setRetrySeed(undefined);setPanel('refine')}}><Wand2 />Refine with AI</button>
                      {status === 'Draft' ? (
                        <button className="primary" disabled={busy}
                          onClick={() => void save({...t, review: 'Reviewed'}, {notice: 'Marked reviewed.', advance:next})}>
                          {next ? 'Mark reviewed & next' : 'Mark reviewed'}
                        </button>
                      ) : next ? (
                        <button className="primary" onClick={() => go(next, null, {tab: 'Test Steps'})}>Review next</button>
                      ) : ready > 0 && ready <= 50 ? (
                        <button className="primary" onClick={() => openPublish(t.bug, readyIds.join(','))}>Publish ready ({ready})</button>
                      ) : reviewed && t.xray && (
                        <button className="primary" onClick={() => show('Export & handoff')}>Prepare handoff</button>
                      )}
                      <Menu label="Test actions">
                        {state(t).ready && ready > 1 && <button onClick={() => openPublish(t.bug, t.id)}>Publish this test</button>}
                        {reviewed && t.xray && (next || ready > 0) && <button onClick={() => show('Export & handoff')}>Prepare handoff</button>}
                        <button onClick={() => add(c, t)}><Plus />Write a test</button>
                        <button onClick={() => setPanel('history')}><RotateCcw />Revision history</button>
                        <button onClick={() => show('Export & handoff')}><Download />Export</button>
                      </Menu>
                    </div>
                  </div>
                  <div className="sub-row">
                    <div className="meta num">
                      <span className={`status-tag status-${status.toLowerCase()}`}>{state(t).label}</span>
                      {t.xray && (
                        <a href={jira(t.xray)} target="_blank" rel="noreferrer">
                          {t.xray}
                          <ExternalLink />
                        </a>
                      )}
                      <span className={`prio-label prio-${pKind}`}>
                        <span className={`prio-dot prio-${pKind}`} aria-hidden="true" />
                        {t.priority} priority
                      </span>
                      <span>{t.type}</span>
                      <span>{t.label}</span>
                    </div>
                    {checkNotes.length > 0 && <details className="quality-check" key={`checks-${keyOf(t)}`}>
                      <summary>Review notes <span>{checkNotes.length}</span><ChevronDown /></summary>
                      <p>These are local checks, not proof of coverage or execution.</p>
                      <ul>{checkNotes.map(note => <li key={note}>{note}</li>)}</ul>
                    </details>}
                  </div>
                  {!!state(t).issues.length && <details className="review-issues">
                    <summary>Publishing blockers ({state(t).issues.length})</summary>
                    <ul>{state(t).issues.map((s,i) => <li key={i}>{s}</li>)}</ul>
                  </details>}
                  {expanded && (
                    <div className="case-list">
                      {['New', 'Updated', 'Existing'].map(name => {
                        const members = navigation.filter(x => group(x) === name)
                        return (
                          members.length > 0 && (
                            <div key={name}>
                              <h3>
                                {name} ({members.length})
                              </h3>
                              {members.map(x => {
                                const xStatus = statusOf(x)
                                return (
                                  <button
                                    className="item"
                                    key={x.id}
                                    aria-current={keyOf(x) === keyOf(t)}
                                    onClick={() => go(x)}
                                  >
                                    <div className="row item-head num">
                                      <strong>{x.id}</strong>
                                      <span className={`status-tag status-${xStatus.toLowerCase()}`}>
                                        {x.xray && !x.local ? x.xray : xStatus}
                                      </span>
                                    </div>
                                    <span>{x.summary}</span>
                                  </button>
                                )
                              })}
                            </div>
                          )
                        )
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <div className="editor-head">
                  <div className="form-grid">
                    <div className="field-wrap">
                      <label>
                        Summary
                        <input
                          value={t.summary}
                          aria-invalid={!!fieldErrors.summary}
                          className={fieldErrors.summary ? 'invalid' : ''}
                          placeholder="Feature - Observable Outcome"
                          onChange={e => update({summary: e.target.value})}
                        />
                      </label>
                      {fieldErrors.summary && <span className="field-err">{fieldErrors.summary}</span>}
                    </div>
                    <label>
                      Priority
                      <select value={t.priority} onChange={e => update({priority: e.target.value})}>
                        {['Critical', 'Major', 'Minor', 'Idea'].map(p => (
                          <option key={p}>{p}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <details className="meta-drawer" open={isNewDraft || !!(fieldErrors.label || fieldErrors.component || fieldErrors.type || fieldErrors.version || fieldErrors.mapped)}>
                    <summary className="num">
                      Metadata &amp; criteria · {t.mapped.length}/{c.criteria.length} AC mapped · {t.label || 'No label'}
                    </summary>
                    <div className="meta-fields">
                      {(['label','component','type','version'] as const).map(name =>
                        <datalist id={`suggest-${name}`} key={name}>
                          {[...new Set([...(name === 'component' ? [DEFAULT_COMPONENT] : []), ...(metadata?.key === t.bug && name !== 'type' ?
                            metadata[`${name}s`] ?? [] : []), ...all.map(item => item[name])])]
                            .map(value => <option key={value} value={value} />)}
                        </datalist>)}
                      <div className="field-wrap">
                        <label>
                          Label
                          <input
                            value={t.label}
                            list="suggest-label"
                            className={fieldErrors.label ? 'invalid' : ''}
                            onChange={e => update({label: e.target.value})}
                          />
                        </label>
                        {fieldErrors.label && <span className="field-err">{fieldErrors.label}</span>}
                      </div>
                      <div className="field-wrap">
                        <label>
                          Component
                          <input
                            value={t.component}
                            list="suggest-component"
                            className={fieldErrors.component ? 'invalid' : ''}
                            onChange={e => update({component: e.target.value})}
                          />
                        </label>
                        {fieldErrors.component && <span className="field-err">{fieldErrors.component}</span>}
                      </div>
                      <div className="field-wrap">
                        <label>
                          Type
                          <input
                            value={t.type}
                            list="suggest-type"
                            className={fieldErrors.type ? 'invalid' : ''}
                            onChange={e => update({type: e.target.value})}
                          />
                        </label>
                        {fieldErrors.type && <span className="field-err">{fieldErrors.type}</span>}
                      </div>
                      <div className="field-wrap">
                        <label>
                          Version
                          <input
                            value={t.version}
                            list="suggest-version"
                            className={fieldErrors.version ? 'invalid' : ''}
                            onChange={e => update({version: e.target.value})}
                          />
                        </label>
                        {fieldErrors.version && <span className="field-err">{fieldErrors.version}</span>}
                      </div>
                    </div>
                    <p className="ticket-hint">Suggestions from saved cases and cached Jira fields, not a live list of allowed values.</p>
                    {c.criteria.length > 0 && (
                      <div className="checks">
                        {c.criteria.map((ac, i) => (
                          <label key={i} className="check">
                            <input
                              type="checkbox"
                              checked={t.mapped.includes(i)}
                              onChange={e =>
                                update({
                                  mapped: e.target.checked
                                    ? [...t.mapped, i]
                                    : t.mapped.filter(x => x !== i),
                                  stepCriteria: Object.fromEntries(
                                    Object.entries(t.stepCriteria ?? {}).map(([n, ids]) => [
                                      n,
                                      ids.filter(id => id !== i),
                                    ])
                                  ),
                                })
                              }
                            />
                            <span>
                              AC {i + 1}: {ac}
                            </span>
                          </label>
                        ))}
                      </div>
                    )}
                  </details>
                </div>
              )}

              <div className={`case-surface${compact ? ' compact' : ''}`}>
              <div className="tools">
                <nav>
                  {TABS.map(name => {
                    const count = tabCount(name)
                    const errCount = tabErrCounts[name]
                    return (
                      <button
                        key={name}
                        className="num"
                        aria-pressed={tab === name}
                        onClick={() => setTab(name)}
                      >
                        {name}
                        {count !== null && <span className="count-pill">{count}</span>}
                        {errCount ? <span className="tab-err-dot" title={`${errCount} issue(s) to fix`} /> : null}
                      </button>
                    )
                  })}
                </nav>
                {!draft && tab === 'Test Steps' && t.steps.length > 6 && <button className="icon-btn push" aria-label="Step filters"
                  title="Search steps and change row spacing" aria-expanded={stepTools}
                  onClick={() => setStepTools(v => !v)}><SlidersHorizontal /></button>}
              </div>

              {!draft && tab === 'Test Steps' && criterion !== null && (
                <div className="notice tone-info">
                  <span>
                    AC {criterion + 1}: {matchingSteps(t, criterion).length} linked step
                    {matchingSteps(t, criterion).length === 1 ? '' : 's'} — {c.criteria[criterion]}
                  </span>
                  <button onClick={() => focus(null)}>Clear</button>
                </div>
              )}

              {tab === 'Test Steps' ? (
                <Steps
                  key={`${keyOf(t)}:${!!draft}:${stepTools}:${criterion}`}
                  filters={!draft && stepTools}
                  compact={compact}
                  onCompact={setCompact}
                  test={t}
                  focus={draft ? null : criterion}
                  update={draft ? update : undefined}
                  onFocusCriterion={id => focus(criterion === id ? null : id)}
                  fieldErrors={fieldErrors}
                />
              ) : draft ? (
                <div className="tab-editor">
                  {tab === 'BDD' && (
                    <>
                      <div className="field-wrap">
                        <label>
                          Scenario
                          <AutoTextarea
                            minRows={2}
                            className={fieldErrors.scenario ? 'invalid' : ''}
                            value={t.scenario}
                            onChange={e => update({scenario: e.target.value})}
                          />
                        </label>
                        {fieldErrors.scenario && <span className="field-err">{fieldErrors.scenario}</span>}
                      </div>
                      <div className="field-wrap">
                        <label>
                          BDD · GIVEN / WHEN / THEN / optional AND
                          <AutoTextarea
                            minRows={4}
                            className={fieldErrors.bdd ? 'invalid' : ''}
                            value={t.bdd.join('\n')}
                            onChange={e => update({bdd: e.target.value.split('\n')})}
                          />
                        </label>
                        {fieldErrors.bdd && <span className="field-err">{fieldErrors.bdd}</span>}
                      </div>
                    </>
                  )}
                  {tab === 'Preconditions' && (
                    <div className="field-wrap">
                      <label>
                        Preconditions · one per line
                        <AutoTextarea
                          minRows={4}
                          className={fieldErrors.preconditions ? 'invalid' : ''}
                          value={t.preconditions.join('\n')}
                          onChange={e => update({preconditions: e.target.value.split('\n')})}
                        />
                      </label>
                      {fieldErrors.preconditions && <span className="field-err">{fieldErrors.preconditions}</span>}
                    </div>
                  )}
                  {tab === 'Notes' && (
                    <div className="field-wrap">
                      <label>
                        Coverage notes · one per line
                        <AutoTextarea
                          minRows={4}
                          className={fieldErrors.notes ? 'invalid' : ''}
                          value={t.notes.join('\n')}
                          onChange={e => update({notes: e.target.value.split('\n')})}
                        />
                      </label>
                      {fieldErrors.notes && <span className="field-err">{fieldErrors.notes}</span>}
                    </div>
                  )}
                  {tab === 'Automation' && (
                    <div className="content">
                      <h2>
                        <CodeXml /> Step references
                      </h2>
                      <p>
                        Selector references are collected from the target build with Devin. Editing a step&apos;s Action
                        clears its previous control reference automatically.
                      </p>
                      {Object.entries(t.controls ?? {}).map(([i, ref]) => (
                        <p key={i} className="num">
                          Step {i} · <code>{ref}</code>
                        </p>
                      ))}
                      {!selectorCount && <p>No saved control references.</p>}
                    </div>
                  )}
                </div>
              ) : tab === 'BDD' ? (
                <BddView test={t} />
              ) : (
                <div className="content">
                  {tab === 'Automation' && (
                    <>
                      <h2>
                        <CodeXml /> Step references
                      </h2>
                      {Object.entries(t.controls ?? {}).map(([i, ref]) => (
                        <p key={i} className="num">
                          Step {i} · <code>{ref}</code>
                        </p>
                      ))}
                      {!selectorCount && (
                        <p>No saved control references. Check the controls on the target build.</p>
                      )}
                    </>
                  )}
                  {(tab === 'Preconditions' || tab === 'Notes') && (
                    <ul className="detail-list">
                      {t[tab === 'Notes' ? 'notes' : 'preconditions'].map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              </div>
              {!draft && (panel || (analysis.key === t.bug && analysis.result?.proposals && !analysis.result.batch)) && <Authoring key={`author-${keyOf(t)}-${panel}-${retrySeed?.id}`} item={t}
                seed={retrySeed?.ticket === t.bug && retrySeed.request.targets[t.id] ? retrySeed.request : undefined}
                history={panel === 'history'} close={() => {
                  setPanel('')
                  document.getElementById('refine-test')?.focus()
                }} suite={tests} models={models} model={selectedModel}
                busy={busy || analysis.state === 'running'}
                result={analysis.key === t.bug && !analysis.result?.batch ? analysis.result : null}
                run={proposal => void startAnalysis(t.bug, {mode: proposal.mode, model: proposal.model,
                  expectations: proposal.expectations, proposal})}
                apply={(item, fresh) => {setPanel(''); editProposal(item, fresh)}} dismiss={() => void clearAnalysis()} />}
            </div>
            )}
          </article>
        </div>}
      </main>

      {modal && (
        <Sheet
          title={modal}
          wide={modal === 'Analyze ticket' || modal === 'Refine tests' || modal === 'Ticket context'}
          close={() => {
            show('')
            if (modal === 'Context Explorer') return
            search('')
            fail('')
          }}
        >
          {modal === 'Context Explorer' && <ContextExplorer />}
          {modal === 'Ticket context' && <KnowledgeExplorer ticket={browsing} />}
          {modal === 'Refine tests' && <BatchRefine seed={batchSeed} suite={all.filter(c => c.bug === batchTicket && batchIds.includes(c.id))}
            analysis={archive?.preview ? {...IDLE_ANALYSIS,state:'done',result:archive.preview} :
              viewBatch && analysis.key === batchTicket ? analysis : IDLE_ANALYSIS} models={models} model={selectedModel}
            run={proposal => {
              setArchive(undefined)
              setViewBatch(true)
              void startAnalysis(batchTicket, {mode: 'refine', model: proposal.model,
                expectations: proposal.expectations, proposal})
            }}
            saved={item => setAll(rows => rows.map(c => keyOf(c) === keyOf(item) ? item : c))}
            dismiss={async () => {
              const id = archive?.id ?? analysis.runId
              if (!id) return void clearAnalysis()
              const response = await fetch(`/api/executions/${id}/dismiss`, {method:'POST'}).catch(() => null)
              if (!response?.ok) return fail('Could not dismiss this run. Reopen Activity to check its status.')
              if (analysis.runId === id) setAnalysis(IDLE_ANALYSIS)
              show('')
            }} />}
          {modal === 'Activity and usage' && <Activity open={openSavedRun} recover={(ticket,rows) => {
            mergeRepairs(rows); show(''); openTicket(ticket)
          }} />}
          {modal === 'Find tickets and tests' && (
            <>
              <input
                autoFocus
                placeholder="Search by ticket, Jira URL, test ID or title"
                onKeyDown={e => {
                  const ticket = parseTicketKey(query)
                  if (ticket && e.key === 'Enter') openTicket(ticket)
                }}
                value={query}
                onChange={e => search(e.target.value)}
              />
              {parseTicketKey(query) ? (
                <button className="item" onClick={() => openTicket(parseTicketKey(query)!)}>
                  Open ticket {parseTicketKey(query)}
                </button>
              ) : sprint.items.filter(i => `${i.key} ${i.title}`.toLowerCase().includes(query.trim().toLowerCase()))
                .map(i => <button key={i.key} className="item" onClick={() => openTicket(i.key)}>
                  <strong>{i.key}</strong> {i.title}
                </button>)}
              {discarded.filter(x => `${x.bug} ${x.id} ${x.summary}`.toLowerCase().includes(query.trim().toLowerCase()))
                .map(x => <button className="item" key={keyOf(x)} onClick={() => openTicket(x.bug, true)}>
                  Deleted · {x.id} · {x.summary}
                </button>)}
              {all
                .filter(x =>
                  [x.id, x.summary, x.bug, x.xray, x.context.title]
                    .join(' ')
                    .toLowerCase()
                    .includes(query.toLowerCase())
                )
                .map(x => {
                  const xStatus = statusOf(x)
                  return (
                    <button className="item num" key={keyOf(x)} onClick={() => go(x)}>
                      <div className="row item-head">
                        <strong>
                          {x.bug} / {x.id}
                        </strong>
                        <span className={`status-tag status-${xStatus.toLowerCase()}`}>
                          {x.xray && !x.local ? x.xray : xStatus}
                        </span>
                      </div>
                      <span>{x.summary}</span>
                    </button>
                  )
                })}
            </>
          )}
          {modal === 'Analyze ticket' && (
            <Analyze
              all={all}
              sprintItems={sprint.items}
              models={models}
              selectedModel={selectedModel}
              onSelectModel={updateModel}
              initialKey={analyzeSeed}
              initialTitle={analyzeSeedTitle}
              initialExpectations={analyzeSeedExpectations}
              initialImages={analyzeSeedImages}
              analysis={analysis}
              stopping={stopping}
              go={go}
              onAnalyze={(ticketKey, opts) => void startAnalysis(ticketKey, opts)}
              onStop={() => void stopAnalysis()}
              onOpenConnections={() => show('Connections')}
              onContinueBackground={() => show('')}
            />
          )}
          {c && ['Coverage matrix', 'Criterion coverage'].includes(modal) && (
            <>
              <p>Mapping shows saved coverage, not execution results.</p>
              {c.criteria.map(
                (ac, i) =>
                  (filter === null || filter === i) && (
                    <div key={i} className="matrix-group">
                      <h3>{ac}</h3>
                      <p className={`metric num ${linked(i).length ? 'cov-full' : 'cov-gap'}`}>
                        {linked(i).length || 'No tests'} mapped
                      </p>
                      {linked(i).map(x => (
                        <button
                          disabled={!!draft}
                          className="item num"
                          key={x.id}
                          onClick={() => go(x, i)}
                        >
                          <strong>
                            {x.id} · {group(x)}
                          </strong>
                          <span>{x.summary}</span>
                          <span>
                            {matchingSteps(x, i).length
                              ? `Steps ${matchingSteps(x, i).join(', ')}`
                              : 'No specific steps linked'}
                          </span>
                        </button>
                      ))}
                    </div>
                  )
              )}
            </>
          )}
          {modal === 'Connections' && <Connections onStatusChange={setConn} />}
          {t && modal === 'Export & handoff' && (
            <>
              <div className="row num">
                <strong>{t.id}</strong>
                <span>{t.steps.length} steps</span>
                <span className={`status-tag status-${status.toLowerCase()}`}>{status}</span>
              </div>
              <p>
                {t.xray
                  ? `Already linked to ${t.xray}. Review changes against that test; do not create a duplicate.`
                  : 'Downloads stay local. Resolve required fixes and review the test, then publish from Test cases.'}
              </p>
              <p>Local review does not approve a Jira write or record a test result.</p>
              {reviewed && t.local && t.xray && <Command text={handoff} />}
              <div className="row actions">
                <button className="outline" onClick={() => download(t, false)}>
                  <Download />
                  Download steps CSV
                </button>
                <button className="outline" onClick={() => download(t, true)}>
                  <FileText />
                  Download test JSON
                </button>
                {status === 'Draft' && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() =>
                      void save(
                        {...t, review: 'Reviewed'},
                        {notice: 'Marked reviewed.'}
                      )
                    }
                  >
                    <Check />
                    Mark reviewed
                  </button>
                )}
                {reviewed && t.local && (
                  <button
                    className="quiet"
                    disabled={busy}
                    onClick={() =>
                      void save({...t, review: 'Draft'}, {notice: 'Reopened as local draft.'})
                    }
                  >
                    <RotateCcw />
                    Reopen draft
                  </button>
                )}
              </div>
              {error && <p role="alert">{error}</p>}
            </>
          )}
        </Sheet>
      )}
    </ResearchContext.Provider>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
