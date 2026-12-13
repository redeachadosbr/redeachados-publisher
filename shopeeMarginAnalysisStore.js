// Durable read-only analysis snapshots, isolated by authenticated shop and campaign.
const TABLE='shopee_margin_analysis_checkpoints';
const id=v=>{const s=String(v??'');if(!/^\d+$/.test(s)||!Number.isSafeInteger(Number(s))||Number(s)<1)throw Error('Identificador inválido.');return s;};
function config(){
 const url=String(process.env.SUPABASE_URL||'').replace(/\/$/,'');
 const key=String(process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY||'');
 if(!url||!key)throw Error('Banco de análises Shopee indisponível.');
 const headers={apikey:key,Accept:'application/json','Content-Type':'application/json'};
 if(/^eyJ[A-Za-z0-9_-]*\./.test(key))headers.Authorization='Bearer '+key;
 return {url,headers};
}
async function request(query,method='GET',body){
 const {url,headers}=config();
 if(method==='POST')headers.Prefer='resolution=merge-duplicates,return=minimal';
 if(method==='PATCH')headers.Prefer='return=minimal';
 const r=await fetch(url+'/rest/v1/'+TABLE+query,{method,headers,...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('Banco de análises Shopee retornou HTTP '+r.status+'.');
 return method==='GET'?await r.json():null;
}
const where=(shop,discount)=>'?shop_id=eq.'+id(shop)+'&discount_id=eq.'+id(discount);
export async function saveMarginCheckpoint(shop,discount,report){
 const {rows,...meta}=report;
 const clean={...meta,rows:(rows||[]).map(({tokens,...row})=>row)};
 await request('?on_conflict=shop_id,discount_id,item_id','POST',[{shop_id:Number(id(shop)),discount_id:Number(id(discount)),item_id:Number(id(report.itemId)),report:clean,analyzed_at:new Date().toISOString(),invalidated:false}]);
}
export async function invalidateMarginCheckpoint(shop,discount,item){
 await request(where(shop,discount)+'&item_id=eq.'+id(item),'PATCH',{invalidated:true});
}
export async function listMarginCheckpoints(shop,discount){
 const records=[];
 for(let offset=0;;offset+=100){
  const page=await request(where(shop,discount)+'&select=item_id,report,analyzed_at,invalidated&order=item_id.asc&limit=100&offset='+offset);
  records.push(...page);if(page.length<100)return records;
  if(offset>=9900)throw Error('Limite de histórico excedido; nenhuma análise descartada.');
 }
}
function stableJson(value){return JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);}
export function checkpointUsable(record,settings,now=Date.now()){
 const r=record?.report,at=Date.parse(record?.analyzed_at);
 if(record?.invalidated||!r||!Array.isArray(r.rows)||!Number.isFinite(at)||at>now||now-at>24*3600000||!(Number(r.end)>now/1000))return false;
 if(!r.settings||stableJson(r.settings)!==stableJson(settings))return false;
 return r.rows.every(row=>{
  if(row.status==='blocked'&&/timeout|aborted|error_server|try late|fetch failed|ECONNRESET|HTTP (429|502|503|504)|desatualizad/i.test(String(row.reason)))return false;
  return ['costAt','sourceAt'].every(k=>!row[k]||(Number.isFinite(Date.parse(row[k]))&&now-Date.parse(row[k])<=48*3600000&&Date.parse(row[k])<=now+60000));
 });
}
