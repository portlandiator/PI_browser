import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {csvText,itemState} from '../scripts/item-store.mjs';
import {tarEntries,textShard,catalogSource,PublishedItemStore} from '../scripts/published-catalog.mjs';
import {CatalogEdits} from '../scripts/catalog-edits.mjs';
import {startEditor} from '../scripts/edit-item-server.mjs';
import {unpublishableHere} from '../scripts/publish-editorial-decisions.mjs';

// An uncompressed tar file as Python's tarfile writes one (PAX format): a pax
// record carries a name that is long or not ASCII.
function tarFile(files){
  const header=(name,size,type='0')=>{
    const h=Buffer.alloc(512);
    h.write(name,0,100,'ascii');h.write('0000644\0',100);h.write('0000000\0',108);h.write('0000000\0',116);
    h.write(size.toString(8).padStart(11,'0')+'\0',124);h.write('00000000000\0',136);h.write('        ',148);h.write(type,156);h.write('ustar\x0000',257);
    let sum=0;for(const byte of h)sum+=byte;
    h.write(sum.toString(8).padStart(6,'0')+'\0 ',148);
    return h;
  };
  const padded=bytes=>Buffer.concat([bytes,Buffer.alloc((512-bytes.length%512)%512)]);
  const parts=[];let entry=0;
  for(const [name,value] of Object.entries(files)){
    const bytes=Buffer.from(value);let short=name;
    if(Buffer.byteLength(name)>100||/[^\x00-\x7f]/.test(name)){
      const body=Buffer.from(` path=${name}\n`);let digits=1;while(String(body.length+digits).length!==digits)digits++;
      const record=Buffer.concat([Buffer.from(String(body.length+digits)),body]);
      short='entry-'+entry++;parts.push(header('PaxHeaders/'+short,record.length,'x'),padded(record));
    }
    parts.push(header(short,bytes.length),padded(bytes));
  }
  return Buffer.concat([...parts,Buffer.alloc(1024)]);
}
const metadataFolder='metadata - copy',originals='original_texts - copy',translations='translated_texts - copy';
const quoted=Buffer.from([0x93,0x48,0x69,0x94]);   // “Hi” in Windows-1252
// A project folder as anyone's copy of the repository has it: the source
// archive in data/collection and none of the three source folders.
async function publishedFixture(t,{shards=true}={}){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'pi-published-catalog-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const rows=[{PIN:'AB00001',Title:'Published "title"',Notes:' kept as written ',Manuscripts:'M',Publications:''},{PIN:'AB00002',Title:'Original withheld',Notes:'Two\nlines',Manuscripts:'',Publications:''}];
  const csv=csvText(rows,Object.keys(rows[0]));
  const files={
    [metadataFolder+'/items.csv']:csv,[metadataFolder+'/withheld-original-ids.json']:'["AB00002"]\n',
    [originals+'/AB00001.txt']:'متن اصلی\n\nپاراگراف',[translations+'/AB00001.txt']:quoted,[translations+'/AB00002.txt']:'Second item.',
  };
  if(shards){
    const groups=new Map();
    for(const [name,value] of Object.entries(files)){
      const [folder,file]=name.split('/'),shard=folder===metadataFolder?'metadata.tar':textShard(folder,file);
      groups.set(shard,{...groups.get(shard),[name]:value});
    }
    // Every shard exists, as scripts/archive-sources.py writes them, also when empty.
    const names=['metadata.tar',...['original','translated'].flatMap(prefix=>[...'0123456789abcdef'].map(digit=>`${prefix}-${digit}.tar`))];
    await fs.mkdir(path.join(root,'data/collection'),{recursive:true});
    for(const shard of names)await fs.writeFile(path.join(root,'data/collection',shard),tarFile(groups.get(shard)||{}));
  }
  return {root,rows,csv};
}
const tree=async(root,folder='')=>(await Promise.all((await fs.readdir(path.join(root,folder),{withFileTypes:true})).map(entry=>entry.isDirectory()?tree(root,path.posix.join(folder,entry.name)):[path.posix.join(folder,entry.name)]))).flat().sort();

test('a tar shard is read by name, with pax names, and a damaged or shortened file is refused',()=>{
  const long=translations+'/'+'L'.repeat(140)+'.txt',files={[metadataFolder+'/items.csv']:'PIN\nA\n',[translations+'/‘Abdu’l-Bahá (1).txt']:'نص',[long]:'long',[originals+'/empty.txt']:''};
  const archive=tarFile(files),entries=tarEntries(archive);
  assert.deepEqual([...entries.keys()],Object.keys(files));
  for(const [name,value] of Object.entries(files))assert.equal(entries.get(name).toString('utf8'),value,name);
  const damaged=Buffer.from(archive);damaged[3]^=1;
  assert.throws(()=>tarEntries(damaged),/damaged/);
  assert.throws(()=>tarEntries(archive.subarray(0,archive.length-1024)),/cut short/);
  assert.throws(()=>tarEntries(archive.subarray(0,700)),/ends inside an entry|cut short/);
  assert.throws(()=>tarEntries(Buffer.from('not a tar file'.repeat(60))),/Not a tar file/);
  assert.throws(()=>tarEntries(Buffer.concat([tarFile({a:'1'}).subarray(0,1024),tarFile({a:'2'})])),/Duplicate entry/);
});

test('a folder edits its source folders, or the published catalog when it has none of them',async t=>{
  const {root}=await publishedFixture(t);
  assert.equal(await catalogSource(root),'published');
  await fs.mkdir(path.join(root,originals));
  await assert.rejects(catalogSource(root),/^Error: Some source folders are missing from .*: metadata - copy, translated_texts - copy\. Copy them/);
  for(const folder of [metadataFolder,translations])await fs.mkdir(path.join(root,folder));
  assert.equal(await catalogSource(root),'folders');
  const {root:empty}=await publishedFixture(t,{shards:false});
  await assert.rejects(catalogSource(empty),/^Error: The source folders are missing from .*: metadata - copy, original_texts - copy, translated_texts - copy\./);
});

test('published items are read where they lie: decoded texts, exact metadata, withheld originals named',async t=>{
  const {root,rows}=await publishedFixture(t),store=new PublishedItemStore(root),before=await tree(root);
  const item=await store.load('AB00001');
  assert.deepEqual({english:item.english,original:item.original,metadata:item.metadata,base:item.base,withheld:item.withheld},{english:'“Hi”',original:'متن اصلی\n\nپاراگراف',metadata:rows[0],base:'published',withheld:false});
  assert.equal(item.state,itemState(item));
  const second=await store.load('AB00002');
  assert.deepEqual({english:second.english,original:second.original,withheld:second.withheld,notes:second.metadata.Notes},{english:'Second item.',original:null,withheld:true,notes:'Two\nlines'});
  for(const id of ['AB00003','ab00001','../metadata','AB00001.txt'])await assert.rejects(store.load(id),/No source item has that exact ID|Enter an exact catalog ID/);
  await assert.rejects(store.save({...item,english:'Changed'}),/no source folders/);
  await assert.rejects(store.remove('AB00001'),/no source folders/);
  assert.deepEqual(await tree(root),before);
  await fs.rm(path.join(root,'data/collection',textShard(translations,'AB00001.txt')));
  await assert.rejects(store.load('AB00001'),/published catalog .* has no translated-[0-9a-f]\.tar\. Update this folder from GitHub/);
});

test('the editor opens the published catalog in a folder without source folders and saves edits without creating any',async t=>{
  const {root,rows}=await publishedFixture(t),pendingPath=path.join(root,'Downloads/subject-edits.json');
  const {server,url,token,published}=await startEditor({root,open:false,pendingPath});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  assert.equal(published,true);
  const origin=new URL(url).origin,headers={Origin:origin,'Content-Type':'application/json','X-Editor-Token':token};
  const post=async(operation,body)=>{const response=await fetch(origin+'/'+operation,{method:'POST',headers,body:JSON.stringify(body)});return {status:response.status,...await response.json()};};
  assert.match(await (await fetch(origin+'/')).text(),/id="base-note"/);
  assert.deepEqual(await post('pending',{}),{status:200,file:pendingPath,base:'published',pullRequest:null,items:[]});
  const item=await post('load',{id:'AB00001'});
  assert.equal(item.base,'published');assert.equal(item.english,'“Hi”');assert.equal(item.pending,null);
  const same=await post('save',{id:item.id,state:item.state,metadata:item.metadata,original:item.original,english:item.english});
  assert.match(same.note,/matches the published catalog/);
  const saved=await post('save',{id:item.id,state:item.state,metadata:{...item.metadata,Title:'Corrected'},original:item.original,english:'“Hi,” corrected.'});
  assert.equal(saved.status,200);assert.deepEqual(saved.pending.changed,['Title','English translation changed']);
  const entry=JSON.parse(await fs.readFile(pendingPath,'utf8')).catalogEdits.items.AB00001;
  assert.deepEqual({base:entry.base,state:entry.state,unchanged:entry.unchanged,title:entry.metadata.Title,notes:entry.metadata.Notes},{base:'published',state:item.state,unchanged:['original'],title:'Corrected',notes:rows[0].Notes});
  // The pending version is shown on reopening; the withheld original is named.
  assert.equal((await post('load',{id:'AB00001'})).english,'“Hi,” corrected.');
  const withheld=await post('load',{id:'AB00002'});assert.equal(withheld.withheld,true);assert.equal(withheld.original,null);
  const marked=await post('delete',{id:'AB00002',confirm:'AB00002'});assert.equal(marked.pending.action,'delete');
  assert.equal(JSON.parse(await fs.readFile(pendingPath,'utf8')).catalogEdits.items.AB00002.base,'published');
  assert.equal((await post('save',{id:item.id,state:'0'.repeat(64),metadata:item.metadata,original:item.original,english:'x'})).error,'The published catalog in this folder changed since this item was opened. Reload before saving; nothing was recorded.');
  // Nothing but the pending file and its recovery copy was written.
  assert.deepEqual((await tree(root)).filter(name=>!name.startsWith('data/collection/')),['.qa/catalog-edits-recovery.json','Downloads/subject-edits.json']);
});

test('an edit saved from the source folders carries no base',async t=>{
  const {root,rows}=await publishedFixture(t),file=path.join(root,'Downloads/subject-edits.json');
  for(const folder of [metadataFolder,originals,translations])await fs.mkdir(path.join(root,folder));
  await fs.writeFile(path.join(root,metadataFolder,'items.csv'),csvText(rows,Object.keys(rows[0])));
  await fs.writeFile(path.join(root,translations,'AB00001.txt'),'Local text.');
  const {server,published}=await startEditor({root,open:false,pendingPath:file});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  assert.equal(published,false);
  const edits=new CatalogEdits(root,{file}),item=await edits.load('AB00001');
  assert.equal(item.base,undefined);assert.equal(item.english,'Local text.');assert.equal((await edits.list()).base,undefined);
  await edits.save({...item,english:'Local text, corrected.'});
  assert.equal(Object.hasOwn(JSON.parse(await fs.readFile(file,'utf8')).catalogEdits.items.AB00001,'base'),false);
});

test('the publisher sets catalog edits aside, with the reason, in a folder without source folders',async t=>{
  const {root}=await publishedFixture(t),file=path.join(root,'Downloads/subject-edits.json');
  assert.equal(await unpublishableHere(root,[],file),'');
  const message=await unpublishableHere(root,['AB00001','AB00002'],file);
  assert.match(message,/^This folder has no source folders, so its 2 pending catalog edits \(AB00001, AB00002\) cannot be published from here yet/);
  assert.ok(message.includes(file));
  await fs.mkdir(path.join(root,originals));
  await assert.rejects(unpublishableHere(root,['AB00001'],file),/Some source folders are missing/);
  for(const folder of [metadataFolder,translations])await fs.mkdir(path.join(root,folder));
  assert.equal(await unpublishableHere(root,['AB00001'],file),'');
});
