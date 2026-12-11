import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from '@stackline/xlsx';
import {readBulkDiscountFile,bulkPrice,assertBulkCandidate,bulkProductVisual,bulkMarketReview,canRefreshSiblingPreview,bulkFailureSolution,discountWritePlan,bulkApiRejection,bulkRetryRead,bulkTransientReadError,manualStockEvidence} from '../shopeeBulkDiscounts.js';
const settings={sellerType:'cnpj',commissionRates:[20,14,14,14],fixedFees:[4.5,16,20,26],taxPct:5,adsPct:5,couponPct:0,flashPct:0,shipping:0,packing:0};
const r={sku:'3290',itemId:'58219275571',modelId:'169731846158',shopeeSku:'3290',base:285.99,price:171.59,cost:99.99,supplierEan:'7908901501615',shopeeEan:'7908901501615',reference:192.9,status:'VALIDAR API: candidato',analysisStatus:'VALIDAR API: candidato'};
test('desconto >=40% preserva piso de 5% e imposto/Ads',()=>{const c=bulkPrice(r,settings);assert.ok(c.pct>=40);assert.equal(c.floor,5);assert.ok(c.margin>=5);assert.doesNotThrow(()=>assertBulkCandidate(r,c));assert.equal(c.fees.tax,8.58);assert.equal(c.fees.ads,8.58);});
test('bloqueia EAN fornecedor inválido, status manual, concorrência e prejuízo',()=>{const c=bulkPrice(r,settings);for(const x of [{...r,supplierEan:'123'},{...r,status:'BLOQUEAR: estoque Shopee zero',analysisStatus:'pendência manual'},{...r,reference:100}])assert.throws(()=>assertBulkCandidate(x,c));const x={...r,cost:190};assert.throws(()=>assertBulkCandidate(x,bulkPrice(x,settings)),/Margem/);});
test('complementar preserva piso de 10% e despesas extras da conta',()=>{const x={...r,base:565.1,price:524.99,cost:319.99,reference:650};const c=bulkPrice(x,settings);assert.equal(c.floor,10);assert.ok(c.margin>=10);assert.doesNotThrow(()=>assertBulkCandidate(x,c));const expensive=bulkPrice(x,{...settings,couponPct:2,flashPct:3});assert.throws(()=>assertBulkCandidate(x,expensive));});
test('importa abas reais, ignora publicação automática e bloqueia IDs duplicados',()=>{const book=XLSX.utils.book_new();const importRow={sku:r.sku,item_id:r.itemId,model_id:r.modelId,sku_shopee:r.shopeeSku,preco_atual:r.base,preco_promocional:r.price,status_validacao:r.status,publicar:'NAO'};const detail={SKU:r.sku,Custo:r.cost,'EAN WeDrop':r.supplierEan,'EAN Shopee':r.shopeeEan,'Preço referência':r.reference,Status:r.status};XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([importRow]),'Importacao');XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([detail]),'Analise');const encode=()=>XLSX.write(book,{type:'base64',bookType:'xlsx'});assert.equal(readBulkDiscountFile(encode())[0].sku,'3290');book.Sheets.Importacao=XLSX.utils.json_to_sheet([importRow,importRow]);assert.throws(()=>readBulkDiscountFile(encode()),/duplicado/);});

test('integração simulada: ID padrão do Excel em anúncio sem variações, prévia e publicação conferida',async()=>{
 const {registerBulkDiscountRoutes}=await import('../shopeeBulkDiscounts.js');
 const book=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([{sku:r.sku,item_id:'',model_id:'',sku_shopee:r.shopeeSku,preco_atual:r.base,preco_promocional:r.price,status_validacao:'BLOQUEAR: EAN divergente',publicar:'NAO'}]),'Importacao');
 XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([{SKU:r.sku,Custo:r.cost,'EAN WeDrop':r.supplierEan,'EAN Shopee':'7892556043531','Preço referência':150,Status:'BLOQUEAR: EAN divergente'}]),'Analise');
 const encoded=XLSX.write(book,{type:'base64',bookType:'xlsx'});
 const handlers=new Map(),app={post:(path,...args)=>handlers.set(path,args.at(-1))};
 const id='12345',end=Math.floor(Date.now()/1000)+86400;
 let writes=0,member=null,refreshes=0,fresh=false;
 const call=async(cfg,x)=>{
  if(x.path.endsWith('/get_discount'))return {response:{discount_id:id,status:'upcoming',end_time:end,discount_name:'Teste',more:false,item_list:member?[member]:[]}};
  if(x.path.endsWith('/add_discount_item')){writes++;assert.deepEqual(x.body.item_list,[{item_id:Number(r.itemId),item_promotion_price:r.price,purchase_limit:0}]);member=x.body.item_list[0];return {response:{count:1,error_list:[]}};}
  throw Error('Rota inesperada '+x.path);
 };
 registerBulkDiscountRoutes(app,{mustLogin:()=>{},requireWeDropAdmin:()=>{},verifiedSameOrigin:()=>true,getValidAuth:async()=>({cfg:{},auth:{shopId:'852701218',accessToken:'test'}}),callShopeeShopApi:call,shopeeLiveEditableItem:async()=>({item_status:'NORMAL',has_model:false,item_name:'Bicicleta de equilíbrio',image:{image_url_list:['https://example.com/bicicleta.jpg']},item_sku:r.shopeeSku,gtin_code:r.supplierEan,stock_info_v2:{summary_info:{total_available_stock:10}},price_info:[{original_price:r.base,currency:'BRL'}]}),shopeePricingPreferences:async()=>settings,shopeePricingSupplierCost:async()=>({supplierSku:r.sku,unitCost:r.cost}),refreshSupplierCatalog:async()=>{refreshes++;fresh=true;return {refreshed:true,sourceRows:100};},readWeDropProduct:async()=>({supplier_sku:r.sku,imported_at:new Date(Date.now()-(fresh?0:72*3600000)).toISOString(),product_data:{rawAvailability:'Disponível',ean:r.supplierEan}}),findExactCatalogSku:async()=>[{itemId:r.itemId,modelId:'0'}],findLiveShopeeSku:async()=>({matches:[]}),secret:()=> 'testing_secret_not_production'});
 async function invoke(path,body,sessionID='test-session'){let code=200,data;const res={setHeader(){},status(n){code=n;return this;},json(x){data=x;return this;}};await handlers.get('/api/shopee/bulk-discounts/'+path)({body,sessionID},res);return {code,data};}
 const progressId='test-preview-00000001';const preview=await invoke('preview',{discountId:id,xlsx:encoded,progressId});
 const previewProgress=(await invoke('progress',{progressId})).data.progress;assert.equal(previewProgress.finished,true);assert.equal(previewProgress.done,1);assert.equal(previewProgress.approved,0);assert.equal(previewProgress.review,1);assert.equal((await invoke('progress',{progressId},'other-session')).data.progress,null);
 assert.equal(preview.code,200);assert.equal(refreshes,1);assert.equal(preview.data.supplierSync.refreshed,true);assert.equal(preview.data.results[0].ready,true,JSON.stringify(preview.data));assert.equal(writes,0);assert.equal(preview.data.results[0].row.itemId,r.itemId);assert.equal(preview.data.results[0].row.modelId,'0');assert.equal(preview.data.results[0].display.title,'Bicicleta de equilíbrio');assert.equal(preview.data.results[0].display.imageUrl,'https://example.com/bicicleta.jpg');assert.equal(preview.data.results[0].display.liveStock,10);assert.equal(preview.data.results[0].display.listingUrl,'https://shopee.com.br/product/852701218/'+r.itemId);
 assert.equal(preview.data.results[0].marketReview.required,true);assert.equal(preview.data.results[0].marketReview.diff,21.59);
 const token=preview.data.results[0].token;
 const denied=await invoke('execute',{token,confirm:true,feesConfirmed:true,marketConfirmed:true});assert.equal(denied.code,400);assert.match(denied.data.error,/Revisão comercial/);assert.equal(writes,0);
 assert.equal((await invoke('execute',{token})).code,400);assert.equal(writes,0);
 const executionId='test-execute-00000001';const sent=await invoke('execute',{token,confirm:true,feesConfirmed:true,marketConfirmed:true,marketOverride:true,progressId:executionId});
 const executionProgress=(await invoke('progress',{progressId:executionId})).data.progress;assert.equal(executionProgress.verified,true);assert.equal(executionProgress.done,1);assert.equal(executionProgress.finished,true);
 assert.equal(sent.code,200,JSON.stringify(sent.data));assert.equal(sent.data.verified,true);assert.equal(writes,1);
 const repeated=await invoke('execute',{token,confirm:true,feesConfirmed:true,marketConfirmed:true});assert.equal(repeated.code,400);assert.equal(writes,1);
});

test('SKU de variação sem IDs: consulta modelos e preserva preço de outra cor',async()=>{
 const {registerBulkDiscountRoutes}=await import('../shopeeBulkDiscounts.js');
 const book=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([{sku:r.sku,preco_atual:r.base,preco_promocional:r.price,status_validacao:r.status}]),'Importacao');
 XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([{SKU:r.sku,Custo:r.cost,'EAN WeDrop':r.supplierEan,'EAN Shopee':r.shopeeEan,'Preço referência':r.reference,Status:r.status}]),'Analise');
 const encoded=XLSX.write(book,{type:'base64',bookType:'xlsx'});
 const handlers=new Map(),app={post:(path,...args)=>handlers.set(path,args.at(-1))};
 const id='12345',end=Math.floor(Date.now()/1000)+86400,other={model_id:777,model_promotion_price:201.99};
 let writes=0,member={item_id:Number(r.itemId),model_list:[{...other},{model_id:Number(r.modelId),model_promotion_price:200.99}]};
 const call=async(cfg,x)=>{
  if(x.path.endsWith('/get_discount_list'))return {response:{discount_list:x.body.discount_status==='upcoming'?[{discount_id:id,discount_name:'Natal'}]:[],more:false}};
  if(x.path.endsWith('/get_model_list'))return {response:{model:[{model_id:Number(r.modelId),model_sku:r.sku,model_name:'Bege',gtin_code:r.supplierEan,stock_info_v2:{summary_info:{total_available_stock:10}},price_info:[{original_price:r.base,currency:'BRL'}]},{model_id:777,model_sku:'OTHER',model_name:'Azul'}]}};
  if(x.path.endsWith('/get_discount'))return {response:{discount_id:id,status:'upcoming',end_time:end,discount_name:'Natal',more:false,item_list:[member]}};
  if(x.path.endsWith('/update_discount_item')){writes++;assert.deepEqual(x.body.item_list,[{item_id:Number(r.itemId),model_list:[other,{model_id:Number(r.modelId),model_promotion_price:r.price}]}]);member=x.body.item_list[0];return {response:{count:1,error_list:[]}};}
  throw Error('Rota inesperada '+x.path);
 };
 registerBulkDiscountRoutes(app,{mustLogin:()=>{},requireWeDropAdmin:()=>{},verifiedSameOrigin:()=>true,getValidAuth:async()=>({cfg:{},auth:{shopId:'852701218',accessToken:'test'}}),callShopeeShopApi:call,shopeeLiveEditableItem:async()=>({item_status:'NORMAL',has_model:true,item_sku:'PAI'}),shopeePricingPreferences:async()=>settings,shopeePricingSupplierCost:async()=>({supplierSku:r.sku,unitCost:r.cost}),readWeDropProduct:async()=>({supplier_sku:r.sku,imported_at:new Date().toISOString(),product_data:{rawAvailability:'Disponível',ean:r.supplierEan}}),findExactCatalogSku:async()=>[{itemId:r.itemId,modelId:r.modelId}],findLiveShopeeSku:async()=>({matches:[]}),secret:()=> 'testing_secret_not_production'});
 async function invoke(path,body){let code=200,data;const res={setHeader(){},status(n){code=n;return this;},json(x){data=x;return this;}};await handlers.get('/api/shopee/bulk-discounts/'+path)({body},res);return {code,data};}
 const campaigns=await invoke('campaigns',{});assert.deepEqual(campaigns.data.campaigns,[{id,name:'Natal',status:'upcoming'}]);
 const preview=await invoke('preview',{discountId:id,xlsx:encoded});assert.equal(preview.code,200);assert.equal(preview.data.results[0].ready,true,JSON.stringify(preview.data));assert.equal(preview.data.results[0].row.modelId,r.modelId);assert.equal(preview.data.results[0].row.variation,'Bege');assert.equal(writes,0);
 other.model_promotion_price=190.99;member.model_list[0]={...other};
 const sent=await invoke('execute',{token:preview.data.results[0].token,confirm:true,feesConfirmed:true,marketConfirmed:true});assert.equal(sent.code,200,JSON.stringify(sent.data));assert.equal(sent.data.verified,true);assert.equal(sent.data.autoResolved,true);assert.equal(writes,1);
});

test('miniatura real: prefere imagem da variação e identifica foto do anúncio como fallback',()=>{
 const parent={item_name:'Produto',image:{image_url_list:['https://example.com/pai.jpg']}};
 const model={model_name:'Azul',tier_index:[1],stock_info_v2:{summary_info:{total_available_stock:4}}};
 const tiers=[{option_list:[{}, {image:{image_url:'https://example.com/azul.jpg'}}]}];
 assert.deepEqual(bulkProductVisual(parent,model,tiers),{title:'Produto',imageUrl:'https://example.com/azul.jpg',imageSource:'variation',liveStock:4});
 assert.equal(bulkProductVisual(parent,model).imageSource,'listing');
 assert.equal(bulkProductVisual({image:{image_url:'javascript:alert(1)'}}).imageUrl,'');
});

test('avisos históricos de estoque e EAN são reavaliados, sem substituir a conferência ao vivo',()=>{for(const status of ['BLOQUEAR: estoque Shopee zero','BLOQUEAR: EAN divergente','BLOQUEAR: sem estoque nas duas bases']){const x={...r,status,analysisStatus:status,shopeeEan:'12345678'};assert.doesNotThrow(()=>assertBulkCandidate(x,bulkPrice(x,settings)));} const p={...r,base:449.9,price:224.95,cost:129.99,reference:419.9};assert.doesNotThrow(()=>assertBulkCandidate(p,bulkPrice(p,settings)));});

test('liberação comercial não dispensa margem, identidade ou lucro mínimo em reais',()=>{const x={...r,reference:150,status:'PENDENTE: preço acima do mercado',analysisStatus:'PENDENTE: preço acima do mercado'};assert.equal(bulkMarketReview(x).diff,21.59);assert.throws(()=>assertBulkCandidate(x,bulkPrice(x,settings)),/mercado/);assert.doesNotThrow(()=>assertBulkCandidate(x,bulkPrice(x,settings),{allowMarketReview:true}));for(const y of [{...x,cost:190},{...x,supplierEan:'123'},{...x,sku:'3686',minProfit:80}])assert.throws(()=>assertBulkCandidate(y,bulkPrice(y,settings),{allowMarketReview:true}));});

test('rebase somente de outras variações; não modifica preço, custo, estoque ou alvo aprovado',()=>{const before={kind:'bulk_discount_v1',row:{sku:'37091',price:280.48,cost:169.99},effectiveModelId:'149556759966',existingPrice:null,action:'add',otherModels:[],stock:100,calc:{profit:15.05},discountId:'12'};const after={...before,action:'add',otherModels:[{model_id:149556759965,model_promotion_price:280.48}]};assert.equal(canRefreshSiblingPreview(before,after),true);for(const changed of [{...after,row:{...after.row,price:290}},{...after,stock:99},{...after,calc:{profit:14}},{...after,existingPrice:299},{...after,discountId:'13'},{...after,effectiveModelId:'0'}])assert.equal(canRefreshSiblingPreview(before,changed),false);assert.equal(bulkFailureSolution('Prévia mudou').code,'revalidate');assert.equal(bulkFailureSolution('Prévia mudou',true).code,'verify_campaign');});

test('inclui uma variação ausente usando add, sem reenviar a cor existente',async()=>{
 const {registerBulkDiscountRoutes}=await import('../shopeeBulkDiscounts.js');
 const book=XLSX.utils.book_new();
 XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([{sku:r.sku,preco_atual:r.base,preco_promocional:r.price,status_validacao:r.status}]),'Importacao');
 XLSX.utils.book_append_sheet(book,XLSX.utils.json_to_sheet([{SKU:r.sku,Custo:r.cost,'EAN WeDrop':r.supplierEan,'EAN Shopee':r.shopeeEan,'Preço referência':r.reference,Status:r.status}]),'Analise');
 const encoded=XLSX.write(book,{type:'base64',bookType:'xlsx'});
 const handlers=new Map(),app={post:(path,...args)=>handlers.set(path,args.at(-1))};
 const id='12345',end=Math.floor(Date.now()/1000)+86400,other={model_id:777,model_promotion_price:201.99};
 let writes=0,member={item_id:Number(r.itemId),purchase_limit:2,model_list:[{...other}]};
 const call=async(cfg,x)=>{
  if(x.path.endsWith('/get_discount_list'))return {response:{discount_list:x.body.discount_status==='upcoming'?[{discount_id:id,discount_name:'Natal'}]:[],more:false}};
  if(x.path.endsWith('/get_model_list'))return {response:{model:[{model_id:Number(r.modelId),model_sku:r.sku,model_name:'Bege',gtin_code:r.supplierEan,stock_info_v2:{summary_info:{total_available_stock:10}},price_info:[{original_price:r.base,currency:'BRL'}]},{model_id:777,model_sku:'OTHER',model_name:'Azul'}]}};
  if(x.path.endsWith('/get_discount'))return {response:{discount_id:id,status:'upcoming',end_time:end,discount_name:'Natal',more:false,item_list:[member]}};
  if(x.path.endsWith('/add_discount_item')){writes++;assert.deepEqual(x.body.item_list,[{item_id:Number(r.itemId),purchase_limit:2,model_list:[{model_id:Number(r.modelId),model_promotion_price:r.price}]}]);member.model_list.push(...x.body.item_list[0].model_list);return {response:{count:1,error_list:[]}};}
  throw Error('Rota inesperada '+x.path);
 };
 registerBulkDiscountRoutes(app,{mustLogin:()=>{},requireWeDropAdmin:()=>{},verifiedSameOrigin:()=>true,getValidAuth:async()=>({cfg:{},auth:{shopId:'852701218',accessToken:'test'}}),callShopeeShopApi:call,shopeeLiveEditableItem:async()=>({item_status:'NORMAL',has_model:true,item_sku:'PAI'}),shopeePricingPreferences:async()=>settings,shopeePricingSupplierCost:async()=>({supplierSku:r.sku,unitCost:r.cost}),readWeDropProduct:async()=>({supplier_sku:r.sku,imported_at:new Date().toISOString(),product_data:{rawAvailability:'Disponível',ean:r.supplierEan}}),findExactCatalogSku:async()=>[{itemId:r.itemId,modelId:r.modelId}],findLiveShopeeSku:async()=>({matches:[]}),secret:()=> 'testing_secret_not_production'});
 async function invoke(path,body){let code=200,data;const res={setHeader(){},status(n){code=n;return this;},json(x){data=x;return this;}};await handlers.get('/api/shopee/bulk-discounts/'+path)({body},res);return {code,data};}
 const campaigns=await invoke('campaigns',{});assert.deepEqual(campaigns.data.campaigns,[{id,name:'Natal',status:'upcoming'}]);
 const preview=await invoke('preview',{discountId:id,xlsx:encoded});assert.equal(preview.code,200);assert.equal(preview.data.results[0].ready,true,JSON.stringify(preview.data));assert.equal(preview.data.results[0].row.modelId,r.modelId);assert.equal(preview.data.results[0].row.variation,'Bege');assert.equal(writes,0);assert.equal(preview.data.results[0].action,'add');
 other.model_promotion_price=190.99;member.model_list[0]={...other};
 const sent=await invoke('execute',{token:preview.data.results[0].token,confirm:true,feesConfirmed:true,marketConfirmed:true});assert.equal(sent.code,200,JSON.stringify(sent.data));assert.equal(sent.data.verified,true);assert.equal(sent.data.autoResolved,true);assert.equal(writes,1);
});


test('plano de inclusão só envia o modelo ausente e preserva limite de compra',()=>{const a={action:'add',effectiveModelId:'999',row:{itemId:'111',price:280.48},purchaseLimit:2,otherModels:[{model_id:777,model_promotion_price:280.48}]};assert.deepEqual(discountWritePlan(a),{path:'/api/v2/discount/add_discount_item',entry:{item_id:111,purchase_limit:2,model_list:[{model_id:999,model_promotion_price:280.48}]}});assert.throws(()=>discountWritePlan({...a,purchaseLimit:null}));assert.equal(bulkApiRejection({request_id:'test123',response:{error_list:[{fail_error:'discount.model_not_in_promotion',fail_message:'The model is not in this discount.',model_id:999}]}}).code,'discount.model_not_in_promotion');});

test('timeout de leitura recupera automaticamente e falha técnica não é ignorada',async()=>{let calls=0;const attempts=[];const out=await bulkRetryRead(async()=>{if(++calls<3)throw Error('The operation was aborted due to timeout');return 'ok';},{sleep:async()=>{},onRetry:n=>attempts.push(n)});assert.equal(out,'ok');assert.deepEqual(attempts,[2,3]);assert.equal(bulkTransientReadError(Error('HTTP 429')),true);calls=0;await assert.rejects(bulkRetryRead(async()=>{calls++;throw Error('EAN divergente');},{sleep:async()=>{}}),/EAN divergente/);assert.equal(calls,1);});

test('confirmação manual de estoque expira e exige custo, EAN e catálogo correspondentes',()=>{const now=Date.parse('2026-12-11T21:30:00Z');const row={supplierEan:'7908901504715',cost:329.99};const fact={imported_at:'2026-12-11T20:59:55.894Z',product_data:{bulkManualStock:{source:'operator_confirmation',quantity:44,unitCost:329.99,ean:row.supplierEan,checkedAt:'2026-12-11T21:29:57.705Z',catalogAt:'2026-12-11T20:59:55.894+00:00',evidence:'Print do painel WeDrop'}}};assert.equal(manualStockEvidence(fact,row,now).quantity,44);assert.equal(manualStockEvidence(fact,row,now+7200000),null);assert.equal(manualStockEvidence(fact,{...row,cost:330},now),null);assert.equal(manualStockEvidence(fact,{...row,supplierEan:'123'},now),null);assert.equal(manualStockEvidence({...fact,imported_at:new Date(now).toISOString()},row,now),null);assert.equal(bulkFailureSolution('WeDrop: Indisponível.').code,'supplier_stock');});
