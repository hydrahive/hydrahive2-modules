import { useState } from "react"
import { useTranslation } from "react-i18next"
import { AlertTriangle, CheckCircle2, Loader2, Play, Power, RotateCw, Server, Trash2, XCircle } from "lucide-react"
import { serverApi } from "../api"
import { useServer } from "../useServer"

const STEPS = ["preflight", "downloading", "creating", "waiting_ip", "waiting_ha", "onboarding"] as const

const btn =
  "flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-[#e8eef8] disabled:opacity-40 " +
  "bg-[rgb(var(--hh-s-innen,17_24_39))] hover:bg-[rgb(var(--hh-s-hebung,27_37_54))]"
const primary =
  "flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium text-sky-100 disabled:opacity-40 " +
  "border border-sky-400/40 bg-sky-500/20 hover:bg-sky-500/30"

export function ServerPanel({ onChanged }: { onChanged?: () => void }) {
  const { t } = useTranslation("homeassistant")
  const s = useServer()
  const [activate, setActivate] = useState(true)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [creds, setCreds] = useState<{ username: string; password: string } | null>(null)

  const errText = (code: string | null, params: Record<string, unknown> | null) =>
    code ? t(`server.err.${code}`, { ...(params ?? {}), defaultValue: code }) : ""

  if (s.loading) return <div className="h-24 rounded-xl bg-[rgb(var(--hh-s-box,21_28_43)/0.5)] animate-pulse" />

  const srv = s.server
  const box = "rounded-xl border border-[rgb(var(--hh-s-rand,42_54_75))] bg-[rgb(var(--hh-s-box,21_28_43))] p-4 space-y-3"

  // ---- Noch nichts eingerichtet --------------------------------------------
  if (!srv) {
    return (
      <section className={box} data-testid="ha-server-empty">
        <div className="flex items-center gap-2 text-[#e8eef8]">
          <Server size={18} /> <h2 className="font-medium">{t("server.title")}</h2>
        </div>
        <p className="text-sm text-[#9aa7bc]">{t("server.intro")}</p>
        {s.preflight && (
          <ul className="space-y-1.5" data-testid="ha-preflight">
            {s.preflight.checks.filter((c) => c.required || !c.ok).map((c) => (
              <li key={c.id} className="flex items-start gap-2 text-sm">
                {c.ok ? <CheckCircle2 size={15} className="mt-0.5 text-emerald-400" />
                      : <XCircle size={15} className="mt-0.5 text-rose-400" />}
                <div>
                  <span className="text-[#e8eef8]">{t(`server.check.${c.id}`, { defaultValue: c.id })}</span>
                  <span className="text-[#9aa7bc]"> — {c.detail}</span>
                  {!c.ok && c.hint && <div className="text-xs text-rose-300/80">{c.hint}</div>}
                </div>
              </li>
            ))}
          </ul>
        )}
        <label className="flex items-center gap-2 text-sm text-[#c8d2df]">
          <input type="checkbox" checked={activate} onChange={(e) => setActivate(e.target.checked)} />
          {t("server.activate_after")}
        </label>
        {s.error && <p className="text-sm text-rose-300">{s.error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className={btn} onClick={() => void s.check()} disabled={s.acting}>
            {t("server.check_btn")}
          </button>
          <button className={primary} disabled={s.acting || (s.preflight !== null && !s.preflight.ok)}
            onClick={() => void s.setup(activate).then(() => onChanged?.())}>
            <Play size={15} /> {t("server.setup_btn")}
          </button>
        </div>
        <p className="text-xs text-[#9aa7bc]">{t("server.setup_note")}</p>
      </section>
    )
  }

  // ---- Einrichtung laeuft ----------------------------------------------------
  if (s.running) {
    const idx = Math.max(0, STEPS.indexOf(srv.status as (typeof STEPS)[number]))
    return (
      <section className={box} data-testid="ha-server-running">
        <div className="flex items-center gap-2 text-[#e8eef8]">
          <Loader2 size={18} className="animate-spin" /> <h2 className="font-medium">{t("server.running_title")}</h2>
        </div>
        <ol className="space-y-1.5">
          {STEPS.map((st, i) => (
            <li key={st} className={`flex items-center gap-2 text-sm ${i < idx ? "text-emerald-300" : i === idx ? "text-[#e8eef8]" : "text-[#9aa7bc]"}`}>
              {i < idx ? <CheckCircle2 size={14} /> : i === idx ? <Loader2 size={14} className="animate-spin" /> : <span className="w-3.5" />}
              {t(`server.step.${st}`)}
              {i === idx && srv.status === "downloading" && <span className="text-xs text-[#9aa7bc]">{srv.progress}%</span>}
            </li>
          ))}
        </ol>
        <p className="text-xs text-[#9aa7bc]">{t("server.running_note")}</p>
      </section>
    )
  }

  // ---- Fehler ---------------------------------------------------------------------
  if (srv.status === "error") {
    return (
      <section className="rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 space-y-3" data-testid="ha-server-error">
        <div className="flex items-start gap-2 text-rose-200">
          <AlertTriangle size={18} className="mt-0.5 shrink-0" />
          <div>
            <h2 className="font-medium">{t("server.error_title")}</h2>
            <p className="text-sm text-rose-300">{errText(srv.error_code, srv.error_params)}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <button className={primary} disabled={s.acting} onClick={() => void s.setup(srv.detail?.activate ?? true)}>
            <RotateCw size={15} /> {t("server.retry_btn")}
          </button>
          <button className={btn} disabled={s.acting} onClick={() => void s.remove()}>
            <Trash2 size={15} /> {t("server.reset_btn")}
          </button>
        </div>
      </section>
    )
  }

  // ---- Fertig ------------------------------------------------------------------
  const url = srv.url ?? null
  const stopped = srv.want_running === 0
  return (
    <section className={box} data-testid="ha-server-ready">
      <div className="flex items-center gap-2 text-[#e8eef8]">
        <Server size={18} /> <h2 className="font-medium">{t("server.title")}</h2>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-xs ${stopped ? "bg-amber-500/15 text-amber-300" : "bg-emerald-500/15 text-emerald-300"}`}>
          {stopped ? t("server.state_stopped") : t("server.state_running")}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-[#9aa7bc]">{t("server.address")}</dt>
        <dd className="text-[#e8eef8]">{url ? <a className="text-sky-300 hover:underline" href={url} target="_blank" rel="noreferrer">{url}</a> : "—"}</dd>
        <dt className="text-[#9aa7bc]">{t("server.version")}</dt>
        <dd className="text-[#e8eef8]">HA {srv.ha_version ?? "?"} · HAOS {srv.haos_version ?? "?"}</dd>
        <dt className="text-[#9aa7bc]">{t("server.connection")}</dt>
        <dd className="text-[#e8eef8]">
          {srv.detail?.activated ? t("server.connected") : (
            <button className="text-sky-300 hover:underline" disabled={s.acting}
              onClick={() => void s.activate().then(() => onChanged?.())}>{t("server.use_btn")}</button>
          )}
        </dd>
      </dl>
      {s.error && <p className="text-sm text-rose-300">{s.error}</p>}
      <div className="flex flex-wrap gap-2">
        {stopped
          ? <button className={btn} disabled={s.acting} onClick={() => void s.power("start")}><Play size={15} />{t("server.start_btn")}</button>
          : <button className={btn} disabled={s.acting} onClick={() => void s.power("stop")}><Power size={15} />{t("server.stop_btn")}</button>}
        <button className={btn} disabled={s.acting || stopped} onClick={() => void s.power("restart")}><RotateCw size={15} />{t("server.restart_btn")}</button>
        <button className={btn} disabled={s.acting}
          onClick={() => void serverApi.credentials().then(setCreds).catch(() => undefined)}>{t("server.creds_btn")}</button>
        <button className={`${btn} ml-auto`} disabled={s.acting} onClick={() => setConfirmRemove(true)}>
          <Trash2 size={15} /> {t("server.remove_btn")}
        </button>
      </div>
      {creds && (
        <div className="rounded-lg bg-[rgb(var(--hh-s-innen,17_24_39))] p-3 text-sm space-y-1" data-testid="ha-creds">
          <div><span className="text-[#9aa7bc]">{t("server.user")}: </span><code>{creds.username}</code></div>
          <div><span className="text-[#9aa7bc]">{t("server.password")}: </span><code>{creds.password}</code></div>
          <button className="text-xs text-sky-300 hover:underline" onClick={() => setCreds(null)}>{t("server.hide")}</button>
        </div>
      )}
      {confirmRemove && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 space-y-2" role="alertdialog">
          <p className="text-sm text-rose-200">{t("server.remove_confirm")}</p>
          <div className="flex gap-2">
            <button className={btn} onClick={() => setConfirmRemove(false)}>{t("server.cancel")}</button>
            <button className="flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-2 text-sm text-rose-100"
              disabled={s.acting}
              onClick={() => void s.remove().then(() => { setConfirmRemove(false); setCreds(null); onChanged?.() })}>
              <Trash2 size={15} /> {t("server.remove_do")}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
