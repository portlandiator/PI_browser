import test from 'node:test';
import assert from 'node:assert/strict';
import {parseText} from '../src/text.mjs';
import {matchingPassages} from '../src/search-passages.mjs';
import {searchHighlightRanges,searchHighlightHtml} from '../src/search-highlights.mjs';
import {groupedResultPassages,resultPassagePage,resultMetadataHtml,volumeItemHref,resultMode,defaultResultMode,resultParagraphState} from '../src/search-results.mjs';
import {paragraphUrl,paragraphReference,paragraphTarget} from '../src/paragraph-links.mjs';
import {readFileSync} from 'node:fs';

const record=(en='',original='')=>({metadata:{Manuscripts:'M'},en:parseText(en,'en'),original:parseText(original,'original')});
const marks=(text,query)=>searchHighlightRanges(text,query).map(([a,b])=>text.slice(a,b));

test('new searches follow their script unless Parallel was explicitly selected',()=>{
  for(const query of ['love God','"the love of God"','Bahá’u’lláh','BH00001','123','۱۲۳',''])assert.equal(defaultResultMode(query),'en',query);
  for(const query of ['"من الله"','کتاب خدا','إِنَّ في هذا كِتاب','\uFEFF«اللّه»'])assert.equal(defaultResultMode(query),'original',query);
  assert.equal(defaultResultMode('love خدا'),'parallel');
  assert.equal(defaultResultMode('love',true),'parallel');
  assert.equal(defaultResultMode('خدا',true),'parallel');
  assert.equal(defaultResultMode('خدا',false),'original');
  assert.equal(resultMode('en',defaultResultMode('خدا',true)),'en');
});

test('result paragraph links preserve source numbering, exact IDs, subpaths and language',()=>{
  const source=record('first\n\n\n\nlove \\footnote{love note}','اول\n\nدوم\n\nسوم');
  const calls=[];
  const page=resultPassagePage(groupedResultPassages(source,'love'),'love','parallel',8,reference=>{
    calls.push(reference);assert.ok(paragraphTarget(source,reference));
    return paragraphUrl('/PI_browser/index.html','AB00292 (2)',reference);
  });
  assert.deepEqual(calls,[{number:2,language:'en'},{number:3,language:'original'}]);
  assert.match(page.html,/href="\/PI_browser\/index.html\?id=AB00292\+%282%29&amp;paragraph=2"/);
  assert.match(page.html,/paragraph=3&amp;lang=original" data-result-paragraph="3" data-paragraph-language="original"/);
  assert.match(page.html,/aria-label="Open English paragraph 2">2<\/a>/);
  assert.match(page.html,/>Footnote 1<\/span>/);
  const deep=record(Array.from({length:150},()=> 'love').join('\n\n'));
  const expanded=resultPassagePage(groupedResultPassages(deep,'love'),'love','en',152,reference=>paragraphUrl('/PI_browser/','bh05388',reference));
  assert.match(expanded.html,/id=bh05388&amp;paragraph=150/);
});

test('opening a result paragraph retains the catalogue context and clears unrelated quotation targets',()=>{
  const state={query:'love God',resultMode:'parallel',sort:'volume',page:3,filters:{author:'Bahá’u’lláh'},metadataFilters:{volume:{values:['50']}},id:'other',paragraph:'1',paragraphLanguage:'original',passage:'old',subject:'old'};
  const next=resultParagraphState(state,'BH00001',paragraphReference(150));
  assert.deepEqual(next,{...state,id:'BH00001',paragraph:'150',paragraphLanguage:'en',passage:'',subject:''});
  assert.equal(state.id,'other');assert.equal(state.paragraph,'1');
});

test('stop words remain required for retrieval but are not highlighted inside phrases',()=>{
  assert.deepEqual(marks('The love of God, a gift and an answer.','"the love of God" a an and'),['love','God']);
  assert.deepEqual(marks('The love of God','"the love of God"'),['love','God']);
  assert.deepEqual(marks('a an the and of','a an the and of'),[]);
  assert.equal(matchingPassages(record('love God'),'"the love of God"').length,0);
  const model=groupedResultPassages(record('a an the'),'"a an the"');
  const page=resultPassagePage(model,'"a an the"','en');
  assert.equal(page.total,1);assert.match(page.html,/a an the/);assert.ok(!page.html.includes('<mark>'));
});

test('Arabic and Persian function words normalize without stripping attached word prefixes',()=>{
  assert.deepEqual(marks('إِنَّ في هذا كِتاب و من الله','"ان فی هذا کتاب" و من الله'),['كِتاب','الله']);
  assert.deepEqual(marks('این یک کتاب است و آن برای همه','این یک کتاب است و آن برای همه'),['کتاب','همه']);
  assert.deepEqual(marks('الکتاب کتابخانه','الکتاب کتاب'),['الکتاب']);
  assert.match(searchHighlightHtml('<img> the love & God','the love God'),/&lt;img&gt; the <mark>love<\/mark> &amp; <mark>God<\/mark>/);
});

test('distant matches are grouped once per paragraph with every occurrence retained',()=>{
  const text='love '+('filler '.repeat(100))+'love '+('filler '.repeat(100))+'love';
  const model=groupedResultPassages(record(text+'\n\nlove'),'love');
  assert.equal(model.independent.en.length,2);assert.equal(model.independent.en[0].texts.length,3);
  const page=resultPassagePage(model,'love','en');
  assert.equal(page.total,2);assert.equal((page.html.match(/>Paragraph 1<\/span>/g)||[]).length,1);
  assert.equal((page.html.match(/<mark>love<\/mark>/g)||[]).length,4);
  assert.match(page.html,/ … /);
});

test('parallel rows include counterparts and merge matches from both languages in source order',()=>{
  const model=groupedResultPassages(record('love\n\nsecond love','اصل love\n\nدوم'),'love');
  assert.equal(model.pairs.length,2);assert.equal(model.pairs[0].en.matched,true);assert.equal(model.pairs[0].original.matched,true);
  assert.equal(model.pairs[1].original.matched,false);assert.deepEqual(model.pairs[1].original.texts,['دوم']);
  const parallel=resultPassagePage(model,'love','parallel');
  assert.equal(parallel.total,2);assert.ok(parallel.html.indexOf('data-passage="en-paragraphs-1"')<parallel.html.indexOf('data-passage="original-paragraphs-1"'));
  assert.match(parallel.html,/dir="rtl"/);
  const original=resultPassagePage(model,'love','original');
  assert.equal(original.total,2);assert.match(original.html,/دوم/);assert.ok(!original.html.includes('data-passage="en-'));
});

test('pairing uses blank alignment slots rather than fabricated paragraph-number matches',()=>{
  const model=groupedResultPassages(record('first\n\n\n\nlove','اول\n\nدوم\n\nسوم'),'love');
  assert.equal(model.pairs.length,1);assert.equal(model.pairs[0].en.index,1);assert.equal(model.pairs[0].original.index,2);
  const blank=groupedResultPassages(record('first\n\n\n\nlast','اول\n\nlove\n\nسوم'),'love');
  assert.equal(blank.pairs[0].en,undefined);assert.equal(blank.pairs[0].original.index,1);
});

test('unequal versions and footnotes stay independent, and denied originals never appear',()=>{
  const unequal=groupedResultPassages(record('love\n\nlove','love'),'love');
  assert.equal(unequal.pairs.length,0);assert.match(unequal.notice,/counts differ/);
  assert.match(resultPassagePage(unequal,'love').html,/result-independent/);
  const counterpart=groupedResultPassages(record('love\n\nlove','اصل متن'),'love');
  assert.equal(counterpart.independent.original.length,1);
  assert.equal(counterpart.independent.original[0].matched,false);
  assert.match(resultPassagePage(counterpart,'love','original').html,/اصل متن/);
  const notes=groupedResultPassages(record('love \\footnote{love note}','love \\footnote{love other}'),'love');
  assert.equal(notes.pairs.length,1);assert.equal(notes.independent.en.length,1);assert.equal(notes.independent.original.length,1);
  assert.match(resultPassagePage(notes,'love').html,/Footnote 1/);
  const denied=record('love','private love');denied.metadata={};
  const page=resultPassagePage(groupedResultPassages(denied,'love'),'love');
  assert.ok(!page.html.includes('private'));assert.match(page.html,/Original text unavailable/);
});

test('progressive rendering retains all grouped paragraphs and language-only empty states are explicit',()=>{
  const model=groupedResultPassages(record(Array.from({length:31},(_,i)=>`love ${i}`).join('\n\n')),'love');
  const initial=resultPassagePage(model,'love','en',8),complete=resultPassagePage(model,'love','en',32);
  assert.deepEqual([initial.shown,initial.total,initial.hasMore],[8,31,true]);
  assert.deepEqual([complete.shown,complete.total,complete.hasMore],[31,31,false]);
  assert.match(complete.html,/Paragraph 31/);
  assert.match(resultPassagePage(model,'love','original').html,/Original text unavailable/);
  assert.equal(resultMode('original'),'original');assert.equal(resultMode('invalid'),'parallel');assert.equal(resultMode(null,'en'),'en');
});

test('result metadata contains only date and volume, with escaped source labels',()=>{
  assert.equal(resultMetadataHtml({date:'1240? <x>',volume:'7',citationCount:33,place:'Tehran',hasEnglish:true}),'<span>1240? &lt;x&gt;</span><span>Vol. 7</span>');
  assert.equal(resultMetadataHtml({}),'<span>Date not recorded</span>');
});

test('a published volume number links to Volume view at the item, and any other stays text',()=>{
  const volumes={7:'pdf-volumes/volume-7.pdf'};
  assert.equal(volumeItemHref('100','BH00568'),'./volume-view.html?volume=100&item=BH00568');
  assert.equal(resultMetadataHtml({id:'BH00001',date:'1240',volume:'7'},volumes),'<span>1240</span><span><a href="./volume-view.html?volume=7&amp;item=BH00001" data-volume-item="BH00001" title="Open BH00001 in Volume view" aria-label="Vol. 7: open BH00001 in Volume view">Vol. 7</a></span>');
  // The source's own number is shown; the link uses the directory's key and an exact, escaped ID.
  const spaced=resultMetadataHtml({id:'AB1 (2)<x>',volume:' 07 '},volumes);
  assert.ok(spaced.includes('href="./volume-view.html?volume=7&amp;item=AB1+%282%29%3Cx%3E" data-volume-item="AB1 (2)&lt;x&gt;"'),spaced);
  assert.ok(spaced.endsWith('>Vol.  07 </a></span>'),spaced);
  // A volume that is withheld, unknown or not a number has no page to open, and neither has a row without an ID.
  for(const row of [{id:'BH00001',volume:'8'},{id:'BH00001',volume:'7a'},{id:'BH00001',volume:'constructor'},{volume:'7'}])assert.equal(resultMetadataHtml(row,volumes),`<span>Date not recorded</span><span>Vol. ${row.volume}</span>`);
  assert.equal(resultMetadataHtml({id:'BH00001',volume:'7'}),'<span>Date not recorded</span><span>Vol. 7</span>');
});

test('each result row links its arrow to the item, for pointing devices only',()=>{
  const app=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes('<a class="result-arrow" href="${open}" data-id="${esc(row.id)}" tabindex="-1" aria-hidden="true">↗</a>'));
  assert.ok(app.includes('<a href="${open}" data-id="${esc(row.id)}">${esc(displayTitle(row))}</a>'));
  assert.ok(app.includes('resultMetadataHtml(row,volumePdfs)'));
  const css=readFileSync(new URL('../src/style.css',import.meta.url),'utf8');
  assert.match(css,/\.result-arrow\{[^}]*width:40px;height:40px/);
  assert.match(css,/\.result-meta a::before\{[^}]*min-width:40px;height:40px/);
});
