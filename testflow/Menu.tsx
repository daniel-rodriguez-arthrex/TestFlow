import React, {useCallback, useEffect, useId, useRef} from 'react'
import {Ellipsis} from 'lucide-react'

/** Less common actions behind one button. Popover gives us Escape, outside click and no clipping. */
export function Menu({label, alert = false, children}: {label: string; alert?: boolean; children: React.ReactNode}) {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)

  // Follow the button if the page moves, and close once it has scrolled away.
  const place = useCallback(() => {
    if (!button.current || !panel.current) return
    const at = button.current.getBoundingClientRect()
    if (at.bottom < 0 || at.top > window.innerHeight) return panel.current.hidePopover()
    const above = at.bottom + 220 > window.innerHeight
    Object.assign(panel.current.style, {
      right: `${Math.max(8, document.documentElement.clientWidth - at.right)}px`,
      top: above ? 'auto' : `${at.bottom + 4}px`,
      bottom: above ? `${window.innerHeight - at.top + 4}px` : 'auto',
    })
  }, [])
  useEffect(() => () => window.removeEventListener('scroll', place, true), [place])

  function toggle(e: React.ToggleEvent<HTMLDivElement>) {
    if (e.newState !== 'open') return window.removeEventListener('scroll', place, true)
    place()
    window.addEventListener('scroll', place, {capture: true, passive: true})
  }

  return <>
    <button ref={button} className="icon-btn menu-btn" aria-label={label} title={label} popoverTarget={id}>
      <Ellipsis />
      {alert && <span className="menu-alert" aria-hidden="true" />}
    </button>
    <div ref={panel} id={id} popover="auto" className="menu" onBeforeToggle={toggle} onClick={() => panel.current?.hidePopover()}>{children}</div>
  </>
}
