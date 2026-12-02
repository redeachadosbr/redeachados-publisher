import test from 'node:test';
import assert from 'node:assert/strict';
import {makeNeonFetch,parseStoragePath,resolvePrivateMediaUrl} from '../neonRuntime.js';
const legacy='https://test.supabase.co';
test('REST requests route to loopback, preserve query and body, and strip original secrets',async()=>{
 const calls=[];const f=makeNeonFetch({legacyUrl:legacy,legacyKeys:['secret'],baseFetch:async(u,i)=>{calls.push([String(u),i]);return new Response('[]');},storage:async()=>new Response()});
 await f(legacy+'/rest/v1/shopee_app_sessions?on_conflict=session_key',{method:'POST',headers:{apikey:'secret',Authorization:'Bearer secret',Prefer:'return=minimal'},body:'[]'});
 assert.equal(calls[0][0],'http://127.0.0.1:3001/shopee_app_sessions?on_conflict=session_key');
 assert.equal(calls[0][1].headers.get('apikey'),null);assert.equal(calls[0][1].headers.get('authorization'),null);assert.equal(calls[0][1].headers.get('prefer'),'return=minimal');assert.equal(calls[0][1].body,'[]');
 assert.equal((await f(legacy+'/rest/v1/shopee_auth')).status,401);
 assert.equal((await f(legacy+'/rest/v1/dm_log',{headers:{apikey:'secret'}})).status,404);
 await f('https://shopee.example/api');assert.equal(calls[1][0],'https://shopee.example/api');
});
test('storage routing only reaches allowed private paths',async()=>{
 const path='/storage/v1/object/sign/shopee-optimizer-images/1/2/0/12345678-1234-1234-1234-123456789012.png';
 assert.equal(parseStoragePath(path).mode,'sign');
 assert.equal(parseStoragePath(path.replace('shopee-optimizer-images','unknown')),null);
 assert.equal(parseStoragePath(path.replace('/1/2/0/','/1/../0/')),null);
 let called=0;const f=makeNeonFetch({legacyUrl:legacy,legacyKeys:['secret'],baseFetch:async()=>{throw Error('unexpected external fetch');},storage:async()=>{called++;return new Response('{}');}});
 await f(legacy+path,{method:'POST',headers:{apikey:'secret'},body:'{}'});assert.equal(called,1);
 assert.equal((await f(legacy+path)).status,401);assert.equal(called,1);
});
test('signed preview only accepts configured private S3 origin',()=>{
 const env={NEON_RUNTIME_MODE:'active',NEON_STORAGE_ENDPOINT:'https://branch.storage.neon.tech'};
 assert.equal(resolvePrivateMediaUrl(legacy,'/object/sign/x',env),legacy+'/storage/v1/object/sign/x');
 assert.match(resolvePrivateMediaUrl(legacy,'https://branch.storage.neon.tech/b/k?X-Amz-Signature=abc',env),/^https:\/\/branch/);
 assert.throws(()=>resolvePrivateMediaUrl(legacy,'https://evil.example/b/k?X-Amz-Signature=abc',env));
});
