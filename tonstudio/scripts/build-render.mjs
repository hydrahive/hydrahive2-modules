// Baut das Render-Programm: frontend/render/main.ts samt Klangmotor und Bibliotheken in eine Datei, backend/render/render.mjs.
// Installierte Module haben keinen Bau-Schritt für Node, deshalb ist das Ergebnis eingecheckt. Nach jeder Änderung an engine/, core/
// oder render/ neu bauen, frontend/render/bundle.test.ts erinnert daran.
//
//   node scripts/build-render.mjs --kern <Kern-Repo>/frontend
//
// `--kern` sagt, wo rolldown liegt. Ohne Angabe sucht Node es ab diesem Ordner aufwärts, so ist es in den Tests.
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

const MODULE = realpathSync(join(dirname(fileURLToPath(import.meta.url)), ".."))
export const BUNDLE = join(MODULE, "backend/render/render.mjs")
export const LICENSES = join(MODULE, "backend/render/LICENSES.txt")

/** Im Browser kommen die Adressen der Worklets vom Bauen, hier aus dem Auftrag. */
const workletPaths = {
  name: "worklet-paths",
  resolveId(source, importer) {
    if (importer && resolve(dirname(importer), source) === join(MODULE, "frontend/workletUrl")) return join(MODULE, "frontend/render/workletPaths.ts")
  },
}

/** Baut im Speicher, geschrieben wird nichts. `kern`: Ordner, ab dem rolldown gesucht wird */
export async function buildRender(kern = MODULE) {
  const found = createRequire(join(resolve(kern), "package.json"))
  const { rolldown, VERSION } = await import(pathToFileURL(found.resolve("rolldown")).href)
  const problems = []
  // `cwd` und `tsconfig: false`: Das Ergebnis darf nicht davon abhängen, wo das Repo liegt.
  const build = await rolldown({
    input: join(MODULE, "frontend/render/main.ts"), cwd: MODULE, platform: "node", tsconfig: false, plugins: [workletPaths], transform: { target: "node20" },
    onLog: (level, log) => { if (level === "warn") problems.push(log.message) },
  })
  const { output } = await build.generate({ format: "esm", codeSplitting: false, sourcemap: false, comments: { legal: true, annotation: false, jsdoc: false } })
  await build.close()
  if (output.length !== 1) throw new Error(`Eine Datei erwartet, nicht ${output.length}`)
  const [chunk] = output
  const outside = chunk.imports.filter((name) => !name.startsWith("node:"))
  if (outside.length > 0) throw new Error(`Diese Importe sind nicht im Bündel: ${outside.join(", ")}`)
  const files = chunk.moduleIds.filter((id) => existsSync(id)).map((id) => relative(MODULE, id)).sort()
  const code = `// Erzeugt von scripts/build-render.mjs, nicht von Hand ändern. Lizenzen: LICENSES.txt\n// rolldown ${VERSION}\n// Quellen ${fingerprint(files)}\n${chunk.code}`
  return { code, licenses: licensesOf(files), files, problems }
}

/** Prüfsumme über alles, was im Bündel steckt. Sie gilt auch dann, wenn eine andere Fassung von rolldown es anders schreibt. */
function fingerprint(files) {
  const hash = createHash("sha256")
  for (const file of files) hash.update(`${file}\0`).update(readFileSync(join(MODULE, file))).update("\0")
  return hash.digest("hex")
}

/** Lizenztexte aller Bibliotheken im Bündel, dazu die der übertragenen Teile aus Chromium, die in den Quelltexten stehen */
function licensesOf(files) {
  const parts = new Map()
  for (const file of files) {
    if (file.startsWith("frontend/vendor/")) {
      const license = join(dirname(file), "LICENSE")
      // Hinweise auf weitere Urheber stehen dort nur im Quelltext, beim Bündeln gehen sie verloren.
      const notes = new Set(readFileSync(join(MODULE, file), "utf8").match(/\/\*(?:(?!\*\/)[\s\S])*@license[\s\S]*?\*\//g))
      if (notes.size > 0) parts.set(file, [`Hinweise aus ${file}`, [...notes].join("\n\n")])
      parts.set(license, [`${dirname(file).replace("frontend/vendor/", "")} (Herkunft und Version: frontend/vendor/spessasynth/HERKUNFT.md)`, readFileSync(join(MODULE, license), "utf8")])
      continue
    }
    const source = readFileSync(join(MODULE, file), "utf8")
    if (!source.includes("Redistribution and use in source")) continue
    const text = source.match(/\/\*\n \* Copyright[\s\S]*?\*\//)?.[0] ?? source.match(/\/\/ Copyright[^\n]*\n(?:\/\/[^\n]*\n)+/)?.[0]
    if (!text) throw new Error(`Lizenztext nicht gefunden: ${file}`)
    parts.set(file, [`Teile aus Chromium in ${file}`, text])
  }
  const head = "Lizenzen der Bibliotheken und übertragenen Teile in render.mjs. Zum Bündeln sind die Dateien zusammengefügt und Ungenutztes ist entfernt.\n"
  return head + [...parts.values()].map(([title, text]) => `\n${"=".repeat(100)}\n${title}\n${"=".repeat(100)}\n\n${text.trim()}\n`).join("")
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const at = process.argv.indexOf("--kern")
  const { code, licenses, files, problems } = await buildRender(at > 0 ? process.argv[at + 1] : undefined)
  mkdirSync(dirname(BUNDLE), { recursive: true })
  writeFileSync(BUNDLE, code)
  writeFileSync(LICENSES, licenses)
  for (const problem of problems) console.warn(problem.slice(0, 300))
  console.log(`${relative(MODULE, BUNDLE)}: ${Buffer.byteLength(code)} Bytes aus ${files.length} Dateien`)
}
