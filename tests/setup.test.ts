import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { acquire } from '../scripts/setup-local.ts'
import { recommend } from '../scripts/hardware.ts'
import releases from '../scripts/releases.json' with {type:'json'}

const profiles = [
  ['win32','x64',64,22,'cuda','9B','win-cuda-12.4-x64'],
  ['win32','x64',8,0,'cpu','2B','win-cpu-x64'],
  ['win32','arm64',4,0,'cpu','0.8B','win-cpu-arm64'],
  ['linux','arm64',32,0,'cpu','4B','ubuntu-arm64'],
  ['linux','x64',16,8,'vulkan','4B','ubuntu-vulkan-x64'],
  ['linux','x64',16,0,'cpu','2B','ubuntu-x64'],
  ['darwin','arm64',32,0,'metal','9B','macos-arm64'],
  ['darwin','arm64',16,0,'metal','4B','macos-arm64'],
  ['darwin','x64',16,0,'cpu','2B','macos-x64']
] as const
for (const [os,arch,ram,gpu,backend,tier,tag] of profiles) {
  test('setup '+tag+' '+tier,()=>{
    const p = recommend({os,arch,ram,gpu})
    assert.equal(p.backend,backend)
    assert.ok(p.files[0].name.includes(tag))
    assert.equal(p.model,'Qwen3.5-'+tier+'-Q4_K_M.gguf')
    assert.equal(p.files.length,backend === 'cuda'?3:2)
  })
}

test('Strata platform selection and tier boundaries',()=>{
  for (const [os,arch,tag] of [['win32','x64','windows-x86_64'],['linux','x64','linux-x86_64'],
    ['linux','arm64','linux-aarch64'],['darwin','arm64','macos-arm64']]) {
    const p = recommend({os,arch,ram:32,gpu:0},{strata:true})
    assert.ok(p.files[0].name.includes(tag))
  }
  for (const gpu of [12,16,20]) {
    const p = recommend({os:'win32',arch:'x64',ram:32,gpu},{strata:true})
    assert.equal(p.model,'SQ-'+(gpu === 12?10:gpu === 16?15:20))
  }
})

test('fallbacks, small test override and unavailable builds',()=>{
  const h = {os:'win32',arch:'x64',ram:64,gpu:22}
  assert.equal(recommend(h,{cpu:true}).backend,'cpu')
  assert.match(recommend(h,{small:true}).model,/0\.8B/)
  assert.throws(()=>recommend({...h,arch:'arm64'},{strata:true}),/No pinned/)
  assert.throws(()=>recommend({...h,os:'other'}),/No pinned/)
  assert.throws(()=>recommend({...h,ram:8,gpu:0},{strata:true}),/Insufficient/)
})

test('release pins and offline cache integrity',async t=>{
  for (const file of releases) {
    assert.match(file.sha256,/^[0-9a-f]{64}$/)
    assert.ok(file.url.endsWith('/'+file.name) && file.url.startsWith('https://'))
    assert.ok(file.size>0)
  }
  const cache = mkdtempSync(join(tmpdir(),'envoy test '))
  t.after(()=>rmSync(cache,{recursive:true,force:true}))
  const f = {name:'test',url:'',size:3,sha256:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'}
  const path = join(cache,f.name)
  writeFileSync(path,'ab')
  writeFileSync(path+'.part','abc')
  assert.equal(await acquire(cache,f),path)
  assert.equal(await acquire(cache,f),path)
  writeFileSync(path,'ab')
  writeFileSync(path+'.part','bad')
  await assert.rejects(acquire(cache,f),/SHA256/)
  writeFileSync(path,'xyz')
  await assert.rejects(acquire(cache,f),/SHA256/)
})

test('default plan is offline and creates no cache',t=>{
  const dir = mkdtempSync(join(tmpdir(),'envoy-plan-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const cache = join(dir,'unused')
  const output = execFileSync(process.execPath,['scripts/setup-local.ts','--cache',cache,'--cpu','--small'])
  assert.match(output.toString(),/Qwen3.5-0\.8B/)
  assert.ok(!existsSync(cache))
})
