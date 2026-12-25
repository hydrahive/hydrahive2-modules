// Gemeinsames Aussehen der einfachen Ansicht: große Schrift, große Flächen, wenige Farben.
const ring = "outline-none focus-visible:ring-2 focus-visible:ring-white"
const rim = "border border-[rgb(var(--hh-s-rand,52_66_92))]"
export const CARD = `rounded-2xl ${rim} bg-[rgb(var(--hh-s-box,23_32_48))] text-left hover:border-white disabled:opacity-60 ${ring}`
export const BUTTON = `rounded-xl ${rim} bg-[rgb(var(--hh-s-innen,36_48_71))] px-4 py-2.5 text-base text-[#e8eef8] hover:bg-[rgb(var(--hh-s-hebung,43_56_82))] disabled:opacity-50 ${ring}`
/** Die eine wichtige Handlung eines Kastens */
export const STRONG = `rounded-xl border border-[#69d7ff] bg-sky-700 px-5 py-3 text-lg font-bold text-white hover:bg-sky-600 disabled:opacity-50 ${ring}`
export const HALT = `rounded-xl border border-rose-300 bg-rose-700 px-5 py-3 text-lg font-bold text-white hover:bg-rose-600 ${ring}`
/** Wie `BUTTON`, aber gewählt */
export const CHOSEN = `rounded-xl border border-white bg-white px-4 py-2.5 text-base font-bold text-[#08111c] disabled:opacity-50 ${ring}`
export const SOFT = "text-[#b9c5d8]"
export const INPUT = `rounded-xl ${rim} bg-[rgb(var(--hh-s-tief,14_20_31))] px-3 py-2.5 text-base text-[#e8eef8] ${ring}`
export const ALERT = "rounded-xl border border-rose-400/50 bg-rose-500/10 px-4 py-3 text-base text-rose-100"
export const PLAIN = `rounded-lg px-2 py-1.5 text-base ${SOFT} underline-offset-4 hover:text-white hover:underline ${ring}`
