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
        if (args[0]==='issue' && root.endsWith('plan-repair')) {
          issue.body=await (await import('node:fs/promises')).readFile(root+'/issue.txt','utf8')
        }
        if (root.endsWith('child-routing')) {
          const id = args[0]==='issue' ? number : Number(args.at(-1).split('=').pop())
          if (args[0]!=='issue') issue.data.repository.issue.id='id'+id
          else {
            issue.id='id'+id
            if (id===49) issue.body=await (await import('node:fs/promises')).readFile(root+'/issue.txt','utf8')
            if (id>=50) Object.assign(issue,{
              labels:[{name:id===51?'wontfix':'ready-for-agent'}],assignees:id===52?[{login:'owner'}]:[]
            })
            else if (id!==42) Object.assign(issue,{
              parent:{number:42,state:'OPEN',url:'https://github.com/'+repo+'/issues/42'},
              labels:[{name:'wayfinder:task'},{name:'ready-for-agent'}],assignees:id===44?[{login:'owner'}]:[]
            })
          }
          if (root.endsWith('recheck-child-routing')) {
            const {readFile}=await import('node:fs/promises')
            const remote=JSON.parse(await readFile(root+'/.scratch/remote.json','utf8'))
            const facts={state:'OPEN',stateReason:null,closedAt:null,blockedBy:{totalCount:0,nodes:[]},...remote[id]}
            Object.assign(args[0]==='issue'?issue:issue.data.repository.issue,facts)
          }
        }
        return {stdout:JSON.stringify(issue)}
      }`}
  }
})
