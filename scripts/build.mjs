import {copyInterface} from './site-template.mjs';
import {beginCollectionUpdate} from './collection-storage.mjs';
import {recordFilename} from '../src/record-file.mjs';
import {alignmentCounts} from '../src/paragraph-alignment.mjs';
import {copyViewDefaults} from './copy-view-defaults.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import {buildSubjects} from './build-subjects.mjs';
import {buildStudyGuides} from './build-compilation-pilot.mjs';
import {packStudyGuides} from './pack-study-guides.mjs';
import {parseCsv,parseText,tokenize,shardKey,packPosting} from '../src/text.mjs';
import {describeFields,metadataPlain,metadataSearchText} from '../src/metadata.mjs';
import {citationCount} from '../src/citations.mjs';
import {mayPublishOriginal,publicMetadata} from '../src/original-publication.mjs';
import {parsePeriodRenaming,renamePeriods,requireCompletePeriodRenaming} from './period-renaming.mjs';
import {buildVolumes} from './build-volumes.mjs';
import {fingerprint} from './deployment-cache.mjs';
import {reusableBuild,unzip,affectedBuckets,mergeShard,refreshSubjectMetadata} from './incremental-build.mjs';
import {decodeSource} from './source-encoding.mjs';
import {countVolumePages} from './volume-pages.mjs';
import {indexedUnits,unitShard} from '../src/search-passages.mjs';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const out=path.join(root,'dist');
const collectionUpdate=await beginCollectionUpdate(root);
try{
const reconciliationFile=path.join(out,'study-guide-reconciliation.json');
// Never let a later failure reconcile against an earlier build attempt.
await fs.rm(reconciliationFile,{force:true});
const dataset=`collections/${randomUUID().slice(0,12)}/`;
const corpus=path.join(out,dataset);
const report={encodings:{utf8:0,windows1252:[]},metadataRows:0,duplicateMetadata:[],missingOriginal:[],missingEnglish:[],metadataOnly:[],textWithoutMetadata:[],unequalParagraphCounts:[],unknownCommands:[]};
const sources=['original_texts - copy','translated_texts - copy','metadata - copy'];
try{await fs.access(path.join(root,sources[0]));}catch{
  // data/collection holds uncompressed tar shards of the publishable sources.
  const archive=path.join(root,'data','collection');
  const shards=(await fs.readdir(archive)).filter(name=>name.endsWith('.tar')).sort();
  if(!shards.length)throw Error('No source archive shards in data/collection');
  for(const shard of shards)execFileSync('tar',['-xf',path.join(archive,shard),'-C',root],{stdio:'inherit'});
}
async function readText(file){const bytes=await fs.readFile(file);const {text,fallback}=decodeSource(bytes);if(fallback)report.encodings.windows1252.push(path.relative(root,file));else report.encodings.utf8++;return text;}
const metadata=new Map();
let metadataOriginalValues=new Map();
const periodMapping=parsePeriodRenaming(await readText(path.join(root,'period_renaming.csv')));
const metadataFiles=(await fs.readdir(path.join(root,sources[2]))).filter(n=>n.endsWith('.csv')).sort();
if(metadataFiles.length!==1)throw new Error(`Expected one enhanced metadata CSV, found ${metadataFiles.length}.`);
let schema;
for(const filename of metadataFiles){
  report.metadataFile=filename;
  let rows=parseCsv(await readText(path.join(root,sources[2],filename))).map(publicMetadata);
  const periods=renamePeriods(rows,periodMapping);rows=periods.rows;metadataOriginalValues=periods.originalValues;report.periodRenaming=periods.report;
  requireCompletePeriodRenaming(periods.report);
  if(!rows.length||!Object.hasOwn(rows[0],'PIN'))throw new Error('Enhanced metadata must contain a PIN column.');
  schema=describeFields(rows);report.metadataFields=schema.map(field=>field.name);
  schema.find(field=>field.name==='Period').valueOrder=[...new Set(periodMapping.rows.map(row=>metadataSearchText(row.New)))];
  for(const row of rows){
    if(!/^[\w-]+$/.test(row.PIN))throw new Error(`Unsafe PIN: ${row.PIN}`);
    if(metadata.has(row.PIN)){report.duplicateMetadata.push(row.PIN);throw new Error(`Duplicate metadata ${row.PIN}`);}
    metadata.set(row.PIN,row);report.metadataRows++;
  }
}
const files=await Promise.all(sources.slice(0,2).map(async folder=>new Set((await fs.readdir(path.join(root,folder))).filter(n=>n.endsWith('.txt')).map(n=>n.slice(0,-4)))));
let withheld=[];
try{withheld=JSON.parse(await fs.readFile(path.join(root,sources[2],'withheld-original-ids.json'),'utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
if(!Array.isArray(withheld)||withheld.some(id=>typeof id!=='string'))throw Error('Invalid withheld-original ID manifest');
const ids=[...new Set([...metadata.keys(),...files[0],...files[1],...withheld])].sort();
report.withheldOriginal=[...new Set([...withheld,...[...files[0]].filter(id=>!mayPublishOriginal(metadata.get(id)))])].sort();
files[0]=new Set([...files[0]].filter(id=>mayPublishOriginal(metadata.get(id))));
for(const id of ids)if(!/^[\p{L}\p{N}_ ()-]+$/u.test(id))throw new Error(`Unsafe filename ${id}`);
// Records are reused while the code and the record-level inputs are the same;
// the subject compilations have their own inputs (editorial decisions, extracts).
const compatibility=await fingerprint(root,'records'),subjectInputs=await fingerprint(root,'subjects');
// The collection of the previous build, while it exists: subject matching reads
// the earlier wording of changed texts from it, even when records are rebuilt.
let previousCorpus;
try{const earlier=JSON.parse(await fs.readFile(path.join(out,'stats.json'),'utf8')).dataset;if(/^collections\/[\w-]+\/$/.test(earlier))previousCorpus=path.join(out,earlier);}catch{}
const reuse=process.env.PI_INCREMENTAL==='1'?await reusableBuild(out,ids,compatibility):null;
if(reuse)await fs.cp(reuse.corpus,corpus,{recursive:true});
console.log(reuse?'Reusing unchanged records and search shards':'Building the complete collection');
const items=[],changedDocs=new Set(),changedRecords=new Map(),affected={en:new Set(),original:new Set()};
let englishChanged=false;
await fs.mkdir(out,{recursive:true});
// Every build has an immutable dataset path, preventing stale browsers from mixing
// a previous catalogue with a new positional index. CI starts with an empty dist.
for(const folder of ['data','index','facets'])await fs.mkdir(path.join(corpus,folder),{recursive:true});
await copyViewDefaults(root,out);
await fs.writeFile(path.join(out,'.nojekyll'),'');
const volumes=reuse?JSON.parse(await fs.readFile(path.join(out,'volumes.json'),'utf8')):await buildVolumes(root,out);
await copyInterface(root,out,volumes);
const withheldVolumes=JSON.parse(await fs.readFile(path.join(root,'data','withheld-pdf-volumes.json'),'utf8'));
for(const row of metadata.values())if(row.Volume&&!volumes[String(Number(row.Volume))]&&!Object.hasOwn(withheldVolumes,String(Number(row.Volume))))throw new Error(`No PDF for volume ${row.Volume}`);
const volumePages=await countVolumePages(root,volumes);
const catalog=[],indices={en:Array.from({length:1024},()=>new Map()),original:Array.from({length:1024},()=>new Map())};
const unitUpdates=new Map();
const authorNames={AB:'‘Abdu’l-Bahá',BB:'The Báb',BH:'Bahá’u’lláh'};
const zipWrite=(file,value)=>fs.writeFile(file,gzipSync(JSON.stringify(value),{level:9}));
let translationWordCount=0;

for(let doc=0;doc<ids.length;doc++){
  const id=ids[doc],row=metadata.get(id)||{};
  const record={id,citationCount:citationCount(row),author:authorNames[id.slice(0,2)]||'Other',title:metadataPlain(row.Title||''),date:row.Date||'',volume:row.Volume||'',addressee:row.Recipient||'',place:row.Place||'',hasOriginal:files[0].has(id),hasEnglish:files[1].has(id)};
  if(!record.hasOriginal)report.missingOriginal.push(id);
  if(!record.hasEnglish)report.missingEnglish.push(id);
  if(!record.hasOriginal&&!record.hasEnglish)report.metadataOnly.push(id);
  if(!metadata.has(id))report.textWithoutMetadata.push(id);
  const texts={};
  for(const [language,fileSet,folder] of [['original',files[0],sources[0]],['en',files[1],sources[1]]])texts[language]=fileSet.has(id)?await readText(path.join(root,folder,`${id}.txt`)):'';
  const enVersion=files[1].has(id)?createHash('sha256').update(await fs.readFile(path.join(root,sources[1],`${id}.txt`))).digest('hex'):undefined;
  const signature=createHash('sha256').update(JSON.stringify([record,row,metadataOriginalValues.get(id),texts,enVersion])).digest('hex');
  const previous=reuse?.state.items[doc];
  if(previous?.signature===signature){
    items.push(previous);catalog.push(reuse.catalog[doc]);translationWordCount+=previous.words;
    if(record.hasEnglish&&record.hasOriginal&&previous.en!==previous.original)report.unequalParagraphCounts.push({id,en:previous.en,original:previous.original});
    continue;
  }
  const before=reuse?await unzip(path.join(reuse.corpus,'data',recordFilename(id))):null;
  if(reuse&&before.enVersion!==enVersion)englishChanged=true;
  const wordsBefore=translationWordCount;
  const versions={};
  const boundaries={};
  for(const [language,fileSet,folder] of [['original',files[0],sources[0]],['en',files[1],sources[1]]]){
    const text=texts[language];
    const version=parseText(text,language);versions[language]=version;
    boundaries[language]=[];
    for(const {words,start,end} of indexedUnits(version)){
      boundaries[language].push(end);
      let position=start;
      for(const word of words){
        if(language==='en')translationWordCount++;
        const bucket=indices[language][shardKey(word)];
        if(!bucket.has(word))bucket.set(word,new Map());
        const posting=bucket.get(word);if(!posting.has(doc))posting.set(doc,[]);
        posting.get(doc).push(position++);
      }
    }
  }
  const key=unitShard(doc);
  if(!unitUpdates.has(key))unitUpdates.set(key,{});
  unitUpdates.get(key)[doc]=boundaries;
  record.excerpt=(versions.en.paragraphs[0]?.plain||versions.original.paragraphs[0]?.plain||row['First line (translated)']||row['First line (original)']||row.Abstracts||'').slice(0,190);
  const counts=alignmentCounts(versions),equal=counts.en===counts.original;
  if(record.hasEnglish&&record.hasOriginal&&!equal)report.unequalParagraphCounts.push({id,...counts});
  catalog.push(record);
  items.push({signature,words:translationWordCount-wordsBefore,...counts});
  changedRecords.set(id,record);
  if(reuse){
    changedDocs.add(doc);
    for(const language of ['en','original'])if(JSON.stringify(before[language])!==JSON.stringify(versions[language]))for(const bucket of affectedBuckets(before[language],versions[language]))affected[language].add(bucket);
  }
  await zipWrite(path.join(corpus,'data',recordFilename(id)),{...record,enVersion,metadata:row,...(metadataOriginalValues.has(id)?{metadataOriginalValues:metadataOriginalValues.get(id)}:{}),en:versions.en,original:versions.original,paired:equal&&record.hasEnglish&&record.hasOriginal});
  if(doc%3000===0)console.log(`Imported ${doc.toLocaleString()} / ${ids.length.toLocaleString()} records`);
}
const stats={dataset,translationWordCount,records:ids.length,pairs:ids.filter(id=>files[0].has(id)&&files[1].has(id)).length,original:files[0].size,english:files[1].size,metadataOnly:report.metadataOnly.length,unequalParagraphCounts:report.unequalParagraphCounts.length,volumePages:volumePages.total};
await zipWrite(path.join(corpus,'catalog.json.gz'),catalog);
await fs.writeFile(path.join(corpus,'metadata-schema.json'),JSON.stringify(schema));
await fs.mkdir(path.join(corpus,'index/units'),{recursive:true});
for(const [key,updates] of unitUpdates){
  const file=path.join(corpus,'index/units',`${key}.json.gz`);
  await zipWrite(file,reuse?{...await unzip(file),...updates}:updates);
}
for(const field of schema)await zipWrite(path.join(corpus,'facets',`${field.key}.json.gz`),ids.map(id=>metadataSearchText(metadata.get(id)?.[field.name]||'')));
for(const language of ['en','original']){
  await fs.mkdir(path.join(corpus,'index',language),{recursive:true});
  let terms=0;
  for(let bucket=0;bucket<1024;bucket++){
    if(reuse&&!affected[language].has(bucket))continue;
    const current=reuse?mergeShard(await unzip(path.join(reuse.corpus,'index',language,`${bucket}.json.gz`)),indices[language][bucket],changedDocs):indices[language][bucket];
    const serialized=Object.create(null);
    for(const [word,posting] of current)serialized[word]=Buffer.from(packPosting(posting)).toString('base64');
    terms+=indices[language][bucket].size;
    await zipWrite(path.join(corpus,'index',language,`${bucket}.json.gz`),serialized);
    indices[language][bucket].clear();
  }
  console.log(`${language}: ${terms.toLocaleString()} indexed terms`);
}
const subjectRebuild=!reuse||englishChanged||reuse.state.subjectInputs!==subjectInputs;
if(subjectRebuild){
  // Start from no subject files, as a complete build does; matches of unchanged
  // texts are reused inside buildSubjects.
  await fs.rm(path.join(corpus,'subjects'),{recursive:true,force:true});
  await buildSubjects(root,out,dataset,{reuseMatches:process.env.PI_INCREMENTAL==='1',previousCorpus});
}else if(changedRecords.size)await refreshSubjectMetadata(corpus,changedRecords,zipWrite);
try{await buildStudyGuides(root,out,dataset);}
catch(error){
  // stats.json still names the verified active collection until this build
  // succeeds. Reconciliation must inspect the new, fully matched subjects.
  if(['STUDY_GUIDE_CATALOGUE_CHANGED','STUDY_GUIDE_AUTHORITY_CHANGED'].includes(error.code))await fs.writeFile(reconciliationFile,JSON.stringify({format:1,dataset}));
  throw error;
}
await packStudyGuides(root,out);
const buildMode=reuse?'incremental':'full';
await fs.writeFile(path.join(out,'build-state.json'),JSON.stringify({format:1,dataset,compatibility,subjectInputs,ids,items}));
console.log(`Build mode: ${buildMode}; regenerated ${changedRecords.size} records; subject rebuild: ${subjectRebuild}`);
await fs.writeFile(path.join(out,'stats.json'),JSON.stringify(stats));
await fs.writeFile(path.join(root,'build-report.json'),JSON.stringify({...stats,...report,buildMode,regeneratedRecords:changedRecords.size},null,2));
console.log('Build complete',stats);
console.log('Collection cleanup:',await collectionUpdate.prune());
}finally{await collectionUpdate.close();}
