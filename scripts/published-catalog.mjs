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
import {tarEntries} from '../src/tar-reader.mjs';

export const archiveFolder='data/collection';
const withheldList=sourceFolders[0]+'/withheld-original-ids.json';
const shardPrefix={[sourceFolders[1]]:'original',[sourceFolders[2]]:'translated'};

// The tar reader is shared with the website's Propose a correction page.
export {tarEntries};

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
