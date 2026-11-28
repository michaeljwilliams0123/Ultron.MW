import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const root=new URL('../cloud/hatchable/public/',import.meta.url);
const html=readFileSync(new URL('council-room.html',root),'utf8');
const router=readFileSync(new URL('front-door-route.js',root),'utf8');
test('Council Cloud controls link reaches the controls without redirecting back to chat',()=>{
 const href=html.match(/<a href="([^"]+)">Cloud controls<\/a>/)?.[1];assert.ok(href);
 const url=new URL(href,'https://example.invalid');const redirects=[];
 runInNewContext(router,{location:{pathname:url.pathname,search:url.search,replace:p=>redirects.push(p)},URLSearchParams});
 assert.equal(url.pathname,'/index.html');assert.equal(url.searchParams.get('controls'),'1');assert.deepEqual(redirects,[]);
});
test('Council page offers keyboard skip navigation to its main landmark',()=>{
 assert.match(html,/<a class="u-skip-link" href="#council-main">/);assert.match(html,/<main[^>]*id="council-main"[^>]*tabindex="-1"/);
});
