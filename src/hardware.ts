import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { arch, availableParallelism, cpus, platform, totalmem } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const options = { timeout: 1500, windowsHide: true, maxBuffer: 65536, encoding: 'utf8' as const }
async function adapters(): Promise<string[]> {
  if (platform() === 'darwin') return [] // Apple Silicon is identified by the CPU model.
  try {
    const smi =
      platform() === 'win32'
        ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'nvidia-smi.exe')
        : '/usr/bin/nvidia-smi'
    const { stdout } = await run(
      smi,
      ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits'],
      options,
    )
    if (stdout.trim()) return stdout.trim().split(/\r?\n/)
  } catch {
    /* No NVIDIA driver, or GPU unavailable. */
  }
  if (platform() === 'linux') {
    const root = '/sys/class/drm'
    const cards = (await readdir(root)).filter((name) => /^card\d+$/.test(name))
    return Promise.all(
      cards.map(async (name) => {
        const device = join(root, name, 'device')
        const values = await Promise.all(
          ['vendor', 'device', 'mem_info_vram_total'].map((key) =>
            readFile(join(device, key), 'utf8')
              .then((s) => s.trim())
              .catch(() => ''),
          ),
        )
        return values.join(',')
      }),
    )
  }
  if (platform() === 'win32') {
    const ps = join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    )
    const { stdout } = await run(
      ps,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_VideoController | ForEach-Object { "$($_.Name),$($_.AdapterRAM),$($_.DriverVersion)" }',
      ],
      options,
    )
    return stdout.trim().split(/\r?\n/)
  }
  return []
}

// Never include current load, available memory, clock speeds, or device serials.
export function hardwareKey(devices: string[]) {
  const cpu = cpus()
  const machine = [
    platform(),
    arch(),
    cpu[0]?.model,
    cpu.length,
    availableParallelism(),
    totalmem(),
    process.constrainedMemory() || null,
    devices
      .map((s) => s.trim())
      .filter(Boolean)
      .sort(),
  ]
  return createHash('sha256').update(JSON.stringify(machine)).digest('hex')
}
let detecting: Promise<string> | undefined
export function detectHardware() {
  // Share simultaneous primary and secondary discovery. Re-read on the next poll.
  return (detecting ??= adapters()
    .catch(() => [])
    .then(hardwareKey)
    .finally(() => {
      detecting = undefined
    }))
}
