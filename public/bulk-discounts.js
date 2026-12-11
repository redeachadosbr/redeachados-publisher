'use strict';
const $=id=>document.getElementById(id),money=n=>Number.isFinite(Number(n))?Number(n).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';
let results=[],busy=false;
const pct=r=>100*(1-r.price/r.base);
function status(t){$('status').textContent=t;}
function listingLink(x){const u=x.display?.listingUrl;return typeof u==='string'&&/^https:\/\/shopee\.com\.br\/product\/[1-9]\d*\/[1-9]\d*$/.test(u)?u:'';}
function uniqueLinks(rows){return [...new Set(rows.map(listingLink).filter(Boolean))];}
async function copyLinks(rows){const links=uniqueLinks(rows);if(!links.length)return;const value=links.join('\n');const out=$('copyStatus');try{await navigator.clipboard.writeText(value);out.textContent=links.length+' link(s) copiado(s).';}catch{const area=node('textarea');area.value=value;area.style.cssText='position:fixed;left:-9999px;top:0';document.body.append(area);area.select();let ok=false;try{ok=document.execCommand('copy');}catch{}area.remove();if(ok)out.textContent=links.length+' link(s) copiado(s).';else{const field=node('textarea');field.value=value;field.readOnly=true;field.rows=Math.min(links.length+1,10);field.style.width='100%';out.replaceChildren(node('span','','Selecione e copie os links abaixo:'),field);field.select();}}}
function sync(){const selected=results.some(x=>x.ready&&x.selected&&!x.done);$('publish').disabled=busy||!selected||!$('fees').checked||!$('market').checked;$('preview').disabled=busy||!$('campaign').value;$('reloadCampaigns').disabled=busy;$('export').disabled=!results.length||busy;$('file').disabled=busy;$('campaign').disabled=busy;$('copyAllLinks').disabled=busy||!uniqueLinks(results).length;$('copySelectedLinks').disabled=busy||!uniqueLinks(results.filter(x=>x.selected)).length;}
function visible(x){const f=$('filter').value;return f==='all'||f==='high'&&pct(x.row)>=39.99999||f==='low'&&pct(x.row)<39.99999||f==='ready'&&x.ready&&!x.done||f==='blocked'&&!x.ready||f==='published'&&x.published===true;}
function node(tag,cls,t){const el=document.createElement(tag);if(cls)el.className=cls;if(t!==undefined)el.textContent=t;return el;}
function render(){
 const body=$('rows');body.replaceChildren();
 for(const x of results.filter(visible)){
  const tr=document.createElement('tr'),r=x.row,d=x.display||{};
  const cell=(t,cls)=>{const el=node('td',cls,t);tr.append(el);return el;};
  const select=cell(),cb=document.createElement('input');cb.type='checkbox';cb.checked=!!x.selected;cb.disabled=busy||!x.ready||!!x.done;cb.setAttribute('aria-label','Selecionar SKU '+r.sku);cb.onchange=()=>{x.selected=cb.checked;sync();};select.append(cb);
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
  const result=cell();result.append(node('div','result-label '+(x.ready?'good':'bad'),x.published?'Publicado':x.ready?'Validado':'Bloqueado'),node('span','sub',x.message||(x.ready?x.promotion:x.error)||'—'));body.append(tr);
 }
 if(!body.children.length){const tr=node('tr'),td=node('td','sub',results.length?'Nenhum produto neste filtro.':'Importe uma planilha para visualizar os produtos.');td.colSpan=9;tr.append(td);body.append(tr);}
 $('total').textContent=results.length;$('high').textContent=results.filter(x=>pct(x.row)>=39.99999).length;$('low').textContent=results.filter(x=>pct(x.row)<39.99999).length;$('ready').textContent=results.filter(x=>x.ready).length;$('blocked').textContent=results.filter(x=>!x.ready).length;sync();
 $('selectReady').disabled=busy||!results.some(x=>visible(x)&&x.ready&&!x.done);
}
$('copyAllLinks').onclick=()=>copyLinks(results);
$('copySelectedLinks').onclick=()=>copyLinks(results.filter(x=>x.selected));
$('filter').onchange=render;
$('selectReady').onclick=()=>{for(const x of results)if(visible(x)&&x.ready&&!x.done)x.selected=true;render();};
async function call(path,body){let r;try{r=await fetch('/api/shopee/bulk-discounts/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});}catch(err){const e=Error('Conexão interrompida. Confira a campanha antes de repetir.');e.uncertain=path==='execute';throw e;}const d=await r.json().catch(()=>({error:'Resposta inválida. Faça login no Manager.'}));if(!r.ok){const e=Error(d.error||'Erro HTTP '+r.status);e.uncertain=!!d.uncertain||(path==='execute'&&(r.status>=500||r.status===408));throw e;}return d;}
function base64(file){return new Promise((resolve,reject)=>{const r=new FileReader();r.onerror=reject;r.onload=()=>resolve(String(r.result).split(',')[1]);r.readAsDataURL(file);});}
$('preview').onclick=async()=>{const file=$('file').files[0],discountId=$('campaign').value.trim();if(!file||!/^\d{1,16}$/.test(discountId)||file.size>1500000){status('Escolha Excel até 1,5 MB e selecione a campanha da lista.');return;}busy=true;results=[];$('copyStatus').textContent='';$('fees').checked=false;$('market').checked=false;render();status('Consultando custos, estoque, margem e promoção na Shopee…');try{const d=await call('preview',{discountId,xlsx:await base64(file)});results=d.results.map(x=>({...x,selected:false}));$('filter').value='all';status('Conferência concluída. Selecione apenas os registros aprovados. Nenhum desconto enviado.');}catch(e){status(e.message);}finally{busy=false;render();}};
$('publish').onclick=async()=>{const chosen=results.filter(x=>x.ready&&x.selected&&!x.done);if(!chosen.length||!$('fees').checked||!$('market').checked||!confirm('Publicar '+chosen.length+' desconto(s) na campanha escolhida, sem alterar preço cheio?'))return;busy=true;render();let confirmed=0;try{for(const x of chosen){status('Publicando SKU '+x.row.sku+'…');try{const d=await call('execute',{token:x.token,confirm:true,feesConfirmed:true,marketConfirmed:true});x.message=d.verified?'Confirmado na Shopee':'Confirmação pendente';x.done=true;x.published=d.verified===true;confirmed+=d.verified?1:0;}catch(e){x.message=e.message;x.ready=false;x.done=true;if(e.uncertain){status('Lote interrompido: envio incerto. Confirmados: '+confirmed+'. Confira a campanha na Shopee.');return;}}render();}status('Lote encerrado. Confirmados: '+confirmed+' de '+chosen.length+'.');}finally{busy=false;render();}};
for(const id of ['fees','market'])$(id).onchange=sync;
$('export').onclick=()=>{const clean=x=>{let s=String(x??'');if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const lines=[['sku','item_id','model_id','preco','desconto_pct','margem_pct','resultado','link_shopee'],...results.map(x=>[x.row.sku,x.row.itemId,x.row.modelId,x.row.price,pct(x.row).toFixed(2),x.calc?.margin?.toFixed(2),x.message||x.error||'validado',listingLink(x)])].map(row=>row.map(clean).join(';')).join('\r\n');const url=URL.createObjectURL(new Blob(['\ufeff',lines],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='resultado-descontos.csv';a.click();URL.revokeObjectURL(url);};
async function loadCampaigns(){busy=true;results=[];render();status('Consultando campanhas na Shopee…');const sel=$('campaign');sel.replaceChildren(new Option('Selecione a campanha',''));try{const data=await call('campaigns',{});for(const c of data.campaigns)sel.append(new Option(c.name+' · '+(c.status==='ongoing'?'Ativa':'Agendada'),c.id));if(data.campaigns.length===1)sel.value=data.campaigns[0].id;status(data.campaigns.length?data.campaigns.length+' campanha(s) encontradas. '+(data.warnings||[]).join(' | '):'Nenhuma campanha disponível. Crie uma Minha Promoção na Shopee.');}catch(e){status(e.message);}finally{busy=false;sync();}}
$('reloadCampaigns').onclick=loadCampaigns;
$('campaign').onchange=()=>{results=[];render();};
$('file').onchange=()=>{results=[];render();};
loadCampaigns();