import * as XLSX from '@stackline/xlsx';
import {calculateShopeeSale,normalizeShopeePricingSettings} from './shopeePricing.js';
import {readDiscountPages,promotionMember,signDiscountPreview,verifyDiscountPreview} from './shopeeDiscountPublish.js';
const cents=v=>Math.round(Number(v)*100);
const ident=v=>{const s=String(v??'').trim();if(!/^\d{1,16}$/.test(s)||!Number.isSafeInteger(Number(s)))throw Error('ID inválido');return s;};
const str=v=>String(v??'').trim();
const money=v=>{const n=Number(v);if(!Number.isFinite(n)||n<=0||n>100000)throw Error('Preço/custo inválido');return cents(n)/100;};
const folded=v=>str(v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
function safeImage(value){
 try{const u=new URL(str(value));return u.protocol==='https:'&&!u.username&&!u.password?u.href.slice(0,1200):'';}catch{return '';}
}
export function bulkProductVisual(item,model=null,tierVariations=[]){
 const parent=safeImage(item?.image?.image_url_list?.[0]||item?.image?.image_url);
 let variant='';
 if(model){
  variant=safeImage(model.image?.image_url_list?.[0]||model.image?.image_url||model.image_url);
  if(!variant&&Array.isArray(model.tier_index)&&Array.isArray(tierVariations)){
   for(let i=0;i<model.tier_index.length;i++){
    const option=tierVariations[i]?.option_list?.[model.tier_index[i]];
    variant=safeImage(option?.image?.image_url||option?.image_url);
    if(variant)break;
   }
  }
 }
 return {title:str(item?.item_name).slice(0,220),imageUrl:variant||parent,imageSource:variant?'variation':parent?'listing':'none',liveStock:stock(model||item)};
}
export function readBulkDiscountFile(base64){
 if(typeof base64!=='string'||base64.length>2000000||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))throw Error('Excel inválido ou acima de 1,5 MB.');
 const buf=Buffer.from(base64,'base64');if(buf[0]!==80||buf[1]!==75)throw Error('Use um arquivo XLSX.');
 const book=XLSX.read(buf,{type:'buffer',sheetRows:102,bookVBA:false,bookProps:false});
 const sheet=name=>{const s=book.Sheets[name];if(!s)throw Error('Aba obrigatória ausente: '+name);return XLSX.utils.sheet_to_json(s,{raw:true,defval:''});};
 const rows=sheet('Importacao'),details=sheet('Analise');
 if(!rows.length||rows.length>100)throw Error('Importe de 1 a 100 registros.');
 const seen=new Set();
 return rows.map(r=>{
  const sku=str(r.sku),itemId=str(r.item_id)?ident(r.item_id):null,modelId=str(r.model_id)?ident(r.model_id):null,shopeeSku=str(r.sku_shopee)||sku;
  if(!sku||!shopeeSku||sku.length>120||shopeeSku.length>120)throw Error('SKU inválida.');
  const key=shopeeSku;if(seen.has(key))throw Error('SKU/modelo duplicado: '+key);seen.add(key);
  const d=details.filter(a=>str(a.SKU)===sku);if(d.length!==1)throw Error('Análise ausente ou duplicada: '+sku);
  const a=d[0],base=money(r.preco_atual),price=money(r.preco_promocional);
  if(price>=base)throw Error('Desconto inválido: '+sku);
  return {sku,itemId,modelId,shopeeSku,base,price,cost:money(a.Custo),supplierEan:str(a['EAN WeDrop']),shopeeEan:str(a['EAN Shopee']),reference:money(a['Preço referência']),status:str(r.status_validacao),analysisStatus:str(a.Status),marketNote:str(a['Observação mercado']).slice(0,300),minProfit: str(a['Lucro mínimo (R$)'])?money(a['Lucro mínimo (R$)']):0,title:str(a.Produto||a['Nome do produto']||r.titulo||r.produto).slice(0,220)};
 });
}
export function bulkPrice(row,settings){
 // Não confiar na margem do Excel. Usar as tarifas e despesas configuradas na conta,
 // mantendo pelo menos 5% de imposto e 5% de reserva para Ads.
 const config=normalizeShopeePricingSettings({...settings,discountPct:0,
  taxPct:Math.max(5,Number(settings.taxPct)||0),adsPct:Math.max(5,Number(settings.adsPct)||0)});
 const pct=100*(1-row.price/row.base),floor=pct>=39.99999?5:10;
 const calc=calculateShopeeSale(cents(row.price),config,cents(row.cost));
 return {pct,floor,profit:calc.profit,margin:calc.marginPct,checkout:calc.finalPrice,
  fees:{commission:calc.commission,fixedFee:calc.fixedFee,cpfExtra:calc.cpfExtra,tax:calc.tax,ads:calc.ads,flash:calc.flash,shipping:calc.shipping,packing:calc.packing,coupon:calc.couponDiscount}};
}
export function bulkMarketReview(row){const diff=(cents(row.price)-cents(row.reference))/100;return {required:diff>0||row.status==='PENDENTE: preço acima do mercado',reference:row.reference,diff,pct:100*diff/row.reference,note:row.marketNote||''};}
export function assertBulkCandidate(row,calc,{allowMarketReview=false}={}){
 if(row.analysisStatus!==row.status)throw Error('Status das duas abas diverge. Confira a planilha.');
 // Os estados do Excel são fotografias antigas, não substituem a API.
 // Somente avisos conhecidos e verificáveis automaticamente são reavaliados.
 const historical=new Set(['VALIDAR API: candidato','BLOQUEAR: EAN divergente','BLOQUEAR: estoque Shopee zero','BLOQUEAR: sem estoque nas duas bases','BLOQUEAR: EAN ausente; concorrente abaixo do piso','PENDENTE: preço acima do mercado']);
 if(!historical.has(row.status))throw Error('Pendência manual da planilha: '+row.status);
 if(!/^\d{8,14}$/.test(row.supplierEan))throw Error('EAN do fornecedor inválido.');
 if(bulkMarketReview(row).required&&!allowMarketReview)throw Error('Preço acima da referência de mercado.');
 // Preço de campanha importado mantém centavos exatos (ex.: 50% sobre R$449,90).
 // A margem financeira e o limite do mercado continuam obrigatórios.
 if(!(calc.profit>0&&calc.margin+0.000001>=calc.floor))throw Error('Margem abaixo do piso: '+calc.margin.toFixed(2)+'%.');
 // Piso em reais solicitado para os dois produtos desta campanha; não pode ser dispensado pela revisão comercial.
 const minProfit=Math.max(Number(row.minProfit)||0,['3686','3724'].includes(row.sku)?80:0);
 if(cents(calc.profit)<cents(minProfit))throw Error('Lucro líquido abaixo do mínimo de R$ '+minProfit.toFixed(2)+'.');
}
function stock(obj){
 const v=obj?.stock_info_v2?.summary_info;
 const n=v?.total_available_stock??obj?.stock_info_v2?.total_available_stock;
 if(n!==undefined&&n!==null&&n!==''&&Number.isFinite(Number(n)))return Number(n);
 const a=obj?.stock_info;if(Array.isArray(a)&&a.length&&a.every(x=>x.normal_stock!==undefined&&Number.isFinite(Number(x.normal_stock))))return a.reduce((s,x)=>s+Number(x.normal_stock),0);
 return null;
}
// A publicação de uma cor pode mudar somente a lista das outras cores e a
// operação add -> update. O preço do alvo e todas as condições aprovadas
// permanecem intocados. A nova requisição preserva os preços atuais dos irmãos.
export function canRefreshSiblingPreview(original,fresh){
 if(!original||!fresh||fresh.effectiveModelId==='0'||original.effectiveModelId!==fresh.effectiveModelId)return false;
 if(original.action!==fresh.action)return false;
 const {otherModels:oldModels,action:oldAction,...oldTarget}=original;
 const {otherModels:newModels,action:newAction,...newTarget}=fresh;
 return JSON.stringify(oldTarget)===JSON.stringify(newTarget);
}
export function discountWritePlan(fresh){
 const target={model_id:Number(fresh.effectiveModelId),model_promotion_price:fresh.row.price};
 const adding=fresh.action==='add';
 if(adding&&fresh.purchaseLimit===null)throw Error('Limite de compra da promoção não confirmado. Revalidar campanha.');
 const entry={item_id:Number(fresh.row.itemId),...(fresh.effectiveModelId==='0'?{item_promotion_price:fresh.row.price}:{model_list:adding?[target]:[...fresh.otherModels,target]}),...(adding?{purchase_limit:fresh.purchaseLimit}:{})};
 return {path:'/api/v2/discount/'+(adding?'add_discount_item':'update_discount_item'),entry};
}
export function bulkApiRejection(out){
 const errors=out?.response?.error_list;
 if(!Array.isArray(errors)||!errors.length)return null;
 const clean=v=>str(v).replace(/[\r\n\t]/g,' ').replace(/(?:access_token|partner_key|sign)\s*[=:]\s*[^\s&,]+/gi,'[redigido]').slice(0,180);
 const e=errors[0];return {code:clean(e.fail_error),message:clean(e.fail_message),requestId:clean(out.request_id),modelId:clean(e.model_id)};
}
export function bulkTransientReadError(e){return /timeout|timed out|aborterror|aborted|econnreset|etimedout|eai_again|fetch failed|network error|too many requests|rate limit|\b429\b|\b502\b|\b503\b|\b504\b/i.test([e?.name,e?.code,e?.message,e?.cause?.code,String(e)].join(' '));}
export async function bulkRetryRead(fn,{onRetry=()=>{},sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 for(let n=1;n<=3;n++){try{return await fn();}catch(e){if(n===3||!bulkTransientReadError(e))throw e;onRetry(n+1);await sleep(n*700);}}
}
export function manualStockEvidence(fact,row,now=Date.now()){
 const v=fact?.product_data?.bulkManualStock,checked=Date.parse(v?.checkedAt),catalog=Date.parse(fact?.imported_at);
 if(!v||v.source!=='operator_confirmation'||!Number.isInteger(v.quantity)||v.quantity<=0||!Number.isFinite(checked)||!Number.isFinite(catalog)||checked<catalog||checked>now||now-checked>=2*3600000||Date.parse(v.catalogAt)!==catalog||v.ean!==row.supplierEan||!Number.isFinite(Number(v.unitCost))||cents(v.unitCost)!==cents(row.cost)||!str(v.evidence))return null;
 return {quantity:v.quantity,checkedAt:v.checkedAt,catalogAt:v.catalogAt};
}
export function bulkFailureSolution(message,uncertain=false){
 const m=folded(message);
 if(/model_not_in_promotion/.test(m))return {code:'verify_campaign',text:'A variação ainda não integra a promoção. Conferir a campanha e usar a operação de inclusão, não atualização. Nunca excluir as cores já publicadas.'};
 if(/model_in_promotion|item_in_promotion|item_in_other_promotion/.test(m))return {code:'verify_campaign',text:'Conferir se a variação já está nesta ou em outra promoção e resolver o conflito sem apagar descontos existentes.'};
 if(uncertain)return {code:'verify_campaign',text:'Consultar a campanha novamente antes de reenviar. Não repetir automaticamente.'};
 if(bulkTransientReadError(message))return {code:'retry_read',text:'Consulta temporariamente indisponível. O sistema tentou novamente automaticamente. Revalidar somente este SKU, sem refazer os demais nem alterar preços.'};
 if(/vinculos candidatos/.test(m))return {code:'revalidate',text:'A consulta à Shopee falhou em um ou mais anúncios candidatos. Revalidar a leitura do SKU; nenhuma publicação foi enviada.'};
 if(/previa mudou|previa expirada|autorizacao invalida|alteracao ja em curso/.test(m))return {code:'revalidate',text:'Revalidar com os dados atuais e executar somente os SKUs ainda pendentes. Os descontos já confirmados não serão reenviados.'};
 if(/catalogo wedrop antigo|custo ou vinculo|vinculo wedrop|ean wedrop mudou/.test(m))return {code:'supplier',text:'Selecione o catálogo original recente da WeDrop no painel acima e clique Atualizar catálogo e validar. O sistema importa a fonte, confere os SKUs e revalida o lote sem publicar.'};
 if(/^wedrop:/.test(m))return {code:'supplier_stock',text:'Se a WeDrop mostrar disponibilidade diferente do catálogo, confirme manualmente a quantidade e o custo atuais. A confirmação vence em 2 horas e não modifica o estoque Shopee.'};
 if(/estoque|wedrop:/.test(m))return {code:'stock',text:'Conferir a disponibilidade real no fornecedor e na Shopee. Sincronizar apenas quantidade comprovada; revalidar quando houver estoque.'};
 if(/ean|sku duplicado|sku nao localizado|modelo|anuncio\/sku/.test(m))return {code:'identity',text:'Conferir SKU, EAN, modelo e variação no cadastro. Corrigir somente após identificar o produto exato e revalidar.'};
 if(/margem|lucro liquido/.test(m))return {code:'price',text:'Recalcular o preço promocional para respeitar a margem e o lucro mínimo. Importar o preço corrigido; não reduzir a proteção.'};
 if(/preco original mudou/.test(m))return {code:'original_price',text:'Atualizar o preço original na planilha com o valor atual da Shopee e recalcular o desconto sem elevar artificialmente o preço cheio.'};
 if(/revisao comercial|preco acima/.test(m))return {code:'market',text:'Conferir a referência de mercado e autorizar individualmente, se desejado.'};
 if(/promocao invalida|encerrada/.test(m))return {code:'campaign',text:'Selecionar uma campanha ativa ou agendada e revalidar.'};
 return {code:'review',text:'Conferir a mensagem da API e revalidar antes de tentar novamente. Nenhum bloqueio técnico será ignorado.'};
}
export function registerBulkDiscountRoutes(app,deps){
 const {mustLogin,requireWeDropAdmin,verifiedSameOrigin,getValidAuth,callShopeeShopApi,shopeeLiveEditableItem,shopeePricingPreferences,shopeePricingSupplierCost,readWeDropProduct,secret,findExactCatalogSku,findLiveShopeeSku,refreshSupplierCatalog,saveWeDropManualStock}=deps;
 const locks=deps.locks||new Set();
 // Progresso por sessão, somente metadados de execução; sem tokens ou dados de autorização.
 const progress=new Map();
 const progressKey=req=>{
  const id=str(req.body?.progressId);return req.sessionID&&/^[a-zA-Z0-9_-]{16,80}$/.test(id)?req.sessionID+':'+id:null;
 };
 function startProgress(req,kind){
  const key=progressKey(req);if(!key)return ()=>{};
  const now=Date.now();
  for(const [k,v] of progress)if(now-v.updatedAt>30*60*1000)progress.delete(k);
  if(progress.size>=200&&!progress.has(key))return ()=>{};
  return data=>progress.set(key,{kind,...progress.get(key),...data,updatedAt:Date.now()});
 }
 app.post('/api/shopee/bulk-discounts/progress',mustLogin,requireWeDropAdmin,(req,res)=>{
  if(!origin(req,res))return;
  const key=progressKey(req),value=key&&progress.get(key);
  res.json({ok:true,progress:value||null});
 });
 function origin(req,res){res.setHeader('Cache-Control','no-store');if(!verifiedSameOrigin(req)){res.status(403).json({error:'Origem não autorizada.'});return false;}return true;}
 app.post('/api/shopee/bulk-discounts/confirm-stock',mustLogin,requireWeDropAdmin,async(req,res)=>{
  if(!origin(req,res))return;
  try{
   if(!saveWeDropManualStock)throw Error('Confirmação manual indisponível.');
   const b=req.body||{},quantity=b.quantity,unitCost=b.unitCost,evidence=str(b.evidence);
   if(b.confirm!==true||!Number.isInteger(quantity)||quantity<1||quantity>100000||typeof unitCost!=='number'||!Number.isFinite(unitCost)||unitCost<=0||evidence.length<10||evidence.length>500)throw Error('Informe quantidade, custo e evidência da consulta atual WeDrop.');
   const source=readBulkDiscountFile(b.xlsx).find(r=>r.sku===b.sku);
   if(!source)throw Error('SKU não consta na planilha.');
   const ctx=await getValidAuth(req),{row}=await resolve(ctx,source);
   const fact=await readWeDropProduct(ctx.auth.shopId,{sku:row.shopeeSku,itemId:row.itemId,modelId:row.modelId});
   if(!fact||str(fact.supplier_sku)!==row.sku||fact.product_data?.conflict||str(fact.product_data?.ean)!==row.supplierEan||!Number.isFinite(Date.parse(fact.imported_at))||Date.now()-Date.parse(fact.imported_at)>48*3600000)throw Error('Identidade ou catálogo WeDrop não confirmado.');
   const supplier=await shopeePricingSupplierCost(ctx.auth.shopId,{sku:row.shopeeSku,itemId:row.itemId,modelId:row.modelId});
   if(str(supplier.supplierSku)!==row.sku||cents(supplier.unitCost)!==cents(row.cost)||cents(unitCost)!==cents(row.cost))throw Error('Custo mudou: recalcule a planilha.');
   const checkedAt=new Date().toISOString();
   await saveWeDropManualStock(ctx.auth.shopId,fact,{quantity,unitCost:row.cost,ean:row.supplierEan,checkedAt,catalogAt:fact.imported_at,evidence,source:'operator_confirmation'});
   res.json({ok:true,quantity,checkedAt,expiresAt:new Date(Date.parse(checkedAt)+2*3600000).toISOString()});
  }catch(e){res.status(400).json({ok:false,error:String(e.message||e).slice(0,350)});}
 });
 async function readRetry(fn,report=()=>{},stage='consulta'){return bulkRetryRead(fn,{onRetry:n=>report({stage:'Falha temporária em '+stage+'; nova tentativa '+n+'/3'})});}
 function readCampaign(ctx,discountId,report){return readDiscountPages((cfg,args)=>readRetry(()=>callShopeeShopApi(cfg,args),report,'leitura da campanha'),{...ctx,discountId});}
 async function resolve(ctx,row){
  const {cfg,auth}=ctx,sku=row.shopeeSku;
  const candidates=new Set();let cacheError=null;
  try{for(const x of await findExactCatalogSku(auth.shopId,sku))candidates.add(ident(x.itemId));}catch(e){cacheError=e;}
  if(row.itemId)candidates.add(ident(row.itemId));
  const found=new Map(),checked=new Set();let unread=false;
  async function verify(ids){for(const id of ids){if(checked.has(id))continue;checked.add(id);
   let live;try{live=await readRetry(()=>shopeeLiveEditableItem(cfg,auth,id));}catch(e){unread=true;console.warn('[bulk-discount-read]',JSON.stringify({sku,itemId:id,stage:'item',errorType:e.name||'Error'}));continue;}
   if(str(live.item_status).toUpperCase()!=='NORMAL')continue;
   if(live.has_model===false&&str(live.item_sku)===sku)found.set(id+':0',{itemId:id,modelId:'0',shopeeSku:sku,variation:'',...bulkProductVisual(live)});
   if(live.has_model===true){try{const reply=await readRetry(async()=>{const r=await callShopeeShopApi(cfg,{path:'/api/v2/product/get_model_list',accessToken:auth.accessToken,shopId:auth.shopId,query:{item_id:Number(id)}});if(!Array.isArray(r.response?.model))throw Error('Modelos não retornados');return r;});
    const models=reply.response.model;
    for(const m of models){if(str(m.model_sku)===sku||(!str(m.model_sku)&&models.length===1&&str(live.item_sku)===sku)){
     const modelId=ident(m.model_id);found.set(id+':'+modelId,{itemId:id,modelId,shopeeSku:sku,variation:str(m.model_name),...bulkProductVisual(live,m,reply.response?.tier_variation||live.tier_variation)});
    }}
   }catch(e){unread=true;console.warn('[bulk-discount-read]',JSON.stringify({sku,itemId:id,stage:'models',errorType:e.name||'Error'}));}}
  }}
  await verify(candidates);
  if(!found.size||cacheError){const lookup=await findLiveShopeeSku(cfg,auth,callShopeeShopApi,sku,{maxPages:12,maxModels:80});await verify((lookup.matches||[]).map(x=>ident(x.itemId)));}
  if(found.size!==1||unread)throw Error(found.size>1?'SKU duplicado em anúncios/variações ativos; conferir cadastro.':unread?'Não foi possível confirmar todos os vínculos candidatos.':'SKU não localizado com segurança na Shopee; sincronize o catálogo e as variações.');
  const {title,imageUrl,imageSource,liveStock,...identity}=found.values().next().value;
  return {row:{...row,...identity},display:{title:title||row.title,imageUrl,imageSource,liveStock,listingUrl:'https://shopee.com.br/product/'+ident(auth.shopId)+'/'+identity.itemId}};
 }
 async function inspectWithRefresh(ctx,row,discountId,report,refreshState){
  try{return await inspect(ctx,row,discountId,report);}catch(e){
   if(e.code!=='WEDROP_STALE'||!refreshSupplierCatalog)throw e;
   if(!refreshState.attempted){refreshState.attempted=true;report({stage:'Catálogo antigo: consultando feed autorizado WeDrop'});try{refreshState.result=await refreshSupplierCatalog(ctx.auth.shopId);}catch{refreshState.result={refreshed:false,reason:'Falha na sincronização autorizada.'};}}
   if(refreshState.result?.refreshed===true){report({stage:'Catálogo WeDrop sincronizado; revalidando SKU'});try{return await inspect(ctx,row,discountId,report);}catch(next){if(next.code!=='WEDROP_STALE')throw next;}}
   throw Error('Catálogo WeDrop antigo: '+(refreshState.result?.reason||'O feed não atualizou este SKU.')+' Importe o catálogo original atualizado no painel acima.');
  }
 }
 async function inspect(ctx,row,discountId,report=()=>{}){
  report({stage:'Conferindo custo, estoque e margem WeDrop'});
  const {cfg,auth}=ctx,settings=await readRetry(()=>shopeePricingPreferences(auth.shopId),report,'tarifas');
  const calc=bulkPrice(row,settings);
  const fact=await readRetry(()=>readWeDropProduct(auth.shopId,{sku:row.shopeeSku,itemId:row.itemId,modelId:row.modelId}),report,'catálogo WeDrop');
  if(!fact||!Number.isFinite(Date.parse(fact.imported_at))||Date.now()-Date.parse(fact.imported_at)>48*3600000||Date.parse(fact.imported_at)>Date.now()+60000){const e=Error('Catálogo WeDrop antigo ou SKU sem fonte recente: sincronize antes de publicar.');e.code='WEDROP_STALE';throw e;}
  if(str(fact.supplier_sku)!==row.sku||fact.product_data?.conflict)throw Error('Vínculo WeDrop não confirmado no catálogo sincronizado.');
  if(str(fact.product_data?.ean)!==row.supplierEan)throw Error('EAN WeDrop mudou. Confira a identidade do produto.');
  const manualStock=folded(fact.product_data?.rawAvailability)==='disponivel'?null:manualStockEvidence(fact,row);
  if(folded(fact.product_data?.rawAvailability)!=='disponivel'&&!manualStock)throw Error('WeDrop: '+(str(fact.product_data?.rawAvailability)||'disponibilidade não confirmada')+'.');
  const supplier=await readRetry(()=>shopeePricingSupplierCost(auth.shopId,{sku:row.shopeeSku,itemId:row.itemId,modelId:row.modelId}),report,'custo WeDrop');
  if(str(supplier.supplierSku)!==row.sku||cents(supplier.unitCost)!==cents(row.cost))throw Error('Custo ou vínculo WeDrop mudou. Refaça a planilha.');
  report({stage:'Conferindo preço, EAN e estoque na Shopee'});
  const live=await readRetry(()=>shopeeLiveEditableItem(cfg,auth,row.itemId));
  if(str(live.item_status).toUpperCase()!=='NORMAL')throw Error('Anúncio não está ativo.');
  let target=live,models=[],effectiveModelId='0';
  if(live.has_model===true){
   const reply=await readRetry(async()=>{const r=await callShopeeShopApi(cfg,{path:'/api/v2/product/get_model_list',accessToken:auth.accessToken,shopId:auth.shopId,query:{item_id:Number(row.itemId)}});if(!Array.isArray(r.response?.model))throw Error('Modelos não retornados');return r;});
   models=reply.response.model;
   target=models.find(m=>str(m.model_id)===row.modelId&&(str(m.model_sku)===row.shopeeSku||(!str(m.model_sku)&&models.length===1&&str(live.item_sku)===row.shopeeSku)));
   if(!target)throw Error('Modelo/SKU não confirmado na Shopee.');
   // Cada modelo recebe somente seu preço; nunca propagar ao anúncio-pai.
   effectiveModelId=row.modelId;
  }else if(live.has_model!==false||str(live.item_sku)!==row.shopeeSku)throw Error('Anúncio/SKU não confirmado.');
  // Exportação da Shopee traz ID do modelo padrão até para anúncio sem variações.
  // Se a API confirma has_model=false, o item_id e item_sku determinam o alvo;
  // a API de desconto exige item_promotion_price, não model_list.
  if(stock(target)===null||stock(target)<=0)throw Error(stock(target)===0?'Estoque atual Shopee: zero. Sincronize somente se houver estoque real.':'Estoque Shopee não confirmado pela API.');
  if(manualStock&&stock(target)>manualStock.quantity)throw Error('Estoque Shopee superior à quantidade confirmada na WeDrop. Confira os saldos; nenhum estoque será alterado automaticamente.');
  const liveEan=str(target.gtin_code||target.ean||target.gtin||(models.length<=1?(live.gtin_code||live.ean||live.gtin):''));
  if(liveEan&&liveEan!==row.supplierEan)throw Error('EAN atual Shopee '+liveEan+' diverge do WeDrop '+row.supplierEan+'. Revise o cadastro.');
  if(!liveEan&&row.shopeeEan!==row.supplierEan)throw Error('EAN Shopee '+(row.shopeeEan||'ausente')+' diverge do WeDrop '+row.supplierEan+'; API não confirmou correção.');
  const identityEan=liveEan||row.shopeeEan;
  const priceInfo=target.price_info?.[0]||{};
  if(priceInfo.currency&&str(priceInfo.currency).toUpperCase()!=='BRL')throw Error('Moeda não é BRL.');
  assertBulkCandidate(row,calc,{allowMarketReview:true});
  const original=money(priceInfo.original_price??target.original_price);
  if(cents(original)!==cents(row.base))throw Error('Preço original mudou. Recalcule desconto sem alterar o preço cheio.');
  report({stage:'Consultando itens e variações da campanha'});
  const {record,pages}=await readCampaign({cfg,auth},discountId,report);
  if(!['ongoing','upcoming'].includes(folded(record.status))||Number(record.end_time)<=Date.now()/1000)throw Error('Promoção inválida ou encerrada.');
  const existing=promotionMember(pages,row.itemId);
  let otherModels=[];
  if(existing&&effectiveModelId!=='0'){
   if(!Array.isArray(existing.model_list)||!existing.model_list.length)throw Error('Não foi possível confirmar os modelos já em promoção.');
   const seen=new Set();for(const m of existing.model_list){const id=ident(m.model_id);if(seen.has(id)||!models.some(x=>str(x.model_id)===id))throw Error('Modelo promocional divergente.');seen.add(id);if(id!==effectiveModelId)otherModels.push({model_id:Number(id),model_promotion_price:money(m.model_promotion_price)});}
   otherModels.sort((a,b)=>a.model_id-b.model_id);
   // Inclui o modelo selecionado na lista de modelos da promoção, preservando os existentes. A Shopee pode recusar o envio; nunca excluir uma promoção para forçar a inclusão.
  }
  const existingPrice=existing?(effectiveModelId==='0'?Number(existing.item_promotion_price):Number(existing.model_list?.find(m=>str(m.model_id)===effectiveModelId)?.model_promotion_price)):null;
  const present=!!existing&&(effectiveModelId==='0'||existing.model_list.some(m=>str(m.model_id)===effectiveModelId));
  if(present&&(!Number.isFinite(existingPrice)||existingPrice<=0))throw Error('Preço atual da variação na promoção não confirmado.');
  const action=!present?'add':cents(existingPrice)===cents(row.price)?'already':'update';
  const purchaseLimit=!existing?0:existing.purchase_limit!==undefined&&existing.purchase_limit!==null&&existing.purchase_limit!==''&&Number.isInteger(Number(existing.purchase_limit))&&Number(existing.purchase_limit)>=0?Number(existing.purchase_limit):null;
  return {kind:'bulk_discount_v1',shopId:str(auth.shopId),row,discountId,calc,marketReview:bulkMarketReview(row),manualStock,action,effectiveModelId,identityEan,otherModels,purchaseLimit,existingPrice:Number.isFinite(existingPrice)?existingPrice:null,original,stock:stock(target),promotionEnd:Number(record.end_time),promotionName:str(record.discount_name)};
 }
 app.post('/api/shopee/bulk-discounts/campaigns',mustLogin,requireWeDropAdmin,async(req,res)=>{
  if(!origin(req,res))return;
  try{const {cfg,auth}=await getValidAuth(req),campaigns=new Map();const warnings=[];
   for(const status of ['ongoing','upcoming']){try{for(let page=1;page<=4;page++){
    const reply=await callShopeeShopApi(cfg,{path:'/api/v2/discount/get_discount_list',method:'POST',accessToken:auth.accessToken,shopId:auth.shopId,body:{discount_status:status,page_no:String(page),page_size:'100'}});
    const data=reply.response;if(!Array.isArray(data?.discount_list)||typeof data.more!=='boolean')throw Error('Lista não confirmada pela Shopee.');
    for(const c of data.discount_list){const id=ident(c.discount_id);campaigns.set(id,{id,name:str(c.discount_name)||'Minha Promoção',status});}if(!data.more)break;if(page===4)warnings.push('Lista parcial de campanhas '+status);
   }}catch(e){warnings.push(String(e.message||e).slice(0,160));}}
   if(!campaigns.size&&warnings.length)throw Error(warnings.join(' | '));res.json({ok:true,campaigns:[...campaigns.values()],warnings});
  }catch(e){res.status(400).json({error:String(e.message||e).slice(0,350)});}
 });
 app.post('/api/shopee/bulk-discounts/preview',mustLogin,requireWeDropAdmin,async(req,res)=>{
  if(!origin(req,res))return;
  const report=startProgress(req,'preview');report({stage:'Lendo planilha',done:0,total:null,finished:false});
  try{
   const discountId=ident(req.body.discountId),allRows=readBulkDiscountFile(req.body.xlsx),ctx=await getValidAuth(req),results=[],refreshState={attempted:false,result:null};
   const wanted=req.body.skus;
   if(wanted!==undefined&&(!Array.isArray(wanted)||!wanted.length||wanted.length>25||wanted.some(s=>typeof s!=='string'||!allRows.some(r=>r.sku===s))))throw Error('Seleção de SKUs inválida.');
   const rows=wanted===undefined?allRows:allRows.filter(r=>wanted.includes(r.sku));
   if(rows.length>25)throw Error('Use lotes de até 25 SKUs por conferência.');
   report({total:rows.length,done:0,stage:'Iniciando validação'});
   for(const source of rows){report({sku:source.sku,stage:'Localizando anúncio e variação',done:results.length});let row=source,display={title:source.title||'',imageUrl:'',imageSource:'none',liveStock:null},calc=null;try{
    calc=bulkPrice(row,await readRetry(()=>shopeePricingPreferences(ctx.auth.shopId),report,'tarifas'));
    const resolved=await resolve(ctx,source);row=resolved.row;display=resolved.display;
    const snapshot=await inspectWithRefresh(ctx,row,discountId,report,refreshState);
    results.push({row,display,calc:snapshot.calc,ready:true,marketReview:snapshot.marketReview,manualStock:snapshot.manualStock,action:snapshot.action,promotion:snapshot.promotionName,token:signDiscountPreview(snapshot,secret())});
   }catch(e){results.push({row,display,calc,ready:false,marketReview:bulkMarketReview(row),solution:bulkFailureSolution(e.message||e),error:String(e.message||e).slice(0,350)});}
    report({done:results.length,approved:results.filter(x=>x.ready&&(!x.marketReview?.required||x.action==='already')).length,review:results.filter(x=>x.ready&&x.marketReview?.required&&x.action!=='already').length,blocked:results.filter(x=>!x.ready).length});}
   report({stage:'Validação concluída; nenhum desconto enviado',finished:true,sku:null});res.json({ok:true,results,supplierSync:refreshState.result});
  }catch(e){report({stage:'Validação interrompida',finished:true,failed:true});res.status(400).json({error:String(e.message||e).slice(0,350)});}
 });
 app.post('/api/shopee/bulk-discounts/execute',mustLogin,requireWeDropAdmin,async(req,res)=>{
  if(!origin(req,res))return;
  if(req.body.confirm!==true||req.body.feesConfirmed!==true||req.body.marketConfirmed!==true)return res.status(400).json({error:'Confirme tarifas, pesquisa, preço e publicação.'});
  const report=startProgress(req,'execute');report({stage:'Validando autorização da publicação',done:0,total:1,finished:false});
  let lock,acquired=false,attempted=false;
  try{
   const ctx=await getValidAuth(req),approved=verifyDiscountPreview(req.body.token,secret(),ctx.auth.shopId);
   if(approved.kind!=='bulk_discount_v1')throw Error('Autorização inválida.');
   lock=[approved.shopId,approved.row.itemId,approved.discountId].join(':');if(locks.has(lock))throw Error('Alteração já em curso.');locks.add(lock);acquired=true;
   report({sku:approved.row.sku,stage:'Revalidando anúncio e variação'});
   const resolved=await resolve(ctx,approved.row);
   const fresh=await inspectWithRefresh(ctx,resolved.row,approved.discountId,report,{attempted:false,result:null});
   const {expiresAt,nonce,...original}=approved;
   const changed=JSON.stringify(fresh)!==JSON.stringify(original);
   if(changed&&!canRefreshSiblingPreview(original,fresh))throw Error('Prévia mudou. Preço, estoque, custo, campanha ou condições do alvo precisam de nova validação.');
   if(changed)report({stage:'Variações da campanha atualizadas automaticamente; preservando os descontos já existentes'});
   if(fresh.action!=='already'&&fresh.marketReview.required&&req.body.marketOverride!==true)throw Error('Revisão comercial: autorize explicitamente o preço acima da referência para este SKU.');
   if(fresh.action==='already'){report({stage:'Desconto já confirmado na campanha',done:1,finished:true,verified:true});return res.json({ok:true,verified:true,status:'already'});}
   const r=fresh.row,{path,entry}=discountWritePlan(fresh);
   if(fresh.marketReview.required)console.info('[bulk-discount-market-override]',JSON.stringify({at:new Date().toISOString(),shopId:fresh.shopId,sku:r.sku,itemId:r.itemId,modelId:r.modelId,discountId:fresh.discountId,price:r.price,reference:fresh.marketReview.reference,diff:fresh.marketReview.diff,profit:fresh.calc.profit}));
   attempted=true;report({stage:'Enviando desconto à Shopee'});
   const out=await callShopeeShopApi(ctx.cfg,{path,method:'POST',accessToken:ctx.auth.accessToken,shopId:ctx.auth.shopId,body:{discount_id:Number(fresh.discountId),item_list:[entry]}});
   const rejection=bulkApiRejection(out);
   if(rejection){console.warn('[bulk-discount-api-rejection]',JSON.stringify({sku:r.sku,itemId:r.itemId,modelId:r.modelId,discountId:fresh.discountId,action:fresh.action,...rejection}));throw Error('Shopee recusou: '+[rejection.code,rejection.message,rejection.requestId?'request_id '+rejection.requestId:''].filter(Boolean).join(' | '));}
   report({stage:'Conferindo preço gravado na campanha Shopee'});
   const check=await readCampaign(ctx,fresh.discountId,report);
   const member=promotionMember(check.pages,r.itemId);
   const actual=fresh.effectiveModelId==='0'?member?.item_promotion_price:member?.model_list?.find(m=>str(m.model_id)===fresh.effectiveModelId)?.model_promotion_price;
   if(!Number.isFinite(Number(actual))||cents(actual)!==cents(r.price))throw Error('Leitura posterior ainda não confirmou o preço.');
   if(fresh.effectiveModelId!=='0'){const expected=[...fresh.otherModels,{model_id:Number(fresh.effectiveModelId),model_promotion_price:r.price}];const observed=member?.model_list||[];if(observed.length!==expected.length||!expected.every(m=>observed.some(o=>str(o.model_id)===str(m.model_id)&&cents(o.model_promotion_price)===cents(m.model_promotion_price))))throw Error('Leitura posterior não confirmou a preservação das demais variações.');}
   report({stage:'Desconto confirmado pela Shopee',done:1,finished:true,verified:true});res.json({ok:true,verified:true,status:'verified',sku:r.sku,price:r.price,autoResolved:changed});
  }catch(e){report({stage:attempted?'Envio sem confirmação; conferir campanha':'Bloqueado antes do envio',done:1,finished:true,failed:true,uncertain:attempted});res.status(attempted?409:400).json({ok:false,uncertain:attempted,solution:bulkFailureSolution(e.message||e,attempted),error:String(e.message||e).slice(0,350)+(attempted?' Confira a campanha antes de repetir.':' Nenhum envio realizado.')});}
  finally{if(acquired)locks.delete(lock);}
 });
}
