import {createHash} from 'node:crypto';
import {saveMarginCheckpoint,listMarginCheckpoints,invalidateMarginCheckpoint,checkpointUsable} from './shopeeMarginAnalysisStore.js';
import {calculateShopeeSale,normalizeShopeePricingSettings} from './shopeePricing.js';
import {readDiscountPages,promotionMember,signDiscountPreview,verifyDiscountPreview} from './shopeeDiscountPublish.js';

const ROOT='/api/shopee/margin-protection', FLOOR=8, RESERVE=5;
const str=x=>String(x??'').trim();
const cents=x=>Math.round(Number(x)*100);
const safeId=(x,zero=false)=>{const s=str(x);if(!/^\d+$/.test(s)||!Number.isSafeInteger(Number(s))||Number(s)<(zero?0:1))throw Error('ID inválido.');return String(Number(s));};
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const cleanError=e=>str(e?.message||e).replace(/(?:access_token|partner_key|sign)\s*[=:]\s*[^\s&,]+/gi,'[redigido]').slice(0,300);
const fresh=x=>Number.isFinite(Date.parse(x))&&Date.parse(x)<=Date.now()+60000&&Date.now()-Date.parse(x)<=48*3600000;
export async function retryProtectionRead(fn){
 for(let i=0;;i++){
  try{return await fn();}catch(e){
   if(i>=2||!/timeout|aborted|error_server|try later|try late|fetch failed|HTTP (429|502|503|504)|ECONNRESET/i.test(str(e?.message||e)))throw e;
   await new Promise(resolve=>setTimeout(resolve,1000*(2**i)));
  }
 }
}
function stock(x){
 const n=x?.stock_info_v2?.summary_info?.total_available_stock??x?.stock_info_v2?.total_available_stock;
 if(n!==undefined&&n!==null&&n!==''&&Number.isFinite(Number(n))&&Number(n)>=0)return Number(n);
 const a=x?.stock_info;if(Array.isArray(a)&&a.length&&a.every(s=>s.normal_stock!==undefined&&Number.isFinite(Number(s.normal_stock))&&Number(s.normal_stock)>=0))return a.reduce((sum,s)=>sum+Number(s.normal_stock),0);
 return null;
}
export function protectionFinancial(priceCents,costCents,settings){
 const f=calculateShopeeSale(priceCents,{...settings,discountPct:0},costCents);
 const reserveCents=Math.ceil(f.saleCents*RESERVE/100);
 const profitCents=cents(f.profit)-reserveCents;
 return {profit:profitCents/100,margin:f.saleCents>0?profitCents*100/f.saleCents:null,checkout:f.finalPrice,reserve:reserveCents/100};
}
export function protectionDecision({original,current,cost,settings}){
 const base=cents(original),old=cents(current),costCents=cents(cost);
 if(![base,old,costCents].every(Number.isSafeInteger)||costCents<=0||old<=0||base<=old)throw Error('Preço original, promocional ou custo inválido.');
 const before=protectionFinancial(old,costCents,settings);
 const atBase=protectionFinancial(base,costCents,settings);
 if(before.margin>=FLOOR)return {status:'maintain',before,atBase,proposed:current,after:before};
 // Fee bands can make the margin non-monotonic. Scan cents in ascending order.
 // Large price ranges require manual review instead of a costly unbounded loop.
 if(base-old>200000)return {status:'manual_range',before,atBase};
 for(let p=old+1;p<base;p++){
  const after=protectionFinancial(p,costCents,settings);
  if(after.margin>=FLOOR)return {status:'correct',before,atBase,proposed:p/100,after};
 }
 return {status:atBase.margin>=FLOOR?'remove_only':'base_insufficient',before,atBase};
}
function prices(member,hasModels){
 if(!member)return [];
 const list=hasModels?member.model_list:[{model_id:0,model_promotion_price:member.item_promotion_price}];
 if(!Array.isArray(list)||!list.length)throw Error('Modelos da promoção não confirmados.');
 const seen=new Set();
 return list.map(m=>{
  const modelId=safeId(m.model_id,!hasModels),price=cents(m.model_promotion_price);
  if(seen.has(modelId)||!Number.isSafeInteger(price)||price<=0)throw Error('Variações promocionais ambíguas.');
  seen.add(modelId);return {modelId,price:price/100};
 }).sort((a,b)=>Number(a.modelId)-Number(b.modelId));
}
export function protectionWritePlan({discountId,itemId,modelId,hasModels,memberPrices,action,proposed}){
 const item=Number(safeId(itemId)),id=Number(safeId(discountId)),model=Number(safeId(modelId,!hasModels));
 const target=memberPrices.find(p=>p.modelId===String(model));
 if(!target)throw Error('Variação não pertence à promoção.');
 if(action==='remove'){
  return {path:'/api/v2/discount/delete_discount_item',body:{discount_id:id,item_id:item,...(hasModels?{model_id:model}:{})},expected:memberPrices.filter(p=>p.modelId!==String(model))};
 }
 if(action!=='update'||cents(proposed)<=cents(target.price))throw Error('Somente redução de desconto é permitida.');
 const expected=memberPrices.map(p=>p.modelId===String(model)?{...p,price:proposed}:p);
 return {path:'/api/v2/discount/update_discount_item',body:{discount_id:id,item_list:[{item_id:item,...(hasModels?{model_list:expected.map(p=>({model_id:Number(p.modelId),model_promotion_price:p.price}))}:{item_promotion_price:proposed})}]},expected};
}
export function registerMarginProtectionRoutes(app,d){
 const {refreshSupplierCatalog,mustLogin,requireWeDropAdmin,verifiedSameOrigin,getValidAuth,callShopeeShopApi,shopeeLiveEditableItem,shopeePricingPreferences,shopeePricingSupplierCost,readWeDropProduct,findKitDraftsLinkedToItemId,secret,locks}=d;
 const checkpointStore=d.checkpointStore||{save:saveMarginCheckpoint,list:listMarginCheckpoints,invalidate:invalidateMarginCheckpoint};
 function origin(req,res){res.setHeader('Cache-Control','no-store');if(!verifiedSameOrigin(req)){res.status(403).json({error:'Origem não autorizada.'});return false;}return true;}
 async function campaign(ctx,id){
  const data=await retryProtectionRead(()=>readDiscountPages(callShopeeShopApi,{...ctx,discountId:id}));
  if(!['ongoing','upcoming'].includes(str(data.record.status).toLowerCase())||Number(data.record.end_time)<=Date.now()/1000)throw Error('Promoção não está vigente.');
  return data;
 }
 async function inspect(ctx,discountId,itemId){
  const {cfg,auth}=ctx;
  const [promo,item,rawSettings,kitLinks]=await Promise.all([campaign(ctx,discountId),retryProtectionRead(()=>shopeeLiveEditableItem(cfg,auth,itemId)),shopeePricingPreferences(auth.shopId),findKitDraftsLinkedToItemId(auth.shopId,itemId)]);
  const settings=normalizeShopeePricingSettings(rawSettings);
  if(str(item.item_status).toUpperCase()!=='NORMAL'||typeof item.has_model!=='boolean')throw Error('Anúncio ativo/modelos não confirmados.');
  const hasModels=item.has_model;
  const member=promotionMember(promo.pages,itemId);
  if(!member)return {itemId,title:str(item.item_name),rows:[],message:'Anúncio fora desta promoção.'};
  const memberPrices=prices(member,hasModels);
  const models=hasModels?(await retryProtectionRead(async()=>{const result=await callShopeeShopApi(cfg,{path:'/api/v2/product/get_model_list',accessToken:auth.accessToken,shopId:auth.shopId,query:{item_id:Number(itemId)}});if(result?.error)throw Error(str(result.error)+' '+str(result.message));return result;})).response?.model:[item];
  if(!Array.isArray(models)||!models.length)throw Error('Modelos Shopee não confirmados.');
  const rows=[];
  for(const p of memberPrices){
   const model=hasModels?models.find(x=>String(x.model_id)===p.modelId):item;
   const sku=str(hasModels?model?.model_sku:item.item_sku);
   const row={itemId,modelId:p.modelId,sku,title:str(item.item_name),variation:str(model?.model_name),current:p.price,stock:stock(model)};
   try{
    if(!model||!sku||row.stock===null)throw Error('SKU, modelo ou estoque não confirmado.');
    if(!Array.isArray(kitLinks)||kitLinks.length||/^KIT[-_]/i.test(sku))throw Error('Kit vinculado: validar composição completa separadamente.');
    const info=model.price_info?.[0]||{};
    if(info.currency&&str(info.currency).toUpperCase()!=='BRL')throw Error('Moeda diferente de BRL.');
    const original=Number(info.original_price??model.original_price);
    const [fact,link]=await Promise.all([readWeDropProduct(auth.shopId,{sku,itemId,modelId:p.modelId}),shopeePricingSupplierCost(auth.shopId,{sku,itemId,modelId:p.modelId})]);
    row.original=original;
    if(!fact)throw Error('SKU sem ficha WeDrop cadastrada.');
    if(fact.product_data?.conflict)throw Error('Ficha WeDrop com dados conflitantes.');
    if(str(fact.supplier_sku)!==str(link?.supplierSku))throw Error('SKU da ficha diverge do vínculo de custo.');
    row.cost=Number(link.unitCost);row.costAt=link.costUpdatedAt;row.sourceAt=fact.imported_at;
    if(!fresh(fact.imported_at))throw Error('Ficha WeDrop desatualizada: '+str(fact.imported_at||'sem data'));
    if(!fresh(link.costUpdatedAt))throw Error('Custo WeDrop desatualizado: '+str(link.costUpdatedAt||'sem data'));
    const ean=str(model.gtin_code||model.ean||model.gtin||(!hasModels?item.gtin_code:'')),supplierEan=str(fact.product_data?.ean);
    if(ean&&supplierEan&&ean!==supplierEan){
     row.ean=ean;row.supplierEan=supplierEan;
     const validGtin=/^(\d{8}|\d{12,14})$/.test(supplierEan)&&[...supplierEan].reverse().reduce((sum,d,i)=>sum+Number(d)*(i%2?3:1),0)%10===0;
     row.eanRepair=validGtin&&fact.matchedBy==='exact-sku'&&str(fact.supplier_sku)===sku&&!/\b(kit|combo|conjunto|pacote)\b/i.test(row.title);
     throw Error('EAN divergente: Shopee '+ean+' / WeDrop '+supplierEan+(validGtin?' — código fornecedor válido; confirmar identidade antes de corrigir.':' — código fornecedor inválido; revisão obrigatória.'));
    }
    // Kits comerciais podem custar mais de uma unidade mesmo com SKU igual.
    // Exigir conferência explícita do modelo e da quantidade antes da execução.
    const identityReview=!ean||!supplierEan||/\b(kit|combo|conjunto|pacote)\b/i.test(row.title);
    const decision=protectionDecision({original,current:p.price,cost:link.unitCost,settings});
    Object.assign(row,{original,cost:Number(link.unitCost),supplierSku:link.supplierSku,costAt:link.costUpdatedAt,sourceAt:fact.imported_at,ean,supplierEan,identityReview,...decision});
   }catch(e){row.status='blocked';row.reason=cleanError(e);}
   rows.push(row);
  }
  return {itemId,title:str(item.item_name),hasModels,memberPrices,rows,settings,end:Number(promo.record.end_time)};
 }
 function planFor(report,modelId,action){
  const row=report.rows.find(x=>x.modelId===modelId);
  if(!row)throw Error('Variação não localizada na campanha.');
  if(action==='update'&&row.status!=='correct')throw Error('Sem correção de desconto validada.');
  if(action==='remove'&&(!['correct','remove_only'].includes(row.status)||row.atBase?.margin<FLOOR||!(row.stock===0||row.status==='remove_only')))throw Error('Retirada não validada: preço original precisa proteger a margem.');
  if(action==='ean'&&!row.eanRepair)throw Error('EAN sem evidência suficiente para correção.');
  if(!['update','remove','ean'].includes(action))throw Error('Ação inválida.');
  return row;
 }
 function snapshot(ctx,discountId,report,row,action){
  return {kind:'margin_protection_v1',shopId:String(ctx.auth.shopId),discountId,itemId:report.itemId,modelId:row.modelId,action,
   hash:digest({row,prices:report.memberPrices,settings:report.settings,end:report.end,hasModels:report.hasModels})};
 }
 app.post(ROOT+'/refresh',mustLogin,requireWeDropAdmin,async(req,res)=>{
  if(!origin(req,res))return;
  try{
   const ctx=await getValidAuth(req);
   if(typeof refreshSupplierCatalog!=='function')throw Error('Sincronização WeDrop indisponível.');
   const result=await refreshSupplierCatalog(ctx.auth.shopId);
   res.json({ok:true,refreshed:result.refreshed===true,sourceRows:result.sourceRows||0,changedCosts:result.changedCosts||0,reason:str(result.reason)});
  }catch(e){res.status(400).json({error:cleanError(e)});}
 });
 app.post(ROOT+'/items',mustLogin,requireWeDropAdmin,async(req,res)=>{
  if(!origin(req,res))return;
  try{const ctx=await getValidAuth(req),id=safeId(req.body?.discountId),data=await campaign(ctx,id);
   const itemIds=[...new Set(data.pages.flatMap(p=>p.item_list||[]).map(x=>safeId(x.item_id)))];
   res.json({ok:true,itemIds,name:str(data.record.discount_name)});
  }catch(e){res.status(400).json({error:cleanError(e)});}
 });
 // Saved previews are informational; all writes still require a fresh inspection and signed token.
 app.post(ROOT+'/checkpoints',mustLogin,requireWeDropAdmin,async(req,res)=>{
  if(!origin(req,res))return;
  try{
   const ctx=await getValidAuth(req),discountId=safeId(req.body?.discountId);
   const [records,rawSettings]=await Promise.all([checkpointStore.list(ctx.auth.shopId,discountId),shopeePricingPreferences(ctx.auth.shopId)]);
   const settings=normalizeShopeePricingSettings(rawSettings);
   res.json({ok:true,records:records.map(record=>{
    const report=record.report,usable=checkpointUsable(record,settings);
    const rows=(report.rows||[]).map(row=>{
     const tokens={};if(usable)for(const action of ['update','remove','ean']){try{planFor(report,row.modelId,action);tokens[action]=true;}catch{}}
     return {...row,tokens};
    });
    return {itemId:String(record.item_id),analyzedAt:record.analyzed_at,usable,report:{itemId:String(record.item_id),title:report.title,rows,message:report.message,settings:report.settings}};
   })});
  }catch(e){res.status(400).json({error:cleanError(e)});}
 });
 app.post(ROOT+'/inspect',mustLogin,requireWeDropAdmin,async(req,res)=>{
  if(!origin(req,res))return;
  try{const ctx=await getValidAuth(req),discountId=safeId(req.body?.discountId),itemId=safeId(req.body?.itemId);
   const report=await inspect(ctx,discountId,itemId);
   const rows=report.rows.map(row=>{
    const tokens={};for(const action of ['update','remove','ean']){try{planFor(report,row.modelId,action);tokens[action]=signDiscountPreview(snapshot(ctx,discountId,report,row,action),secret());}catch{}}
    return {...row,tokens};
   });
   let saved=false,saveError='';
   if(req.body?.checkpoint===true){try{await checkpointStore.save(ctx.auth.shopId,discountId,report);saved=true;}catch(e){saveError=cleanError(e);}}
   res.json({ok:true,itemId,title:report.title,rows,message:report.message,settings:report.settings,saved,saveError});
  }catch(e){res.status(400).json({error:cleanError(e)});}
 });
 app.post(ROOT+'/execute',mustLogin,requireWeDropAdmin,async(req,res)=>{
  if(!origin(req,res))return;
  let key,locked=false,attempted=false;
  try{
   if(req.body?.confirm!==true||req.body?.feesConfirmed!==true)throw Error('Confirme a prévia e as taxas.');
   const ctx=await getValidAuth(req),approved=verifyDiscountPreview(req.body?.token,secret(),ctx.auth.shopId);
   if(approved.kind!=='margin_protection_v1')throw Error('Autorização incompatível.');
   key=[ctx.auth.shopId,approved.itemId,approved.discountId].join(':');
   if(locks.has(key))throw Error('Outra alteração está em andamento.');locks.add(key);locked=true;
   const report=await inspect(ctx,approved.discountId,approved.itemId),row=planFor(report,approved.modelId,approved.action);
   if(snapshot(ctx,approved.discountId,report,row,approved.action).hash!==approved.hash)throw Error('Prévia mudou. Reanalise o anúncio antes de aplicar.');
   if(row.identityReview&&req.body?.identityConfirmed!==true)throw Error('Confirme a identidade e quantidade do produto antes da execução.');
   if(approved.action==='ean'){
    if(req.body?.identityConfirmed!==true)throw Error('Confirme identidade, embalagem e quantidade para corrigir EAN.');
    const body=report.hasModels?{item_id:Number(approved.itemId),model:[{model_id:Number(approved.modelId),model_sku:row.sku,gtin_code:row.supplierEan}]}:{item_id:Number(approved.itemId),gtin_code:row.supplierEan};
    await checkpointStore.invalidate(ctx.auth.shopId,approved.discountId,approved.itemId);
    attempted=true;
    let issue='';
    try{const result=await callShopeeShopApi(ctx.cfg,{path:report.hasModels?'/api/v2/product/update_model':'/api/v2/product/update_item',method:'POST',accessToken:ctx.auth.accessToken,shopId:ctx.auth.shopId,body});if(result?.error)issue=cleanError(result.error+' '+str(result.message));}catch(e){issue=cleanError(e);}
    let confirmed=false;
    for(let i=0;i<3;i++){
     if(i)await new Promise(resolve=>setTimeout(resolve,1500*i));
     try{const check=await inspect(ctx,approved.discountId,approved.itemId),actual=check.rows.find(x=>x.modelId===approved.modelId);if(actual?.sku===row.sku&&actual.ean===row.supplierEan&&actual.supplierEan===row.supplierEan){confirmed=true;break;}}catch(e){issue=issue||cleanError(e);}
    }
    const audit={itemId:approved.itemId,modelId:approved.modelId,sku:row.sku,action:'ean',oldEan:row.ean,newEan:row.supplierEan,verified:confirmed};
    console.info('margin_protection_ean',JSON.stringify(audit));
    return res.status(confirmed?200:409).json({ok:confirmed,verified:confirmed,uncertain:!confirmed,audit,message:confirmed?'EAN confirmado pela API. Reanalise a margem.':(issue||'EAN não confirmado; não repetir sem consultar.')});
   }
   const plan=protectionWritePlan({...approved,hasModels:report.hasModels,memberPrices:report.memberPrices,proposed:row.proposed});
   if(approved.action==='update'&&cents(row.proposed)>=cents(row.original))throw Error('Preço promocional inválido.');
   await checkpointStore.invalidate(ctx.auth.shopId,approved.discountId,approved.itemId);
   attempted=true;
   let result,writeIssue='';
   try{
    result=await callShopeeShopApi(ctx.cfg,{path:plan.path,method:'POST',accessToken:ctx.auth.accessToken,shopId:ctx.auth.shopId,body:plan.body});
    const errors=result?.response?.error_list;
    if(result?.error||(Array.isArray(errors)&&errors.length))writeIssue=cleanError(errors?.[0]?.fail_message||errors?.[0]?.fail_error||result?.error);
   }catch(e){writeIssue=cleanError(e);}
   // A missing error_list is not proof of failure. Reconcile the actual campaign
   // even after a transport error; never repeat a write automatically.
   let verified=false;
   for(let attempt=0;attempt<3;attempt++){
    if(attempt)await new Promise(resolve=>setTimeout(resolve,750*attempt));
    try{
     const data=await campaign(ctx,approved.discountId);
     const after=prices(promotionMember(data.pages,approved.itemId),report.hasModels);
     verified=JSON.stringify(after)===JSON.stringify(plan.expected);
     if(verified)break;
    }catch(e){writeIssue=writeIssue||cleanError(e);}
   }
   if(!verified)console.warn('margin_protection_unconfirmed',JSON.stringify({itemId:approved.itemId,modelId:approved.modelId,requestId:str(result?.request_id),writeIssue:writeIssue||'Estado esperado não localizado após leitura'}));
   const audit={time:new Date().toISOString(),shopId:approved.shopId,itemId:approved.itemId,modelId:approved.modelId,sku:row.sku,discountId:approved.discountId,action:approved.action,oldPrice:row.current,newPrice:approved.action==='remove'?null:row.proposed,original:row.original,cost:row.cost,verified,requestId:str(result?.request_id)};
   console.info('margin_protection',JSON.stringify(audit));
   res.status(verified?200:409).json({ok:verified,verified,uncertain:!verified,audit,message:verified?'Alteração confirmada pela leitura da promoção.':(writeIssue||'Resposta sem confirmação integral. Pare e confira a campanha; não repita.')});
  }catch(e){res.status(409).json({ok:false,uncertain:attempted,error:cleanError(e),message:attempted?'Envio não confirmado. Confira novamente antes de qualquer tentativa.':'Nenhuma alteração enviada.'});}
  finally{if(locked)locks.delete(key);}
 });
}
