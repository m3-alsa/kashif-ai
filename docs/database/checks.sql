-- DB01 | disposable SQL fixtures only. Failure stops the run. No domain data kept.
BEGIN;
SET LOCAL search_path = kashif_spec, public;
SET LOCAL TIME ZONE 'UTC';
CREATE TEMP TABLE passed (test text PRIMARY KEY) ON COMMIT DROP;
CREATE FUNCTION pg_temp.u(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
    SELECT lpad(n::text, 32, '0')::uuid
$$;
CREATE FUNCTION pg_temp.reject(test_name text, expected text, command text, wanted text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    actual text;
BEGIN
    BEGIN
        EXECUTE command;
    EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS actual = CONSTRAINT_NAME;
        IF SQLSTATE <> expected OR (wanted IS NOT NULL AND actual IS DISTINCT FROM wanted) THEN
            RAISE EXCEPTION '% got % / % / %', test_name, SQLSTATE, actual, SQLERRM;
        END IF;
        INSERT INTO passed VALUES (test_name);
        RETURN;
    END;
    RAISE EXCEPTION 'Unexpected success for %', test_name;
END;
$$;

INSERT INTO k_account(id,login,display_name,password,role) VALUES
    (pg_temp.u(1),'manager','Manager','!','manager'),
    (pg_temp.u(2),'analyst','Analyst','!','analyst'),
    (pg_temp.u(3),'reviewer','Reviewer','!','reviewer');
INSERT INTO k_client(id,reference,name) VALUES (pg_temp.u(4),'A','Same'), (pg_temp.u(5),'B','Same');
INSERT INTO k_engagement(id,client_id,reference,name,created_by_id) VALUES
    (pg_temp.u(6),pg_temp.u(4),'E1','Test',pg_temp.u(1)), (pg_temp.u(7),pg_temp.u(5),'E1','Test',pg_temp.u(1));
INSERT INTO k_authorization(id,client_id,contract_ref,revision,grantor,purpose,recipient_ref,scope,starts_at,ends_at,recorded_by_id)
    VALUES (pg_temp.u(8),pg_temp.u(4),'A',1,'Owner','assessment',NULL,'{}','2026-01-01','2028-01-01',pg_temp.u(1)),
           (pg_temp.u(9),pg_temp.u(4),'D',1,'Owner','delivery','recipient','{}',now()-interval '1 day',now()+interval '1 day',pg_temp.u(1)),
           (pg_temp.u(10),pg_temp.u(4),'R',1,'Owner','risk',NULL,'{}','2026-01-01','2028-01-01',pg_temp.u(1));
INSERT INTO k_assignment(id,engagement_id,account_id,role,starts_at,ends_at,reason,assigned_by_id)
    SELECT pg_temp.u(n),pg_temp.u(6),pg_temp.u(2),'analyst','2026-01-01'::date+(n-11)*10,
           '2026-01-01'::date+(n-10)*10,'sample',pg_temp.u(1) FROM generate_series(11,12) n;
DO $test$ BEGIN PERFORM pg_temp.reject('overlap','23P01',$q$
    INSERT INTO k_assignment(engagement_id,account_id,role,starts_at,reason,assigned_by_id)
    VALUES (pg_temp.u(6),pg_temp.u(2),'analyst','2026-01-09','conflict',pg_temp.u(1))$q$,'k_assignment_ex1'); END; $test$;
INSERT INTO k_decision_context(id,client_id,engagement_id,authorization_id,actor_id,actor_role,decided_at,action)
    VALUES (pg_temp.u(13),pg_temp.u(4),pg_temp.u(6),pg_temp.u(8),pg_temp.u(2),'analyst','2026-01-02','submit'),
           (pg_temp.u(14),pg_temp.u(4),pg_temp.u(6),pg_temp.u(8),pg_temp.u(3),'reviewer','2026-01-02','review'),
           (pg_temp.u(15),pg_temp.u(4),pg_temp.u(6),pg_temp.u(9),pg_temp.u(1),'manager','2026-01-03','delivery'),
           (pg_temp.u(16),pg_temp.u(4),pg_temp.u(6),pg_temp.u(10),pg_temp.u(1),'manager','2026-01-02','risk');
INSERT INTO k_request_record(id,actor_id,period_key,action,request_key,body_digest)
    SELECT pg_temp.u(n),pg_temp.u(CASE WHEN n=17 THEN 2 ELSE 1 END),pg_temp.u(11),'fixture',pg_temp.u(n),repeat('a',64)
    FROM generate_series(17,19) n;
DO $test$ BEGIN PERFORM pg_temp.reject('same request, changed digest','23505',$q$
    INSERT INTO k_request_record(actor_id,period_key,action,request_key,body_digest)
    VALUES (pg_temp.u(2),pg_temp.u(11),'fixture',pg_temp.u(17),repeat('b',64))$q$,'k_request_record_uq1'); END; $test$;
INSERT INTO k_batch(id,client_id,engagement_id,reference,origin,source,precision_kind,missing_reason,coverage,submitted_by_id)
    SELECT pg_temp.u(n),pg_temp.u(4),pg_temp.u(6),n::text,'external','example','unknown','unknown','{}',pg_temp.u(2)
    FROM generate_series(20,21) n;
INSERT INTO k_receipt(id,batch_id,engagement_id,number,request_id,ordinal,submitted_by_id,received_at,original_name,size_bytes,sha256,storage_key,media_type)
    SELECT pg_temp.u(n+2),pg_temp.u(n),pg_temp.u(6),n,pg_temp.u(17),n-19,pg_temp.u(2),now(),'sample',2,repeat('a',64),pg_temp.u(n),'text/plain'
    FROM generate_series(20,21) n;
DO $test$ BEGIN PERFORM pg_temp.reject('cross-client receipt','23503',$q$
    INSERT INTO k_receipt(batch_id,engagement_id,number,request_id,ordinal,submitted_by_id,received_at,original_name,size_bytes,sha256,storage_key,media_type)
    VALUES(pg_temp.u(20),pg_temp.u(7),3,pg_temp.u(17),3,pg_temp.u(2),now(),'test',1,repeat('b',64),gen_random_uuid(),'text/plain')$q$,'k_receipt_fk5'); END; $test$;
DO $test$ BEGIN PERFORM pg_temp.reject('sealed receipt','23514',$q$UPDATE k_receipt SET number=99 WHERE id=pg_temp.u(22)$q$); END; $test$;
INSERT INTO k_reader_profile(id,code,name,source,manager_id) VALUES(pg_temp.u(24),'fixture','Fixture','saved',pg_temp.u(1));
INSERT INTO k_profile_version(id,profile_id,revision,format,contract_version,reader_release,package_digest,schema_spec,defaults,allowed_changes,state,published_at,author_id)
    VALUES(pg_temp.u(25),pg_temp.u(24),1,'text',1,'1',repeat('a',64),'{}','{}','{}','published',now(),pg_temp.u(1));
INSERT INTO k_job(id,engagement_id,owner_type,owner_ref,queue,effect_key)
    SELECT pg_temp.u(n),pg_temp.u(6),'fixture',pg_temp.u(n),'test',pg_temp.u(n) FROM generate_series(26,30) n;
INSERT INTO k_reading_context(id,receipt_id,engagement_id,import_ref)
    SELECT pg_temp.u(n),pg_temp.u(n-9),pg_temp.u(6),pg_temp.u(n) FROM generate_series(31,32) n;
INSERT INTO k_reading(id,context_id,receipt_id,engagement_id,batch_id,job_id,independent_reason,source,profile_version_id,reader_release,started_at,ended_at,state)
    SELECT pg_temp.u(n),pg_temp.u(n-2),pg_temp.u(n-11),pg_temp.u(6),pg_temp.u(n-13),pg_temp.u(n-7),'fixture','text',pg_temp.u(25),'1',now(),now(),'complete'
    FROM generate_series(33,34) n;
DO $test$ BEGIN PERFORM pg_temp.reject('wrong current reading','23503',$q$
    UPDATE k_reading_context SET version=version+1,current_reading_id=pg_temp.u(34) WHERE id=pg_temp.u(31)$q$,'k_reading_context_fk7'); END; $test$;
SET CONSTRAINTS k_applied_reading IMMEDIATE;
DO $test$ BEGIN PERFORM pg_temp.reject('unrecorded switch','23514',$q$
    UPDATE k_reading_context SET version=version+1,current_reading_id=pg_temp.u(33) WHERE id=pg_temp.u(31)$q$); END; $test$;
SET CONSTRAINTS k_applied_reading DEFERRED;
UPDATE k_reading_context SET version=version+1,current_reading_id=pg_temp.u(33) WHERE id=pg_temp.u(31);
INSERT INTO k_application_decision(context_id,revision,selected_id,engagement_id,authority_id,reason,decided_at)
    VALUES(pg_temp.u(31),2,pg_temp.u(33),pg_temp.u(6),pg_temp.u(13),'first',now());
SET CONSTRAINTS k_applied_reading IMMEDIATE;
INSERT INTO k_observation(id,reading_id,engagement_id,batch_id,ordinal,kind,locator,raw_value,normalized)
    SELECT pg_temp.u(n),pg_temp.u(n-2),pg_temp.u(6),pg_temp.u(n-15),1,'sample','{}','{}','{}' FROM generate_series(35,36) n;
INSERT INTO k_asset(id,client_id,identity_key,kind,display_name)
    SELECT pg_temp.u(n),pg_temp.u(4),n::text,'example','A' FROM generate_series(37,38) n;
INSERT INTO k_service(id,asset_id,transport,port,endpoint) VALUES(pg_temp.u(39),pg_temp.u(38),'tcp',443,'sample');
DO $test$ BEGIN PERFORM pg_temp.reject('wrong asset','23503',$q$
    INSERT INTO k_finding(client_id,asset_id,service_id,definition_key,location_key,title)
    VALUES(pg_temp.u(4),pg_temp.u(37),pg_temp.u(39),'D','L','Test')$q$,'k_finding_fk5'); END; $test$;
INSERT INTO k_finding(id,client_id,asset_id,service_id,definition_key,location_key,title)
    VALUES(pg_temp.u(40),pg_temp.u(4),pg_temp.u(38),pg_temp.u(39),'D','L','Test');
INSERT INTO k_occurrence(id,client_id,engagement_id,finding_id,batch_id,rule_release,basis)
    SELECT pg_temp.u(n),pg_temp.u(4),pg_temp.u(6),pg_temp.u(40),pg_temp.u(n-21),'1','{}' FROM generate_series(41,42) n;
INSERT INTO k_field_source(engagement_id,batch_id,occurrence_id,observation_id,field,locator,transformation,rule_release)
    VALUES(pg_temp.u(6),pg_temp.u(20),pg_temp.u(41),pg_temp.u(35),'title','{}','raw','1');
DO $test$ BEGIN PERFORM pg_temp.reject('wrong observation batch','23503',$q$
    INSERT INTO k_field_source(engagement_id,batch_id,occurrence_id,observation_id,field,locator,transformation,rule_release)
    VALUES(pg_temp.u(6),pg_temp.u(20),pg_temp.u(41),pg_temp.u(36),'title','{}','raw','1')$q$,'k_field_source_fk6'); END; $test$;
-- Guard the nullable side of MATCH SIMPLE.
INSERT INTO k_task(id,engagement_id,number,name,creator_id) VALUES(pg_temp.u(43),pg_temp.u(6),1,'Fixture',pg_temp.u(2));
INSERT INTO k_operation(id,task_id,engagement_id,position) VALUES(pg_temp.u(44),pg_temp.u(43),pg_temp.u(6),1);
INSERT INTO k_operation_input(id,operation_id,engagement_id,receipt_id,role,accepted_at)
    VALUES(pg_temp.u(45),pg_temp.u(44),pg_temp.u(6),pg_temp.u(22),'primary',now());
INSERT INTO k_reading_context(id,receipt_id,engagement_id,input_id)
    VALUES(pg_temp.u(46),pg_temp.u(22),pg_temp.u(6),pg_temp.u(45));
DO $test$ BEGIN PERFORM pg_temp.reject('independent reading on row input','23514',$q$
    INSERT INTO k_reading(context_id,receipt_id,engagement_id,batch_id,job_id,independent_reason,source,profile_version_id,reader_release,started_at)
    VALUES(pg_temp.u(46),pg_temp.u(22),pg_temp.u(6),pg_temp.u(20),pg_temp.u(26),'independent','text',pg_temp.u(25),'1',now())$q$); END; $test$;
INSERT INTO k_attempt(id,operation_id,engagement_id,number,started_at)
    VALUES(pg_temp.u(47),pg_temp.u(44),pg_temp.u(6),1,now());
INSERT INTO k_job(id,operation_id,attempt_id,engagement_id,owner_type,owner_ref,queue,effect_key)
    VALUES(pg_temp.u(48),pg_temp.u(44),pg_temp.u(47),pg_temp.u(6),'fixture',pg_temp.u(44),'sample',pg_temp.u(48));
INSERT INTO k_reading(context_id,receipt_id,engagement_id,batch_id,job_id,input_id,operation_id,source,profile_version_id,reader_release,started_at)
    VALUES(pg_temp.u(46),pg_temp.u(22),pg_temp.u(6),pg_temp.u(20),pg_temp.u(48),pg_temp.u(45),pg_temp.u(44),'text',pg_temp.u(25),'1',now());
UPDATE k_job SET version=version+1,state='leased',worker_ref=pg_temp.u(1),lease_generation=2,lease_until=now()+interval '10 minutes'
    WHERE id=pg_temp.u(30);
INSERT INTO k_job_lease(id,job_id,generation,worker_ref,starts_at,expires_at,released_at) VALUES
    (pg_temp.u(49),pg_temp.u(30),1,pg_temp.u(1),now()-interval '5 minutes',now()+interval '1 minute',now()),
    (pg_temp.u(50),pg_temp.u(30),2,pg_temp.u(1),now(),now()+interval '10 minutes',NULL);
DO $test$ BEGIN PERFORM pg_temp.reject('stale lease','23514',$q$
    INSERT INTO k_effect(job_id,lease_id,owner_type,effect_key,result_ref)
    VALUES(pg_temp.u(30),pg_temp.u(49),'fixture',pg_temp.u(30),pg_temp.u(1))$q$); END; $test$;
INSERT INTO k_effect(job_id,lease_id,owner_type,effect_key,result_ref)
    VALUES(pg_temp.u(30),pg_temp.u(50),'fixture',pg_temp.u(30),pg_temp.u(1));
DO $test$ BEGIN PERFORM pg_temp.reject('duplicate effect','23505',$q$
    INSERT INTO k_effect(job_id,lease_id,owner_type,effect_key,result_ref)
    VALUES(pg_temp.u(30),pg_temp.u(50),'fixture',pg_temp.u(30),pg_temp.u(1))$q$,'k_effect_uq1'); END; $test$;

INSERT INTO k_followup_cycle(id,client_id,finding_id,scope_key,founding_occurrence_id,number,manual_reason,starts_at,original_due,current_due)
    VALUES(pg_temp.u(51),pg_temp.u(4),pg_temp.u(40),'A',pg_temp.u(41),1,'test','2026-01-01','2026-02-01','2026-02-01');
DO $test$ BEGIN PERFORM pg_temp.reject('two open cycles','23505',$q$
    INSERT INTO k_followup_cycle(client_id,finding_id,scope_key,founding_occurrence_id,number,manual_reason,starts_at,original_due,current_due)
    VALUES(pg_temp.u(4),pg_temp.u(40),'A',pg_temp.u(42),2,'test','2026-01-01','2026-02-01','2026-02-01')$q$,'k_followup_cycle_ux1'); END; $test$;
INSERT INTO k_risk_acceptance(cycle_id,client_id,finding_id,scope_key,requester_id,approver_id,authority_id,starts_at,ends_at,state,reason,proof_ref,decided_at)
    VALUES(pg_temp.u(51),pg_temp.u(4),pg_temp.u(40),'A',pg_temp.u(2),pg_temp.u(1),pg_temp.u(16),'2026-01-03','2026-01-09','accepted','test',pg_temp.u(16),'2026-01-02');
DO $test$ BEGIN PERFORM pg_temp.reject('risk overlap','23P01',$q$
    INSERT INTO k_risk_acceptance(cycle_id,client_id,finding_id,scope_key,requester_id,approver_id,authority_id,starts_at,ends_at,state,reason,proof_ref,decided_at)
    VALUES(pg_temp.u(51),pg_temp.u(4),pg_temp.u(40),'A',pg_temp.u(2),pg_temp.u(1),pg_temp.u(16),'2026-01-08','2026-01-11','accepted','test',pg_temp.u(17),'2026-01-02')$q$,'k_risk_acceptance_ex1'); END; $test$;
INSERT INTO k_knowledge_batch(source,sha256,source_release,imported_by_id,total,additions,updates,duplicates,rejected)
    VALUES ('example',repeat('c',64),'1',pg_temp.u(1),100,60,20,15,5);
DO $test$ BEGIN PERFORM pg_temp.reject('knowledge count drift','23514',$q$UPDATE k_knowledge_batch SET version=version+1, additions = 61$q$); END; $test$;
DO $test$ BEGIN PERFORM pg_temp.reject('missing version increment','23514',$q$UPDATE k_knowledge_batch SET source_release='2'$q$); END; $test$;
SET CONSTRAINTS k_draft_snapshot IMMEDIATE;
DO $test$ BEGIN PERFORM pg_temp.reject('missing snapshot','23514',$q$
    INSERT INTO k_draft_version(engagement_id,number,submitted_by_id,authority_id,submitted_at,summary)
    VALUES(pg_temp.u(6),1,pg_temp.u(2),pg_temp.u(13),now(),'{}')$q$); END; $test$;
SET CONSTRAINTS k_draft_snapshot DEFERRED;
INSERT INTO k_draft_version(id,engagement_id,number,submitted_by_id,authority_id,submitted_at,previous_id,summary)
    VALUES(pg_temp.u(52),pg_temp.u(6),1,pg_temp.u(2),pg_temp.u(13),now(),NULL,'{}'),
          (pg_temp.u(53),pg_temp.u(6),2,pg_temp.u(2),pg_temp.u(13),now(),pg_temp.u(52),'{}');
INSERT INTO k_snapshot(id,draft_id,engagement_id,contract_version,sha256,frozen)
    SELECT pg_temp.u(n),pg_temp.u(n-2),pg_temp.u(6),1,repeat('a',64),'{}' FROM generate_series(54,55) n;
SET CONSTRAINTS k_draft_snapshot IMMEDIATE;
DO $test$ BEGIN PERFORM pg_temp.reject('return without reason','23514',$q$
    INSERT INTO k_review_decision(draft_id,engagement_id,snapshot_id,reviewer_id,authority_id,accepted,decided_at)
    VALUES(pg_temp.u(52),pg_temp.u(6),pg_temp.u(54),pg_temp.u(3),pg_temp.u(14),false,now())$q$,'k_review_decision_ck2'); END; $test$;
INSERT INTO k_review_decision(id,draft_id,engagement_id,snapshot_id,reviewer_id,authority_id,accepted,reason,decided_at)
    VALUES(pg_temp.u(56),pg_temp.u(52),pg_temp.u(6),pg_temp.u(54),pg_temp.u(3),pg_temp.u(14),false,'revise',now()),
          (pg_temp.u(57),pg_temp.u(53),pg_temp.u(6),pg_temp.u(55),pg_temp.u(3),pg_temp.u(14),true,NULL,now());
DO $test$ BEGIN PERFORM pg_temp.reject('second decision','23505',$q$
    INSERT INTO k_review_decision(draft_id,engagement_id,snapshot_id,reviewer_id,authority_id,accepted,decided_at)
    VALUES(pg_temp.u(53),pg_temp.u(6),pg_temp.u(55),pg_temp.u(3),pg_temp.u(14),true,now())$q$,'k_review_decision_uq1'); END; $test$;
DO $test$ BEGIN PERFORM pg_temp.reject('report for returned draft','23503',$q$
    INSERT INTO k_report(decision_id,engagement_id,reference,editor_id,updated_at)
    VALUES(pg_temp.u(56),pg_temp.u(6),'R',pg_temp.u(3),now())$q$,'k_report_fk4'); END; $test$;
INSERT INTO k_suggestion_request(decision_id,engagement_id,snapshot_id,authority_id,job_id,model_release,context_digest,state,ended_at)
    VALUES(pg_temp.u(57),pg_temp.u(6),pg_temp.u(55),pg_temp.u(14),pg_temp.u(28),'local',repeat('b',64),'succeeded',now());
DO $test$ BEGIN PERFORM pg_temp.reject('retry after success','23505',$q$
    INSERT INTO k_suggestion_request(decision_id,engagement_id,snapshot_id,authority_id,job_id,model_release,context_digest)
    VALUES(pg_temp.u(57),pg_temp.u(6),pg_temp.u(55),pg_temp.u(14),pg_temp.u(29),'local',repeat('b',64))$q$,'k_suggestion_request_ux1'); END; $test$;
INSERT INTO k_report(id,decision_id,engagement_id,reference,editor_id,updated_at)
    VALUES(pg_temp.u(58),pg_temp.u(57),pg_temp.u(6),'R',pg_temp.u(3),now());
INSERT INTO k_report_version(id,report_id,engagement_id,decision_id,revision,template_release,body,storage_key,sha256,issued_by_id,authority_id,issued_at)
    VALUES(pg_temp.u(59),pg_temp.u(58),pg_temp.u(6),pg_temp.u(57),1,'1','{}',pg_temp.u(59),repeat('a',64),pg_temp.u(3),pg_temp.u(14),now());
DO $test$ BEGIN PERFORM pg_temp.reject('two current editions','23505',$q$
    INSERT INTO k_report_version(report_id,engagement_id,decision_id,revision,template_release,body,storage_key,sha256,issued_by_id,authority_id,issued_at)
    VALUES(pg_temp.u(58),pg_temp.u(6),pg_temp.u(57),2,'1','{}',pg_temp.u(60),repeat('b',64),pg_temp.u(3),pg_temp.u(14),now())$q$,'k_report_version_ux1'); END; $test$;
DO $test$ BEGIN PERFORM pg_temp.reject('unapproved recipient','23503',$q$
    INSERT INTO k_delivery(client_id,engagement_id,report_version_id,sha256,authority_id,authorization_id,recipient_ref,request_id,requested_at,available_at,received_at,receipt_ref)
    VALUES(pg_temp.u(4),pg_temp.u(6),pg_temp.u(59),repeat('a',64),pg_temp.u(15),pg_temp.u(9),'wrong',pg_temp.u(18),now(),now(),now(),'D')$q$,'k_delivery_fk9'); END; $test$;
INSERT INTO k_delivery(client_id,engagement_id,report_version_id,sha256,authority_id,authorization_id,recipient_ref,request_id,requested_at,available_at,received_at,receipt_ref)
    VALUES(pg_temp.u(4),pg_temp.u(6),pg_temp.u(59),repeat('a',64),pg_temp.u(15),pg_temp.u(9),'recipient',pg_temp.u(18),now(),now(),now(),'D');
SET CONSTRAINTS k_report_successor IMMEDIATE;
DO $test$ BEGIN PERFORM pg_temp.reject('unrecorded correction','23514',$q$
    UPDATE k_report_version SET body=NULL, storage_key=NULL, replaced_at=now(),version=version+1 WHERE id=pg_temp.u(59)$q$); END; $test$;
SET CONSTRAINTS k_report_successor DEFERRED;
UPDATE k_report_version SET body=NULL, storage_key=NULL, replaced_at=now(),version=version+1 WHERE id=pg_temp.u(59);
INSERT INTO k_report_version(id,report_id,engagement_id,decision_id,revision,template_release,body,storage_key,sha256,issued_by_id,authority_id,issued_at)
    VALUES(pg_temp.u(60),pg_temp.u(58),pg_temp.u(6),pg_temp.u(57),2,'1','{}',pg_temp.u(60),repeat('b',64),pg_temp.u(3),pg_temp.u(14),now());
INSERT INTO k_report_correction(report_id,previous_id,replacement_id,requested_by_id,reason,state,completed_at)
    VALUES(pg_temp.u(58),pg_temp.u(59),pg_temp.u(60),pg_temp.u(1),'test','applied',now());
SET CONSTRAINTS ALL IMMEDIATE;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM k_delivery d JOIN k_report_version v ON v.id=d.report_version_id
                   WHERE v.revision=1 AND v.body IS NULL AND d.sha256=v.sha256)
       OR (SELECT count(*) FROM k_report_version WHERE replaced_at IS NULL) <> 1 THEN
        RAISE EXCEPTION 'Unexpected report after correction';
    END IF;
END;
$$;
SELECT current_setting('server_version') AS postgres, count(*) AS rejected_as_expected FROM passed;
ROLLBACK;
