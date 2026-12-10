import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {handleIssue,handleClosedPullRequest,proposalMarkdown,codeBlock,github,branchOf,fileOf,siteAddress} from '../scripts/correction-proposals.mjs';
import {makeProposal,packProposal,issueLink,validateProposal,proposalLabel,proposalFolder} from '../src/proposal.mjs';
import {codeDependencies} from '../scripts/deployment-cache.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const repository='portlandiator/PI_browser';
const now=Date.parse('2026-12-09T12:00:00Z'),hours=n=>new Date(now-n*3600000).toISOString();
const text='In the Name of God.\n\nSecond paragraph with teh typo, and more words after it.';
const proposal=(id='BH00245',note='Compared with the printed volume.')=>makeProposal({id,metadata:{before:{Title:'Old title'},after:{Title:'New title'}},texts:{english:{before:text,after:text.replace('teh','the'),sha256:'a'.repeat(64)}},note});
// The issue's body exactly as the page's link fills it in.
const bodyOf=async value=>new URL(issueLink({owner:'portlandiator',repository:'PI_browser'},value,await packProposal(value)).url).searchParams.get('body');
const issueOf=async(number,{login='visitor',association='NONE',value=proposal(),created=hours(0),body}={})=>({number,user:{login},author_association:association,created_at:created,body:body??await bodyOf(value)});

// GitHub, as far as the script asks it.
function fakeGitHub({earlier=[],refuse={}}={}){
  const calls=[];
  const request=async(method,route,json)=>{
    calls.push({method,route,json});
    const key=method+' '+route.split('?')[0];
    if(refuse[key]){const error=Error('refused');error.status=refuse[key];throw error;}
    if(method==='GET'&&route.startsWith('/issues?'))return earlier;
    if(method==='GET'&&route==='/git/ref/heads/main')return {object:{sha:'c'.repeat(40)}};
    if(method==='POST'&&route==='/pulls')return {number:321};
    if(method==='GET'&&route.startsWith('/pulls?'))return [];
    return {};
  };
  return {request,calls,did:(method,route)=>calls.filter(call=>call.method===method&&call.route.split('?')[0]===route)};
}
const quiet=()=>{};

test('an ordinary issue is left alone',async()=>{
  const hub=fakeGitHub();
  for(const body of ['The search is slow on my phone.','',null])assert.deepEqual(await handleIssue({issue:{...await issueOf(7),body},repository,request:hub.request,now,log:quiet}),{status:'ignored'});
  assert.deepEqual(await handleIssue({issue:{...await issueOf(8),pull_request:{}},repository,request:hub.request,now,log:quiet}),{status:'ignored'});
  assert.deepEqual(hub.calls,[]);
});

test('a proposal becomes a file on a branch and a pull request',async()=>{
  const hub=fakeGitHub({refuse:{'POST /labels':422}}),value=proposal();
  const result=await handleIssue({issue:await issueOf(41,{value,created:'2026-12-09T11:59:00Z'}),repository,request:hub.request,now,log:quiet});
  assert.deepEqual(result,{status:'opened',pull:321,branch:'proposals/issue-41',file:'proposals/catalog/BH00245-issue-41.json'});
  assert.deepEqual(hub.did('POST','/issues/41/labels')[0].json,{labels:[proposalLabel]});
  // The branch starts at main and holds one new file: the checked proposal with where it came from.
  assert.deepEqual(hub.did('POST','/git/refs')[0].json,{ref:'refs/heads/proposals/issue-41',sha:'c'.repeat(40)});
  const [put]=hub.did('PUT','/contents/proposals/catalog/BH00245-issue-41.json');
  assert.equal(put.json.branch,'proposals/issue-41');assert.equal(put.json.message,'Add the correction proposal for BH00245 (#41)');
  const written=Buffer.from(put.json.content,'base64').toString('utf8');
  assert(written.endsWith('}\n'));
  const record=JSON.parse(written);
  assert.deepEqual(record,{...value,source:{issue:41,by:'visitor',at:'2026-12-09T11:59:00Z'}});
  assert.deepEqual(validateProposal(record,{source:true}),record);
  // The pull request says what merging does, and closes the issue when merged.
  const [pull]=hub.did('POST','/pulls');
  assert.deepEqual({title:pull.json.title,head:pull.json.head,base:pull.json.base},{title:'Correction proposal for BH00245 (#41)',head:'proposals/issue-41',base:'main'});
  assert.match(pull.json.body,/^\*\*Catalog item:\*\* \[`BH00245`\]\(https:\/\/portlandiator\.github\.io\/PI_browser\/\?id=BH00245\)/);
  assert.match(pull.json.body,/Proposed by @visitor in #41/);assert.match(pull.json.body,/\*\*Merging accepts the proposal\.\*\*/);assert.match(pull.json.body,/\n\nCloses #41\.$/);
  assert.match(pull.json.body,/\*\*Title\*\*\n```diff\n- Old title\n\+ New title\n```/);
  assert.match(pull.json.body,/\*\*English translation, paragraph 2\*\*\n```diff\n  …the Name of God\. Second paragraph with\s*\n- teh\n\+ the\n   typo, and more words after it\.…\n```/);
  assert.deepEqual(hub.did('POST','/issues/321/labels')[0].json,{labels:[proposalLabel]});
  const [comment]=hub.did('POST','/issues/41/comments');
  assert.match(comment.json.body,/^Thank you, @visitor\. Pull request #321 now holds this proposal/);
  assert.equal(hub.did('PATCH','/issues/41').length,0);
});

test('a person\'s fourth proposal in a day is closed unread',async()=>{
  const other=await bodyOf(proposal('AB00001'));
  const earlier=[
    {number:30,created_at:hours(23),body:other},{number:35,created_at:hours(5),body:other},{number:38,created_at:hours(1),body:other},
    // Not counted: older than a day, an ordinary issue, a pull request, and one opened after this one.
    {number:20,created_at:hours(25),body:other},{number:36,created_at:hours(4),body:'A question about the search.'},
    {number:37,created_at:hours(3),body:other,pull_request:{}},{number:45,created_at:hours(0),body:other},
  ];
  const hub=fakeGitHub({earlier});
  assert.deepEqual(await handleIssue({issue:await issueOf(41),repository,request:hub.request,now,log:quiet}),{status:'limit'});
  assert.match(hub.did('GET','/issues')[0].route,/^\/issues\?creator=visitor&state=all&since=2026-12-08T12%3A00%3A00\.000Z&per_page=100$|^\/issues\?creator=visitor&state=all&since=2026-12-08T12:00:00\.000Z&per_page=100$/);
  assert.match(hub.did('POST','/issues/41/comments')[0].json.body,/Each person can send 3 correction proposals in 24 hours.*again after 2026-12-09 13:00 UTC\./);
  assert.deepEqual(hub.did('PATCH','/issues/41')[0].json,{state:'closed',state_reason:'not_planned'});
  assert.equal(hub.did('POST','/git/refs').length+hub.did('POST','/pulls').length,0);
  // With two earlier ones the third goes through.
  const third=fakeGitHub({earlier:earlier.filter(issue=>issue.number!==30)});
  assert.equal((await handleIssue({issue:await issueOf(41),repository,request:third.request,now,log:quiet})).status,'opened');
  // The repository's own people are not counted.
  for(const association of ['OWNER','COLLABORATOR','MEMBER']){
    const own=fakeGitHub({earlier});
    assert.equal((await handleIssue({issue:await issueOf(41,{association}),repository,request:own.request,now,log:quiet})).status,'opened');
    assert.equal(own.did('GET','/issues').length,0);
  }
});

test('a proposal that cannot be read is closed, and nothing of it is trusted',async()=>{
  const hub=fakeGitHub();
  const forged=JSON.stringify({proposal:'pi-catalog-correction',version:1,id:'BH00245',fields:{Title:{from:'a',to:'b'}},'@everyone [x](http://spam.example) ```':1});
  const result=await handleIssue({issue:await issueOf(50,{body:'Here you go\n'+forged}),repository,request:hub.request,now,log:quiet});
  assert.equal(result.status,'unreadable');
  const body=hub.did('POST','/issues/50/comments')[0].json.body;
  // The proposer's own words appear only inside a code block longer than any fence in them.
  assert.match(body,/could not be read:\n\n````text\nThe proposal has an entry this version does not know: @everyone \[x\]\(http:\/\/spam\.example\) ```\.\n````\n\n/);
  assert.deepEqual(hub.did('PATCH','/issues/50')[0].json,{state:'closed',state_reason:'not_planned'});
  assert.equal(hub.did('POST','/git/refs').length,0);
  // A proposer cannot say who sent a proposal, or name a file or a branch.
  const claimed=await issueOf(51,{body:JSON.stringify({...proposal(),source:{issue:1,by:'portlandiator',at:hours(1)}})});
  assert.equal((await handleIssue({issue:claimed,repository,request:fakeGitHub().request,now,log:quiet})).status,'unreadable');
  assert.equal(fileOf('AB00292 (2)',7),'proposals/catalog/AB00292_2_-issue-7.json');
  assert.equal(fileOf('ابجد/../x',7),'proposals/catalog/_x-issue-7.json');
  assert.equal(branchOf(7),'proposals/issue-7');
  assert.equal(siteAddress('Portlandiator/PI_browser'),'https://portlandiator.github.io/PI_browser/');
});

test('where workflows may not open pull requests, the branch waits for one click',async()=>{
  const hub=fakeGitHub({refuse:{'POST /pulls':403}});
  const result=await handleIssue({issue:await issueOf(41),repository,request:hub.request,now,log:quiet});
  assert.deepEqual(result,{status:'branch',branch:'proposals/issue-41',file:'proposals/catalog/BH00245-issue-41.json'});
  const body=hub.did('POST','/issues/41/comments')[0].json.body;
  assert.match(body,/\[open the pull request here\]\(https:\/\/github\.com\/portlandiator\/PI_browser\/compare\/main\.\.\.proposals\/issue-41\?quick_pull=1&title=Correction%20proposal%20for%20BH00245%20\(%2341\)&body=Closes%20%2341\.\)/);
  assert.match(body,/Allow GitHub Actions to create and approve pull requests/);
  // A second run for the same issue finds the branch, the file and the pull request in place.
  const again=fakeGitHub({refuse:{'POST /git/refs':422,'PUT /contents/proposals/catalog/BH00245-issue-41.json':422,'POST /pulls':422}});
  const request=async(method,route,json)=>method==='GET'&&route.startsWith('/pulls?')?(again.calls.push({method,route}),[{number:99}]):again.request(method,route,json);
  assert.deepEqual(await handleIssue({issue:await issueOf(41),repository,request,now,log:quiet}),{status:'opened',pull:99,branch:'proposals/issue-41',file:'proposals/catalog/BH00245-issue-41.json'});
  // Anything else GitHub refuses is an error, not a silence.
  await assert.rejects(handleIssue({issue:await issueOf(41),repository,request:fakeGitHub({refuse:{'GET /git/ref/heads/main':500}}).request,now,log:quiet}),/refused/);
});

test('a closed pull request tidies its branch and tells the issue',async()=>{
  const pull=(merged,ref='proposals/issue-41',full_name=repository)=>({number:321,merged,head:{ref,repo:{full_name}}});
  const accepted=fakeGitHub();
  assert.deepEqual(await handleClosedPullRequest({pull:pull(true),repository,request:accepted.request,log:quiet}),{status:'accepted',issue:41});
  assert.equal(accepted.did('DELETE','/git/refs/heads/proposals/issue-41').length,1);
  assert.match(accepted.did('POST','/issues/41/comments')[0].json.body,/The editor has accepted this proposal \(pull request #321\)/);
  assert.equal(accepted.did('PATCH','/issues/41').length,0);
  const declined=fakeGitHub({refuse:{'DELETE /git/refs/heads/proposals/issue-41':422}});
  assert.deepEqual(await handleClosedPullRequest({pull:pull(false),repository,request:declined.request,log:quiet}),{status:'declined',issue:41});
  assert.deepEqual(declined.did('PATCH','/issues/41')[0].json,{state:'closed',state_reason:'not_planned'});
  // Other pull requests, and a branch of that name in someone's fork, are not touched.
  for(const other of [pull(true,'maintenance/catalog-edits-1'),pull(true,'proposals/issue-41','someone/PI_browser'),pull(false,'proposals/issue-41x'),{number:1,merged:true,head:{}}]){
    const hub=fakeGitHub();
    assert.deepEqual(await handleClosedPullRequest({pull:other,repository,request:hub.request,log:quiet}),{status:'ignored'});
    assert.deepEqual(hub.calls,[]);
  }
});

test('the summary quotes the proposal without letting it speak Markdown',()=>{
  assert.equal(codeBlock('plain'),'```\nplain\n```');
  assert.equal(codeBlock('with ``` and ````` inside','diff'),'``````diff\nwith ``` and ````` inside\n``````');
  const value=validateProposal({proposal:'pi-catalog-correction',version:1,id:'AB00292 (2)',note:'See @someone and [this](http://x.example)\n```\n# heading',
    fields:{'Title`*':{from:'',to:'**bold** <img src=x>'}},english:[{at:0,paragraph:3,before:'',from:'whole\nparagraph',to:'',after:''}],based:{english:'a'.repeat(64)}});
  const markdown=proposalMarkdown(value,{site:'https://portlandiator.github.io/PI_browser/'});
  assert.equal(markdown,[
    '**Catalog item:** [`AB00292 (2)`](https://portlandiator.github.io/PI_browser/?id=AB00292%20(2))',
    '**Reason given:**\n````text\nSee @someone and [this](http://x.example)\n```\n# heading\n````',
    '**Title  **\n```diff\n+ **bold** <img src=x>\n```',
    '**English translation, paragraph 3** (removed)\n```diff\n- whole\n- paragraph\n```',
  ].join('\n\n'));
  // A long proposal is cut off with a count, well inside what GitHub takes for a comment.
  const many=validateProposal({proposal:'pi-catalog-correction',version:1,id:'BH00001',english:Array.from({length:100},(_,i)=>({at:i*10,paragraph:i+1,before:'',from:'x'.repeat(900)+i,to:'y'.repeat(900),after:''})),based:{english:'a'.repeat(64)}});
  const long=proposalMarkdown(many);
  assert(long.length<45000);assert.match(long,/… and \d+ more changes, in the proposal’s file\.$/);
});

test('the request to GitHub carries the token and reports a refusal',async()=>{
  const seen=[];
  const fetch=async(url,options)=>{seen.push({url,...options});return url.endsWith('/missing')?{ok:false,status:404,text:async()=>'{"message":"Not Found"}'}:{ok:true,status:200,text:async()=>'{"number":5}'};};
  const request=github({repository,token:'t0ken',fetch,api:'https://api.github.com'});
  assert.deepEqual(await request('POST','/issues/5/comments',{body:'x'}),{number:5});
  assert.deepEqual({url:seen[0].url,method:seen[0].method,body:seen[0].body,authorization:seen[0].headers.Authorization,type:seen[0].headers['Content-Type']},{url:'https://api.github.com/repos/portlandiator/PI_browser/issues/5/comments',method:'POST',body:'{"body":"x"}',authorization:'Bearer t0ken',type:'application/json'});
  await assert.rejects(request('GET','/missing'),error=>error.status===404&&/GitHub answered 404 to GET \/missing: Not Found/.test(error.message));
});

test('the workflow runs only the repository\'s own scripts',async()=>{
  const workflow=readFileSync(path.join(root,'.github/workflows/correction-proposals.yml'),'utf8').replaceAll('\r\n','\n');
  assert.match(workflow,/\non:\n  issues:\n    types: \[opened\]\n  pull_request:\n    types: \[closed\]\npermissions:\n  contents: write\n  issues: write\n  pull-requests: write\n/);
  // GitHub blocks pull_request_target in public repositories (2 December 2026): a workflow that
  // listens for it never starts. The word may stand in the file's explanation, never as a trigger.
  assert.doesNotMatch(workflow.split('\n').filter(line=>!line.trim().startsWith('#')).join('\n'),/pull_request_target/);
  // The checkout is the default branch, never a pull request's, and holds what the script imports.
  assert.match(workflow,/\n          ref: \$\{\{ github\.event\.repository\.default_branch \}\}\n/);
  assert.doesNotMatch(workflow,/head\.sha|head_ref|secrets\./);
  // Only a pull request of a proposal's branch in this repository is heard; a fork's is passed over.
  assert.match(workflow,/\n    if: github\.event_name == 'issues' \|\| \(startsWith\(github\.event\.pull_request\.head\.ref, 'proposals\/issue-'\) && github\.event\.pull_request\.head\.repo\.full_name == github\.repository\)\n/);
  const needed=await codeDependencies(root,['scripts/correction-proposals.mjs']);
  assert.deepEqual(needed,['scripts/correction-proposals.mjs','src/proposal.mjs']);
  const listed=workflow.slice(workflow.indexOf('sparse-checkout: |')).split('\n').slice(1).map(line=>line.trim()).filter(line=>/\.mjs$/.test(line));
  assert.deepEqual(listed.slice(0,2).sort(),needed);
  // Nothing the proposer wrote reaches a command line: the script reads the event itself.
  assert.match(workflow,/\n        env:\n          GITHUB_TOKEN: \$\{\{ github\.token \}\}\n        run: node scripts\/correction-proposals\.mjs\n$/);
  assert.doesNotMatch(workflow,/github\.event\.issue\.(?:title|body)|github\.event\.pull_request\.(?:title|body)/);
  // An accepted proposal is a file outside everything the site is built from:
  // merging it starts no deployment and no check, and leaves the cache alone.
  assert.equal(proposalFolder,'proposals/catalog');
  for(const name of ['pages.yml','check-pull-request.yml']){
    const other=readFileSync(path.join(root,'.github/workflows',name),'utf8');
    assert.doesNotMatch(other,/proposals/,name);assert.match(other,/\n    paths:\n/,name);
  }
  const {buildInputs}=await import('../scripts/deployment-cache.mjs');
  assert.doesNotMatch(readFileSync(path.join(root,'scripts/deployment-cache.mjs'),'utf8'),/collect\('proposals/);
  assert.equal(typeof buildInputs,'function');
});
