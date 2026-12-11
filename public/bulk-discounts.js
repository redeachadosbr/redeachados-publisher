'use strict';
const $=id=>document.getElementById(id),money=n=>Number.isFinite(Number(n))?Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';
let results=[],busy=false;
let run=null,pollTimer=null,pollEpoch=0;
const pct=r=>100*(1-r.price/r.base);
function status(t){$('status').textContent=t;}
function progressId(){return crypto.randomUUID?crypto.randomUUID():Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');}
function showRun(){
 if(!run)return;
 const panel=$('runPanel'),total=run.total,done=run.done||0,pct=total?Math.floor(done*100/total):0;
 panel.hidden=false;panel.dataset.state=run.state||'running';
 $('runTitle').textContent=run.kind==='preview'?'Validação dos produtos':'Execução de descontos na Shopee';
 $('runPercent').textContent=total?pct+'%':'…';
 if(total)$('runBar').value=pct;else $('runBar').removeAttribute('value');
 $('runStage').textContent=(run.sku?'SKU '+run.sku+' · ':'')+(run.stage||'Iniciando');
 $('runCount').textContent=total?done+' / '+total+' processados':'Lendo planilha';
 $('runConfirmed').textContent=(run.kind==='preview'?'Validados: ':'Confirmados na Shopee: ')+(run.confirmed||0);
 $('runFailed').textContent=(run.kind==='preview'?'Bloqueados: ':'Não publicados: ')+(run.failed||0);
 $('runPending').textContent=run.kind==='execute'?'Sem confirmação: '+(run.uncertain||0)+' · Restantes: '+Math.max(0,(total||0)-done):'Revisão comercial: '+(run.review||0);
 $('runLog').textContent=(run.log||[]).join('\n');$('runLog').scrollTop=$('runLog').scrollHeight;
}
function beginRun(kind,total){run={kind,total,done:0,confirmed:0,failed:0,uncertain:0,state:'running',stage:'Iniciando',sku:null,log:[]};showRun();}
function endPoll(){pollEpoch++;if(pollTimer)clearInterval(pollTimer);pollTimer=null;}
function watchProgress(id,kind){
 endPoll();const epoch=pollEpoch;let waiting=false;
 const tick=async()=>{if(waiting)return;waiting=true;try{const d=await call('progress',{progressId:id});if(epoch!==pollEpoch||!run||run.kind!==kind||!d.progress)return;const p=d.progress;run.stage=p.stage||run.stage;run.sku=p.sku||null;if(kind==='preview'){run.total=p.total||run.total;run.done=p.done||0;run.confirmed=p.approved||0;run.failed=p.blocked||0;run.review=p.review||0;}showRun();}catch{}finally{waiting=false;}};
 pollTimer=setInterval(tick,900);void tick();
}
function appendRunLog(t){run.log.push(new Date().toLocaleTimeString('pt-BR')+' · '+t);showRun();}

function listingLink(x){const u=x.display?.listingUrl;return typeof u==='string'&&/^https:\/\/shopee\.com\.br\/product\/[1-9]\d*\/[1-9]\d*$/.test(u)?u:'';}
function uniqueLinks(rows){return [...new Set(rows.map(listingLink).filter(Boolean))];}
async function copyLinks(rows){const links=uniqueLinks(rows);if(!links.length)return;const value=links.join('\n');const out=$('copyStatus');try{await navigator.clipboard.writeText(value);out.textContent=links.length+' link(s) copiado(s).';}catch{const area=node('textarea');area.value=value;area.style.cssText='position:fixed;left:-9999px;top:0';document.body.append(area);area.select();let ok=false;try{ok=document.execCommand('copy');}catch{}area.remove();if(ok)out.textContent=links.length+' link(s) copiado(s).';else{const field=node('textarea');field.value=value;field.readOnly=true;field.rows=Math.min(links.length+1,10);field.style.width='100%';out.replaceChildren(node('span','','Selecione e copie os links abaixo:'),field);field.select();}}}
function eligible(x){return x.ready&&(!x.marketReview?.required||x.marketOverride===true||x.published);}
function needsReview(x){return x.ready&&x.marketReview?.required&&!x.marketOverride&&!x.published&&!x.done;}
function sync(){const selected=results.some(x=>eligible(x)&&x.selected&&!x.done);$('retryPending').disabled=busy||!results.some(x=>!x.published&&!x.running&&(x.done||!x.ready));$('publish').disabled=busy||results.some(x=>x.uncertain)||!selected||!$('fees').checked||!$('market').checked;$('preview').disabled=busy||!$('campaign').value;$('reloadCampaigns').disabled=busy;$('export').disabled=!results.length||busy;$('file').disabled=busy;$('supplierFile').disabled=busy;$('supplierSync').disabled=busy;$('campaign').disabled=busy;$('copyAllLinks').disabled=busy||!uniqueLinks(results).length;$('copySelectedLinks').disabled=busy||!uniqueLinks(results.filter(x=>x.selected)).length;}
function visible(x){const f=$('filter').value;return f==='all'||f==='high'&&pct(x.row)>=39.99999||f==='low'&&pct(x.row)<39.99999||f==='ready'&&eligible(x)&&!x.done||f==='review'&&needsReview(x)||f==='blocked'&&!x.ready||f==='published'&&x.published===true;}
function node(tag,cls,t){const el=document.createElement(tag);if(cls)el.className=cls;if(t!==undefined)el.textContent=t;return el;}
function render(){
 const body=$('rows');body.replaceChildren();
 for(const x of results.filter(visible)){
  const tr=document.createElement('tr'),r=x.row,d=x.display||{};if(x.running)tr.classList.add('running-row');
  const cell=(t,cls)=>{const el=node('td',cls,t);tr.append(el);return el;};
  const select=cell(),cb=document.createElement('input');cb.type='checkbox';cb.checked=!!x.selected;cb.disabled=busy||!eligible(x)||!!x.done;cb.setAttribute('aria-label','Selecionar SKU '+r.sku);cb.onchange=()=>{x.selected=cb.checked;sync();};select.append(cb);
  const product=node('div','product'),placeholder=()=>node('div','thumb placeholder','Sem foto confirmada');
  let thumb=placeholder();
  if(d.imageUrl){try{const url=new URL(d.imageUrl);if(url.protocol==='https:'&&!url.username&&!url.password){thumb=node('img','thumb');thumb.src=url.href;thumb.alt=d.imageSource==='variation'?'Foto da variação':'Foto do anúncio';thumb.title=thumb.alt;thumb.loading='lazy';thumb.referrerPolicy='no-referrer';thumb.onerror=()=>thumb.replaceWith(placeholder());}}catch{}}
  const info=node('div'),name=node('div','product-name',d.title||r.title||'SKU '+r.sku);name.title=name.textContent;info.append(name,node('span','product-meta','SKU '+r.sku+(r.shopeeSku!==r.sku?' · Shopee '+r.shopeeSku:'')));
  if(r.variation)info.append(node('span','product-meta','Variação: '+r.variation+(d.imageSource==='listing'?' · foto do anúncio':'')));
  const link=listingLink(x);if(link){const a=node('a','listing-link','Abrir na Shopee ↗');a.href=link;a.target='_blank';a.rel='noopener noreferrer';info.append(a);}product.append(thumb,info);cell().append(product);
  const ids=cell(undefined,'id-cell');ids.append(node('div','', 'Item: '+(r.itemId||'—')),node('span','sub','Modelo: '+(r.modelId==='0'?'Sem variação':r.modelId??'—')));
  const quantity=d.liveStock;cell(quantity===null||quantity===undefined?'—':String(quantity),quantity===0?'bad':'');
  const price=cell();price.append(node('div','price-old',money(r.base)),node('div','price-new',money(r.price)),node('span','sub','Economia '+money(r.base-r.price)));
  cell(pct(r).toFixed(2).replace('.',',')+'% OFF','discount-value');cell(money(r.cost));
  const financial=cell();if(x.calc)financial.append(node('div',x.calc.margin>=x.calc.floor?'good':'bad',x.calc.margin.toFixed(2).replace('.',',')+'%'),node('span','sub',money(x.calc.profit)+' líquido estimado'));else financial.textContent='—';
  const result=cell();result.append(node('div','result-label '+(x.uncertain||needsReview(x)?'warn':x.ready?'good':'bad'),x.running?'Executando…':x.published?'Confirmado na Shopee':x.uncertain?'Sem confirmação':x.done?'Não publicado':needsReview(x)?'Revisão comercial':x.marketOverride&&x.ready?'Liberado manualmente':x.ready?'Validado':'Bloqueado'),node('span','sub',x.message||(x.ready?x.promotion:x.error)||'—'));if(x.solution?.text){result.append(node('div','solution-label','Solução'),node('span','sub',x.solution.text));if(!x.published&&!x.running){const b=node('button','secondary solution-action',x.uncertain?'Conferir novamente':'Revalidar SKU');b.type='button';b.disabled=busy;b.onclick=()=>revalidatePending([x.row.sku]);result.append(b);if(x.solution.code==='supplier_stock'){const manual=node('button','market-override','Confirmar estoque WeDrop');manual.type='button';manual.disabled=busy;manual.onclick=()=>confirmSupplierStock(x);result.append(manual);}}}if(x.manualStock)result.append(node('span','sub','Estoque WeDrop confirmado manualmente: '+x.manualStock.quantity+' un. · válido até '+new Date(Date.parse(x.manualStock.checkedAt)+2*3600000).toLocaleString('pt-BR')));if(x.marketReview){const m=x.marketReview;result.append(node('span','sub','Referência da planilha: '+money(m.reference)),node('span',m.diff>0?'warn sub':'sub',(m.diff>=0?'+':'−')+money(Math.abs(m.diff))+' ('+(m.pct>=0?'+':'−')+Math.abs(m.pct).toFixed(2).replace('.',',')+'%) vs. referência'));if(m.note)result.append(node('span','sub',m.note));if(x.ready&&m.required&&!x.done){const b=node('button','market-override',x.marketOverride?'Revogar liberação':'Liberar manualmente');b.type='button';b.disabled=busy;b.onclick=()=>{if(busy)return;if(x.marketOverride){x.marketOverride=false;x.selected=false;}else if(confirm('Autorizar SKU '+r.sku+' por '+money(r.price)+', referência '+money(m.reference)+', diferença '+money(m.diff)+' ('+m.pct.toFixed(2)+'%). Lucro estimado '+money(x.calc.profit)+'. Isso não publica o desconto.')){x.marketOverride=true;}if(run?.kind==='preview'&&run.done===run.total){run.confirmed=results.filter(eligible).length;run.review=results.filter(needsReview).length;run.state=run.failed||run.review?'warning':'complete';showRun();}render();};result.append(b);}}body.append(tr);
 }
 if(!body.children.length){const tr=node('tr'),td=node('td','sub',results.length?'Nenhum produto neste filtro.':'Importe uma planilha para visualizar os produtos.');td.colSpan=9;tr.append(td);body.append(tr);}
 $('total').textContent=results.length;$('high').textContent=results.filter(x=>pct(x.row)>=39.99999).length;$('low').textContent=results.filter(x=>pct(x.row)<39.99999).length;$('ready').textContent=results.filter(eligible).length;$('review').textContent=results.filter(needsReview).length;$('blocked').textContent=results.filter(x=>!x.ready).length;sync();
 $('selectReady').disabled=busy||!results.some(x=>visible(x)&&eligible(x)&&!x.done);
}
$('copyAllLinks').onclick=()=>copyLinks(results);
$('copySelectedLinks').onclick=()=>copyLinks(results.filter(x=>x.selected));
$('filter').onchange=render;
$('selectReady').onclick=()=>{for(const x of results)if(visible(x)&&eligible(x)&&!x.done)x.selected=true;render();};
async function call(path,body){let r;try{r=await fetch('/api/shopee/bulk-discounts/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});}catch(err){const e=Error('Conexão interrompida. Confira a campanha antes de repetir.');e.uncertain=path==='execute';throw e;}const d=await r.json().catch(()=>({error:'Resposta inválida. Faça login no Manager.'}));if(!r.ok){const e=Error(d.error||'Erro HTTP '+r.status);e.uncertain=!!d.uncertain||(path==='execute'&&(r.status>=500||r.status===408));e.solution=d.solution;throw e;}return d;}
async function supplierRequest(path,body){
 const options=body===undefined?{cache:'no-store'}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)};
 const r=await fetch('/api/shopee/wedrop/'+path,options),d=await r.json().catch(()=>({error:'Resposta inválida do sincronizador WeDrop.'}));
 if(!r.ok||d.ok===false)throw Error(d.error||'Falha na sincronização WeDrop.');return d;
}
function supplierStatus(t){$('supplierStatus').textContent=t;}
async function loadSupplierStatus(){
 try{const d=await supplierRequest('auto/status');supplierStatus((d.savedAt?'Última importação completa: '+new Date(d.savedAt).toLocaleString('pt-BR')+' · ':'')+(d.feedConfigured?'Feed autorizado ativo: consulta automática quando necessária.':'Sem feed autorizado: use o catálogo original recente da WeDrop.'));}catch(e){supplierStatus('Não foi possível consultar o estado do catálogo: '+e.message);}
}
let uploadedSupplierFile=null;
async function importSelectedSupplier(){
 const file=$('supplierFile').files[0];if(!file||file===uploadedSupplierFile)return false;
 if(file.size>4000000)throw Error('Catálogo excede o limite de 4 MB.');
 if(!confirm('Confirme que este é o catálogo ORIGINAL da WeDrop, recém-exportado, com disponibilidade e custo. A importação atualiza somente a base de fornecedor, sem publicar descontos.'))throw Error('Importação do catálogo cancelada.');
 supplierStatus('Lendo catálogo original WeDrop…');
 if(run?.kind==='preview'){run.stage='Importando catálogo original WeDrop';showRun();}
 const converted=await supplierRequest('convert-excel',{base64:await base64(file),fileName:file.name,purpose:'catalog'});
 if(converted.recognizedLayout!==true||typeof converted.csv!=='string'||!converted.csv.trim())throw Error('Conversão do catálogo não retornou os dados esperados.');
 const inspected=await supplierRequest('preview',{csv:converted.csv});
 const headers=inspected.headers||inspected.preview?.headers||[];
 if(inspected.automaticLayout?.recognized!==true||!headers.some(h=>/disponibilidade/i.test(String(h))))throw Error('O catálogo precisa conter a coluna Disponibilidade; não será presumido estoque.');
 const d=await supplierRequest('auto/import',{csv:converted.csv,fileName:file.name});
 if(!d.stockImported)throw Error('O importador não confirmou a disponibilidade; confira o catálogo original.');
 uploadedSupplierFile=file;
 supplierStatus('Catálogo importado: '+(d.sourceRows??'—')+' linhas · '+(d.changedCosts??'—')+' custos alterados. Revalidação automática dos SKUs.');
 return true;
}
$('supplierSync').onclick=async()=>{
 if(busy)return;
 if($('file').files[0]&&$('campaign').value){await $('preview').onclick();return;}
 busy=true;sync();try{if($('supplierFile').files[0])await importSelectedSupplier();else{const d=await supplierRequest('auto/check',{});if(d.running)throw Error('Sincronização em andamento.');supplierStatus('Feed consultado: '+(d.sourceRows??'—')+' linhas.');}}catch(e){supplierStatus(e.message);}finally{busy=false;sync();}
};
$('supplierFile').onchange=()=>{uploadedSupplierFile=null;supplierStatus('Catálogo selecionado. Será importado antes da próxima validação.');};
function base64(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onerror=reject;r.onload=()=>resolve(String(r.result).split(',')[1]);r.readAsDataURL(file);});}
$('preview').onclick=async()=>{
 const file=$('file').files[0],discountId=$('campaign').value.trim();
 if(!file||!/^\d{1,16}$/.test(discountId)||file.size>1500000){status('Escolha Excel até 1,5 MB e selecione a campanha da lista.');return;}
 busy=true;results=[];$('copyStatus').textContent='';$('fees').checked=false;$('market').checked=false;render();
 beginRun('preview',null);run.stage='Lendo arquivo Excel';showRun();
 status('Consultando custos, estoque, margem e promoção na Shopee…');
 try{await importSelectedSupplier();const xlsx=await base64(file),id=progressId();watchProgress(id,'preview');
  const d=await call('preview',{discountId,xlsx,progressId:id});
  endPoll();if(d.supplierSync)supplierStatus(d.supplierSync.refreshed?'Feed WeDrop atualizado automaticamente · '+(d.supplierSync.sourceRows??'—')+' linhas.':(d.supplierSync.reason||'Feed não atualizou o catálogo')+' Selecione o catálogo original recente.');results=d.results.map(x=>({...x,selected:false,...(x.ready&&x.action==='already'?{published:true,done:true,message:'Já consta na campanha — preço confirmado pela API'}:{})}));$('filter').value='all';
  run.total=results.length;run.done=results.length;run.confirmed=results.filter(eligible).length;run.failed=results.filter(x=>!x.ready).length;run.review=results.filter(needsReview).length;run.state=run.failed||run.review?'warning':'complete';run.sku=null;run.stage='Validação concluída. Nenhum desconto enviado.';showRun();
  status('Conferência concluída. Selecione apenas os registros aprovados. Nenhum desconto enviado.');
 }catch(e){endPoll();run.state='warning';run.stage='Validação interrompida: '+e.message;showRun();status(e.message);}finally{endPoll();busy=false;render();}
};
$('publish').onclick=async()=>{
 const chosen=results.filter(x=>eligible(x)&&x.selected&&!x.done);
 if(results.some(x=>x.uncertain)){status('Existe envio sem confirmação. Importe e valide novamente para conferir a campanha antes de continuar.');return;}
 if(!chosen.length||!$('fees').checked||!$('market').checked||!confirm('Publicar '+chosen.length+' desconto(s) na campanha escolhida, sem alterar preço cheio?'))return;
 busy=true;beginRun('execute',chosen.length);render();let interrupted=false;
 try{
  for(const x of chosen){
   x.running=true;x.message='Revalidando antes de enviar';run.sku=x.row.sku;run.stage='Revalidando antes de enviar';showRun();render();
   status('Executando SKU '+x.row.sku+'…');
   const id=progressId();watchProgress(id,'execute');
   try{
    const d=await call('execute',{token:x.token,confirm:true,feesConfirmed:true,marketConfirmed:true,marketOverride:x.marketOverride===true,progressId:id});
    endPoll();x.done=true;
    if(d.verified===true){x.published=true;x.message=d.status==='already'?'Já constava na campanha — confirmado':d.autoResolved?'Variações revalidadas automaticamente — preço confirmado na Shopee':'Preço confirmado pela leitura da campanha';x.solution=null;run.confirmed++;}
    else{x.uncertain=true;x.ready=false;x.message='Envio sem confirmação. Confira a campanha antes de repetir.';x.solution={code:'verify_campaign',text:'Consultar a campanha novamente antes de reenviar.'};run.uncertain++;interrupted=true;}
   }catch(e){endPoll();x.message=e.message;x.solution=e.solution||{code:e.uncertain?'verify_campaign':'revalidate',text:e.uncertain?'Consultar a campanha antes de repetir.':'Revalidar os dados atuais antes de executar novamente.'};x.ready=false;x.done=true;if(e.uncertain){x.uncertain=true;run.uncertain++;interrupted=true;}else run.failed++;}
   finally{x.running=false;run.done++;run.sku=null;run.stage=x.message;appendRunLog('SKU '+x.row.sku+' — '+x.message);render();}
   if(interrupted)break;
  }
  run.state=interrupted||run.failed?'warning':'complete';
  run.stage=interrupted?'Lote interrompido: confira a campanha antes de repetir.':run.confirmed===chosen.length?'Todos os descontos selecionados foram confirmados na Shopee.':'Lote concluído com pendências.';
  showRun();status(run.stage+' Confirmados: '+run.confirmed+' de '+chosen.length+'.');
 }finally{endPoll();busy=false;render();}
};
async function confirmSupplierStock(x){
 if(busy)return;
 const file=$('file').files[0];if(!file){status('Selecione a planilha original.');return;}
 const raw=prompt('SKU '+x.row.sku+' — Quantidade DISPONÍVEL conferida agora no painel WeDrop:');if(raw===null)return;
 const quantity=Number(raw);if(!Number.isInteger(quantity)||quantity<=0||quantity>100000){status('Informe uma quantidade inteira positiva.');return;}
 const costRaw=prompt('Custo unitário atual exibido na WeDrop (R$):',String(x.row.cost).replace('.',','));if(costRaw===null)return;
 const unitCost=Number(costRaw.trim().replace(',','.'));if(!Number.isFinite(unitCost)||unitCost<=0){status('Custo inválido.');return;}
 const evidence=prompt('Identifique a evidência da consulta atual (ex.: print do painel WeDrop, data e hora).');if(evidence===null)return;
 if(evidence.trim().length<10||evidence.length>500){status('Descreva a evidência em 10 a 500 caracteres.');return;}
 if(!confirm('Confirmar '+quantity+' unidade(s) do SKU '+x.row.sku+' por '+money(unitCost)+' conforme consulta atual? Válido por 2 horas. Não altera saldo Shopee nem publica desconto.'))return;
 busy=true;render();let ok=false;
 try{const d=await call('confirm-stock',{xlsx:await base64(file),sku:x.row.sku,quantity,unitCost,evidence:evidence.trim(),confirm:true});status('Estoque confirmado manualmente: '+d.quantity+' unidades. Revalidando SKU…');ok=true;}
 catch(e){status(e.message);}finally{busy=false;render();}
 if(ok)await revalidatePending([x.row.sku]);
}
async function revalidatePending(skus){
 if(busy)return;
 const targets=new Set(skus||results.filter(x=>!x.published&&!x.running&&(x.done||!x.ready)).map(x=>x.row.sku));
 const file=$('file').files[0],discountId=$('campaign').value.trim();
 if(!targets.size)return;
 if(!file||!discountId){status('Selecione novamente a planilha e a campanha.');return;}
 busy=true;render();beginRun('preview',targets.size);
 run.stage='Revalidando somente as pendências';showRun();
 try{
  await importSelectedSupplier();const xlsx=await base64(file),id=progressId();watchProgress(id,'preview');
  const d=await call('preview',{discountId,xlsx,skus:[...targets],progressId:id});endPoll();
  if(d.supplierSync)supplierStatus(d.supplierSync.refreshed?'Feed WeDrop atualizado automaticamente.':d.supplierSync.reason||'Feed não atualizado.');
  const updates=new Map(d.results.map(x=>[x.row.sku,{...x,selected:false,...(x.ready&&x.action==='already'?{published:true,done:true,message:'Já consta na campanha — preço confirmado pela API'}:{})}]));
  results=results.map(x=>{const y=updates.get(x.row.sku);if(!y)return x;y.selected=eligible(y)&&!y.done;return y;});
  const refreshed=[...updates.values()];run.total=targets.size;run.done=refreshed.length;run.confirmed=refreshed.filter(eligible).length;run.failed=refreshed.filter(x=>!x.ready).length;run.review=refreshed.filter(needsReview).length;run.state=run.failed||run.review?'warning':'complete';run.sku=null;run.stage='Revalidação das pendências concluída. Nenhum desconto enviado.';showRun();status('Revalidados '+refreshed.length+' SKU(s). As demais validações foram preservadas. Confira os selecionados e publique quando desejar.');
 }catch(e){endPoll();run.state='warning';run.stage='Revalidação interrompida: '+e.message;showRun();status(e.message);}finally{endPoll();busy=false;render();}
}
$('retryPending').onclick=()=>revalidatePending();
for(const id of ['fees','market'])$(id).onchange=sync;
$('export').onclick=()=>{const clean=x=>{let s=String(x??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const lines=[['sku','item_id','model_id','preco','desconto_pct','margem_pct','resultado','link_shopee','referencia_mercado','diferenca_reais','diferenca_pct','liberacao_manual'],...results.map(x=>[x.row.sku,x.row.itemId,x.row.modelId,x.row.price,pct(x.row).toFixed(2),x.calc?.margin?.toFixed(2),x.message||x.error||'validado',listingLink(x),x.marketReview?.reference,x.marketReview?.diff,x.marketReview?.pct?.toFixed(2),x.marketOverride?'SIM':'NAO'])].map(row=>row.map(clean).join(';')).join('\r\n');const url=URL.createObjectURL(new Blob(['\ufeff',lines],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='resultado-descontos.csv';a.click();URL.revokeObjectURL(url);};
async function loadCampaigns(){busy=true;results=[];render();status('Consultando campanhas na Shopee…');const sel=$('campaign');sel.replaceChildren(new Option('Selecione a campanha',''));try{const data=await call('campaigns',{});for(const c of data.campaigns)sel.append(new Option(c.name+' · '+(c.status==='ongoing'?'Ativa':'Agendada'),c.id));if(data.campaigns.length===1)sel.value=data.campaigns[0].id;status(data.campaigns.length?data.campaigns.length+' campanha(s) encontradas. '+(data.warnings||[]).join(' | '):'Nenhuma campanha disponível. Crie uma Minha Promoção na Shopee.');}catch(e){status(e.message);}finally{busy=false;sync();}}
$('reloadCampaigns').onclick=loadCampaigns;
$('campaign').onchange=()=>{results=[];run=null;$('runPanel').hidden=true;render();};
$('file').onchange=()=>{results=[];run=null;$('runPanel').hidden=true;render();};
loadCampaigns();void loadSupplierStatus();