import { useEffect, useMemo, useRef, useState, type RefObject } from "react"
import { useTranslation } from "react-i18next"
import { imageName } from "../jobView"
import { inputCls } from "./ui"

interface Props {
  images: string[]
  picked: string
  onPick: (path: string) => void
  thumb: (path: string) => string
}

/** Vorschau, die erst lädt, wenn die Kachel im Scrollfeld sichtbar wird (IntersectionObserver mit dem Feld als Wurzel –
 *  `loading="lazy"` allein greift in verschachtelten Scrollbereichen nicht verlässlich, im Echtlauf luden alle 61 sofort). */
function LazyThumb({ src, alt, root }: { src: string; alt: string; root: RefObject<HTMLDivElement | null> }) {
  const ref = useRef<HTMLImageElement>(null)
  const [show, setShow] = useState(typeof IntersectionObserver === "undefined")
  useEffect(() => {
    if (show || !ref.current) return
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setShow(true); io.disconnect() }
    }, { root: root.current, rootMargin: "120px" })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [show, root])
  return (
    <img ref={ref} src={show ? src : undefined} data-src={src} alt={alt} className="h-full w-full object-contain pb-4"
      onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden" }} />
  )
}

/** Bildauswahl mit Vorschau: Kacheln aus `images/thumb` (Server verkleinert) in einem eigenen Scrollbereich, der den
 *  freien Platz der Leiste füllt – viele Bilder = scrollen statt klicken, die Einstellungen darunter bleiben sichtbar. Vorschauen laden erst,
 *  wenn sie ins Feld scrollen (`LazyThumb`); der Server liefert höchstens 200 Bilder (`image_list.MAX_RESULTS`). */
export function ImagePicker({ images, picked, onPick, thumb }: Props) {
  const { t } = useTranslation("bild3d")
  const [q, setQ] = useState("")
  const box = useRef<HTMLDivElement>(null)
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return needle ? images.filter((p) => p.toLowerCase().includes(needle)) : images
  }, [images, q])

  if (images.length === 0) return <p className="text-xs text-[#7f8ba0]">{t("studio.create_pick_empty")}</p>
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2" data-testid="bild3d-imagepicker">
      {images.length > 8 && (
        <input type="search" value={q} className={`${inputCls} shrink-0`} onChange={(e) => setQ(e.target.value)} placeholder={t("studio.create_search")}
          aria-label={t("studio.create_search")} />
      )}
      <div ref={box} className="min-h-[120px] flex-1 overflow-y-auto overscroll-contain rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] p-1.5 pr-1 [scrollbar-color:#69d7ff80_transparent] [scrollbar-width:thin]"
        data-testid="bild3d-imagepicker-scroll">
        <div className="grid grid-cols-3 gap-1.5">
          {list.map((p) => (
            <button key={p} type="button" onClick={() => onPick(p === picked ? "" : p)} title={p} aria-pressed={p === picked}
              data-image={p}
              className={`group relative aspect-square overflow-hidden rounded-[4px] border bg-[#20242c] ${
                p === picked ? "border-[#69d7ff] ring-2 ring-[#69d7ff]/60" : "border-[rgb(var(--hh-s-rand,42_54_75))] hover:border-[#69d7ff]/50"}`}>
              <LazyThumb src={thumb(p)} alt={imageName(p)} root={box} />
              <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1 py-0.5 text-left text-[10px] text-[#e8eef8]">
                {imageName(p)}
              </span>
            </button>
          ))}
        </div>
        {list.length === 0 && <p className="p-1 text-xs text-[#7f8ba0]">{t("studio.create_search_none")}</p>}
      </div>
      <p className="shrink-0 text-[11px] text-[#7f8ba0]">{t("studio.create_count", { count: list.length, total: images.length })}</p>
    </div>
  )
}
