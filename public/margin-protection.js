'use strict';
const $=id=>document.getElementById(id),root='/api/shopee/margin-protection';
let rows=[],results=[],selected=new Set(),busy=false,stop=false,activeCampaign='';
let savedCount=0,checkedCount=0;
const key=r=>r.itemId+':'+r.modelId;
const brl=n=>Number.isFinite(n)?n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';
const pct=n=>Number.isFinite(n)?n.toFixed(2).replace('.',',')+'%':'—';
const labels={maintain:'Manter',correct:'Corrigir desconto',remove_only:'Retirar desconto',base_insufficient:'Preço cheio insuficiente',manual_range:'Revisão manual',blocked:'Bloqueado'};
function status(s){$('status').textContent=s;}
function log(s){$('log').textContent+=new Date().toLocaleTimeString('pt-BR')+' · '+s+'\n';}
async function api(path,body){
 const r=await fetch(root+path,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 let data;try{data=await r.json();}catch{throw Error('Resposta inválida. Verifique sua sessão no Manager.');}
 if(!r.ok||!data.ok){const e=Error(data.error||data.message||'Falha na API');e.uncertain=data.uncertain===true;throw e;}return data;
}
// Separate approval for EAN repairs; never include them in discount batches.
const eanSelect=document.createElement('button'),eanApply=document.createElement('button');
eanSelect.textContent='Selecionar EANs corrigíveis';eanSelect.className='secondary';
eanApply.textContent='Corrigir EANs via API';eanApply.className='secondary';
$('selectUpdates').after(eanSelect);$('apply').after(eanApply);
eanSelect.onclick=()=>{selected=new Set(rows.filter(r=>r.tokens?.ean&&!r.done).map(key));render();};
eanApply.onclick=()=>execute('ean');
function controls(){
 for(const id of ['scan','scanAll','restore','newScan','campaign','ids','skus'])$(id).disabled=busy;
 $('stop').disabled=!busy;$('selectUpdates').disabled=busy||!rows.some(r=>r.tokens?.update&&!r.done);$('clear').disabled=busy||!selected.size;
 $('export').disabled=busy||!rows.length;
 const picked=rows.filter(r=>selected.has(key(r))&&!r.done);
 const ok=!busy&&$('fees').checked&&$('identity').checked;
 $('apply').disabled=!ok||!picked.length||picked.some(r=>!r.tokens?.update);
 $('remove').disabled=!ok||!picked.length||picked.some(r=>!r.tokens?.remove);
 eanSelect.disabled=busy||!rows.some(r=>r.tokens?.ean&&!r.done);eanApply.disabled=!ok||!picked.length||picked.some(r=>!r.tokens?.ean);
}
function td(tr,value,cls){const cell=document.createElement('td');cell.textContent=value??'—';if(cls)cell.className=cls;tr.append(cell);return cell;}
function small(cell,value){const s=document.createElement('small');s.textContent=value;cell.append(s);}
function render(){
 const tbody=$('rows');tbody.replaceChildren();
 for(const r of rows){
  const tr=document.createElement('tr'),sel=td(tr,'');const input=document.createElement('input');input.type='checkbox';input.checked=selected.has(key(r));input.disabled=busy||r.done||!Object.keys(r.tokens||{}).length;input.setAttribute('aria-label','Selecionar '+(r.sku||r.itemId));input.onchange=()=>{if(input.checked)selected.add(key(r));else selected.delete(key(r));controls();};sel.append(input);
  const p=td(tr,r.title||r.sku||'Anúncio');small(p,[r.sku,r.variation,'Item '+r.itemId,'Modelo '+r.modelId].filter(Boolean).join(' · '));
  td(tr,r.stock??'—');td(tr,brl(r.cost),'price');td(tr,brl(r.original),'price');td(tr,brl(r.done&&r.status==='correct'&&r.appliedAction==='update'?r.proposed:r.current),'price');td(tr,brl(r.proposed),'price');
  const m=td(tr,pct(r.done&&r.appliedAction==='update'?r.after?.margin:r.before?.margin)+' → '+pct(r.after?.margin),'price');if(r.atBase)small(m,'Sem desconto: '+pct(r.atBase.margin));
  const out=td(tr,r.done?'Confirmado':labels[r.status]||r.status,r.done||r.status==='maintain'?'good':r.status==='correct'?'warning':'bad');
  if(r.reason)small(out,r.reason);if(r.tokens?.ean)small(out,'EAN corrigível via API após confirmar identidade e quantidade.');if(r.tokens?.remove)small(out,'Retirada permitida na prévia');if(r.identityReview)small(out,'Conferir identidade e quantidade');if(r.failure)small(out,r.failure);
  tbody.append(tr);
 }
 $('total').textContent=rows.length;$('maintain').textContent=rows.filter(r=>r.status==='maintain').length;$('correct').textContent=rows.filter(r=>r.status==='correct'&&!r.done).length;$('blocked').textContent=rows.filter(r=>!['maintain','correct'].includes(r.status)&&!r.done).length;$('verified').textContent=results.filter(r=>r.verified).length;controls();
}
const split=s=>[...new Set(s.trim().split(/[\s,;]+/).filter(Boolean))];
function resetView(){
 rows=[];results=[];selected.clear();$('fees').checked=false;$('identity').checked=false;$('log').textContent='';$('feesDetail').textContent='Ainda não consultadas.';savedCount=0;checkedCount=0;render();
}
function showReport(d,id,skus=[],historical=false){
 if(d.settings)$('feesDetail').textContent=JSON.stringify(d.settings,null,2);
 const found=(d.rows||[]).filter(r=>!skus.length||skus.includes(String(r.sku||'').toUpperCase())).map(r=>({...r,settings:d.settings,...(historical?{tokens:{},failure:'Análise anterior: atualizar este anúncio antes de aplicar.'}:{})}));
 if(!found.length)rows.push({itemId:id,modelId:'—',title:d.title,status:'blocked',reason:d.message||'Nenhum SKU selecionado confirmado nesta promoção.'});else rows.push(...found);
}
async function restore(){
 if(busy)return;busy=true;stop=false;resetView();activeCampaign=$('campaign').value.trim();
 try{
  if(!/^\d+$/.test(activeCampaign))throw Error('Informe o ID da campanha.');
  status('Recuperando análise salva no banco...');
  const data=await api('/checkpoints',{discountId:activeCampaign});
  const records=data.records||[];
  for(const entry of records)showReport(entry.report,entry.itemId,[],!entry.usable);
  savedCount=records.length;checkedCount=records.filter(x=>x.usable).length;
  $('progress').max=Math.max(1,savedCount);$('progress').value=savedCount;
  status(savedCount?'Recuperados '+savedCount+' anúncios salvos · '+checkedCount+' reutilizáveis · '+(savedCount-checkedCount)+' precisam atualizar. Clique em Continuar análise para consultar apenas os pendentes.':'Não há análise salva para esta promoção. Clique em Continuar análise.');
 }catch(e){status('Não foi possível recuperar: '+e.message);}finally{busy=false;render();}
}
async function scan(all,force=false){
 if(busy)return;
 if(force&&!confirm('Reconsultar todos os anúncios? A análise anterior permanece salva até cada nova consulta ser concluída.'))return;
 busy=true;stop=false;resetView();
 try{
  activeCampaign=$('campaign').value.trim();let ids=split($('ids').value),skus=all?[]:split($('skus').value).map(s=>s.toUpperCase());
  if(!/^\d+$/.test(activeCampaign))throw Error('Informe o ID da campanha.');
  status('Recuperando progresso salvo...');
  const data=await api('/checkpoints',{discountId:activeCampaign});
  const saved=new Map((data.records||[]).map(x=>[String(x.itemId),x]));
  if(all){
   if(force||![...saved.values()].some(x=>x.usable)){
    status('Atualizando custos WeDrop antes da análise...');
    try{
     const refresh=await api('/refresh',{});
     if(refresh.refreshed)log('WeDrop atualizado: '+refresh.sourceRows+' registros; '+refresh.changedCosts+' custos alterados (total do feed).');
     else log('Atualização automática indisponível: '+(refresh.reason||'sem confirmação')+'. Custos com mais de 48 h serão bloqueados.');
    }catch(e){log('Falha na atualização automática: '+e.message);}
   }
   status('Consultando IDs da promoção...');ids=(await api('/items',{discountId:activeCampaign})).itemIds.map(String);
  }
  if(!ids.length||ids.some(x=>!/^\d+$/.test(x)))throw Error('Informe IDs válidos.');
  $('progress').max=ids.length;$('progress').value=0;
  const reuse=force?[]:ids.filter(id=>saved.get(id)?.usable);
  for(const id of reuse)showReport(saved.get(id).report,id,skus);
  savedCount=reuse.length;checkedCount=reuse.length;
  $('progress').value=checkedCount;render();
  const pending=force?ids:ids.filter(id=>!saved.get(id)?.usable);
  log('Recuperados '+reuse.length+' anúncios · '+pending.length+' pendentes de consulta.');
  for(const id of pending){
   if(stop)break;
   status('Consultando anúncio '+(checkedCount+1)+'/'+ids.length+' · '+id+' · '+savedCount+' salvos no banco');
   try{
    let d;for(let attempt=0;;attempt++){try{d=await api('/inspect',{discountId:activeCampaign,itemId:id,checkpoint:true});break;}catch(e){if(stop||attempt>=2||!/timeout|aborted|error_server|resposta inválida|failed to fetch|try late/i.test(e.message))throw e;await new Promise(resolve=>setTimeout(resolve,1000*(2**attempt)));}}
    showReport(d,id,skus);
    if(d.saved)savedCount++;else{log('Resultado exibido, mas não salvo: '+(d.saveError||'sem confirmação')+'. Exporte antes de fechar.');stop=true;}
   }catch(e){rows.push({itemId:id,modelId:'—',status:'blocked',reason:e.message});log(id+' · consulta não salva: '+e.message);}
   checkedCount++;$('progress').value=checkedCount;render();
  }
  if(!stop&&skus.length){const seen=new Set(rows.map(r=>String(r.sku||'').toUpperCase()));for(const sku of skus)if(!seen.has(sku))rows.push({itemId:'—',modelId:sku,sku,status:'blocked',reason:'SKU não localizado na campanha consultada.'});}
  status((stop?'Análise interrompida.':'Análise finalizada.')+' '+savedCount+'/'+ids.length+' anúncios salvos no banco. '+(ids.length-savedCount)+' ainda precisam de consulta.');render();
 }catch(e){status(e.message);}finally{busy=false;render();}
}
function stableJson(value){return JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);}
function comparable(r){const {tokens,settings,done,failure,...rest}=r;return stableJson({rest,settings});}
async function execute(action){
 if(busy)return;const picked=rows.filter(r=>selected.has(key(r))&&!r.done);
 if(!$('fees').checked||!$('identity').checked||!picked.length||picked.some(r=>!r.tokens?.[action]))return;
 if(!confirm(action==='ean'?'Corrigir EAN de '+picked.length+' variações? Confirme que produto, embalagem e quantidade correspondem exatamente à WeDrop.':action==='remove'?'Retirar '+picked.length+' variações desta promoção? O preço cheio e o estoque serão preservados.':'Reduzir descontos de '+picked.length+' variações selecionadas?'))return;
 busy=true;stop=false;render();$('progress').max=picked.length;$('progress').value=0;
 try{
  for(let i=0;i<picked.length&&!stop;i++){
   const r=picked[i];status('Revalidando '+r.sku+' · '+(i+1)+'/'+picked.length);
   // New token for each variation; earlier writes may have changed sibling prices.
   // No write if the approved target, stock, costs or settings have changed.
   try{
    const fresh=await api('/inspect',{discountId:activeCampaign,itemId:r.itemId});
    const row=fresh.rows.find(x=>key(x)===key(r));
    if(!row||comparable({...row,settings:fresh.settings})!==comparable(r)||!row.tokens?.[action])throw Error('A prévia mudou. Reanalise antes de aplicar.');
    const out=await api('/execute',{token:row.tokens[action],confirm:true,feesConfirmed:true,identityConfirmed:true});
    if(!out.verified)throw Error('Envio sem confirmação.');
    results.push(out.audit);selected.delete(key(r));log(r.sku+' · '+out.message);
    if(action==='ean'){
     // Reload the row and require separate approval for any discount change.
     try{const next=await api('/inspect',{discountId:activeCampaign,itemId:r.itemId});const current=next.rows.find(x=>key(x)===key(r));if(!current)throw Error('Variação não localizada');rows[rows.indexOf(r)]={...current,settings:next.settings};}
     catch(e){r.tokens={};r.failure='EAN confirmado; reanalise a margem: '+e.message;}
    }else{r.done=true;r.appliedAction=action;}
   }catch(e){r.failure=e.message;results.push({itemId:r.itemId,modelId:r.modelId,sku:r.sku,action,verified:false,error:e.message,uncertain:!!e.uncertain});log(r.sku+' · '+e.message);status('Lote interrompido. Confira a promoção antes de tentar novamente.');stop=true;break;}
   $('progress').value=i+1;render();
  }
  if(!stop)status('Lote finalizado. As alterações confirmadas aparecem na tabela.');else if(!$('status').textContent.includes('interrompido'))status('Lote interrompido pelo usuário.');
 }finally{busy=false;render();}
}
$('scan').onclick=()=>scan(false);$('scanAll').onclick=()=>scan(true);$('restore').onclick=restore;$('newScan').onclick=()=>scan(true,true);$('stop').onclick=()=>{stop=true;};
$('selectUpdates').onclick=()=>{selected=new Set(rows.filter(r=>r.tokens?.update&&!r.done).map(key));render();};
$('clear').onclick=()=>{selected.clear();render();};
for(const id of ['campaign','ids','skus'])$(id).addEventListener('input',()=>{if(busy)return;rows=[];results=[];selected.clear();$('fees').checked=false;$('identity').checked=false;status('Filtro alterado. Recupere ou continue a análise salva; o histórico permanece no banco.');render();});
$('fees').onchange=controls;$('identity').onchange=controls;$('apply').onclick=()=>execute('update');$('remove').onclick=()=>execute('remove');
$('export').onclick=()=>{const data={campaign:activeCampaign,exportedAt:new Date().toISOString(),rows:rows.map(({tokens,...r})=>r),results};const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));a.href=url;a.download='protecao-margens-'+activeCampaign+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
render();
restore();
