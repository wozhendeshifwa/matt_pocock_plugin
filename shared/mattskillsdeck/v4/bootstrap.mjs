import {createHash, randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {dirname, join, resolve, basename} from 'node:path'
import {lstat, realpath, readFile, mkdtemp, writeFile, mkdir, rename, rm, rmdir} from 'node:fs/promises'

const exec = promisify(execFile)
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const busy = new Set()
function requireThat(ok, message) { if (!ok) throw Error(message) }
async function stat(path) {
  try { return await lstat(path) } catch (error) { if (error.code !== 'ENOENT') throw error }
}

// No user-provided command, remote, path list or existing index crosses this boundary.
async function command(cwd, tool, args) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_|^GH_(HOST|REPO|ENTERPRISE_TOKEN)$/i.test(k)))
  Object.assign(env, {GH_HOST:'github.com', GH_PROMPT_DISABLED:'1', GIT_TERMINAL_PROMPT:'0',
    GIT_CONFIG_NOSYSTEM:'1', GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null'})
  const {stdout} = await exec(tool,args,{cwd,env,windowsHide:true,timeout:45000,maxBuffer:1024*1024})
  return stdout.trim()
}

async function pristine(root) {
  const info = await lstat(root)
  requireThat(info.isDirectory() && !info.isSymbolicLink() && resolve(await realpath(root))===resolve(root) &&
    dirname(root)!==root, '请使用真实的项目目录。')
  for (let dir=root;;dir=dirname(dir)) {
    requireThat(!await stat(join(dir,'.git')) && !(await stat(join(dir,'HEAD')) && await stat(join(dir,'objects'))) &&
      !await stat(join(dir,'.scratch','mattskillsdeck-v6')), '已有仓库、上级仓库或工厂记录。请使用原项目的交付流程。')
    if (dirname(dir)===dir) break
  }
  return [info.dev,info.ino,info.birthtimeMs].join(':')
}

async function snapshot(root) {
  const identity = await pristine(root)
  const file = join(root,'README.md')
  const info = await stat(file)
  if (!info) return {identity,files:[]}
  requireThat(info.isFile() && info.nlink===1 && info.size<=1024*1024, 'README.md 必须是 1 MB 以内的普通文件。')
  const bytes = await readFile(file)
  return {identity,files:['README.md'],digest:sha(bytes),bytes}
}

async function github(args) {
  return JSON.parse(await command(dirname(process.execPath),'gh',['api','--hostname','github.com',...args]))
}
const remoteService = {
  async account() {
    try { return (await github(['user'])).login }
    catch { throw Error('无法核实 GitHub 账号，请检查 gh 登录和网络。') }
  },
  async create(name, visibility) {
    return github(['user/repos','--method','POST','-f','name='+name,'-F','private='+(visibility==='private')])
  },
  push: pushInitialCommit,
}

export async function pushInitialCommit(dir, oid, url) {
    const git = (...args) => command(dir,'git',['-c','credential.helper=','-c','credential.helper=!gh auth git-credential',...args])
    await git('push',url,oid+':refs/heads/main')
    requireThat((await git('ls-remote',url,'refs/heads/main')).split(/\s/)[0]===oid,'远端提交尚未核实。')
    await git('update-ref','refs/remotes/origin/main',oid)
    await git('branch','--set-upstream-to=origin/main','main')
}

export function createBootstrap(service=remoteService) {
  const plans = new Map()
  return async function bootstrap(root, request, check, scope) {
    const {phase,name,visibility,token} = request
    requireThat(typeof scope==='string' && scope && typeof check==='function','请重新打开工作区。')
    await check()
    if (phase==='preview') {
      requireThat(typeof name==='string' && /^[A-Za-z0-9_.-]{1,100}$/.test(name) && !/^\.+$|\.git$/i.test(name) &&
        ['private','public'].includes(visibility),'请检查仓库名和可见性。')
      const {identity,files,digest} = await snapshot(root)
      const owner = await service.account()
      requireThat(typeof owner==='string' && /^[\w-]+$/.test(owner),'GitHub 账号无效。')
      const key = randomUUID()
      for (const [k,p] of plans) if (p.expires<Date.now() || p.scope===scope) plans.delete(k)
      plans.set(key,{root,scope,identity,digest,owner,name,visibility,expires:Date.now()+120000})
      return {token:key,repo:owner+'/'+name,root,visibility,files}
    }
    const plan = plans.get(token)
    requireThat(phase==='confirm' && plan && plan.root===root && plan.scope===scope && plan.expires>Date.now(),
      '确认已失效或已使用。请核对仓库状态后重新预览。')
    plans.delete(token)
    requireThat(!busy.has(root),'这个工作区正在建仓。')
    busy.add(root)
    let stage, created=false, linked=false
    const repo = plan.owner+'/'+plan.name
    const url = 'https://github.com/'+repo+'.git'
    try {
      const verify = async () => {
        await check()
        const snap = await snapshot(root)
        requireThat(snap.identity===plan.identity && snap.digest===plan.digest,'项目或文件已改变，请重新预览。')
        return snap
      }
      const snap = await verify()
      stage = await mkdtemp(join(root,'.deck-init-'))
      const git = (...args) => command(stage,'git',args)
      await git('init','--template=','--initial-branch=main')
      if (snap.bytes) {
        await writeFile(join(stage,'README.md'),snap.bytes,{flag:'wx'})
        await git('add','--','README.md')
      }
      await git('-c','user.name='+plan.owner,'-c','user.email='+plan.owner+'@users.noreply.github.com',
        'commit','--allow-empty','-m','Initialize repository')
      const oid=await git('rev-parse','HEAD')
      await git('remote','add','origin',url)
      requireThat(await service.account()===plan.owner,'GitHub 账号已改变，请重新预览。')
      await verify()
      // Exclusive reservation also serializes two different desktop hosts.
      const lock=join(root,'.deck-bootstrap.lock')
      await mkdir(lock)
      try {
        await verify()
        let remote
        try { remote=await service.create(plan.name,plan.visibility) }
        catch (error) {
          if (/422|already exists/i.test(error.stderr||'')) throw Error('仓库名已占用或无效。未关联现有仓库，请核对名称。')
          throw Error('未收到建仓确认。请先在 GitHub 核实 '+repo+'，不要重复提交。')
        }
        created=true
        requireThat(remote.full_name===repo && remote.private===(plan.visibility==='private') && remote.id &&
          remote.clone_url===url,'GitHub 返回的仓库与预览不一致。')
        await verify()
        await rename(join(stage,'.git'),join(root,'.git'))
        linked=true
        await check()
        requireThat(await command(root,'git',['rev-parse','HEAD'])===oid &&
          await command(root,'git',['remote','get-url','--push','origin'])===url,'仓库已改变。')
        await service.push(root,oid,url)
        return {ok:true,repo,oid}
      } finally { await rmdir(lock) }
    } catch(error) {
      if (created) throw Error(repo+' 已创建，'+(linked?'已关联。首次推送未核实，请检查远端 main。':'关联未完成，请检查工作区。')+'请勿重复建仓。')
      if (error.cmd || error.path) throw Error('本地 Git 准备失败，请检查 Git 和项目目录权限。')
      throw error
    } finally {
      busy.delete(root)
      if (stage && dirname(stage)===root && basename(stage).startsWith('.deck-init-'))
        await rm(stage,{recursive:true,force:true}).catch(()=>{})
    }
  }
}
