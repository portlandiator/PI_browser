// Correction proposals on GitHub (.github/workflows/correction-proposals.yml).
//
// The website's Propose a correction page sends a visitor to GitHub with an
// issue filled in; the issue's body holds the proposal (src/proposal.mjs).
// When such an issue is opened this script
//   - labels it, and leaves every other issue alone;
//   - closes it when its author has already sent three in the last 24 hours;
//   - closes it when the proposal cannot be read;
//   - otherwise writes the proposal as a readable file under
//     proposals/catalog on a new branch and opens a pull request for it.
// Merging that pull request accepts the proposal: Edit-Catalog-Item.cmd then
// lists it, and the editor's next catalog publication carries it and removes
// the file. When a proposal's pull request is closed, the branch is removed
// and the issue is told.
//
// Nothing a proposer wrote is run, and nothing of it is used as a file name,
// a branch name or Markdown: the file holds the checked proposal, written out
// again from its parts, and comments quote the proposer's words in code blocks.
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {proposalFolder,proposalLabel,dailyLimit,limitWindow,looksLikeProposal,readProposal,describeProposal,proposalTitle} from '../src/proposal.mjs';

export const branchOf=issue=>`proposals/issue-${issue}`;
// The proposal's file: the item's ID with anything but letters and digits made
// an underscore, and the issue's number, which makes the name unique.
export const fileOf=(id,issue)=>`${proposalFolder}/${id.replace(/[^A-Za-z0-9]+/g,'_')}-issue-${issue}.json`;
export function siteAddress(repository){
  const [owner,name]=repository.split('/');
  return `https://${owner.toLowerCase()}.github.io/${name}/`;
}

// One request to GitHub's API for this repository; an answer that is not a
// success is an error that carries the status.
export function github({repository,token,fetch=globalThis.fetch,api=process.env.GITHUB_API_URL||'https://api.github.com'}){
  return async(method,route,json)=>{
    const response=await fetch(`${api}/repos/${repository}${route}`,{method,headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',Authorization:'Bearer '+token,...json&&{'Content-Type':'application/json'}},body:json?JSON.stringify(json):undefined});
    const text=await response.text();
    let value=null;try{value=text?JSON.parse(text):null;}catch{}
    if(!response.ok){const error=Error(`GitHub answered ${response.status} to ${method} ${route}: ${value?.message||text.slice(0,200)}`);error.status=response.status;throw error;}
    return value;
  };
}

// A proposer's words as a code block: Markdown, links and @names in them stay
// plain text. The fence is longer than any run of backticks inside.
const clip=(text,limit)=>text.length>limit?text.slice(0,limit-1)+'…':text;
export function codeBlock(text,language=''){
  const fence='`'.repeat(Math.max(3,...[...text.matchAll(/`+/g)].map(match=>match[0].length+1)));
  return `${fence}${language}\n${text}\n${fence}`;
}
const lines=(mark,text)=>text.split('\n').map(line=>mark+line).join('\n');
// What a proposal changes, for the issue and the pull request.
export function proposalMarkdown(proposal,{site='',limit=40000}={}){
  const out=[`**Catalog item:** ${site?`[\`${proposal.id}\`](${site}?id=${encodeURIComponent(proposal.id)})`:'`'+proposal.id+'`'}`];
  if(proposal.note)out.push('**Reason given:**\n'+codeBlock(proposal.note,'text'));
  const changes=describeProposal(proposal);let shown=0,size=0;
  for(const change of changes){
    const parts=[];
    if(change.before)parts.push(lines('  ','…'+clip(change.before,200).replace(/\s+/g,' ')));
    if(change.from)parts.push(lines('- ',clip(change.from,3000)));
    if(change.to)parts.push(lines('+ ',clip(change.to,3000)));
    if(change.after)parts.push(lines('  ',clip(change.after,200).replace(/\s+/g,' ')+'…'));
    const part=`**${change.label.replace(/[^\p{L}\p{N} ,()_-]/gu,' ')}**${change.to?'':' (removed)'}\n${codeBlock(parts.join('\n'),'diff')}`;
    if(size+part.length>limit)break;
    out.push(part);size+=part.length;shown++;
  }
  if(shown<changes.length)out.push(`… and ${changes.length-shown} more change${changes.length-shown===1?'':'s'}, in the proposal’s file.`);
  return out.join('\n\n');
}

async function tolerate(statuses,work){try{return await work();}catch(error){if(statuses.includes(error.status))return null;throw error;}}

// An issue has been opened.
export async function handleIssue({issue,repository,request,now=Date.now(),defaultBranch='main',log=console.log}){
  if(issue.pull_request||!looksLikeProposal(issue.body))return {status:'ignored'};
  const number=issue.number,author=issue.user.login,site=siteAddress(repository);
  const comment=body=>request('POST',`/issues/${number}/comments`,{body});
  const decline=async(body,status,extra={})=>{await comment(body);await request('PATCH',`/issues/${number}`,{state:'closed',state_reason:'not_planned'});log(`#${number}: ${status}`);return {status,...extra};};
  await tolerate([422],()=>request('POST','/labels',{name:proposalLabel,color:'8b6c36',description:'A correction proposed with the site’s Propose a correction page'}));
  await request('POST',`/issues/${number}/labels`,{labels:[proposalLabel]});

  // Three a day for each person. Earlier proposals are told by what they
  // hold, not by a label, so that two opened together cannot miss each other.
  if(!['OWNER','MEMBER','COLLABORATOR'].includes(issue.author_association)){
    const since=new Date(now-limitWindow).toISOString();
    const earlier=(await request('GET',`/issues?creator=${encodeURIComponent(author)}&state=all&since=${since}&per_page=100`))
      .filter(other=>!other.pull_request&&other.number<number&&Date.parse(other.created_at)>=now-limitWindow&&looksLikeProposal(other.body))
      .map(other=>Date.parse(other.created_at)).sort((a,b)=>a-b);
    if(earlier.length>=dailyLimit){
      const next=new Date(earlier[earlier.length-dailyLimit]+limitWindow).toISOString().replace('T',' ').slice(0,16);
      return decline(`Thank you for this correction. Each person can send ${dailyLimit} correction proposals in 24 hours, and this one is over that number, so it has been closed unread. You are welcome to send it again after ${next} UTC.`,'limit');
    }
  }

  let proposal;
  try{proposal=await readProposal(issue.body);}
  catch(error){
    return decline(`This looks like a correction proposal, but it could not be read:\n\n${codeBlock(error.message,'text')}\n\nPlease prepare it again on the site’s [Propose a correction](${site}propose.html) page, and leave the block of letters as the page wrote it.`,'unreadable',{reason:error.message});
  }

  const file=fileOf(proposal.id,number),branch=branchOf(number);
  const record={...proposal,source:{issue:number,by:author,at:issue.created_at}};
  const base=(await request('GET',`/git/ref/heads/${defaultBranch}`)).object.sha;
  // A second run for the same issue finds the branch and the file in place.
  await tolerate([422],()=>request('POST','/git/refs',{ref:'refs/heads/'+branch,sha:base}));
  await tolerate([409,422],()=>request('PUT',`/contents/${file}`,{message:`Add the correction proposal for ${proposal.id} (#${number})`,content:Buffer.from(JSON.stringify(record,null,2)+'\n','utf8').toString('base64'),branch}));
  const summary=proposalMarkdown(proposal,{site}),title=`${proposalTitle(proposal)} (#${number})`;
  const body=`${summary}\n\nProposed by @${author} in #${number} with the site’s Propose a correction page.\n\n**Merging accepts the proposal.** That publishes nothing by itself: the editor’s next run of Publish-Editorial-Decisions.cmd takes the proposal up when it still fits the item (otherwise it waits in Edit-Catalog-Item.cmd under “Proposed corrections”), publishes the correction and removes \`${file}\` again. Closing this pull request without merging declines the proposal.\n\nCloses #${number}.`;
  let pull;
  try{pull=await request('POST','/pulls',{title,head:branch,base:defaultBranch,body});}
  catch(error){
    if(error.status!==403&&error.status!==422)throw error;
    const open=await tolerate([404,422],()=>request('GET',`/pulls?head=${encodeURIComponent(repository.split('/')[0]+':'+branch)}&state=all&per_page=1`));
    pull=open?.[0];
    if(!pull){
      // The repository does not let workflows open pull requests: the branch
      // is ready, and one click by the editor opens it.
      const link=`https://github.com/${repository}/compare/${defaultBranch}...${branch}?quick_pull=1&title=${encodeURIComponent(title)}&body=${encodeURIComponent(`Closes #${number}.`)}`;
      await comment(`Thank you, @${author}. The proposal is recorded on the branch \`${branch}\` for the editor.\n\n${summary}\n\n**For the editor:** this repository does not let its workflows open pull requests, so [open the pull request here](${link}). To have it opened automatically next time, tick “Allow GitHub Actions to create and approve pull requests” under Settings → Actions → General → Workflow permissions.`);
      log(`#${number}: branch ${branch} written; the pull request could not be opened (${error.message})`);
      return {status:'branch',branch,file};
    }
  }
  await tolerate([403,404,422],()=>request('POST',`/issues/${pull.number}/labels`,{labels:[proposalLabel]}));
  await comment(`Thank you, @${author}. Pull request #${pull.number} now holds this proposal for the editor; you will hear here what becomes of it.\n\n${summary}`);
  log(`#${number}: pull request #${pull.number} opened for ${proposal.id}`);
  return {status:'opened',pull:pull.number,branch,file};
}

// A pull request has been closed. Only those this script opened concern it.
export async function handleClosedPullRequest({pull,repository,request,log=console.log}){
  const match=/^proposals\/issue-(\d+)$/.exec(pull.head?.ref||'');
  if(!match||pull.head.repo?.full_name!==repository)return {status:'ignored'};
  const number=Number(match[1]);
  await tolerate([404,422],()=>request('DELETE',`/git/refs/heads/${pull.head.ref}`));
  if(pull.merged){
    await tolerate([404,410],()=>request('POST',`/issues/${number}/comments`,{body:`The editor has accepted this proposal (pull request #${pull.number}). It is checked against the item once more, and what is taken up appears on the site with the editor’s next catalog publication.`}));
    log(`#${number}: accepted`);return {status:'accepted',issue:number};
  }
  await tolerate([404,410],()=>request('POST',`/issues/${number}/comments`,{body:`Pull request #${pull.number} for this proposal was closed without being merged, so the proposal is not taken up as it stands.`}));
  await tolerate([404,410],()=>request('PATCH',`/issues/${number}`,{state:'closed',state_reason:'not_planned'}));
  log(`#${number}: declined`);return {status:'declined',issue:number};
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    const repository=process.env.GITHUB_REPOSITORY,token=process.env.GITHUB_TOKEN;
    if(!repository||!token||!process.env.GITHUB_EVENT_PATH)throw Error('This script runs in the Correction proposals workflow on GitHub.');
    const event=JSON.parse(await fs.readFile(process.env.GITHUB_EVENT_PATH,'utf8')),request=github({repository,token});
    const result=event.issue&&event.action==='opened'?await handleIssue({issue:event.issue,repository,request,defaultBranch:event.repository?.default_branch||'main'})
      :event.pull_request&&event.action==='closed'?await handleClosedPullRequest({pull:event.pull_request,repository,request})
      :{status:'ignored'};
    console.log(JSON.stringify(result));
  }catch(error){console.error(error.message);process.exitCode=1;}
}
