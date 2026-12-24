// Anzeige der Absenkung durch den Limiter. Reine Funktionen.

/** So viel dB füllen den Balken */
export const REDUCTION_MAX = 24
/** So schnell geht die Anzeige zurück, in dB je Sekunde. Mehr Absenkung zeigt sie sofort. */
const BACK = 20

/** Nächstes Bild, beide Werte 0 oder negativ */
export const easeReduction = (shown: number, now: number, seconds: number): number => Math.min(now, 0, Math.min(0, shown + BACK * seconds))
/** „-3,2“, ohne Absenkung „0“ */
export const reductionText = (db: number, language: string): string =>
  (db > -0.05 ? "0" : db.toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }))
