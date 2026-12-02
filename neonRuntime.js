// Private compatibility bridge for the existing server-side Supabase-shaped calls.
// No database API or service credentials are exposed through the public Express app.
import {spawn} from 'node:child_process';
import crypto from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
const buckets=new Set(['shopee-optimizer-images','shopee-optimizer-videos','shopee-optimizer-supplier-evidence']);
const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const err=(status,message)=>json({message},status);
const local='http://127.0.0.1:3001';
export const neonActive=(env=process.env)=>env.NEON_RUNTIME_MODE==='active';
export function resolvePrivateMediaUrl(base,relative,env=process.env){
 const value=String(relative||'');
 if(value.startsWith('/object/sign/'))return base+'/storage/v1'+value;
 if(value.startsWith('/storage/v1/object/sign/'))return base+value;
 if(neonActive(env)&&env.NEON_STORAGE_ENDPOINT){
  try{const u=new URL(value),ep=new URL(env.NEON_STORAGE_ENDPOINT);
   if(u.protocol==='https:'&&u.origin===ep.origin&&u.searchParams.has('X-Amz-Signature'))return u.href;
  }catch{}
 }
 throw Error('URL de prévia privada inválida.');
}
export function makeNeonFetch({legacyUrl,legacyKeys,baseFetch,storage,restOrigin=local}){
 const origin=new URL(legacyUrl).origin, keys=new Set(legacyKeys.filter(Boolean));
 return async function(input,init={}){
  let u;try{u=new URL(input instanceof Request?input.url:input);}catch{return baseFetch(input,init);}
  if(u.origin!==origin||!/^\/(?:rest|storage)\/v1(?:\/|$)/.test(u.pathname))return baseFetch(input,init);
  const request=input instanceof Request?input:null;
  const headers=new Headers(init.headers??request?.headers);
  const method=String(init.method??request?.method??'GET').toUpperCase();
  const body=init.body??request?.body;
  const signal=init.signal??request?.signal;
  if(!keys.has(headers.get('apikey'))&&!keys.has(String(headers.get('Authorization')||'').replace(/^Bearer\s+/i,'')))
    return err(401,'Acesso interno não autorizado.');
  if(u.pathname.startsWith('/rest/v1/')){
   const resource=u.pathname.slice('/rest/v1/'.length);
   if(!/^(?:shopee_[a-z_]+|publisher_shopee_catalog_snapshots|rpc\/swap_shopee_optimizer_images)$/.test(resource))
    return err(404,'Recurso não migrado para o banco Shopee.');
   headers.delete('apikey');headers.delete('Authorization');headers.delete('host');headers.delete('content-length');
   const options={...init,method,headers,signal};
   if(body!=null&&!['GET','HEAD'].includes(method)){options.body=body;if(body instanceof ReadableStream)options.duplex='half';}
   else delete options.body;
   // Do not follow unexpected redirects: the private DB is loopback only.
   options.redirect='error';
   return baseFetch(restOrigin+'/'+resource+u.search,options);
  }
  if(u.pathname.startsWith('/storage/v1/object/'))return storage(u,{method,headers,body,signal});
  return err(404,'Operação não suportada.');
 };
}
export function parseStoragePath(path){
 const prefix='/storage/v1/object/';
 if(!path.startsWith(prefix))return null;
 const parts=path.slice(prefix.length).split('/');
 let mode='object';
 if(['sign','authenticated'].includes(parts[0]))mode=parts.shift();
 const bucket=parts.shift();if(!buckets.has(bucket))return null;
 let key;try{key=parts.map(decodeURIComponent).join('/');}catch{return null;}
 if(!/^\d+\/\d+\/\d+\/(?:variations\/)?[0-9a-f-]{36}\.(?:png|jpg|mp4|mov|webm)$/.test(key))return null;
 return {bucket,key,mode};
}
async function makeStorage(env){
 const [{S3Client,HeadObjectCommand,GetObjectCommand,PutObjectCommand,DeleteObjectCommand,ListObjectsV2Command},{getSignedUrl}]=await Promise.all([import('@aws-sdk/client-s3'),import('@aws-sdk/s3-request-presigner')]);
 const endpoint=String(env.NEON_STORAGE_ENDPOINT||'');
 if(!/^https:\/\/[a-z0-9.-]+\.neon\.tech\/?$/.test(endpoint)||!env.NEON_S3_ACCESS_KEY_ID||!env.NEON_S3_SECRET_ACCESS_KEY||!env.NEON_STORAGE_REGION)
  throw Error('Configuração do Storage Neon incompleta.');
 const s3=new S3Client({endpoint,region:env.NEON_STORAGE_REGION,forcePathStyle:true,credentials:{accessKeyId:env.NEON_S3_ACCESS_KEY_ID,secretAccessKey:env.NEON_S3_SECRET_ACCESS_KEY},requestChecksumCalculation:'WHEN_REQUIRED',responseChecksumValidation:'WHEN_REQUIRED',maxAttempts:2});
 const send=(command,signal)=>s3.send(command,{abortSignal:signal});
 const maxBytes=4_000_000_000;let bytes=0,checkedAt=0,queue=Promise.resolve();
 async function withQuota(size,action,signal){
  const previous=queue;let unlock;queue=new Promise(r=>{unlock=r;});await previous;
  try{
   if(!checkedAt||Date.now()-checkedAt>600000){
    let total=0;
    for(const Bucket of buckets){
     let ContinuationToken;
     do{const page=await send(new ListObjectsV2Command({Bucket,ContinuationToken}),signal);
      total+=(page.Contents||[]).reduce((n,x)=>n+Number(x.Size||0),0);
      ContinuationToken=page.IsTruncated?page.NextContinuationToken:undefined;
     }while(ContinuationToken);
    }
    bytes=total;checkedAt=Date.now();
   }
   if(bytes+size>maxBytes)return err(507,'Limite preventivo de 4 GB atingido. Remova mídias antigas antes de importar.');
   const result=await action();if(result.ok)bytes+=size;return result;
  }finally{unlock();}
 }
 async function storage(u,{method,headers,body,signal}){
  const target=parseStoragePath(u.pathname);if(!target)return err(400,'Caminho privado inválido.');
  const {bucket:Bucket,key:Key,mode}=target;
  try{
   if(mode==='sign'&&method==='POST'){
    await send(new HeadObjectCommand({Bucket,Key}),signal);
    let expiry=600;try{const b=typeof body==='string'?JSON.parse(body):{};expiry=Math.max(30,Math.min(600,Number(b.expiresIn)||600));}catch{}
    const signedURL=await getSignedUrl(s3,new GetObjectCommand({Bucket,Key}),{expiresIn:expiry});
    return json({signedURL});
   }
   if(mode==='sign')return err(405,'Método não permitido.');
   if(method==='HEAD'){
    const info=await send(new HeadObjectCommand({Bucket,Key}),signal);
    return new Response(null,{status:200,headers:{'Content-Length':String(info.ContentLength||0),'Content-Type':info.ContentType||'application/octet-stream'}});
   }
   if(method==='GET'){
    const info=await send(new GetObjectCommand({Bucket,Key}),signal);
    const stream=info.Body.transformToWebStream();
    const h={'Content-Type':info.ContentType||'application/octet-stream'};if(info.ContentLength!=null)h['Content-Length']=String(info.ContentLength);
    return new Response(stream,{status:200,headers:h});
   }
   if(method==='POST'&&mode==='object'){
    const data=Buffer.isBuffer(body)?body:body instanceof Uint8Array?Buffer.from(body):null;
    const mime=String(headers.get('content-type')||'');
    const limit=Bucket==='shopee-optimizer-videos'?30*1024*1024:Bucket==='shopee-optimizer-supplier-evidence'?4*1024*1024:10*1024*1024;
    if(!data||data.length<1||data.length>limit||!(/^(image\/(?:png|jpeg)|video\/(?:mp4|quicktime|webm))$/.test(mime)))return err(400,'Arquivo ou tamanho inválido.');
    return withQuota(data.length,async()=>{
     await send(new PutObjectCommand({Bucket,Key,Body:data,ContentType:mime,ContentLength:data.length,IfNoneMatch:'*'}),signal);
     return json({Key:Bucket+'/'+Key});
    },signal);
   }
   if(method==='DELETE'&&mode==='object'){
    await send(new DeleteObjectCommand({Bucket,Key}),signal);checkedAt=0;return json({deleted:true});
   }
   return err(405,'Método não permitido.');
  }catch(e){const code=Number(e?.$metadata?.httpStatusCode)||0;
   if(code===404||e?.name==='NoSuchKey'||e?.name==='NotFound')return err(404,'Mídia original ainda não recuperada; importe novamente se necessário.');
   if(code===412)return err(409,'Arquivo já existe.');
   console.warn('[neon-storage] operação não concluída:',method,code||'network');
   return err(code>=400&&code<=599?code:503,'Armazenamento privado temporariamente indisponível.');
  }
 }
 return {storage,async probe(){
  const Bucket='shopee-optimizer-supplier-evidence',Key='1/1/0/'+crypto.randomUUID()+'.png';
  const data=Buffer.from('neon-storage-migration-probe');
  await send(new PutObjectCommand({Bucket,Key,Body:data,ContentType:'image/png',ContentLength:data.length,IfNoneMatch:'*'}),AbortSignal.timeout(20000));
  try{
   const h=await send(new HeadObjectCommand({Bucket,Key}),AbortSignal.timeout(20000));
   if(Number(h.ContentLength)!==data.length)throw Error('Tamanho de prova divergente.');
   const s=await getSignedUrl(s3,new GetObjectCommand({Bucket,Key}),{expiresIn:60});
   const result=await fetch(s,{signal:AbortSignal.timeout(20000),redirect:'error'});
   if(!result.ok||!Buffer.from(await result.arrayBuffer()).equals(data))throw Error('Leitura assinada não confirmada.');
  }finally{await send(new DeleteObjectCommand({Bucket,Key}),AbortSignal.timeout(20000));}
 }};
}
export async function startNeonRuntime(env=process.env){
 const mode=env.NEON_RUNTIME_MODE;
 if(!['probe','active'].includes(mode))return;
 if(!env.NEON_DATABASE_URL||!env.NEON_DATABASE_ROLE||!env.SUPABASE_URL)throw Error('Configuração Neon incompleta.');
 const uri=new URL(env.NEON_DATABASE_URL);
 if(!['postgres:','postgresql:'].includes(uri.protocol)||!uri.hostname.endsWith('.neon.tech')||uri.searchParams.get('sslmode')!=='require')
  throw Error('Conexão Neon inválida ou sem TLS.');
 const baseFetch=globalThis.fetch.bind(globalThis);
 // The REST port never binds publicly; only this process can proxy requests to it.
 const child=spawn('/usr/local/bin/postgrest',[],{env:{...env,PGRST_DB_URI:env.NEON_DATABASE_URL,PGRST_DB_ANON_ROLE:env.NEON_DATABASE_ROLE,
  PGRST_SERVER_HOST:'127.0.0.1',PGRST_SERVER_PORT:'3001',PGRST_DB_SCHEMAS:'public',PGRST_OPENAPI_MODE:'disabled',
  PGRST_DB_CONFIG:'false',PGRST_DB_CHANNEL_ENABLED:'false',PGRST_DB_POOL:'2',PGRST_DB_POOL_MAX_IDLETIME:'30',PGRST_DB_MAX_ROWS:'1000'},stdio:['ignore','ignore','pipe']});
 let exited=false;child.on('error',()=>{exited=true;});child.on('exit',()=>{exited=true;});child.stderr.resume();
 const stop=()=>{if(!exited)child.kill('SIGTERM');};process.once('exit',stop);
 try{
  let ready=false;
  for(let i=0;i<35&&!exited;i++){
   try{const r=await baseFetch(local+'/shopee_auth?select=id&limit=1',{signal:AbortSignal.timeout(4000)});if(r.ok&&(await r.json()).length===1){ready=true;break;}}catch{}
   await sleep(1000);
  }
  if(!ready)throw Error('API privada do banco não respondeu.');
  const media=await makeStorage(env);
  // Probe does not alter catalog, OAuth or any marketplace listing.
  if(mode==='probe'){
   await media.probe();
   console.info('[neon-runtime] PROBE_OK: banco privado e Storage validado com envio, leitura assinada e exclusão de objeto de teste.');
   stop();return;
  }
  globalThis.fetch=makeNeonFetch({legacyUrl:env.SUPABASE_URL,legacyKeys:[env.SUPABASE_SECRET_KEY,env.SUPABASE_SERVICE_ROLE_KEY],baseFetch,storage:media.storage});
  console.info('[neon-runtime] ACTIVE: acesso de banco e mídia direcionado ao Neon; Supabase preservado.');
 }catch(e){stop();console.error('[neon-runtime] inicialização não confirmada:',String(e?.message||e).replace(/https?:\/\/\S+|postgres(?:ql)?:\/\/\S+/g,'[redacted]').slice(0,150));if(mode==='active')throw Error('Banco Neon indisponível; inicialização interrompida com segurança.');}
}
