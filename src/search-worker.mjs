import {parseQuery,shardKey,unpackPosting,matchPostings} from './text.mjs';
import {matchingUnits,unitShard} from './search-passages.mjs';
import {loadCompressed} from './data.mjs';
import {hasFilter,matchesMetadata,facetSummary} from './metadata.mjs';
import {volumeFilterLabel} from './catalog-filters.mjs';
let volumeTitles={};
let catalogPromise;
let datasetBase;
let schemaPromise,baseCache;
const columns=new Map();
const wordsCache=new Map(),boundaryCache=new Map();
const dateOrder=new Intl.Collator(undefined,{numeric:true});
let activeKey,latestSearch;
const keyFor=data=>JSON.stringify([data.query||'',data.language||'both']);
const superseded=Symbol('superseded search');
function verifyCurrent(key){if(activeKey!==undefined&&activeKey!==key)throw superseded;}
const getCatalog=()=>catalogPromise??=loadCompressed(new URL('catalog.json.gz',datasetBase)).then(rows=>rows.map((row,doc)=>({...row,doc}))).catch(error=>{catalogPromise=null;throw error;});
const getSchema=()=>schemaPromise??=fetch(new URL('metadata-schema.json',datasetBase)).then(r=>{if(!r.ok)throw new Error('Metadata fields could not be loaded.');return r.json();}).catch(error=>{schemaPromise=null;throw error;});
async function getColumn(key){
  const schema=await getSchema();if(!schema.some(field=>field.key===key))throw new Error('Unknown metadata field');
  if(!columns.has(key))columns.set(key,loadCompressed(new URL(`facets/${key}.json.gz`,datasetBase)).catch(error=>{columns.delete(key);throw error;}));
  return columns.get(key);
}
async function getShard(language,key){
  const shards=language==='units'?boundaryCache:wordsCache;
  const cacheKey=`${language}/${key}`;
  if(shards.has(cacheKey)){const value=shards.get(cacheKey);shards.delete(cacheKey);shards.set(cacheKey,value);return value;}
  const promise=loadCompressed(new URL(`index/${cacheKey}.json.gz`,datasetBase)).catch(error=>{if(shards.get(cacheKey)===promise)shards.delete(cacheKey);throw error;});
  shards.set(cacheKey,promise);
  if(shards.size>(language==='units'?256:32))shards.delete(shards.keys().next().value);
  return promise;
}
async function searchLanguage(language,groups,keyOfQuery,matchedUnits){
  const words=[...new Set(groups.flatMap(g=>g.words))],postings=new Map();
  await Promise.all(words.map(async word=>{
    const bucket=await getShard(language,shardKey(word));
    verifyCurrent(keyOfQuery);
    if(Object.hasOwn(bucket,word)){const bytes=Uint8Array.from(atob(bucket[word]),c=>c.charCodeAt(0));postings.set(word,unpackPosting(bytes));}
  }));
  const candidates=matchPostings(groups,postings);
  // One phrase already respects the index's separating position. Multiple
  // words/components need the unit boundaries, fetched only for candidate IDs.
  if(groups.length===1&&(groups[0].phrase||groups[0].words.length===1))return candidates;
  const batches=new Map(),matched=new Set();
  for(const doc of candidates){const key=unitShard(doc);if(!batches.has(key))batches.set(key,[]);batches.get(key).push(doc);}
  const pending=[...batches];let next=0;
  await Promise.all(Array.from({length:4},async()=>{while(next<pending.length){
    const [key,docs]=pending[next++],units=await getShard('units',key);
    verifyCurrent(keyOfQuery);
    for(const doc of docs){
      const indices=matchingUnits(groups,postings,doc,units[doc]?.[language]);
      if(!indices.length)continue;
      matched.add(doc);
      if(!matchedUnits.has(doc))matchedUnits.set(doc,{});
      matchedUnits.get(doc)[language]=indices;
    }
  }}));
  return candidates.filter(doc=>matched.has(doc));
}
function allowed(row,filters){
  if(filters.author&&row.author!==filters.author)return false;
  if(filters.availability==='paired'&&!(row.hasEnglish&&row.hasOriginal))return false;
  if(filters.availability==='en'&&!row.hasEnglish)return false;
  if(filters.availability==='original'&&!row.hasOriginal)return false;
  if(filters.availability==='missing'&&row.hasEnglish&&row.hasOriginal)return false;
  return true;
}
async function baseResults(query,language){
  const signature=JSON.stringify([query,language]);
  verifyCurrent(signature);
  if(baseCache?.signature===signature)return baseCache.promise;
  const promise=(async()=>{
    const catalog=await getCatalog();
    const cleanId=query.trim().replace(/\.txt$/i,'').toUpperCase();
    const idLike=/^[A-Z]{2}\d{3,}[\w ()-]*$/.test(cleanId);
    if(idLike||catalog.some(row=>row.id.toUpperCase()===cleanId))return catalog.filter(row=>row.id.toUpperCase()===cleanId);
    if(!query.trim())return catalog;
    if(query.length>300)throw new Error('Please use a search of 300 characters or fewer.');
    const groups=parseQuery(query),languages=language==='both'?['en','original']:[language];
    const matchedUnits=new Map();
    const found=await Promise.all(languages.map(lang=>searchLanguage(lang,groups,signature,matchedUnits)));
    const matches=new Map();found.forEach((list,i)=>list.forEach(doc=>matches.set(doc,[...(matches.get(doc)||[]),languages[i]])));
    return [...matches].map(([doc,languages])=>({...catalog[doc],matches:languages,matchedUnits:matchedUnits.get(doc)}));
  })().catch(error=>{if(baseCache?.promise===promise)baseCache=null;throw error;});
  baseCache={signature,promise};return promise;
}
async function filteredResults(data,exceptField){
  const {query='',language='both',filters={},metadataFilters={}}=data;
  const schema=await getSchema(),keys=new Set(schema.map(field=>field.key));
  const active=Object.entries(metadataFilters).filter(([key,value])=>key!==exceptField&&keys.has(key)&&hasFilter(value));
  const loaded=await Promise.all(active.map(async([key,filter])=>({filter,values:await getColumn(key)})));
  return (await baseResults(query,language)).filter(row=>allowed(row,filters)&&loaded.every(({filter,values})=>matchesMetadata(values[row.doc]||'',filter)));
}
const wordCount=value=>{const n=Number(String(value??'').replace(/,/g,''));return Number.isFinite(n)?n:0;};
self.onmessage=async({data})=>{
  const {type,requestId}=data;
  if(type==='search'){activeKey=keyFor(data);latestSearch=requestId;}
  try{
    if(type==='init'){datasetBase=new URL(data.dataset,import.meta.url);volumeTitles=data.volumeTitles||{};}
    const catalog=await getCatalog();
    if(type==='init'){
      const unique=key=>[...new Set(catalog.map(r=>r[key]).filter(Boolean))].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
      self.postMessage({type,requestId,total:catalog.length,fields:await getSchema(),facets:{author:unique('author')}});return;
    }
    if(type==='facet'){
      const rows=await filteredResults(data,data.field),values=await getColumn(data.field);
      const order=(await getSchema()).find(field=>field.key===data.field)?.valueOrder||[];
      const summary=facetSummary(values,rows.map(row=>row.doc),{query:data.optionQuery||'',limit:Math.min(500,data.limit||40),selected:data.metadataFilters?.[data.field]?.values||[],order,label:value=>data.field==='volume'?volumeFilterLabel(value,volumeTitles):value});
      self.postMessage({type,requestId,field:data.field,...summary});return;
    }
    const {sort='citations',page=1}=data;
    const rows=await filteredResults(data);
    if(requestId!==latestSearch)return;
    // Word count is a metadata column, loaded only when it is the chosen order: longest first, items without a count last.
    const words=sort==='words'?(await getColumn('word-count')).map(wordCount):null;
    rows.sort((a,b)=>words?(words[b.doc]-words[a.doc]||a.id.localeCompare(b.id)):sort==='citations'?((b.citationCount??0)-(a.citationCount??0)||a.id.localeCompare(b.id)):sort==='volume'?(Number(a.volume||99999)-Number(b.volume||99999)||a.id.localeCompare(b.id)):sort==='date'?(a.date?b.date?dateOrder.compare(a.date,b.date):-1:b.date?1:a.id.localeCompare(b.id)):a.id.localeCompare(b.id));
    const total=rows.length,lastPage=Math.max(1,Math.ceil(total/20)),current=Math.max(1,Math.min(page,lastPage));
    self.postMessage({type,requestId,total,page:current,pages:lastPage,rows:rows.slice((current-1)*20,current*20)});
  }catch(error){if(error===superseded)return;self.postMessage({type:'error',operation:type,field:data.field,requestId,message:error.message});}
};
