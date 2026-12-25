// Einstieg des Render-Programms: Auftrag als JSON auf stdin, genau eine Zeile JSON auf stdout. Gebaut wird daraus
// backend/render/render.mjs, siehe scripts/build-render.mjs.
import { writeSync } from "node:fs"
import process from "node:process"
import { answer, type Answer } from "./program"
import { asRenderError, type RenderError } from "./renderError"

// Die Bibliotheken schreiben manchmal etwas in die Konsole. Auf stdout darf nur die Antwort stehen.
for (const name of ["log", "info", "debug", "warn", "error", "table", "group", "groupCollapsed", "groupEnd"] as const) console[name] = () => {}

/** Einzelheiten nur auf stderr: Sie können Texte und Pfade enthalten. */
function report(error: RenderError): void {
  const { cause } = error
  process.stderr.write(`${error.stack ?? error}\n${cause instanceof Error ? cause.stack : ""}\n`)
}

function finish(result: Answer): never {
  writeSync(1, `${JSON.stringify(result)}\n`)
  process.exit(result.ok ? 0 : 1)
}

process.on("uncaughtException", (e) => {
  const error = asRenderError(e)
  report(error)
  finish({ ok: false, error: error.code })
})
finish(await answer(process.stdin, report))
