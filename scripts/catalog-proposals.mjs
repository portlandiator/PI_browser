// Corrections proposed on the website's Propose a correction page, on the
// editor's side. A proposal the editor has accepted (its pull request merged)
// is a file under proposals/catalog on GitHub; Edit-Catalog-Item.cmd lists
// those files, opens the item with a proposal filled in, and remembers which
// proposals a saved edit took up. Publish-Editorial-Decisions.cmd takes up
// itself those that fit their item and nobody has reviewed, and removes the
// files in the same pull request that publishes the corrections. A proposal
// that came by e-mail is pasted into the editor instead; it has no file. The
// format and the rules for placing a proposal are src/proposal.mjs.
import fs from 'node:fs/promises';
import path from 'node:path';
import {proposalFolder,validateProposal,readProposal,applyProposal,summarizeProposal} from '../src/proposal.mjs';
import {publishedFiles,fetchMain} from './catalog-edits.mjs';
import {tool} from './publish-tools.mjs';

export {proposalFolder};
export const proposalPath=/^proposals\/catalog\/[A-Za-z0-9_.-]+\.json$/;

// The accepted proposals: the files on GitHub's main branch (fetched now, or
// as last fetched when GitHub cannot be reached), or this folder's own when
// Git cannot be asked. A file that cannot be read is listed with the reason.
// `fetch: false` when the caller has just fetched.
export async function listProposals(root,{git=null,fetch=true}={}){
  root=path.resolve(root);
  let names=null,read,from='GitHub';
  try{
    git||=await tool('git',root);
    let ref='origin/main';
    if(fetch)try{await fetchMain(root,git);}catch{from='GitHub as this folder last saw it';}
    const files=publishedFiles(root,git,ref);
    names=await files.list(proposalFolder);read=name=>files.read(proposalFolder+'/'+name);
  }catch{
    from='this folder';
    try{names=await fs.readdir(path.join(root,proposalFolder));}catch(error){if(error.code!=='ENOENT')throw error;names=[];}
    read=name=>fs.readFile(path.join(root,proposalFolder,name));
  }
  const items=[];
  // In the order of their issues (issue-99 before issue-101).
  for(const name of names.filter(name=>proposalPath.test(proposalFolder+'/'+name)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))){
    const file=proposalFolder+'/'+name;
    try{items.push({file,proposal:validateProposal(JSON.parse(String(await read(name))),{source:true})});}
    catch(error){items.push({file,error:error.message});}
  }
  return {from,items};
}

// The publisher's part. An accepted proposal that no pending edit has taken up
// becomes a pending edit here when all of it fits the item as this computer has
// it: the same entry that Review and Save as pending edit make in the editor
// (`edits` is a CatalogEdits). Merging a proposal's pull request publishes
// nothing by itself, and an editor used to running the publisher has then done
// everything a correction needs. What does not fit, and an item whose pending
// entry is more than a saved edit, is left for the editor with the reason.
// `record: false` (a dry run) saves nothing.
export async function takeUpProposals(edits,{items},{record=true}={}){
  const taken=[],left=[];
  const held=new Set(Object.values((await edits.pending.read()).items).flatMap(entry=>entry?.proposals||[]));
  for(const {file,proposal} of items){
    if(!proposal||held.has(file))continue;
    const about={file,id:proposal.id,by:proposal.source?.by||null,issue:proposal.source?.issue||null,note:proposal.note||'',summary:summarizeProposal(proposal)};
    try{
      const entry=await edits.pending.get(proposal.id);
      if(entry?.action==='delete')throw Error('the item is marked for deletion');
      if(entry&&(entry.action!=='edit'||entry.publishedIn||entry.applied||entry.base))throw Error('the item has a pending edit that is being published or was saved elsewhere');
      const item=await edits.load(proposal.id),review=reviewProposal(item,proposal,file);
      const {problems,applied}=review.proposal;
      if(problems.length)throw Error(problems.length===1?problems[0]:`${problems.length} of its changes do not fit the item as it is now`);
      if(!applied&&!entry)throw Error('the item already reads this way, so nothing is left to publish; delete the file on GitHub');
      if(record)await edits.save({id:item.id,state:item.state,...review.proposed,proposals:[file]});
      taken.push({...about,already:!applied});
    }catch(error){left.push({...about,reason:error.message});}
  }
  return {taken,left};
}
// What the publisher prints about them. Proposers' words are shown without
// control characters.
export function takeUpReport({taken,left},{record=true}={}){
  const plain=text=>text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g,' ').trim();
  const who=p=>`${p.id}${p.by?`, proposed by @${p.by}${p.issue?' in #'+p.issue:''}`:''}: ${p.summary}`;
  const lines=[];
  if(taken.length){
    lines.push(`Proposed corrections accepted on GitHub, ${record?'taken up as pending edits':'which would be taken up as pending edits'} (${taken.length}):`);
    for(const p of taken){
      lines.push('  '+who(p)+(p.already?' (the pending edit of this item already holds it)':''));
      if(p.note)lines.push('    Reason given: '+plain(p.note));
    }
  }
  if(left.length){
    lines.push(`Proposed corrections accepted on GitHub that are left for Edit-Catalog-Item.cmd (${left.length}; click Review under "Proposed corrections" there):`);
    for(const p of left)lines.push('  '+who(p)+' — '+plain(p.reason));
  }
  return lines;
}

// The editor's list: each proposal with what it changes and who sent it.
// `taken` (file → item ID) marks proposals a pending edit has taken up.
export function proposalList({from,items},taken=new Map()){
  return {from,items:items.map(({file,proposal,error})=>proposal
    ?{file,id:proposal.id,by:proposal.source?.by||null,issue:proposal.source?.issue||null,note:proposal.note||'',summary:summarizeProposal(proposal),...taken.has(file)&&{pending:taken.get(file)}}
    :{file,error})};
}

// An item with a proposal put into it, for the editor to check. `item` is the
// editor's view (its pending edit when it has one); nothing is saved.
export function reviewProposal(item,proposal,file=null){
  const applied=applyProposal(item,proposal);
  return {...item,proposed:{metadata:applied.metadata,original:applied.original,english:applied.english},
    proposal:{file,by:proposal.source?.by||null,issue:proposal.source?.issue||null,note:proposal.note||'',summary:summarizeProposal(proposal),problems:applied.problems,applied:applied.applied,already:applied.already}};
}
export const pastedProposal=text=>readProposal(text,{source:true});

// The proposals that the corrections of one publication take up: the files to
// remove from GitHub (those still there) and a paragraph for the pull request.
export async function proposalCredits(files,entries,ids){
  const taken=[],lines=[];
  for(const id of ids)for(const file of entries[id]?.proposals||[]){
    if(!proposalPath.test(file)||taken.includes(file))continue;
    const bytes=await files.read(file);
    if(!bytes)continue;
    let source=null;try{source=validateProposal(JSON.parse(String(bytes)),{source:true}).source;}catch{}
    taken.push(file);
    lines.push(`- \`${id}\`: ${source?`proposed by @${source.by} in #${source.issue}`:'proposed on the website'} (\`${file}\`)`);
  }
  return {files:taken,text:lines.length?`**Proposed on the website (${lines.length}):** these corrections take up proposals the editor accepted earlier. Their files leave \`${proposalFolder}\` with this pull request.\n`+lines.join('\n'):''};
}
