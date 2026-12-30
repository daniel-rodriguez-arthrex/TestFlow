import React, {useRef, useState} from 'react'
import {ImagePlus, X} from 'lucide-react'
import type {ImageReport} from '../types'

const TYPES = ['image/png', 'image/jpeg', 'image/webp']
const MAX_IMAGES = 4
const MAX_BYTES = 10 * 1024 * 1024
const urlOf = (id: string) => `/api/attachments/${id}`

export function useImages(initial: string[] = []) {
  const [ids, setIds] = useState(initial)
  const [uploading, setUploading] = useState(0)
  const [error, setError] = useState('')

  async function upload(file: File) {
    if (!TYPES.includes(file.type)) throw Error('Use a PNG, JPEG or WebP image.')
    if (file.size > MAX_BYTES) throw Error('Images can be up to 10 MB each.')
    const response = await fetch('/api/attachments', {method: 'POST', headers: {'Content-Type': file.type}, body: file})
      .catch(() => {throw Error('Could not reach TestFlow. Try attaching the image again.')})
    const data = await response.json().catch(() => ({}))
    if (response.status === 404 || response.status === 405)
      throw Error('This server needs an update. Restart TestFlow, then attach the image again.')
    if (!response.ok || !data.id) throw Error(typeof data.detail === 'string' ? data.detail : 'Could not attach the image.')
    return data.id as string
  }

  async function add(files: File[]) {
    const accepted = files.slice(0, Math.max(0, MAX_IMAGES - ids.length - uploading))
    setError(accepted.length < files.length ? `Attach up to ${MAX_IMAGES} images. Extra images were not added.` : '')
    setUploading(n => n + accepted.length)
    await Promise.all(accepted.map(async file => {
      try {
        const id = await upload(file)
        setIds(current => current.includes(id) ? current : [...current, id])
      } catch (problem) {
        setError((problem as Error).message)
      } finally {
        setUploading(n => n - 1)
      }
    }))
  }

  function remove(id: string) {
    setIds(current => current.filter(x => x !== id))
    setError('')
    void fetch(urlOf(id), {method: 'DELETE'}).then(response => {if (!response.ok) throw Error()})
      .catch(() => setError('Removed from this request. The local copy is deleted automatically after 24 hours.'))
  }

  return {ids, uploading: uploading > 0, error, add, remove}
}

export const imagesConfirmed = (report?: ImageReport) => !report || report.viewed === report.attached

export function ImageStatus({report}: {report?: ImageReport}) {
  if (!report) return null
  const {attached, viewed} = report
  const noun = attached === 1 ? 'image' : 'images'
  if (viewed === attached) return <p className="image-status" role="status">Devin viewed {viewed} of {attached} attached {noun}.</p>
  return <p className="image-status" role="alert">{viewed === null
    ? `Could not confirm that Devin viewed the ${attached} attached ${noun}.`
    : `Devin's log confirms only ${viewed} of ${attached} attached ${noun} viewed.`} Check the results against your {noun}.</p>
}

export type Images = ReturnType<typeof useImages>

export function ImageField({images, disabled = false, children}: {
  images: Images; disabled?: boolean; children: React.ReactNode
}) {
  const picker = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const [over, setOver] = useState(false)
  const hint = React.useId()
  const full = images.ids.length >= MAX_IMAGES
  const holdsFiles = (e: React.DragEvent) => e.dataTransfer.types.includes('Files')
  return <div className={`image-field${over ? ' drop' : ''}`}
    onPaste={e => {
      const files = Array.from(e.clipboardData.files)
      // Office apps put a picture of copied text on the clipboard. Keep pasting that as text.
      if (disabled || !files.length || e.clipboardData.getData('text/plain')) return
      e.preventDefault()
      void images.add(files)
    }}
    onDragOver={e => {
      if (!holdsFiles(e)) return
      e.preventDefault()
      setOver(!disabled)
    }}
    onDragLeave={e => {if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)}}
    onDrop={e => {
      if (!holdsFiles(e)) return
      e.preventDefault()
      setOver(false)
      if (!disabled) void images.add(Array.from(e.dataTransfer.files))
    }}>
    {children}
    <div className="row image-tools">
      <button type="button" className="chip-btn" ref={button} disabled={disabled || full || images.uploading}
        aria-describedby={hint} onClick={() => picker.current?.click()}><ImagePlus />Add images</button>
      <input ref={picker} type="file" hidden multiple accept={TYPES.join(',')} onChange={e => {
        const files = Array.from(e.target.files ?? [])
        e.target.value = ''
        void images.add(files)
      }} />
      <span id={hint}>{images.ids.length
        ? 'Sent to Devin AI with this request. Adds tokens beyond any estimate. Remove patient or personal data first.'
        : `Or paste or drop up to ${MAX_IMAGES} screenshots here.`}</span>
    </div>
    {images.ids.length > 0 && <ul className="image-list" aria-label="Attached images">
      {images.ids.map((id, i) => <li key={id}>
        <a href={urlOf(id)} target="_blank" rel="noreferrer" title="Open full size">
          <img src={urlOf(id)} alt={`Attached image ${i + 1}`} /></a>
        <button type="button" className="icon-btn" disabled={disabled} aria-label={`Remove image ${i + 1}`} title="Remove"
          onClick={() => {
            images.remove(id)
            requestAnimationFrame(() => button.current?.focus())
          }}><X /></button>
      </li>)}
    </ul>}
    {images.uploading && <p role="status">Attaching image...</p>}
    {images.error && <p role="alert">{images.error}</p>}
  </div>
}
