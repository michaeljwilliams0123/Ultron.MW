<#
.SYNOPSIS
Run one manual write, stale replay, and rollback acceptance sequence in the
dedicated Ultron GitHub sandbox. This does not call the Ultron runtime.

.DESCRIPTION
Use an already authenticated GitHub CLI. Run the phases separately in order.
Supply a fresh canary/ branch and the full current sandbox main SHA as Base.
Apply prints the new commit SHA. Before proceeding, independently read the
branch ref, commit and marker with the GitHub REST API or a separate connector.
If apply gives no acknowledgment, use recover-apply with the same Branch and
Base. It never reissues the write and only confirms the intended marker commit.
If it cannot confirm the commit, stop. SimulateLostApplyAck is an opt-in switch
that deliberately withholds a successful response in this sandbox only.
Pass the confirmed SHA as Applied for reject-stale and rollback. After reject-stale,
verify the ref is still at Applied; after rollback verify the new commit's
parent is Applied, its tree equals Base, the marker is absent, and main is
unchanged. The isolated branch is retained as evidence; never force-push it.
For any uncertain acknowledgment, inspect the remote ref and commits before
deciding the next step; do not blindly retry apply. This is not App credential,
production release, or Ultron grant proof. No workflow dispatch is required.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)][ValidateSet('apply','recover-apply','reject-stale','rollback')][string]$Phase,
  [Parameter(Mandatory)][ValidatePattern('^canary/[a-z0-9][a-z0-9-]{10,65}$')][string]$Branch,
  [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{40}$')][string]$Base,
  [ValidatePattern('^[0-9a-f]{40}$')][string]$Applied,
  [switch]$SimulateLostApplyAck
)
$ErrorActionPreference = 'Stop'
if ($SimulateLostApplyAck -and $Phase -cne 'apply') {
  throw 'SimulateLostApplyAck is only valid with apply.'
}
$env:GH_PROMPT_DISABLED = '1'
$repo = 'michaeljwilliams0123/Ultron.MW-Admin-Sandbox'
$prefix = "repos/$repo"
$path = '.ultron-canary/' + $Branch.Substring(7) + '.txt'
function Get-GhJson([string]$Endpoint) {
  $response = & gh api --hostname github.com $Endpoint
  if ($LASTEXITCODE -ne 0) { throw "GitHub evidence read failed: $Endpoint" }
  return ($response | ConvertFrom-Json)
}
function Invoke-Commit([string]$Expected, [hashtable]$Changes, [string]$Message, [bool]$ExpectStale = $false) {
  $inputObject = @{
    branch = @{ repositoryNameWithOwner = $repo; branchName = $Branch }
    expectedHeadOid = $Expected
    message = @{ headline = $Message }
    fileChanges = $Changes
  }
  $request = @{
    query = 'mutation($input: CreateCommitOnBranchInput!) { createCommitOnBranch(input: $input) { commit { oid } } }'
    variables = @{ input = $inputObject }
  } | ConvertTo-Json -Depth 8 -Compress
  # gh writes its own error to stderr and the structured GraphQL response to stdout.
  # Keep expected native failures from becoming terminating PowerShell errors.
  $PSNativeCommandUseErrorActionPreference = $false
  $savedPreference = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $response = $request | & gh api --hostname github.com graphql --input - 2>$null
    $status = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $savedPreference
  }
  if (-not $response) { throw 'No mutation acknowledgment. Independently reconcile the ref before any retry.' }
  $result = $response | ConvertFrom-Json
  if ($ExpectStale) {
    if ($status -eq 0 -or $result.data.createCommitOnBranch.commit.oid -or
        -not ($result.errors | Where-Object {
          $_.type -eq 'STALE_DATA' -or $_.message -match '^(Expected branch to point to|Expected head OID|The head of the branch)'
        })) { throw 'Did not observe a recognized stale-head rejection.' }
    return 'stale-head-rejected'
  }
  if ($status -ne 0 -or $result.errors -or -not $result.data.createCommitOnBranch.commit.oid) {
    throw 'GitHub did not confirm a commit. Independently reconcile the ref before any retry.'
  }
  return $result.data.createCommitOnBranch.commit.oid
}
$meta = Get-GhJson $prefix
if ($meta.id -ne 1475989901 -or $meta.full_name -cne $repo -or -not $meta.private -or $meta.default_branch -cne 'main') {
  throw 'Sandbox repository identity differs. No write attempted.'
}
if ((Get-GhJson "$prefix/actions/workflows").total_count -ne 0) { throw 'Sandbox has registered workflows. No write attempted.' }
if ((Get-GhJson "$prefix/git/ref/heads/main").object.sha -cne $Base) { throw 'Sandbox main moved. No write attempted.' }
$marker = "ultron-sandbox-acceptance-v1:$Branch"
$encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($marker))
function Assert-MarkerCommit([string]$Candidate) {
  if ($Candidate -cnotmatch '^[0-9a-f]{40}$' -or $Candidate -ceq $Base) {
    throw 'No confirmed marker commit. Stop and reconcile; no write attempted.'
  }
  $commit = Get-GhJson "$prefix/commits/$Candidate"
  if (@($commit.parents).Count -ne 1 -or $commit.parents[0].sha -cne $Base) { throw 'Unexpected ancestry. No write attempted.' }
  $markerFile = Get-GhJson "$prefix/contents/${path}?ref=$Candidate"
  if ($markerFile.encoding -ne 'base64' -or ($markerFile.content -replace '\s','') -cne $encoded) {
    throw 'Marker does not match this attempt. No write attempted.'
  }
  $delta = @($commit.files)
  if ($delta.Count -ne 1 -or $delta[0].filename -cne $path -or $delta[0].status -cne 'added' -or
      $delta[0].sha -cne $markerFile.sha) {
    throw 'Applied commit changed more than this marker. No write attempted.'
  }
}
switch ($Phase) {
  'apply' {
    $baseTree = (Get-GhJson "$prefix/git/commits/$Base").tree.sha
    $treeEvidence = Get-GhJson ("$prefix/git/trees/" + $baseTree + '?recursive=1')
    if ($treeEvidence.truncated -or ($treeEvidence.tree.path -ccontains $path)) {
      throw 'Marker path is not independently known to be absent from the baseline.'
    }
    $request = @{ ref = "refs/heads/$Branch"; sha = $Base } | ConvertTo-Json -Compress
    $created = $request | & gh api --hostname github.com -X POST "$prefix/git/refs" --input -
    if ($LASTEXITCODE -ne 0 -or -not $created -or ($created | ConvertFrom-Json).object.sha -cne $Base) {
      throw 'Branch creation not confirmed; independently reconcile before continuing.'
    }
    $acknowledged = Invoke-Commit $Base @{ additions = @(@{ path = $path; contents = $encoded }) } 'test: apply isolated Ultron acceptance marker'
    if ($SimulateLostApplyAck) {
      throw 'Simulated loss of the sandbox apply acknowledgment. Use recover-apply, not apply.'
    }
    $acknowledged
  }
  'recover-apply' {
    $candidate = (Get-GhJson "$prefix/git/ref/heads/$Branch").object.sha
    Assert-MarkerCommit $candidate
    if ((Get-GhJson "$prefix/git/ref/heads/$Branch").object.sha -cne $candidate) {
      throw 'Canary ref changed during recovery. Stop; no write attempted.'
    }
    $candidate
  }
  'reject-stale' {
    if (-not $Applied -or $Applied -ceq $Base -or (Get-GhJson "$prefix/git/ref/heads/$Branch").object.sha -cne $Applied) {
      throw 'Expected applied commit is not live. No write attempted.'
    }
    Invoke-Commit $Base @{ additions = @(@{ path = $path; contents = $encoded }) } 'test: apply isolated Ultron acceptance marker' $true
  }
  'rollback' {
    if (-not $Applied -or (Get-GhJson "$prefix/git/ref/heads/$Branch").object.sha -cne $Applied) {
      throw 'Expected applied commit is not live. No write attempted.'
    }
    Assert-MarkerCommit $Applied
    Invoke-Commit $Applied @{ deletions = @(@{ path = $path }) } 'revert: restore sandbox tree after Ultron acceptance'
  }
}
