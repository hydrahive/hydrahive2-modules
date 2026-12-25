/** So viel lauter macht `toWav` den Klang, als Faktor. 0 bei Stille */
export function wavScale(sound: AudioBuffer): number {
  let peak = 0
  for (let c = 0; c < Math.min(2, sound.numberOfChannels); c++) for (const v of sound.getChannelData(c)) peak = Math.max(peak, Math.abs(v))
  return peak > 0 ? 0.89 / peak : 0
}
/** WAV mit 16 Bit in Stereo, auf fast volle Aussteuerung gebracht: Leise Vorlagen gäben der KI weniger zu hören. */
export function toWav(sound: AudioBuffer): Blob {
  const { length, sampleRate, numberOfChannels } = sound
  const sides = [sound.getChannelData(0), sound.getChannelData(numberOfChannels > 1 ? 1 : 0)]
  const scale = wavScale(sound) * 32767
  const view = new DataView(new ArrayBuffer(44 + length * 4))
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)) }
  text(0, "RIFF"); view.setUint32(4, 36 + length * 4, true); text(8, "WAVEfmt ")
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 2, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 4, true); view.setUint16(32, 4, true); view.setUint16(34, 16, true)
  text(36, "data"); view.setUint32(40, length * 4, true)
  for (let i = 0; i < length; i++) for (const s of [0, 1]) view.setInt16(44 + i * 4 + s * 2, Math.round(sides[s][i] * scale), true)
  return new Blob([view.buffer], { type: "audio/wav" })
}
/** Nur Stille gerendert? */
export const isSilent = (sound: AudioBuffer): boolean => {
  for (let c = 0; c < sound.numberOfChannels; c++) if (sound.getChannelData(c).some((v) => Math.abs(v) > 1e-4)) return false
  return true
}
