import test from 'node:test';
import {exerciseOmniEvidence} from './wave1j-omni-checks.mjs';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
const load=p=>readFile(new URL(p,import.meta.url),'utf8');
test('consolidated omni evidence preserves rows, isolation, append-only and inactive tools',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 for(const f of ['0008_admin_grants.sql','0049_omni_shadow_evidence.sql'])await db.exec(await load('../../../cloud/hatchable/migrations/'+f));
 await exerciseOmniEvidence(db,sql=>db.transaction(tx=>tx.exec(sql)));
});
