import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {tarEntries,findTarEntry} from '../src/tar-reader.mjs';
import {proposalKind,dailyLimit,limitWindow,limits,validId,normalizeText,decodeText,sha256Hex,archivePlace,paragraphAt,textHunks,applyHunks,makeProposal,validateProposal,describeProposal,summarizeProposal,applyProposal,packProposal,proposalBlock,readProposal,looksLikeProposal,proposalTitle,issueLink,mailLink,mailText,recentProposals,nextAllowed} from '../src/proposal.mjs';
import {decodeSource} from '../scripts/source-encoding.mjs';
import {textShard} from '../scripts/published-catalog.mjs';
import {validId as storeId,sourceFolders} from '../scripts/item-store.mjs';
import {codeDependencies} from '../scripts/deployment-cache.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=name=>readFileSync(path.join(root,name),'utf8');

// An uncompressed tar file as Python's tarfile writes one for short ASCII names.
function tarFile(entries,{type='0'}={}){
  const blocks=[];
  for(const [name,content] of entries){
    const header=Buffer.alloc(512),bytes=Buffer.from(content);
    header.write(name,0,100,'utf8');header.write('0000644\0',100);header.write('0000000\0',108);header.write('0000000\0',116);
    header.write(bytes.length.toString(8).padStart(11,'0')+'\0',124);header.write('00000000000\0',136);header.write('        ',148);
    header.write(type,156);header.write('ustar\0',257);header.write('00',263);
    let sum=0;for(const byte of header)sum+=byte;
    header.write(sum.toString(8).padStart(6,'0')+'\0 ',148);
    blocks.push(header,bytes,Buffer.alloc((512-bytes.length%512)%512));
  }
  blocks.push(Buffer.alloc(1024));
  const all=Buffer.concat(blocks);
  return Buffer.concat([all,Buffer.alloc((10240-all.length%10240)%10240)]);
}
const reader=bytes=>{const calls=[];const read=async(from,to)=>{assert(from>=0&&to<=bytes.length&&from<to,`read ${from}-${to}`);calls.push(to-from);return new Uint8Array(bytes.subarray(from,to));};return {read,calls};};

test('one text is found in a shard without reading the shard',async()=>{
  // 400 texts in name order, as archive-sources.py writes them; a few are long.
  const names=Array.from({length:400},(_,i)=>`translated_texts - copy/AB${String(i*7).padStart(5,'0')}${i%9===0?' (2)':''}.txt`).sort();
  const texts=new Map(names.map((name,i)=>[name,(name+'\n').repeat(i%57===0?9000:1+i%40)]));
  const bytes=tarFile(texts);
  assert.deepEqual([...tarEntries(bytes).keys()],names);
  let most=0;
  for(const name of names){
    const {read,calls}=reader(bytes);
    const found=await findTarEntry(read,bytes.length,name,{span:4096});
    assert.equal(Buffer.from(found).toString(),texts.get(name),name);
    most=Math.max(most,calls.reduce((a,b)=>a+b,0)-found.length);
  }
  // Far less than the archive is read, whichever text is asked for.
  assert(most<bytes.length/4,`${most} of ${bytes.length}`);
  // A text the archive does not hold: before the first, between two, after the last.
  for(const absent of ['translated_texts - copy/AA00000.txt','translated_texts - copy/AB00001.txt',names[200]+'x','translated_texts - copy/ZZ.txt']){
    assert.equal(await findTarEntry(reader(bytes).read,bytes.length,absent,{span:4096}),null,absent);
  }
  // The default piece is larger than this whole archive would need: one read, then the text.
  const whole=reader(bytes);
  assert.equal(Buffer.from(await findTarEntry(whole.read,bytes.length,names[123])).toString(),texts.get(names[123]));
  // An empty archive, and a file that is not one.
  const empty=tarFile(new Map());
  assert.equal(await findTarEntry(reader(empty).read,empty.length,names[0]),null);
  await assert.rejects(findTarEntry(reader(bytes).read,bytes.length-1,names[0]),/Not a tar file/);
  const damaged=Buffer.from(bytes);damaged.fill(120,0,512);
  await assert.rejects(findTarEntry(reader(damaged).read,damaged.length,names[0]),/Not a tar file|damaged/);
  // Name records (long or non-ASCII names) are left to the whole-file reader.
  const withRecords=tarFile(new Map([['a.txt','x'],['b.txt','y']]),{type:'x'});
  await assert.rejects(findTarEntry(reader(withRecords).read,withRecords.length,'b.txt'),/cannot be searched/);
});

test('the page reads a text file exactly as the build does',async()=>{
  // Every byte value, which is not UTF-8, takes the Windows-1252 fallback.
  const every=Uint8Array.from({length:256},(_,i)=>i);
  assert.equal(decodeText(every),decodeSource(every).text);
  const long=Buffer.concat(Array.from({length:70},()=>Buffer.from(every)));
  assert.equal(decodeText(long),decodeSource(long).text);
  // UTF-8 with a byte order mark and Windows line ends, as most source files are.
  const utf8=Buffer.from('﻿In the Name of God\r\n\r\nبسم الله\r\n','utf8');
  assert.equal(decodeText(utf8),decodeSource(utf8).text);
  assert.equal(normalizeText(decodeText(utf8)),'In the Name of God\n\nبسم الله\n');
  assert.equal(await sha256Hex(Buffer.from('abc')),'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  // The shard and the entry name are those of the source archive.
  for(const id of ['BH00245','AB00292 (2)','ABU0001']){
    assert.deepEqual(await archivePlace('english',id),{shard:textShard(sourceFolders[2],id+'.txt'),name:sourceFolders[2]+'/'+id+'.txt'});
    assert.deepEqual(await archivePlace('original',id),{shard:textShard(sourceFolders[1],id+'.txt'),name:sourceFolders[1]+'/'+id+'.txt'});
  }
  for(const id of ['BH00245','AB00292 (2)','','a/b','x'.repeat(161),'../x',null])assert.equal(validId(id),storeId(id),String(id));
});

const before='In the Name of God.\n\nSecond paragraph with teh typo, and more words after it.\n\nThird one stays.\n\nFourth and last.';
test('a changed text becomes the few words that differ',()=>{
  assert.deepEqual(textHunks(before,before),[]);
  const typo=textHunks(before,before.replace('teh','the'));
  assert.deepEqual(typo,[{at:43,paragraph:2,before:'the Name of God.\n\nSecond paragraph with ',from:'teh',to:'the',after:' typo, and more words after it.\n\nThird o'}]);
  assert.equal(before.slice(43,46),'teh');
  // Two places far apart are two hunks; a new paragraph is one.
  const two=textHunks(before,before.replace('teh','the').replace('Fourth and last.','Fourth and last, corrected.'));
  assert.deepEqual(two.map(h=>[h.paragraph,h.from,h.to]),[[2,'teh','the'],[4,'last.','last, corrected.']]);
  const added=textHunks(before,before.replace('\n\nThird','\n\nA new paragraph.\n\nThird'));
  assert.deepEqual(added.map(h=>[h.paragraph,h.from,h.to]),[[3,'','A new paragraph.\n\n']]);
  const removed=textHunks(before,before.replace('Third one stays.\n\n',''));
  assert.deepEqual(removed.map(h=>[h.paragraph,h.from,h.to]),[[3,'Third one stays.\n\n','']]);
  // Words appended to a paragraph belong to that paragraph.
  assert.deepEqual(textHunks(before,before.replace('Third one stays.','Third one stays. Indeed.')).map(h=>[h.paragraph,h.from,h.to]),[[3,'stays.','stays. Indeed.']]);
  assert.equal(paragraphAt(before,0),1);assert.equal(paragraphAt(before,before.length),4);assert.equal(paragraphAt('\n\nOnly one.\n',5),1);
  // Right-to-left text, and characters outside the basic plane, are cut at whole words.
  const persian='بسم الله الرحمن الرحیم\n\nهذا كتاب من لدنا 𝒜 الى الذي آمن';
  const fixed=persian.replace('لدنا','لدنّا');
  const hunk=textHunks(persian,fixed);
  assert.deepEqual(hunk.map(h=>[h.paragraph,h.from,h.to]),[[2,'لدنا','لدنّا']]);
  assert.equal(applyHunks(persian,hunk).text,fixed);
});

test('hunks find their place again, and say so when they cannot',()=>{
  const after=before.replace('teh','the').replace('\n\nThird','\n\nA new paragraph.\n\nThird').replace('last.','last, corrected.');
  const hunks=textHunks(before,after);
  assert.deepEqual(applyHunks(before,hunks),{text:after,failed:[],done:[]});
  // The text has changed elsewhere since the proposal was made.
  const moved='A heading that was added.\n\n'+before.replace('Third one stays.','Third one stays!');
  const placed=applyHunks(moved,hunks);
  assert.equal(placed.text,'A heading that was added.\n\n'+after.replace('Third one stays.','Third one stays!'));
  assert.deepEqual([placed.failed,placed.done],[[],[]]);
  // The text already holds the corrections.
  assert.deepEqual(applyHunks(after,hunks),{text:after,failed:[],done:hunks.map((_,i)=>i)});
  // The place is gone, or there are two of it: nothing is guessed.
  const gone=applyHunks(before.replace('teh typo','a rewritten clause'),textHunks(before,before.replace('teh','the')));
  assert.deepEqual([gone.failed,gone.done],[[0],[]]);
  const twice='the cat. the cat.',change=[{at:99,paragraph:1,before:'',from:'cat',to:'dog',after:''}];
  assert.deepEqual(applyHunks(twice,change),{text:twice,failed:[0],done:[]});
  // Two hunks for the same words: the second gives way.
  const same=textHunks(before,before.replace('teh','the'));
  assert.deepEqual(applyHunks(before,[...same,...same]).failed,[1]);
  // A text where there was none.
  assert.deepEqual(applyHunks('',textHunks('','A whole new text.')),{text:'A whole new text.',failed:[],done:[]});
  assert.deepEqual(applyHunks('Something is there now.',textHunks('','A whole new text.')).failed,[0]);
});

test('any edit of a text can be put back from its hunks',()=>{
  // The same edits every run.
  let seed=20261209;const random=n=>{seed=(seed*1103515245+12345)%2147483648;return seed%n;};
  const words=['God','the','Glory','بهاء','الله','light','of','and','O','people','\\textit{x}','𝒜','1844'];
  const paragraph=()=>Array.from({length:1+random(14)},()=>words[random(words.length)]).join(' ');
  for(let round=0;round<300;round++){
    const parts=Array.from({length:1+random(12)},paragraph),old=parts.join(random(5)?'\n\n':'\n \n\n');
    const next=[...parts];
    for(let edits=1+random(4);edits>0;edits--){
      const at=random(next.length+1),kind=random(4);
      if(kind===0)next.splice(at,0,paragraph());
      else if(kind===1&&next.length>1)next.splice(Math.min(at,next.length-1),1);
      else{const i=Math.min(at,next.length-1),w=next[i].split(' ');w[random(w.length)]=words[random(words.length)];next[i]=w.join(' ');}
    }
    const now=next.join('\n\n'),hunks=textHunks(old,now);
    assert.deepEqual(applyHunks(old,hunks),{text:now,failed:[],done:[]},`round ${round}`);
    for(const hunk of hunks)assert.equal(old.slice(hunk.at,hunk.at+hunk.from.length),hunk.from);
  }
});

const sample=()=>makeProposal({id:'BH00245',
  metadata:{before:{PIN:'BH00245',Title:'Commentary on a verse from Sa\'di',Date:''},after:{PIN:'BH00245',Title:'Commentary on a verse of Sa\'di',Date:''}},
  texts:{english:{before,after:before.replace('teh','the'),sha256:'a'.repeat(64)},original:{before:'نص',after:'نص',sha256:'b'.repeat(64)}},note:'  Compared with the printed volume.  '});

test('a proposal names only what changes, and is checked before it is believed',()=>{
  const proposal=sample();
  assert.deepEqual(proposal,{proposal:proposalKind,version:1,id:'BH00245',fields:{Title:{from:'Commentary on a verse from Sa\'di',to:'Commentary on a verse of Sa\'di'}},
    english:[{at:43,paragraph:2,before:'the Name of God.\n\nSecond paragraph with ',from:'teh',to:'the',after:' typo, and more words after it.\n\nThird o'}],based:{english:'a'.repeat(64)},note:'Compared with the printed volume.'});
  assert.deepEqual(validateProposal(proposal),proposal);
  assert.equal(summarizeProposal(proposal),'Title; English translation (1 place)');
  assert.deepEqual(describeProposal(proposal).map(change=>change.label),['Title','English translation, paragraph 2']);
  assert.equal(proposalTitle(proposal),'Correction proposal for BH00245');
  // Nothing changed: no proposal. The ID is never part of one.
  assert.equal(makeProposal({id:'BH00245',metadata:{before:{PIN:'BH00245',Title:'A'},after:{PIN:'changed',Title:'A'}},texts:{english:{before,after:before,sha256:'a'.repeat(64)}},note:'x'}),null);
  const refused=[
    [null,/not a JSON object/],[[],/not a JSON object/],
    [{...proposal,extra:1},/does not know: extra/],
    [{...proposal,proposal:'other'},/not a catalog correction proposal/],[{...proposal,version:2},/not a catalog correction proposal/],
    [{...proposal,id:'../x'},/does not name a catalog ID/],
    [{...proposal,fields:{PIN:{from:'BH00245',to:'X'}}},/cannot be changed/],
    [{...proposal,fields:{Title:{from:'A',to:'A'}}},/leaves Title as it is/],
    [{...proposal,fields:{Title:{from:'A',to:7}}},/must be text/],
    [{...proposal,fields:{}},/no catalogue detail/],
    [{...proposal,english:[]},/between 1 and/],
    [{...proposal,english:[{...proposal.english[0],at:-1}]},/does not say where/],
    [{...proposal,english:[{...proposal.english[0],to:'teh'}]},/leaves the text as it is/],
    [{...proposal,english:[{...proposal.english[0],before:'x'.repeat(201)}]},/at most 200/],
    [{...proposal,based:{english:'short'}},/which text it was made from/],
    [{...proposal,based:{english:'a'.repeat(64),original:'b'.repeat(64)}},/names a text it does not change/],
    [{...proposal,note:'x'.repeat(limits.note+1)},/at most 2000/],
    [{proposal:proposalKind,version:1,id:'BH00245',note:'only a note'},/changes nothing/],
    [{...proposal,source:{issue:5,by:'someone',at:'2026-12-09T10:00:00Z'}},/does not say where it came from/],
    [{...proposal,fields:{Title:{from:'',to:'x'.repeat(limits.field)}},english:Array.from({length:12},(_,i)=>({at:i,paragraph:1,before:'',from:'',to:'y'.repeat(20000),after:''}))},/too long/],
  ];
  for(const [value,message] of refused)assert.throws(()=>validateProposal(value),message,JSON.stringify(value)?.slice(0,80));
  // What the repository adds is accepted only from the repository's own files.
  const recorded={...proposal,source:{issue:5,by:'some-one',at:'2026-12-09T10:00:00Z'}};
  assert.deepEqual(validateProposal(recorded,{source:true}),recorded);
  for(const source of [{issue:0,by:'x',at:'2026-12-09'},{issue:5,by:'@x y',at:'2026-12-09'},{issue:5,by:'x',at:'when'}])assert.throws(()=>validateProposal({...proposal,source},{source:true}),/where it came from/);
  // A text added where the catalog has none names no earlier text.
  assert.deepEqual(validateProposal({proposal:proposalKind,version:1,id:'AB00217',original:[{at:0,paragraph:1,before:'',from:'',to:'نص'}].map(h=>({...h,after:''})),based:{original:null}}).based,{original:null});
});

test('a proposal travels as one block and arrives as it left',async()=>{
  const proposal=sample(),packed=await packProposal(proposal);
  assert.match(packed,/^[A-Za-z0-9_-]+$/);
  // In an issue's body, as the page's link fills it in.
  const link=issueLink({owner:'portlandiator',repository:'PI_browser'},proposal,packed);
  assert.equal(link.pasted,false);assert(link.url.length<limits.url);
  const url=new URL(link.url);
  assert.equal(url.origin+url.pathname,'https://github.com/portlandiator/PI_browser/issues/new');
  assert.equal(url.searchParams.get('title'),'Correction proposal for BH00245');
  const body=url.searchParams.get('body');
  assert.match(body,/^Correction proposed for catalog item BH00245 .*\n\nChanges: Title; English translation \(1 place\)\.\n\n/);
  assert(looksLikeProposal(body));assert(!looksLikeProposal('The search is slow on my phone.'));assert(!looksLikeProposal(null));
  assert.deepEqual(await readProposal(body),proposal);
  // In an e-mail: wrapped lines, and quotation marks when it is forwarded.
  const mail=mailText(proposal,packed);
  assert.match(mail,/Reason given: Compared with the printed volume\./);
  assert(mail.split('\n').every(line=>line.length<=120));
  assert.deepEqual(await readProposal(mail),proposal);
  assert.deepEqual(await readProposal('On Tuesday someone wrote:\r\n'+mail.split('\n').map(line=>'> > '+line).join('\r\n')),proposal);
  assert.deepEqual(await readProposal(proposalBlock(packed,64)),proposal);
  // Plain JSON, as the repository keeps an accepted proposal.
  assert.deepEqual(await readProposal(JSON.stringify(proposal,null,2)),proposal);
  // Damaged, cut short or not a proposal.
  await assert.rejects(readProposal(proposalBlock(packed.slice(0,-9))),/damaged/);
  await assert.rejects(readProposal(proposalBlock('AAAA'+packed)),/damaged/);
  await assert.rejects(readProposal('Please correct the date of BH00245.'),/No correction proposal/);
  await assert.rejects(readProposal(proposalBlock(await packProposal({...proposal,extra:true}))),/does not know: extra/);
  await assert.rejects(readProposal(proposalBlock('A'.repeat(limits.packed+1))),/too long/);
  await assert.rejects(readProposal(undefined),/no proposal/);
  // A block that unpacks to far more than a proposal may hold is stopped while unpacking.
  await assert.rejects(readProposal(proposalBlock(await packProposal({filler:'x'.repeat(limits.json*5)}))),/too long/);
  // What the workflow recorded cannot be forged by the sender.
  await assert.rejects(readProposal(proposalBlock(await packProposal({...proposal,source:{issue:1,by:'editor',at:'2026-12-09'}}))),/does not say where it came from/);
});

test('a long proposal is pasted instead of carried in the address',async()=>{
  // Persian and Arabic take the most room in an address; packed, a paragraph still fits.
  const paragraph='این لوح مبارک از قلم اعلی نازل شده و در آن ذکر مقامات توحید و تجرید است. '.repeat(6);
  const one=makeProposal({id:'BH00001',metadata:{before:{},after:{}},texts:{original:{before:paragraph,after:paragraph.replace('نازل','نازل گشته'),sha256:'c'.repeat(64)}}});
  const short=issueLink({owner:'o',repository:'r'},one,await packProposal(one));
  assert.equal(short.pasted,false);assert(short.url.length<limits.url);
  // A retranslated page does not fit: the link then asks for the block to be pasted.
  let seed=7;const letters=()=>Array.from({length:3000},()=>String.fromCharCode(0x627+(seed=(seed*48271)%2147483647)%28)+(seed%5?'':' ')).join('');
  const big=makeProposal({id:'BH00001',metadata:{before:{},after:{}},texts:{original:{before:letters(),after:letters(),sha256:'c'.repeat(64)}}});
  const packed=await packProposal(big);
  const long=issueLink({owner:'o',repository:'r'},big,packed);
  assert.equal(long.pasted,true);assert(long.url.length<2000);
  assert.match(new URL(long.url).searchParams.get('body'),/Paste the proposal here/);
  assert.deepEqual(await readProposal(new URL(long.url).searchParams.get('body').replace(/\(Paste[^\n]*\)/,'```\n'+proposalBlock(packed,64)+'\n```')),big);
  // A mail program takes less than GitHub does.
  const mail=mailLink('editor@example.org',sample(),await packProposal(sample()));
  assert.equal(mail.pasted,false);assert.match(mail.url,/^mailto:editor@example\.org\?subject=Correction%20proposal%20for%20BH00245&body=/);
  assert.deepEqual(await readProposal(decodeURIComponent(mail.url.split('&body=')[1])),sample());
  const longMail=mailLink('editor@example.org',big,packed);
  assert.equal(longMail.pasted,true);assert(longMail.url.length<limits.mail);
});

test('the editor\'s item takes a proposal in, and is told what did not fit',()=>{
  const proposal=sample();
  const item={metadata:{PIN:'BH00245',Title:'Commentary on a verse from Sa\'di ',Date:''},english:before.replaceAll('\n','\r\n'),original:null};
  const taken=applyProposal(item,proposal);
  assert.deepEqual(taken,{metadata:{PIN:'BH00245',Title:'Commentary on a verse of Sa\'di',Date:''},original:null,english:before.replace('teh','the'),problems:[],applied:2,already:0});
  // The item is not changed itself.
  assert.equal(item.metadata.Title,'Commentary on a verse from Sa\'di ');
  // Already corrected, in the details and in the text.
  const done=applyProposal({metadata:taken.metadata,english:taken.english,original:null},proposal);
  assert.deepEqual([done.applied,done.already,done.problems,done.english],[0,2,[],taken.english]);
  // The detail reads otherwise now, the place in the text is gone, and a column is unknown.
  const other=applyProposal({metadata:{PIN:'BH00245',Title:'Another title'},english:'A different translation.',original:null},{...proposal,fields:{...proposal.fields,Colour:{from:'',to:'red'}}});
  assert.equal(other.applied,0);assert.equal(other.metadata.Title,'Another title');assert.equal(other.english,'A different translation.');
  assert.deepEqual(other.problems,['Title now reads “Another title”; the proposal changes “Commentary on a verse from Sa\'di” to “Commentary on a verse of Sa\'di”.','Colour: the catalog has no such column.','English translation, paragraph 2: the place was not found (“teh” to “the”).']);
});

test('three proposals a day',()=>{
  const now=Date.parse('2026-12-09T12:00:00Z'),hours=n=>new Date(now-n*3600000).toISOString();
  assert.equal(dailyLimit,3);assert.equal(limitWindow,86400000);
  assert.deepEqual(recentProposals([hours(30),hours(23),hours(1),'nonsense',5,new Date(now+60000).toISOString()],now),[hours(23),hours(1)]);
  assert.equal(nextAllowed([hours(23),hours(1)],now),now);
  assert.equal(nextAllowed([hours(23),hours(5),hours(1)],now),now+3600000);
  assert.equal(nextAllowed([hours(23),hours(20),hours(5),hours(1)],now),now+4*3600000);
  assert.equal(nextAllowed(null,now),now);
  // Each of the page's three ways of handing a proposal over notes it: GitHub, the mail program and a copy that succeeded.
  const page=source('src/propose.mjs');
  assert.match(page,/function send\(way,event\)\{\n    if\(!ready\|\|!allowance\(\)\)\{event\.preventDefault\(\);return;\}[\s\S]+?\n    note\(ready\.key\);allowance\(\);\n  \}/);
  assert.match(page,/const \{key,text\}=ready,done=await copy\(text\);\n    if\(done\)\{note\(key\);allowance\(\);\}/);
  for(const way of ['github','mail'])assert(page.includes(`$('${way}').addEventListener('click',event=>send('${way}',event));`),way);
});

test('Catalog view links to the page, and the page stays out of the build',async()=>{
  // Between the visitor count and the About link, as one footer line.
  assert.match(source('src/index.html'),/<footer class="site-footer"><span data-visitor-count>Partial Inventory browser<\/span><a id="footer-propose" href="\.\/propose\.html">Propose a correction<\/a><button class="text-button" id="footer-about">About this collection ↗<\/button><\/footer>/);
  for(const page of ['subjects.html','volume-view.html','visitors.html','privacy.html','support.html'])assert.doesNotMatch(source('src/'+page),/footer-propose/,page);
  assert(source('src/style.css').includes('.site-footer #footer-propose{display:inline-flex;align-items:center;min-height:40px;text-underline-offset:3px;white-space:nowrap}'));
  // The link takes the item being read with it; the address is the link's own.
  assert.match(source('src/site.js'),/getElementById\('footer-propose'\)/);assert.doesNotMatch(source('src/site.js'),/propose\.html/);
  const page=source('src/propose.html');
  assert.match(page,/<script type="module" src="\.\/propose\.mjs"><\/script>/);
  assert.doesNotMatch(page,/visitor-count|display-spelling/);
  // The address for proposals by e-mail is the one the support page gives.
  const address=/href="mailto:([^"]+)"/.exec(source('src/support.html'))[1];
  assert.equal(/<a id="mail-address" href="mailto:([^"]+)">\1<\/a>/.exec(page)[1],address);
  // Neither the page's modules nor the tools behind it are build code.
  const build=await codeDependencies(root,['scripts/build.mjs','scripts/deployment-cache.mjs']);
  for(const name of ['src/proposal.mjs','src/propose.mjs','src/tar-reader.mjs','scripts/correction-proposals.mjs','scripts/catalog-proposals.mjs','scripts/published-catalog.mjs'])assert(!build.includes(name),name);
  assert.deepEqual(await codeDependencies(root,['src/propose.mjs']),['src/data.mjs','src/proposal.mjs','src/propose.mjs','src/record-file.mjs','src/tar-reader.mjs','src/visitor-count.mjs']);
  // The page sends nothing itself: it asks only for the item and its source text.
  const code=source('src/propose.mjs');
  assert.deepEqual([...code.matchAll(/https:\/\/[a-z.]+/g)].map(match=>match[0]),['https://raw.githubusercontent.com']);
  assert.doesNotMatch(code,/method:'(?:POST|PUT|PATCH|DELETE)'|sendBeacon|XMLHttpRequest|api\.github\.com/);
  // GitHub is asked without a cookie or the page the visitor is on, in all three kinds of request.
  assert(code.includes("const quiet={credentials:'omit',referrerPolicy:'no-referrer'};"));
  assert.deepEqual([...code.matchAll(/fetch\(url,([^)]*?)[,)]/g)].map(match=>match[1].slice(0,9)),['{...quiet','{...quiet','quiet']);
  assert.doesNotMatch(code.split('\n').filter(line=>!line.trim().startsWith('//')).join('\n'),/cookie|document\.referrer|sessionStorage|indexedDB|innerHTML|insertAdjacentHTML/);
});

test('the privacy policy says what proposing a correction involves',()=>{
  const policy=source('src/privacy.html');
  assert.match(policy,/<h2>When you propose a correction<\/h2>/);
  assert.match(policy,/that page reads it from the project&rsquo;s public repository on GitHub, without cookies and without saying which page you came from\./);
  assert.match(policy,/nothing is sent while you write, and nothing is sent at all unless you choose one of the two ways of sending/);
  assert.match(policy,/The correction, your GitHub name and whatever you write there are then public on GitHub/);
  assert.match(policy,/The editor sees your e-mail address, as with any e-mail, and uses it only to answer you\./);
  assert.match(policy,/Your browser notes in its own storage when you sent a correction, so that the page can keep to three a day; the note is never sent anywhere\. The app has no such page\./);
  // The opening no longer says that nothing of a visitor's is ever received.
  assert.match(policy,/with one exception that is yours to choose: a correction you send from the website reaches us with your GitHub name or your e-mail address/);
  assert.match(policy,/and, if you have sent a correction, a note of when\. None of this is sent to us\./);
  // The app has no such page, so the policy describes the link in words.
  assert.doesNotMatch(policy,/propose\.html/);
  // The invariant and the design specification name the page.
  assert.match(source('AGENTS.md'),/The Propose a correction page \(README, Proposed corrections\) sends nothing by itself/);
  assert.match(source('DESIGN.md'),/^## Propose a correction$/m);
  assert.match(source('README.md'),/^### Proposed corrections$/m);
});
