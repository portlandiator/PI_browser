export function savedReading(store){
  try{
    const saved=JSON.parse((store??localStorage).getItem('pi-reading')||'{}');
    if(saved&&typeof saved==='object'&&!Array.isArray(saved))return saved;
  }catch{}
  return {};
}
export function saveReading(changes,store){
  try{(store??localStorage).setItem('pi-reading',JSON.stringify({...savedReading(store),...changes}));}catch{}
}
