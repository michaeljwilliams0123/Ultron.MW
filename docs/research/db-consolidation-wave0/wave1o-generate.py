"""Generate explicit typed research SQL from pinned historical DDL; not runtime code."""
from pathlib import Path
import re
root=Path(__file__).resolve().parents[3]/'cloud/hatchable/migrations'
domains=[('c','c06_live_receipts','0022'),('g','governance_acceptance_receipts','0026'),('r','brain_research_observations','0035')]
def split(s):
    # Historical DDL has no escaped string delimiters or comments inside column definitions.
    parts=[];start=depth=0;quote=False
    for i,c in enumerate(s):
        if c=="'":quote=not quote
        elif not quote:
            if c=='(':depth+=1
            elif c==')':depth-=1
            elif c==',' and depth==0:parts.append(s[start:i].strip());start=i+1
    assert not quote and depth==0
    return parts+[s[start:].strip()]
def rename(expr,cols,prefix):
    # Replace unquoted column identifiers only, never string literals.
    return re.sub(r"'(?:[^']|'')*'|\b[a-z_][a-z_0-9]*\b",lambda m:prefix+'_'+m[0] if m[0] in cols else m[0],expr)
tables=[];defs=[];checks=[];uniques=[];before=[];after=[];copy=[];views=[];parity=[];defaults=[]
for prefix,table,number in domains:
    source=next(root.glob(number+'*.sql')).read_text()
    body=re.search(r'CREATE TABLE IF NOT EXISTS '+table+r'\s*\((.*?)\n\);',source,re.S)[1]
    parts=split(body); cols=[x.split()[0] for x in parts if not x.startswith('PRIMARY KEY')]
    key= {'c':'task_key','g':'receipt_key','r':'repository'}[prefix]
    required=[]
    for part in parts:
        if part.startswith('PRIMARY KEY'):
            keys=re.search(r'\((.*?)\)',part)[1].replace(' ','').split(',')
            uniques.append('UNIQUE('+','.join(prefix+'_'+k for k in keys)+')')
            required+=keys;continue
        name=part.split()[0]; isserial='BIGSERIAL' in part
        if 'NOT NULL' in part or 'PRIMARY KEY' in part:required.append(name)
        if 'UNIQUE' in part or 'PRIMARY KEY' in part:uniques.append(f'UNIQUE({prefix}_{name})')
        if isserial:
            before.append(f'ALTER SEQUENCE {table}_id_seq OWNED BY NONE;')
            after.append(f'ALTER SEQUENCE {table}_id_seq OWNED BY brain_typed_evidence.{prefix}_id;')
            defaults.append(f" IF NEW.{prefix}_{key} IS NOT NULL AND NEW.{prefix}_id IS NULL THEN NEW.{prefix}_id:=nextval('{table}_id_seq'); END IF;")
        d=re.search(r' DEFAULT (now\(\)|[0-9]+)',part)
        if d:
            defaults.append(f' IF NEW.{prefix}_{key} IS NOT NULL AND NEW.{prefix}_{name} IS NULL THEN NEW.{prefix}_{name}:={d[1]}; END IF;')
            part=part[:d.start()]+part[d.end():]
        part=part.replace('BIGSERIAL','BIGINT').replace(' NOT NULL','').replace(' PRIMARY KEY','').replace(' UNIQUE','')
        defs.append(rename(part,cols,prefix))
    names=','.join(cols);physical=','.join(prefix+'_'+c for c in cols)
    tables.append((prefix,table,cols,key,sorted(set(required))))
    copy.append(f'INSERT INTO brain_typed_evidence({physical}) SELECT {names} FROM {table};')
    projected=f'SELECT {physical} FROM brain_typed_evidence WHERE {prefix}_{key} IS NOT NULL'
    old=f'SELECT {names} FROM {table}'
    parity.append(f'IF EXISTS (({old} EXCEPT ALL {projected}) UNION ALL ({projected} EXCEPT ALL {old})) THEN RAISE EXCEPTION \'{table} copy mismatch\'; END IF;')
    views.append(f'CREATE VIEW {table} AS SELECT '+','.join(f'{prefix}_{c} AS {c}' for c in cols)+f' FROM brain_typed_evidence WHERE {prefix}_{key} IS NOT NULL WITH LOCAL CHECK OPTION;')
for prefix,table,cols,key,required in tables:
    checks.append('('+' AND '.join([f'{prefix}_{c} IS NOT NULL' for c in required]+[f'{p}_{c} IS NULL' for p,_,cs,_,_ in tables if p!=prefix for c in cs])+')')
sql=['-- Research only. Explicit typed ledger; native database constraints retained.','LOCK TABLE '+','.join(x[1] for x in tables)+' IN ACCESS EXCLUSIVE MODE;',*before,'CREATE TABLE brain_typed_evidence(\n '+',\n '.join(defs+uniques+['CHECK ('+' OR '.join(checks)+')'])+'\n);',*copy,'DO $$ BEGIN\n'+'\n'.join(parity)+'\nEND $$;',*[f'DROP TABLE {t} RESTRICT;' for _,t,_,_,_ in tables],*after,
'CREATE FUNCTION wave1o_defaults() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN\n'+'\n'.join(defaults)+'\n RETURN NEW; END $$;',
'CREATE TRIGGER wave1o_defaults BEFORE INSERT ON brain_typed_evidence FOR EACH ROW EXECUTE FUNCTION wave1o_defaults();',
'CREATE FUNCTION wave1o_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.g_receipt_key IS NOT NULL THEN RAISE EXCEPTION \'governance acceptance receipts are immutable\'; END IF; IF TG_OP=\'UPDATE\' THEN IF (OLD.c_task_key IS NOT NULL) IS DISTINCT FROM (NEW.c_task_key IS NOT NULL) OR (OLD.r_repository IS NOT NULL) IS DISTINCT FROM (NEW.r_repository IS NOT NULL) OR (OLD.g_receipt_key IS NOT NULL) IS DISTINCT FROM (NEW.g_receipt_key IS NOT NULL) THEN RAISE EXCEPTION \'evidence domain immutable\'; END IF; RETURN NEW; END IF; RETURN OLD; END $$;',
'CREATE TRIGGER wave1o_guard BEFORE UPDATE OR DELETE ON brain_typed_evidence FOR EACH ROW EXECUTE FUNCTION wave1o_guard();',
'CREATE INDEX wave1o_c_history ON brain_typed_evidence(c_created_at DESC) WHERE c_task_key IS NOT NULL;',
'CREATE INDEX wave1o_research_task ON brain_typed_evidence(r_first_task_id) WHERE r_repository IS NOT NULL;',*views]
Path(__file__).with_name('wave1o-typed-evidence.sql').write_text('\n'.join(sql)+'\n')
