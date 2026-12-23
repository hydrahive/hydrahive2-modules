import { memo, useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react"
import { useTranslation } from "react-i18next"
import { CockpitButton } from "@/features/cockpit/CockpitButton"
import type { Section } from "../types"
import { gripAction } from "./gripKeys"
import { InlineName } from "./InlineName"
import type { Place } from "./Menu"
import { position, usePlayer } from "./player"
import { focusItem, useReorder } from "./reorder"
import { dropSection, nameSection, newSection, runSection, type SectionAction } from "./sectionActions"
import { SectionMenu } from "./SectionMenu"
import { useSectionMenu } from "./sectionMenuStore"
import { useStudio } from "./store"
import { SECTION_COLORS } from "./timeline/draw"

const MAX_NAME = 80
const DROP = "absolute -top-0.5 h-[calc(100%+4px)] w-[3px] rounded-full bg-[#69d7ff]"

/** Wievielter gleicher Abschnitt in Folge („Refrain ×2“)? Gleich heißt: gleicher Name und gleiche Art direkt daneben. */
export function runsOf(sections: readonly Section[]): { nth: number; of: number }[] {
  const out: { nth: number; of: number }[] = []
  for (let i = 0; i < sections.length;) {
    let n = 1
    while (sections[i + n]?.name === sections[i].name && sections[i + n].kind === sections[i].kind) n++
    for (let k = 1; k <= n; k++) out.push({ nth: k, of: n })
    i += n
  }
  return out
}

/** Songablauf als Liste: Ziehen, Tasten und Menü stellen den Song mit allen Spuren um. */
export const SectionFlow = memo(function SectionFlow({ sections }: { sections: Section[] }) {
  const { t } = useTranslation("tonstudio")
  const loop = usePlayer((s) => s.loop)
  const list = useRef<HTMLOListElement>(null)
  const { drag, start } = useReorder(list, "x", (id, gap) => dropSection(id, gap))
  const { menu, naming } = useSectionMenu()
  const setNaming = (id: string | null) => useSectionMenu.setState({ naming: id })
  const openMenu = (id: string, place: Place) => useSectionMenu.setState({ menu: { id, place } })
  const focusNext = useRef<string | number | null>(null)
  const [, redraw] = useState(0)
  const focusLater = useCallback((what: string | number) => {
    focusNext.current = what
    redraw((n) => n + 1)
  }, [])
  useLayoutEffect(() => {
    const next = focusNext.current
    if (next === null) return
    focusNext.current = null
    focusItem(list.current, typeof next === "number" ? next : sections.findIndex((s) => s.id === next))
  })

  function act(id: string, action: SectionAction, held = false) {
    const at = sections.findIndex((s) => s.id === id)
    runSection(action, id, held)
    // Beim Umstellen kann der Abschnitt eine neue ID bekommen, sein Platz ist sicher
    const now = useStudio.getState().song?.sections ?? []
    const found = now.findIndex((s) => s.id === id)
    useSectionMenu.setState({ menu: null })
    focusLater(action === "delete" || action === "marker" || found < 0 ? at : found)
  }

  function keys(e: KeyboardEvent<HTMLElement>, id: string, index: number) {
    const action = gripAction(e, "x", index)
    if (action === "rename") setNaming(id)
    else if (action === "delete") act(id, e.shiftKey ? "delete" : "marker")
    else if (action === "ghost") act(id, "double")
    else if (action === "group" || action === "ungroup") return
    else if (action) act(id, action === "back" ? "earlier" : action === "on" ? "later" : action, e.repeat)
  }

  const below = (el: Element): Place => {
    const r = el.getBoundingClientRect()
    return { x: r.left, y: r.bottom + 2 }
  }

  const runs = runsOf(sections)
  const open = sections.findIndex((s) => s.id === menu?.id)
  return (
    <section aria-label={t("flow")} className="flex shrink-0 items-start gap-3 rounded-[6px] border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-box,23_32_48))] px-3 py-1.5">
      <h3 className="shrink-0 pt-1 text-xs font-bold text-[#9aa7bc]">{t("flow")}</h3>
      {sections.length === 0 ? <p className="flex-1 pt-1 text-xs text-[#9aa7bc]">{t("flow_empty")}</p> : (
        <ol ref={list} aria-label={t("flow_list")} className="flex max-h-24 min-w-0 flex-1 flex-wrap gap-1.5 overflow-y-auto py-0.5">
          {sections.map((section, i) => {
            const { id, kind } = section
            const name = section.name || t(`kind_${kind}`)
            const { nth, of } = runs[i]
            return (
              <li key={id} data-item={id} aria-label={name} className={`relative flex ${drag?.id === id ? "opacity-50" : ""}`}>
                {drag?.gap === i && <span aria-hidden className={`${DROP} -left-[5px]`} />}
                {naming === id ? (
                  <InlineName value={section.name} label={t("section_name")} maxLength={MAX_NAME} className="h-6 w-40" onDone={(next) => {
                    if (next !== null) nameSection(id, next)
                    setNaming(null)
                    if (document.activeElement === document.body || list.current?.contains(document.activeElement)) focusLater(id)
                  }} />
                ) : (
                  <button
                    type="button" data-grip aria-haspopup="menu" aria-label={t("flow_grip", { name, number: i + 1 })} title={`${name} · ${t("flow_hint")}`}
                    style={{ borderLeftColor: SECTION_COLORS[kind], backgroundColor: `${SECTION_COLORS[kind]}30` }}
                    className="flex h-6 max-w-48 cursor-grab touch-none items-center gap-1.5 rounded-[4px] border border-l-4 border-white/10 px-2 text-xs text-[#e8eef8] outline-none hover:border-white/30 focus-visible:ring-2 focus-visible:ring-[#69d7ff] active:cursor-grabbing"
                    onPointerDown={(e) => start(e, id)} onKeyDown={(e) => keys(e, id, i)}
                    onClick={(e) => openMenu(id, below(e.currentTarget))}
                    onContextMenu={(e) => { e.preventDefault(); openMenu(id, below(e.currentTarget)) }}
                  >
                    <span className="truncate">{name}</span>
                    {of > 1 && <span className="shrink-0 text-[11px] text-[#9aa7bc]">{nth === 1 ? `×${of}` : `${nth}/${of}`}</span>}
                  </button>
                )}
                {drag?.gap === i + 1 && i === sections.length - 1 && <span aria-hidden className={`${DROP} -right-[5px]`} />}
              </li>
            )
          })}
        </ol>
      )}
      <CockpitButton
        className="shrink-0 px-2 py-0.5" title={loop ? t("section_add_loop") : t("section_add_here")}
        onClick={() => {
          const id = newSection(position(), usePlayer.getState().loop)
          if (id) setNaming(id)
        }}
      >+ {t("section_add")}</CockpitButton>
      {menu && open >= 0 && (
        <SectionMenu
          section={sections[open]} index={open} count={sections.length} place={menu.place}
          onClose={() => { useSectionMenu.setState({ menu: null }); focusLater(menu.id) }}
          onRename={() => { focusNext.current = null; setNaming(menu.id) }}
          onAction={(action) => act(menu.id, action)}
        />
      )}
    </section>
  )
})
