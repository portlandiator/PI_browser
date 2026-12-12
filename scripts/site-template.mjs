import fs from 'node:fs/promises';
import path from 'node:path';
import {escapeHtml} from '../src/text.mjs';

// The catalog owns both fragments. Review pages share the active Subjects link.
// Auxiliary pages with no About dialog keep their own navigation.
const links={volumes:'volume-view.html',subjects:'subjects.html',guides:'study-guides/index.html'};
const active=' class="active" aria-current="page"';
export function siteParts(catalog,view,base='./'){
  const prefix=escapeHtml(base);
  function fragment(pattern){
    const html=catalog.match(pattern)?.[0];
    if(!html)throw Error('Catalog masthead or About dialog missing');
    return html.replaceAll('href="./',()=> 'href="'+prefix);
  }
  let header=fragment(/<header class="masthead">[\s\S]*?<\/header>/).replace(active,'');
  let about=fragment(/<dialog id="about-dialog"[\s\S]*?<\/dialog>/);
  const link='<a href="'+prefix+links[view]+'">';
  if(!links[view]||!header.includes(link))throw Error('Missing catalog navigation for '+view);
  const href=view==='guides'?'index.html':prefix+links[view];
  header=header.replace(link,()=>'<a href="'+href+'"'+active+'>');
  if(view==='guides'){
    about=about.replace('<dialog id="about-dialog"',()=>'<dialog id="about-dialog" data-stats="'+prefix+'about-stats.mjs"');
  }
  return {header,about};
}

export function renderPage(catalog,html){
  const marker=html.match(/<!-- masthead: (\w+) -->/);
  const dialog='<!-- about-dialog -->';
  if(Boolean(marker)!==html.includes(dialog))throw Error('Incomplete page template');
  if(!marker)return html;
  const {header,about}=siteParts(catalog,marker[1]);
  return html.replace(marker[0],()=>header).replace(dialog,()=>about);
}

export async function copyInterface(root,out,volumes){
  const source=path.join(root,'src');
  const catalog=await fs.readFile(path.join(source,'index.html'),'utf8');
  const stated=Number(catalog.match(/(\d+) volumes/)?.[1]),actual=Object.keys(volumes).length;
  if(stated&&stated!==actual)console.warn('Review About wording. It mentions '+stated+' volumes and the directory has '+actual+' entries.');
  await fs.cp(source,out,{recursive:true});
  for(const name of await fs.readdir(source)){
    if(!name.endsWith('.html'))continue;
    const html=await fs.readFile(path.join(source,name),'utf8');
    const rendered=renderPage(catalog,html);
    if(html!==rendered)await fs.writeFile(path.join(out,name),rendered);
  }
}
