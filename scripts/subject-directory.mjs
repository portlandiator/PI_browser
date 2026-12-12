import fs from 'node:fs/promises';
import path from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';

// Only these totals and the complete graph are needed when opening Subject view.
// The existing index, including the hierarchy and audit report, stays intact.
export function publicDirectory({subjects,edges,report}){
  const {selections,publicSelections,passages}=report;
  if(!Array.isArray(subjects)||!Array.isArray(edges)||![selections,publicSelections,passages].every(Number.isInteger)){
    throw Error('Incomplete subject index. Rebuild the collection.');
  }
  return {subjects,edges,report:{selections,publicSelections,passages}};
}

export async function refreshDirectory(corpus){
  const folder=path.join(corpus,'subjects');
  const full=JSON.parse(gunzipSync(await fs.readFile(path.join(folder,'index.json.gz'))));
  const data=gzipSync(JSON.stringify(publicDirectory(full)),{level:9});
  await fs.writeFile(path.join(folder,'index-public.json.gz'),data);
}
