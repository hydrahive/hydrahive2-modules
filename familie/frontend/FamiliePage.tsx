import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { api } from "@/shared/api-client"
import { EmptyState } from "@/shared/EmptyState"
import { CockpitShell } from "@/features/cockpit/CockpitShell"
import { CockpitTopbar } from "@/features/cockpit/CockpitTopbar"
import leerBild from "./assets/leer.webp"

interface Me {
  linked: boolean
  hinweis: string | null
  person: { id: number; name: string; color: string } | null
  is_admin: boolean
}

/** Teil 1: nur Grundgerüst. Kalender und Termine folgen in Teil 2. */
export function FamiliePage() {
  const { t } = useTranslation("familie")
  const [me, setMe] = useState<Me | null>(null)
  const [error, setError] = useState(false)

  const load = useCallback(() => {
    setError(false)
    api.get<Me>("/modules/familie/me").then(setMe).catch(() => setError(true))
  }, [])
  useEffect(load, [load])

  let content
  if (error) {
    content = (
      <EmptyState src={leerBild} title={t("error")}>
        <button type="button" onClick={load}
          className="rounded-[4px] border border-[#33425a] px-3 py-2 text-xs font-bold text-[#d4deeb] hover:border-[#5b7190]">
          {t("retry")}
        </button>
      </EmptyState>
    )
  } else if (!me) {
    content = <p className="py-10 text-center text-sm text-[#9aa7bc]">{t("loading")}</p>
  } else if (!me.linked && !me.is_admin) {
    content = <EmptyState src={leerBild} title={t("notLinkedTitle")} hint={t("notLinkedHint")} />
  } else {
    content = (
      <>
        {me.person && (
          <p className="mb-4 flex items-center gap-2 text-sm text-[#9aa7bc]">
            <span className="h-3 w-3 rounded-full" style={{ backgroundColor: me.person.color }} />
            {t("youAre", { name: me.person.name })}
          </p>
        )}
        <EmptyState src={leerBild} title={t("placeholderTitle")} hint={t("placeholderHint")} />
      </>
    )
  }

  return (
    <CockpitShell title={t("title")} className="flex h-full min-h-0 flex-col overflow-hidden bg-[rgb(var(--hh-s-grund,8_11_17))]" hideHeader>
      <CockpitTopbar active="/familie" context={t("subtitle")} />
      <main className="min-h-0 flex-1 overflow-y-auto p-[10px]">
        <div className="mx-auto max-w-7xl">
          <header className="mb-4">
            <h1 className="text-xl font-black tracking-tight text-[#e8eef8]">{t("title")}</h1>
            <p className="mt-1 text-sm text-[#9aa7bc]">{t("subtitle")}</p>
          </header>
          {content}
        </div>
      </main>
    </CockpitShell>
  )
}
