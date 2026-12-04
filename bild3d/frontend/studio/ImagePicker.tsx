import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { imageName } from "../jobView"
import { inputCls } from "./ui"

interface Props {
  images: string[]
  picked: string
  onPick: (path: string) => void
  thumb: (path: string) => string
}

const PAGE = 24

/** Bildauswahl mit Vorschau: Kacheln aus `images/thumb` (Server verkleinert), Suchfeld bei vielen Bildern, gewählte
 *  Kachel hervorgehoben. Bilder laden träge (`loading="lazy"`), es werden zuerst 24 gezeigt. */
export function ImagePicker({ images, picked, onPick, thumb }: Props) {
  const { t } = useTranslation("bild3d")
  const [q, setQ] = useState("")
  const [shown, setShown] = useState(PAGE)
  useEffect(() => { setShown(PAGE) }, [q, images])
  const list = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return needle ? images.filter((p) => p.toLowerCase().includes(needle)) : images
  }, [images, q])

  if (images.length === 0) return <p className="text-xs text-[#7f8ba0]">{t("studio.create_pick_empty")}</p>
  return (
    <div className="space-y-2" data-testid="bild3d-imagepicker">
      {images.length > 8 && (
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("studio.create_search")}
          aria-label={t("studio.create_search")} className={inputCls} />
      )}
      <div className="grid grid-cols-3 gap-1.5">
        {list.slice(0, shown).map((p) => (
          <button key={p} type="button" onClick={() => onPick(p === picked ? "" : p)} title={p} aria-pressed={p === picked}
            data-image={p}
            className={`group relative aspect-square overflow-hidden rounded-[4px] border bg-[#20242c] ${
              p === picked ? "border-[#69d7ff] ring-2 ring-[#69d7ff]/60" : "border-[rgb(var(--hh-s-rand,42_54_75))] hover:border-[#69d7ff]/50"}`}>
            <img src={thumb(p)} alt={imageName(p)} loading="lazy" className="h-full w-full object-contain pb-4"
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden" }} />
            <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-1 py-0.5 text-left text-[10px] text-[#e8eef8]">
              {imageName(p)}
            </span>
          </button>
        ))}
      </div>
      {list.length === 0 && <p className="text-xs text-[#7f8ba0]">{t("studio.create_search_none")}</p>}
      {list.length > shown && (
        <button type="button" onClick={() => setShown((n) => n + PAGE)}
          className="w-full rounded-[4px] border border-[rgb(var(--hh-s-rand,42_54_75))] px-2 py-1 text-xs text-[#c9d3e3] hover:bg-white/5">
          {t("studio.create_more", { count: list.length - shown })}
        </button>
      )}
    </div>
  )
}
