// Das eingecheckte Bündel backend/render/render.mjs: aktuell, lauffähig und vom Browser-Code getrennt
import { spawn } from "node:child_process"
import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { job, RATE, SECRET } from "./testJob"

const HERE = dirname(fileURLToPath(import.meta.url)), FRONTEND = join(HERE, ".."), MODULE = join(FRONTEND, "..")
const BUNDLE = join(MODULE, "backend/render/render.mjs"), LICENSES = join(MODULE, "backend/render/LICENSES.txt")
interface Built { code: string; licenses: string; files: string[]; problems: string[] }

describe("Bündel", () => {
  it("ist aktuell, sonst: node scripts/build-render.mjs --kern <Kern-Repo>/frontend", async () => {
    const { buildRender } = await import(/* @vite-ignore */ join(MODULE, "scripts/build-render.mjs")) as { buildRender: () => Promise<Built> }
    const now = await buildRender(), saved = readFileSync(BUNDLE, "utf8")
    const [, tool, sources] = now.code.split("\n"), [, savedTool, savedSources] = saved.split("\n")
    // Kein toEqual auf dem Ganzen: Ein Unterschied gäbe Megabytes aus.
    expect(savedSources, "Quellen haben sich geändert, bitte neu bauen").toBe(sources)
    expect(readFileSync(LICENSES, "utf8") === now.licenses, "Lizenzen haben sich geändert, bitte neu bauen").toBe(true)
    // Eine andere Fassung von rolldown schreibt dasselbe vielleicht anders. Dann zählen die Quellen.
    if (tool === savedTool) expect(saved === now.code, "Das Bündel weicht ab, bitte neu bauen").toBe(true)
    expect(now.problems).toEqual([])
  })

  it("enthält keine Pfade dieses Rechners und nur Bausteine von Node", () => {
    const code = readFileSync(BUNDLE, "utf8")
    expect(code.includes(MODULE)).toBe(false)
    expect([...code.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]).sort()).toEqual(["node:fs", "node:process", "node:url", "node:vm"])
  })

  /** Startet es wie der Server: eigener Prozess, geerbte Dateien, leere Umgebung */
  async function start(order: string, files: number[]): Promise<{ code: number | null; out: string }> {
    const child = spawn(process.execPath, [BUNDLE], { stdio: ["pipe", "pipe", "ignore", ...files], env: {}, cwd: "/" })
    let out = ""
    child.stdout!.on("data", (part: Buffer) => { out += part.toString() })
    child.stdin!.end(order)
    return { code: await new Promise((done) => { child.on("close", done) }), out }
  }

  it("rechnet als eigener Prozess und antwortet in genau einer Zeile", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hh-bundle-")), files: number[] = []
    try {
      writeFileSync(join(dir, "in"), Float32Array.from({ length: RATE / 2 }, (_, i) => 0.5 * Math.sin(i / 20)))
      files.push(openSync(join(dir, "out"), "w"), openSync(join(dir, "in"), "r"))
      const { code, out } = await start(JSON.stringify(job()), files)
      expect(out).toMatch(/^\{"ok":true,"frames":24000,"seconds":0\.5,"peak":0\.\d+,"silent":false\}\n$/)
      expect([code, readFileSync(join(dir, "out")).length]).toEqual([0, 24000 * 2 * 4])
    } finally {
      for (const fd of files) closeSync(fd)
      rmSync(dir, { recursive: true })
    }
  })

  it("meldet Fehler ohne Text aus dem Auftrag", async () => {
    const { code, out } = await start(JSON.stringify(job({ sounds: {} })), [])
    expect([code, out]).toEqual([1, '{"ok":false,"error":"sound_missing","at":"song.tracks[0].clips[0]"}\n'])
    expect((await start(`{"${SECRET}`, [])).out).toBe('{"ok":false,"error":"job_invalid"}\n')
  })
})

it("Der Browser-Code importiert nichts aus render/", () => {
  const files = readdirSync(FRONTEND, { recursive: true, encoding: "utf8" })
    .filter((f) => /\.(ts|tsx|js)$/.test(f) && !f.startsWith("render/") && !f.startsWith("vendor/"))
  expect(files.length).toBeGreaterThan(100)
  const found = files.flatMap((f) => [...readFileSync(join(FRONTEND, f), "utf8").matchAll(/(?:\bfrom|\bimport|\bimport\(|\bnew URL\()\s*["']([^"']+)["']/g)]
    .filter(([, name]) => name.startsWith(".") && relative(HERE, resolve(FRONTEND, dirname(f), name)).split("/")[0] !== "..")
    .map(([, name]) => `${f}: ${name}`))
  expect(found).toEqual([])
})
