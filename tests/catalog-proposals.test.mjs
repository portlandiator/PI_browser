import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {csvText} from '../scripts/item-store.mjs';
import {CatalogEdits} from '../scripts/catalog-edits.mjs';
import {startEditor} from '../scripts/edit-item-server.mjs';
import {listProposals,proposalList,takeUpProposals,takeUpReport,reviewProposal,pastedProposal,proposalCredits,proposalPath,proposalFolder} from '../scripts/catalog-proposals.mjs';
import {openProposals} from '../scripts/publish-changes.mjs';
import {tool,run} from '../scripts/publish-tools.mjs';
import {makeProposal,packProposal,mailText,normalizeText} from '../src/proposal.mjs';

const english='In the Name of God.\r\n\r\nSecond paragraph with teh typo, and more words after it.\r\n\r\nThird one stays.';
async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'pi-proposals-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  for(const folder of ['metadata - copy','original_texts - copy','translated_texts - copy',proposalFolder])await fs.mkdir(path.join(root,folder),{recursive:true});
  const rows=[{PIN:'AB00001',Title:'Old title',Date:'1904',Manuscripts:'',Publications:''},{PIN:'AB00002',Title:'Other',Date:'',Manuscripts:'',Publications:''}];
  await fs.writeFile(path.join(root,'metadata - copy/items.csv'),csvText(rows,Object.keys(rows[0])));
  await fs.writeFile(path.join(root,'translated_texts - copy/AB00001.txt'),english);
  await fs.writeFile(path.join(root,'translated_texts - copy/AB00002.txt'),'Another text.');
  return root;
}
// What a visitor proposed for AB00001 on the website, and the file the workflow made of it.
const proposed=(changes={})=>makeProposal({id:'AB00001',metadata:{before:{Title:'Old title',Date:'1904'},after:{Title:'New title',Date:'1904',...changes.metadata}},
  texts:{english:{before:normalizeText(english),after:normalizeText(english).replace('teh','the'),sha256:'a'.repeat(64)}},note:changes.note??'Compared with the printed volume.'});
const accepted=(proposal,issue,by='visitor')=>JSON.stringify({...proposal,source:{issue,by,at:'2026-12-09T10:00:00Z'}},null,2)+'\n';
const write=(root,name,text)=>fs.writeFile(path.join(root,proposalFolder,name),text);

test('accepted proposals are listed, readable or not',async t=>{
  const root=await fixture(t);
  await write(root,'AB00001-issue-41.json',accepted(proposed(),41));
  await write(root,'AB00002-issue-40.json','{"not":"a proposal"}');
  await write(root,'notes.txt','not a proposal file');
  const found=await listProposals(root);
  // No Git here, so the folder's own files are read.
  assert.equal(found.from,'this folder');
  assert.deepEqual(found.items.map(item=>[item.file,Boolean(item.proposal),item.error||'']),[
    ['proposals/catalog/AB00001-issue-41.json',true,''],
    ['proposals/catalog/AB00002-issue-40.json',false,'The proposal has an entry this version does not know: not.'],
  ]);
  assert.deepEqual(proposalList(found,new Map([['proposals/catalog/AB00001-issue-41.json','AB00001']])),{from:'this folder',items:[
    {file:'proposals/catalog/AB00001-issue-41.json',id:'AB00001',by:'visitor',issue:41,note:'Compared with the printed volume.',summary:'Title; English translation (1 place)',pending:'AB00001'},
    {file:'proposals/catalog/AB00002-issue-40.json',error:'The proposal has an entry this version does not know: not.'},
  ]});
  // A folder without any proposals.
  await fs.rm(path.join(root,proposalFolder),{recursive:true});
  assert.deepEqual(await listProposals(root),{from:'this folder',items:[]});
  for(const [file,ok] of [['proposals/catalog/AB00001-issue-41.json',true],['proposals/catalog/../x.json',false],['proposals/other/x.json',false],['proposals/catalog/x.txt',false]])assert.equal(proposalPath.test(file),ok,file);
});

test('the list is GitHub\'s main branch, not what this folder happens to hold',async t=>{
  const root=await fixture(t),git=await tool('git',root);
  const g=(...args)=>run(git,['-C',root,'-c','user.name=Test','-c','user.email=test@example.org','-c','core.autocrlf=false',...args],root,true);
  await write(root,'AB00001-issue-41.json',accepted(proposed(),41));
  await g('init','--quiet');await g('add','--','proposals');await g('commit','--quiet','-m','A proposal');
  await g('update-ref','refs/remotes/origin/main','HEAD');
  // Since then this folder has lost the file and gained another that GitHub does not have.
  await fs.rm(path.join(root,proposalFolder,'AB00001-issue-41.json'));
  await write(root,'AB00002-issue-50.json',accepted(proposed(),50));
  const found=await listProposals(root,{git});
  assert.equal(found.from,'GitHub as this folder last saw it');
  assert.deepEqual(found.items.map(item=>item.file),['proposals/catalog/AB00001-issue-41.json']);
  assert.equal(found.items[0].proposal.source.issue,41);
});

test('a proposal is put into the item for the editor to check, and saves nothing',async t=>{
  const root=await fixture(t),edits=new CatalogEdits(root,{file:path.join(root,'Downloads/subject-edits.json')});
  const item=await edits.load('AB00001'),proposal=proposed();
  const review=reviewProposal(item,{...proposal,source:{issue:41,by:'visitor',at:'2026-12-09T10:00:00Z'}},'proposals/catalog/AB00001-issue-41.json');
  assert.deepEqual(review.proposal,{file:'proposals/catalog/AB00001-issue-41.json',by:'visitor',issue:41,note:'Compared with the printed volume.',summary:'Title; English translation (1 place)',problems:[],applied:2,already:0});
  assert.equal(review.proposed.metadata.Title,'New title');assert.equal(review.proposed.metadata.Date,'1904');
  assert.equal(review.proposed.english,normalizeText(english).replace('teh','the'));assert.equal(review.proposed.original,null);
  // The item itself is as the source files have it.
  assert.equal(review.metadata.Title,'Old title');assert.equal(review.english,english);assert.equal(review.state,item.state);
  // A proposal made from a text the source no longer has says what did not fit.
  await fs.writeFile(path.join(root,'translated_texts - copy/AB00001.txt'),'A different translation.');
  const changed=reviewProposal(await edits.load('AB00001'),proposal);
  assert.deepEqual([changed.proposal.applied,changed.proposal.file,changed.proposal.by],[1,null,null]);
  assert.deepEqual(changed.proposal.problems,['English translation, paragraph 2: the place was not found (“teh” to “the”).']);
  assert.equal(changed.proposed.english,'A different translation.');
  // By e-mail the proposal comes as a block in a text.
  assert.deepEqual(await pastedProposal('Dear editor,\n\n'+mailText(proposal,await packProposal(proposal))),proposal);
  await assert.rejects(pastedProposal('Dear editor, the date is wrong.'),/No correction proposal/);
});

test('the editor lists proposals, reviews them and remembers which a saved edit took up',async t=>{
  const root=await fixture(t),pendingPath=path.join(root,'Downloads/subject-edits.json');
  const file='proposals/catalog/AB00001-issue-41.json';
  await write(root,'AB00001-issue-41.json',accepted(proposed(),41));
  const {server,url,token}=await startEditor({root,open:false,pendingPath});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const origin=new URL(url).origin,headers={Origin:origin,'Content-Type':'application/json','X-Editor-Token':token};
  const call=async(operation,body)=>{const response=await fetch(origin+'/'+operation,{method:'POST',headers,body:JSON.stringify(body)});return {status:response.status,...await response.json()};};
  assert.equal((await fetch(origin+'/proposals',{method:'POST',body:'{}'})).status,403);
  const listed=await call('proposals',{});
  assert.deepEqual(listed.items,[{file,id:'AB00001',by:'visitor',issue:41,note:'Compared with the printed volume.',summary:'Title; English translation (1 place)'}]);
  const review=await call('proposal',{file});
  assert.equal(review.status,200);assert.equal(review.id,'AB00001');assert.equal(review.proposed.metadata.Title,'New title');assert.equal(review.proposal.applied,2);
  assert.deepEqual((await call('pending',{})).items,[]);
  assert.match((await call('proposal',{file:'proposals/catalog/gone.json'})).error,/no longer on GitHub/);
  assert.match((await call('proposal',{text:'nothing here'})).error,/No correction proposal/);
  // The editor saves what the page then holds, naming the proposal.
  const saved=await call('save',{id:'AB00001',state:review.state,metadata:review.proposed.metadata,original:review.proposed.original,english:review.proposed.english,proposals:[file,'../../etc/passwd','proposals/catalog/../x.json',7]});
  assert.equal(saved.status,200);assert.deepEqual(saved.pending.changed,['Title','English translation changed']);assert.deepEqual(saved.pending.proposals,[file]);
  assert.deepEqual(JSON.parse(await fs.readFile(pendingPath,'utf8')).catalogEdits.items.AB00001.proposals,[file]);
  assert.equal((await call('proposals',{})).items[0].pending,'AB00001');
  // Saved again after an adjustment, the edit still names it; a pasted proposal adds no file.
  const proposal=proposed({metadata:{Date:'1905'},note:''});
  const pasted=await call('proposal',{text:mailText(proposal,await packProposal(proposal))});
  assert.equal(pasted.proposal.file,null);assert.equal(pasted.proposed.metadata.Date,'1905');
  // The pending edit already holds the title and the corrected word.
  assert.deepEqual([pasted.proposal.applied,pasted.proposal.already],[1,2]);
  const again=await call('save',{id:'AB00001',state:pasted.state,metadata:pasted.proposed.metadata,original:pasted.proposed.original,english:pasted.proposed.english,proposals:[]});
  assert.deepEqual(again.pending.proposals,[file]);assert.deepEqual(again.pending.changed,['Title','Date','English translation changed']);
  // Discarding the edit lets go of the proposal; it is listed as waiting again.
  await call('discard',{id:'AB00001'});
  assert.equal('pending' in (await call('proposals',{})).items[0],false);
  // The source files were never touched.
  assert.equal(await fs.readFile(path.join(root,'translated_texts - copy/AB00001.txt'),'utf8'),english);
});

test('publishing a correction removes the proposals it took up',async()=>{
  const published=new Map([
    ['proposals/catalog/AB00001-issue-41.json',accepted(proposed(),41)],
    ['proposals/catalog/AB00002-issue-44.json','not JSON any more'],
  ]);
  const files={read:async name=>published.has(name)?Buffer.from(published.get(name)):null};
  const entries={
    AB00001:{action:'edit',proposals:['proposals/catalog/AB00001-issue-41.json','proposals/catalog/AB00001-issue-39.json','proposals/catalog/AB00001-issue-41.json','data/subject-edits.json']},
    AB00002:{action:'edit',proposals:['proposals/catalog/AB00002-issue-44.json']},
    AB00003:{action:'edit'},AB00004:{action:'edit',proposals:['proposals/catalog/AB00001-issue-41.json']},
  };
  // Only corrections that are part of this publication count, and only files GitHub still has.
  const credits=await proposalCredits(files,entries,['AB00001','AB00002','AB00003']);
  assert.deepEqual(credits.files,['proposals/catalog/AB00001-issue-41.json','proposals/catalog/AB00002-issue-44.json']);
  assert.equal(credits.text,'**Proposed on the website (2):** these corrections take up proposals the editor accepted earlier. Their files leave `proposals/catalog` with this pull request.\n- `AB00001`: proposed by @visitor in #41 (`proposals/catalog/AB00001-issue-41.json`)\n- `AB00002`: proposed on the website (`proposals/catalog/AB00002-issue-44.json`)');
  assert.deepEqual(await proposalCredits(files,entries,['AB00003']),{files:[],text:''});
  // The publisher removes those files in its pull request and says so in the description.
  const publisher=await fs.readFile(new URL('../scripts/publish-editorial-decisions.mjs',import.meta.url),'utf8');
  assert.match(publisher,/const credits=await proposalCredits\(files,entries,catalog\.edits\.map\(e=>e\.id\)\);\n    for\(const file of credits\.files\)catalog\.blobs\.set\(file,null\);/);
  assert.match(publisher,/catalogBody\(catalog\):'',credits\.text,/);
});

test('the publisher takes up accepted proposals that fit, as the editor would save them',async t=>{
  const root=await fixture(t),pendingPath=path.join(root,'Downloads/subject-edits.json');
  const first='proposals/catalog/AB00001-issue-41.json',second='proposals/catalog/AB00001-issue-43.json';
  await write(root,'AB00001-issue-41.json',accepted(proposed(),41));
  // The same correction sent a second time, and a file that cannot be read.
  await write(root,'AB00001-issue-43.json',accepted(proposed({note:'Sent\u001b[2J twice.\nSorry.'}),43,'other'));
  await write(root,'AB00002-issue-40.json','{"not":"a proposal"}');
  const edits=new CatalogEdits(root,{file:pendingPath}),found=await listProposals(root);
  // A dry run names them and saves nothing.
  const tried=await takeUpProposals(edits,found,{record:false});
  assert.deepEqual(tried.taken.map(p=>[p.file,p.already]),[[first,false],[second,false]]);assert.deepEqual(tried.left,[]);
  assert.deepEqual(Object.keys((await edits.pending.read()).items),[]);
  assert.match(takeUpReport(tried,{record:false})[0],/which would be taken up as pending edits \(2\):$/);
  const done=await takeUpProposals(edits,found);
  assert.deepEqual(done.taken.map(p=>[p.file,p.id,p.by,p.issue,p.already]),[[first,'AB00001','visitor',41,false],[second,'AB00001','other',43,true]]);
  assert.deepEqual(done.left,[]);
  // One pending edit, the one Review and Save as pending edit make, naming both files.
  const entry=(await edits.pending.read()).items.AB00001;
  assert.deepEqual([entry.action,entry.changed,entry.proposals,entry.unchanged],['edit',['Title','English translation changed'],[first,second],['original']]);
  assert.equal(entry.metadata.Title,'New title');assert.equal(entry.english,normalizeText(english).replace('teh','the'));
  assert.equal(entry.state,(await edits.store.load('AB00001')).state);
  assert.deepEqual(takeUpReport(done),[
    'Proposed corrections accepted on GitHub, taken up as pending edits (2):',
    '  AB00001, proposed by @visitor in #41: Title; English translation (1 place)',
    '    Reason given: Compared with the printed volume.',
    '  AB00001, proposed by @other in #43: Title; English translation (1 place) (the pending edit of this item already holds it)',
    // A proposer's words reach the editor's window without control characters.
    '    Reason given: Sent [2J twice. Sorry.',
  ]);
  // Run again, nothing is taken twice; the source files were never touched.
  assert.deepEqual(await takeUpProposals(edits,found),{taken:[],left:[]});assert.deepEqual(takeUpReport({taken:[],left:[]}),[]);
  assert.equal(await fs.readFile(path.join(root,'translated_texts - copy/AB00001.txt'),'utf8'),english);
  // The editor's own pending edit of the item is kept: the proposal goes on top of it.
  await edits.discard('AB00001');
  const own=await edits.load('AB00001');
  await edits.save({id:'AB00001',state:own.state,metadata:{...own.metadata,Date:'1905'},original:own.original,english:own.english});
  await takeUpProposals(edits,{items:found.items.filter(item=>item.file===first)});
  const both=(await edits.pending.read()).items.AB00001;
  assert.deepEqual([both.changed,both.proposals],[['Title','Date','English translation changed'],[first]]);
});

test('a proposal that does not fit, or meets more than a saved edit, is left for the editor',async t=>{
  const root=await fixture(t),pendingPath=path.join(root,'Downloads/subject-edits.json');
  const edits=new CatalogEdits(root,{file:pendingPath});
  const file=n=>`proposals/catalog/AB00001-issue-${n}.json`,item=n=>({items:[{file:file(n),proposal:JSON.parse(accepted(proposed(),n))}]});
  const reason=async(n=41)=>{const {taken,left}=await takeUpProposals(edits,item(n));assert.deepEqual(taken,[]);return left[0].reason;};
  const source=path.join(root,'translated_texts - copy/AB00001.txt');
  // The wording it corrects has changed meanwhile: one place cannot be found.
  await fs.writeFile(source,english.replace('with teh typo, and more words','rewritten since'));
  assert.match(await reason(),/^English translation, paragraph 2: the place was not found/);
  assert.deepEqual(Object.keys((await edits.pending.read()).items),[]);
  // The source folders already read as proposed: nothing to publish, the file is the editor's to delete.
  await fs.writeFile(source,english.replace('teh','the'));
  const rows=[{PIN:'AB00001',Title:'New title',Date:'1904',Manuscripts:'',Publications:''},{PIN:'AB00002',Title:'Other',Date:'',Manuscripts:'',Publications:''}];
  await fs.writeFile(path.join(root,'metadata - copy/items.csv'),csvText(rows,Object.keys(rows[0])));
  assert.match(await reason(),/already reads this way.*delete the file on GitHub/);
  // An item marked for deletion stays marked.
  await fs.writeFile(source,english);rows[0].Title='Old title';
  await fs.writeFile(path.join(root,'metadata - copy/items.csv'),csvText(rows,Object.keys(rows[0])));
  await edits.markDeletion('AB00001');
  assert.equal(await reason(),'the item is marked for deletion');
  assert.equal((await edits.pending.read()).items.AB00001.action,'delete');
  // So does an edit whose publication is under way, or one saved from a published copy.
  for(const extra of [{publishedIn:{number:7}},{applied:{at:'2026-12-10T00:00:00Z'}},{base:'published'}]){
    await edits.discard('AB00001');
    const own=await edits.load('AB00001');
    await edits.save({id:'AB00001',state:own.state,metadata:{...own.metadata,Date:'1905'},original:own.original,english:own.english});
    await edits.pending.update(data=>{Object.assign(data.items.AB00001,extra);});
    assert.match(await reason(),/pending edit that is being published or was saved elsewhere/);
    assert.equal((await edits.pending.read()).items.AB00001.proposals,undefined);
  }
  // An item that is not in the source folders at all.
  const gone={items:[{file:'proposals/catalog/AB00009-issue-50.json',proposal:{...JSON.parse(accepted(proposed(),50)),id:'AB00009'}}]};
  const {left}=await takeUpProposals(edits,gone);
  assert.match(left[0].reason,/No source item has that exact ID/);
  assert.deepEqual(takeUpReport({taken:[],left}),[
    'Proposed corrections accepted on GitHub that are left for Edit-Catalog-Item.cmd (1; click Review under "Proposed corrections" there):',
    '  AB00009, proposed by @visitor in #50: Title; English translation (1 place) — No source item has that exact ID. IDs are case-sensitive.',
  ]);
});

test('the publisher takes proposals up before it looks for anything to publish, and only with source folders',async()=>{
  const publisher=await fs.readFile(new URL('../scripts/publish-editorial-decisions.mjs',import.meta.url),'utf8');
  const taking=publisher.indexOf("proposed=await takeUpProposals(new CatalogEdits(projectRoot),await listProposals(projectRoot,{git,fetch:false}).catch(()=>({items:[]})),{record:!dry});");
  assert.ok(taking>0);
  // After this folder is up to date and the pending edits are read; before the question whether anything is pending.
  assert.ok(publisher.indexOf('prepareRepository(projectRoot,[target])')<taking&&taking<publisher.indexOf('if(!exports.length&&!ids.length){'));
  assert.ok(publisher.lastIndexOf("if(await catalogSource(projectRoot)==='folders'){",taking)>publisher.indexOf('let waiting=(await pending.read()).items;'));
  assert.match(publisher,/if\(proposed\.taken\.length&&!dry\)\{waiting=\(await pending\.read\(\)\)\.items;ids=Object\.keys\(waiting\);\}/);
  // Declining the publication says what stays saved.
  assert.match(publisher,/proposed\.taken\.length\?'Cancelled\. No pull request was opened\. The proposed corrections taken up above stay saved as pending edits/);
});

test('a pull request from someone\'s fork never counts as a tool\'s own',{skip:process.platform==='win32'},async t=>{
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'pi-open-proposals-'));
  t.after(()=>fs.rm(root,{recursive:true,force:true}));
  const gh=path.join(root,'gh');
  const open=[
    {number:1,url:'u1',title:'Publish 2 catalog corrections',headRefName:'maintenance/catalog-edits-1',isCrossRepository:false},
    {number:2,url:'u2',title:'Mine too',headRefName:'maintenance/catalog-edits-2',isCrossRepository:true},
    {number:3,url:'u3',title:'Correction proposal for AB00001 (#41)',headRefName:'proposals/issue-41',isCrossRepository:false},
    {number:4,url:'u4',title:'Older tool',headRefName:'catalog/x'},
  ];
  await fs.writeFile(gh,`#!/bin/sh\ncat <<'EOF'\n${JSON.stringify(open)}\nEOF\n`,{mode:0o755});
  assert.deepEqual((await openProposals(root,{gh,repository:'portlandiator/PI_browser'})).map(pr=>pr.number),[1,4]);
});
