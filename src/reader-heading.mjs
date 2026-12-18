import {escapeHtml} from './text.mjs';
import {volumeItemHref} from './search-results.mjs';

// What stands above an open text: the title where the source supplies one, a
// line of author, date with recipient, and volume, and then the ID. A field
// the source leaves empty is left out, and so is a date or recipient that the
// title already states word for word.
export function readerHeading(record,volumes={}){
  const text=value=>String(value??'').trim();
  const id=text(record.id),title=text(record.title);
  const stated=value=>Boolean(value)&&title.includes(value);
  const number=text(record.volume),key=/^\d+$/.test(number)?String(Number(number)):'';
  const date=text(record.date),recipient=text(record.addressee);
  // A spoken-word record (ABU, BHU, BBU) describes its occasion there ("Public
  // address", "Words to ..."), and a few letters begin with "to" themselves.
  const described=/^[A-Z]{2}U\d/.test(id)||/^(?:to|words?)\s/i.test(recipient);
  return {id,title,
    author:record.author==='Other'?'':text(record.author),
    context:[stated(date)?'':date,stated(recipient)||!recipient?'':described?recipient:`to ${recipient}`].filter(Boolean).join(', '),
    volume:number?{label:`Volume ${number}`,href:key&&Object.hasOwn(volumes,key)?volumeItemHref(key,id):''}:null};
}

export function readerHeadingHtml(record,volumes={}){
  const {id,title,author,context,volume}=readerHeading(record,volumes),name=escapeHtml(id);
  const parts=[];
  if(author)parts.push(`<span class="byline-author">${escapeHtml(author)}</span>`);
  if(context)parts.push(`<span>${escapeHtml(context)}</span>`);
  if(volume)parts.push(volume.href?`<a href="${escapeHtml(volume.href)}" title="Open ${name} in Volume view" aria-label="${escapeHtml(volume.label)}: open ${name} in Volume view">${escapeHtml(volume.label)}</a>`:`<span>${escapeHtml(volume.label)}</span>`);
  const byline=parts.length?`<p class="reader-byline">${parts.join('<span aria-hidden="true"> · </span>')}</p>`:'';
  // The ID is the heading of a text without a title.
  return title?`<h1 id="reader-title" tabindex="-1">${escapeHtml(title)}</h1>${byline}<p class="reader-id">${name}</p>`
    :`${byline}<h1 id="reader-title" class="reader-id" tabindex="-1">${name}</h1>`;
}
