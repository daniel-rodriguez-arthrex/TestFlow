import React, {useId, useMemo, useState} from 'react'
import {ChevronDown} from 'lucide-react'
import {DiffRow, alignRows, diffWords, stepLikeness, textLikeness} from '../diff'
import type {Step, Test} from '../types'

export const fields = ['summary', 'scenario', 'bdd', 'preconditions', 'steps', 'notes'] as const
export type Field = typeof fields[number]
type Row = DiffRow<Step> | DiffRow<string>

const titles: Record<Field, string> = {
  summary: 'Title', scenario: 'Scenario', bdd: 'BDD', preconditions: 'Preconditions', steps: 'Steps', notes: 'Notes',
}
const tags = {same: 'Unchanged', changed: 'Changed', added: 'Added', removed: 'Removed'}

function rowsOf(before: Test, after: Test, field: Field): Row[] {
  if (field === 'steps') return alignRows(before.steps, after.steps, stepLikeness)
  if (field === 'summary' || field === 'scenario')
    return [{kind: before[field] === after[field] ? 'same' : 'changed', before: before[field], after: after[field], from: 0, to: 0}]
  return alignRows(before[field], after[field], textLikeness)
}

function describe(rows: Row[]) {
  const count = (kind: Row['kind']) => rows.filter(r => r.kind === kind).length
  return (['changed', 'added', 'removed'] as const).flatMap(kind => count(kind) ? [`${count(kind)} ${kind}`] : []).join(', ')
}

/** One line per test, for deciding what to open. */
export function changeSummary(before: Test, after: Test, changed: Field[]) {
  return changed.map(field => field === 'summary' || field === 'scenario' ? `${titles[field]} changed`
    : `${titles[field]}: ${describe(rowsOf(before, after, field)) || 'reordered'}`).join(' · ')
}

function Words({before = '', after = '', kind}: {before?: string; after?: string; kind: Row['kind']}) {
  if (kind !== 'changed') return <span className="diff-text">{kind === 'removed' ? before : after}</span>
  const parts = diffWords(before, after)
  const rewritten = parts.length === 2 && parts.every(p => p.kind !== 'same')
  return <span className={`diff-text${rewritten ? ' rewritten' : ''}`}>{parts.map(({kind, text}, i) => {
    if (kind === 'same') return <React.Fragment key={i}>{text}</React.Fragment>
    const Mark = kind === 'removed' ? 'del' : 'ins', marked = text.trimEnd()
    return <React.Fragment key={i}><Mark>{marked}</Mark>{!rewritten && text.slice(marked.length)}</React.Fragment>
  })}</span>
}

function StepCells({row}: {row: DiffRow<Step>}) {
  const {before, after, kind} = row
  const cell = (i: number) => <Words kind={kind} before={before?.[i]} after={after?.[i]} />
  return <div className="diff-step">
    <div>
      <div className="diff-action">{cell(0)}</div>
      {!!(before?.[1] || after?.[1]) && <div><span className="diff-label">Data</span>{cell(1)}</div>}
    </div>
    <div><span className="diff-label">Expected</span>{cell(2)}</div>
  </div>
}

function Line({row, field, plain}: {row: Row; field: Field; plain?: boolean}) {
  const {kind, from, to} = row
  const moved = from !== undefined && to !== undefined && from !== to
  const numbered = field === 'steps'
  return <li className={`diff-row ${plain ? 'plain' : kind}${numbered ? ' numbered' : ''}`}>
    {numbered && <span className="diff-number num">{(to ?? from!) + 1}</span>}
    {numbered ? <StepCells row={row as DiffRow<Step>} />
      : <Words kind={kind} before={row.before as string} after={row.after as string} />}
    {!plain && <span className="diff-tag">{tags[kind]}{numbered && moved && <small> was {from + 1}</small>}</span>}
  </li>
}

function FieldRows({rows, field}: {rows: Row[]; field: Field}) {
  const [open, setOpen] = useState(false)
  const groups: Row[][] = []
  for (const row of rows) {
    const last = groups[groups.length - 1]
    if (last && last[0].kind === 'same' && row.kind === 'same') last.push(row)
    else groups.push([row])
  }
  const unit = field === 'steps' ? 'step' : 'line'
  return <ol className="diff-rows">{groups.map((group, i) => group[0].kind === 'same' && group.length > 1 && !open
    ? <li key={i}><button type="button" className="diff-fold" onClick={() => setOpen(true)}>
        <ChevronDown />Show {group.length} unchanged {unit}s</button></li>
    : group.map((row, n) => <Line key={`${i}-${n}`} row={row} field={field} />))}</ol>
}

export function DiffView({before, after, changed, heading, excluded = []}: {
  before: Test; after: Test; changed: Field[]; heading?: (field: Field) => React.ReactNode; excluded?: Field[]
}) {
  const [final, setFinal] = useState(false)
  const group = useId()
  const rows = useMemo(() => changed.map(field => [field, rowsOf(before, after, field)] as const),
    [before, after, changed.join()])
  return <div className="diff">
    <div className="diff-view" role="group" aria-label="Comparison view">
      <button type="button" aria-pressed={!final} aria-controls={group} onClick={() => setFinal(false)}>Changes</button>
      <button type="button" aria-pressed={final} aria-controls={group} onClick={() => setFinal(true)}>Final version</button>
    </div>
    <div id={group}>{rows.map(([field, lines]) => <section key={field} className="diff-field">
      <div className="diff-head">
        {heading ? heading(field) : <h4>{titles[field]}</h4>}
        <span>{excluded.includes(field) ? 'Not included. The saved version stays.' : describe(lines) || 'reordered'}</span>
      </div>
      {!excluded.includes(field) && (final ? <PlainRows value={after} field={field} /> : <FieldRows rows={lines} field={field} />)}
    </section>)}</div>
  </div>
}

/** Label each clause. Long lines can join several clauses with a capitalised AND. */
export function BddLines({lines}: {lines: string[]}) {
  const clauses = lines.flatMap(line => line.split(/\s+(?=AND\s)/)).filter(line => line.trim())
  return <ol className="diff-rows">{clauses.map((line, i) => {
    const [, keyword, text] = line.match(/^(GIVEN|WHEN|THEN|AND)\s+([\s\S]*)$/) ?? []
    return <li className="bdd-clause" key={i}>
      {keyword ? <span className={`bdd-kw kw-${keyword.toLowerCase()}`}>{keyword}</span> : <span/>}
      <span className="diff-text">{keyword ? text : line}</span>
    </li>
  })}</ol>
}

export function StepList({steps}: {steps: Step[]}) {
  return <ol className="diff-rows">{steps.map((step, i) =>
    <Line key={i} plain field="steps" row={{kind: 'same', after: step, to: i}} />)}</ol>
}

function PlainRows({value, field}: {value: Test; field: Field}) {
  if (field === 'steps') return <StepList steps={value.steps} />
  if (field === 'bdd') return <BddLines lines={value.bdd} />
  const items = field === 'summary' || field === 'scenario' ? [value[field]] : value[field]
  return <ol className="diff-rows">{items.map((item, i) =>
    <Line key={i} plain field={field} row={{kind: 'same', after: item, to: i} as Row} />)}</ol>
}

/** A new test has nothing to compare with, so show only its content. */
export function ProposedTest({item}: {item: Test}) {
  return <div className="diff">{(['bdd', 'preconditions', 'steps'] as const).filter(field => item[field]?.length).map(field =>
    <section key={field} className="diff-field">
      <div className="diff-head"><h4>{titles[field]}</h4></div>
      <PlainRows value={item} field={field} />
    </section>)}</div>
}
