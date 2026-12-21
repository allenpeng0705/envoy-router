import os from 'node:os'
import { execFileSync } from 'node:child_process'
import releases from './releases.json' with { type: 'json' }

export const GiB = 1024 ** 3
export type Hardware = { os: string, arch: string, ram: number, gpu: number }
export type Options = { strata?: boolean, cpu?: boolean, small?: boolean }

export function detect(): Hardware {
  let gpu = 0
  if (process.platform !== 'darwin') {
    try {
      const free = execFileSync('nvidia-smi', ['-i','0','--query-gpu=memory.free',
        '--format=csv,noheader,nounits'], {encoding:'utf8', timeout:3000, windowsHide:true,
        stdio:['ignore','pipe','ignore']}).trim()
      if (/^\d+$/.test(free)) gpu = Number(free) / 1024
    } catch { /* CPU fallback when the driver is unavailable */ }
  }
  return {os:process.platform, arch:process.arch,
    ram:Math.min(os.totalmem(), process.constrainedMemory() || Infinity) / GiB, gpu}
}

function asset(name:string) {
  const file = releases.find(r => r.name === name)
  if (!file) throw Error('Missing pinned release: '+name)
  return file
}

export function recommend(h:Hardware, options:Options = {}) {
  const {os, arch, ram} = h
  if (!['win32','linux','darwin'].includes(os) || !['arm64','x64'].includes(arch))
    throw Error('No pinned build for '+os+' '+arch+'. Use an external HTTP endpoint.')
  const metal = os === 'darwin' && arch === 'arm64' && !options.cpu
  const gpu = !options.cpu && arch === 'x64' && os !== 'darwin' ? h.gpu : 0
  const host = ram * 0.75
  if (options.strata) {
    if (options.cpu) throw Error('Strata selects its own backend. Remove --cpu.')
    const key = new Map([
      ['win32-x64','0.1.78-windows-x86_64.zip'], ['darwin-arm64','0.1.77-macos-arm64.tar.gz'],
      ['linux-arm64','0.1.77-linux-aarch64.tar.gz'], ['linux-x64','0.1.78-linux-x86_64.tar.gz']
    ]).get(os+'-'+arch)
    if (!key) throw Error('No pinned Strata build on this platform. Try llama.cpp.')
    const budget = metal ? ram : gpu >= 12 ? gpu : host
    if (budget < 12) throw Error('Insufficient Strata memory budget. Try llama.cpp --small.')
    const model = options.small || budget < 16 ? 'SQ-10' : budget < 20 ? 'SQ-15' : 'SQ-20'
    return {engine:'strata', backend:'automatic', model, budget,
      files:[asset('strata-control-'+key)], extraGiB:({ 'SQ-10':13,'SQ-15':17,'SQ-20':23 })[model]}
  }
  const accelerated = gpu >= 3
  const backend = metal ? 'metal' : !accelerated ? 'cpu' : os === 'win32' ? 'cuda' : 'vulkan'
  const budget = metal ? ram : accelerated ? gpu : host
  if (budget < 2) throw Error('Insufficient memory for the smallest test profile.')
  const tier = options.small ? '0.8B' :
    metal && budget >= 32 || accelerated && budget >= 16 ? '9B' :
    budget >= (backend === 'cpu' ? 18 : 8) ? '4B' : budget >= 5 ? '2B' : '0.8B'
  const target = os === 'win32' ? (accelerated ? 'win-cuda-12.4' : 'win-cpu') :
    os === 'linux' ? (accelerated ? 'ubuntu-vulkan' : 'ubuntu') : 'macos'
  const files = [asset('llama-b10331-bin-'+target+'-'+arch+(os === 'win32'?'.zip':'.tar.gz'))]
  if (backend === 'cuda') files.push(asset('cudart-llama-bin-win-cuda-12.4-x64.zip'))
  const model = 'Qwen3.5-'+tier+'-Q4_K_M.gguf'
  files.push(asset(model))
  return {engine:'llama.cpp',backend,model,budget,files,extraGiB:0}
}
