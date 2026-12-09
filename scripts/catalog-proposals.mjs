// Corrections proposed on the website's Propose a correction page, on the
// editor's side. A proposal the editor has accepted (its pull request merged)
// is a file under proposals/catalog on GitHub; Edit-Catalog-Item.cmd lists
// those files, opens the item with a proposal filled in, and remembers which
// proposals a saved edit took up. Publish-Editorial-Decisions.cmd then removes
// their files in the same pull request that publishes the corrections. A
// proposal that came by e-mail is pasted into the editor instead; it has no
// file. The format and the rules for placing a proposal are src/proposal.mjs.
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
export async function listProposals(root,{git=null}={}){
  root=path.resolve(root);
  let names=null,read,from='GitHub';
  try{
    git||=await tool('git',root);
    let ref='origin/main';
    try{await fetchMain(root,git);}catch{from='GitHub as this folder last saw it';}
    const files=publishedFiles(root,git,ref);
    names=await files.list(proposalFolder);read=name=>files.read(proposalFolder+'/'+name);
  }catch{
    from='this folder';
    try{names=await fs.readdir(path.join(root,proposalFolder));}catch(error){if(error.code!=='ENOENT')throw error;names=[];}
    read=name=>fs.readFile(path.join(root,proposalFolder,name));
  }
  const items=[];
  for(const name of names.filter(name=>proposalPath.test(proposalFolder+'/'+name)).sort()){
    const file=proposalFolder+'/'+name;
    try{items.push({file,proposal:validateProposal(JSON.parse(String(await read(name))),{source:true})});}
    catch(error){items.push({file,error:error.message});}
  }
  return {from,items};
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
