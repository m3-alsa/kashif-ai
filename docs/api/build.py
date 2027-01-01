"""Compile API01 from explicit allowlists. Never export a DB model wholesale."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parent / "database"))
import build_dictionary

tables = build_dictionary.build()["tables"]
# The historical DB01 catalogue predates the additive Evidence 0005 migration.
tables["k_import_grant"] = dict(area="Evidence", fields={})
tables["k_reader_proposal"] = dict(area="Evidence", fields={"version":"bigint"})
tables["k_mcp_grant"] = dict(area="Reviews", fields={})
tables["k_report_template"] = dict(area="Reviews", fields={"version":"bigint"})
tables["k_report_review"] = dict(area="Reviews", fields={})
tables["k_report_change"] = dict(area="Reviews", fields={})
tables["k_report_pdf"] = dict(area="Reviews", fields={})
roles = dict(M="manager", A="analyst", R="reviewer", P="public")
models = {}
paths = {}
spec = dict(openapi="3.1.1", info=dict(title="kashif AI · API02", version="1.0.0-draft.2"),
            servers=[dict(url="/api/v1")], paths=paths,
            components=dict(schemas=models, securitySchemes={
                "ImportBearer": {"type":"http","scheme":"bearer",
                    "description":"تفويض استيراد محدود للعميل المحلي. احتفظ بملف ارتباط CSRF من auth/csrf للكتابة."},
                "McpBearer": {"type":"http","scheme":"bearer",
                    "description":"تفويض موارد المراجع المحلي. يتطلب ملف ارتباط CSRF مستقلًا من auth/csrf."},
                "Session": {"type": "apiKey", "in": "cookie", "name": "sessionid"},
                "CSRF": {"type": "apiKey", "in": "header", "name": "X-CSRFToken"}}))
simple = dict(import_format=dict(type="string", enum=["nmap-xml","nuclei-jsonl"]),
              minutes=dict(type="integer", enum=[15,30,60]),
              uid=dict(type="string", format="uuid"),
              time=dict(type="string", format="date-time", pattern="Z$"),
              digest=dict(type="string", pattern="^[a-f0-9]{64}$"),
              num=dict(type="integer", minimum=0, maximum=9007199254740991),
              pos=dict(type="integer", minimum=1, maximum=9007199254740991),
              cell=dict(type="string",maxLength=16000), flag=dict(type="boolean"), file=dict(type="string", format="binary"),
              pct=dict(type="number", minimum=0, maximum=100),
              secret=dict(type="string", minLength=1, maxLength=512, writeOnly=True),
              text=dict(type="string", minLength=1, maxLength=4000, pattern=r"\S"),
              token=dict(type="string", minLength=1, maxLength=2048))


# API02. Distinguish missing measurements from zero and enforce DB01 ranges.
simple.update(phone=dict(type="string", maxLength=32, description="Empty or 7–15 digits with phone punctuation"),
              email=dict(type="string", maxLength=254, description="Work email or empty"),
              digital=dict(type="string", maxLength=180, description="Professional contact handle or empty"),
              rank={"type":"integer","minimum":1,"maximum":5},
              port={"type":"integer","minimum":1,"maximum":65535})

def kind(t):
    """? suffix means nullable. A leading + means at least one item."""
    if t.endswith("?"):
        return {"anyOf": [kind(t[:-1]), {"type": "null"}]}
    if t[0] in "*+":
        return dict(type="array", items=kind(t[1:]), minItems=int(t[0] == "+"), maxItems=500)
    if t in simple:
        return simple[t]
    if t.isdigit():
        return dict(simple["text"], maxLength=int(t))
    if "|" in t:
        return dict(type="string", enum=t.split("|"))
    return {"$ref": "#/components/schemas/" + t}


def obj(fields):
    props, required = {}, []
    for part in fields.split():
        key, t = part.split(":")
        name = key.rstrip("?")
        if name in props:
            raise ValueError(part)
        props[name] = kind(t)
        if key == name:
            required.append(name)
    return dict(type="object", properties=props, required=required, additionalProperties=False)


def define(name, fields):
    if name in models:
        raise ValueError(name)
    models[name] = obj(fields)


def shapes(source):
    for line in source.strip().splitlines():
        name, fields = line.split(" ", 1)
        define(name, fields)


shapes("""
Issue code:80 path:240 row_id?:uid message:text
Problem code:80 message:text correlation_id:uid issues:*Issue current_version?:pos
RoleInfo id:uid display_name:180 role:manager|analyst|reviewer must_change_password:flag version:pos
Session user:RoleInfo period_id:uid expires_at:time
AccountCounts total:num manager:num analyst:num reviewer:num active:num disabled:num
Account id:uid login:150 display_name:180 phone:phone email:email digital_address:digital role:manager|analyst|reviewer is_active:flag version:pos
Client id:uid name:240 reference:48 active:flag version:pos
Grant id:uid contract_ref:128 revision:pos purpose:assessment|delivery|followup|risk starts_at:time ends_at:time revoked_at:time? recipient_ref:180? version:pos
Assignment id:uid account_id:uid role:analyst|reviewer starts_at:time ends_at:time? version:pos
ScopeTarget limit:240 address:49 ports:+port
Scope id:uid revision:pos authorization_id:uid limits:+240 exclusions:*240 effective_at:time targets?:*ScopeTarget
Engagement id:uid reference:48 client_id:uid name:240 status:draft|active|closed|cancelled starts_at:time? ends_at:time? scope_id:uid? dictionary_version_id:uid? period_id:uid version:pos client_name:240
Result id:uid version?:pos
Accepted job_id:uid state:queued|waiting
Outcome state:pending|committed|rejected result_ref:uid? finished_at:time?
Layout columns:+80 widths:*pos pinned:*Window theme:light|dark density:comfortable|compact version:pos
FindingView name:60 size:pos spacing:compact|normal|spacious columns:+80 widths:+pos hidden:*80 sticky:80? order:40 filters:cell
FindingViews views:*FindingView version:num
FindingViewsInput views:*FindingView
FindingExportInput format:csv|xlsx columns:+80 order:40 filters:cell mask:10000 snapshot:digest
FindingExportFile format:csv|xlsx columns:+80 order:40 filters:cell mask:10000 snapshot:digest ticket:token
FindingExport ticket:token digest:digest count:pos
Reason reason:text
AssignmentInput account_id:uid role:analyst|reviewer reason:text
GrantInput contract_ref:128 grantor:160 purpose:assessment|delivery|followup|risk scope:+240 recipient_ref?:180 starts_at:time ends_at:time
EngagementInput name:240 reference:48 starts_at?:time ends_at?:time dictionary_version_id?:uid
ScopeInput authorization_id:uid limits:+240 exclusions:*240 targets?:*ScopeTarget
Job id:uid version:pos state:queued|leased|waiting|done|cancelled|failed|reconcile last_seq:num result_ref?:uid
Progress done:num? total:num? unit:32? percent:pct?
EventData state:48 progress?:Progress output_id?:uid reason_code?:80 attempt_id?:uid
Event event_id:uid job_id:uid sequence:pos contract_version:pos category:progress|state|output|incident occurred_at:time correlation_id:uid engagement_id:uid? entity_id:uid data:EventData
Delta mode:events|snapshot through:num has_more:flag events:*Event snapshot:Job?
Option key:80 value:240
Input receipt_id:uid role:80
Row row_id:uid source?:80 profile_version_id?:uid overrides?:*Option inputs?:*Input
Edge consumer:uid provider:uid required_output_role:80
DashboardCounts total:num draft:num in_progress:num completed:num other:num
DashboardTask id:uid name:240 number:pos state:draft|queued|running|pausing|paused|waiting|cancelling|cancelled|completed|partial|failed engagement_id:uid client_name:240 engagement_name:240 period_id:uid created_at:time
Dashboard items:*DashboardTask total:num next_cursor:token? counts:DashboardCounts
TaskInput name:240 policy:wait|continue_independent|stop_remaining rows:*Row dependencies:*Edge
RowMap row_id:uid operation_id:uid
DraftSaved id:uid version:pos rows:*RowMap issues:*Issue
Task id:uid version:pos name:240 number:pos policy:wait|continue_independent|stop_remaining state:draft|queued|running|pausing|paused|waiting|cancelling|cancelled|completed|partial|failed rows:*SavedRow dependencies:*Edge
SavedRow row_id:uid operation_id:uid version:pos source:80? profile_version_id:uid? overrides:*Option inputs:*Input
Pin operation_id:uid operation_version:pos profile_version_id:uid profile_revision:pos receipt_ids:*uid
Confirmed task_id:uid version:pos state:32 jobs:*uid
Operation id:uid version:pos task_id:uid position:pos source:80? state:draft|queued|waiting|running|pausing|paused|cancelling|cancelled|completed|partial|failed|skipped profile_version_id:uid? progress:Progress last_seq:num? job_id:uid? attempts:num outputs:num? reason:text? created_at:time task_number:pos activity:80 stage:80? attempt_id:uid? attempt_number:pos? last_event_at:time? health:ReaderHealth? reader_release:80? receipt_ids:*uid missing_required:num? reading_id:uid? integrity:verified|mismatch|missing|error|unknown
Attempt id:uid number:pos previous_id:uid? outcome:running|completed|partial|failed|cancelled|unknown started_at:time ended_at:time? reason:text? job_id:uid?
Output id:uid attempt_id:uid ordinal:pos role:80 required:flag receipt_id:uid? state:expected|saved|missing|failed|partial reason:text?
Reader id:uid name:160 code:64 source:80 active:flag version:pos health:ReaderHealth
Profile id:uid profile_id:uid revision:pos version:pos format:48 reader_release:80 state:draft|published|retired|revoked defaults:*Option allowed_changes:*80 contract_version:pos input_spec:InputSpec published_at:time? reason:text?
ProfileInput format:48 reader_release:80 package_digest:digest contract_version:pos defaults:*Option allowed_changes:*80 input_spec:InputSpec
ReaderProposalInput source:80 settings:ProfileInput submit:flag
ReaderProposal id:uid assignment_id:uid engagement_id:uid source:80 settings:ProfileInput state:draft|submitted|returned|published reason:text? published_id:uid? version:pos
ReaderReview decision:return|publish reason:text
ReaderExtension id:48 name:64 version:pos digest:digest output:80 format:48 prefix:32 separator:8 assignment:8
ExtensionCatalog entries:*ReaderExtension
BatchInput reference:64 source:80 observed_at?:time observed_until?:time observed_zone?:64 precision_kind:second|minute|hour|day|unknown missing_reason?:text coverage:+240 completeness:unknown|complete|partial
Batch id:uid reference:64 source:80 observed_at:time? missing_reason:text? completeness:unknown|complete|partial version:pos
Receipt id:uid batch_id:uid number:pos original_name:255 size_bytes:num sha256:digest received_at:time media_type:120 ordinal:pos
ImportAnalyst period_id:uid display_name:180
ImportGrant id:uid period_id:uid display_name:180 format:import_format expires_at:time last_used_at:time? revoked_at:time?
ImportGrants analysts:*ImportAnalyst grants:*ImportGrant external:flag
ImportGrantInput period_id:uid format:import_format minutes:minutes
IssuedImportGrant id:uid token:token?
RevokedImportGrant id:uid
ImportScope grant_id:uid batch_id:uid format:import_format version:pos
ImportStatus schema_version:pos operation_id:uid receipt_id:uid? reading_id:uid? state:uploaded|copying|reading|complete|partial|failed outcome:ImportOutcome? reason_code:80?
ImportOutcome unique:num repeated:num context:num rejected:num
Reading id:uid context_id:uid context_version:pos receipt_id:uid job_id:uid input_id:uid? profile_version_id:uid state:running|complete|partial|failed|cancelled applied:flag count:num? outcome?:ImportOutcome issues:*Issue attempt_id:uid? reader_release:80 started_at:time ended_at:time?
Difference field:120 before:text? after:text? locator:240
Comparison comparison_id:uid context_id:uid context_version:pos differences:*Difference outcome?:ImportOutcome expires_at:time
Observation id:uid ordinal:pos kind:80 locator:240 normalized:*Option field_sources:*Option observed_at:time?
Asset id:uid kind:80 display_name:240 aliases?:*240 endpoint_ids?:*uid version:pos criticality:rank? last_seen:time? criticality_basis:text?
Service id:uid asset_id:uid transport:24 port:port endpoint:255 name:128? product:180? release:96? version:pos
Relation id:uid from_asset_id:uid to_asset_id:uid kind:80 state:observed|inferred|rejected sources:+uid version:pos
Finding id:uid asset_id:uid asset_name?:240 source?:80 last_seen?:time? service_id:uid? title:320 severity:unknown|info|low|medium|high|critical verdict:pending|potential|confirmed|false_positive|inconclusive version:pos priority:rank? priority_reason:text asset_importance?:rank? created_at?:time
Source field:120 observation_id:uid reading_id:uid receipt_id:uid input_id:uid? job_id:uid attempt_id:uid? locator:240 attempt_number:pos? batch_id:uid
Occurrence id:uid batch_id:uid observed_at:time? sources:+Source
BatchDiff id:uid scope:full|partial|incompatible persistent:*uid added:*uid absent:*uid rationale:text
Dictionary id:uid revision:pos state:draft|published|retired version:pos
Entry id:uid category:64 normalized_key:180 label:200 definition:text alias_of_id:uid? version:pos
Proposal id:uid label:200 category:64 description:text state:pending|accepted|merged|rejected version:pos reason:text? entry_id:uid?
Import id:uid version:pos filename:160 source:96 source_release:64 created_at:time columns:*64 reversed_count:num? sha256:digest state:preview|applied|cancelled|reversed total:num additions:num updates:num duplicates:num rejected:num
ImportDiff field:64 before:cell? after:cell? locator:240
ImportRow ordinal:pos external_key:160? disposition:add|update|duplicate|reject diff:*ImportDiff reason:text?
ReferenceValue key:64 value:cell
Reference id:uid source:96 external_key:160 revision:pos action:publish|restore|withdraw values:*ReferenceValue
RiskProof id:uid number:pos original_name:255
RepairSource receipt_id:uid engagement_id:uid reference:64 filename:255 number:pos complete:flag
ReturnSource occurrence_id:uid engagement_id:uid period_id:uid finding_id:uid reference:64 batch:64 observed_at:time
Cycle id:uid repair_sources?:*RepairSource return_sources?:*ReturnSource risk_status?:none|active|scheduled|pending risk_grants?:*Grant proofs?:*RiskProof title?:320 finding_id:uid scope_key:96 state:open|in_progress|pending_review|closed current_due:time original_due:time period_id:uid version:pos number:pos founding_occurrence_id:uid policy_id:uid? manual_reason:text? owner_assigned:flag reviewer_assigned:flag
Proof id:uid comparison?:text source_period?:uid filename?:255 sha256?:64 observed_at?:time? complete?:flag receipt_id:uid occurrence_id:uid? submitted_by_id:uid outcome:pending|verified|insufficient|rejected reason:text? version:pos
Risk id:uid effective?:pending|scheduled|active|expired|suspended|revoked|rejected decision_reason?:text? decided_at?:time? revoked_at?:time? revoke_reason?:text? starts_at:time ends_at:time state:pending|accepted|rejected|revoked reason:text version:pos
Draft id:uid version:pos summary:text items:*uid gaps:*text
FrozenScope id:uid limits:+240 exclusions:*240 authorization:uid
FrozenReceipt id:uid number:pos original_name:255 sha256:digest size_bytes:num
FrozenTask id:uid number:pos name:240 state:32 created_at:time
FrozenOperation id:uid task_id:uid position:num source:80? state:32 reason:text? created_at:time
FrozenAttempt id:uid operation_id:uid number:pos outcome:32 started_at:time ended_at:time?
SubmissionOverview reviewer:cell receipts:*FrozenReceipt tasks:*FrozenTask operations:*FrozenOperation attempts:*FrozenAttempt assets:num services:num relations:num findings:num occurrences:num scope:FrozenScope
PreviewFinding id:uid title:320 verdict:32 severity:32
Preview preview_id:512 version:pos issues:*Issue expires_at:time overview:SubmissionOverview selected:*PreviewFinding
Submission id:uid number:pos snapshot_id:uid sha256:digest submitted_at:time state:submitted|accepted|returned
FrozenItem item_id:uid occurrence_id:uid title:320 evidence:*Source values:*Option
Note item_id:uid body:text
Decision id:uid accepted:flag report_id:uid? reason:text? notes:*Note report_reference?:80? decided_at?:time
Suggestion id:uid state:queued|working|succeeded|failed|cancelled|timeout model_release:120 job_id:uid version:pos
SuggestionItem id:uid item_id:uid proposal:text choice:pending|kept|edited|rejected version:pos
Report id:uid reference:80 version:pos decision_id:uid current_id:uid? correction_id:uid? snapshot_id:uid
Edition id:uid revision:pos sha256:digest issued_at:time replaced_at:time? template_release?:64 changes?:*SectionChange
SectionChange kind:style|summary|text|table|image|page_break|findings|inventory|evidence|risks|chart|recommendations|cover|contents position:num state:changed|added|removed|moved
ReviewInput action:comment|resolve|keep_local|load_latest section_id?:64 parent_id?:uid body?:2000
ReportNote id:uid report_version:pos author:180 created_at:time action:comment|resolve|keep_local|load_latest section_id?:64 parent_id:uid? body?:2000
PdfRequest version_id:uid sha256:digest
PdfArtifact sha256:digest word_sha256:digest bytes:pos
Delivery id:uid report_version_id:uid recipient_ref:180 requested_at:time available_at:time received_at:time sha256:digest pdf_sha256?:digest receipt_ref:160
ComponentImpact id:uid engagement_id:uid engagement:240 task_id:uid task:240 task_state:32 position:pos revision:pos release:80 state:32
Component id:uid control?:restart_worker|reconnect_broker control_state?:idle|pending|observed|expired requested_at?:time? waiting?:num wait_seconds?:num diagnostic?:ready|credentials|not_listed|offline|invalid|unknown linked?:num reader_id?:uid reader_name?:160 source?:80 code:80 kind:80 active:flag release:120 readiness:ready|degraded|unavailable|unknown stale:flag measured_at:time? version:pos contract_version:pos
Measurement measured_at:time cpu_pct:pct? memory_bytes:num? free_bytes:num? readiness:ready|degraded|unavailable|unknown
Audit id:uid actor_id:uid? actor_name:180? account_ref:uid? occurred_at:time action:120 result:allowed|denied|failed reason_code:80?
Notice id:uid kind:80 alert_id:uid? read_at:time? created_at:time version:pos object_ref:uid?
Alert id:uid cycle:pos severity:info|warning|critical opened_at:time acknowledged_at:time? resolved_at:time? version:pos
Backup id:uid state:running|failed|verified|cancelled job_id:uid version:pos bundle_id:uid?
Bundle id:uid manifest_digest:digest verified_at:time? source:created|rediscovered format_version:pos version:pos manifest_ref:uid cutoff_at:time size_bytes:num
Restore id:uid state:running|reconciling|verified|blocked|failed job_id:uid version:pos bundle_id:uid target_ref:uid
Check id:uid kind:80 outcome:verified|blocked|conflict reason:text? source_ref:uid? covered_until:time? reviewer_id:uid
""")

shapes("""
Csrf csrf_token:token
Credentials login:150 password:secret
SignedOut signed_out:flag
PasswordChange current:secret replacement:secret
NewAccount login:150 display_name:180 phone?:phone email?:email digital_address?:digital role:manager|analyst|reviewer temporary_password:secret
AccountChange display_name:180 phone?:phone email?:email digital_address?:digital is_active:flag reason:text
NewClient name:240 reference:48
EditClient name:240 active:flag
Activation scope_id:uid dictionary_version_id:uid analyst_assignment_id:uid reviewer_assignment_id:uid
LayoutInput columns:+80 widths:*pos pinned:*Window theme:light|dark density:comfortable|compact
Confirmation pins:+Pin
TaskAction action:pause|resume|cancel reason:text
OperationAction action:cancel|retry|skip|reconcile reason:text
Upload file:file
ReadInput profile_version_id:uid context_id?:uid reason:text
Apply comparison_id:uid accept_partial:flag reason?:text
Applied context_id:uid version:pos selected_id:uid changed_fields:*120
NewReader code:64 name:160 source:80 publish_reason?:4000
Availability active:flag reason:text
Publication state:published|retired|revoked reason:text
ServiceReview token:64 action:accept|reject|detach reason:text
Verdict occurrence_id:uid verdict:potential|confirmed|false_positive|inconclusive reason:text
Match right_id:uid right_version:pos action:merge|separate|reject|undo previous_id?:uid reason:text
Baseline baseline_id:uid baseline_version:pos
EntryInput category:64 normalized_key:180 label:200 definition:text alias_of_id?:uid
ProposalInput category:64 label:200 description:text
ProposalDecision state:accepted|merged|rejected entry_id?:uid reason:text
ImportFile source:96 source_release:64 file:file
ImportDecision action:apply|cancel|reverse sha256:digest reason:text acknowledge_exclusions?:flag preserve_newer?:flag
Enrich revision_id:uid explanation:text
Deadline severity:unknown|info|low|medium|high|critical days:pos
Policy rules:+Deadline calendar:80 zone:64 effective_at:time
PolicyView id:uid revision:pos policy:Policy
CycleInput founding_occurrence_id:uid scope_key:96 policy_id?:uid manual_reason?:text due?:time
Owner account_id:uid role:owner|reviewer permissions:+80 reason:text
Due revised_due:time reason:text
RiskInput starts_at:time ends_at:time reason:text
RiskDecision state:accepted|rejected authorization_id:uid proof_ref?:uid reason:text
ProofInput receipt_id:uid engagement_id:uid occurrence_id?:uid comparison:text
Verification proof_id:uid proof_version:pos receipt_id:uid outcome:verified|insufficient|rejected reason:text
Return new_occurrence_id:uid accepted:flag reason:text
ReturnResult decision_id:uid new_cycle_id:uid?
DraftInput summary:text items:*uid gaps:*text
SubmissionInput preview_id:512
Review snapshot_id:uid accepted:flag reason?:text notes?:*Note
Assistant enabled:flag ready:flag model_release:96
Editor assistant?:Assistant correction_version?:pos version:pos working_text:50000? recommendations:*Recommendation correction_id:uid? document?:ReportDocument inventory?:*ReportAsset client?:text case?:text period?:text
ReportDocument schema:pos snapshot_id:uid sections:+ReportSection style?:ReportStyle
ReportStyle font?:80 size?:pos margin_mm?:pos header?:cell footer?:cell watermark?:cell page_numbers?:flag company?:cell logo?:44000 client_logo?:44000 template_id?:uid template_version?:pos
ReportSection id:64 kind:summary|text|table|image|page_break|findings|inventory|evidence|risks|chart|recommendations|cover|contents title?:cell text?:cell rows?:++cell image?:44000 receipt_id?:uid item_ids?:+uid align?:start|center|end bold?:flag italic?:flag underline?:flag list?:ordered|bullet|none marks?:*ReportMark
ReportMark start:num end:pos bold?:flag italic?:flag underline?:flag
TemplateInput name:80 style:TemplateBrand kinds:+32
TemplateBrand font?:80 size?:pos margin_mm?:pos page_numbers?:flag company?:cell logo?:44000
ReportTemplate id:uid version:pos name:80 style:TemplateBrand kinds:+32
ReportTemplates items:*ReportTemplate
Recommendation item_id:uid body:text provenance:manual|assisted suggestion_item_id?:uid
ReportInput working_text:50000 recommendations:*Recommendation correction_id?:uid document?:ReportDocument
ReportPreview preview_digest:digest template_release:64 version:pos sections:+text issues:*Issue inventory?:*ReportAsset links?:*ReportLink partial?:*text document?:ReportDocument
ReportAsset id?:uid name:240 services:*text
ReportLink source:240 kind:64 target:240
IssueReport template_release:64 preview_digest:digest
Correction previous_id:uid reason:text
CorrectionState id:uid previous_id:uid replacement_id:uid? reason:text cancellation_reason:text? state:pending|applied|cancelled version:pos
Replacement previous_id:uid report_version:pos preview_digest:digest template_release:64
DeliveryPreview report_version_id:uid sha256:digest grants:*Grant
DeliveryInput authorization_id:uid report_version_id:uid sha256:digest pdf_sha256?:digest recipient_ref:180 requested_at:time available_at:time received_at:time receipt_ref:160
SuggestInput snapshot_id:uid items:+uid
Choice report_version:pos choice:kept|edited|rejected body?:text
MonitorOption key:sample_interval_seconds|stale_after_seconds value:15|30|60|120|300|600
Settings model_release?:96 active:flag values:*MonitorOption reason:maintenance|quality_review|monitoring_policy|return_to_service|restart_worker|reconnect_broker
Ack cycle:pos
ReadNotice read:flag
ScheduleInput destination_ref:uid cadence:daily|weekly weekday?:pos local_time:5 zone:64 keep_count:pos enabled:flag
Schedule id:uid version:pos settings:ScheduleInput next_run_at:time?
BackupInput destination_ref:uid reason:text
Manifest manifest_ref:uid manifest_digest:digest
RestoreInput isolated_target_ref:uid manifest_digest:digest confirmed:flag comparison_id?:uid
CycleEvent actor_name?:180 action?:80 previous_due?:time revised_due?:time reason?:text kind:assignment|due|risk|verification|return occurred_at:time reference_id:uid
TrainingRecord finding_id:uid line:pos raw:text normalized:text
TrainingIssue code:80 locator:80
TrainingResults items:*Finding records:*TrainingRecord issues:*TrainingIssue state:partial|complete|failed
ReviewReading id:uid batch_id:uid receipt_id:uid number:pos state:complete|partial count:num
Summary rows:num? unique_findings:num? confirmed:num? partial:flag review_readings?:*ReviewReading
Diagnostics admission?:normal|limited|paused|unknown host_cpu?:pct? host_memory?:pct? free_bytes?:num? sampled_at?:time? wait_seconds?:num measured_at:time pending:num stale_leases:num unconfirmed:num committed_effects:num
FollowupNeed finding_id:uid confirmed_at:time title:320 severity:80 version:pos occurrence_id:uid? scope_key:96 cycle_id:uid? owner_assigned:flag reviewer_assigned:flag
Readiness required:*FollowupNeed version:pos activation_issues:*Issue closure_issues:*Issue missing_followups:*uid
Preflight task_id:uid version:pos pins:+Pin? issues:*Issue policy_effect:text
Window engagement_id:uid period_id:uid operation_id:uid attempt_id?:uid output_id?:uid tab:status|timeline|outputs|findings
ReaderHealth active:flag readiness:ready|degraded|unavailable|unknown stale:flag measured_at:time? current_release:80?
OptionRule key:80 kind:choice|boolean|integer|text choices:*240 required:flag editable:flag
InputSpec roles:+80 required_fields:*80 max_bytes:pos options:*OptionRule
Integrity copy_kind:original|working ordinal:pos? checked_at:time outcome:verified|mismatch|missing|error reason:text?
ServiceLink finding_id:uid occurrence_id:uid version:pos title:320 asset_id:uid service_id:uid? token:64 state:eligible|time|coverage|port|transport|address|endpoint|ambiguous|accepted|rejected|detached address:240 port:pos? transport:24? host_observation:uid inventory_observation:uid result_observation:uid inventory_path:240 result_path:240 inventory_time:time? result_time:time? decision_id:uid? reason:text? actor_id:uid?
AssetFact asset_id:uid service_id:uid? field:120 value:text observation_id:uid locator:240
MatchSnapshot linked:flag left_version:pos right_version:pos left_verdict:pending|potential|confirmed|false_positive|inconclusive right_verdict:pending|potential|confirmed|false_positive|inconclusive left_sources:*uid right_sources:*uid
VerdictView id:uid revision:pos verdict:potential|confirmed|false_positive|inconclusive previous:pending|potential|confirmed|false_positive|inconclusive occurrence_id:uid sources:*uid reason:text decided_at:time actor_id:uid
MatchView decided_at:time before:MatchSnapshot after:MatchSnapshot id:uid left_finding_id:uid right_finding_id:uid action:merge|separate|reject|undo previous_id:uid? rule_release:80 reason:text
EnrichmentView id:uid revision_id:uid policy_release:80 explanation:text prior_version:pos external_key:160 revision:pos priority:rank? severity:32 criticality:rank? verdict:32 reference_severity:cell? created_at:time
SnapshotView submission:Submission summary:text gaps:*text can_accept:flag blockers:*Issue overview:SubmissionOverview
Trace edition_id:uid action:80 occurred_at:time role:manager|analyst|reviewer reference_id:uid
CycleAssignment id:uid role:owner|reviewer account_id:uid starts_at:time ends_at:time? permissions:+80 version:pos
Location id:uid label:160 purpose:backup|isolated_restore available:flag
ComponentChange actor:180 occurred_at:time action:80 version:pos? reason:96?
SettingsView version:pos values:*MonitorOption defaults:*MonitorOption history:*ComponentChange
CleanupPreview digest:digest expires_at:time eligible_bytes:num protected_bytes:num
CleanupRequest digest:digest confirmed:flag reason:text
RestoreAccepted job_id:uid state:queued|waiting restore_id:uid
BackupAccepted job_id:uid state:queued|waiting backup_id:uid
SuggestionAccepted job_id:uid state:queued|waiting request_id:uid
""")


models["ReportDocument"]["properties"]["schema"] = dict(kind("pos"),maximum=1)
models["ReportDocument"]["properties"]["sections"].update(maxItems=64)
report_section = models["ReportSection"]["properties"]
report_section["title"] = dict(kind("cell"),maxLength=160)
report_section["rows"].update(maxItems=50)
report_section["rows"]["items"].update(maxItems=10)
report_section["rows"]["items"]["items"] = dict(kind("cell"),maxLength=500)
report_section["marks"].update(maxItems=100)
report_style = models["ReportStyle"]["properties"]
report_style["font"].update(enum=["Arial","Calibri","Tahoma","Times New Roman"])
report_style["size"] = dict(kind("pos"),minimum=9,maximum=18)
report_style["margin_mm"] = dict(kind("pos"),minimum=10,maximum=35)
for key in ("header","footer","company","watermark"):
    report_style[key] = dict(kind("cell"),maxLength=120)
for key in models["TemplateBrand"]["properties"]:
    models["TemplateBrand"]["properties"][key] = report_style[key]
for key in ("TemplateInput","ReportTemplate"):
    models[key]["properties"]["kinds"].update(maxItems=64,items=report_section["kind"])
models["ReportTemplates"]["properties"]["items"].update(maxItems=64)
models["MonitorOption"]["allOf"] = [{
    "if": {"properties": {"key": {"const": "sample_interval_seconds"}}},
    "then": {"properties": {"value": {"enum": ["15", "30", "60"]}}},
    "else": {"properties": {"value": {"enum": ["120", "300", "600"]}}},
}]
models["Settings"]["allOf"] = [{
    "if": {"properties": {"reason": {"enum": ["restart_worker", "reconnect_broker"]}}},
    "then": {"properties": {"active": {"const": True}, "values": {"maxItems": 0}}, "not": {"required": ["model_release"]}}
}]
models["Settings"]["properties"]["values"].update(maxItems=2, uniqueItems=True, allOf=[
    {"contains": {"properties": {"key": {"const": key}}}, "minContains": 0, "maxContains": 1}
    for key in ("sample_interval_seconds", "stale_after_seconds")
])


def condition(model, key, values, yes, no=()):
    """Require dependent fields on the selected branch and forbid them otherwise."""
    rule = {"if": {"properties": {key: {"enum": values}}},
            "then": {"required": list(yes)}}
    if no:
        rule["else"] = {"not": {"anyOf": [{"required": [k]} for k in no]}}
    models[model].setdefault("allOf", []).append(rule)


for model, field, value, extra in [
    ("GrantInput", "purpose", "delivery", "recipient_ref"),
    ("ScheduleInput", "cadence", "weekly", "weekday"),
    ("Choice", "choice", "edited", "body"),
    ("Recommendation", "provenance", "assisted", "suggestion_item_id"),
    ("RiskDecision", "state", "accepted", "proof_ref"),
    ("Match", "action", "undo", "previous_id"),
]:
    condition(model, field, [value], [extra], [extra])
condition("Window","tab",["outputs"],["attempt_id","output_id"],["output_id"])
models["Preflight"]["oneOf"] = [
    {"properties":{"pins":kind("+Pin"),"issues":{"maxItems":0}}},
    {"properties":{"pins":{"type":"null"},"issues":{"minItems":1}}}]
models["Progress"]["oneOf"] = [
    {"properties":{"done":kind("num"),"unit":kind("32")}},
    {"properties":{k:{"type":"null"} for k in ("done","total","percent")}}]
models["Progress"]["allOf"] = [
    {"if":{"properties":{"total":{"enum":[0,None]}}},"then":{"properties":{"percent":{"type":"null"}}}}]
models["Grant"]["oneOf"] = [
    {"properties":{"purpose":{"const":"delivery"},"recipient_ref":kind("180")}},
    {"properties":{"purpose":{"not":{"const":"delivery"}},"recipient_ref":{"type":"null"}}}]
models["Backup"]["oneOf"] = [
    {"properties":{"state":{"const":"verified"},"bundle_id":kind("uid")}},
    {"properties":{"state":{"enum":["running","failed","cancelled"]},"bundle_id":{"type":"null"}}}]
models["Asset"]["oneOf"] = [
    {"properties":{"criticality":kind("rank"),"criticality_basis":kind("text")}},
    {"properties":{"criticality":{"type":"null"},"criticality_basis":{"type":"null"}}}]
models["Finding"]["anyOf"] = [
    {"properties":{"priority":{"type":"null"}}},
    {"properties":{"verdict":{"const":"confirmed"},"severity":{"not":{"const":"unknown"}}}}]
models["ReturnResult"]["description"] = "يُعاد معرّف دورة جديدة للعودة المقبولة وحدها."
models["Decision"]["oneOf"] = [
    {"properties":{"accepted":{"const":True},"report_id":kind("uid"),"notes":{"maxItems":0}}},
    {"properties":{"accepted":{"const":False},"report_id":{"type":"null"},"reason":kind("text")}}]
models["DeliveryGrant"] = dict(models["Grant"], properties={
    **models["Grant"]["properties"], "purpose":{"const":"delivery"},
    "recipient_ref":kind("180"), "revoked_at":{"type":"null"}})
models["DeliveryPreview"]["properties"]["grants"]["items"] = kind("DeliveryGrant")
# Manager-only projections. Never include contract limits in delivery previews.
models["Grant"]["properties"].update(grantor=kind("160"), scope=kind("+240"))
models["ScopeTarget"]["properties"]["ports"]["uniqueItems"] = True
condition("ImportRow", "disposition", ["reject"], ["reason"])
models["ImportRow"]["allOf"][0]["then"]["properties"] = {"reason":kind("text")}
condition("Review", "accepted", [False], ["reason"], ["notes"])
condition("Apply", "accept_partial", [True], ["reason"])
condition("ProposalDecision", "state", ["accepted", "merged"], ["entry_id"], ["entry_id"])
condition("BatchInput", "precision_kind", ["unknown"], ["missing_reason"], ["missing_reason"])
condition("BatchInput", "precision_kind", ["second", "minute", "hour", "day"],
          ["observed_at", "observed_zone"], ["observed_at", "observed_zone", "observed_until"])
models["CycleInput"]["oneOf"] = [{"required": ["policy_id"], "not": {"anyOf": [
    {"required": ["manual_reason"]}, {"required": ["due"]}]}},
    {"required": ["manual_reason", "due"], "not": {"required": ["policy_id"]}}]
models["ScheduleInput"]["properties"]["weekday"] = dict(type="integer", minimum=1, maximum=7)
models["ScheduleInput"]["properties"]["local_time"]["pattern"] = r"^([01]\d|2[0-3]):[0-5]\d$"
for model, key in [("CleanupRequest","confirmed"), ("RestoreInput", "confirmed"), ("ReadNotice", "read"), ("SignedOut", "signed_out")]:
    models[model]["properties"][key] = {"const": True}
models["Event"]["properties"]["contract_version"] = {"const": 1}
models["Confirmed"]["properties"]["state"] = {"const": "queued"}
models["Delta"]["oneOf"] = [
    dict(properties=dict(mode={"const": "events"}, snapshot={"type": "null"})),
    dict(properties=dict(mode={"const": "snapshot"}, snapshot=kind("Job"),
                         events={"maxItems": 0}, has_more={"const": False}))]
models["Problem"]["properties"]["code"] = kind(
    "invalid|bad_credentials|sign_in_required|csrf_failed|forbidden|not_found|version_conflict|"
    "key_conflict|pending|invalid_transition|stale_preview|invalid_cursor|file_unavailable|"
    "too_large|request_timeout|storage_limit|unsupported_format|rate_limited|unavailable|internal_error")

define("Empty", "")
models["ImportStatus"]["properties"]["schema_version"] = {"const":1}
# Keep local transport failures separate from the browser's exhaustive error vocabulary.
codes = models["Problem"]["properties"]["code"]["enum"]
models["ImportProblem"] = dict(models["Problem"], properties={
    **models["Problem"]["properties"],
    "code":dict(type="string", enum=[*codes,"duplicate_receipt","reader_unavailable","reader_ambiguous"])})

# Share the REST event payload with WebSocket and constrain each message direction.
shapes("""
Subscribe type:subscribe|unsubscribe job_id:uid period_id:uid after:num
Update type:32 event:Event
CatchUp type:32 job_id:uid through:num
Refresh type:32 topic:notifications|operations
Revoked type:32 code:session_ended|permission_changed
""")
for name, tag in [("Update","event"), ("CatchUp","ready"), ("Refresh","invalidate"), ("Revoked","revoked")]:
    models[name]["properties"]["type"] = {"const": tag}
models["ServerFrame"] = {"oneOf": [kind(n) for n in ("Update","CatchUp","Refresh","Revoked")]}


# The local bridge exposes only aggregate numbers and never accepts free-form queries.
shapes("""
McpAssignment period_id:uid display_name:180 engagement_id:uid reference:48
McpGrant id:uid period_id:uid display_name:180 reference:48 resources:+McpResource expires_at:time last_used_at:time? state:probe|verified|active|expired|revoked|blocked host:McpHost? host_version:McpHostVersion? protocol:McpProtocol? read_tested:flag
McpSeverity critical:num high:num medium:num low:num info:num unknown:num
McpVerdict pending:num potential:num confirmed:num false_positive:num inconclusive:num
McpFindings severity:McpSeverity verdict:McpVerdict
McpExample outcome:ImportOutcome findings:McpFindings
McpSettings enabled:flag ready:flag model_release:96 assignments:*McpAssignment grants:*McpGrant example:McpExample
McpInput period_id:uid minutes:minutes resources:+McpResource
IssuedMcpGrant id:uid token:token?
McpActivation reviewed:flag
McpGrantResult id:uid
McpBridgeInput event:list|read|cancel|confirm host:McpHost host_version:McpHostVersion protocol:McpProtocol resource:McpResource? request_id:uid
McpBridgeResult mode:probe|active resources:+McpResource withheld:flag data:McpData?
""")
models["McpResource"] = kind("outcome|findings")
models["McpHost"] = kind("lm-studio|lmstudio|LM Studio")
models["McpHostVersion"] = dict(type="string", maxLength=32,
    pattern=r"^(0|[1-9][0-9]{0,8})(\.(0|[1-9][0-9]{0,8})){2}(?![\s\S])")
models["McpProtocol"] = kind("2025-06-18|2025-11-25|2025-03-26|2024-11-05")
models["McpData"] = {"oneOf":[kind("ImportOutcome"),kind("McpFindings")]}
for model in ("McpGrant","McpInput","McpBridgeResult"):
    models[model]["properties"]["resources"].update(uniqueItems=True,maxItems=2)
# These unpaged server projections are not client input lists.
for field in ("assignments", "grants"):
    models["McpSettings"]["properties"][field].pop("maxItems")
models["McpActivation"]["properties"]["reviewed"] = {"const":True}
models["McpBridgeInput"]["description"] = "حدّ جسم طلب الجسر 1024 بايت. يجب أن يطابق التأكيد أو الإلغاء معرّف القراءة وموردها."
models["McpBridgeInput"]["if"] = {"properties":{"event":{"const":"list"}}}
models["McpBridgeInput"]["then"] = {"properties":{"resource":{"type":"null"}}}
models["McpBridgeInput"]["else"] = {"properties":{"resource":kind("McpResource")}}
models["McpBridgeResult"]["if"] = {"properties":{"withheld":{"const":True}}}
models["McpBridgeResult"]["then"] = {"properties":{"data":{"type":"null"}}}

models["McpBridgeResult"]["allOf"] = [
    {"if":{"properties":{"data":kind(model)}},
     "then":{"properties":{"resources":{"contains":{"const":resource}}}}}
    for resource, model in (("outcome","ImportOutcome"),("findings","McpFindings"))
]


def param(name, t, place="query", required=False):
    return {"name": name, "in": place, "required": required,
            "schema": kind(t) if isinstance(t, str) else t}


def media(schema, mime="application/json"):
    return {mime: {"schema": schema}}


def journeys():
    """Map a UI checkpoint to a role and its allowed alternatives."""
    for line in (ROOT/"journeys.txt").read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            flow, role, screen, actions, condition_text = line.split("|")
            yield flow, roles[role], screen, actions.split(), condition_text


def assemble():
    """Expand the compact route manifest into per-operation contracts and invariants."""
    verbs = {"G": ("get", 200), "P": ("post", 200), "C": ("post", 201),
             "Q": ("post", 202), "U": ("put", 200)}
    special = {"Word": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
               "Pdf": "application/pdf", "Binary": "application/octet-stream", "Spec": "application/json"}
    paths.clear()
    for line in (ROOT / "routes.txt").read_text(encoding="utf-8").splitlines():
        if line.startswith("#") or not line.strip():
            continue
        if line.startswith("["):
            owner, goal = line[1:-1].split()
            continue
        meta, summary, rule = line.split("|")
        letter, route, op, who, target, body, response, db, scenarios = meta.split()
        method, success = verbs[letter]
        args, security, refs = [], {}, ["k_" + t for t in db.split(",")]
        if target != "-" and "k_"+target not in refs:
            refs.append("k_"+target)
        local_import = op in {"importScope", "submitImport", "importStatus", "advanceImport"}
        delegated = local_import or op == "mcpBridge"
        if delegated:
            security["ImportBearer" if local_import else "McpBearer"] = []
        elif who != "P":
            security["Session"] = []
        if "{id}" in route:
            args.append(param("id", "uid", "path", True))
        if method != "get":
            security["CSRF"] = []
            if not delegated and op not in ("login", "logout", "changePassword"):
                args.append(param("Idempotency-Key", "uid", "header", True))
            if target != "-":
                args.append(param("X-Expected-Version", "num" if op in ("saveLayout","saveDraft","saveFindingViews","saveReportTemplate") else "pos", "header", True))
        if op == "submitImport":
            args += [param("X-Batch-ID", "uid", "header", True),
                     param("X-Import-Format", "import_format", "header", True),
                     param("X-Duplicate-Policy", "ask|reuse|new", "header", True)]
        if not delegated and who != "P" and (method != "get" or op in ("reportTemplates","findingViews","requestStatus","events","services","occurrences","job",
                "cycle","history","risks","proofs","finding","matches","decisions","assetSources","serviceLinks","enrichmentHistory",
                "receipt","receiptFile","integrity","readings","observations","observation","operation",
                "attempts","outputs","draft","preview","submissions","snapshotItems","submission","decision",
                "suggestions","suggestionItems","reports","editor","editions","reportPreview","reportFile","reportNotes","reportPdf")):
            args.append(param("X-Period-ID", "uid", "header", True))
        if op == "requestStatus":
            args.append(param("action", "80", required=True))
        if op == "reportTrace":
            args += [param("authorization_id","uid",required=True), param("version_id","uid",required=True)]
        if op in ("findings","summary"):
            args += [param("operation_id","uid"),param("attempt_id","uid"),param("reading_id","uid"),
                     param("batch_id","uid"),param("asset_id","uid")]
        if op == "operations":
            args += [param("readiness","ready|degraded|unavailable|unknown"),
                     param("integrity","verified|mismatch|missing|error|unknown")]
        if op == "reportPdf":
            args.append(param("sha256","digest",required=True))
        if op in ("reportFile","reportPdf"):
            args.append(param("version_id", "uid", required=True))
        if op == "events":
            args.append(param("after", "num", required=True))
        if op == "trainingResults":
            args.append(param("exercise","normalize|deduplicate|partial",required=True))
        if op == "dashboard":
            models["Dashboard"]["properties"]["items"]["maxItems"] = 100
            args += [param("status","all|draft|in_progress|completed|other"),param("cursor","token"),
                     param("limit",dict(type="integer",minimum=1,maximum=100,default=30))]
        if response.startswith("*"):
            page = response[1:] + "Page"
            if page not in models:
                extra = " counts:AccountCounts" if page == "AccountPage" else ""
                define(page, f"items:{response} total:num next_cursor:token?{extra}")
                models[page]["properties"]["items"]["maxItems"] = 100
            response = page
            args += [param("cursor","token"), param("limit",dict(type="integer",minimum=1,maximum=100,default=30))]
        if op in ("operations","findings","summary","listClients","listEngagements","listAccounts","entries","revisions","importRows","assets"):
            args.append(param("q","120"))
        if op == "listAccounts":
            args += [param("role","manager|analyst|reviewer"),param("status","active|disabled")]
        if op == "audit":
            args.append(param("account_id","uid"))
        if op == "operations":
            args += [param("state",models["Operation"]["properties"]["state"]), param("source","80"),
                     param("task_id","uid"), param("sort","newest|oldest")]
        if op in ("findings","summary"):
            args += [param(key,models["Finding"]["properties"][key]) for key in ("severity","verdict")]
        if op == "findings":
            args.append(param("order",dict(type="string",maxLength=40,
                pattern="^(priority|-?(title|asset_name|severity|source|verdict|last_seen)(,-?(title|asset_name|severity|source|verdict|last_seen)){0,2})$",
                description="Priority ranking or up to three distinct columns, prefixed with - for descending. Ties use ID. Restart on invalid_cursor.")))
        if op in ("services","occurrences","finding","assetSources","serviceLinks","matches","decisions","enrichmentHistory"):
            args.append(param("engagement_id","uid",required=True))
        errors = [400,403,408,413,429,500,503]
        if "{id}" in route or op in ("requestStatus","preferences","issueMcpGrant"):
            errors.append(404)
        if method != "get" or op in ("receiptFile","reportFile","reportPdf","events","job"):
            errors += [409]
        if body != "-":
            errors += [415,422]
        statuses = {str(code): {"description": {
            400:"صيغة أو مؤشر غير صالح",403:"انتهت الجلسة أو رُفض الوصول",404:"غير متاح",409:"تعارض أو طلب قيد الحسم",
            408:"انتهت مهلة استقبال الطلب",413:"حجم غير مقبول",415:"صيغة غير مدعومة",422:"مخالفات الحقول",429:"تجاوز حد الطلبات",
            500:"خطأ داخلي",503:"الخدمة غير متاحة"}[code], "content":media(kind("ImportProblem" if local_import else "Problem"))} for code in errors}
        content = media({"type":"object"} if response=="Spec" else kind("file"),special[response]) if response in special else media(kind(response))
        statuses[str(success)] = {"description": "قبول للمعالجة" if success == 202 else summary, "content":content}
        endpoint = dict(operationId=op,tags=[owner],summary=summary,description=rule,
                        parameters=args,security=[security] if security else [],responses=statuses)
        endpoint["x-version-field"] = ("number" if op == "review" else "version") if target != "-" else None
        endpoint.update({"x-roles":[roles[k] for k in who],"x-tables":refs,
                         "x-requirement":goal,"x-scenarios":["S"+s for s in scenarios.split(",")],
                         "x-version-source":None if target=="-" else "k_"+target})
        if body != "-":
            mime = "multipart/form-data" if body in ("Upload","ImportFile") else "application/json"
            endpoint["requestBody"] = dict(required=True,content=media(kind(body),mime))
        verbs_at_path = paths.setdefault("/"+route,{})
        if method in verbs_at_path:
            raise ValueError(line)
        verbs_at_path[method] = endpoint

    operations = {a["operationId"]:a for methods in paths.values() for a in methods.values()}
    for flow, role, screen, actions, _ in journeys():
        for action in actions:
            op = operations[action]
            if role not in op["x-roles"]:
                raise ValueError(f"{flow} / {screen}: {role} cannot call {action}")
            flows = op.setdefault("x-journeys", [])
            if flow not in flows:
                flows.append(flow)
    missing = [name for name,op in operations.items() if not op.get("x-journeys")]
    if missing:
        raise ValueError(f"Missing UI mapping: {missing}")


def event_schema():
    """Keep only the transitive dependencies of messages exchanged over the live channel."""
    defs = {}
    def visit(node):
        if isinstance(node, dict):
            if "$ref" in node:
                name = node["$ref"].split("/")[-1]
                if name not in defs:
                    defs[name] = visit(models[name])
                return {"$ref":"#/$defs/"+name}
            return {key:visit(value) for key,value in node.items()}
        return [visit(x) for x in node] if isinstance(node,list) else node
    return {"$schema":"https://json-schema.org/draft/2020-12/schema", "title":"kashif AI /ws/v1/",
            "oneOf":[visit(kind("Subscribe")),visit(kind("ServerFrame"))],"$defs":defs}


def ts(schema):
    """Project JSON field types. Conditional constraints remain the schema's responsibility."""
    if "$ref" in schema:
        return schema["$ref"].split("/")[-1]
    if "const" in schema:
        return json.dumps(schema["const"])
    if "enum" in schema:
        return " | ".join(map(json.dumps,schema["enum"]))
    for key in ("anyOf","oneOf"):
        if key in schema and "properties" not in schema:
            return " | ".join(ts(s) for s in schema[key])
    if "properties" in schema:
        if not schema["properties"] and schema.get("additionalProperties") is False:
            return "Record<string, never>"
        return "{ " + ", ".join(json.dumps(k)+("" if k in schema.get("required",[]) else "?")+": "+ts(v)
                                  for k,v in schema["properties"].items())+" }"
    if "items" in schema:
        return "Array<"+ts(schema["items"])+">"
    if schema.get("format")=="binary":
        return "Blob"
    return {"string":"string","integer":"number","number":"number","boolean":"boolean",
            "object":"Record<string, unknown>","null":"null"}[schema["type"]]


def declarations():
    lines = ["// Generated by build.py. Validate conditional rules with JSON Schema."]
    lines += [f"export type {k} = {ts(v)}" for k,v in models.items()]
    lines.append("export interface Operations {")
    for actions in paths.values():
        for api in actions.values():
            fields = dict(type="object",properties={p["name"]:p["schema"] for p in api["parameters"]},
                          required=[p["name"] for p in api["parameters"] if p["required"]])
            def payload(side):
                return ts(next(iter(side["content"].values()))["schema"])
            body = payload(api["requestBody"]) if "requestBody" in api else "never"
            outputs = ", ".join(code+": "+payload(x) for code,x in api["responses"].items())
            lines.append(f'  {api["operationId"]}: {{ parameters: {ts(fields)}, body: {body}, responses: {{ {outputs} }} }}')
    return "\n".join(lines+["}",""])


def build(check=False):
    assemble()
    for name, data in [("openapi.json",spec), ("events.schema.json",event_schema()),
                       ("contracts.d.ts",declarations()), ("index.html", (ROOT/"index.template").read_text(encoding="utf-8")
                        .replace("__SPEC__", json.dumps(spec,ensure_ascii=False,separators=(",",":")).replace("<",r"\u003c")))]:
        text = data if isinstance(data,str) else json.dumps(data,ensure_ascii=False,indent=2)+"\n"
        path = ROOT/name
        if check:
            if path.read_text(encoding="utf-8") != text:
                raise ValueError("Stale contract: "+name)
        else:
            path.write_text(text,encoding="utf-8",newline="\n")
        print(name,hashlib.sha256(text.encode()).hexdigest())


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("--check",action="store_true")
    build(args.parse_args().check)
