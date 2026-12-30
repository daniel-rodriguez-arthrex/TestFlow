import React, {useState} from 'react'
import {ArrowRight, History, Undo2} from 'lucide-react'
import '../styles/explorer.css'

const rule = 'The source display cannot receive its own stream'
const exception = ' when loopback is off. With loopback on, the return route is allowed'
const sources = [
  {id: 'rule', kind: 'Requirement', title: 'Return routing', text: rule},
  {id: 'guide', kind: 'Reference test', title: 'Display picker',
    text: 'With loopback off, the source is unavailable in the picker. The selected destination shows a checkmark.'},
  {id: 'layout', kind: 'Workflow', title: 'Remote output',
    text: 'A second display receives the complete composite layout.'},
]
const steps = [
  {id: 'origin', test: 'SB-01', number: 4, title: 'Route to source', action: 'Route the stream to its source with loopback on.',
    result: 'The return route is blocked.', links: ['rule']},
  {id: 'picker', test: 'SB-02', number: 2, title: 'Check source', action: 'Open the display picker with loopback off.',
    result: 'The source is unavailable.', links: ['rule', 'guide']},
  {id: 'mark', test: 'SB-02', number: 3, title: 'Select display', action: 'Select a second display.',
    result: 'A checkmark appears beside the destination.', links: ['guide']},
  {id: 'remote', test: 'SB-03', number: 5, title: 'Check output', action: 'View the second display.',
    result: 'The complete composite layout appears.', links: ['layout']},
]

export function ContextExplorer() {
  const [selected, inspect] = useState('rule')
  const [current, setCurrent] = useState(true)
  const [excluded, exclude] = useState(false)
  const [preview, setPreview] = useState(false)
  const source = sources.find(s => s.id === selected)
  const step = steps.find(s => s.id === selected)
  const related = steps.filter(s => s.links.includes(selected))
  const hidden = current && (excluded || preview)
  const available = (s: typeof steps[number]) => s.links.filter(id => !hidden || id !== 'guide')
  const affected = steps.filter(s => s.links.includes('guide'))
  const lost = affected.filter(s => s.links.length === 1)

  function status(s: typeof steps[number]) {
    if (!available(s).length) return 'No evidence'
    if (current && s.id === 'origin') return 'Result conflicts'
    if (current && s.links.includes('rule')) return 'Review change'
    return 'Supported'
  }

  return <div className="explorer">
    <div className="trace-toolbar">
      <div><strong>Streamback routing</strong>
        <p>Fictional example. Changes reset when you close this demo.</p>
      </div>
      <div className="row" role="group" aria-label="Requirement history">
        <History aria-hidden="true" />
        {['Rev 4', 'Rev 5 (current)'].map((label, i) =>
          <button key={label} aria-pressed={current === !!i} onClick={() => {
            setCurrent(!!i)
            setPreview(false)
            inspect('rule')
          }}>{label}</button>)}
      </div>
    </div>
    <div className="trace-body">
      <div className="trace-map">
        <div className="trace-labels"><strong>Evidence</strong><strong>Test steps</strong></div>
        <div className="trace-nodes">
          <svg className="trace-lines" aria-hidden="true" viewBox="0 0 100 400" preserveAspectRatio="none">
            {steps.flatMap((s, i) => s.links.map(id => {
              const y = 100 + sources.findIndex(item => item.id === id) * 100
              const end = 50 + i * 100
              return <path key={`${id}-${s.id}`} d={`M0 ${y} C50 ${y} 50 ${end} 100 ${end}`}
                className={hidden && id === 'guide' ? 'cut' : selected === id || selected === s.id ? 'active' : ''} />
            }))}
          </svg>
          <div>{sources.map(s =>
            <button key={s.id} aria-pressed={selected === s.id} data-related={step?.links.includes(s.id)}
              onClick={() => inspect(s.id)}>
              <span>{s.kind}</span><strong>{s.title}</strong>
              <span>{s.id === 'rule' ? current ? 'Changed' : 'Rev 4' :
                s.id === 'guide' && hidden ? preview ? 'Preview: off' : 'Excluded' : 'Endorsed'}</span>
            </button>)}</div>
          <div>{steps.map(s =>
            <button key={s.id} aria-pressed={selected === s.id} data-related={related.includes(s)}
              onClick={() => inspect(s.id)}>
              <span>{s.test} / Step {s.number}</span><strong>{s.title}</strong>
              <span className={status(s) === 'Supported' ? '' : 'trace-warning'}>{status(s)}</span>
            </button>)}</div>
        </div>
          <p>Choose either end of a line to trace the evidence.{hidden && ' Dashed lines are inactive.'}</p>
      </div>
      <div className="trace-detail" aria-live="polite">
        {preview && <div className="trace-preview">
          <strong>Without Display picker</strong>
          <p role="status">{lost.length} step loses all evidence. {affected.length - lost.length} keeps another source. No test will be edited.</p>
          <div className="row">
            <button className="primary" onClick={() => {exclude(true); setPreview(false)}}>Exclude in demo</button>
            <button className="quiet" onClick={() => setPreview(false)}>Cancel</button>
          </div>
        </div>}
        {source && <>
          <h3>{source.title}</h3>
          {source.id === 'rule' ? <>
            <strong>Revision 4</strong>
            <p>{rule}.</p>
            {current && <>
              <strong>Revision 5</strong>
              <p>{rule}<ins>{exception}</ins>.</p>
              <p>Only the loopback condition changed. Check both paths before updating the tests.</p>
            </>}
          </> : <p>{source.text}</p>}
          {source.id === 'guide' && current && !preview && (excluded ?
            <button className="outline" onClick={() => exclude(false)}><Undo2 />Restore reference</button> :
            <button className="outline" onClick={() => setPreview(true)}>Preview exclusion</button>)}
          <h4>Linked steps ({related.length})</h4>
          {related.map(s => <button key={s.id} onClick={() => inspect(s.id)}>
            {s.test} / Step {s.number}: {status(s)}<ArrowRight /></button>)}
        </>}
        {step && <>
          <h3>{step.test} / Step {step.number}</h3>
          <strong>Action</strong><p>{step.action}</p>
          <strong>Expected result</strong><p>{step.result}</p>
          {current && step.id === 'origin' && <p className="trace-warning">This result predates the loopback exception. Review the expected result against revision 5.</p>}
          <h4>Supporting sources ({available(step).length})</h4>
          {!available(step).length && <p>No active source supports this result.</p>}
          {sources.filter(s => step.links.includes(s.id)).map(s =>
            <button key={s.id} onClick={() => inspect(s.id)}>
              {s.title}{!available(step).includes(s.id) ? preview ? ' (preview: off)' : ' (excluded)' : ''}<ArrowRight />
            </button>)}
        </>}
        {selected !== 'guide' && current && !preview && <button className="trace-guide" onClick={() => inspect('guide')}>
          {excluded ? 'Review excluded reference' : 'Try excluding the display picker reference'}
        </button>}
      </div>
    </div>
  </div>
}
