// Loaded only by the child test runner. Real socket traffic, virtual deadlines.
let now = 0
const alarms = new Map<AbortController, number>()
Object.defineProperty(performance, 'now', { value: () => now })
AbortSignal.timeout = (delay: number) => {
  const controller = new AbortController()
  alarms.set(controller, now + delay)
  return controller.signal
}
process.on('message', (value: number) => {
  now += value
  for (const [controller, due] of alarms) {
    if (due <= now) {
      alarms.delete(controller)
      controller.abort(new DOMException('timeout', 'TimeoutError'))
    }
  }
  process.send?.(now)
})
