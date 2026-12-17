import test from 'node:test';
import assert from 'node:assert/strict';
import {externalPdfUrl,pdfLinkBoxes,pdfDestinationPage,pdfBookmarkPage,volumeItem} from '../src/pdf-links.mjs';
import {volumeStart} from '../src/view-defaults.mjs';

test('PDF web links preserve destinations and reject executable or local URLs',()=>{
  assert.equal(externalPdfUrl('https://example.org/book?q=one#p14'),'https://example.org/book?q=one#p14');
  for(const value of ['javascript:alert(1)','data:text/html,test','file:///C:/book.pdf','//example.org',null])assert.equal(externalPdfUrl(value),null);
});
test('PDF link rectangles follow viewport rotation, clipping and multiline quadrilaterals',()=>{
  const viewport={width:200,height:100,convertToViewportPoint:(x,y)=>[y,x]};
  assert.deepEqual(pdfLinkBoxes({rect:[10,20,30,60]},viewport),[{left:10,top:10,width:20,height:20}]);
  assert.deepEqual(pdfLinkBoxes({rect:[-10,20,30,60]},viewport),[{left:10,top:0,width:20,height:30}]);
  const quadPoints=new Float32Array([10,20,30,20,10,60,30,60,40,20,60,20,40,60,60,60]);
  assert.equal(pdfLinkBoxes({quadPoints},viewport).length,2);
  assert.deepEqual(pdfLinkBoxes({rect:[NaN,0,10,10]},viewport),[]);
  assert.deepEqual(pdfLinkBoxes({rect:[200,20,300,60]},viewport),[]);
});
test('PDF internal links resolve named and explicit destinations with page bounds',async()=>{
  const document={numPages:20,getDestination:async name=>name==='chapter'?[{num:42,gen:0},{name:'Fit'}]:null,getPageIndex:async()=>13};
  assert.equal(await pdfDestinationPage(document,'chapter'),14);
  assert.equal(await pdfDestinationPage(document,[0,{name:'Fit'}]),1);
  assert.equal(await pdfDestinationPage(document,[20]),null);
  assert.equal(await pdfDestinationPage(document,'unknown'),null);
  assert.equal(await pdfDestinationPage(document,[{}]),null);
});
test('a Catalog link names its text only together with a volume',()=>{
  assert.equal(volumeItem(new URLSearchParams('volume=100&item=BH00568')),'BH00568');
  assert.equal(volumeItem(new URLSearchParams('volume=7&item=AB1+%282%29&page=9')),'AB1 (2)');
  assert.equal(volumeItem(new URLSearchParams('item=BH00568')),'');
  assert.equal(volumeItem(new URLSearchParams('volume=100')),'');
  for(const item of ['<b>','BH00568"','BH00568/x','x'.repeat(81),''])assert.equal(volumeItem(new URLSearchParams({volume:'100',item})),'',item);
  // Without a page of its own the link starts where the volume does, in case the bookmark is missing.
  assert.deepEqual(volumeStart(new URLSearchParams('volume=100&item=BH00568'),[],()=>{throw Error('Explicit links must not select a default');}),{volume:'100',page:2});
});
test('a volume bookmark is found by its exact catalog ID, in document order',async()=>{
  const document={numPages:50,getPageIndex:async()=>29,
    getDestination:async name=>{if(name==='broken')throw Error('Unreadable destination');return name==='named'?[{num:7,gen:0}]:null;},
    getOutline:async()=>[
      {title:'BH0056 A shorter ID',dest:[3]},
      {title:'BH005680 A longer ID',dest:[4]},
      {title:'BH00568 Bisharat (Glad-Tidings)',dest:'missing'},
      {title:'BH00568 Bisharat',dest:'broken'},
      {title:'Part two',dest:null,items:[{title:'BH00568\u00a0Bisharat',dest:[15]}]},
      {title:'BH00568 once more',dest:[20]},
      {title:'BH00003',dest:'named'},
      {title:'Study guide to this volume',dest:[40]},
    ]};
  // Bookmarks whose destination cannot be read are passed over; a nested one counts.
  assert.equal(await pdfBookmarkPage(document,'BH00568'),16);
  assert.equal(await pdfBookmarkPage(document,'BH00003'),30);
  assert.equal(await pdfBookmarkPage(document,'BH0056'),4);
  for(const id of ['BH005','BH0056800','bh00568','',null])assert.equal(await pdfBookmarkPage(document,id),null);
  assert.equal(await pdfBookmarkPage({numPages:5,getOutline:async()=>null},'BH00568'),null);
});
