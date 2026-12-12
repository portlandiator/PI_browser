import {checkCollection} from '../scripts/check-collection.mjs';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import test from 'node:test';
import {ringLayout,narrowRing} from '../src/subject-graph.mjs';
import {savedReading,saveReading} from '../src/reading-state.mjs';
import {groupedResultPassages,resultPassagePage} from '../src/search-results.mjs';
import {parseText} from '../src/text.mjs';
import {publicDirectory} from '../scripts/subject-directory.mjs';
import {renderPage,siteParts} from '../scripts/site-template.mjs';
import {readFileSync} from 'node:fs';
test('the old and compact index deliver the same subjects, edges and all public totals',()=>{
 const index={subjects:[{name:'A'}],edges:[],report:{publicSelections:3,selections:5,passages:2}};
 const full={...index,hierarchy:['B']};
 assert.deepEqual(publicDirectory(full),index);
});
test('reading adjustments never overwrite the explicit search mode',()=>{
 let storeValue=null;
 const store={getItem:()=>storeValue,setItem:(key,v)=>storeValue=v};
 saveReading({mode:'parallel',parallelResults:true},store);
 saveReading({mode:'en',scale:1.35},store);
 assert.deepEqual(savedReading(store),{parallelResults:true,mode:'en',scale:1.35});
});
test('every node retains its neighbors and fits at narrow screen widths',()=>{
 for(const count of [1,4,8,12,18,27,39])for(const width of [265,335,370,700]){
   const radii=Array.from({length:count},(_,i)=>30+(i*23)%38),focus=43;
   const placed=narrowRing(ringLayout(focus,radii),focus,radii,width);
   assert.equal(placed.neighbors.length,count);
   const circles=[placed.center,...placed.neighbors],rs=[focus,...radii];
   circles.forEach(([x,y],i)=>{
     assert.ok(x-rs[i]>=0&&x+rs[i]<=width+0.001&&y-rs[i]>=0&&y+rs[i]<=placed.height+0.001);
     for(let j=0;j<i;j++)assert.ok(Math.hypot(x-circles[j][0],y-circles[j][1])>=rs[i]+rs[j]-0.001);
   });
 }
});
test('reusing worker units preserves all paragraph and footnote wording',()=>{
 const source={metadata:{Publications:'text'},en:parseText('light truth\\footnote{truth light}\n\ntruth\n\nlight truth','en'),original:parseText('one\n\ntwo\n\nthree','original')};
 const full=groupedResultPassages(source,'light truth',['en']);
 const known=groupedResultPassages(source,'light truth',['en'],{en:[0,2,3]});
 for(const mode of ['parallel','original','en'])assert.deepEqual(resultPassagePage(known,'light truth',mode),resultPassagePage(full,'light truth',mode));
});

test('page templates keep active routes, the guide subpath and independent auxiliary pages',()=>{
  const read=name=>readFileSync(new URL('../src/'+name+'.html',import.meta.url),'utf8');
  const catalog=read('index');
  for(const name of ['volume-view','subjects','passages','relationships']){
    const html=renderPage(catalog,read(name));
    const route=name==='volume-view'?name:'subjects';
    assert.ok(html.includes('<a href="./'+route+'.html" class="active" aria-current="page">'));
    assert.equal(html.match(/aria-current="page"/g).length,1);
    assert.equal(html.match(/id="about-dialog"/g).length,1);
  }
  const {header,about}=siteParts(catalog,'guides','../');
  assert.ok(header.includes('href="../subjects.html"'));
  assert.ok(header.includes('href="index.html" class="active"'));
  assert.ok(about.includes('href="../privacy.html"'));
  assert.ok(about.includes('data-stats="../about-stats.mjs"'));
  for(const name of ['privacy','support','propose','visitors'])assert.equal(renderPage(catalog,read(name)),read(name));
});

test('a stale preview identifies missing paragraph shards, defaults and conflicting manifests',async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'pi-collection-check-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const write=async(file,body='')=>{
    const dest=path.join(root,file);
    await mkdir(path.dirname(dest),{recursive:true});
    await writeFile(dest,body);
  };
  const dataset='collections/tiny/',manifest=JSON.stringify({dataset,records:129});
  for(const name of ['stats.json','study-guides/manifest.json','build-state.json'])await write('dist/'+name,manifest);
  for(const name of ['catalog.json.gz','metadata-schema.json','subjects/index.json.gz','subjects/index-public.json.gz','index/units/0.json.gz'])await write('dist/'+dataset+name);
  for(const name of ['knowledge_graph_defaults.csv','volume_view_defaults.csv']){
    await write(name,'current');await write('dist/'+name,'current');
  }
  await assert.rejects(checkCollection(root),/Missing paragraph index shard 1/);
  await write('dist/'+dataset+'index/units/1.json.gz');
  assert.equal(await checkCollection(root),dataset);
  await write('dist/volume_view_defaults.csv','older');
  await assert.rejects(checkCollection(root),/volume_view_defaults.csv differs/);
  await write('dist/volume_view_defaults.csv','current');
  await write('dist/study-guides/manifest.json','{}');
  await assert.rejects(checkCollection(root),/Collection mismatch/);
});
