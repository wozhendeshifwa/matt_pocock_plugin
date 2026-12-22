import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

const execute = promisify(execFile)
export const githubRead = (root,args) => execute('gh', args, {cwd:root,windowsHide:true,timeout:20000})
export {githubRepository} from './workspace.mjs'
