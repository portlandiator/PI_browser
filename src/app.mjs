import {paragraphReference,paragraphUrl,paragraphTarget} from './paragraph-links.mjs';
import {readingSlots,alignmentCounts,readingPosition} from './paragraph-alignment.mjs';
import {authorizedRanges,isAuthorizedParagraph,catalogueDetails} from './translation-status.mjs';
import {recordFilename} from './record-file.mjs';
import {mayPublishOriginal} from './original-publication.mjs';
import {escapeHtml as esc} from './text.mjs';
import {searchHighlightRanges,searchHighlightHtml} from './search-highlights.mjs';
import {matchingPassages} from './search-passages.mjs';
import {resultMode,defaultResultMode,resultParagraphState,groupedResultPassages,resultPassagePage,resultMetadataHtml} from './search-results.mjs';
import {loadCompressed} from './data.mjs';
import {renderMetadata,renderReferenceList,hasFilter} from './metadata.mjs';
import {FacetPanel} from './facets-ui.mjs';
import {catalogFilterLabel} from './catalog-filters.mjs';
import {renderVolume} from './volumes.mjs';
import {loadPdfBase} from './pdf-hosting.mjs';
import {savedReading,saveReading} from './reading-state.mjs';
const $=id=>document.getElementById(id);
const filters=['author'];
const labels={author:'Author'};
let metadataFields=[],facetPanel,metadataTimer;
let translationRanges=[];
let volumePdfs={},volumeTitles={},volumePdfBase=null;
const facetRequests=new Map();
let worker,requestId=0,currentSearch=0,readerRequest=0,facets={},lastResults=null,reading=null;
let datasetBase,datasetPath;
const recordCache=new Map();
const resultViews=new Map();
let preferences={mode:'parallel',scale:1,parallelResults:false,...savedReading()};
if(!['parallel','en','original'].includes(preferences.mode))preferences.mode='parallel';
preferences.parallelResults=preferences.parallelResults===true;
preferences.scale=Math.max(.85,Math.min(1.35,Number(preferences.scale)||1));
function savePreferences(){saveReading({mode:preferences.mode,parallelResults:preferences.parallelResults});}
let loadingInfo, resultKey='', restorePending=null;
const expansions=new Map();
const keyOf=()=>JSON.stringify([state.query,state.sort,state.page,state.filters,state.metadataFilters]);
function rememberResult(el){
  const id=el.dataset.id||el.dataset.volumeItem||el.closest('[data-excerpt]').dataset.excerpt;
  const bookmark={key:keyOf(),id,number:el.dataset.resultParagraph,lang:el.dataset.paragraphLanguage,volume:'volumeItem' in el.dataset,
    offset:el.getBoundingClientRect().top,limits:[...expansions]};
  history.replaceState({...history.state,bookmark},'');
}
function refocus(bookmark){
  if(!bookmark||bookmark.key!==keyOf()||state.id)return;
  const title=[...$('results').querySelectorAll('.result-title a')].find(a=>a.dataset.id===bookmark.id);
  const row=title?.closest('article');
  const target=bookmark.number?row?.querySelector('[data-result-paragraph="'+bookmark.number+'"][data-paragraph-language="'+bookmark.lang+'"]'):bookmark.volume?row?.querySelector('a[data-volume-item]'):null;
  const link=target||title;
  if(!link)return;
  link.focus({preventScroll:true});
  const y=Math.max(8,Math.min(innerHeight-48,bookmark.offset));
  scrollBy(0,link.getBoundingClientRect().top-y);
}
function restoreResults(bookmark){
  showCollection();syncControls();
  if(bookmark?.key!==keyOf())bookmark=null;
  if(lastResults&&resultKey===keyOf()&&$('results').getAttribute('aria-busy')==='false'){
    if(bookmark)requestAnimationFrame(()=>refocus(bookmark));
    else focusResults();
    return;
  }
  restorePending=bookmark;runSearch();if(!bookmark)focusResults();
}
function focusResults(){
  const h=$('results-heading');h.tabIndex=-1;h.focus({preventScroll:true});h.scrollIntoView({block:'start'});
}
function readMetadataFilters(params){
  let raw;try{raw=JSON.parse(params.get('mf')||'{}');}catch{raw={};}
  const clean={};
  for(const [key,value] of Object.entries(raw&&typeof raw==='object'?raw:{})){
    if(!/^[a-z0-9-]+$/.test(key)||!value||typeof value!=='object')continue;
    const filter={};if(typeof value.text==='string')filter.text=value.text.slice(0,1000);if(['present','missing'].includes(value.presence))filter.presence=value.presence;
    if(Array.isArray(value.values))filter.values=value.values.filter(v=>typeof v==='string').slice(0,100);
    for(const bound of ['min','max'])if(value[bound]!==undefined&&/^\d+(?:\.\d+)?$/.test(String(value[bound])))filter[bound]=String(value[bound]);
    if(hasFilter(filter))clean[key]=filter;
  }
  for(const [old,key] of [['volume','volume'],['date','date'],['addressee','recipient'],['place','place']])if(params.has(old)&&!clean[key]){const value=params.get(old);if(value)clean[key]=value==='[missing]'?{presence:'missing'}:old==='volume'?{values:[value]}:{text:value};}
  return clean;
}
function stateFromUrl(){const params=new URLSearchParams(location.search);return {query:params.get('q')||'',language:'both',resultMode:resultMode(params.get('view'),params.get('q')?defaultResultMode(params.get('q'),preferences.parallelResults):preferences.mode),sort:['id','citations','volume','date','words'].includes(params.get('sort'))?params.get('sort'):'citations',page:Math.max(1,parseInt(params.get('page'))||1),id:params.get('id')||'',paragraph:params.get('paragraph')||'',paragraphLanguage:params.get('lang')||'en',passage:params.get('passage')||'',subject:params.get('subject')||'',filters:Object.fromEntries(filters.map(key=>[key,params.get(key)||''])),metadataFilters:readMetadataFilters(params)};}
let state=stateFromUrl();
function urlFor(next){const params=new URLSearchParams();params.set('view',resultMode(next.resultMode,preferences.mode));if(next.query)params.set('q',next.query);for(const key of filters)if(next.filters[key])params.set(key,next.filters[key]);if(Object.keys(next.metadataFilters||{}).length)params.set('mf',JSON.stringify(next.metadataFilters));if(next.sort!=='citations')params.set('sort',next.sort);if(next.page>1)params.set('page',next.page);if(next.id)params.set('id',next.id);if(next.id&&next.paragraph){params.set('paragraph',next.paragraph);if(next.paragraphLanguage!=='en')params.set('lang',next.paragraphLanguage);}if(next.id&&next.passage)params.set('passage',next.passage);if(next.id&&next.subject)params.set('subject',next.subject);return `${location.pathname}${params.size?'?'+params:''}`;}
function updateUrl(replace=false){
  const memory=replace||state.id?history.state||{}:{};
  history[replace?'replaceState':'pushState'](memory,'',urlFor(state)+(replace&&state.id?location.hash:''));
}
function syncControls(){
  $('query').value=state.query;$('sort').value=state.sort;
  for(const key of filters){if($(key).tagName==='SELECT'&&state.filters[key]&&![...$(key).options].some(o=>o.value===state.filters[key]))$(key).add(new Option(state.filters[key],state.filters[key]));$(key).value=state.filters[key];}
  $('query-clear').hidden=!state.query;
  facetPanel?.sync();syncResultMode();
}
function toast(message){$('toast').textContent=message;$('toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').hidden=true,2800);}
function showError(container,message,retry){container.innerHTML=`<div class="empty-state"><h3>We couldn’t open this just yet.</h3><p>${esc(message)}</p><button class="secondary" data-retry>Try again</button></div>`;container.querySelector('[data-retry]').onclick=retry;}
function setupWorker(){
  worker=new Worker(new URL('./search-worker.mjs',import.meta.url),{type:'module'});
  worker.onerror=()=>{showError($('results'),'Search could not start. Please reload this page in a current browser.',()=>location.reload());$('results').setAttribute('aria-busy','false');$('results-heading').textContent='Search unavailable';};
  worker.onmessage=({data})=>{
    if(data.type==='init'){
      facets=data.facets;$('collection-count').textContent=data.total.toLocaleString();
      const selected=state.filters.author;$('author').innerHTML='<option value="">All authors</option>';for(const value of facets.author)$('author').add(new Option(value,value));$('author').value=selected;
      facetPanel?.refresh();
      return;
    }
    if(data.type==='facet'||data.operation==='facet'){if(facetRequests.get(data.field)===data.requestId)facetPanel?.receive(data);return;}
    if(data.requestId!==currentSearch)return;
    $('results').setAttribute('aria-busy','false');
    if(data.type==='error'){$('results-heading').textContent='Search unavailable';showError($('results'),data.message,runSearch);return;}
    lastResults=data;state.page=data.page;resultKey=keyOf();updateUrl(true);renderResults(data);facetPanel?.refresh();
  };
  worker.postMessage({type:'init',requestId:++requestId,dataset:datasetPath,volumeTitles});
}
function requestFacet(field,optionQuery,limit){if(!worker)return;const id=++requestId;facetRequests.set(field,id);worker.postMessage({type:'facet',requestId:id,...state,field,optionQuery,limit});}
function changeMetadata(next,immediate=true){state.metadataFilters=next;clearTimeout(metadataTimer);if(immediate)submitSearch();else metadataTimer=setTimeout(submitSearch,400);}
function filterDescription(filter){return [filter.values?.join(' or '),filter.text?`contains “${filter.text}”`:'',filter.presence==='missing'?'not recorded':filter.presence==='present'?'recorded':'',filter.min!==undefined&&filter.min!==''?'≥ '+filter.min:'',filter.max!==undefined&&filter.max!==''?'≤ '+filter.max:''].filter(Boolean).join(' · ');}
function displayTitle(record){if(record.title)return record.title;if(record.addressee)return `To ${record.addressee}`;return record.excerpt?record.excerpt.slice(0,85)+(record.excerpt.length>85?'…':''):record.id;}
function highlight(text){return searchHighlightHtml(text,state.query);}
function syncResultMode(){
  document.querySelectorAll('[data-result-mode]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.resultMode===state.resultMode)));
  document.querySelectorAll('#results a[data-id]').forEach(link=>link.href=urlFor({...state,id:link.dataset.id,paragraph:'',passage:'',subject:''}));
  for(const render of resultViews.values())render();
}
function renderResults(data){
  resultViews.clear();expansions.clear();
  const returning=restorePending;restorePending=null;
  if(returning?.key===keyOf())for(const [id,n] of returning.limits)expansions.set(id,n);
  $('results-language').hidden=!data.rows.some(row=>row.matches);syncResultMode();
  $('results-heading').textContent=`${data.total.toLocaleString()} ${data.total===1?'text':'texts'}${state.query?' found':''}`;
  $('active-filters').innerHTML=filters.filter(key=>state.filters[key]).map(key=>`<button class="filter-chip" data-remove="${key}" aria-label="Remove ${labels[key]} filter">${labels[key]}: ${esc(state.filters[key])}<span aria-hidden="true">×</span></button>`).join('')+Object.entries(state.metadataFilters).filter(([,value])=>hasFilter(value)).map(([key,value])=>{const label=catalogFilterLabel(key,metadataFields.find(f=>f.key===key)?.name||key);return `<button class="filter-chip" data-remove-meta="${key}" aria-label="Remove ${esc(label)} filter">${esc(label)}: ${esc(filterDescription(value))}<span aria-hidden="true">×</span></button>`;}).join('');
  if(!data.total){$('results').innerHTML=`<div class="empty-state"><h3>No texts found.</h3><p>Try another spelling, fewer words, or a different filter.<br>For an ID, use the complete filename, such as BH00001.</p><button id="clear-all" class="secondary">Clear search and filters</button></div>`;$('clear-all').onclick=resetAll;}
  else{
    // The arrow repeats the title's link for pointing devices; the title is the one link for the keyboard and for assistive technology.
    $('results').innerHTML=data.rows.map(row=>{const open=esc(urlFor({...state,id:row.id,paragraph:'',passage:'',subject:''}));return `<article class="result-row"><div class="result-code">${esc(row.id)}</div><div class="result-body"><h3 class="result-title" dir="auto"><a href="${open}" data-id="${esc(row.id)}">${esc(displayTitle(row))}</a></h3><div data-excerpt="${esc(row.id)}">${row.matches?'<p class="excerpt-status">Loading matching passages…</p>':`<p class="result-excerpt" dir="${!row.hasEnglish&&row.hasOriginal?'rtl':'ltr'}">${highlight(row.excerpt)}</p>`}</div><div class="result-meta">${resultMetadataHtml(row,volumePdfs)}</div></div><a class="result-arrow" href="${open}" data-id="${esc(row.id)}" tabindex="-1" aria-hidden="true">↗</a></article>`;}).join('');
    if(data.rows.some(row=>row.matches)){
      const job=currentSearch;
      loadExcerpts(data.rows.filter(row=>row.matches),job).then(()=>{
        if(job===currentSearch&&returning)refocus(returning);
      });
    }else if(returning)requestAnimationFrame(()=>refocus(returning));
  }
  $('pagination-top').hidden=$('pagination').hidden=data.pages<=1;$('prev-page').disabled=data.page<=1;$('next-page').disabled=data.page>=data.pages;$('page-status').textContent=`Page ${data.page.toLocaleString()} of ${data.pages.toLocaleString()}`;
  $('prev-top').disabled=$('prev-page').disabled;
  $('next-top').disabled=$('next-page').disabled;
  $('status-top').textContent=$('page-status').textContent;
}
async function getRecord(id){
  if(!/^[\p{L}\p{N}_ ()-]+$/u.test(id))throw new Error('Invalid text ID. Use a filename such as BH00001.');
  if(recordCache.has(id))return recordCache.get(id);
  const promise=loadCompressed(new URL(`data/${encodeURIComponent(recordFilename(id))}`,datasetBase)).catch(error=>{recordCache.delete(id);throw error;});
  recordCache.set(id,promise);if(recordCache.size>30)recordCache.delete(recordCache.keys().next().value);return promise;
}
async function loadExcerpts(rows,searchId){
  const waiting=[...rows],query=state.query;
  const distance=row=>{
    const holder=$('results').querySelector('[data-excerpt="'+CSS.escape(row.id)+'"]');
    if(!holder)return Infinity;
    const box=holder.getBoundingClientRect();
    return holder.contains(document.activeElement)?-1:Math.max(0,-box.bottom,box.top-innerHeight);
  };
  // Fetch the closest unfinished row first. Still drain the queue for printing and Find.
  await Promise.all(Array.from({length:4},async()=>{while(waiting.length){
    if(searchId!==currentSearch)return;
    const offscreen=waiting.length>4&&waiting.every(row=>distance(row)>innerHeight);
    if(offscreen)await new Promise(done=>globalThis.requestIdleCallback?
      requestIdleCallback(()=>done(),{timeout:125}):setTimeout(done,15));
    if(searchId!==currentSearch||!waiting.length)return;
    waiting.sort((a,b)=>distance(a)-distance(b));
    const row=waiting.shift();
    const node=document.querySelector(`[data-excerpt="${CSS.escape(row.id)}"]`);
    try{
      const record=await getRecord(row.id);if(searchId!==currentSearch||!node?.isConnected)return;
      const model=groupedResultPassages(record,query,row.matches,row.matchedUnits);
      node.replaceChildren();
      const notice=document.createElement('p');notice.className='excerpt-status';
      const list=document.createElement('div');list.id=`excerpts-${encodeURIComponent(row.id)}`;list.className='result-passages';
      const status=document.createElement('p');status.className='excerpt-status';status.setAttribute('role','status');
      const more=document.createElement('button');more.className='text-button';more.type='button';more.setAttribute('aria-controls',list.id);
      let limit=expansions.get(row.id)||8;
      const render=()=>{
        const page=resultPassagePage(model,query,state.resultMode,limit,reference=>urlFor(resultParagraphState(state,row.id,reference)));
        list.innerHTML=page.html;notice.textContent=page.notice;notice.hidden=!page.notice;
        status.textContent=page.hasMore?`${page.shown} of ${page.total} passage groups shown`:'';status.hidden=!page.hasMore;
        more.hidden=!page.hasMore&&limit===8;
        more.textContent=page.hasMore?'Show more passages':'All passages shown';
        more.setAttribute('aria-label',`${more.textContent} for ${row.id}`);
        more.setAttribute('aria-disabled',String(!page.hasMore));
      };
      more.onclick=()=>{if(more.getAttribute('aria-disabled')!=='true'){limit+=8;expansions.set(row.id,limit);render();}};
      node.append(notice,list,status,more);resultViews.set(row.id,render);render();
    }catch{
      if(searchId!==currentSearch||!node?.isConnected)return;
      node.innerHTML='<p class="excerpt-status">Matching passages could not be loaded.</p>';
      const retry=document.createElement('button');retry.type='button';retry.className='text-button';retry.textContent='Retry passages';
      retry.onclick=()=>{retry.disabled=true;loadExcerpts([row],searchId);};node.append(retry);
    }
  }}));
}
function runSearch(){
  if(!datasetPath)return;
  if(!worker)setupWorker();
  $('pagination-top').hidden=true;
  currentSearch=++requestId;$('results').setAttribute('aria-busy','true');$('results-heading').textContent='Searching…';$('pagination').hidden=true;
  worker.postMessage({type:'search',requestId:currentSearch,...state});
}
function submitSearch(){clearTimeout(metadataTimer);const query=$('query').value.trim();state={...state,resultMode:query===state.query?state.resultMode:defaultResultMode(query,preferences.parallelResults),query,language:'both',sort:$('sort').value,page:1,id:'',paragraph:'',passage:'',subject:'',filters:Object.fromEntries(filters.map(key=>[key,$(key).value.trim()]))};updateUrl();showCollection();runSearch();$('query-clear').hidden=!state.query;}
function resetAll(){state={query:'',language:'both',resultMode:state.resultMode,sort:'citations',page:1,id:'',filters:Object.fromEntries(filters.map(k=>[k,''])),metadataFilters:{}};clearTimeout(metadataTimer);syncControls();updateUrl();runSearch();}
function showCollection(){readerRequest++;$('collection').hidden=false;$('reader').hidden=true;document.title='Partial Inventory browser';}
function backToCollection(){
  const bookmark=history.state?.bookmark;
  state.id='';state.paragraph='';state.passage='';state.subject='';
  history.pushState({bookmark},'',urlFor(state));
  restoreResults(bookmark);
}
function metadataValue(label,value){return `<div><dt>${label}</dt><dd>${esc(value||'Not recorded')}</dd></div>`;}
function catalogueValue(key,value){return key==='Volume'?renderVolume(value,volumePdfs,volumeTitles,volumePdfBase):['Manuscripts','Publications','Translations'].includes(key)?renderReferenceList(value):renderMetadata(value);}
function paragraphHtml(part,i,language){if(i===null)return `<div class="paragraph-cell alignment-blank ${language==='en'?'english-cell':'original-cell'}" aria-hidden="true"></div>`;return `<div class="paragraph-cell ${language==='en'?'english-cell':'original-cell'}${language==='en'&&isAuthorizedParagraph(translationRanges,i+1)?' authorized-translation':''}" dir="${language==='en'?'ltr':'rtl'}" lang="${language==='en'?'en':'fa'}" id="p-${language}-${i+1}"><a class="paragraph-number" href="${esc(paragraphUrl(location.pathname,reading.id,{number:i+1,language}))}" data-paragraph="${i+1}" data-paragraph-language="${language}" aria-label="Link to ${language==='en'?'English':'Original'} paragraph ${i+1}" title="Link to ${language==='en'?'English':'Original'} paragraph ${i+1}">${String(i+1).padStart(2,'0')}</a><p>${part.html}</p></div>`;}
function notesHtml(record){if(!record.en.notes.length&&!record.original.notes.length)return '';return `<section class="footnotes" aria-label="Footnotes"><h2>Notes</h2>${['en','original'].map(lang=>record[lang].notes.length?`<div class="${lang==='en'?'english':'original'}-notes" dir="${lang==='en'?'ltr':'rtl'}"><h3>${lang==='en'?'English translation':'فارسی / العربية'}</h3><ol>${record[lang].notes.map(note=>`<li id="note-${lang}-${note.number}">${note.html} <a href="#ref-${lang}-${note.number}" aria-label="Return to footnote ${note.number}">↩</a></li>`).join('')}</ol></div>`:'').join('')}</section>`;}
let visibleParagraphs=100,drawn=0,layoutSlots;
let pendingMarks=new Map();
let readerMatches=[],matchCursor=-1;
let selectedPassage=null;
function highlightPassage(){
  if(!selectedPassage||selectedPassage.source!==reading?.id)return;
  for(const range of selectedPassage.ranges){
    const element=document.querySelector(`#p-en-${range.paragraph} > p`);if(!element)continue;
    const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement.closest('sup')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT}),nodes=[];let offset=0;
    while(walker.nextNode()){const node=walker.currentNode;nodes.push({node,offset});offset+=node.textContent.length;}
    for(const {node,offset} of nodes){const text=node.textContent,a=Math.max(0,range.start-offset),b=Math.min(text.length,range.end-offset);if(b<=a||node.parentElement.closest('mark'))continue;const fragment=document.createDocumentFragment(),mark=document.createElement('mark');mark.className='subject-highlight';mark.textContent=text.slice(a,b);fragment.append(text.slice(0,a),mark,text.slice(b));node.replaceWith(fragment);}
  }
}
function collectReadingMatches(record){
  if(!state.query.trim()||state.query.replace(/\.txt$/i,'').toUpperCase()===record.id.toUpperCase())return [];
  return matchingPassages(record,state.query,state.language==='both'?['en','original']:[state.language]);
}
function highlightReading(start,end){
  if(!readerMatches.length)return;
  for(let position=start?start:-1;position<end;position++)for(const match of pendingMarks.get(position)||[]){
    const element=document.getElementById(match.id);if(!element||element.querySelector('mark'))continue;
    const walker=document.createTreeWalker(element,NodeFilter.SHOW_TEXT),nodes=[];let text='';
    while(walker.nextNode())if(walker.currentNode.parentElement.tagName!=='A'){nodes.push({node:walker.currentNode,start:text.length});text+=walker.currentNode.textContent;}
    const ranges=searchHighlightRanges(text,state.query);
    for(const {node,start} of nodes){const value=node.textContent,local=ranges.filter(([a,b])=>b>start&&a<start+value.length).map(([a,b])=>[Math.max(0,a-start),Math.min(value.length,b-start)]);if(!local.length)continue;const fragment=document.createDocumentFragment();let end=0;for(const [a,b] of local){fragment.append(document.createTextNode(value.slice(end,a)));const mark=document.createElement('mark');mark.textContent=value.slice(a,b);fragment.append(mark);end=b;}fragment.append(document.createTextNode(value.slice(end)));node.replaceWith(fragment);}
  }
}
function nextMatch(){
  if(!readerMatches.length)return;
  matchCursor=(matchCursor+1)%readerMatches.length;const match=readerMatches[matchCursor];
  if(preferences.mode!=='parallel'&&preferences.mode!==match.language){preferences.mode='parallel';applyReadingPreferences();}
  if(match.kind==='paragraphs'){const position=readingPosition(reading[match.language],match.index);if(position>=visibleParagraphs){visibleParagraphs=Math.ceil((position+1)/100)*100;renderReading();}}
  document.getElementById(match.id)?.scrollIntoView({block:'center'});
  $('match-label').textContent=`Match ${matchCursor+1} of ${readerMatches.length}`;
}
function prepareReading(){
  drawn=0;
  layoutSlots={en:readingSlots(reading.en),original:readingSlots(reading.original)};
  pendingMarks=new Map();
  if(readerMatches.length){
    const positions={en:[],original:[]};
    for(const lang of ['en','original'])layoutSlots[lang].forEach((index,i)=>{if(index!==null)positions[lang][index]=i;});
    for(const hit of readerMatches){
      const pos=hit.kind==='paragraphs'?positions[hit.language][hit.index]:-1;
      if(!pendingMarks.has(pos))pendingMarks.set(pos,[]);
      pendingMarks.get(pos).push(hit);
    }
  }
  const hash=/^#p-(en|original)-(\d+)$/.exec(location.hash);
  const ref=hash?paragraphReference(hash[2],hash[1]):paragraphReference(state.paragraph,state.paragraphLanguage);
  if(!selectedPassage&&ref)visibleParagraphs=Math.max(visibleParagraphs,paragraphTarget(reading,ref)?.visibleParagraphs||0);
}
function renderReading(){
  if(!reading)return;
  const record=reading,slots=layoutSlots,root=$('reading-paragraphs');
  const n=Math.max(slots.en.length,slots.original.length),end=Math.min(n,visibleParagraphs),start=drawn;
  const cell=(lang,i)=>paragraphHtml(record[lang].paragraphs[i],i,lang);
  if(record.paired){
    const rows=[];
    for(let i=start;i<end;i++)rows.push('<div class="paragraph-pair">'+cell('en',slots.en[i])+cell('original',slots.original[i])+'</div>');
    root.insertAdjacentHTML('beforeend',rows.join(''));
  }else{
    if(!root.firstChild)root.innerHTML='<div class="independent-columns"><div class="english-cell"></div><div class="original-cell"></div></div>';
    for(const [idx,lang] of ['en','original'].entries()){
      const flow=root.firstChild.children[idx];
      if(record[lang].paragraphs.length)flow.insertAdjacentHTML('beforeend',slots[lang].slice(start,end).map(i=>cell(lang,i)).join(''));
      else if(!flow.firstChild)flow.innerHTML='<div class="paragraph-cell"><p class="missing-version">'+(lang==='en'?'An English translation':'The original text')+' is not available for this record.</p></div>';
    }
  }
  drawn=end;
  $('reading-more').innerHTML=n>visibleParagraphs?`<button class="secondary" id="more-paragraphs">Continue reading · ${Math.min(n-visibleParagraphs,100)} more paragraphs</button>`:'';
  document.querySelector('.reader-end').hidden=n>visibleParagraphs;
  if($('more-paragraphs'))$('more-paragraphs').onclick=()=>{
    const first=drawn;visibleParagraphs+=100;renderReading();
    for(const lang of preferences.mode==='parallel'?['en','original']:[preferences.mode]){
      const index=layoutSlots[lang].slice(first,drawn).find(i=>i!==null);
      if(index!==undefined){
        const p=$('p-'+lang+'-'+(index+1));p?.querySelector('a')?.focus({preventScroll:true});
        p?.scrollIntoView({block:'start'});break;
      }
    }
  };
  applyReadingPreferences();
  highlightReading(start,end);
  highlightPassage();
  if(!selectedPassage){const target=paragraphTarget(reading,paragraphReference(state.paragraph,state.paragraphLanguage));if(target)document.getElementById(target.id)?.classList.add('referenced-paragraph');}
}
function applyReadingPreferences(){const view=$('reading-view');if(!view)return;view.dataset.mode=preferences.mode;$('translation-key').hidden=preferences.mode==='original';view.style.setProperty('--scale',preferences.scale);document.querySelectorAll('[data-mode-button]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.modeButton===preferences.mode)));$('size-label').textContent=`${Math.round(preferences.scale*100)}%`;$('size-down').disabled=preferences.scale<=.85;$('size-up').disabled=preferences.scale>=1.35;}
async function openReader(id,{push=true}={}){
  preferences.mode=state.resultMode;
  id=id.replace(/\.txt$/i,'');if(push){state.paragraph='';state.passage='';state.subject='';}state.id=id;if(push)updateUrl();const token=++readerRequest;
  $('collection').hidden=true;$('reader').hidden=false;$('reader-id').textContent=id;$('reader-content').innerHTML='<div class="loading-state"><div class="loading-line"></div><p>Opening text…</p></div>';window.scrollTo(0,0);
  try{
    const [sourceRecord]=await Promise.all([getRecord(id),loadingInfo]);if(token!==readerRequest)return;
    const hasOriginalReferences=mayPublishOriginal(sourceRecord.metadata);
    // Apply catalogue availability only to this reading view; preserve cached source content.
    const record=hasOriginalReferences?{...sourceRecord}:{...sourceRecord,hasOriginal:false,paired:false,original:{...sourceRecord.original,paragraphs:[],notes:[]}};
    const counts=alignmentCounts(record);record.paired=record.hasEnglish&&record.hasOriginal&&counts.en===counts.original;
    reading=record;translationRanges=authorizedRanges(record.metadata?.Authorized);selectedPassage=null;visibleParagraphs=100;readerMatches=collectReadingMatches(record);matchCursor=-1;
    const passageId=new URLSearchParams(location.search).get('passage');
    if(passageId){if(!/^[a-f\d]{24}$/.test(passageId))throw Error('Invalid passage ID');const group=await loadCompressed(new URL(`subjects/passages/${encodeURIComponent(recordFilename(record.id))}`,datasetBase)).catch(()=>null);if(token!==readerRequest)return;const found=group?.source===record.id?group.passages[passageId]:null;if(!found)throw Error('This subject passage is no longer available; reopen the subject to locate the current selection.');const passage={id:passageId,source:record.id,...found};if(passage.version!==record.enVersion)throw Error('Passage source version has changed; reopen the subject to locate the current selection.');selectedPassage=passage;visibleParagraphs=Math.max(100,...passage.ranges.map(r=>Math.ceil((readingPosition(record.en,r.paragraph-1)+1)/100)*100));}
    const title=record.title||(record.addressee?`To ${record.addressee}`:record.id);
    document.title=`${record.id} · ${title} — Partial Inventory browser`;
    const extra=catalogueDetails(metadataFields,record.metadata);
    const usePeriod=!record.date?.trim()&&record.metadata.Period?.trim();
    const notice=record.paired?'':record.hasOriginal&&record.hasEnglish?`Paragraph counts differ (${counts.en} English / ${counts.original} original, including blank alignment paragraphs). Each language follows its own source order.`:'This record does not have both language versions available.';
    $('reader-content').innerHTML=`<header class="reader-header"><div class="eyebrow">${esc(record.id)}${record.volume?' · Volume '+esc(record.volume):''}</div><h1 id="reader-title" tabindex="-1">${esc(title)}</h1><div class="reader-author">${esc(record.author)}</div><dl class="reader-metadata">${metadataValue(usePeriod?'Period':'Date',usePeriod?record.metadata.Period:record.date)}${metadataValue('Recipient',record.addressee)}${metadataValue('Place',record.place)}</dl>${extra.length?`<details class="source-details"><summary>Catalog details &amp; source notes</summary><dl>${extra.map(([key,value])=>`<dt>${esc(key)}</dt><dd>${value?catalogueValue(key,value):'<span class="metadata-missing">Not recorded</span>'}</dd>`).join('')}</dl></details>`:''}</header><div class="reader-controls"><div class="segmented" role="group" aria-label="Reading language"><button data-mode-button="parallel" aria-pressed="true">Parallel</button><button data-mode-button="en" aria-pressed="false">English</button><button data-mode-button="original" aria-pressed="false">Original</button></div><div class="type-controls" role="group" aria-label="Text size"><button id="size-down" aria-label="Decrease text size">A−</button><span id="size-label">100%</span><button id="size-up" aria-label="Increase text size">A+</button></div></div><p id="translation-key" class="translation-key">Authorized translations are displayed in blue text while provisional translations, which may be AI-generated and lightly vetted, are in black and white.  AI-generated translations may contain inaccuracies; the final authority is always the original text.</p>${notice?`<p class="alignment-note">${notice}</p>`:''}<p class="paragraph-link-help">Select a paragraph number, then Copy link to share that paragraph.</p><p id="paragraph-link-status" class="alignment-note" role="status" hidden></p><div id="reading-view" class="reading-view" data-mode="parallel"><article class="reading-paper" aria-label="Text and translation"><div id="reading-paragraphs"></div><div id="reading-more" class="load-more-reading"></div>${notesHtml(record)}</article></div><div class="reader-end" aria-label="End of text">❧</div>`;
    prepareReading();renderReading();
    if(selectedPassage){const subjectId=new URLSearchParams(location.search).get('subject')||selectedPassage.subjects[0];const bar=document.createElement('div');bar.className='reader-search';bar.innerHTML=`<a href="./subjects.html?subject=${encodeURIComponent(subjectId)}">← Return to subject</a><span>Selected wording highlighted · ${selectedPassage.ranges.length} source ranges</span>`;document.querySelector('.reader-controls').after(bar);}
    if(readerMatches.length){const bar=document.createElement('div');bar.className='reader-search';bar.innerHTML=`<span>Search: <strong>${esc(state.query)}</strong></span><span id="match-label">${readerMatches.length} matching passages</span><button class="text-button" id="next-match">Next match ↓</button>`;document.querySelector('.reader-controls').after(bar);const tools=document.querySelector('.reader-controls');
      const nav=document.createElement('div');nav.className='match-tools';
      $('match-label').setAttribute('aria-live','polite');
      nav.append($('match-label'),$('next-match'));tools.append(nav);
      bar.classList.add('query-context');$('next-match').onclick=nextMatch;}
    document.querySelectorAll('[data-mode-button]').forEach(button=>button.onclick=()=>{preferences.mode=button.dataset.modeButton;state.resultMode=preferences.mode;preferences.parallelResults=state.resultMode==='parallel';savePreferences();updateUrl(true);syncResultMode();applyReadingPreferences();});
    $('size-down').onclick=()=>{preferences.scale=Math.max(.85,Math.round((preferences.scale-.05)*100)/100);saveReading({scale:preferences.scale});applyReadingPreferences();};
    $('size-up').onclick=()=>{preferences.scale=Math.min(1.35,Math.round((preferences.scale+.05)*100)/100);saveReading({scale:preferences.scale});applyReadingPreferences();};
    $('reader-title').focus({preventScroll:true});
    if(!selectedPassage&&!location.hash)jumpToParagraph();
    jumpToHash();if(selectedPassage)document.getElementById(`p-en-${selectedPassage.ranges[0].paragraph}`)?.scrollIntoView({block:'center'});
  }catch(error){if(token!==readerRequest)return;$('reader-content').innerHTML=`<div class="empty-state"><h1 id="reader-title">Text unavailable</h1><p>We couldn’t open ${esc(id)}. Check the ID and your connection.</p><p>${esc(error.message)}</p><button class="secondary" id="retry-reader">Try again</button></div>`;$('retry-reader').onclick=()=>openReader(id,{push:false});}
}
function jumpToParagraph(){
  if(!reading||!state.paragraph)return;
  const reference=paragraphReference(state.paragraph,state.paragraphLanguage);
  const target=paragraphTarget(reading,reference);
  const status=$('paragraph-link-status');
  if(!target){status.hidden=false;status.textContent=reference?`The requested ${reference.language==='en'?'English':'original'} paragraph ${reference.number} is not available for this record.`:'Invalid paragraph reference. Use a positive paragraph number and lang=en or lang=original.';return;}
  status.hidden=true;
  if(preferences.mode!=='parallel'&&preferences.mode!==reference.language){preferences.mode='parallel';applyReadingPreferences();}
  if(target.visibleParagraphs>visibleParagraphs){visibleParagraphs=target.visibleParagraphs;renderReading();}
  const element=document.getElementById(target.id);
  element?.querySelector('.paragraph-number')?.focus({preventScroll:true});
  element?.scrollIntoView({block:'start'});
}
function jumpToHash(){
  if(!location.hash)return;
  let hash;try{hash=decodeURIComponent(location.hash.slice(1));}catch{return;}
  const paragraph=/^p-(en|original)-(\d+)$/.exec(hash);
  if(paragraph&&reading){const position=readingPosition(reading[paragraph[1]],Number(paragraph[2])-1);if(position>=visibleParagraphs){visibleParagraphs=Math.ceil((position+1)/100)*100;renderReading();}}
  // Notes may link back to a paragraph beyond the initially rendered section.
  if(/^ref-(en|original)-\d+$/.test(hash)&&!document.getElementById(hash)&&reading){visibleParagraphs=Math.max(readingSlots(reading.en).length,readingSlots(reading.original).length);renderReading();}
  document.getElementById(hash)?.scrollIntoView({block:'center'});
}
document.querySelectorAll('[data-result-mode]').forEach(button=>button.onclick=()=>{state.resultMode=button.dataset.resultMode;preferences.mode=state.resultMode;preferences.parallelResults=state.resultMode==='parallel';savePreferences();updateUrl();syncResultMode();});
$('search-form').onsubmit=event=>{event.preventDefault();submitSearch();};
$('query').oninput=()=>{$('query-clear').hidden=!$('query').value;};
$('query-clear').onclick=()=>{$('query').value='';submitSearch();$('query').focus();};
for(const key of ['author','sort'])$(key).onchange=submitSearch;
$('reset-filters').onclick=()=>{for(const key of filters)$(key).value='';state.metadataFilters={};facetPanel?.sync();submitSearch();};
$('active-filters').onclick=event=>{const button=event.target.closest('[data-remove]');if(button){$(button.dataset.remove).value='';submitSearch();}const metadataButton=event.target.closest('[data-remove-meta]');if(metadataButton){const next={...state.metadataFilters};delete next[metadataButton.dataset.removeMeta];changeMetadata(next);facetPanel?.sync();}};
$('results').onclick=event=>{
  if(event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  const link=event.target.closest('a[data-result-paragraph]');
  if(link){
    const reference=paragraphReference(link.dataset.resultParagraph,link.dataset.paragraphLanguage);
    if(!reference)return;
    event.preventDefault();rememberResult(link);state=resultParagraphState(state,link.closest('[data-excerpt]').dataset.excerpt,reference);
    updateUrl();openReader(state.id,{push:false});return;
  }
  // The browser follows a volume link itself; the bookmark brings Back to this row.
  const volume=event.target.closest('a[data-volume-item]');
  if(volume){rememberResult(volume);return;}
  // The title and the arrow open the same text; returning focuses the title.
  const row=event.target.closest('[data-id]');if(row){event.preventDefault();rememberResult(row.closest('article').querySelector('.result-title a'));openReader(row.dataset.id);}
};
const topPages=$('pagination').cloneNode(true);
topPages.id='pagination-top';
topPages.querySelector('span').id='status-top';
topPages.querySelector('#prev-page').id='prev-top';
topPages.querySelector('#next-page').id='next-top';
$('results').before(topPages);
for(const [el,area] of [[topPages,'above'],[$('pagination'),'below']]){
  el.setAttribute('role','navigation');el.setAttribute('aria-label','Pages '+area+' results');
  el.querySelectorAll('button').forEach((btn,i)=>btn.onclick=()=>{
    state.page+=i?1:-1;updateUrl();runSearch();focusResults();
  });
}
$('filter-toggle').onclick=()=>{const expanded=$('filter-fields').classList.toggle('expanded');$('filter-toggle').setAttribute('aria-expanded',String(expanded));$('filter-toggle').lastElementChild.textContent=expanded?'−':'+';};
$('back-results').onclick=backToCollection;
$('reader-content').addEventListener('click',event=>{
  const link=event.target.closest('a[data-paragraph]');
  if(!link||event.button!==0||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  state.paragraph=link.dataset.paragraph;state.paragraphLanguage=link.dataset.paragraphLanguage;
  state.passage='';state.subject='';updateUrl();
  if(selectedPassage){openReader(state.id,{push:false});return;}
  document.querySelector('.referenced-paragraph')?.classList.remove('referenced-paragraph');
  link.closest('.paragraph-cell').classList.add('referenced-paragraph');
  jumpToParagraph();
});
$('copy-link').onclick=async()=>{const reference=paragraphReference(state.paragraph,state.paragraphLanguage);const url=!state.passage&&!location.hash&&reading?.id===state.id&&paragraphTarget(reading,reference)?new URL(paragraphUrl(location.pathname,reading.id,reference),location.href).href:location.href;try{await navigator.clipboard.writeText(url);toast('Link copied');}catch{toast('Copy the link from your browser’s address bar.');}};
window.addEventListener('popstate',event=>{
  const next=stateFromUrl();
  if(urlFor(next)===urlFor(state)){if(location.hash)jumpToHash();else if(!selectedPassage)jumpToParagraph();return;}
  state=next;
  if(state.id){syncControls();openReader(state.id,{push:false});}
  else restoreResults(event.state?.bookmark);
});
window.addEventListener('hashchange',jumpToHash);
document.addEventListener('click',event=>{const link=event.target.closest('a[href^="#"]');if(link&&reading){const hash=link.getAttribute('href');if(hash.startsWith('#ref-')&&!document.querySelector(hash)){visibleParagraphs=Math.max(reading.en.paragraphs.length,reading.original.paragraphs.length);renderReading();}}});
syncControls();
try{
  async function json(url){
    const response=await fetch(url,{cache:'no-cache'});
    if(!response.ok)throw Error('A collection file could not be loaded. Please reload.');
    return response.json();
  }
  const directories=Promise.all([json('./volumes.json').catch(()=>({})),
    json('./volume-titles.json').catch(()=>({})),loadPdfBase(new URL('./pdf-hosting.json',import.meta.url))]);
  const stats=await json('./stats.json');
  datasetPath=stats.dataset||'./';datasetBase=new URL(datasetPath,import.meta.url);
  $('collection-count').textContent=stats.records.toLocaleString();
  $('translation-word-count').textContent=stats.translationWordCount.toLocaleString();
  loadingInfo=Promise.all([json(new URL('metadata-schema.json',datasetBase)),directories]).then(([fields,dirs])=>{
    metadataFields=fields;[volumePdfs,volumeTitles,volumePdfBase]=dirs;
    facetPanel=new FacetPanel({container:$('metadata-facets'),fields:metadataFields,volumeTitles,getFilters:()=>state.metadataFilters,onChange:changeMetadata,request:requestFacet});
  });
  if(state.id)openReader(state.id,{push:false});
  await loadingInfo;
  if(!state.id&&!worker){restorePending=history.state?.bookmark;runSearch();}
}catch(error){showError($('results'),error.message,()=>location.reload());$('results').setAttribute('aria-busy','false');$('results-heading').textContent='Collection unavailable';}
