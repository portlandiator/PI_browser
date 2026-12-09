// Correction proposals for catalog items, as the website's Propose a
// correction page writes them and as the repository reads them: the workflow
// that turns a proposal into a pull request (scripts/correction-proposals.mjs)
// and the item editor that takes an accepted one in
// (scripts/catalog-proposals.mjs). Everything here runs in a browser and in
// Node, and none of it is build code.
//
// A proposal names one item and says what should change, never the whole item:
//   {proposal: 'pi-catalog-correction', version: 1, id,
//    fields: {COLUMN: {from, to}},              metadata values, as the source has them
//    english, original: [{at, paragraph, before, from, to, after}],
//    based: {english, original},                SHA-256 of the text files the hunks were cut from
//    note}                                      the proposer's reason or source
// A hunk replaces `from` with `to` at character `at` of the text (line ends as
// \n); `before` and `after` are the words on either side, so that the place
// can be found again when the text has changed meanwhile. `source` (issue,
// by, at) is added by the repository's workflow, never by a proposer.
export const proposalKind='pi-catalog-correction';
export const proposalVersion=1;
export const proposalFolder='proposals/catalog';
export const proposalLabel='correction proposal';
export const dailyLimit=3;
export const limitWindow=24*60*60*1000;
export const limits={note:2000,field:20000,hunks:200,json:200000,packed:60000,url:7400,mail:1900};
export const languages=[['original','Original text'],['english','English translation']];
// As scripts/item-store.mjs accepts catalog IDs.
export const validId=id=>typeof id==='string'&&/^[\p{L}\p{N}_ ()-]+$/u.test(id)&&id.length<=160;
export const normalizeText=text=>text.replace(/\r\n?/g,'\n');

// Source text files are UTF-8, with a Windows-1252 fallback for older
// translations, exactly as scripts/source-encoding.mjs decodes them (a test
// compares the two).
const high=[0x20AC,0x81,0x201A,0x192,0x201E,0x2026,0x2020,0x2021,0x2C6,0x2030,0x160,0x2039,0x152,0x8D,0x17D,0x8F,
  0x90,0x2018,0x2019,0x201C,0x201D,0x2022,0x2013,0x2014,0x2DC,0x2122,0x161,0x203A,0x153,0x9D,0x17E,0x178];
export function decodeText(bytes){
  try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch{
    let text='';
    for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...Array.from(bytes.subarray(i,i+8192),b=>b>=0x80&&b<0xA0?high[b-0x80]:b));
    return text;
  }
}
export async function sha256Hex(bytes){
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),byte=>byte.toString(16).padStart(2,'0')).join('');
}
// Where a text lies in the source archive, as scripts/archive-sources.py
// shards it: by the first hexadecimal digit of the SHA-256 of its file name.
const archiveFolders={original:'original_texts - copy',english:'translated_texts - copy'};
const shardPrefix={original:'original',english:'translated'};
export async function archivePlace(language,id){
  const file=id+'.txt';
  return {shard:`${shardPrefix[language]}-${(await sha256Hex(new TextEncoder().encode(file)))[0]}.tar`,name:archiveFolders[language]+'/'+file};
}

// --- What changed in a text -------------------------------------------------

// The paragraphs of a text (pieces between blank lines) with their positions.
function pieces(text){
  const parts=[],gap=/\n[\t ]*\n+/g;let from=0,match;
  while((match=gap.exec(text))){parts.push({start:from,end:match.index});from=match.index+match[0].length;}
  parts.push({start:from,end:text.length});
  return parts.map(part=>({...part,text:text.slice(part.start,part.end)}));
}
// The number the site gives the paragraph at `position` (src/text.mjs
// parseText counts the paragraphs that hold something).
export function paragraphAt(text,position){
  let number=0;
  for(const part of pieces(text)){
    if(part.text.trim())number++;
    if(position<=part.end)break;
  }
  return Math.max(1,number);
}
// Pairs of equal paragraphs, in order: the longest common subsequence of the
// two lists, or none when the lists are too long to compare that way.
function commonPairs(a,b){
  const n=a.length,m=b.length;
  if(!n||!m||n*m>4_000_000)return [];
  const table=Array.from({length:n+1},()=>new Uint16Array(m+1));
  for(let i=n-1;i>=0;i--)for(let j=m-1;j>=0;j--)table[i][j]=a[i]===b[j]?table[i+1][j+1]+1:Math.max(table[i+1][j],table[i][j+1]);
  const pairs=[];
  for(let i=0,j=0;i<n&&j<m;){
    if(a[i]===b[j]){pairs.push([i,j]);i++;j++;}
    else if(table[i+1][j]>=table[i][j+1])i++;else j++;
  }
  return pairs;
}
const highSurrogate=code=>code>=0xD800&&code<0xDC00,lowSurrogate=code=>code>=0xDC00&&code<0xE000;
// The changes that turn `before` into `after`, one hunk for each run of
// changed paragraphs, cut down to the words that differ.
export function textHunks(before,after,{context=40}={}){
  if(before===after)return [];
  const a=pieces(before),b=pieces(after);
  let head=0;while(head<a.length&&head<b.length&&a[head].text===b[head].text)head++;
  let tail=0;while(tail<a.length-head&&tail<b.length-head&&a[a.length-1-tail].text===b[b.length-1-tail].text)tail++;
  const middle=commonPairs(a.slice(head,a.length-tail).map(part=>part.text),b.slice(head,b.length-tail).map(part=>part.text));
  const anchors=[{aEnd:0,bEnd:0}];
  const anchor=(i,j)=>anchors.push({aStart:a[i].start,aEnd:a[i].end,bStart:b[j].start,bEnd:b[j].end});
  for(let i=0;i<head;i++)anchor(i,i);
  for(const [i,j] of middle)anchor(head+i,head+j);
  for(let i=tail;i>0;i--)anchor(a.length-i,b.length-i);
  anchors.push({aStart:before.length,bStart:after.length});
  const hunks=[];
  for(let k=1;k<anchors.length;k++){
    const from=anchors[k-1],to=anchors[k];
    const old=before.slice(from.aEnd,to.aStart),next=after.slice(from.bEnd,to.bStart);
    if(old===next)continue;
    let p=0;while(p<old.length&&p<next.length&&old[p]===next[p])p++;
    let s=0;while(s<old.length-p&&s<next.length-p&&old[old.length-1-s]===next[next.length-1-s])s++;
    // Whole words, so that a reader of the proposal sees what was meant.
    while(p>0&&!/\s/.test(old[p-1]))p--;
    while(s>0&&!/\s/.test(old[old.length-s]))s--;
    const at=from.aEnd+p,removed=old.slice(p,old.length-s),added=next.slice(p,next.length-s);
    let lead=before.slice(Math.max(0,at-context),at),trail=before.slice(at+removed.length,at+removed.length+context);
    if(lead&&lowSurrogate(lead.charCodeAt(0)))lead=lead.slice(1);
    if(trail&&highSurrogate(trail.charCodeAt(trail.length-1)))trail=trail.slice(0,-1);
    const blank=removed.length-removed.trimStart().length;
    hunks.push({at,paragraph:paragraphAt(before,at+(removed.trim()?blank:removed.length)),before:lead,from:removed,to:added,after:trail});
  }
  return hunks;
}

// Put hunks into a text. Each goes where it says when the words there still
// fit, otherwise at the one place where its words with their surroundings
// occur. Returns the new text, the hunks that found no place (`failed`) and
// those the text already holds (`done`), by index.
export function applyHunks(text,hunks){
  const placed=[],failed=[],done=[];
  // The one place where `middle` stands between its surroundings: with all of
  // them first, then with the nearest words only (another change close by may
  // have altered the rest).
  const locate=(lead,middle,trail)=>{
    for(const reach of [Infinity,12]){
      const a=reach<lead.length?lead.slice(-reach):lead,b=reach<trail.length?trail.slice(0,reach):trail,wanted=a+middle+b;
      if(!wanted)return -1;
      const first=text.indexOf(wanted);
      if(first>=0&&text.indexOf(wanted,first+1)<0)return first+a.length;
      if(lead.length<=12&&trail.length<=12)break;
    }
    return -1;
  };
  hunks.forEach((hunk,index)=>{
    const lead=hunk.before||'',trail=hunk.after||'',needle=lead+hunk.from+trail;
    let at=null;
    if(Number.isInteger(hunk.at)&&hunk.at>=lead.length&&text.startsWith(needle,hunk.at-lead.length)&&(needle||!text))at=hunk.at;
    else{const found=locate(lead,hunk.from,trail);if(found>=0)at=found;}
    if(at===null){(hunk.from!==hunk.to&&locate(lead,hunk.to,trail)>=0?done:failed).push(index);return;}
    placed.push({at,end:at+hunk.from.length,to:hunk.to,index});
  });
  placed.sort((x,y)=>x.at-y.at||x.index-y.index);
  let result='',from=0;
  for(const place of placed){
    if(place.at<from){failed.push(place.index);continue;}
    result+=text.slice(from,place.at)+place.to;from=place.end;
  }
  return {text:result+text.slice(from),failed:failed.sort((x,y)=>x-y),done};
}

// --- The proposal -----------------------------------------------------------

// A proposal from an item as published and as the proposer left it:
//   metadata: {before, after} (column → value)
//   texts: {english: {before, after, sha256}, original: {...}} (line ends as \n)
// Returns null when nothing differs.
export function makeProposal({id,metadata,texts={},note=''}){
  const proposal={proposal:proposalKind,version:proposalVersion,id};
  const fields={};
  for(const [field,value] of Object.entries(metadata?.after||{})){
    const was=metadata.before[field]??'';
    if(field!=='PIN'&&value!==was)fields[field]={from:was,to:value};
  }
  if(Object.keys(fields).length)proposal.fields=fields;
  const based={};
  for(const [language] of languages){
    const version=texts[language];
    if(!version||version.after===version.before)continue;
    proposal[language]=textHunks(version.before,version.after);
    based[language]=version.sha256??null;
  }
  if(Object.keys(based).length)proposal.based=based;
  if(!proposal.fields&&!Object.keys(based).length)return null;
  if(note.trim())proposal.note=note.trim();
  return proposal;
}

// Check a proposal from outside and return a clean copy. `source` is accepted
// only where the caller says so (files the workflow wrote).
export function validateProposal(value,{source=false}={}){
  const fail=message=>{throw Error(message);};
  const text=(input,name,limit)=>{if(typeof input!=='string'||input.length>limit)fail(`${name} must be text of at most ${limit} characters.`);return input;};
  if(!value||typeof value!=='object'||Array.isArray(value))fail('The proposal is not a JSON object.');
  for(const key of Object.keys(value))if(!['proposal','version','id','based','fields','original','english','note','source'].includes(key))fail(`The proposal has an entry this version does not know: ${key.slice(0,40)}.`);
  if(value.proposal!==proposalKind||value.version!==proposalVersion)fail('This is not a catalog correction proposal of version '+proposalVersion+'.');
  if(!validId(value.id))fail('The proposal does not name a catalog ID.');
  const result={proposal:proposalKind,version:proposalVersion,id:value.id};
  if(value.fields!==undefined){
    if(!value.fields||typeof value.fields!=='object'||Array.isArray(value.fields))fail('The changed catalogue details are not readable.');
    const names=Object.keys(value.fields);
    if(!names.length||names.length>60)fail('The proposal changes no catalogue detail, or too many.');
    result.fields={};
    for(const name of names){
      const change=value.fields[name];
      if(!name||name.length>80||name==='PIN'||name==='__proto__'||!change||typeof change!=='object')fail('The proposal changes a catalogue detail that cannot be changed.');
      result.fields[name]={from:text(change.from,name,limits.field),to:text(change.to,name,limits.field)};
      if(result.fields[name].from===result.fields[name].to)fail(`The proposal leaves ${name} as it is.`);
    }
  }
  for(const [language,label] of languages){
    if(value[language]===undefined)continue;
    const hunks=value[language];
    if(!Array.isArray(hunks)||!hunks.length||hunks.length>limits.hunks)fail(`${label}: between 1 and ${limits.hunks} changes can be proposed at once.`);
    result[language]=hunks.map(hunk=>{
      if(!hunk||typeof hunk!=='object'||!Number.isSafeInteger(hunk.at)||hunk.at<0||!Number.isSafeInteger(hunk.paragraph)||hunk.paragraph<1)fail(`${label}: a change does not say where it belongs.`);
      const clean={at:hunk.at,paragraph:hunk.paragraph,before:text(hunk.before,label,200),from:text(hunk.from,label,limits.json),to:text(hunk.to,label,limits.json),after:text(hunk.after,label,200)};
      if(clean.from===clean.to)fail(`${label}: a change leaves the text as it is.`);
      return clean;
    });
    const based=value.based?.[language];
    if(based!==null&&!/^[a-f\d]{64}$/.test(based||''))fail(`${label}: the proposal does not say which text it was made from.`);
    (result.based??={})[language]=based;
  }
  if(value.based!==undefined&&(!value.based||typeof value.based!=='object'||Object.keys(value.based).some(key=>!result.based||!(key in result.based))))fail('The proposal names a text it does not change.');
  if(!result.fields&&!result.based)fail('The proposal changes nothing.');
  if(value.note!==undefined){result.note=text(value.note,'The note',limits.note).trim();if(!result.note)delete result.note;}
  if(value.source!==undefined){
    const s=value.source;
    if(!source)fail('A proposal does not say where it came from; the repository records that.');
    if(!s||typeof s!=='object'||!Number.isSafeInteger(s.issue)||s.issue<1||!/^[A-Za-z\d][A-Za-z\d-]{0,38}(\[bot\])?$/.test(s.by||'')||Number.isNaN(Date.parse(s.at)))fail('The proposal’s record of where it came from is not readable.');
    result.source={issue:s.issue,by:s.by,at:s.at};
  }
  if(JSON.stringify(result).length>limits.json)fail('The proposal is too long. Propose the corrections in smaller parts.');
  return result;
}

// What a proposal changes, for people: one entry for each changed detail and
// each place in a text.
export function describeProposal(proposal){
  const changes=Object.entries(proposal.fields||{}).map(([field,change])=>({label:field,from:change.from,to:change.to}));
  for(const [language,label] of languages)for(const hunk of proposal[language]||[])changes.push({label:`${label}, paragraph ${hunk.paragraph}`,from:hunk.from,to:hunk.to,before:hunk.before,after:hunk.after});
  return changes;
}
export function summarizeProposal(proposal){
  const parts=Object.keys(proposal.fields||{});
  for(const [language,label] of languages){const count=proposal[language]?.length;if(count)parts.push(`${label} (${count} place${count===1?'':'s'})`);}
  return parts.join('; ');
}

// Put a proposal into an item ({metadata, original, english}; a text may be
// null). Nothing is forced: a detail that now reads otherwise, and a change
// whose place cannot be found, are listed in `problems` and left alone.
export function applyProposal(item,proposal){
  const result={metadata:{...item.metadata},original:item.original??null,english:item.english??null,problems:[],applied:0,already:0};
  const quote=value=>value===''?'(empty)':'“'+(value.length>120?value.slice(0,119)+'…':value)+'”';
  for(const [field,change] of Object.entries(proposal.fields||{})){
    const now=item.metadata[field];
    if(now===undefined)result.problems.push(`${field}: the catalog has no such column.`);
    else if(now.trim()===change.to.trim())result.already++;
    else if(now.trim()===change.from.trim()){result.metadata[field]=change.to;result.applied++;}
    else result.problems.push(`${field} now reads ${quote(now)}; the proposal changes ${quote(change.from)} to ${quote(change.to)}.`);
  }
  for(const [language,label] of languages){
    const hunks=proposal[language];
    if(!hunks)continue;
    const outcome=applyHunks(normalizeText(item[language]??''),hunks);
    result.applied+=hunks.length-outcome.failed.length-outcome.done.length;result.already+=outcome.done.length;
    if(outcome.failed.length<hunks.length-outcome.done.length)result[language]=outcome.text;
    for(const index of outcome.failed)result.problems.push(`${label}, paragraph ${hunks[index].paragraph}: the place was not found (${quote(hunks[index].from)} to ${quote(hunks[index].to)}).`);
  }
  return result;
}

// --- Sending a proposal -----------------------------------------------------

// A proposal travels as one block of letters and digits (its JSON, deflated,
// in base64url): an address can carry more of it than of plain text, most of
// all for Persian and Arabic, and a mail program cannot damage it.
const beginBlock='-----BEGIN CATALOG CORRECTION-----',endBlock='-----END CATALOG CORRECTION-----';
async function throughStream(bytes,stream,limit=Infinity){
  const reader=new Blob([bytes]).stream().pipeThrough(stream).getReader(),chunks=[];let size=0;
  for(;;){
    const {done,value}=await reader.read();
    if(done)break;
    size+=value.length;
    if(size>limit){await reader.cancel().catch(()=>{});throw Error('The proposal is too long.');}
    chunks.push(value);
  }
  const out=new Uint8Array(size);let at=0;for(const chunk of chunks){out.set(chunk,at);at+=chunk.length;}
  return out;
}
const toBase64Url=bytes=>{let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(binary).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');};
const fromBase64Url=text=>Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')),character=>character.charCodeAt(0));
export async function packProposal(proposal){
  return toBase64Url(await throughStream(new TextEncoder().encode(JSON.stringify(proposal)),new CompressionStream('deflate-raw')));
}
export const proposalBlock=(packed,wrap=0)=>beginBlock+'\n'+(wrap?packed.match(new RegExp(`.{1,${wrap}}`,'g')).join('\n'):packed)+'\n'+endBlock;
// The proposal in a text: an issue's body, a pasted e-mail, or plain JSON.
export async function readProposal(text,options){
  if(typeof text!=='string')throw Error('There is no proposal to read.');
  // A forwarded e-mail puts quotation marks before each line.
  const block=new RegExp(beginBlock+'([\\sA-Za-z0-9_-]+)'+endBlock).exec(text.replace(/^[ \t]*(?:>[ \t]*)+/gm,''));
  let value;
  if(block){
    const packed=block[1].replace(/\s+/g,'');
    if(!packed||packed.length>limits.packed)throw Error('The proposal is too long.');
    try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await throughStream(fromBase64Url(packed),new DecompressionStream('deflate-raw'),limits.json*4)));}
    catch(error){throw Error(error.message==='The proposal is too long.'?error.message:'The proposal block is damaged: copy it again, whole.');}
  }else{
    const from=text.indexOf('{'),to=text.lastIndexOf('}');
    if(from<0||to<from||to-from>limits.json*4)throw Error('No correction proposal was found in this text.');
    try{value=JSON.parse(text.slice(from,to+1));}catch{throw Error('No correction proposal was found in this text.');}
  }
  return validateProposal(value,options);
}
// Whether a text means to be a proposal at all (an issue that is not is left alone).
export const looksLikeProposal=text=>typeof text==='string'&&(text.includes(beginBlock)||text.includes(`"${proposalKind}"`));

export const proposalTitle=proposal=>`Correction proposal for ${proposal.id}`;
const preface=proposal=>`Correction proposed for catalog item ${proposal.id} with the “Propose a correction” page of the Partial Inventory browser.\n\nChanges: ${summarizeProposal(proposal)}.\n\nPlease leave the block below as it is: it holds the proposal.\n\n`;
// The page on GitHub that opens an issue holding the proposal. When the
// proposal is too long for an address, `pasted` is true and the body asks for
// the block to be pasted in (the page copies it first).
export function issueLink({owner,repository},proposal,packed){
  const base=`https://github.com/${owner}/${repository}/issues/new?`;
  const link=body=>base+new URLSearchParams({title:proposalTitle(proposal),body});
  const whole=link(preface(proposal)+'```\n'+proposalBlock(packed)+'\n```\n');
  if(whole.length<=limits.url)return {url:whole,pasted:false};
  return {url:link(preface(proposal)+'(Paste the proposal here in place of this line: the page has copied it for you.)\n'),pasted:true};
}
export function mailLink(address,proposal,packed){
  const link=body=>`mailto:${address}?subject=${encodeURIComponent(proposalTitle(proposal))}&body=${encodeURIComponent(body)}`;
  const whole=link(mailText(proposal,packed));
  if(whole.length<=limits.mail)return {url:whole,pasted:false};
  return {url:link(preface(proposal)+'(Paste the proposal here in place of this line: the page has copied it for you.)\n'),pasted:true};
}
export const mailText=(proposal,packed)=>preface(proposal)+(proposal.note?`Reason given: ${proposal.note}\n\n`:'')+proposalBlock(packed,64)+'\n';

// --- Three a day ------------------------------------------------------------

// The times (ISO) of the proposals a browser sent in the last day, oldest
// first, and when the next one may go.
export function recentProposals(times,now){
  return (Array.isArray(times)?times:[]).filter(time=>typeof time==='string'&&now-Date.parse(time)<limitWindow&&Date.parse(time)<=now).sort();
}
export function nextAllowed(times,now){
  const recent=recentProposals(times,now);
  return recent.length<dailyLimit?now:Date.parse(recent[recent.length-dailyLimit])+limitWindow;
}
