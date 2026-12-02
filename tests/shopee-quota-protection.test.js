import test from 'node:test';
import assert from 'node:assert/strict';
import {ShopeeSessionStore} from '../shopeeSessionStore.js';
import fs from 'node:fs';
test('HTTP 402 fails closed and backs off session calls without writing or resetting auth',async()=>{
 let now=1000,calls=0,restricted=true;
 const store=new ShopeeSessionStore({url:'https://test.invalid',key:'test',secret:'test',now:()=>now,fetchImpl:async()=>{calls++;return restricted?{ok:false,status:402}:{ok:true,status:200,json:async()=>[]};}});
 await assert.rejects(store.request('?select=session_data'),/402/);
 await assert.rejects(store.request('?select=session_data'),/402/);
 assert.equal(calls,1);
 now+=300000;
 await assert.rejects(store.request('?select=session_data'),/402/);
 assert.equal(calls,2);
 now+=300000;await assert.rejects(store.request('?select=session_data'),/402/);
 assert.equal(calls,2);
 now+=300000;restricted=false;
 assert.deepEqual(await store.request('?select=session_data'),[]);
 assert.equal(calls,3);
});
test('optimizer idle recovery interval and quota guard preserve existing checkpoint scheduling',()=>{
 const code=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8');
 assert.ok(code.includes('setInterval(()=>void runOptimizerJobs(),60000)'));
 assert.ok(code.includes('Date.now()<optimizerWorkerNextAttempt'));
 assert.ok(code.includes('if(optimizerQuotaError(e))throw e;'));
 assert.ok(code.includes('await checkpointShopeeExecution(job,out.result,out.delay)'));
 assert.ok(code.includes('Math.max(500,Math.min(15000,Number(out.delay)||1000))'));
});
test('video imports check existing SHA before uploading',()=>{
 const code=fs.readFileSync(new URL('../shopeeManualVideo.js',import.meta.url),'utf8');
 const part=code.slice(code.indexOf('export async function importShopeeManualVideo'),code.indexOf('export async function signedShopeeManualVideoPreview'));
 assert.ok(part.indexOf('existing?.sha256===sha256')>0);
 assert.ok(part.indexOf('existing?.sha256===sha256')<part.indexOf("'/storage/v1/object/'"));
});
