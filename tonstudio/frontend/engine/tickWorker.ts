// Zeitgeber im Worker. Eine Zahl startet ihn mit diesem Abstand in Millisekunden, 0 hält ihn an.
let timer: ReturnType<typeof setInterval> | undefined

onmessage = ({ data }: MessageEvent<number>) => {
  clearInterval(timer)
  if (data > 0) timer = setInterval(() => postMessage(0), data)
}
