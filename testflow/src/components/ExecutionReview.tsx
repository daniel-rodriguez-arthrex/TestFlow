import React, {createContext, useContext, useEffect, useState} from 'react'
import {executionChecks, ResearchRecord, Test} from '../types'

export const ResearchContext = createContext<ResearchRecord[]>([])

export function useTicketResearch(ticket: string, refresh: string) {
  const [snapshot, set] = useState<{ticket: string; records: ResearchRecord[]}>()
  useEffect(() => {
    if (!ticket) return
    const controller = new AbortController()
    fetch(`/api/knowledge/${ticket}`, {signal: controller.signal})
      .then(r => r.ok ? r.json() : null)
      .then(data => set({ticket, records: data?.eligible ?? (Array.isArray(data?.records) ? data.records : [])}))
      .catch(() => {if (!controller.signal.aborted) set(undefined)})
    return () => controller.abort()
  }, [ticket, refresh])
  return snapshot?.ticket === ticket ? snapshot.records : []
}

export function ExecutionReview({item}: {item: Test}) {
  const findings = executionChecks(item, useContext(ResearchContext))
  if (!findings.length) return null
  return <details className="execution-review">
    <summary>Execution checks ({findings.length})</summary>
    <ul>{findings.map(note => <li key={note}>{note}</li>)}</ul>
  </details>
}
