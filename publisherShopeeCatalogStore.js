// Backup privado do catálogo dos anúncios Shopee usado pelo Publisher.
// Supabase é o armazenamento definitivo; o JSON local é apenas cache do Render.
const TABLE='publisher_shopee_catalog_snapshots';
const SHOP_ID='852701218';
// Optional dedicated PostgreSQL backup. Never send the database URL to the browser.
function neonConfigured(){return Boolean(String(process.env.PUBLISHER_DATABASE_URL||'').trim());}
async function neonQuery(query,params=[]){
 const connection=String(process.env.PUBLISHER_DATABASE_URL||'').trim();
 let url;
 try{url=new URL(connection);}catch{throw Error('Backup permanente: conexão Neon inválida.');}
 if(!['postgresql:','postgres:'].includes(url.protocol)||!url.hostname.endsWith('.neon.tech'))
  throw Error('Backup permanente: servidor Neon inválido.');
 const r=await fetch('https://'+url.hostname+'/sql',{
  method:'POST',headers:{'Content-Type':'application/json','Neon-Connection-String':connection,'Neon-Raw-Text-Output':'true','Neon-Array-Mode':'false'},
  body:JSON.stringify({query,params}),signal:AbortSignal.timeout(20000)
 });
 if(!r.ok)throw Error('Falha ao acessar backup permanente Neon (HTTP '+r.status+').');
 const data=await r.json();
 if(!Array.isArray(data.rows))throw Error('Resposta inválida do backup permanente Neon.');
 return data.rows;
}

function configuration(){
 const base=String(process.env.SUPABASE_URL||'').trim().replace(/\/$/,'');
 const key=String(process.env.SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY||'').trim();
 if(!/^https:\/\/[a-z0-9.-]+$/i.test(base)||!key)
  throw Error('Backup permanente da Shopee indisponível: configure SUPABASE_URL e SUPABASE_SECRET_KEY no Render.');
 const headers={apikey:key,'Content-Type':'application/json',Accept:'application/json'};
 if(/^eyJ[A-Za-z0-9_-]*\./.test(key))headers.Authorization='Bearer '+key;
 return {base,headers};
}
export function validatePublisherCatalog(catalog,shopId=SHOP_ID){
 if(!catalog||typeof catalog!=='object'||!Array.isArray(catalog.products)||!catalog.products.length)
  throw Error('Catálogo vazio ou inválido. O backup anterior foi mantido.');
 if(String(catalog.shopId||'')!==String(shopId))
  throw Error('O catálogo não corresponde à loja Shopee deste Publisher.');
 const seen=new Set();
 for(const item of catalog.products){
  const id=String(item?.id||''),name=String(item?.name||'').trim();
  if(!/^\d+$/.test(id)||!name||seen.has(id))
   throw Error('Catálogo contém anúncio sem nome, ID inválido ou duplicado.');
  seen.add(id);
 }
 return catalog;
}
async function request(endpoint,options={}){
 const cfg=configuration();
 const res=await fetch(cfg.base+'/rest/v1/'+TABLE+endpoint,{
  method:options.method||'GET',
  headers:{...cfg.headers,...(options.prefer?{Prefer:options.prefer}:{})},
  ...(options.data?{body:JSON.stringify(options.data)}:{}),
  signal:AbortSignal.timeout(15000)
 });
 if(!res.ok)throw Error('Falha ao acessar backup permanente do catálogo (HTTP '+res.status+').');
 if(res.status===204)return [];
 const text=await res.text();
 return text?JSON.parse(text):[];
}
export async function readPublisherCatalog(shopId=SHOP_ID){
 const rows=neonConfigured()
  ?await neonQuery('select catalog::text as catalog, source, updated_at::text as updated_at from publisher.catalog_snapshots where shop_id=$1 limit 1',[String(shopId)])
  :await request('?shop_id=eq.'+encodeURIComponent(shopId)+'&select=catalog,source,updated_at&limit=1');
 const row=rows?.[0];if(!row)return null;
 const catalog=validatePublisherCatalog(typeof row.catalog==='string'?JSON.parse(row.catalog):row.catalog,shopId);
 return {catalog,source:row.source||'backup',updatedAt:row.updated_at||null};
}
export async function savePublisherCatalog(catalog,{shopId=SHOP_ID,source='shopee_excel'}={}){
 validatePublisherCatalog(catalog,shopId);
 const updatedAt=new Date().toISOString();
 // Em caso de falha, o banco não substitui a versão previamente confirmada.
 if(neonConfigured()){
  await neonQuery('insert into publisher.catalog_snapshots(shop_id,catalog,source,updated_at) values($1,$2::jsonb,$3,$4::timestamptz) on conflict(shop_id) do update set catalog=excluded.catalog,source=excluded.source,updated_at=excluded.updated_at',[String(shopId),JSON.stringify(catalog),source,updatedAt]);
 }else await request('?on_conflict=shop_id',{method:'POST',
  prefer:'resolution=merge-duplicates,return=minimal',
  data:[{shop_id:String(shopId),catalog,source,updated_at:updatedAt}]});
 return {saved:true,source,updatedAt};
}
export const PUBLISHER_SHOPEE_SHOP_ID=SHOP_ID;
