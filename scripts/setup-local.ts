import { createHash } from 'node:crypto'
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, renameSync, statfsSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { detect, recommend, GiB } from './hardware.ts'

type Asset = ReturnType<typeof recommend>['files'][number]

function run(cmd:string, args:string[], env=process.env) {
  const result = spawnSync(cmd,args,{stdio:'inherit',env})
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(basename(cmd)+' failed: '+(result.signal ?? result.status))
}

async function verify(path:string, file:Asset) {
  if (statSync(path).size !== file.size) throw Error('Wrong file size: '+path)
  const hash = createHash('sha256')
  for await (const block of createReadStream(path)) hash.update(block)
  if (hash.digest('hex') !== file.sha256) throw Error('SHA256 mismatch. Discard this file and retry: '+path)
}

export async function acquire(cache:string, file:Asset) {
  const path = join(cache,file.name)
  const partial = path+'.part'
  if (existsSync(path)) {
    const bytes=statSync(path).size
    if(bytes>=file.size){
      await verify(path,file)
      return path
    }
    // An interrupted external download may have used the final name.
    // Preserve it until the staged file passes the full size and digest checks.
    if(!existsSync(partial))copyFileSync(path,partial)
  }
  if (!existsSync(partial) || statSync(partial).size < file.size) {
    console.log('Downloading '+file.name)
    run('curl',['--disable','--fail','--location','--proto','=https','--retry','2',
      '--connect-timeout','20','--speed-limit','1024','--speed-time','45',
      '--continue-at','-','--output',partial,file.url])
  }
  await verify(partial,file)
  renameSync(partial,path)
  return path
}

function locate(root:string,name:string) {
  const path = readdirSync(root,{recursive:true,encoding:'utf8'}).find(p => basename(p) === name && statSync(join(root,p)).isFile())
  if (!path) throw Error('Missing '+name+' in '+root)
  return join(root,path)
}

async function main() {
  const {values:v} = parseArgs({options:{
    engine:{type:'string', default:'llama.cpp'}, action:{type:'string',default:'plan'},
    small:{type:'boolean'}, cpu:{type:'boolean'}, cache:{type:'string'},
    port:{type:'string',default:'8080'}
  }})
  if (!['llama.cpp','strata'].includes(v.engine) || !['plan','install','start'].includes(v.action)
      || !/^\d+$/.test(v.port) || +v.port < 1 || +v.port > 65535)
    throw Error('Expected --engine llama.cpp|strata --action plan|install|start --port 1..65535')
  const win = process.platform === 'win32'
  const base = win ? process.env.LOCALAPPDATA : process.platform === 'darwin'
    ? join(homedir(),'Library','Caches') : process.env.XDG_CACHE_HOME
  const cache = resolve(v.cache ?? join(base || join(homedir(),'.cache'),'envoy-router-dev'))
  const h = detect()
  const p = recommend(h,{strata:v.engine === 'strata',cpu:v.cpu,small:v.small})
  console.log(h.os,h.arch,'RAM',h.ram.toFixed(1),'GiB | NVIDIA free',h.gpu.toFixed(1),'GiB')
  console.log(p.engine,p.backend,'| sizing budget',p.budget.toFixed(1),'GiB |',p.engine === 'strata'?'Inkling-2-Mini':'',p.model)
  console.log('Cache:',cache)
  for (const f of p.files) console.log(f.name, (f.size/1e6).toFixed(1)+' MB',
    existsSync(join(cache,f.name))?'(cached, verification pending)':'')
  if (p.extraGiB) console.log('Strata manages its own packs and weights. Allow about',p.extraGiB,'GiB extra for start.')
  if (v.action === 'plan') return
  mkdirSync(cache,{recursive:true})
  const disk = statfsSync(cache)
  const required = p.files.reduce((sum,f) => sum+(existsSync(join(cache,f.name))?0:f.size),GiB)
    + (v.action === 'start' && !existsSync(join(cache,'strata-data')) ? p.extraGiB*GiB : 0)
  if (disk.bavail*disk.bsize < required) throw Error('Insufficient free space in '+cache)
  const root = join(cache,p.files[0].name.replace(/\.(zip|tar.gz)$/,''))
  mkdirSync(root,{recursive:true})
  for (const f of p.files) {
    const path = await acquire(cache,f)
    if (!f.name.endsWith('.gguf')) run('tar',['-xf',path,'-C',root])
  }
  if (p.engine === 'llama.cpp') {
    const server = locate(root,win?'llama-server.exe':'llama-server')
    if (v.action === 'install') return console.log('Installed',server)
    console.log('In another terminal: npm run test:live -- llama.cpp router-test http://127.0.0.1:'+v.port)
    const env = {...process.env}
    if (p.backend === 'cuda') env.PATH = dirname(locate(root,'cudart64_12.dll'))+';'+env.PATH
    if (h.os === 'linux') env.LD_LIBRARY_PATH = [dirname(server),env.LD_LIBRARY_PATH].filter(Boolean).join(':')
    run(server,['-m',join(cache,p.model),'--alias','router-test','--host','127.0.0.1',
      '--port',v.port,'-c','4096','-ngl',p.backend === 'cpu'?'0':'99'],env)
  } else {
    const args = ['launch','--family','inkling-2-mini','--model',p.model,'--data-dir',
      join(cache,'strata-data'),'--port',v.port,'--vision','off']
    args.push(...(v.action === 'install'?['--plan']:['--access','local','--yes']))
    if (win) {
      const dir = dirname(dirname(locate(root,'strata.cmd')))
      run(join(dir,'python','python.exe'),[join(dir,'strata.py'),...args],
        {...process.env,PYTHONHOME:'',PYTHONPATH:'',PYTHONUTF8:'1',PYTHONNOUSERSITE:'1'})
    } else run(locate(root,'strata'),args)
  }
}

if (import.meta.main) main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
