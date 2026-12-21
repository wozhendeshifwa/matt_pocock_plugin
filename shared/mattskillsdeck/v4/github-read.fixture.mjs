import { registerHooks } from 'node:module'

// Intercept only the GitHub transport in the test process. The production
// parser, local Git identity, command checks and storage are exercised intact.
registerHooks({
  load(url,context,next) {
    if (!url.endsWith('/v4/github-read.mjs')) return next(url,context)
    return {format:'module',shortCircuit:true,source:`
      export const githubRepository = async () => 'fixture-team/fixture-project'
      export async function githubRead(root, args) {
        const number = Number(args[2])
        const repo = args[4]
        const issue = args[0] === 'issue'
          ? {id:'fixture',number,title:'Fixture',body:'',url:'https://github.com/'+repo+'/issues/'+number,
             state:'OPEN',parent:null,labels:[{name:'spec'},{name:'wayfinder:map'}],
             blockedBy:{totalCount:0,nodes:[]}}
          : {data:{repository:{issue:{id:'fixture',timelineItems:{totalCount:0,nodes:[]}}}}}
        return {stdout:JSON.stringify(issue)}
      }`}
  }
})
