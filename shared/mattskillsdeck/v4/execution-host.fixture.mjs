import './github-read.fixture.mjs'
import { registerHooks } from 'node:module'
// Supply host identity only inside the restart rehearsal's child process.
registerHooks({load(url,ctx,next){
  if (!url.endsWith('/v4/codex-pressure.mjs')) return next(url,ctx)
  return {format:'module',shortCircuit:true,source:"export async function requireBusiness(){return {turn:'test',percent:10}}"}
}})
