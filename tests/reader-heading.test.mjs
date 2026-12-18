import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readerHeading,readerHeadingHtml} from '../src/reader-heading.mjs';
import {volumeItemHref} from '../src/search-results.mjs';

const volumes={50:'050.pdf',59:'059.pdf'};
const letter={id:'BH08982',author:'Bahá’u’lláh',title:'',date:'1296 ? [1878-1879]',addressee:'Mirza Hidayat',place:'Akka',volume:'59'};
const dot='<span aria-hidden="true"> · </span>';

test('a text without a title is headed by one line of author, date with recipient and volume, then its ID',()=>{
  assert.deepEqual(readerHeading(letter,volumes),{id:'BH08982',title:'',author:'Bahá’u’lláh',context:'1296 ? [1878-1879], to Mirza Hidayat',
    volume:{label:'Volume 59',href:'./volume-view.html?volume=59&item=BH08982'}});
  assert.equal(readerHeadingHtml(letter,volumes),
    `<p class="reader-byline"><span class="byline-author">Bahá’u’lláh</span>${dot}<span>1296 ? [1878-1879], to Mirza Hidayat</span>${dot}`
    +'<a href="./volume-view.html?volume=59&amp;item=BH08982" title="Open BH08982 in Volume view" aria-label="Volume 59: open BH08982 in Volume view">Volume 59</a></p>'
    +'<h1 id="reader-title" class="reader-id" tabindex="-1">BH08982</h1>');
  // The place is in Catalog details only.
  assert.doesNotMatch(readerHeadingHtml(letter,volumes),/Akka/);
});

test('a supplied title stays the heading, above the line and the ID',()=>{
  const work={id:'BH00001',author:'Bahá’u’lláh',title:'Kitáb-i-Aqdas',date:'1290-05-15 [1873-Jul-11]',addressee:'',volume:'050'};
  const html=readerHeadingHtml(work,volumes);
  assert.ok(html.startsWith('<h1 id="reader-title" tabindex="-1">Kitáb-i-Aqdas</h1><p class="reader-byline">'),html);
  assert.ok(html.endsWith('>Volume 050</a></p><p class="reader-id">BH00001</p>'),html);
  assert.equal(html.match(/<h1/g).length,1);
  assert.equal(readerHeading(work,volumes).context,'1290-05-15 [1873-Jul-11]');
  // The volume number is looked up as a number and shown as the source writes it.
  assert.equal(readerHeading(work,volumes).volume.href,volumeItemHref('50','BH00001'));
});

test('a field the source leaves empty is left out, without a placeholder or a period in its place',()=>{
  const context=record=>readerHeading({id:'BH00002',author:'Bahá’u’lláh',...record}).context;
  assert.equal(context({date:'',addressee:'Mirza Hidayat',metadata:{Period:'Akka'}}),'to Mirza Hidayat');
  assert.equal(context({date:' 1873 ',addressee:'  '}),'1873');
  assert.equal(context({}),'');
  assert.equal(readerHeading({id:'BH00002',author:'Bahá’u’lláh'}).volume,null);
  assert.equal(readerHeadingHtml({id:'BH00002',author:'Bahá’u’lláh'}),
    '<p class="reader-byline"><span class="byline-author">Bahá’u’lláh</span></p><h1 id="reader-title" class="reader-id" tabindex="-1">BH00002</h1>');
  // "Other" stands for an author the catalog does not name.
  assert.equal(readerHeading({id:'XX00001',author:'Other'}).author,'');
  assert.equal(readerHeadingHtml({id:'XX00001',author:'Other'}),'<h1 id="reader-title" class="reader-id" tabindex="-1">XX00001</h1>');
  assert.doesNotMatch(readerHeadingHtml({id:'XX00001',author:'Other',title:'A title'}),/reader-byline|Not recorded/);
});

test('a date or recipient that the title states word for word is not repeated',()=>{
  const talk={id:'ABU0843',author:'‘Abdu’l-Bahá',title:'Words to Mrs Parsons, spoken on 1912-04-21',date:'1912-04-21',addressee:'Words to Mrs Parsons',volume:'150'};
  assert.equal(readerHeading(talk).context,'');
  assert.equal(readerHeading({...talk,title:'Words to Mrs Parsons'}).context,'1912-04-21');
  assert.equal(readerHeading({...talk,title:'A talk of 1912-04-21'}).context,'Words to Mrs Parsons');
  assert.equal(readerHeadingHtml(talk),
    `<h1 id="reader-title" tabindex="-1">Words to Mrs Parsons, spoken on 1912-04-21</h1><p class="reader-byline"><span class="byline-author">‘Abdu’l-Bahá</span>${dot}<span>Volume 150</span></p><p class="reader-id">ABU0843</p>`);
});

test('“to” goes before the name of a recipient, not before a description of the occasion',()=>{
  const context=(id,addressee)=>readerHeading({id,author:'‘Abdu’l-Bahá',date:'1912',addressee}).context;
  assert.equal(context('AB00001','Mirza Hidayat'),'1912, to Mirza Hidayat');
  // Spoken words (ABU, BHU, BBU) record the occasion in that field.
  assert.equal(context('ABU0001','Public address'),'1912, Public address');
  assert.equal(context('BHU0001','Mirza Hidayat'),'1912, Mirza Hidayat');
  assert.equal(context('BBU0001','Words to Mulla Husayn'),'1912, Words to Mulla Husayn');
  // A few letters begin with the word themselves.
  assert.equal(context('AB02631','to a Baha’i Assembly'),'1912, to a Baha’i Assembly');
  assert.equal(context('AB00002','Words to the friends'),'1912, Words to the friends');
  assert.equal(context('AB00003','Tooba Khanum'),'1912, to Tooba Khanum');
});

test('the volume is a link only where Volume view has a page to open',()=>{
  for(const volume of ['8','7a','constructor','59 bis']){
    const heading=readerHeading({...letter,volume},volumes);
    assert.deepEqual(heading.volume,{label:`Volume ${volume}`,href:''});
    assert.ok(readerHeadingHtml({...letter,volume},volumes).includes(`${dot}<span>Volume ${volume}</span></p>`));
  }
  assert.equal(readerHeading(letter).volume.href,'');
  assert.equal(readerHeading({...letter,volume:' 059 '},volumes).volume.href,volumeItemHref('59','BH08982'));
  assert.equal(readerHeading({...letter,id:'AB00292 (2)'},volumes).volume.href,'./volume-view.html?volume=59&item=AB00292+%282%29');
});

test('source text is escaped wherever it stands in the heading',()=>{
  const html=readerHeadingHtml({id:'AB"<1>',author:'A & <b>',title:'<i>Title</i> & "more"',date:'<1900>',addressee:'O\'Neil & <sons>',volume:'5<9'},volumes);
  assert.doesNotMatch(html.replace(/<\/?(?:h1|p|span|a)(?: [a-z-]+="[^"<>]*")*>/g,''),/[<>"']/);
  assert.ok(html.includes('<h1 id="reader-title" tabindex="-1">&lt;i&gt;Title&lt;/i&gt; &amp; &quot;more&quot;</h1>'),html);
  assert.ok(html.includes('<span class="byline-author">A &amp; &lt;b&gt;</span>'),html);
  assert.ok(html.includes('<span>&lt;1900&gt;, to O&#39;Neil &amp; &lt;sons&gt;</span>'),html);
  assert.ok(html.endsWith('<span>Volume 5&lt;9</span></p><p class="reader-id">AB&quot;&lt;1&gt;</p>'),html);
  const linked=readerHeadingHtml({id:'AB"<1>',author:'A',volume:'59'},volumes);
  assert.ok(linked.includes('title="Open AB&quot;&lt;1&gt; in Volume view" aria-label="Volume 59: open AB&quot;&lt;1&gt; in Volume view"'),linked);
});

test('the reader uses the heading, and its styles keep the line readable and the link easy to hit',()=>{
  const app=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
  assert.ok(app.includes('<header class="reader-header">${readerHeadingHtml(record,volumePdfs)}'));
  assert.doesNotMatch(app,/reader-metadata|reader-author|metadataValue/);
  const css=readFileSync(new URL('../src/style.css',import.meta.url),'utf8');
  assert.match(css,/\.reader-byline\{font:18px\/1\.6 [^}]*color:var\(--gold\)/);
  assert.match(css,/\.reader-byline a\{[^}]*text-decoration:underline/);
  assert.match(css,/\.reader-byline a::before\{[^}]*min-width:40px;height:40px/);
  assert.match(css,/\.reader-header \.reader-id\{font:22px/);
  assert.match(css,/@media\(max-width:700px\)\{[^@]*\.reader-byline\{font-size:17px/);
  assert.doesNotMatch(css,/reader-metadata|reader-author|\.reader-header \.eyebrow/);
});
