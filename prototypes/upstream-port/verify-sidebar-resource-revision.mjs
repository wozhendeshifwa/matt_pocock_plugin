import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createSidebarServer} from './sidebar-server.mjs';
const temp=await mkdtemp(path.join(tmpdir(),'deck-resource-revision-'));
const server=await createSidebarServer({dataDirectory:temp,changeDirectory:false});
try {
 const list=await server.handle({method:'tools/list'});
 const entry=list.tools.find(t=>t.name==='open_deck_sidebar_probe')._meta.ui.resourceUri;
 assert.equal(entry,'ui://deck-sidebar/board.html','the desktop entry must work with older live thread connections')
 const index=await server.handle({method:'resources/list'})
 const uri=index.resources[0].uri
 const assets=await Promise.all(['theme.css','dist/client.js','sidebar-bridge.js'].map(name=>readFile(new URL(name,import.meta.url),'utf8')));
 const revision=createHash('sha256').update([...assets,JSON.stringify({ui:{permissions:{clipboardWrite:{}}}})].join('\n')).digest('hex').slice(0,16);
 assert.equal(uri,'ui://deck-sidebar/board-'+revision+'.html','MCP UI resource identity must change with the shipped assets and permission contract');
 const resource=await server.handle({method:'resources/read',params:{uri}});
 assert.deepEqual(resource.contents[0]._meta,{ui:{permissions:{clipboardWrite:{}}}},'the MCP App resource requests clipboard writing only, never clipboard reading or unrelated device access');
 assert.ok(resource.contents[0].text.includes('核对项目后推进'));

 assert.deepEqual(index.resources.map(item => item.uri), [uri], 'Only the current page is advertised');
 const read = uri => server.handle({method:'resources/read',params:{uri}});
 for (const name of ['board-89e43649fb7eaa8b.html','board-8ea18f726b1e29df.html','board-c9ec5e2e5e03c74f.html',
   'board-bbec28f1d2bec6e9.html','board-530b8d7e425c412f.html','board-322bd9aa5ce35900.html', 'board-21f61bb3dcfdae54.html', 'board-2fd29c701eec51b7.html', 'board-05e5c4d1b9182371.html',
   'board.html', 'board-378f97cda39f4f96.html', 'board-5f64e54d625a4016.html', 'board-v3.html', 'board-v4.html', 'board-306acbfff9c3076c.html', 'board-507a2537a143458a.html', 'board-756159eba400a43d.html', 'board-77768bebeba9d337.html']) {
   const savedUri = 'ui://deck-sidebar/' + name;
   const saved = await read(savedUri);
   assert.equal(saved.contents[0].uri, savedUri);
   assert.equal(saved.contents[0].text, resource.contents[0].text, 'Restored tabs get the current page');
   assert.equal(saved.contents[0].mimeType, resource.contents[0].mimeType);
   assert.deepEqual(saved.contents[0]._meta, resource.contents[0]._meta, 'Legacy aliases retain the permission contract');
 }
 for (const invalid of ['ui://deck-sidebar/board-ffffffffffffffff.html', 'ui://another-host/board-77768bebeba9d337.html', 'ui://deck-sidebar/board-77768bebeba9d337.html?x']) {
   await assert.rejects(read(invalid), /Sidebar resource not found/);
 }
 console.log('PASS restored tabs get the current MCP resource while unknown addresses stay rejected');
} finally {await server.dispose();await rm(temp,{recursive:true,force:true});}
