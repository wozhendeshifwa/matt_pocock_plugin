import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

const execute = promisify(execFile)
// Keep the original time budget for each issue check. A dropped connection
// must never replay a mutation or turn a partial result into evidence.
export async function githubRead(root,args,run=execute) {
  const query=args[0]==='api' && args[1]==='graphql' && args[2]==='-f' &&
    /^query=query\(\$owner:/.test(args[3]) && !args.some(arg=>/\bmutation\b/.test(arg))
  const read=query || (args[0]==='issue' && args[1]==='view')
  const until=Date.now()+20000
  for (let attempt=1;;attempt++) {
    try {
      return await run('gh',args,{cwd:root,windowsHide:true,timeout:Math.max(1,until-Date.now())})
    } catch(error) {
      if (!read || attempt>=7 || until-Date.now()<1500 || error.stdout ||
          !/^Post "https:\/\/api\.github\.com\/graphql": (?:unexpected )?EOF$/.test(error.stderr?.trim())) throw error
    }
  }
}
export {githubRepository} from './workspace.mjs'
