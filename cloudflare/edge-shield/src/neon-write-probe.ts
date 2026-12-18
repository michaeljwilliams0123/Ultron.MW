// Bounded, non-authoritative read/write witness. No caller-controlled SQL.
type Binding={connectionString:string};
type Client={query(sql:string,params:string[]):Promise<{rows:unknown[];rowCount:number|null}>;end():Promise<void>};
type Open=(connectionString:string)=>Promise<Client>;
const operationId='neon-cutover-20261215-worker-write-v1';
const failure=Object.freeze({ok:false,scope:'cutover-canary',authoritative:false});
const digest="encode(sha256(convert_to($1::text,'UTF8')),'hex')";
const insert="INSERT INTO cutover_acceptance.operation_canary(operation_id,intent_sha256,generation,state,receipt_sha256) VALUES($1,"+digest+",1,'committed',"+digest+") ON CONFLICT (operation_id) DO NOTHING";
const read="SELECT operation_id,state,generation,(intent_sha256="+digest+" AND receipt_sha256="+digest+") AS verified FROM cutover_acceptance.operation_canary WHERE operation_id=$1";
export async function probeNeonWrite(binding:Binding|undefined,open:Open){
 let client:Client|undefined;
 let verified=false;
 let outcome:'inserted'|'replayed'|undefined;
 try{
  const connectionString=binding?.connectionString;
  if(typeof connectionString!=='string'||!connectionString.trim())return failure;
  client=await open(connectionString);
  const {rowCount}=await client.query(insert,[operationId]);
  if(rowCount!==0&&rowCount!==1)return failure;
  outcome=rowCount===1?'inserted':'replayed';
  const {rows}=await client.query(read,[operationId]);
  const r=rows[0] as {operation_id?:unknown;state?:unknown;generation?:unknown;verified?:unknown}|undefined;
  verified=rows.length===1&&r?.operation_id===operationId&&r.state==='committed'&&r.generation===1&&r.verified===true;
 }catch{verified=false;}
 finally{if(client){try{await client.end();}catch{verified=false;}}}
 return verified&&outcome?{ok:true,scope:'cutover-canary',authoritative:false,operationId,outcome}:failure;
}
