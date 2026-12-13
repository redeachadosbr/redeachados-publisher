import test from 'node:test';
import assert from 'node:assert/strict';
import {checkpointUsable} from '../shopeeMarginAnalysisStore.js';
const now=Date.parse('2026-12-13T09:00:00Z'),settings={a:1};
const record={analyzed_at:new Date(now-1000).toISOString(),report:{end:now/1000+86400,settings,rows:[{status:'maintain',costAt:new Date(now-1000).toISOString()}]}};
test('resume valid saved analysis',()=>assert.equal(checkpointUsable(record,settings,now),true));
test('changed settings and invalidated or expired reports require new read',()=>{
 assert.equal(checkpointUsable(record,{a:2},now),false);
 assert.equal(checkpointUsable({...record,invalidated:true},settings,now),false);
 assert.equal(checkpointUsable({...record,analyzed_at:new Date(now-25*3600000).toISOString()},settings,now),false);
});
test('stale supplier cost and transient failure are not reused',()=>{
 for(const row of [{status:'maintain',costAt:new Date(now-49*3600000).toISOString()},{status:'blocked',reason:'timeout'}])
 assert.equal(checkpointUsable({...record,report:{...record.report,rows:[row]}},settings,now),false);
});

test('JSONB key order does not invalidate equivalent settings',()=>assert.equal(checkpointUsable({...record,report:{...record.report,settings:{b:2,a:1}}},{a:1,b:2},now),true));
