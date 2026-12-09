// Propose a correction: the page behind the link at the foot of Catalog view.
// It shows one item as the catalog item editor of the maintenance tools does
// (catalogue details, original text, English translation) and turns what the
// visitor changes into a proposal (src/proposal.mjs). Nothing is sent from
// here: the visitor takes the proposal to GitHub, where it becomes an issue
// and then a pull request, or sends it by e-mail.
//
// The catalogue details come from the item's record on this site. The texts
// come from the source archive on GitHub (data/collection), because a
// correction has to be made in the source text, with its markup, and the
// record only holds the text as it is displayed.
import {loadCompressed} from './data.mjs';
import {recordFilename} from './record-file.mjs';
import {siteRepository} from './visitor-count.mjs';
import {tarEntries,findTarEntry} from './tar-reader.mjs';
import {languages,validId,normalizeText,decodeText,sha256Hex,archivePlace,makeProposal,describeProposal,packProposal,proposalBlock,issueLink,mailLink,mailText,limits,dailyLimit,limitWindow,recentProposals,nextAllowed} from './proposal.mjs';

export const sentKey='pi-correction-proposals';

// One text file of the source archive: its bytes, or null when the archive
// has none for this item. The shard is searched with range requests; where a
// browser or the network does not allow those, it is downloaded whole. GitHub
// is told nothing beyond the request itself: no cookie and no referring page.
const quiet={credentials:'omit',referrerPolicy:'no-referrer'};
export async function archiveText({owner,repository},language,id,fetch=globalThis.fetch){
  const {shard,name}=await archivePlace(language,id);
  const url=`https://raw.githubusercontent.com/${owner}/${repository}/HEAD/data/collection/${shard}`;
  try{
    const head=await fetch(url,{...quiet,method:'HEAD'}),total=Number(head.headers.get('content-length'));
    if(!head.ok||!total)throw Error('No length');
    return await findTarEntry(async(from,to)=>{
      const response=await fetch(url,{...quiet,headers:{Range:`bytes=${from}-${to-1}`}});
      const part=response.status===206?new Uint8Array(await response.arrayBuffer()):null;
      if(part?.length!==to-from)throw Error('No range');
      return part;
    },total,name);
  }catch{
    const response=await fetch(url,quiet);
    if(!response.ok)throw Error('The source text could not be read from GitHub. Please try again in a moment.');
    return tarEntries(new Uint8Array(await response.arrayBuffer())).get(name)??null;
  }
}

function start(){
  const $=id=>document.getElementById(id);
  const element=(tag,text,className)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(className)node.className=className;return node;};
  const repository=siteRepository(new URL('./',import.meta.url));
  let current=null,busy=false,request=0,dataset=null,ready=null;
  const status=(text,error=false)=>{$('status').textContent=text;$('status').classList.toggle('error',error);};

  // --- Three a day, noted in this browser ---------------------------------
  const sent=()=>{try{const value=JSON.parse(localStorage.getItem(sentKey));return Array.isArray(value)?value.filter(entry=>entry&&typeof entry.at==='string'):[];}catch{return [];}};
  const times=()=>sent().map(entry=>entry.at);
  function note(key){
    const now=Date.now(),kept=sent().filter(entry=>now-Date.parse(entry.at)<limitWindow);
    if(!kept.some(entry=>entry.key===key))kept.push({at:new Date(now).toISOString(),key});
    try{localStorage.setItem(sentKey,JSON.stringify(kept));}catch{}
  }
  function allowance(){
    const now=Date.now(),used=recentProposals(times(),now).length,next=nextAllowed(times(),now);
    const key=ready?.key,again=key&&sent().some(entry=>entry.key===key&&now-Date.parse(entry.at)<limitWindow);
    const open=used<dailyLimit||again;
    $('allowance').textContent=open
      ?(used?`You have sent ${used} of your ${dailyLimit} proposals for today.`:`You can send ${dailyLimit} proposals a day.`)
      :`You have sent ${dailyLimit} proposals in the last 24 hours. The next one can go after ${new Date(next).toLocaleString([], {weekday:'long',hour:'numeric',minute:'2-digit'})}; your corrections stay on this page until you leave it.`;
    for(const id of ['github','mail'])$(id).setAttribute('aria-disabled',String(!open));
    $('copy').disabled=!open;
    return open;
  }

  // --- The item ------------------------------------------------------------
  async function load(id){
    if(busy)return;
    if(current&&changed()&&!confirm('Discard the corrections on this page and open another item?'))return;
    const token=++request;
    busy=true;buttons();$('editor').hidden=true;$('send').hidden=true;current=null;ready=null;
    try{
      if(!validId(id))throw Error('Enter an exact catalog ID, such as AB12891. It is shown with every item in Catalog view.');
      if(!repository)throw Error('Corrections can be proposed on the published website only.');
      status(`Opening ${id}…`);
      dataset??=fetch(new URL('./stats.json',import.meta.url),{cache:'no-cache'}).then(response=>{if(!response.ok)throw Error('The collection could not be read. Please reload the page.');return response.json();}).then(stats=>new URL(stats.dataset||'./',import.meta.url)).catch(error=>{dataset=null;throw error;});
      let record;
      try{record=await loadCompressed(new URL('data/'+encodeURIComponent(recordFilename(id)),await dataset));}
      catch(error){throw Error(/\(404\)/.test(error.message)?`No item has the exact ID ${id}. IDs are case-sensitive.`:error.message);}
      if(record.id!==id)throw Error(`No item has the exact ID ${id}. IDs are case-sensitive.`);
      status(`Reading the source text of ${id} from GitHub…`);
      const texts={};
      await Promise.all(languages.map(async([language])=>{
        texts[language]=null;
        if(!record[language==='english'?'hasEnglish':'hasOriginal'])return;
        const bytes=await archiveText(repository,language,id);
        if(bytes)texts[language]={before:normalizeText(decodeText(bytes)),sha256:await sha256Hex(bytes)};
      }));
      if(token!==request)return;
      // The record renames some source values for display; the source's own are kept beside them.
      current={id,metadata:{...record.metadata,...record.metadataOriginalValues},texts};
      fill();
      status('Correct what is wrong below, then review the proposal.');
      history.replaceState(null,'',new URL('?id='+encodeURIComponent(id),location.href));
    }catch(error){if(token===request)status(error.message,true);}
    finally{if(token===request){busy=false;buttons();}}
  }
  function fill(){
    $('heading').textContent='Catalog item '+current.id;$('id').value=current.id;
    $('live').href=new URL('./?id='+encodeURIComponent(current.id),import.meta.url);
    $('fields').replaceChildren();
    for(const [field,value] of Object.entries(current.metadata)){
      const label=element('label'),input=element('textarea');
      label.append(element('span',field),input);
      input.value=value;input.rows=field==='PIN'?1:2;input.dataset.field=field;input.readOnly=field==='PIN';input.spellcheck=false;
      $('fields').append(label);
    }
    for(const [language,label] of languages){
      const text=current.texts[language],box=$(language);
      box.hidden=!text;box.value=text?.before??'';box.classList.remove('changed');
      $(language+'-note').textContent=text
        ?`This is the source text. Keep its paragraph breaks (blank lines) and any markup such as \\textit{…} or \\footnote{…}.`
        :`No ${label.toLowerCase()} is published for this item. If you can supply one, say so in your note below.`;
    }
    $('note').value='';
    $('editor').hidden=false;$('send').hidden=true;ready=null;
    marks();
  }
  const fieldInputs=()=>[...$('fields').querySelectorAll('textarea')];
  function edited(){
    return {
      metadata:{before:current.metadata,after:Object.fromEntries(fieldInputs().map(input=>[input.dataset.field,input.value]))},
      texts:Object.fromEntries(languages.filter(([language])=>current.texts[language]).map(([language])=>[language,{...current.texts[language],after:normalizeText($(language).value)}])),
    };
  }
  function changed(){
    if(!current)return 0;
    const now=edited();
    return Object.entries(now.metadata.after).filter(([field,value])=>value!==current.metadata[field]).length+Object.values(now.texts).filter(text=>text.after!==text.before).length;
  }
  function marks(){
    for(const input of fieldInputs())input.closest('label').classList.toggle('changed',input.value!==current.metadata[input.dataset.field]);
    for(const [language] of languages)if(current.texts[language])$(language).classList.toggle('changed',normalizeText($(language).value)!==current.texts[language].before);
    const count=changed();
    $('changes').textContent=count?`${count} part${count===1?'':'s'} changed`:'Nothing changed yet';
    buttons();
  }
  function buttons(){
    $('load').disabled=busy;
    $('review').disabled=busy||!current||!changed();
    $('undo').disabled=busy||!current||(!changed()&&!$('note').value);
  }

  // --- The proposal ---------------------------------------------------------
  const clip=(text,limit=400)=>text.length>limit?text.slice(0,limit-1)+'…':text;
  function summary(proposal){
    const list=$('summary');list.replaceChildren();
    for(const change of describeProposal(proposal)){
      const item=element('li'),line=element('span');
      const rtl=change.label.startsWith('Original')||/[֐-ࣿ]/.test(change.from+change.to);
      if(rtl){line.dir='rtl';line.style.display='block';}
      if(change.before)line.append(element('span','…'+change.before.replace(/\s+/g,' ').slice(-30),'context'));
      if(change.from)line.append(element('del',clip(change.from)));
      if(change.from&&change.to)line.append(' ');
      if(change.to)line.append(element('ins',clip(change.to)));
      if(!change.to)line.append(element('span',' (removed)','context'));
      if(change.after)line.append(element('span',change.after.replace(/\s+/g,' ').slice(0,30)+'…','context'));
      item.append(element('strong',change.label),line);list.append(item);
    }
    if(proposal.note){const item=element('li');item.append(element('strong','Your reason'),proposal.note);list.append(item);}
  }
  async function review(){
    if(busy||!current)return;
    busy=true;buttons();
    try{
      const proposal=makeProposal({id:current.id,...edited(),note:$('note').value});
      if(!proposal){status('Nothing has been changed yet.',true);return;}
      const packed=await packProposal(proposal);
      if(packed.length>limits.packed||JSON.stringify(proposal).length>limits.json)throw Error('This is too much for one proposal. Send the corrections of one part first (undo the others), then the rest as a second proposal.');
      const address=new URL($('mail-address').href).pathname;
      ready={proposal,key:(await sha256Hex(new TextEncoder().encode(packed))).slice(0,16),text:mailText(proposal,packed),github:issueLink(repository,proposal,packed),mail:mailLink(address,proposal,packed),block:proposalBlock(packed,64)};
      summary(proposal);
      $('github').href=ready.github.url;$('mail').href=ready.mail.url;$('text').value=ready.text;
      $('github-paste').hidden=$('mail-paste').hidden=true;
      $('send').hidden=false;allowance();
      status('Check the proposal below, then send it.');
      $('send').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});$('send').focus({preventScroll:true});
    }catch(error){status(error.message,true);}
    finally{busy=false;buttons();}
  }
  async function copy(text){
    try{await navigator.clipboard.writeText(text);return true;}
    catch{
      const box=$('text');box.closest('details').open=true;box.value=text;box.focus();box.select();
      try{return document.execCommand('copy');}catch{return false;}
    }
  }
  // Sending is the visitor's own step on GitHub or in a mail program; the page
  // only notes that a proposal was handed over (to GitHub, to the mail program
  // or to the clipboard), so that it can keep to three a day. The same proposal
  // handed over twice counts once.
  function send(way,event){
    if(!ready||!allowance()){event.preventDefault();return;}
    const link=ready[way];
    if(link.pasted){
      $(way+'-paste').hidden=false;
      copy(way==='github'?'```\n'+ready.block+'\n```':ready.text).then(done=>{if(!done)status('The proposal could not be copied automatically. Copy it from “The proposal as it is sent” below.',true);});
    }
    note(ready.key);allowance();
  }

  $('lookup').addEventListener('submit',event=>{event.preventDefault();load($('id').value.trim());});
  $('editor').addEventListener('input',()=>{if(!current)return;$('send').hidden=true;ready=null;marks();});
  $('review').addEventListener('click',review);
  $('undo').addEventListener('click',()=>{if(current&&confirm('Undo every change on this page?')){fill();status('The item is as published again.');}});
  $('github').addEventListener('click',event=>send('github',event));
  $('mail').addEventListener('click',event=>send('mail',event));
  // A copied proposal is on its way by e-mail as much as one handed to the mail program, so it counts too.
  $('copy').addEventListener('click',async()=>{
    if(!ready||!allowance())return;
    const {key,text}=ready,done=await copy(text);
    if(done){note(key);allowance();}
    status(done?'The proposal has been copied. Paste it into an e-mail to the address shown.':'The proposal could not be copied automatically. Copy it from “The proposal as it is sent” below.',!done);
  });
  addEventListener('beforeunload',event=>{if(current&&changed()){event.preventDefault();event.returnValue='';}});
  buttons();
  const asked=new URLSearchParams(location.search).get('id');
  if(asked){$('id').value=asked;load(asked.trim());}
}

if(typeof document!=='undefined')start();
