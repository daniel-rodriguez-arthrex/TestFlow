import React, {useEffect, useState} from 'react'
import {CircleAlert, CircleCheck, CircleDashed, RefreshCw} from 'lucide-react'
import {ConnectionSettings, Connector, RepositoryStatus} from '../types'

const services = [
  ['getJiraIssue', 'Jira', 'Active sprint queue, ticket analysis, acceptance criteria and linked test checks'],
  ['bitbucketPullRequest', 'Bitbucket', 'Pull request diffs and code changes for stories'],
  ['browser_navigate', 'Playwright', 'Browser automation for Jira Test creation and Xray CSV step imports'],
]

function Status({label}: {label: string}) {
  const ready = ['Signed in', 'Connected', 'Tool available', 'Ready'].includes(label)
  const neutral = ['Disabled', 'Not checked', 'Inconclusive', 'Not set up', 'Updating', 'Not used yet'].includes(label)
  const Icon = ready ? CircleCheck : neutral ? CircleDashed : CircleAlert
  return (
    <span className={`connection-state ${ready ? 'ready' : neutral ? 'neutral' : 'attention'}`}>
      <Icon />
      {label}
    </span>
  )
}

function describe(s: Connector, settings: ConnectionSettings) {
  if (s.state !== 'Configured') return s.state
  switch (settings.checks[s.name]) {
    case 'connected':
      return 'Connected'
    case 'available':
      return 'Tool available'
    case 'signed_out':
      return settings.previous.includes(s.name) ? 'Reconnect required' : 'Sign in required'
    case 'expired':
      return 'Session expired'
    case 'error':
      return 'Check failed'
    case 'missing':
      return 'Tool unavailable'
    case 'unknown':
      return 'Inconclusive'
    default:
      return 'Not checked'
  }
}

const repositoryProblems: Record<string, string> = {
  access: 'Needs Bitbucket access. Add an SSH key to your Bitbucket account, then update again.',
  missing: 'Not found on Bitbucket. Ask the team to correct the repository list.',
  network: 'Bitbucket could not be reached. Check your network or VPN, then update again.',
  failed: 'Update failed. Try again.',
}
const repositoryStates: Record<string, string> = {
  ready: 'Ready', stale: 'Out of date', missing: 'Not set up', failed: 'Not available', updating: 'Updating',
}
const roles: Record<string, string> = {product: 'Product code', legacy: 'Legacy code', automation: 'Test automation'}

function CodeRepositories() {
  const [status, setStatus] = useState<RepositoryStatus>()
  const [message, report] = useState('')

  async function load() {
    try {
      const r = await fetch('/api/repositories')
      const data = await r.json()
      if (r.ok && Array.isArray(data.projects)) setStatus(data)
    } catch {
      report('Could not read repository status. Check the local server.')
    }
  }

  async function update() {
    report('')
    try {
      const r = await fetch('/api/repositories/sync', {method: 'POST'})
      const data = await r.json()
      if (!r.ok) return report(data.detail ?? 'Could not start the update.')
      setStatus(data)
    } catch {
      report('Could not reach TestFlow. Check the local server.')
    }
  }

  useEffect(() => {
    void load()
  }, [])

  useEffect(() => {
    if (!status?.running) return
    const timer = setTimeout(load, 2000)
    return () => clearTimeout(timer)
  }, [status])

  if (!status) return message ? <p role="status">{message}</p> : null
  const rows = status.projects.filter(p => p.used).flatMap(p => p.repositories)
  const ready = rows.filter(r => r.state === 'ready').length
  const attention = rows.filter(r => r.state === 'failed' || r.state === 'stale')
  const started = rows.some(r => r.state !== 'missing')
  const label = status.running ? 'Updating' : !started ? 'Not set up' : attention.length ? 'Needs attention' : 'Ready'

  return (
    <div className="connector">
      <div className="row">
        <h3>Code repositories</h3>
        <Status label={label} />
      </div>
      <p>
        Merged pull requests for drafting and gap checks. TestFlow keeps read-only copies and updates them before live
        research. It never changes your folders or uploads code.
      </p>
      <p role="status">
        {status.running
          ? `Updating ${rows.find(r => r.state === 'updating')?.name ?? 'repositories'}… ${ready} of ${rows.length} ready.`
          : message || `${ready} of ${rows.length} ready.`}
      </p>
      {attention.map(r => (
        <p key={r.name}>
          <strong>{r.name}:</strong> {repositoryProblems[r.problem] ?? repositoryProblems.failed}
          {r.state === 'stale' && ' The existing copy is still used.'}
        </p>
      ))}
      {!started && (
        <p>First setup can take a few minutes. It copies existing clones next to TestFlow when available and needs
          Bitbucket SSH access.</p>
      )}
      <button className={started ? 'outline' : 'primary'} disabled={status.running} onClick={update}>
        <RefreshCw className={status.running ? 'spin' : ''} />
        {status.running ? 'Updating…' : started ? 'Update now' : 'Set up code access'}
      </button>
      <details>
        <summary>Repositories by project</summary>
        {status.projects.map(project => (
          <div className="server" key={project.key}>
            <strong>{project.title} ({project.key})</strong>
            {!project.used && <p>Not used yet. TestFlow researches ACTMG2 tickets only.</p>}
            {project.repositories.map(r => (
              <p key={r.name}>
                {r.name} · {roles[r.role]}
                {project.used && ` · ${repositoryStates[r.state]}`}
                {project.used && r.updatedAt ? ` · updated ${new Date(r.updatedAt * 1000).toLocaleString()}` : ''}
              </p>
            ))}
          </div>
        ))}
        <p>Stored in {status.cacheDir}. The repository list is maintained in testflow/repositories.json.</p>
      </details>
    </div>
  )
}

export function Connections({onStatusChange}: {onStatusChange?: (s?: ConnectionSettings) => void}) {
  const [settings, set] = useState<ConnectionSettings>()
  const [busy, wait] = useState('refresh')
  const [message, report] = useState('')

  async function run(action = 'refresh', name = '') {
    wait(action)
    report('')
    try {
      let r = await fetch(
        '/api/connections' + (action === 'check' ? '/check' : ''),
        action === 'refresh'
          ? {}
          : {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({name, action}),
            }
      )
      if (action === 'check' && r.ok) r = await fetch('/api/connections')
      const data = await r.json()
      if (!r.ok) {
        set(undefined)
        onStatusChange?.(undefined)
        report(data.detail)
        return
      }
      set(data)
      onStatusChange?.(data)
      if (action === 'login') report('Sign-in finished. Check connections to verify access.')
      if (action === 'enable' || action === 'disable') {
        const row = data.servers.find((s: Connector) => s.name === name)
        if (!row || (row.state === 'Disabled') !== (action === 'disable')) {
          report('Setting not applied. Check managed plugin settings in Devin.')
        }
      }
    } catch {
      set(undefined)
      onStatusChange?.(undefined)
      report('Could not reach TestFlow. Check the local server.')
    } finally {
      wait('')
    }
  }

  useEffect(() => {
    void run()
  }, [])

  useEffect(() => {
    if (!settings?.checkedAt || busy) return
    const timer = setTimeout(() => run(), Math.max(1000, (settings.checkedAt + 600) * 1000 - Date.now()))
    return () => clearTimeout(timer)
  }, [settings, busy])

  function login(s: Connector) {
    if (!settings || s.tool !== 'getJiraIssue' || s.state !== 'Configured') return null
    const result = settings.checks[s.name]
    if (result === 'connected') return null
    const reconnect = settings.previous.includes(s.name) || result === 'expired' || result === 'error'
    return (
      <button disabled={!!busy} onClick={() => run('login', s.name)}>
        {reconnect ? 'Reconnect' : 'Sign in'}
      </button>
    )
  }

  return (
    <>
      <div className="row actions">
        <button className="primary" disabled={!!busy || !settings?.signedIn} onClick={() => run('check')}>
          <RefreshCw className={busy === 'check' ? 'spin' : ''} />
          {busy === 'check' ? 'Checking…' : 'Check connections with Devin AI'}
        </button>
        <button className="outline" disabled={!!busy} onClick={() => run()}>
          Refresh settings
        </button>
      </div>
      <p role="status">
        {busy
          ? busy === 'login'
            ? 'Complete sign-in in your browser…'
            : busy === 'check'
              ? 'Checking Jira sign-in and available tools…'
              : 'Reading local settings…'
          : message ||
            (settings?.checkedAt
              ? `Last checked ${new Date(settings.checkedAt * 1000).toLocaleTimeString()}. Results expire after 10 minutes.`
              : 'Settings only. Check connections to verify access.')}
      </p>
      {settings && (
        <>
          <div className="connector">
            <div className="row">
              <h3>Devin CLI</h3>
              <Status label={settings.signedIn ? 'Signed in' : 'Sign in required'} />
            </div>
            {!settings.signedIn && (
              <>
                <p>Run in your terminal, then refresh settings.</p>
                <code>devin auth login</code>
              </>
            )}
          </div>
          {services.map(([tool, title, description]) => {
            const rows = settings.servers.filter(s => s.tool === tool)
            const best =
              rows.find(s => settings.checks[s.name] === 'connected') ??
              rows.find(s => s.state === 'Configured') ??
              rows[0]
            if (!best) return null
            const label = describe(best, settings)
            const needsLogin = ['Session expired', 'Sign in required', 'Reconnect required', 'Check failed'].includes(
              label
            )
            return (
              <div className="connector" key={tool}>
                <div className="row">
                  <h3>{title}</h3>
                  <Status label={label} />
                </div>
                <p>{description}</p>
                {needsLogin && login(best)}
                {label === 'Missing credential' && (
                  <p>Jira lookups still work independently. PR review needs the Bitbucket plugin credential.</p>
                )}
                {label === 'Inconclusive' && <p>Devin could not confirm this tool. Try checking again.</p>}
                {label === 'Not installed' && <p>Install the approved integration in Devin.</p>}
                {['Tool disabled', 'Tool unavailable'].includes(label) && (
                  <p>Check the tool permissions in Devin.</p>
                )}
                <details>
                  <summary>{rows.length > 1 ? `Manage ${rows.length} servers` : 'Setup & details'}</summary>
                  <p>Required tool: {tool}</p>
                  {label === 'Missing credential' && (
                    <p>
                      Configure ARTHREX_DEV_BITBUCKET_BASIC_AUTH through the Arthrex plugin setup. Restart Devin and
                      TestFlow, then check connections. Never paste credentials here.
                    </p>
                  )}
                  {rows.map(s => (
                    <div className="server" key={s.name}>
                      <strong>{s.name}</strong>
                      <p>
                        {s.state}
                        {s.state === 'Configured' ? ` · ${describe(s, settings)}` : ''}
                      </p>
                      {s.state !== 'Not installed' && (
                        <div className="row">
                          {!(needsLogin && best === s) && login(s)}
                          <button
                            disabled={!!busy}
                            onClick={() => run(s.state === 'Disabled' ? 'enable' : 'disable', s.name)}
                          >
                            {s.state === 'Disabled' ? 'Enable' : 'Disable'} locally
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </details>
              </div>
            )
          })}
          <p>
            Each check uses one Devin request. Jira checks sign-in. Other services check tool availability, not project
            permissions.
          </p>
        </>
      )}
      <CodeRepositories />
    </>
  )
}
