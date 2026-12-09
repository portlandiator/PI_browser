// Reading an uncompressed tar file, in a browser and in Node, without a
// dependency. The source archive in data/collection is made of such files
// (scripts/archive-sources.py): the item editor reads them where they lie
// (scripts/published-catalog.mjs), and the Propose a correction page reads one
// text out of a shard on GitHub without downloading the shard.
const decoder=new TextDecoder();
const text=(bytes,from,to)=>decoder.decode(bytes.subarray(from,to));
function field(bytes,at,start,length){
  const from=at+start;let end=from;
  while(end<from+length&&bytes[end]!==0)end++;
  return text(bytes,from,end);
}
const blank=(bytes,at)=>{for(let i=at;i<at+512;i++)if(bytes[i]!==0)return false;return true;};
const padded=size=>Math.ceil(size/512)*512;

// The header block at `at`: its entry's size, type and name, or null when the
// block is not a header (its checksum does not add up).
export function tarHeader(bytes,at){
  if(at<0||at+512>bytes.length)return null;
  let sum=0;for(let i=0;i<512;i++)sum+=i>=148&&i<156?32:bytes[at+i];
  if(sum!==parseInt(field(bytes,at,148,8).trim(),8))return null;
  const prefix=field(bytes,at,345,155);
  return {size:parseInt(field(bytes,at,124,12).trim()||'0',8),type:String.fromCharCode(bytes[at+156]||48),name:(prefix?prefix+'/':'')+field(bytes,at,0,100),ustar:field(bytes,at,257,5)==='ustar'};
}

// The regular files of an uncompressed tar file: name → bytes (views of
// `bytes`). Names come from the header, or from the pax or GNU record before
// it when the name is long or not ASCII, as Python's tarfile writes them.
export function tarEntries(bytes){
  const files=new Map();let next=null,ended=false;
  for(let at=0;at+512<=bytes.length;){
    if(blank(bytes,at)){ended=true;break;}
    const header=tarHeader(bytes,at);
    if(!header)throw Error('Not a tar file, or a damaged one (entry at byte '+at+').');
    const {size,type}=header,data=at+512;
    if(!Number.isSafeInteger(size)||data+size>bytes.length)throw Error('The tar file ends inside an entry (at byte '+at+').');
    const content=bytes.subarray(data,data+size);
    if(type==='x'){
      // pax records: "LENGTH key=value\n", LENGTH counting the whole record.
      for(let i=0;i<content.length;){
        const space=content.indexOf(32,i),length=Number(text(content,i,space));
        if(space<0||!Number.isInteger(length)||length<=0)throw Error('Unreadable pax record in the tar file (at byte '+at+').');
        const record=text(content,space+1,i+length-1),equals=record.indexOf('=');
        if(record.slice(0,equals)==='path')next=record.slice(equals+1);
        i+=length;
      }
    }else if(type==='L'){const zero=content.indexOf(0);next=text(content,0,zero<0?content.length:zero);}
    else{
      if(type==='0'||type==='7'){
        const name=next??header.name;
        if(files.has(name))throw Error('Duplicate entry in the tar file: '+name);
        files.set(name,content);
      }
      if(type!=='g')next=null;
    }
    at=data+padded(size);
  }
  if(!ended)throw Error('The tar file is cut short: its end mark is missing.');
  return files;
}

// One file out of a tar file whose entries are in name order (the order of
// their code units, which is how archive-sources.py writes ASCII names), read
// piece by piece: `read(from,to)` returns those bytes of the file, `total` is
// its length. Returns the file's bytes, or null when the archive has no such
// entry. The search halves the archive: at each step it reads `span` bytes
// from the middle and takes the first header it finds there, so a shard of
// seven megabytes costs about seven requests and half a megabyte. An archive with pax or
// GNU name records is refused (they are not needed for these names); the
// caller then reads the whole file with tarEntries.
export async function findTarEntry(read,total,name,{span=65536}={}){
  if(!Number.isSafeInteger(total)||total<1024||total%512)throw Error('Not a tar file, or a damaged one.');
  const regular=header=>{
    if(!header.ustar||!Number.isSafeInteger(header.size))throw Error('Not a tar file, or a damaged one.');
    if(header.type!=='0'&&header.type!=='7')throw Error('This tar file cannot be searched: it has entries of type '+header.type+'.');
    return header;
  };
  // `low` is where an entry begins; an entry that begins at or after `high`
  // has a later name than the one wanted. Every piece read is used as far as
  // it goes: the entries that follow the first header found in it are walked
  // too, which often ends the search there.
  let low=0,high=total;
  const walk=async(bytes,from,at,middle)=>{
    for(let first=true;at+512<=bytes.length;first=false){
      if(blank(bytes,at))return {done:null};
      const header=tarHeader(bytes,at);
      if(!header)throw Error('Not a tar file, or a damaged one (entry at byte '+(from+at)+').');
      regular(header);
      const data=at+512;
      if(header.name===name)return {done:data+header.size<=bytes.length?bytes.subarray(data,data+header.size):await read(from+data,from+data+header.size)};
      if(header.name>name){if(!first||middle===undefined)return {done:null};high=middle;return {};}
      low=from+data+padded(header.size);at=low-from;
    }
    return {};
  };
  while(high-low>span*2){
    const middle=Math.floor((low+(high-low)/2)/512)*512,before=low,limit=high;
    for(let from=middle;from<limit&&low===before&&high===limit;from+=span){
      const bytes=await read(from,Math.min(limit,from+span));
      let at=0;
      while(at+512<=bytes.length&&!tarHeader(bytes,at)?.ustar)at+=512;
      if(at+512>bytes.length)continue;
      const result=await walk(bytes,from,at,middle);
      if('done' in result)return result.done;
    }
    if(low===before&&high===limit)high=middle;
  }
  if(low>=high)return null;
  return (await walk(await read(low,high),low,0)).done??null;
}
