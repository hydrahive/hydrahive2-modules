import { useEffect, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { AdminDialog } from "@/features/cockpit/admin/ui/AdminDialog"
import { ModalPortal } from "@/shared/ModalPortal"

interface Props {
  title: string
  children: ReactNode
  footer: ReactNode
  onClose: () => void
}

/** Dialog des Kerns (Fokus bleibt drin und kehrt zurück), dazu Schließen mit Escape. */
export function StudioDialog({ title, children, footer, onClose }: Props) {
  const { t } = useTranslation("tonstudio")
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [onClose])
  return (
    <ModalPortal>
      <AdminDialog title={title} eyebrow={t("title")} onClose={onClose} closeLabel={t("close")} footer={footer}>{children}</AdminDialog>
    </ModalPortal>
  )
}
