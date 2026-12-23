import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import { createPortal } from "react-dom"
import { useTranslation } from "react-i18next"
import { BLOCK_ACTIONS, possible, runAction, type BlockAction } from "../blockActions"
import { selected } from "../selection"
import { useStudio } from "../store"

/** Wo das Menü aufgeht (Fenster) und wo geteilt würde (Song) */
export interface MenuPlace {
  x: number
  y: number
  tick: number
}

/** Rand zum Fenster */
const GAP = 8

/** Kontextmenü der ausgewählten Blöcke. Pfeiltasten wandern, Esc oder ein Klick daneben schließt. */
export function BlockMenu({ place, onClose }: { place: MenuPlace; onClose: () => void }) {
  const { t } = useTranslation("tonstudio")
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: place.x, top: place.y })
  const [can] = useState(() => {
    const { song } = useStudio.getState()
    return song ? possible(song, selected(), place.tick) : null
  })

  useLayoutEffect(() => {
    const el = box.current!
    const { width, height } = el.getBoundingClientRect()
    setAt({
      left: Math.max(GAP, Math.min(place.x, window.innerWidth - width - GAP)),
      top: Math.max(GAP, Math.min(place.y, window.innerHeight - height - GAP)),
    })
    el.querySelector<HTMLElement>("button:not(:disabled)")?.focus()
  }, [place])

  function keys(e: KeyboardEvent) {
    e.stopPropagation()             // React reicht Tasten sonst an die Zeitachse weiter
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault()
      return onClose()
    }
    const all = [...box.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")]
    const now = all.indexOf(document.activeElement as HTMLElement)
    const next = { ArrowDown: now + 1, ArrowUp: now - 1 + all.length, Home: 0, End: all.length - 1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    all[next % all.length]?.focus()
  }

  const enabled = (action: BlockAction) => can !== null && (action === "paste" || action === "split" || action === "glue" || action === "release" ? can[action] : can.any)
  return createPortal(
    <div
      className="fixed inset-0 z-50" onKeyDown={keys} onContextMenu={(e) => { e.preventDefault(); onClose() }}
      onPointerDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose() }}
    >
      <div
        ref={box} role="menu" aria-label={t("blocks_menu")} style={at}
        className="fixed min-w-56 rounded-[6px] border border-[rgb(var(--hh-s-rand-hover,70_97_127))] bg-[rgb(var(--hh-s-kopf,31_42_61))] py-1 text-sm text-[#e8eef8] shadow-xl shadow-black/50"
      >
        {BLOCK_ACTIONS.map((action) => (
          <button
            key={action} type="button" role="menuitem" disabled={!enabled(action)}
            onClick={() => { onClose(); runAction(action, place.tick) }}
            className="flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left outline-none hover:bg-[#69d7ff]/15 focus-visible:bg-[#69d7ff]/20 disabled:opacity-40"
          >
            <span>{action === "mute" && can?.allMuted ? t("block_unmute") : t(`block_${action}`)}</span>
            <kbd aria-hidden className="font-sans text-xs text-[#9aa7bc]">{t(`block_key_${action}`)}</kbd>
          </button>
        ))}
      </div>
    </div>,
    document.body,
  )
}
