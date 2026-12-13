import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeShopeePricingSettings} from '../shopeePricing.js';
import {protectionDecision,protectionFinancial,protectionWritePlan,registerMarginProtectionRoutes} from '../shopeeMarginProtection.js';

const settings=normalizeShopeePricingSettings({couponPct:0,taxPct:0,flashPct:0,adsPct:0});
test('preserves a safe current price and includes independent 5% reserve',()=>{
 const x=protectionDecision({original:60,current:40,cost:15,settings});
 assert.equal(x.status,'maintain');assert.equal(x.proposed,40);
 assert.equal(x.before.reserve,2);assert.ok(x.before.margin>=8);
});
test('only reduces the discount, to the first safe cent even with fee bands',()=>{
 const x=protectionDecision({original:100,current:59.9,cost:40.99,settings});
 assert.equal(x.status,'correct');assert.ok(x.proposed>59.9&&x.proposed<100);
 assert.ok(x.after.margin>=8);
 assert.ok(protectionFinancial(Math.round(x.proposed*100)-1,4099,settings).margin<8);
});
test('never increases original price or proposes an unsafe removal',()=>{
 const x=protectionDecision({original:35.1,current:31.59,cost:30,settings});
 assert.equal(x.status,'base_insufficient');assert.equal(x.proposed,undefined);
});
test('update preserves siblings; removal targets only the selected model',()=>{
 const x={discountId:'123',itemId:'456',modelId:'789',hasModels:true,memberPrices:[{modelId:'789',price:20},{modelId:'790',price:25}]};
 const a=protectionWritePlan({...x,action:'update',proposed:24});
 assert.deepEqual(a.body,{discount_id:123,item_list:[{item_id:456,model_list:[{model_id:789,model_promotion_price:24},{model_id:790,model_promotion_price:25}]}]});
 const b=protectionWritePlan({...x,action:'remove'});
 assert.deepEqual(b.body,{discount_id:123,item_id:456,model_id:789});
 assert.deepEqual(b.expected,[{modelId:'790',price:25}]);
 assert.throws(()=>protectionWritePlan({...x,action:'update',proposed:19}));
});
test('non-variation discount only uses item price, not model_id',()=>{
 const a=protectionWritePlan({discountId:'123',itemId:'456',modelId:'0',hasModels:false,memberPrices:[{modelId:'0',price:20}],action:'update',proposed:22});
 assert.deepEqual(a.body,{discount_id:123,item_list:[{item_id:456,item_promotion_price:22}]});
});
function fixture(){
 const routes=new Map(),app={post:(path,...fns)=>routes.set(path,fns.at(-1))},writes=[],checkpoints=new Map();
 let member={item_id:456,model_list:[{model_id:789,model_promotion_price:20},{model_id:790,model_promotion_price:25}]};
 const model=(id,sku)=>({model_id:id,model_sku:sku,model_name:sku,gtin_code:'123',price_info:[{original_price:60,currency:'BRL'}],stock_info_v2:{summary_info:{total_available_stock:0}}});
 const timestamp=new Date().toISOString();
 const deps={mustLogin(){},requireWeDropAdmin(){},verifiedSameOrigin:()=>true,getValidAuth:async()=>({auth:{shopId:1,accessToken:'test'},cfg:{}}),
  shopeeLiveEditableItem:async()=>({item_id:456,item_name:'Produto',item_status:'NORMAL',has_model:true}),
  shopeePricingPreferences:async()=>settings,findKitDraftsLinkedToItemId:async()=>[],
  readWeDropProduct:async(_,x)=>({supplier_sku:x.sku,imported_at:timestamp,product_data:{ean:'123'}}),
  shopeePricingSupplierCost:async(_,x)=>({supplierSku:x.sku,unitCost:x.sku==='A'?22:5,costUpdatedAt:timestamp}),
  secret:()=> 'test-secret-strong',locks:new Set(),
  checkpointStore:{save:async(shop,discount,report)=>{checkpoints.set(report.itemId,{item_id:report.itemId,report,analyzed_at:new Date().toISOString(),invalidated:false});},list:async()=>[...checkpoints.values()],invalidate:async(shop,discount,item)=>{if(checkpoints.has(item))checkpoints.get(item).invalidated=true;}},
  callShopeeShopApi:async(_,q)=>{
   if(q.path.endsWith('/get_discount'))return {response:{discount_id:123,status:'ongoing',end_time:Math.floor(Date.now()/1000)+86400,more:false,item_list:member?[member]:[]}};
   if(q.path.endsWith('/get_model_list'))return {response:{model:[model(789,'A'),model(790,'B')]}};
   writes.push(q);
   if(q.path.endsWith('/delete_discount_item'))member={...member,model_list:member.model_list.filter(m=>m.model_id!==q.body.model_id)};
   else if(q.path.endsWith('/update_discount_item'))member={...member,model_list:q.body.item_list[0].model_list};
   else throw Error('unexpected write');
   return {response:{error_list:[]}};
  }};
 // Freeze campaign end for the signed snapshot.
 const raw=deps.callShopeeShopApi,end=Math.floor(Date.now()/1000)+86400;
 deps.callShopeeShopApi=async(...a)=>{const r=await raw(...a);if(r.response?.end_time)r.response.end_time=end;return r;};
 registerMarginProtectionRoutes(app,deps);
 const call=async(path,body)=>{let code=200,data;const res={setHeader(){},status(x){code=x;return this;},json(x){data=x;}};await routes.get('/api/shopee/margin-protection'+path)({body},res);return {code,data};};
 return {call,writes};
}
test('stock zero preview remains read-only, explicit update writes and confirms only discount',async()=>{
 const {call,writes}=fixture();const p=await call('/inspect',{discountId:'123',itemId:'456'});
 assert.equal(p.code,200);assert.equal(writes.length,0);
 const r=p.data.rows[0];assert.equal(r.stock,0);assert.equal(r.status,'correct');assert.ok(r.tokens.update);
 const no=await call('/execute',{token:r.tokens.update,confirm:false,feesConfirmed:true});assert.equal(no.code,409);assert.equal(writes.length,0);
 const ok=await call('/execute',{token:r.tokens.update,confirm:true,feesConfirmed:true,identityConfirmed:true});
 assert.equal(ok.code,200);assert.equal(ok.data.verified,true);assert.equal(writes.length,1);
 assert.equal(writes[0].path,'/api/v2/discount/update_discount_item');assert.equal(writes[0].body.item_list[0].model_list[1].model_promotion_price,25);
});
test('separate removal action for stock zero preserves the other model',async()=>{
 const {call,writes}=fixture();const p=await call('/inspect',{discountId:'123',itemId:'456'});
 const ok=await call('/execute',{token:p.data.rows[0].tokens.remove,confirm:true,feesConfirmed:true,identityConfirmed:true});
 assert.equal(ok.code,200);assert.equal(ok.data.verified,true);
 assert.deepEqual(writes[0].body,{discount_id:123,item_id:456,model_id:789});
});

test('saved inspection is restored without marketplace writes and becomes stale after approved update',async()=>{const {call,writes}=fixture();const p=await call('/inspect',{discountId:'123',itemId:'456',checkpoint:true});assert.equal(p.data.saved,true);const restored=await call('/checkpoints',{discountId:'123'});assert.equal(restored.data.records.length,1);assert.equal(restored.data.records[0].usable,true);assert.equal(restored.data.records[0].report.rows[0].tokens.update,true);assert.equal(writes.length,0);const result=await call('/execute',{token:p.data.rows[0].tokens.update,confirm:true,feesConfirmed:true,identityConfirmed:true});assert.equal(result.code,200);const after=await call('/checkpoints',{discountId:'123'});assert.equal(after.data.records[0].usable,false);assert.deepEqual(after.data.records[0].report.rows[0].tokens,{});});
