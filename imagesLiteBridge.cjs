'use strict';
const crypto=require('node:crypto');
const LITE='https://redeachados-imagens-lite.onrender.com';
const hash=x=>crypto.createHash('sha256').update(x).digest('base64url');
const random=()=>crypto.randomBytes(32).toString('hex');
function install(app,{kind,authorize,identity,data}){
 const codes=new Map(),grants=new Map();const ttl=2*3600000;
 const prune=()=>{for(const m of [codes,grants])for(const [k,v] of m)if(v.exp<Date.now())m.delete(k);};
 const deny=(res,status,msg)=>res.status(status).json({error:msg});
 app.get('/images-lite/connect',async(req,res)=>{
  res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');
  const challenge=String(req.query.challenge||''),state=String(req.query.state||'');
  if(!/^[A-Za-z0-9_-]{43}$/.test(challenge)||!(/^[a-f0-9]{64}$/.test(state)))return deny(res,400,'Solicitação inválida.');
  if(!authorize(req))return res.status(401).send('Entre como administrador neste aplicativo e retorne ao Imagens Lite para conectar. <a href="/">Abrir aplicativo</a>');
  try{prune();if(codes.size>=30)return deny(res,429,'Muitas solicitações.');const owner=await identity(req);const code=random();codes.set(code,{challenge,owner,exp:Date.now()+120000});return res.redirect(LITE+'/auth/bridge/'+kind+'?'+new URLSearchParams({code,state}));}catch(e){return deny(res,503,'Conta ainda não conectada neste aplicativo.');}
 });
 app.post('/images-lite/redeem',(req,res)=>{
  res.set('Cache-Control','no-store');prune();
  const code=String(req.body?.code||''),verifier=String(req.body?.verifier||''),r=codes.get(code);
  if(!r||!(/^[a-f0-9]{64}$/.test(verifier))||hash(verifier)!==r.challenge)return deny(res,403,'Autorização inválida.');
  codes.delete(code);if(grants.size>=20)return deny(res,429,'Limite de sessões.');const grant=random();grants.set(grant,{owner:r.owner,exp:Date.now()+ttl});return res.json({grant,owner:r.owner,expiresIn:ttl/1000});
 });
 app.get('/images-lite/data',async(req,res)=>{
  res.set('Cache-Control','no-store');prune();const grant=String(req.get('Authorization')||'').replace(/^Bearer /,'');const r=grants.get(grant);
  if(!r)return deny(res,401,'Conexão expirada. Reconecte o Imagens Lite.');
  try{return res.json(await data(req,r.owner));}catch(e){return deny(res,503,'Consulta indisponível ou conta alterada. Reconecte e tente novamente.');}
 });
}
module.exports={install};
