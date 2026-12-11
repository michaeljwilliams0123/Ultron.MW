import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
test('both schedulers use one admission function and canonical task keys',async()=>{
 const [tick,edge,dispatch]=await Promise.all(['cloud/hatchable/api/brain/tick.js','cloud/hatchable/api/brain/scheduler-edge-wakeup.js','cloud/hatchable/lib/scheduler-dispatch.js'].map(read));
 assert.match(tick,/dispatchHourly\(/);
 assert.match(edge,/dispatchHourly\(/);
 assert.match(dispatch,/ON CONFLICT\(task_key\) DO NOTHING RETURNING/);
 assert.match(dispatch,/INSERT INTO brain_events/);
 assert.match(dispatch,/'hourly-'\+hour,'council-hourly-'\+hour/);
 assert.match(edge,/SCHEDULER_EDGE_SECRET/);
 assert.ok(edge.indexOf('if(!verified)')<edge.indexOf('await dispatchHourly'));
 assert.match(tick,/raw==='cron'\?'cron':'unknown'/);
});
test('Cloudflare provenance is recognized only through the bounded authenticated route',async()=>{
 const [dispatch,reconcile,edge]=await Promise.all(['cloud/hatchable/lib/scheduler-dispatch.js','cloud/hatchable/lib/scheduler-slot-reconciliation.js','cloud/hatchable/api/brain/scheduler-edge-wakeup.js'].map(read));
 assert.match(edge,/invocationTrigger:'cloudflare-cron'/);
 assert.match(dispatch,/scheduledHour!==now.toISOString/);
 assert.equal((reconcile.match(/IN \('cron','cloudflare-cron'\)/g)||[]).length,2);
});
