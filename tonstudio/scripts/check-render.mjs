// Prüft das fertige Render-Programm mit der Node-Fassung, die dieses Skript ausführt: node scripts/check-render.mjs
// Gerechnet wird der Beispielsong mit der mitgelieferten Klangbank, gestartet wie vom Server: eigener Prozess, leere Umgebung,
// Dateien nur als geerbte Deskriptoren, Speichergrenze.
import { spawn } from "node:child_process"
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const MODULE = join(dirname(fileURLToPath(import.meta.url)), ".."), RATE = 48000
/** Gemessen mit Node 22. Andere Fassungen dürfen nur in der Rundung abweichen. */
const EXPECTED = { peak: 0.6532397270202637, loudness: 0.0627804547922021 }
const CLOSE = 1e-4

const draft = JSON.parse(readFileSync(join(MODULE, "tests/song_templates.json"), "utf8")).example
const song = { ...draft, format: "hydrahive.song", format_version: 2, id: "check", version: 1 }
/** Ganzer Song und 2 s Ausklang als Taktbereich: So ist die Länge fest und hängt nicht davon ab, wann es still wird. */
const ticksPerSecond = (song.ppq * song.bpm) / 60, to_tick = song.sections.at(-1).tick_end + 2 * ticksPerSecond, to = to_tick / ticksPerSecond
const folder = mkdtempSync(join(tmpdir(), "render-")), file = join(folder, "mix.f32le")
const files = [openSync(file, "w"), openSync(join(MODULE, "backend/assets/FluidR3Mono_GM.sf3"), "r")]
const front = join(MODULE, "frontend")
const job = {
  song, range: { from_tick: 0, to_tick }, sampleRate: RATE, output: 3, banks: { builtin: 4 }, sounds: {},
  worklets: {
    synth: join(front, "vendor/spessasynth/lib/spessasynth_processor.min.js"), dynamics: join(front, "engine/dynamics.worklet.js"),
    stretch: join(front, "vendor/signalsmith/SignalsmithStretch.js"),
  },
}
try {
  const start = performance.now()
  const child = spawn(process.execPath, ["--max-old-space-size=1024", join(MODULE, "backend/render/render.mjs")], { stdio: ["pipe", "pipe", "inherit", ...files], env: {}, cwd: "/" })
  let text = ""
  child.stdout.on("data", (part) => { text += part })
  child.stdin.end(JSON.stringify(job))
  const code = await new Promise((done) => child.on("close", done)), seconds = (performance.now() - start) / 1000
  const answer = JSON.parse(text), bytes = readFileSync(file), values = new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
  let sum = 0
  for (const v of values) sum += v * v
  const loudness = Math.sqrt(sum / values.length), frames = Math.round(to * RATE)
  console.log(`Node ${process.version}: ${to.toFixed(1)} s Klang in ${seconds.toFixed(1)} s, Spitze ${answer.peak}, Mittel ${loudness}`)
  if (code !== 0 || !answer.ok || answer.silent || answer.frames !== frames || values.length !== 2 * frames) throw new Error(`Der Render ist gescheitert: ${text}`)
  if (!(Math.abs(answer.peak - EXPECTED.peak) < CLOSE && Math.abs(loudness - EXPECTED.loudness) < CLOSE)) throw new Error("Der Klang weicht vom erwarteten ab")
} finally {
  files.forEach((fd) => closeSync(fd))
  rmSync(folder, { recursive: true })
}
