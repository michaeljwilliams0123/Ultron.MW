import argparse, json, re, hashlib
from pathlib import Path
from collections import defaultdict
p=argparse.ArgumentParser()
p.add_argument("root",type=Path)
p.add_argument("output",type=Path)
a=p.parse_args()
root=a.root
migrations=sorted((root/"cloud/hatchable/migrations").glob("*.sql"))
ident=r'(?:"[^"]+"|[a-z_][a-z0-9_$]*)(?:\.(?:"[^"]+"|[a-z_][a-z0-9_$]*))*'
def name(s): return s.split(".")[-1].strip('"').lower()
def rx(s): return re.compile(s,re.I|re.M)
create=rx(r'\bCREATE\s+(?:OR\s+REPLACE\s+)?(TABLE|VIEW|MATERIALIZED\s+VIEW)\s+(?:IF\s+NOT\s+EXISTS\s+)?('+ident+')')
drop=rx(r'\bDROP\s+(TABLE|VIEW|MATERIALIZED\s+VIEW)\s+(?:IF\s+EXISTS\s+)?('+ident+')')
owner=rx(r'\b(?:CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)? )('+ident+')')
# Separate pattern to avoid reliance on the whitespace after ONLY.
owner=rx(r'\b(?:CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?)('+ident+')')
fk=rx(r'\bREFERENCES\s+('+ident+')\s*(?:\(([^)]*)\))?')
trigger=rx(r'\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\s+('+ident+r')\b[^;]*?\bON\s+('+ident+')')
index=rx(r'\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?('+ident+r')\s+ON\s+(?:ONLY\s+)?('+ident+')')
func=rx(r'\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\s+('+ident+')')
def line(s,i):return s.count('\n',0,i)+1
objects={}; fks=[]; triggers=[]; indexes=[]; routines=[]; hist={}
for f in migrations:
 s=f.read_text(encoding='utf-8-sig')
 for m in sorted([*create.finditer(s),*drop.finditer(s)],key=lambda x:x.start()):
  n=name(m[2]); op="create" if m.re is create else "drop"
  objects.setdefault(n,[]).append({"op":op,"type":m[1].upper(),"file":f.name,"line":line(s,m.start())})
 for m in fk.finditer(s):
  prior=list(owner.finditer(s,0,m.start()))
  nearest=prior[-1] if prior else None
  # A lexical estimate only; verify against full migration text.
  fks.append({"child_candidate":name(nearest[1]) if nearest else None,"parent":name(m[1]),"columns":m[2],"file":f.name,"line":line(s,m.start()),"text":s.splitlines()[line(s,m.start())-1].strip()})
 for pattern,dest,kind in [(trigger,triggers,"trigger"),(index,indexes,"index")]:
  for m in pattern.finditer(s):dest.append({"name":name(m[1]),"table":name(m[2]),"file":f.name,"line":line(s,m.start())})
 for m in func.finditer(s):routines.append({"name":name(m[1]),"file":f.name,"line":line(s,m.start())})
 if re.match(r'^\d{4}_',f.name) and int(f.name[:4])<=59:hist={k:v[-1].copy() for k,v in objects.items()}
refs=defaultdict(list)
pattern=rx(r'\b(?:'+'|'.join(map(re.escape,sorted(objects,key=len,reverse=True)))+r')\b')
exts={".js",".mjs",".cjs",".ts",".mts",".cts",".py",".sql",".html",".toml",".json",".yml",".yaml",".sh",".ps1"}
scanned=0; errors=[]
for f in root.rglob("*"):
 if not f.is_file() or f.suffix.lower() not in exts or any(x in {".git","node_modules","dist","coverage","vendor"} for x in f.relative_to(root).parts):continue
 try:s=f.read_text(encoding="utf-8-sig")
 except UnicodeError:errors.append(f.relative_to(root).as_posix());continue
 scanned+=1
 hits=defaultdict(list)
 for m in pattern.finditer(s):hits[m[0].lower()].append(line(s,m.start()))
 for n,ls in hits.items():refs[n].append({"file":f.relative_to(root).as_posix(),"lines":sorted(set(ls))})
targets=["brain_events","brain_autonomous_repair_events","brain_council_execution_events","brain_omni_transition_events","brain_readback_oracle_events","brain_continuum_receipts","brain_composio_read_receipts","brain_destiny_completions","brain_mcp_provider_writes","governance_acceptance_receipts","browser_acceptance_effects","c06_live_receipts","brain_council_observations","brain_admin_sandbox_attempts","brain_admin_sandbox_reconciliations","brain_council_observation_attempts","brain_admin_sandbox_executor_bindings","brain_admin_sandbox_intent_tickets"]
def summary(inv):
 return {k:sum(v["type"]==k and v["op"]=="create" for v in inv.values()) for k in ["TABLE","VIEW","MATERIALIZED VIEW"]}
report={"source":root.name,"limitations":"Lexical candidates, not authoritative PostgreSQL dependency graph; includes comments/fixtures, dynamic SQL and indirect dependencies may be missed; no drop authorization.","migrations":len(migrations),"scanned_files":scanned,"decode_errors":errors,"historical":summary(hist),"candidate":summary({k:v[-1] for k,v in objects.items()}),"objects":{k:{"history":v,"consumers":refs[k]} for k,v in sorted(objects.items())},"foreign_keys":fks,"triggers":triggers,"indexes":indexes,"routines":routines,"pending":[{"file":f.name,"sha256":hashlib.sha256(f.read_bytes()).hexdigest()} for f in migrations if re.match(r"^006[0-3]_",f.name)]}
a.output.write_text(json.dumps(report,indent=2),encoding="utf-8")
print(json.dumps({k:report[k] for k in ["source","migrations","scanned_files","decode_errors","historical","candidate","pending"]},indent=2))
print("COUNTS",len(fks),len(triggers),len(indexes),len(routines))
print("TARGETS",json.dumps([{"name":n,"refs":len(refs[n]),"inbound_fk":[f for f in fks if f["parent"]==n],"triggers":[t for t in triggers if t["table"]==n],"runtime_consumers":[r["file"] for r in refs[n] if r["file"].startswith(("cloud/hatchable/api/","cloud/hatchable/lib/","src/"))]} for n in targets],indent=2))
print("REPORT",a.output)
