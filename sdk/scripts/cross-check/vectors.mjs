// Writes this repository's own genuine webhooks and signed requests, with its invented keys, to a file that
// check.mjs hands to other people's libraries.
//   node scripts/cross-check/vectors.mjs <directory>/vectors.json
import { writeFileSync } from 'node:fs';
const root = new URL('../../', import.meta.url).href;
const { fixtures } = await import(root+'test/fixtures.ts'); const { Payments } = await import(root+'src/index.ts'); const { fakeFetch } = await import(root+'src/testing/index.ts');
const extra = await Promise.all(['tabby','tamara'].map(async n => (await import(`${root}test/fixtures/${n}.ts`)).default));
const out={webhooks:{},requests:{}};
for (const f of [...fixtures,...extra]) { if(!f.webhook) continue; const w=f.webhook.genuine(f.credentials); out.webhooks[f.connector.id]={credentials:f.credentials,body:String(w.body),headers:w.headers,url:w.url,tampered:f.webhook.tampered(String(w.body))}; }
for (const id of ['iyzico','aps']) { const f=fixtures.find(x=>x.connector.id===id); const fetch=fakeFetch(...(f.created.length?f.created:f.retrieved.succeeded)); const p=new Payments({provider:id,credentials:f.credentials,fetch}); const c=await p.create({...f.request,capture:true}); out.requests[id]={credentials:f.credentials,call:fetch.calls[0]&&{url:fetch.calls[0].url,headers:fetch.calls[0].headers,body:fetch.calls[0].body},form:c.nextAction}; }
const iy=fixtures.find(x=>x.connector.id==='iyzico'); out.iyzicoAnswer={secret:iy.credentials.secretKey,json:iy.retrieved.succeeded[0].json};
writeFileSync(process.argv[2],JSON.stringify(out));
