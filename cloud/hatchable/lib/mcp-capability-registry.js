// Describes source contracts, not actual provider grants or deployment state.
const records=[
 {tool:'ultron_gemini_message',operation:'gemini.message.generate',
  effect:'external-inference',admission:'platform-admin-and-owner-configured-free-project',
  scope:'explicit text only, fixed Gemini Developer API model'},
 {tool:'ultron_status',operation:'brain.snapshot',effect:'read',admission:'platform-admin'},
 {tool:'ultron_queue',operation:'brain.objective.submit',effect:'queue-write',
  admission:'platform-admin-and-signed-grant',keyed:true,readback:true,profileEnforced:true},
 {tool:'ultron_queue',operation:'brain.objective.reconcile',effect:'read',
  admission:'platform-admin'},
 {tool:'ultron_remember',operation:'cloud.note.create',effect:'write',
  admission:'platform-admin-and-signed-grant',keyed:true,readback:true,profileEnforced:true},
 {tool:'ultron_remember',operation:'cloud.note.prepare-or-reconcile',effect:'read',
  admission:'platform-admin'},
 {tool:'ultron_control',operation:'mcp.task.control',effect:'write',
  admission:'platform-admin-and-signed-grant',keyed:true,readback:true,profileEnforced:true},
 {tool:'ultron_mahoraga',operation:'mahoraga.action.execute',effect:'external-write',
  admission:'platform-admin-and-signed-grant-and-action-policy',keyed:true,readback:true},
 {tool:'ultron_mahoraga',operation:'mahoraga.action.status',effect:'read',
  admission:'platform-admin'},
 {tool:'ultron_mahoraga_repo',operation:'mahoraga.repo.inspect',effect:'read',
  admission:'platform-admin-and-configured-mahoraga-credential',readback:true,
  scope:'fixed private Mahoraga repository and exact main ref'},
 {tool:'ultron_connectivity',operation:'brain.connectivity.read',effect:'read',
  admission:'platform-admin'},
 {tool:'ultron_github_issue',operation:'github.issue.read',effect:'read',
  admission:'platform-admin',scope:'public Ultron.MW repository'},
 {tool:'ultron_github_issue_write',operation:'github.issue.write',effect:'external-write',
  admission:'platform-admin-and-signed-grant-and-profile',keyed:true,readback:true,
  scope:'Ultron.MW issue body and state'},
 {tool:'ultron_gitlab_branch_write',operation:'gitlab.branch.create',
  effect:'external-write',admission:'platform-admin-and-signed-grant-and-profile',
  keyed:true,readback:true,scope:'fixed private GitLab project 87884831 ultron task branches'},
 {tool:'ultron_graph_workbook',operation:'graph.workbook.cell.read',effect:'read',
  admission:'platform-admin-and-configured-delegated-token',
  scope:'one configured account, workbook, worksheet and cell allowlist'},
 {tool:'ultron_graph_workbook_write',operation:'graph.workbook.cell.write',effect:'external-write',
  admission:'platform-admin-and-signed-grant-and-profile',keyed:true,readback:true,
  scope:'one configured account, workbook, worksheet and cell allowlist'},
 {tool:'ultron_hf_lab',operation:'brain.hf-lab.read',effect:'read',
  admission:'platform-admin'},
 {tool:'ultron_gitlab_ci',operation:'gitlab.ci.observe',effect:'read',
  admission:'platform-admin-and-configured-gitlab-oauth',readback:true,
  scope:'private GitLab Ultron.MW project 87884831 and public GitHub main ref'},
 {tool:'ultron_relay_notify',operation:'relay.v3.notify',effect:'external-write',
  admission:'platform-admin-and-signed-grant-and-profile',keyed:true,readback:true,
  scope:'ChatGPT/Gemini/Grok ULTRON-WEBHOOK-v3 relay notification'},
 {tool:'ultron_relay_ack',operation:'relay.v3.ack',effect:'external-write',
  admission:'platform-admin-and-signed-grant-and-profile',keyed:true,readback:true,
  scope:'ChatGPT/Gemini/Grok ULTRON-WEBHOOK-v3 fenced acknowledgment'},
];
export const MCP_CAPABILITIES=Object.freeze(records.map(record=>Object.freeze(record)));

// Classification is descriptive, not an authorization or dispatch decision.
const families=Object.freeze({
 'gemini.message.generate':'reason','brain.snapshot':'observe','brain.objective.submit':'coordinate',
 'brain.objective.reconcile':'verify','cloud.note.create':'remember','cloud.note.prepare-or-reconcile':'verify',
 'mcp.task.control':'coordinate','mahoraga.action.execute':'change','mahoraga.action.status':'observe',
 'mahoraga.repo.inspect':'observe','brain.connectivity.read':'observe','github.issue.read':'observe',
 'github.issue.write':'change','gitlab.branch.create':'change','graph.workbook.cell.read':'observe',
 'graph.workbook.cell.write':'change','brain.hf-lab.read':'observe','gitlab.ci.observe':'verify',
 'relay.v3.notify':'communicate','relay.v3.ack':'communicate'
});
const objectives=Object.freeze({
 'repo.inspect':['observe','read','repo.inspect'],
 'repo.prs':['observe','read','evidence.read'],
 'repo.ci':['verify','read','evidence.read'],
 'site.render':['observe','read','research.public'],
 'research.intake':['observe','read','research.public'],
 'council.review':['reason','advisory','plan.create'],
 'council.room':['reason','advisory','plan.create']
});
export function buildUniversalCatalog(schedulerCapabilities){
 const records=MCP_CAPABILITIES.map(record=>{
  if(!Object.hasOwn(families,record.operation))throw Error('unclassified-mcp-operation');
  return Object.freeze({...record,family:families[record.operation],executionAuthorized:false,
   ...(['cloud.note.create','gitlab.branch.create','graph.workbook.cell.write'].includes(record.operation)?
    {ownerGateway:'/api/brain/universal-cloud',ownerGatewayAdmission:record.operation==='cloud.note.create'?
     'exact-owner-session-and-profile-and-stop':record.admission}:{})});
 });
 for(const capability of schedulerCapabilities){
  if(!Object.hasOwn(objectives,capability.id))throw Error('unclassified-scheduler-objective');
  const [family,effect,admission]=objectives[capability.id];
  if(capability.effect!==effect)throw Error('scheduler-effect-mismatch');
  records.push(Object.freeze({operation:capability.id,family,effect,admission,
   kind:capability.kind,description:capability.description,
   ownerGateway:'/api/brain/tasks',executionAuthorized:false}));
 }
 if(new Set(records.map(r=>r.operation)).size!==records.length)throw Error('duplicate-capability');
 return Object.freeze(records);
}
