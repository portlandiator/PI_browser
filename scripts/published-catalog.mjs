// The published catalog as the item editor reads it in a project folder that
// has none of the three source folders: anyone's copy of the repository. The
// catalog is the source archive in data/collection (uncompressed tar shards
// written by scripts/archive-sources.py), read where it lies: nothing is
// unpacked and nothing is written, so no folder with a source folder's name
// appears beside a master copy that may still be on its way.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {ItemStore,sourceFolders,describeMetadata} from './item-store.mjs';

export const archiveFolder='data/collection';
const withheldList=sourceFolders[0]+'/withheld-original-ids.json';
const shardPrefix={[sourceFolders[1]]:'original',[sourceFolders[2]]:'translated'};

// The regular files of an uncompressed tar file: name → bytes (views of
// `bytes`). Names come from the header, or from the pax or GNU record before
// it when the name is long or not ASCII, as Python's tarfile writes them.
export function tarEntries(bytes){
  const files=new Map();let next=null,ended=false;
  const field=(at,start,length)=>{const from=at+start,zero=bytes.indexOf(0,from);return bytes.toString('utf8',from,zero<0||zero>from+length?from+length:zero);};
  for(let at=0;at+512<=bytes.length;){
    if(bytes.readUInt32LE(at)===0&&bytes.subarray(at,at+512).every(byte=>byte===0)){ended=true;break;}
    let sum=0;for(let i=0;i<512;i++)sum+=i>=148&&i<156?32:bytes[at+i];
    if(sum!==parseInt(field(at,148,8).trim(),8))throw Error('Not a tar file, or a damaged one (entry at byte '+at+').');
    const size=parseInt(field(at,124,12).trim()||'0',8),type=String.fromCharCode(bytes[at+156]||48),data=at+512;
    if(!Number.isSafeInteger(size)||data+size>bytes.length)throw Error('The tar file ends inside an entry (at byte '+at+').');
    const content=bytes.subarray(data,data+size);
    if(type==='x'){
      // pax records: "LENGTH key=value\n", LENGTH counting the whole record.
      for(let i=0;i<content.length;){
        const space=content.indexOf(32,i),length=Number(content.toString('latin1',i,space));
        if(space<0||!Number.isInteger(length)||length<=0)throw Error('Unreadable pax record in the tar file (at byte '+at+').');
        const record=content.toString('utf8',space+1,i+length-1),equals=record.indexOf('=');
        if(record.slice(0,equals)==='path')next=record.slice(equals+1);
        i+=length;
      }
    }else if(type==='L'){const zero=content.indexOf(0);next=content.toString('utf8',0,zero<0?content.length:zero);}
    else{
      if(type==='0'||type==='7'){
        const prefix=field(at,345,155),name=next??(prefix?prefix+'/':'')+field(at,0,100);
        if(files.has(name))throw Error('Duplicate entry in the tar file: '+name);
        files.set(name,content);
      }
      if(type!=='g')next=null;
    }
    at=data+Math.ceil(size/512)*512;
  }
  if(!ended)throw Error('The tar file is cut short: its end mark is missing.');
  return files;
}

// The shard that holds a text, as scripts/archive-sources.py assigns it.
export const textShard=(folder,file)=>`${shardPrefix[folder]}-${createHash('sha256').update(file,'utf8').digest('hex')[0]}.tar`;

// Which catalog a project folder edits: its own source folders ('folders'),
// or the published catalog ('published') when it has none of them and holds
// the source archive. One or two folders missing is a copy that went wrong,
// and filling the gap from the published catalog would mix the two.
export async function catalogSource(root){
  root=path.resolve(root);
  const missing=[];
  for(const folder of sourceFolders)try{if(!(await fs.stat(path.join(root,folder))).isDirectory())missing.push(folder);}catch{missing.push(folder);}
  if(!missing.length)return 'folders';
  if(missing.length===sourceFolders.length){
    try{await fs.access(path.join(root,archiveFolder,'metadata.tar'));return 'published';}catch{}
  }
  throw Error(`${missing.length===sourceFolders.length?'The':'Some'} source folders are missing from ${root}: ${missing.join(', ')}. Copy them into this project folder (they are not stored in Git), then run this tool again.`);
}

// Items of the published catalog, read-only. `state` describes the published
// item, so an edit saved from here names what it was based on.
export class PublishedItemStore extends ItemStore{
  published=true;
  async shard(name){
    const file=path.join(this.root,archiveFolder,name);
    let bytes;
    try{bytes=await fs.readFile(file);}
    catch(error){if(error.code==='ENOENT')throw Error(`The published catalog in ${path.join(this.root,archiveFolder)} has no ${name}. Update this folder from GitHub.`);throw error;}
    try{return tarEntries(bytes);}catch(error){throw Error(`${file}: ${error.message}`);}
  }
  async readMetadata(){
    const entries=await this.shard('metadata.tar');
    const csvs=[...entries.keys()].filter(name=>name.startsWith(sourceFolders[0]+'/')&&name.endsWith('.csv'));
    if(csvs.length!==1)throw Error('The published catalog must hold exactly one metadata CSV.');
    let withheld=[];
    if(entries.has(withheldList))withheld=JSON.parse(entries.get(withheldList).toString('utf8'));
    if(!Array.isArray(withheld)||withheld.some(id=>typeof id!=='string'))throw Error('The published catalog has an unreadable list of withheld originals.');
    return {...describeMetadata(path.join(...csvs[0].split('/')),entries.get(csvs[0])),withheld:new Set(withheld)};
  }
  async textBytes(name,listings){
    const folder=path.dirname(name),file=path.basename(name),shard=textShard(folder,file);
    if(!listings.has(shard))listings.set(shard,await this.shard(shard));
    return listings.get(shard).get(folder+'/'+file)??null;
  }
  async applyBatch(){throw Error('This folder has no source folders: the published catalog is read here, not written.');}
}
