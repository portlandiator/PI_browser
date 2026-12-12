import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {unitShard} from '../src/search-passages.mjs';
import {defaultFiles} from '../src/view-defaults.mjs';

// This check only reads manifests, filenames and two small interface defaults.
// Both the development tree and the publication tree can be served locally.
export async function checkCollection(root,{published=false}={}){
  const out=path.join(root,published?'public-site':'dist');
  const json=async name=>JSON.parse(await fs.readFile(path.join(out,name),'utf8'));
  try{
    const {dataset,records}=await json('stats.json');
    if(!/^collections\/[\w-]+\/$/.test(dataset)||!Number.isSafeInteger(records)||records<1)throw Error('Invalid collection manifest');
    const corpus=path.join(out,dataset);
    for(const file of ['catalog.json.gz','metadata-schema.json','subjects/index.json.gz'])await fs.access(path.join(corpus,file));
    const shards=new Set(await fs.readdir(path.join(corpus,'index/units')));
    for(let i=0;i<=unitShard(records-1);i++){
      if(!shards.has(i+'.json.gz'))throw Error('Missing paragraph index shard '+i);
    }
    for(const name of [published?'publication.json':'build-state.json','study-guides/manifest.json']){
      if((await json(name)).dataset!==dataset)throw Error('Collection mismatch in '+name);
    }
    for(const name of Object.values(defaultFiles)){
      const source=await fs.readFile(path.join(root,name));
      if(!source.equals(await fs.readFile(path.join(out,name))))throw Error(name+' differs from source');
    }
    await fs.access(path.join(corpus,'subjects/index-public.json.gz'));
    return dataset;
  }catch(error){
    throw Error('Local collection is stale or incomplete. '+error.message+
      '\nRebuild with node scripts/build.mjs. For compatible data, refresh with node scripts/deployment-cache.mjs refresh.'+
      (published?' Then prepare the public site again.':''),{cause:error});
  }
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{console.log('Verified local preview inputs for',await checkCollection(fileURLToPath(new URL('../',import.meta.url))));}
  catch(error){console.error(error.message);process.exitCode=1;}
}
