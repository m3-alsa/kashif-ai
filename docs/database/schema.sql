-- kashif AI | DB01 | PostgreSQL 17 | disposable reference database only.
-- Not a Django migration. CREATE SCHEMA intentionally fails on a second application.
BEGIN;
CREATE SCHEMA kashif_spec;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA public;
SET LOCAL search_path = kashif_spec, public;

-- @table Access Account D01 7 normal
-- حساب بدور واحد. اسم الدخول المعياري فريد عبر الحسابات المعطلة والنشطة. كلمة المرور حقل Django المشفّر أحادي الاتجاه.
CREATE TABLE k_account (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    login varchar(150) NOT NULL,
    display_name varchar(180) NOT NULL,
    password varchar(128) NOT NULL,
    last_login timestamptz,
    role varchar(32) NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    must_change_password boolean NOT NULL DEFAULT true,
    session_epoch bigint NOT NULL DEFAULT 0,
    CONSTRAINT k_account_uq1 UNIQUE (login),
    CONSTRAINT k_account_ck1 CHECK (version > 0),
    CONSTRAINT k_account_ck2 CHECK (btrim(login) <> ''),
    CONSTRAINT k_account_ck3 CHECK (btrim(display_name) <> ''),
    CONSTRAINT k_account_ck4 CHECK (btrim(password) <> ''),
    CONSTRAINT k_account_ck5 CHECK (role IN ('manager','analyst','reviewer')),
    CONSTRAINT k_account_ck6 CHECK (session_epoch >= 0),
    CONSTRAINT k_account_ck7 CHECK (login = lower(btrim(login)))
);

-- @table Access ActiveSession D03 - normal
-- إحالة إلى جلسة Django بخلاصة مفتاحها فقط. يطابق الخادم الجيل مع الحساب بعد كل دخول.
CREATE TABLE k_active_session (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    account_id uuid NOT NULL,
    key_digest varchar(64) NOT NULL,
    epoch bigint NOT NULL,
    expires_at timestamptz NOT NULL,
    CONSTRAINT k_active_session_uq1 UNIQUE (account_id),
    CONSTRAINT k_active_session_uq2 UNIQUE (key_digest),
    CONSTRAINT k_active_session_ck1 CHECK (key_digest ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_active_session_ck2 CHECK (epoch > 0),
    CONSTRAINT k_active_session_ck3 CHECK (expires_at > created_at)
);

-- @table Access Client D03 7 normal
-- الجهة المالكة للتكليفات والأصول. يبقى الرمز ثابتًا عند تغيير الاسم.
CREATE TABLE k_client (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    reference varchar(48) NOT NULL,
    name varchar(240) NOT NULL,
    active boolean NOT NULL DEFAULT true,
    CONSTRAINT k_client_uq1 UNIQUE (reference),
    CONSTRAINT k_client_ck1 CHECK (version > 0),
    CONSTRAINT k_client_ck2 CHECK (btrim(reference) <> ''),
    CONSTRAINT k_client_ck3 CHECK (btrim(name) <> '')
);

-- @table Access Authorization D03 7 normal
-- إصدار سند العميل. يغطي الغرض والمدة وحدود الاستخدام ومرجع المستلم في حالة التسليم.
CREATE TABLE k_authorization (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    client_id uuid NOT NULL,
    contract_ref varchar(128) NOT NULL,
    revision integer NOT NULL,
    grantor varchar(180) NOT NULL,
    purpose varchar(32) NOT NULL,
    scope jsonb NOT NULL,
    recipient_ref varchar(180),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    revoked_at timestamptz,
    revoke_reason text,
    recorded_by_id uuid NOT NULL,
    CONSTRAINT k_authorization_uq1 UNIQUE (client_id, contract_ref, purpose, revision),
    CONSTRAINT k_authorization_uq2 UNIQUE (id, client_id),
    CONSTRAINT k_authorization_uq3 UNIQUE (id, client_id, purpose, recipient_ref),
    CONSTRAINT k_authorization_ck1 CHECK (version > 0),
    CONSTRAINT k_authorization_ck2 CHECK (btrim(contract_ref) <> ''),
    CONSTRAINT k_authorization_ck3 CHECK (btrim(grantor) <> ''),
    CONSTRAINT k_authorization_ck4 CHECK (purpose IN ('assessment','delivery','followup','risk')),
    CONSTRAINT k_authorization_ck5 CHECK (jsonb_typeof(scope) = 'object'),
    CONSTRAINT k_authorization_ck6 CHECK (btrim(recipient_ref) <> ''),
    CONSTRAINT k_authorization_ck7 CHECK (btrim(revoke_reason) <> ''),
    CONSTRAINT k_authorization_ck8 CHECK (ends_at IS NULL OR ends_at > starts_at),
    CONSTRAINT k_authorization_ck9 CHECK (revision > 0),
    CONSTRAINT k_authorization_ck10 CHECK ((purpose = 'delivery') = (recipient_ref IS NOT NULL)),
    CONSTRAINT k_authorization_ck11 CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL))
);

-- @table Access Engagement D03 7 normal
-- تكليف عميل برقم عرض داخلي. تُثبّت نسخة القاموس والنطاق عند الانتقال من المسودة.
CREATE TABLE k_engagement (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    client_id uuid NOT NULL,
    reference varchar(48) NOT NULL,
    name varchar(240) NOT NULL,
    status varchar(32) NOT NULL DEFAULT 'draft',
    starts_at timestamptz,
    ends_at timestamptz,
    dictionary_version_id uuid,
    scope_version_id uuid,
    created_by_id uuid NOT NULL,
    closed_at timestamptz,
    CONSTRAINT k_engagement_uq1 UNIQUE (client_id, reference),
    CONSTRAINT k_engagement_uq2 UNIQUE (id, client_id),
    CONSTRAINT k_engagement_ck1 CHECK (version > 0),
    CONSTRAINT k_engagement_ck2 CHECK (btrim(reference) <> ''),
    CONSTRAINT k_engagement_ck3 CHECK (btrim(name) <> ''),
    CONSTRAINT k_engagement_ck4 CHECK (status IN ('draft','active','closed','cancelled')),
    CONSTRAINT k_engagement_ck5 CHECK (ends_at IS NULL OR (starts_at IS NOT NULL AND ends_at > starts_at)),
    CONSTRAINT k_engagement_ck6 CHECK (status NOT IN ('active','closed') OR (dictionary_version_id IS NOT NULL AND scope_version_id IS NOT NULL AND ends_at IS NOT NULL)),
    CONSTRAINT k_engagement_ck7 CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);

-- @table Access ScopeVersion D03 7 append
-- نطاق معتمد مع الاستثناءات. لا تعدّل الحدود بعد التسجيل.
CREATE TABLE k_scope_version (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    authorization_id uuid NOT NULL,
    revision integer NOT NULL,
    limits jsonb NOT NULL,
    exclusions jsonb NOT NULL,
    effective_at timestamptz NOT NULL,
    created_by_id uuid NOT NULL,
    CONSTRAINT k_scope_version_uq1 UNIQUE (engagement_id, revision),
    CONSTRAINT k_scope_version_uq2 UNIQUE (id, engagement_id, client_id),
    CONSTRAINT k_scope_version_ck1 CHECK (jsonb_typeof(limits) = 'object'),
    CONSTRAINT k_scope_version_ck2 CHECK (jsonb_typeof(exclusions) = 'object'),
    CONSTRAINT k_scope_version_ck3 CHECK (revision > 0)
);

-- @table Access Assignment D03 7 normal
-- فترة إسناد تنفيذية. تعاقب الفترات مسموح، وتداخل دورين للشخص نفسه داخل التكليف ممنوع.
CREATE TABLE k_assignment (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    engagement_id uuid NOT NULL,
    account_id uuid NOT NULL,
    role varchar(32) NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz,
    reason text NOT NULL,
    assigned_by_id uuid NOT NULL,
    CONSTRAINT k_assignment_uq1 UNIQUE (id, engagement_id, account_id),
    CONSTRAINT k_assignment_ck1 CHECK (version > 0),
    CONSTRAINT k_assignment_ck2 CHECK (role IN ('analyst','reviewer')),
    CONSTRAINT k_assignment_ck3 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_assignment_ck4 CHECK (ends_at IS NULL OR ends_at > starts_at),
    CONSTRAINT k_assignment_ex1 EXCLUDE USING gist (engagement_id WITH =, role WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&),
    CONSTRAINT k_assignment_ex2 EXCLUDE USING gist (engagement_id WITH =, account_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
);

-- @table Access DecisionContext D03 52 append
-- لقطة هوية الإذن والفاعل عند قرار مقيّد. قد يعتمد التسليم على تصريح مستقل عن سند التقييم.
CREATE TABLE k_decision_context (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    engagement_id uuid,
    authorization_id uuid NOT NULL,
    scope_version_id uuid,
    assignment_id uuid,
    followup_assignment_id uuid,
    actor_id uuid NOT NULL,
    actor_role varchar(32) NOT NULL,
    decided_at timestamptz NOT NULL,
    action varchar(80) NOT NULL,
    CONSTRAINT k_decision_context_uq1 UNIQUE (id, actor_id),
    CONSTRAINT k_decision_context_uq2 UNIQUE (id, engagement_id),
    CONSTRAINT k_decision_context_uq3 UNIQUE (id, actor_id, engagement_id),
    CONSTRAINT k_decision_context_uq4 UNIQUE (id, client_id),
    CONSTRAINT k_decision_context_uq5 UNIQUE (id, actor_id, client_id),
    CONSTRAINT k_decision_context_uq6 UNIQUE (id, engagement_id, authorization_id),
    CONSTRAINT k_decision_context_ck1 CHECK (actor_role IN ('manager','analyst','reviewer')),
    CONSTRAINT k_decision_context_ck2 CHECK (btrim(action) <> ''),
    CONSTRAINT k_decision_context_ck3 CHECK (num_nonnulls(assignment_id,followup_assignment_id) <= 1),
    CONSTRAINT k_decision_context_ck4 CHECK (engagement_id IS NOT NULL OR (scope_version_id IS NULL AND assignment_id IS NULL))
);

-- @table Access RequestRecord D03 - normal
-- حجز مفتاح الطلب داخل فترة صلاحية ثابتة. النتيجة مرجع محدود وليست نسخة من المحتوى.
CREATE TABLE k_request_record (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    actor_id uuid NOT NULL,
    context_id uuid,
    period_key uuid NOT NULL,
    action varchar(80) NOT NULL,
    request_key uuid NOT NULL,
    body_digest varchar(64) NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'pending',
    result_ref uuid,
    finished_at timestamptz,
    CONSTRAINT k_request_record_uq1 UNIQUE (actor_id, period_key, action, request_key),
    CONSTRAINT k_request_record_uq2 UNIQUE (id, actor_id),
    CONSTRAINT k_request_record_ck1 CHECK (version > 0),
    CONSTRAINT k_request_record_ck2 CHECK (btrim(action) <> ''),
    CONSTRAINT k_request_record_ck3 CHECK (body_digest ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_request_record_ck4 CHECK (state IN ('pending','committed','rejected')),
    CONSTRAINT k_request_record_ck5 CHECK ((state = 'pending') = (finished_at IS NULL)),
    CONSTRAINT k_request_record_ck6 CHECK (state <> 'committed' OR result_ref IS NOT NULL)
);

-- @table Access ViewPreference D05 - normal
-- تفضيلات العرض والمرشحات المسموح بها دون محتوى الأدلة أو كلمات البحث الحساسة.
CREATE TABLE k_view_preference (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    account_id uuid NOT NULL,
    view_key varchar(80) NOT NULL,
    layout jsonb NOT NULL,
    CONSTRAINT k_view_preference_uq1 UNIQUE (account_id, view_key),
    CONSTRAINT k_view_preference_ck1 CHECK (version > 0),
    CONSTRAINT k_view_preference_ck2 CHECK (btrim(view_key) <> ''),
    CONSTRAINT k_view_preference_ck3 CHECK (jsonb_typeof(layout) = 'object')
);

-- @table Workflow Task D04 10 normal
-- المهمة المرحلية. يحجز الرقم داخل التكليف وتُحفظ سياسة التعثر ونسخة تأكيد المجموعة.
CREATE TABLE k_task (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    engagement_id uuid NOT NULL,
    number bigint NOT NULL,
    name varchar(240) NOT NULL,
    creator_id uuid NOT NULL,
    policy varchar(32) NOT NULL DEFAULT 'wait',
    state varchar(32) NOT NULL DEFAULT 'draft',
    confirmation_id uuid,
    confirmed_at timestamptz,
    summary jsonb,
    CONSTRAINT k_task_uq1 UNIQUE (engagement_id, number),
    CONSTRAINT k_task_uq2 UNIQUE (id, engagement_id),
    CONSTRAINT k_task_ck1 CHECK (version > 0),
    CONSTRAINT k_task_ck2 CHECK (btrim(name) <> ''),
    CONSTRAINT k_task_ck3 CHECK (policy IN ('wait','continue_independent','stop_remaining')),
    CONSTRAINT k_task_ck4 CHECK (state IN ('draft','queued','running','pausing','paused','waiting','cancelling','cancelled','completed','partial','failed')),
    CONSTRAINT k_task_ck5 CHECK (jsonb_typeof(summary) = 'object'),
    CONSTRAINT k_task_ck6 CHECK (number > 0),
    CONSTRAINT k_task_ck7 CHECK ((confirmation_id IS NULL) = (confirmed_at IS NULL)),
    CONSTRAINT k_task_ck8 CHECK (state IN ('draft','cancelled') OR confirmed_at IS NOT NULL)
);

-- @table Workflow Operation D04 10 normal
-- صف مستقل لعمل معالجة بيانات محفوظة. الخيارات فروق عن القالب، وتُثبّت القيم الفعلية قبل بدء المعالجة.
CREATE TABLE k_operation (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    task_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    position integer NOT NULL,
    source varchar(80),
    profile_version_id uuid,
    overrides jsonb NOT NULL DEFAULT '{}',
    effective_values jsonb,
    state varchar(32) NOT NULL DEFAULT 'draft',
    progress_done bigint,
    progress_total bigint,
    unit varchar(32),
    reason text,
    checkpoint jsonb,
    CONSTRAINT k_operation_uq1 UNIQUE (task_id, position),
    CONSTRAINT k_operation_uq2 UNIQUE (id, task_id),
    CONSTRAINT k_operation_uq3 UNIQUE (id, engagement_id),
    CONSTRAINT k_operation_ck1 CHECK (version > 0),
    CONSTRAINT k_operation_ck2 CHECK (btrim(source) <> ''),
    CONSTRAINT k_operation_ck3 CHECK (jsonb_typeof(overrides) = 'object'),
    CONSTRAINT k_operation_ck4 CHECK (jsonb_typeof(effective_values) = 'object'),
    CONSTRAINT k_operation_ck5 CHECK (state IN ('draft','queued','waiting','running','pausing','paused','cancelling','cancelled','completed','partial','failed','skipped')),
    CONSTRAINT k_operation_ck6 CHECK (btrim(unit) <> ''),
    CONSTRAINT k_operation_ck7 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_operation_ck8 CHECK (jsonb_typeof(checkpoint) = 'object'),
    CONSTRAINT k_operation_ck9 CHECK (position > 0),
    CONSTRAINT k_operation_ck10 CHECK (progress_done IS NULL OR (progress_done >= 0 AND unit IS NOT NULL)),
    CONSTRAINT k_operation_ck11 CHECK (progress_total IS NULL OR (progress_done IS NOT NULL AND progress_total >= progress_done)),
    CONSTRAINT k_operation_ck12 CHECK (state IN ('draft','cancelled') OR (source IS NOT NULL AND profile_version_id IS NOT NULL AND effective_values IS NOT NULL)),
    CONSTRAINT k_operation_ck13 CHECK (state <> 'skipped' OR nullif(btrim(reason),'') IS NOT NULL)
);

-- @table Workflow Dependency D04 10 normal
-- ارتباط مستفيد بمزوّد ضمن مهمة واحدة. الرمز @complete مخصص لاكتمال الصف دون ملف.
CREATE TABLE k_dependency (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    task_id uuid NOT NULL,
    consumer_operation_id uuid NOT NULL,
    provider_operation_id uuid NOT NULL,
    required_output_role varchar(80) NOT NULL,
    CONSTRAINT k_dependency_uq1 UNIQUE (consumer_operation_id, provider_operation_id, required_output_role),
    CONSTRAINT k_dependency_ck1 CHECK (btrim(required_output_role) <> ''),
    CONSTRAINT k_dependency_ck2 CHECK (consumer_operation_id <> provider_operation_id)
);

-- @table Workflow WorkflowDecision D04 14 append
-- طلب تدخل بشري مؤرخ للمهمة أو لصف منها مع سبب مستقل عن حصيلة العمل.
CREATE TABLE k_workflow_decision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    engagement_id uuid NOT NULL,
    task_id uuid NOT NULL,
    operation_id uuid,
    request_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    action varchar(32) NOT NULL,
    reason text,
    expected_version bigint NOT NULL,
    CONSTRAINT k_workflow_decision_uq1 UNIQUE (request_id),
    CONSTRAINT k_workflow_decision_ck1 CHECK (action IN ('pause','resume','cancel','retry','skip','reconcile')),
    CONSTRAINT k_workflow_decision_ck2 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_workflow_decision_ck3 CHECK (expected_version > 0),
    CONSTRAINT k_workflow_decision_ck4 CHECK (action NOT IN ('retry','skip','reconcile') OR (operation_id IS NOT NULL AND reason IS NOT NULL))
);

-- @table Workflow Attempt D04 11 normal
-- محاولة فعلية مرقمة. إعادة تسليم الرسالة لا تنشئ محاولة إضافية.
CREATE TABLE k_attempt (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    operation_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    number integer NOT NULL,
    previous_id uuid,
    reason text,
    started_at timestamptz NOT NULL,
    ended_at timestamptz,
    outcome varchar(32) NOT NULL DEFAULT 'running',
    CONSTRAINT k_attempt_uq1 UNIQUE (operation_id, number),
    CONSTRAINT k_attempt_uq2 UNIQUE (id, operation_id),
    CONSTRAINT k_attempt_uq3 UNIQUE (id, operation_id, engagement_id),
    CONSTRAINT k_attempt_uq4 UNIQUE (id, engagement_id),
    CONSTRAINT k_attempt_ck1 CHECK (version > 0),
    CONSTRAINT k_attempt_ck2 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_attempt_ck3 CHECK (outcome IN ('running','completed','partial','failed','cancelled','unknown')),
    CONSTRAINT k_attempt_ck4 CHECK (number > 0),
    CONSTRAINT k_attempt_ck5 CHECK ((number = 1) = (previous_id IS NULL)),
    CONSTRAINT k_attempt_ck6 CHECK (previous_id IS DISTINCT FROM id),
    CONSTRAINT k_attempt_ck7 CHECK (number = 1 OR nullif(btrim(reason),'') IS NOT NULL),
    CONSTRAINT k_attempt_ck8 CHECK (ended_at IS NULL OR (started_at IS NOT NULL AND ended_at >= started_at)),
    CONSTRAINT k_attempt_ck9 CHECK (outcome IN ('running','unknown') OR ended_at IS NOT NULL)
);

-- @table Workflow Job D01 11 normal
-- عمل خلفية قابل للاسترجاع. المالك مرجع من سجل الأنواع، وقد يخص تقريرًا أو صيانة مستقلة.
CREATE TABLE k_job (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    engagement_id uuid,
    operation_id uuid,
    attempt_id uuid,
    request_id uuid,
    owner_type varchar(48) NOT NULL,
    owner_ref uuid NOT NULL,
    queue varchar(48) NOT NULL,
    priority integer NOT NULL DEFAULT 2,
    available_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    state varchar(32) NOT NULL DEFAULT 'queued',
    effect_key uuid NOT NULL,
    lease_generation bigint NOT NULL DEFAULT 0,
    worker_ref uuid,
    lease_until timestamptz,
    last_seq bigint NOT NULL DEFAULT 0,
    contract_version integer NOT NULL DEFAULT 1,
    CONSTRAINT k_job_uq1 UNIQUE (owner_type, effect_key),
    CONSTRAINT k_job_uq2 UNIQUE (id, owner_type, effect_key),
    CONSTRAINT k_job_uq3 UNIQUE (id, engagement_id),
    CONSTRAINT k_job_uq4 UNIQUE (id, operation_id),
    CONSTRAINT k_job_ck1 CHECK (version > 0),
    CONSTRAINT k_job_ck2 CHECK (btrim(owner_type) <> ''),
    CONSTRAINT k_job_ck3 CHECK (btrim(queue) <> ''),
    CONSTRAINT k_job_ck4 CHECK (state IN ('queued','leased','waiting','done','cancelled','failed','reconcile')),
    CONSTRAINT k_job_ck5 CHECK ((attempt_id IS NULL) = (operation_id IS NULL)),
    CONSTRAINT k_job_ck6 CHECK (attempt_id IS NULL OR engagement_id IS NOT NULL),
    CONSTRAINT k_job_ck7 CHECK (priority BETWEEN 0 AND 3),
    CONSTRAINT k_job_ck8 CHECK (lease_generation >= 0 AND last_seq >= 0 AND contract_version > 0),
    CONSTRAINT k_job_ck9 CHECK ((state = 'leased') = (worker_ref IS NOT NULL)),
    CONSTRAINT k_job_ck10 CHECK ((worker_ref IS NULL) = (lease_until IS NULL)),
    CONSTRAINT k_job_ck11 CHECK (worker_ref IS NULL OR lease_generation > 0)
);

-- @table Workflow JobLease D01 53 normal
-- منح مؤرخ لجيل عهدة واحد مع انتهاء قابل للتجديد المشروط.
CREATE TABLE k_job_lease (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    job_id uuid NOT NULL,
    generation bigint NOT NULL,
    worker_ref uuid NOT NULL,
    starts_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    released_at timestamptz,
    CONSTRAINT k_job_lease_uq1 UNIQUE (job_id, generation),
    CONSTRAINT k_job_lease_uq2 UNIQUE (id, job_id),
    CONSTRAINT k_job_lease_ck1 CHECK (version > 0),
    CONSTRAINT k_job_lease_ck2 CHECK (generation > 0),
    CONSTRAINT k_job_lease_ck3 CHECK (expires_at > starts_at),
    CONSTRAINT k_job_lease_ck4 CHECK (released_at IS NULL OR released_at >= starts_at)
);

-- @table Workflow Effect D01 53 append
-- إيصال أثر واحد لكل مفتاح لدى المالك. يجب أن تتطابق العهدة والعمل.
CREATE TABLE k_effect (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    job_id uuid NOT NULL,
    lease_id uuid NOT NULL,
    owner_type varchar(48) NOT NULL,
    effect_key uuid NOT NULL,
    result_ref uuid NOT NULL,
    CONSTRAINT k_effect_uq1 UNIQUE (owner_type, effect_key),
    CONSTRAINT k_effect_ck1 CHECK (btrim(owner_type) <> '')
);

-- @table Workflow JobEvent D01 11 normal
-- أحداث مرقمة داخل العمل. يبقى آخر تسلسل في العمل بعد تدوير الأحداث.
CREATE TABLE k_job_event (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    job_id uuid NOT NULL,
    sequence bigint NOT NULL,
    category varchar(64) NOT NULL,
    occurred_at timestamptz NOT NULL,
    contract_version integer NOT NULL,
    data jsonb NOT NULL,
    CONSTRAINT k_job_event_uq1 UNIQUE (job_id, sequence),
    CONSTRAINT k_job_event_ck1 CHECK (btrim(category) <> ''),
    CONSTRAINT k_job_event_ck2 CHECK (jsonb_typeof(data) = 'object'),
    CONSTRAINT k_job_event_ck3 CHECK (sequence > 0 AND contract_version > 0)
);

-- @table Workflow OutboxEvent D01 53 normal
-- سجل إرسال ذري. يُسمح بإشعار قرار لا يتبع عملًا. يُنقل مرجع الكيان فقط.
CREATE TABLE k_outbox_event (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    job_id uuid,
    message_id uuid NOT NULL,
    topic varchar(96) NOT NULL,
    event_ref uuid NOT NULL,
    contract_version integer NOT NULL,
    available_at timestamptz NOT NULL,
    confirmed_at timestamptz,
    CONSTRAINT k_outbox_event_uq1 UNIQUE (message_id),
    CONSTRAINT k_outbox_event_ck1 CHECK (version > 0),
    CONSTRAINT k_outbox_event_ck2 CHECK (btrim(topic) <> ''),
    CONSTRAINT k_outbox_event_ck3 CHECK (contract_version > 0)
);

-- @table Workflow PublishAttempt D01 53 normal
-- تاريخ نشر معزول عن إقرار المستهلك. تأكيد الوسيط مستقل عن نجاح العمل.
CREATE TABLE k_publish_attempt (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    outbox_id uuid NOT NULL,
    sent_at timestamptz NOT NULL,
    confirmed_at timestamptz,
    outcome varchar(32) NOT NULL,
    CONSTRAINT k_publish_attempt_ck1 CHECK (version > 0),
    CONSTRAINT k_publish_attempt_ck2 CHECK (outcome IN ('unknown','confirmed','failed')),
    CONSTRAINT k_publish_attempt_ck3 CHECK ((outcome = 'confirmed') = (confirmed_at IS NOT NULL)),
    CONSTRAINT k_publish_attempt_ck4 CHECK (confirmed_at IS NULL OR confirmed_at >= sent_at)
);

-- @table Evidence ReaderProfile D04 19 normal
-- سجل قالب قراءة ملف محفوظ. عدم الإتاحة يوقف الاستخدام الجديد ويحفظ التاريخ.
CREATE TABLE k_reader_profile (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    code varchar(64) NOT NULL,
    name varchar(160) NOT NULL,
    source varchar(80) NOT NULL,
    active boolean NOT NULL DEFAULT true,
    manager_id uuid NOT NULL,
    CONSTRAINT k_reader_profile_uq1 UNIQUE (code),
    CONSTRAINT k_reader_profile_ck1 CHECK (version > 0),
    CONSTRAINT k_reader_profile_ck2 CHECK (btrim(code) <> ''),
    CONSTRAINT k_reader_profile_ck3 CHECK (btrim(name) <> ''),
    CONSTRAINT k_reader_profile_ck4 CHECK (btrim(source) <> '')
);

-- @table Evidence ProfileVersion D04 19 normal
-- نسخة محددة للقراءة والتوافق. تتغير الثقة فقط بعد النشر.
CREATE TABLE k_profile_version (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    profile_id uuid NOT NULL,
    revision integer NOT NULL,
    format varchar(48) NOT NULL,
    contract_version integer NOT NULL,
    reader_release varchar(80) NOT NULL,
    package_digest varchar(64) NOT NULL,
    schema_spec jsonb NOT NULL,
    defaults jsonb NOT NULL,
    allowed_changes jsonb NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'draft',
    published_at timestamptz,
    reason text,
    author_id uuid NOT NULL,
    CONSTRAINT k_profile_version_uq1 UNIQUE (profile_id, revision),
    CONSTRAINT k_profile_version_ck1 CHECK (version > 0),
    CONSTRAINT k_profile_version_ck2 CHECK (btrim(format) <> ''),
    CONSTRAINT k_profile_version_ck3 CHECK (btrim(reader_release) <> ''),
    CONSTRAINT k_profile_version_ck4 CHECK (package_digest ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_profile_version_ck5 CHECK (jsonb_typeof(schema_spec) = 'object'),
    CONSTRAINT k_profile_version_ck6 CHECK (jsonb_typeof(defaults) = 'object'),
    CONSTRAINT k_profile_version_ck7 CHECK (jsonb_typeof(allowed_changes) = 'object'),
    CONSTRAINT k_profile_version_ck8 CHECK (state IN ('draft','published','retired','revoked')),
    CONSTRAINT k_profile_version_ck9 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_profile_version_ck10 CHECK (revision > 0 AND contract_version > 0),
    CONSTRAINT k_profile_version_ck11 CHECK ((state = 'draft') = (published_at IS NULL)),
    CONSTRAINT k_profile_version_ck12 CHECK (state <> 'revoked' OR nullif(btrim(reason),'') IS NOT NULL)
);

-- @table Evidence Batch D06 18 normal
-- دفعة رصد. غياب وقت الرصد يُمثّل بسبب صريح. لا يُستبدل بوقت التسجيل.
CREATE TABLE k_batch (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    reference varchar(64) NOT NULL,
    origin varchar(32) NOT NULL,
    source varchar(80) NOT NULL,
    observed_at timestamptz,
    observed_until timestamptz,
    observed_zone varchar(64),
    precision_kind varchar(32) NOT NULL,
    missing_reason text,
    coverage jsonb NOT NULL,
    completeness varchar(32) NOT NULL DEFAULT 'unknown',
    submitted_by_id uuid NOT NULL,
    CONSTRAINT k_batch_uq1 UNIQUE (engagement_id, reference),
    CONSTRAINT k_batch_uq2 UNIQUE (id, engagement_id),
    CONSTRAINT k_batch_uq3 UNIQUE (id, client_id),
    CONSTRAINT k_batch_ck1 CHECK (version > 0),
    CONSTRAINT k_batch_ck2 CHECK (btrim(reference) <> ''),
    CONSTRAINT k_batch_ck3 CHECK (origin IN ('internal','external')),
    CONSTRAINT k_batch_ck4 CHECK (btrim(source) <> ''),
    CONSTRAINT k_batch_ck5 CHECK (btrim(observed_zone) <> ''),
    CONSTRAINT k_batch_ck6 CHECK (precision_kind IN ('second','minute','hour','day','unknown')),
    CONSTRAINT k_batch_ck7 CHECK (btrim(missing_reason) <> ''),
    CONSTRAINT k_batch_ck8 CHECK (jsonb_typeof(coverage) = 'object'),
    CONSTRAINT k_batch_ck9 CHECK (completeness IN ('unknown','complete','partial')),
    CONSTRAINT k_batch_ck10 CHECK (observed_until IS NULL OR (observed_at IS NOT NULL AND observed_until >= observed_at)),
    CONSTRAINT k_batch_ck11 CHECK ((precision_kind = 'unknown') = (observed_at IS NULL)),
    CONSTRAINT k_batch_ck12 CHECK ((observed_at IS NULL) = (observed_zone IS NULL)),
    CONSTRAINT k_batch_ck13 CHECK (CASE WHEN observed_at IS NULL THEN nullif(btrim(missing_reason),'') IS NOT NULL ELSE missing_reason IS NULL END)
);

-- @table Evidence Receipt D06 18 append
-- إيصال لكل ملف. مرجع التخزين خاص ومحايد. قد يتطابق محتوى ملفين مع اختلاف سند الاستلام.
CREATE TABLE k_receipt (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    batch_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    number bigint NOT NULL,
    request_id uuid NOT NULL,
    ordinal integer NOT NULL DEFAULT 1,
    submitted_by_id uuid NOT NULL,
    received_at timestamptz NOT NULL,
    original_name varchar(255) NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 varchar(64) NOT NULL,
    storage_key uuid NOT NULL,
    media_type varchar(128) NOT NULL,
    CONSTRAINT k_receipt_uq1 UNIQUE (engagement_id, number),
    CONSTRAINT k_receipt_uq2 UNIQUE (request_id, ordinal),
    CONSTRAINT k_receipt_uq3 UNIQUE (storage_key),
    CONSTRAINT k_receipt_uq4 UNIQUE (id, engagement_id),
    CONSTRAINT k_receipt_uq5 UNIQUE (id, engagement_id, batch_id),
    CONSTRAINT k_receipt_ck1 CHECK (btrim(original_name) <> ''),
    CONSTRAINT k_receipt_ck2 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_receipt_ck3 CHECK (btrim(media_type) <> ''),
    CONSTRAINT k_receipt_ck4 CHECK (number > 0 AND ordinal > 0 AND size_bytes >= 0)
);

-- @table Evidence WorkingCopy D06 20 normal
-- نسخة مؤقتة داخلية مرقمة. تنظيفها يحتفظ بتاريخ المحاولة وإيصال الأصل.
CREATE TABLE k_working_copy (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    receipt_id uuid NOT NULL,
    job_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    ordinal integer NOT NULL,
    storage_key uuid NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'preparing',
    sha256 varchar(64),
    failure_code varchar(80),
    removed_at timestamptz,
    CONSTRAINT k_working_copy_uq1 UNIQUE (receipt_id, job_id, ordinal),
    CONSTRAINT k_working_copy_uq2 UNIQUE (storage_key),
    CONSTRAINT k_working_copy_ck1 CHECK (version > 0),
    CONSTRAINT k_working_copy_ck2 CHECK (state IN ('preparing','ready','quarantined','failed','removed')),
    CONSTRAINT k_working_copy_ck3 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_working_copy_ck4 CHECK (btrim(failure_code) <> ''),
    CONSTRAINT k_working_copy_ck5 CHECK (ordinal > 0),
    CONSTRAINT k_working_copy_ck6 CHECK ((state = 'removed') = (removed_at IS NOT NULL)),
    CONSTRAINT k_working_copy_ck7 CHECK (state <> 'ready' OR sha256 IS NOT NULL),
    CONSTRAINT k_working_copy_ck8 CHECK (state NOT IN ('quarantined','failed') OR failure_code IS NOT NULL)
);

-- @table Evidence IntegrityCheck D06 20 append
-- تاريخ فحص الأصل أو نسخة العمل قبل النشر. يقرر الخادم الحجر عند اختلاف البصمة.
CREATE TABLE k_integrity_check (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    receipt_id uuid NOT NULL,
    job_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    checked_at timestamptz NOT NULL,
    copy_kind varchar(32) NOT NULL,
    object_ref uuid NOT NULL,
    measured_sha256 varchar(64),
    outcome varchar(32) NOT NULL,
    reason text,
    CONSTRAINT k_integrity_check_ck1 CHECK (copy_kind IN ('original','working')),
    CONSTRAINT k_integrity_check_ck2 CHECK (measured_sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_integrity_check_ck3 CHECK (outcome IN ('verified','mismatch','missing','error')),
    CONSTRAINT k_integrity_check_ck4 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_integrity_check_ck5 CHECK (outcome NOT IN ('verified','mismatch') OR measured_sha256 IS NOT NULL)
);

-- @table Evidence Output D06 11 normal
-- مخرج مصنف داخل محاولة. يسمح الدور بأجزاء متتابعة. يثبت الإيصال عند الحفظ.
CREATE TABLE k_output (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    attempt_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    role varchar(80) NOT NULL,
    ordinal integer NOT NULL DEFAULT 1,
    required boolean NOT NULL DEFAULT true,
    state varchar(32) NOT NULL DEFAULT 'expected',
    receipt_id uuid,
    reason text,
    CONSTRAINT k_output_uq1 UNIQUE (attempt_id, role, ordinal),
    CONSTRAINT k_output_uq2 UNIQUE (id, attempt_id, receipt_id, engagement_id),
    CONSTRAINT k_output_ck1 CHECK (version > 0),
    CONSTRAINT k_output_ck2 CHECK (btrim(role) <> ''),
    CONSTRAINT k_output_ck3 CHECK (state IN ('expected','saved','missing','failed','partial')),
    CONSTRAINT k_output_ck4 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_output_ck5 CHECK (role <> '@complete' AND ordinal > 0),
    CONSTRAINT k_output_ck6 CHECK ((state IN ('saved','partial')) = (receipt_id IS NOT NULL)),
    CONSTRAINT k_output_ck7 CHECK (state NOT IN ('missing','failed','partial') OR nullif(btrim(reason),'') IS NOT NULL)
);

-- @table Evidence OperationInput D06 19 append
-- يثبت المدخل إيصالًا. عند استيفاء اعتمادية يشير أيضًا إلى المخرج ومحاولته الفعلية.
CREATE TABLE k_operation_input (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    operation_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    receipt_id uuid NOT NULL,
    role varchar(80) NOT NULL,
    accepted_output_id uuid,
    accepted_attempt_id uuid,
    accepted_at timestamptz NOT NULL,
    CONSTRAINT k_operation_input_uq1 UNIQUE (operation_id, role, receipt_id),
    CONSTRAINT k_operation_input_uq2 UNIQUE (id, receipt_id),
    CONSTRAINT k_operation_input_uq3 UNIQUE (id, operation_id, receipt_id),
    CONSTRAINT k_operation_input_ck1 CHECK (btrim(role) <> ''),
    CONSTRAINT k_operation_input_ck2 CHECK ((accepted_output_id IS NULL) = (accepted_attempt_id IS NULL))
);

-- @table Evidence ReadingContext D06 51 normal
-- وحدة اختيار القراءة المطبقة. سياق مستقل مميز أو مدخل محدد. المؤشر اختياري حتى أول تطبيق.
CREATE TABLE k_reading_context (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    receipt_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    input_id uuid,
    import_ref uuid,
    current_reading_id uuid,
    CONSTRAINT k_reading_context_uq1 UNIQUE (id, receipt_id),
    CONSTRAINT k_reading_context_uq2 UNIQUE (id, input_id),
    CONSTRAINT k_reading_context_uq3 UNIQUE (id, engagement_id),
    CONSTRAINT k_reading_context_ck1 CHECK (version > 0),
    CONSTRAINT k_reading_context_ck2 CHECK (num_nonnulls(input_id,import_ref) = 1)
);

-- @table Evidence Reading D06 51 normal
-- تفسير جديد لا يغير الإيصال. الاستقلال يفرض غياب المحاولة والمدخل مع بيان السبب.
CREATE TABLE k_reading (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    context_id uuid NOT NULL,
    receipt_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    job_id uuid NOT NULL,
    input_id uuid,
    operation_id uuid,
    independent_reason text,
    source varchar(80) NOT NULL,
    profile_version_id uuid NOT NULL,
    reader_release varchar(80) NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'running',
    started_at timestamptz NOT NULL,
    ended_at timestamptz,
    counts jsonb,
    CONSTRAINT k_reading_uq1 UNIQUE (job_id, context_id),
    CONSTRAINT k_reading_uq2 UNIQUE (id, context_id),
    CONSTRAINT k_reading_uq3 UNIQUE (id, engagement_id, batch_id),
    CONSTRAINT k_reading_ck1 CHECK (version > 0),
    CONSTRAINT k_reading_ck2 CHECK (btrim(independent_reason) <> ''),
    CONSTRAINT k_reading_ck3 CHECK (btrim(source) <> ''),
    CONSTRAINT k_reading_ck4 CHECK (btrim(reader_release) <> ''),
    CONSTRAINT k_reading_ck5 CHECK (state IN ('running','complete','partial','failed','cancelled')),
    CONSTRAINT k_reading_ck6 CHECK (jsonb_typeof(counts) = 'object'),
    CONSTRAINT k_reading_ck7 CHECK ((input_id IS NULL) = (operation_id IS NULL)),
    CONSTRAINT k_reading_ck8 CHECK (CASE WHEN input_id IS NULL THEN nullif(btrim(independent_reason),'') IS NOT NULL ELSE independent_reason IS NULL END),
    CONSTRAINT k_reading_ck9 CHECK (ended_at IS NULL OR (started_at IS NOT NULL AND ended_at >= started_at)),
    CONSTRAINT k_reading_ck10 CHECK ((state = 'running') = (ended_at IS NULL))
);

-- @table Evidence ApplicationDecision D06 51 append
-- سجل تبديل القراءة. رقم النسخة هو إصدار السياق بعد التبديل.
CREATE TABLE k_application_decision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    context_id uuid NOT NULL,
    revision bigint NOT NULL,
    previous_id uuid,
    selected_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    reason text NOT NULL,
    decided_at timestamptz NOT NULL,
    CONSTRAINT k_application_decision_uq1 UNIQUE (context_id, revision),
    CONSTRAINT k_application_decision_ck1 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_application_decision_ck2 CHECK (previous_id IS DISTINCT FROM selected_id),
    CONSTRAINT k_application_decision_ck3 CHECK (revision > 1)
);

-- @table Evidence Observation D06 18 append
-- مشاهدة محفوظة مع الموضع والقيمة الخام والمنظمة. لا تحمل حكم التحقق.
CREATE TABLE k_observation (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    reading_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    ordinal bigint NOT NULL,
    kind varchar(48) NOT NULL,
    locator jsonb NOT NULL,
    raw_value jsonb NOT NULL,
    normalized jsonb NOT NULL,
    observed_at timestamptz,
    CONSTRAINT k_observation_uq1 UNIQUE (reading_id, ordinal),
    CONSTRAINT k_observation_uq2 UNIQUE (id, engagement_id),
    CONSTRAINT k_observation_uq3 UNIQUE (id, engagement_id, batch_id),
    CONSTRAINT k_observation_ck1 CHECK (btrim(kind) <> ''),
    CONSTRAINT k_observation_ck2 CHECK (jsonb_typeof(locator) = 'object'),
    CONSTRAINT k_observation_ck3 CHECK (jsonb_typeof(raw_value) = 'object'),
    CONSTRAINT k_observation_ck4 CHECK (jsonb_typeof(normalized) = 'object'),
    CONSTRAINT k_observation_ck5 CHECK (ordinal > 0)
);

-- @table Evidence ReadingIssue D06 18 append
-- أثر مشكلة في موضع من الملف أو على القراءة كاملة.
CREATE TABLE k_reading_issue (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    reading_id uuid NOT NULL,
    code varchar(64) NOT NULL,
    locator jsonb NOT NULL,
    impact varchar(32) NOT NULL,
    detail text NOT NULL,
    CONSTRAINT k_reading_issue_ck1 CHECK (btrim(code) <> ''),
    CONSTRAINT k_reading_issue_ck2 CHECK (jsonb_typeof(locator) = 'object'),
    CONSTRAINT k_reading_issue_ck3 CHECK (impact IN ('warning','partial','blocking')),
    CONSTRAINT k_reading_issue_ck4 CHECK (btrim(detail) <> '')
);

-- @table Findings Asset D07 24 normal
-- هوية أصل مثبتة داخل العميل. لا يستنتج المفتاح من عنوان شبكي بمفرده.
CREATE TABLE k_asset (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    client_id uuid NOT NULL,
    identity_key varchar(192) NOT NULL,
    kind varchar(48) NOT NULL,
    display_name varchar(240) NOT NULL,
    criticality integer,
    criticality_basis text,
    first_seen timestamptz,
    last_seen timestamptz,
    retired_at timestamptz,
    CONSTRAINT k_asset_uq1 UNIQUE (client_id, identity_key),
    CONSTRAINT k_asset_uq2 UNIQUE (id, client_id),
    CONSTRAINT k_asset_ck1 CHECK (version > 0),
    CONSTRAINT k_asset_ck2 CHECK (btrim(identity_key) <> ''),
    CONSTRAINT k_asset_ck3 CHECK (btrim(kind) <> ''),
    CONSTRAINT k_asset_ck4 CHECK (btrim(display_name) <> ''),
    CONSTRAINT k_asset_ck5 CHECK (btrim(criticality_basis) <> ''),
    CONSTRAINT k_asset_ck6 CHECK (criticality BETWEEN 1 AND 5),
    CONSTRAINT k_asset_ck7 CHECK ((criticality IS NULL) = (criticality_basis IS NULL)),
    CONSTRAINT k_asset_ck8 CHECK (last_seen IS NULL OR (first_seen IS NOT NULL AND last_seen >= first_seen))
);

-- @table Findings Service D07 24 normal
-- خدمة على أصل معلوم. يفصل البروتوكول ونقطة النهاية بين الخدمات المتشابهة.
CREATE TABLE k_service (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    asset_id uuid NOT NULL,
    transport varchar(24) NOT NULL,
    port integer NOT NULL,
    endpoint varchar(255) NOT NULL,
    name varchar(128),
    product varchar(180),
    release varchar(96),
    CONSTRAINT k_service_uq1 UNIQUE (asset_id, transport, port, endpoint),
    CONSTRAINT k_service_uq2 UNIQUE (id, asset_id),
    CONSTRAINT k_service_ck1 CHECK (version > 0),
    CONSTRAINT k_service_ck2 CHECK (btrim(transport) <> ''),
    CONSTRAINT k_service_ck3 CHECK (btrim(endpoint) <> ''),
    CONSTRAINT k_service_ck4 CHECK (btrim(name) <> ''),
    CONSTRAINT k_service_ck5 CHECK (btrim(product) <> ''),
    CONSTRAINT k_service_ck6 CHECK (btrim(release) <> ''),
    CONSTRAINT k_service_ck7 CHECK (port BETWEEN 1 AND 65535),
    CONSTRAINT k_service_ck8 CHECK (transport = lower(btrim(transport)))
);

-- @table Findings AssetSource D07 25 append
-- اسم بديل أو عنوان أو حقل أصل أو خدمة مؤيد بمشاهدة محددة.
CREATE TABLE k_asset_source (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    asset_id uuid NOT NULL,
    service_id uuid,
    engagement_id uuid NOT NULL,
    observation_id uuid NOT NULL,
    field varchar(80) NOT NULL,
    value text NOT NULL,
    locator jsonb NOT NULL,
    CONSTRAINT k_asset_source_ck1 CHECK (btrim(field) <> ''),
    CONSTRAINT k_asset_source_ck2 CHECK (btrim(value) <> ''),
    CONSTRAINT k_asset_source_ck3 CHECK (jsonb_typeof(locator) = 'object')
);

-- @table Findings AssetRelation D07 58 normal
-- علاقة موجهة بين أصلين لنفس العميل. يبقى نوع العلاقة ودليلها قابلين للفحص.
CREATE TABLE k_asset_relation (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    client_id uuid NOT NULL,
    from_asset_id uuid NOT NULL,
    to_asset_id uuid NOT NULL,
    kind varchar(64) NOT NULL,
    state varchar(32) NOT NULL,
    CONSTRAINT k_asset_relation_uq1 UNIQUE (from_asset_id, to_asset_id, kind),
    CONSTRAINT k_asset_relation_uq2 UNIQUE (id, client_id),
    CONSTRAINT k_asset_relation_ck1 CHECK (version > 0),
    CONSTRAINT k_asset_relation_ck2 CHECK (btrim(kind) <> ''),
    CONSTRAINT k_asset_relation_ck3 CHECK (state IN ('observed','inferred','rejected')),
    CONSTRAINT k_asset_relation_ck4 CHECK (from_asset_id <> to_asset_id)
);

-- @table Findings RelationSource D07 58 append
-- إسناد علاقة خريطة إلى مشاهدة مأذونة.
CREATE TABLE k_relation_source (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    relation_id uuid NOT NULL,
    observation_id uuid NOT NULL,
    locator jsonb NOT NULL,
    CONSTRAINT k_relation_source_uq1 UNIQUE (relation_id, observation_id),
    CONSTRAINT k_relation_source_ck1 CHECK (jsonb_typeof(locator) = 'object')
);

-- @table Findings Finding D07 24 normal
-- حالة تأثر مستقلة. مفتاح الترشيح غير فريد تفاديًا للدمج القسري. الحكم مستقل عن الأولوية والمتابعة.
CREATE TABLE k_finding (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    client_id uuid NOT NULL,
    asset_id uuid NOT NULL,
    service_id uuid,
    definition_key varchar(160) NOT NULL,
    location_key varchar(240) NOT NULL,
    title varchar(320) NOT NULL,
    severity varchar(32) NOT NULL DEFAULT 'unknown',
    verdict varchar(32) NOT NULL DEFAULT 'pending',
    priority integer,
    archived_at timestamptz,
    CONSTRAINT k_finding_uq1 UNIQUE (id, client_id),
    CONSTRAINT k_finding_ck1 CHECK (version > 0),
    CONSTRAINT k_finding_ck2 CHECK (btrim(definition_key) <> ''),
    CONSTRAINT k_finding_ck3 CHECK (btrim(location_key) <> ''),
    CONSTRAINT k_finding_ck4 CHECK (btrim(title) <> ''),
    CONSTRAINT k_finding_ck5 CHECK (severity IN ('unknown','info','low','medium','high','critical')),
    CONSTRAINT k_finding_ck6 CHECK (verdict IN ('pending','potential','confirmed','false_positive','inconclusive')),
    CONSTRAINT k_finding_ck7 CHECK (priority BETWEEN 1 AND 5),
    CONSTRAINT k_finding_ck8 CHECK (priority IS NULL OR (verdict = 'confirmed' AND severity <> 'unknown'))
);

-- @table Findings Occurrence D07 24 append
-- ظهور نتيجة في دفعة محددة. إعادة القراءة لا تعد ظهورًا ثانيًا. يحفظ ارتباط الظهور الأصلي بعد الفصل.
CREATE TABLE k_occurrence (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    finding_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    observed_at timestamptz,
    source_key varchar(192),
    rule_release varchar(48) NOT NULL,
    basis jsonb NOT NULL,
    CONSTRAINT k_occurrence_uq1 UNIQUE (finding_id, batch_id),
    CONSTRAINT k_occurrence_uq2 UNIQUE (id, engagement_id, batch_id),
    CONSTRAINT k_occurrence_uq3 UNIQUE (id, finding_id),
    CONSTRAINT k_occurrence_uq4 UNIQUE (id, engagement_id, finding_id),
    CONSTRAINT k_occurrence_uq5 UNIQUE (id, engagement_id),
    CONSTRAINT k_occurrence_ck1 CHECK (btrim(source_key) <> ''),
    CONSTRAINT k_occurrence_ck2 CHECK (btrim(rule_release) <> ''),
    CONSTRAINT k_occurrence_ck3 CHECK (jsonb_typeof(basis) = 'object')
);

-- @table Findings FieldSource D07 25 append
-- إسناد حقل إلى مشاهدة من التكليف والدفعة نفسيهما مع قاعدة التحويل وموضع الحقل.
CREATE TABLE k_field_source (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    engagement_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    observation_id uuid NOT NULL,
    field varchar(96) NOT NULL,
    locator jsonb NOT NULL,
    transformation varchar(96) NOT NULL,
    rule_release varchar(48) NOT NULL,
    CONSTRAINT k_field_source_ck1 CHECK (btrim(field) <> ''),
    CONSTRAINT k_field_source_ck2 CHECK (jsonb_typeof(locator) = 'object'),
    CONSTRAINT k_field_source_ck3 CHECK (btrim(transformation) <> ''),
    CONSTRAINT k_field_source_ck4 CHECK (btrim(rule_release) <> '')
);

-- @table Findings MatchDecision D08 58 append
-- حدث ربط أو فصل. يسجل القرار السابق والأسانيد والقيم قبل التغيير وبعده.
CREATE TABLE k_match_decision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    left_finding_id uuid NOT NULL,
    right_finding_id uuid NOT NULL,
    action varchar(32) NOT NULL,
    previous_id uuid,
    actor_context_id uuid NOT NULL,
    reason text NOT NULL,
    rule_release varchar(64) NOT NULL,
    before_values jsonb NOT NULL,
    after_values jsonb NOT NULL,
    CONSTRAINT k_match_decision_uq1 UNIQUE (id, client_id),
    CONSTRAINT k_match_decision_ck1 CHECK (action IN ('merge','separate','reject','undo')),
    CONSTRAINT k_match_decision_ck2 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_match_decision_ck3 CHECK (btrim(rule_release) <> ''),
    CONSTRAINT k_match_decision_ck4 CHECK (jsonb_typeof(before_values) = 'object'),
    CONSTRAINT k_match_decision_ck5 CHECK (jsonb_typeof(after_values) = 'object'),
    CONSTRAINT k_match_decision_ck6 CHECK (left_finding_id <> right_finding_id),
    CONSTRAINT k_match_decision_ck7 CHECK (action <> 'undo' OR previous_id IS NOT NULL),
    CONSTRAINT k_match_decision_ck8 CHECK (previous_id IS DISTINCT FROM id)
);

-- @table Findings FindingDecision D07 26 append
-- تاريخ الحكم البشري أو تغيير أولوية الحالة مع الأدلة المرئية وقت القرار.
CREATE TABLE k_finding_decision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    finding_id uuid NOT NULL,
    client_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    revision bigint NOT NULL,
    reason text NOT NULL,
    before_values jsonb NOT NULL,
    after_values jsonb NOT NULL,
    CONSTRAINT k_finding_decision_uq1 UNIQUE (finding_id, revision),
    CONSTRAINT k_finding_decision_ck1 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_finding_decision_ck2 CHECK (jsonb_typeof(before_values) = 'object'),
    CONSTRAINT k_finding_decision_ck3 CHECK (jsonb_typeof(after_values) = 'object'),
    CONSTRAINT k_finding_decision_ck4 CHECK (revision > 0)
);

-- @table Findings BatchComparison D07 27 append
-- يثبت خط الأساس وحدود المقارنة وإقرار عدم كفاية التغطية عند الحاجة.
CREATE TABLE k_batch_comparison (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    baseline_id uuid NOT NULL,
    candidate_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    coverage varchar(32) NOT NULL,
    rationale text NOT NULL,
    scope jsonb NOT NULL,
    CONSTRAINT k_batch_comparison_ck1 CHECK (coverage IN ('full','partial','incompatible')),
    CONSTRAINT k_batch_comparison_ck2 CHECK (btrim(rationale) <> ''),
    CONSTRAINT k_batch_comparison_ck3 CHECK (jsonb_typeof(scope) = 'object'),
    CONSTRAINT k_batch_comparison_ck4 CHECK (baseline_id <> candidate_id)
);

-- @table Knowledge DictionaryVersion D03 28 normal
-- إصدار قاموس مشترك. مسودة واحدة ونسخة منشورة واحدة كحد أقصى.
CREATE TABLE k_dictionary_version (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    revision integer NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'draft',
    author_id uuid NOT NULL,
    published_at timestamptz,
    CONSTRAINT k_dictionary_version_uq1 UNIQUE (revision),
    CONSTRAINT k_dictionary_version_ck1 CHECK (version > 0),
    CONSTRAINT k_dictionary_version_ck2 CHECK (state IN ('draft','published','retired')),
    CONSTRAINT k_dictionary_version_ck3 CHECK (revision > 0),
    CONSTRAINT k_dictionary_version_ck4 CHECK ((state = 'draft') = (published_at IS NULL))
);

-- @table Knowledge DictionaryEntry D03 28 normal
-- تعريف أو اسم بديل داخل الفئة والإصدار نفسيهما. تُفحص الدورات قبل النشر.
CREATE TABLE k_dictionary_entry (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    dictionary_version_id uuid NOT NULL,
    category varchar(64) NOT NULL,
    normalized_key varchar(180) NOT NULL,
    label varchar(200) NOT NULL,
    definition text NOT NULL,
    alias_of_id uuid,
    CONSTRAINT k_dictionary_entry_uq1 UNIQUE (dictionary_version_id, category, normalized_key),
    CONSTRAINT k_dictionary_entry_uq2 UNIQUE (id, dictionary_version_id, category),
    CONSTRAINT k_dictionary_entry_ck1 CHECK (version > 0),
    CONSTRAINT k_dictionary_entry_ck2 CHECK (btrim(category) <> ''),
    CONSTRAINT k_dictionary_entry_ck3 CHECK (btrim(normalized_key) <> ''),
    CONSTRAINT k_dictionary_entry_ck4 CHECK (btrim(label) <> ''),
    CONSTRAINT k_dictionary_entry_ck5 CHECK (btrim(definition) <> ''),
    CONSTRAINT k_dictionary_entry_ck6 CHECK (alias_of_id IS DISTINCT FROM id),
    CONSTRAINT k_dictionary_entry_ck7 CHECK (normalized_key = lower(btrim(normalized_key)))
);

-- @table Knowledge DictionaryProposal D08 30 normal
-- تسجيل المقترح ومصيره مع إسناد الدمج أو سبب الرفض.
CREATE TABLE k_dictionary_proposal (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    proposer_id uuid NOT NULL,
    category varchar(64) NOT NULL,
    label varchar(200) NOT NULL,
    description text NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'pending',
    entry_id uuid,
    reviewer_id uuid,
    reason text,
    decided_at timestamptz,
    CONSTRAINT k_dictionary_proposal_ck1 CHECK (version > 0),
    CONSTRAINT k_dictionary_proposal_ck2 CHECK (btrim(category) <> ''),
    CONSTRAINT k_dictionary_proposal_ck3 CHECK (btrim(label) <> ''),
    CONSTRAINT k_dictionary_proposal_ck4 CHECK (btrim(description) <> ''),
    CONSTRAINT k_dictionary_proposal_ck5 CHECK (state IN ('pending','accepted','merged','rejected')),
    CONSTRAINT k_dictionary_proposal_ck6 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_dictionary_proposal_ck7 CHECK ((state = 'pending') = (reviewer_id IS NULL)),
    CONSTRAINT k_dictionary_proposal_ck8 CHECK ((reviewer_id IS NULL) = (decided_at IS NULL)),
    CONSTRAINT k_dictionary_proposal_ck9 CHECK ((state IN ('accepted','merged')) = (entry_id IS NOT NULL)),
    CONSTRAINT k_dictionary_proposal_ck10 CHECK (state NOT IN ('merged','rejected') OR nullif(btrim(reason),'') IS NOT NULL)
);

-- @table Knowledge KnowledgeBatch D08 28 normal
-- معاينة مصدر معرفة وإحصاء صفوفه. الإلغاء لا يغير النسخ المنشورة.
CREATE TABLE k_knowledge_batch (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    source varchar(96) NOT NULL,
    sha256 varchar(64) NOT NULL,
    source_release varchar(64) NOT NULL,
    imported_by_id uuid NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'preview',
    total bigint NOT NULL,
    additions bigint NOT NULL,
    updates bigint NOT NULL,
    duplicates bigint NOT NULL,
    rejected bigint NOT NULL,
    applied_at timestamptz,
    applied_by_id uuid,
    CONSTRAINT k_knowledge_batch_uq1 UNIQUE (id, source),
    CONSTRAINT k_knowledge_batch_ck1 CHECK (version > 0),
    CONSTRAINT k_knowledge_batch_ck2 CHECK (btrim(source) <> ''),
    CONSTRAINT k_knowledge_batch_ck3 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_knowledge_batch_ck4 CHECK (btrim(source_release) <> ''),
    CONSTRAINT k_knowledge_batch_ck5 CHECK (state IN ('preview','applied','cancelled','reversed')),
    CONSTRAINT k_knowledge_batch_ck6 CHECK (least(total,additions,updates,duplicates,rejected) >= 0),
    CONSTRAINT k_knowledge_batch_ck7 CHECK (total = additions + updates + duplicates + rejected),
    CONSTRAINT k_knowledge_batch_ck8 CHECK ((state IN ('applied','reversed')) = (applied_at IS NOT NULL)),
    CONSTRAINT k_knowledge_batch_ck9 CHECK ((applied_at IS NULL) = (applied_by_id IS NULL))
);

-- @table Knowledge KnowledgeRow D08 29 append
-- تصنيف كل صف من المعاينة بما فيه التكرار والرفض. تُحفظ الفروق المسموحة فقط.
CREATE TABLE k_knowledge_row (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    batch_id uuid NOT NULL,
    ordinal bigint NOT NULL,
    external_key varchar(160),
    disposition varchar(32) NOT NULL,
    diff jsonb NOT NULL,
    reason text,
    CONSTRAINT k_knowledge_row_uq1 UNIQUE (batch_id, ordinal),
    CONSTRAINT k_knowledge_row_ck1 CHECK (btrim(external_key) <> ''),
    CONSTRAINT k_knowledge_row_ck2 CHECK (disposition IN ('add','update','duplicate','reject')),
    CONSTRAINT k_knowledge_row_ck3 CHECK (jsonb_typeof(diff) = 'object'),
    CONSTRAINT k_knowledge_row_ck4 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_knowledge_row_ck5 CHECK (ordinal > 0),
    CONSTRAINT k_knowledge_row_ck6 CHECK (disposition <> 'reject' OR nullif(btrim(reason),'') IS NOT NULL)
);

-- @table Knowledge ReferenceRevision D08 28 append
-- نسخة مؤرخة لمعلومة مرجعية. الرجوع نسخة تعويضية تحافظ على التسلسل وتفحص التحديثات الأحدث.
CREATE TABLE k_reference_revision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    batch_id uuid NOT NULL,
    source varchar(96) NOT NULL,
    external_key varchar(160) NOT NULL,
    revision integer NOT NULL,
    previous_id uuid,
    action varchar(32) NOT NULL,
    data jsonb NOT NULL,
    published_at timestamptz NOT NULL,
    CONSTRAINT k_reference_revision_uq1 UNIQUE (source, external_key, revision),
    CONSTRAINT k_reference_revision_uq2 UNIQUE (id, source, external_key),
    CONSTRAINT k_reference_revision_ck1 CHECK (btrim(source) <> ''),
    CONSTRAINT k_reference_revision_ck2 CHECK (btrim(external_key) <> ''),
    CONSTRAINT k_reference_revision_ck3 CHECK (action IN ('publish','restore','withdraw')),
    CONSTRAINT k_reference_revision_ck4 CHECK (jsonb_typeof(data) = 'object'),
    CONSTRAINT k_reference_revision_ck5 CHECK (revision > 0 AND previous_id IS DISTINCT FROM id),
    CONSTRAINT k_reference_revision_ck6 CHECK ((revision = 1) = (previous_id IS NULL))
);

-- @table Knowledge Enrichment D08 28 append
-- إحالة مستقلة إلى معرفة مؤرخة مع مبررات الأولوية ومصدر الشدة.
CREATE TABLE k_enrichment (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    finding_id uuid NOT NULL,
    revision_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    client_id uuid NOT NULL,
    policy_release varchar(64) NOT NULL,
    explanation text NOT NULL,
    inputs jsonb NOT NULL,
    prior_version bigint NOT NULL,
    CONSTRAINT k_enrichment_ck1 CHECK (btrim(policy_release) <> ''),
    CONSTRAINT k_enrichment_ck2 CHECK (btrim(explanation) <> ''),
    CONSTRAINT k_enrichment_ck3 CHECK (jsonb_typeof(inputs) = 'object'),
    CONSTRAINT k_enrichment_ck4 CHECK (prior_version > 0)
);

-- @table Remediation DeadlinePolicy D08 54 append
-- نسخة سياسة عميل. القواعد لكل درجة بوحدة زمنية وتقويم ومنطقة محددة.
CREATE TABLE k_deadline_policy (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    revision integer NOT NULL,
    rules jsonb NOT NULL,
    calendar jsonb NOT NULL,
    zone varchar(64) NOT NULL,
    effective_at timestamptz NOT NULL,
    approved_by_id uuid NOT NULL,
    CONSTRAINT k_deadline_policy_uq1 UNIQUE (client_id, revision),
    CONSTRAINT k_deadline_policy_uq2 UNIQUE (id, client_id),
    CONSTRAINT k_deadline_policy_ck1 CHECK (jsonb_typeof(rules) = 'object'),
    CONSTRAINT k_deadline_policy_ck2 CHECK (jsonb_typeof(calendar) = 'object'),
    CONSTRAINT k_deadline_policy_ck3 CHECK (btrim(zone) <> ''),
    CONSTRAINT k_deadline_policy_ck4 CHECK (revision > 0)
);

-- @table Remediation FollowupCycle D10 54 normal
-- دورة مرقمة داخل النطاق. يثبت الموعد الأصلي ولا يتغير عند نقل المسؤولية.
CREATE TABLE k_followup_cycle (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    client_id uuid NOT NULL,
    finding_id uuid NOT NULL,
    scope_key varchar(96) NOT NULL,
    founding_occurrence_id uuid NOT NULL,
    number integer NOT NULL,
    policy_id uuid,
    manual_reason text,
    starts_at timestamptz NOT NULL,
    original_due timestamptz NOT NULL,
    current_due timestamptz NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'open',
    closed_at timestamptz,
    CONSTRAINT k_followup_cycle_uq1 UNIQUE (finding_id, scope_key, number),
    CONSTRAINT k_followup_cycle_uq2 UNIQUE (id, client_id),
    CONSTRAINT k_followup_cycle_uq3 UNIQUE (id, client_id, finding_id, scope_key),
    CONSTRAINT k_followup_cycle_uq4 UNIQUE (id, client_id, finding_id),
    CONSTRAINT k_followup_cycle_uq5 UNIQUE (id, finding_id, scope_key, founding_occurrence_id),
    CONSTRAINT k_followup_cycle_ck1 CHECK (version > 0),
    CONSTRAINT k_followup_cycle_ck2 CHECK (btrim(scope_key) <> ''),
    CONSTRAINT k_followup_cycle_ck3 CHECK (btrim(manual_reason) <> ''),
    CONSTRAINT k_followup_cycle_ck4 CHECK (state IN ('open','in_progress','pending_review','closed')),
    CONSTRAINT k_followup_cycle_ck5 CHECK (number > 0 AND original_due > starts_at AND current_due > starts_at),
    CONSTRAINT k_followup_cycle_ck6 CHECK (CASE WHEN policy_id IS NULL THEN nullif(btrim(manual_reason),'') IS NOT NULL ELSE manual_reason IS NULL END),
    CONSTRAINT k_followup_cycle_ck7 CHECK ((state = 'closed') = (closed_at IS NOT NULL)),
    CONSTRAINT k_followup_cycle_ck8 CHECK (closed_at IS NULL OR closed_at >= starts_at)
);

-- @table Remediation FollowupAssignment D10 31 normal
-- إسناد مستقل للمتابعة. لا يمنح حق الاطلاع التلقائي على أرشيف التكليف.
CREATE TABLE k_followup_assignment (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    cycle_id uuid NOT NULL,
    client_id uuid NOT NULL,
    account_id uuid NOT NULL,
    role varchar(32) NOT NULL,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz,
    permissions jsonb NOT NULL,
    assigned_by_id uuid NOT NULL,
    reason text NOT NULL,
    CONSTRAINT k_followup_assignment_uq1 UNIQUE (id, account_id, client_id),
    CONSTRAINT k_followup_assignment_ck1 CHECK (version > 0),
    CONSTRAINT k_followup_assignment_ck2 CHECK (role IN ('owner','reviewer')),
    CONSTRAINT k_followup_assignment_ck3 CHECK (jsonb_typeof(permissions) = 'object'),
    CONSTRAINT k_followup_assignment_ck4 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_followup_assignment_ck5 CHECK (ends_at IS NULL OR ends_at > starts_at),
    CONSTRAINT k_followup_assignment_ex1 EXCLUDE USING gist (cycle_id WITH =, role WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&),
    CONSTRAINT k_followup_assignment_ex2 EXCLUDE USING gist (cycle_id WITH =, account_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&)
);

-- @table Remediation DueChange D11 54 append
-- حدث تعديل موعد. يحفظ القيمتين والفاعل والسبب.
CREATE TABLE k_due_change (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    cycle_id uuid NOT NULL,
    client_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    previous_due timestamptz NOT NULL,
    revised_due timestamptz NOT NULL,
    revision bigint NOT NULL,
    reason text NOT NULL,
    CONSTRAINT k_due_change_uq1 UNIQUE (cycle_id, revision),
    CONSTRAINT k_due_change_ck1 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_due_change_ck2 CHECK (previous_due <> revised_due AND revision > 0)
);

-- @table Remediation RiskAcceptance D11 32 normal
-- استثناء مؤقت داخل دورة. يحتفظ بنهاية الفترة الأصلية ويقصّر السريان عند السحب.
CREATE TABLE k_risk_acceptance (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    cycle_id uuid NOT NULL,
    client_id uuid NOT NULL,
    finding_id uuid NOT NULL,
    scope_key varchar(96) NOT NULL,
    requester_id uuid NOT NULL,
    approver_id uuid,
    authority_id uuid,
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'pending',
    reason text NOT NULL,
    proof_ref uuid,
    decided_at timestamptz,
    revoked_at timestamptz,
    revoke_reason text,
    CONSTRAINT k_risk_acceptance_ck1 CHECK (version > 0),
    CONSTRAINT k_risk_acceptance_ck2 CHECK (btrim(scope_key) <> ''),
    CONSTRAINT k_risk_acceptance_ck3 CHECK (state IN ('pending','accepted','rejected','revoked')),
    CONSTRAINT k_risk_acceptance_ck4 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_risk_acceptance_ck5 CHECK (btrim(revoke_reason) <> ''),
    CONSTRAINT k_risk_acceptance_ck6 CHECK (ends_at IS NULL OR ends_at > starts_at),
    CONSTRAINT k_risk_acceptance_ck7 CHECK (requester_id <> approver_id),
    CONSTRAINT k_risk_acceptance_ck8 CHECK ((state = 'pending') = (approver_id IS NULL)),
    CONSTRAINT k_risk_acceptance_ck9 CHECK ((decided_at IS NULL) = (approver_id IS NULL)),
    CONSTRAINT k_risk_acceptance_ck10 CHECK ((authority_id IS NULL) = (approver_id IS NULL)),
    CONSTRAINT k_risk_acceptance_ck11 CHECK (state NOT IN ('accepted','revoked') OR (proof_ref IS NOT NULL AND decided_at <= starts_at)),
    CONSTRAINT k_risk_acceptance_ck12 CHECK ((state = 'revoked') = (revoked_at IS NOT NULL)),
    CONSTRAINT k_risk_acceptance_ck13 CHECK ((revoked_at IS NULL) = (revoke_reason IS NULL)),
    CONSTRAINT k_risk_acceptance_ck14 CHECK (revoked_at IS NULL OR (revoked_at >= decided_at AND revoked_at < ends_at)),
    CONSTRAINT k_risk_acceptance_ex1 EXCLUDE USING gist (finding_id WITH =, scope_key WITH =, tstzrange(starts_at, greatest(starts_at,coalesce(revoked_at,ends_at)), '[)') WITH &&) WHERE (state IN ('accepted','revoked'))
);

-- @table Remediation Verification D11 33 normal
-- إثبات يتطلب قرار مراجع مختلف عن مقدمه. يسمح بإيصال مستقل عند عدم ظهور الحالة في الرصد اللاحق.
CREATE TABLE k_verification (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    cycle_id uuid NOT NULL,
    client_id uuid NOT NULL,
    finding_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    receipt_id uuid NOT NULL,
    occurrence_id uuid,
    submitted_by_id uuid NOT NULL,
    reviewer_id uuid,
    authority_id uuid,
    outcome varchar(32) NOT NULL DEFAULT 'pending',
    comparison jsonb NOT NULL,
    reason text,
    decided_at timestamptz,
    CONSTRAINT k_verification_ck1 CHECK (version > 0),
    CONSTRAINT k_verification_ck2 CHECK (outcome IN ('pending','verified','insufficient','rejected')),
    CONSTRAINT k_verification_ck3 CHECK (jsonb_typeof(comparison) = 'object'),
    CONSTRAINT k_verification_ck4 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_verification_ck5 CHECK (submitted_by_id <> reviewer_id),
    CONSTRAINT k_verification_ck6 CHECK ((outcome = 'pending') = (reviewer_id IS NULL)),
    CONSTRAINT k_verification_ck7 CHECK ((decided_at IS NULL) = (reviewer_id IS NULL)),
    CONSTRAINT k_verification_ck8 CHECK ((authority_id IS NULL) = (reviewer_id IS NULL)),
    CONSTRAINT k_verification_ck9 CHECK (outcome = 'pending' OR nullif(btrim(reason),'') IS NOT NULL)
);

-- @table Remediation ReturnDecision D11 54 append
-- يربط عودة مثبتة بظهور جديد ودورة جديدة للنتيجة والنطاق نفسيهما. الرفض لا يفتح دورة.
CREATE TABLE k_return_decision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    finding_id uuid NOT NULL,
    scope_key varchar(96) NOT NULL,
    closed_cycle_id uuid NOT NULL,
    new_occurrence_id uuid NOT NULL,
    accepted boolean NOT NULL,
    new_cycle_id uuid,
    authority_id uuid NOT NULL,
    reason text NOT NULL,
    CONSTRAINT k_return_decision_uq1 UNIQUE (new_cycle_id),
    CONSTRAINT k_return_decision_ck1 CHECK (btrim(scope_key) <> ''),
    CONSTRAINT k_return_decision_ck2 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_return_decision_ck3 CHECK (accepted = (new_cycle_id IS NOT NULL)),
    CONSTRAINT k_return_decision_ck4 CHECK (new_cycle_id IS DISTINCT FROM closed_cycle_id)
);

-- @table Reviews WorkingDraft D09 35 normal
-- مسودة المحلل القابلة للتحرير. الحفظ المتزامن مشروط بالإصدار.
CREATE TABLE k_working_draft (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    engagement_id uuid NOT NULL,
    editor_id uuid NOT NULL,
    body jsonb NOT NULL,
    updated_at timestamptz NOT NULL,
    CONSTRAINT k_working_draft_uq1 UNIQUE (engagement_id),
    CONSTRAINT k_working_draft_ck1 CHECK (version > 0),
    CONSTRAINT k_working_draft_ck2 CHECK (jsonb_typeof(body) = 'object')
);

-- @table Reviews DraftVersion D09 35 append
-- نسخة تسليم دائمة. وجود اللقطة إلزامي عند نهاية المعاملة.
CREATE TABLE k_draft_version (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    engagement_id uuid NOT NULL,
    number integer NOT NULL,
    submitted_by_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    submitted_at timestamptz NOT NULL,
    previous_id uuid,
    summary jsonb NOT NULL,
    CONSTRAINT k_draft_version_uq1 UNIQUE (engagement_id, number),
    CONSTRAINT k_draft_version_uq2 UNIQUE (id, engagement_id),
    CONSTRAINT k_draft_version_ck1 CHECK (jsonb_typeof(summary) = 'object'),
    CONSTRAINT k_draft_version_ck2 CHECK (number > 0),
    CONSTRAINT k_draft_version_ck3 CHECK ((number = 1) = (previous_id IS NULL)),
    CONSTRAINT k_draft_version_ck4 CHECK (previous_id IS DISTINCT FROM id)
);

-- @table Reviews Snapshot D09 35 append
-- لقطة بحالة الرصد وسند القيم والعدادات المثبتة وقت التسليم.
CREATE TABLE k_snapshot (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    draft_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    contract_version integer NOT NULL,
    sha256 varchar(64) NOT NULL,
    frozen jsonb NOT NULL,
    CONSTRAINT k_snapshot_uq1 UNIQUE (draft_id),
    CONSTRAINT k_snapshot_uq2 UNIQUE (id, engagement_id),
    CONSTRAINT k_snapshot_uq3 UNIQUE (id, draft_id),
    CONSTRAINT k_snapshot_ck1 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_snapshot_ck2 CHECK (jsonb_typeof(frozen) = 'object'),
    CONSTRAINT k_snapshot_ck3 CHECK (contract_version > 0)
);

-- @table Reviews SnapshotItem D09 35 append
-- بند لكل ظهور مدرج. تُحفظ الإحالات المنسوخة مع القيم والتصنيف.
CREATE TABLE k_snapshot_item (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    snapshot_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    occurrence_id uuid NOT NULL,
    ordinal integer NOT NULL,
    values_copy jsonb NOT NULL,
    sources jsonb NOT NULL,
    CONSTRAINT k_snapshot_item_uq1 UNIQUE (snapshot_id, occurrence_id),
    CONSTRAINT k_snapshot_item_uq2 UNIQUE (snapshot_id, ordinal),
    CONSTRAINT k_snapshot_item_uq3 UNIQUE (id, snapshot_id),
    CONSTRAINT k_snapshot_item_ck1 CHECK (jsonb_typeof(values_copy) = 'object'),
    CONSTRAINT k_snapshot_item_ck2 CHECK (jsonb_typeof(sources) = 'object'),
    CONSTRAINT k_snapshot_item_ck3 CHECK (ordinal > 0)
);

-- @table Reviews ReviewDecision D09 35 append
-- قرار نهائي واحد لكل تسليم. يشترط سبب عام للإرجاع.
CREATE TABLE k_review_decision (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    draft_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    snapshot_id uuid NOT NULL,
    reviewer_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    accepted boolean NOT NULL,
    reason text,
    decided_at timestamptz NOT NULL,
    CONSTRAINT k_review_decision_uq1 UNIQUE (draft_id),
    CONSTRAINT k_review_decision_uq2 UNIQUE (id, accepted, snapshot_id),
    CONSTRAINT k_review_decision_uq3 UNIQUE (id, accepted, engagement_id),
    CONSTRAINT k_review_decision_uq4 UNIQUE (id, snapshot_id),
    CONSTRAINT k_review_decision_ck1 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_review_decision_ck2 CHECK (accepted OR nullif(btrim(reason),'') IS NOT NULL)
);

-- @table Reviews ReviewNote D09 37 append
-- ملاحظة إرجاع اختيارية ضمن اللقطة المعادة.
CREATE TABLE k_review_note (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    decision_id uuid NOT NULL,
    accepted boolean NOT NULL DEFAULT false,
    snapshot_id uuid NOT NULL,
    item_id uuid NOT NULL,
    body text NOT NULL,
    CONSTRAINT k_review_note_ck1 CHECK (btrim(body) <> ''),
    CONSTRAINT k_review_note_ck2 CHECK (NOT accepted)
);

-- @table Reviews SuggestionRequest D10 39 normal
-- محاولة مساعدة محلية. يشترك النشط والناجح في حجز واحد للقبول.
CREATE TABLE k_suggestion_request (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    decision_id uuid NOT NULL,
    accepted boolean NOT NULL DEFAULT true,
    engagement_id uuid NOT NULL,
    snapshot_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    job_id uuid NOT NULL,
    model_release varchar(128) NOT NULL,
    context_digest varchar(64) NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'queued',
    ended_at timestamptz,
    reason text,
    CONSTRAINT k_suggestion_request_uq1 UNIQUE (job_id),
    CONSTRAINT k_suggestion_request_uq2 UNIQUE (id, snapshot_id),
    CONSTRAINT k_suggestion_request_ck1 CHECK (version > 0),
    CONSTRAINT k_suggestion_request_ck2 CHECK (btrim(model_release) <> ''),
    CONSTRAINT k_suggestion_request_ck3 CHECK (context_digest ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_suggestion_request_ck4 CHECK (state IN ('queued','working','succeeded','failed','cancelled','timeout')),
    CONSTRAINT k_suggestion_request_ck5 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_suggestion_request_ck6 CHECK (accepted),
    CONSTRAINT k_suggestion_request_ck7 CHECK ((state IN ('queued','working')) = (ended_at IS NULL))
);

-- @table Reviews SuggestionItem D10 39 normal
-- تحديد البنود المطلوبة ومراجعتها بشكل مستقل. يمنع إدراج بند من لقطة أخرى.
CREATE TABLE k_suggestion_item (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    request_id uuid NOT NULL,
    snapshot_id uuid NOT NULL,
    item_id uuid NOT NULL,
    proposal text,
    choice varchar(32) NOT NULL DEFAULT 'pending',
    reviewer_id uuid,
    decided_at timestamptz,
    CONSTRAINT k_suggestion_item_uq1 UNIQUE (request_id, item_id),
    CONSTRAINT k_suggestion_item_ck1 CHECK (version > 0),
    CONSTRAINT k_suggestion_item_ck2 CHECK (btrim(proposal) <> ''),
    CONSTRAINT k_suggestion_item_ck3 CHECK (choice IN ('pending','kept','edited','rejected')),
    CONSTRAINT k_suggestion_item_ck4 CHECK ((choice = 'pending') = (reviewer_id IS NULL)),
    CONSTRAINT k_suggestion_item_ck5 CHECK ((reviewer_id IS NULL) = (decided_at IS NULL))
);

-- @table Reviews Recommendation D10 36 normal
-- بند محرر يدويًا أو مُراجع من اقتراح. لا ينقل إلا باختيار المراجع.
CREATE TABLE k_recommendation (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    decision_id uuid NOT NULL,
    accepted boolean NOT NULL DEFAULT true,
    engagement_id uuid NOT NULL,
    snapshot_id uuid NOT NULL,
    item_id uuid NOT NULL,
    author_id uuid NOT NULL,
    body text NOT NULL,
    provenance varchar(32) NOT NULL,
    CONSTRAINT k_recommendation_ck1 CHECK (version > 0),
    CONSTRAINT k_recommendation_ck2 CHECK (btrim(body) <> ''),
    CONSTRAINT k_recommendation_ck3 CHECK (provenance IN ('manual','assisted')),
    CONSTRAINT k_recommendation_ck4 CHECK (accepted)
);

-- @table Reviews Report D10 36 normal
-- مرجع واحد للقبول. يضم محرر العمل الحالي فقط ويُفرغ المحتوى المؤقت عند التثبيت.
CREATE TABLE k_report (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    decision_id uuid NOT NULL,
    accepted boolean NOT NULL DEFAULT true,
    engagement_id uuid NOT NULL,
    reference varchar(80) NOT NULL,
    editor_id uuid NOT NULL,
    working_text jsonb,
    updated_at timestamptz NOT NULL,
    CONSTRAINT k_report_uq1 UNIQUE (decision_id),
    CONSTRAINT k_report_uq2 UNIQUE (reference),
    CONSTRAINT k_report_uq3 UNIQUE (id, decision_id, engagement_id),
    CONSTRAINT k_report_ck1 CHECK (version > 0),
    CONSTRAINT k_report_ck2 CHECK (btrim(reference) <> ''),
    CONSTRAINT k_report_ck3 CHECK (jsonb_typeof(working_text) = 'object'),
    CONSTRAINT k_report_ck4 CHECK (accepted)
);

-- @table Reviews ReportVersion D10 36 normal
-- نسخة Word موثقة البصمة. عند الاستبدال يزول النص والمفتاح التشغيلي ويظل السجل والبصمة.
CREATE TABLE k_report_version (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    report_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    decision_id uuid NOT NULL,
    revision integer NOT NULL,
    template_release varchar(64) NOT NULL,
    body jsonb,
    storage_key uuid,
    sha256 varchar(64) NOT NULL,
    issued_by_id uuid NOT NULL,
    authority_id uuid NOT NULL,
    issued_at timestamptz NOT NULL,
    replaced_at timestamptz,
    CONSTRAINT k_report_version_uq1 UNIQUE (report_id, revision),
    CONSTRAINT k_report_version_uq2 UNIQUE (storage_key),
    CONSTRAINT k_report_version_uq3 UNIQUE (id, report_id),
    CONSTRAINT k_report_version_uq4 UNIQUE (id, engagement_id, sha256),
    CONSTRAINT k_report_version_ck1 CHECK (version > 0),
    CONSTRAINT k_report_version_ck2 CHECK (btrim(template_release) <> ''),
    CONSTRAINT k_report_version_ck3 CHECK (jsonb_typeof(body) = 'object'),
    CONSTRAINT k_report_version_ck4 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_report_version_ck5 CHECK (revision > 0),
    CONSTRAINT k_report_version_ck6 CHECK ((replaced_at IS NULL) = (body IS NOT NULL)),
    CONSTRAINT k_report_version_ck7 CHECK ((replaced_at IS NULL) = (storage_key IS NOT NULL)),
    CONSTRAINT k_report_version_ck8 CHECK (replaced_at IS NULL OR replaced_at >= issued_at)
);

-- @table Reviews ReportCorrection D11 48 normal
-- طلب المدير وأثر التحويل على مرجع واحد. البصمتان محفوظتان في سجلي الإصدار.
CREATE TABLE k_report_correction (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    report_id uuid NOT NULL,
    previous_id uuid NOT NULL,
    replacement_id uuid,
    requested_by_id uuid NOT NULL,
    reason text NOT NULL,
    state varchar(32) NOT NULL DEFAULT 'pending',
    completed_at timestamptz,
    CONSTRAINT k_report_correction_uq1 UNIQUE (replacement_id),
    CONSTRAINT k_report_correction_ck1 CHECK (version > 0),
    CONSTRAINT k_report_correction_ck2 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_report_correction_ck3 CHECK (state IN ('pending','applied','cancelled')),
    CONSTRAINT k_report_correction_ck4 CHECK (previous_id IS DISTINCT FROM replacement_id),
    CONSTRAINT k_report_correction_ck5 CHECK ((state = 'applied') = (replacement_id IS NOT NULL)),
    CONSTRAINT k_report_correction_ck6 CHECK ((state = 'pending') = (completed_at IS NULL))
);

-- @table Reviews Delivery D10 52 append
-- تسليم مثبت بإذن مخصص للمستلم وبصمة الإصدار. الطلب والإتاحة والاستلام أحداث مستقلة.
CREATE TABLE k_delivery (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    client_id uuid NOT NULL,
    engagement_id uuid NOT NULL,
    report_version_id uuid NOT NULL,
    sha256 varchar(64) NOT NULL,
    authority_id uuid NOT NULL,
    authorization_id uuid NOT NULL,
    recipient_ref varchar(180) NOT NULL,
    purpose varchar(32) NOT NULL DEFAULT 'delivery',
    request_id uuid NOT NULL,
    requested_at timestamptz NOT NULL,
    available_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL,
    receipt_ref varchar(160) NOT NULL,
    CONSTRAINT k_delivery_uq1 UNIQUE (request_id),
    CONSTRAINT k_delivery_uq2 UNIQUE (report_version_id, recipient_ref, receipt_ref),
    CONSTRAINT k_delivery_ck1 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_delivery_ck2 CHECK (btrim(recipient_ref) <> ''),
    CONSTRAINT k_delivery_ck3 CHECK (btrim(purpose) <> ''),
    CONSTRAINT k_delivery_ck4 CHECK (btrim(receipt_ref) <> ''),
    CONSTRAINT k_delivery_ck5 CHECK (purpose = 'delivery'),
    CONSTRAINT k_delivery_ck6 CHECK (requested_at <= available_at AND available_at <= received_at)
);

-- @table Operations Component D01 41 normal
-- سجل المكونات والنسخ والتوافق. الإعدادات خالية من الأسرار.
CREATE TABLE k_component (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    code varchar(64) NOT NULL,
    kind varchar(48) NOT NULL,
    release varchar(96) NOT NULL,
    active boolean NOT NULL DEFAULT true,
    settings jsonb NOT NULL,
    contract_version integer NOT NULL,
    CONSTRAINT k_component_uq1 UNIQUE (code),
    CONSTRAINT k_component_ck1 CHECK (version > 0),
    CONSTRAINT k_component_ck2 CHECK (btrim(code) <> ''),
    CONSTRAINT k_component_ck3 CHECK (btrim(kind) <> ''),
    CONSTRAINT k_component_ck4 CHECK (btrim(release) <> ''),
    CONSTRAINT k_component_ck5 CHECK (jsonb_typeof(settings) = 'object'),
    CONSTRAINT k_component_ck6 CHECK (contract_version > 0)
);

-- @table Operations HealthMeasurement D01 41 normal
-- عينة جاهزية وموارد مؤرخة. غياب القياس قيمة مجهولة.
CREATE TABLE k_health_measurement (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    component_id uuid NOT NULL,
    measured_at timestamptz NOT NULL,
    readiness varchar(32) NOT NULL,
    cpu_pct numeric(12,4),
    memory_bytes bigint,
    free_bytes bigint,
    metrics jsonb NOT NULL,
    CONSTRAINT k_health_measurement_ck1 CHECK (readiness IN ('ready','degraded','unavailable','unknown')),
    CONSTRAINT k_health_measurement_ck2 CHECK (jsonb_typeof(metrics) = 'object'),
    CONSTRAINT k_health_measurement_ck3 CHECK (cpu_pct BETWEEN 0 AND 100),
    CONSTRAINT k_health_measurement_ck4 CHECK (memory_bytes >= 0 AND free_bytes >= 0)
);

-- @table Operations AuditEvent D01 52 append
-- أثر قرار أو منع. يسمح بغياب المورد عند رفض مبكر. تحفظ المراجع دون محتوى خاص.
CREATE TABLE k_audit_event (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    context_id uuid,
    actor_id uuid,
    job_id uuid,
    worker_ref uuid,
    request_ref uuid NOT NULL,
    action varchar(96) NOT NULL,
    object_type varchar(64),
    object_ref uuid,
    object_version bigint,
    occurred_at timestamptz NOT NULL,
    result varchar(32) NOT NULL,
    reason_code varchar(96),
    CONSTRAINT k_audit_event_ck1 CHECK (btrim(action) <> ''),
    CONSTRAINT k_audit_event_ck2 CHECK (btrim(object_type) <> ''),
    CONSTRAINT k_audit_event_ck3 CHECK (result IN ('allowed','denied','failed')),
    CONSTRAINT k_audit_event_ck4 CHECK (btrim(reason_code) <> ''),
    CONSTRAINT k_audit_event_ck5 CHECK (context_id IS NULL OR actor_id IS NOT NULL),
    CONSTRAINT k_audit_event_ck6 CHECK (object_version > 0),
    CONSTRAINT k_audit_event_ck7 CHECK ((object_ref IS NULL) = (object_type IS NULL))
);

-- @table Operations Alert D05 59 normal
-- دورة حادث محددة السبب. الإقرار لا يحل السبب. التكرار بعد الحل يفتح دورة مستقلة.
CREATE TABLE k_alert (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    cause_key varchar(128) NOT NULL,
    severity varchar(32) NOT NULL,
    cycle integer NOT NULL,
    component_id uuid,
    opened_at timestamptz NOT NULL,
    acknowledged_by_id uuid,
    acknowledged_at timestamptz,
    resolved_at timestamptz,
    reason_code varchar(96) NOT NULL,
    CONSTRAINT k_alert_uq1 UNIQUE (cause_key, cycle),
    CONSTRAINT k_alert_ck1 CHECK (version > 0),
    CONSTRAINT k_alert_ck2 CHECK (btrim(cause_key) <> ''),
    CONSTRAINT k_alert_ck3 CHECK (severity IN ('info','warning','critical')),
    CONSTRAINT k_alert_ck4 CHECK (btrim(reason_code) <> ''),
    CONSTRAINT k_alert_ck5 CHECK (cycle > 0),
    CONSTRAINT k_alert_ck6 CHECK ((acknowledged_by_id IS NULL) = (acknowledged_at IS NULL)),
    CONSTRAINT k_alert_ck7 CHECK (acknowledged_at IS NULL OR acknowledged_at >= opened_at),
    CONSTRAINT k_alert_ck8 CHECK (resolved_at IS NULL OR resolved_at >= opened_at)
);

-- @table Operations Notification D05 59 normal
-- إشعار مستقل لكل مستلم. يحفظ مفتاح الحدث لمنع تكرار التنبيه.
CREATE TABLE k_notification (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    recipient_id uuid NOT NULL,
    alert_id uuid,
    event_key varchar(160) NOT NULL,
    kind varchar(80) NOT NULL,
    object_ref uuid,
    read_at timestamptz,
    CONSTRAINT k_notification_uq1 UNIQUE (recipient_id, event_key),
    CONSTRAINT k_notification_ck1 CHECK (version > 0),
    CONSTRAINT k_notification_ck2 CHECK (btrim(event_key) <> ''),
    CONSTRAINT k_notification_ck3 CHECK (btrim(kind) <> ''),
    CONSTRAINT k_notification_ck4 CHECK (read_at IS NULL OR read_at >= created_at)
);

-- @table Operations BackupSchedule D12 49 normal
-- وجهة معتمدة بمعرّف محلي. يحدد اليوم بالترقيم من الاثنين إلى الأحد.
CREATE TABLE k_backup_schedule (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    destination_ref uuid NOT NULL,
    cadence varchar(32) NOT NULL,
    weekday integer,
    local_time time NOT NULL,
    zone varchar(64) NOT NULL,
    keep_count integer NOT NULL DEFAULT 3,
    enabled boolean NOT NULL DEFAULT true,
    next_run_at timestamptz,
    manager_id uuid NOT NULL,
    CONSTRAINT k_backup_schedule_ck1 CHECK (version > 0),
    CONSTRAINT k_backup_schedule_ck2 CHECK (cadence IN ('daily','weekly')),
    CONSTRAINT k_backup_schedule_ck3 CHECK (btrim(zone) <> ''),
    CONSTRAINT k_backup_schedule_ck4 CHECK (keep_count >= 1),
    CONSTRAINT k_backup_schedule_ck5 CHECK ((cadence = 'weekly') = (weekday IS NOT NULL)),
    CONSTRAINT k_backup_schedule_ck6 CHECK (weekday BETWEEN 1 AND 7)
);

-- @table Operations BackupAttempt D12 49 normal
-- محاولة يدوية أو مجدولة، بما فيها الفشل قبل تكوين الحزمة.
CREATE TABLE k_backup_attempt (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    schedule_id uuid,
    manager_id uuid,
    job_id uuid NOT NULL,
    destination_ref uuid NOT NULL,
    started_at timestamptz NOT NULL,
    ended_at timestamptz,
    state varchar(32) NOT NULL DEFAULT 'running',
    reason_code varchar(80),
    CONSTRAINT k_backup_attempt_uq1 UNIQUE (job_id),
    CONSTRAINT k_backup_attempt_ck1 CHECK (version > 0),
    CONSTRAINT k_backup_attempt_ck2 CHECK (state IN ('running','failed','verified','cancelled')),
    CONSTRAINT k_backup_attempt_ck3 CHECK (btrim(reason_code) <> ''),
    CONSTRAINT k_backup_attempt_ck4 CHECK (num_nonnulls(schedule_id,manager_id) = 1),
    CONSTRAINT k_backup_attempt_ck5 CHECK (ended_at IS NULL OR (started_at IS NOT NULL AND ended_at >= started_at)),
    CONSTRAINT k_backup_attempt_ck6 CHECK ((state = 'running') = (ended_at IS NULL))
);

-- @table Operations BackupBundle D12 55 normal
-- هوية البيان ثابتة رغم تغير المعرّف المحلي. إعادة اكتشاف حزمة موثقة لا تنشئ محاولة وهمية.
CREATE TABLE k_backup_bundle (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    manifest_ref uuid NOT NULL,
    manifest_digest varchar(64) NOT NULL,
    source varchar(32) NOT NULL,
    attempt_id uuid,
    storage_key uuid NOT NULL,
    format_version integer NOT NULL,
    schema_release varchar(64) NOT NULL,
    cutoff_at timestamptz NOT NULL,
    verified_at timestamptz NOT NULL,
    verified_by_id uuid,
    removed_at timestamptz,
    CONSTRAINT k_backup_bundle_uq1 UNIQUE (manifest_ref),
    CONSTRAINT k_backup_bundle_uq2 UNIQUE (attempt_id),
    CONSTRAINT k_backup_bundle_uq3 UNIQUE (storage_key),
    CONSTRAINT k_backup_bundle_ck1 CHECK (version > 0),
    CONSTRAINT k_backup_bundle_ck2 CHECK (manifest_digest ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_backup_bundle_ck3 CHECK (source IN ('created','rediscovered')),
    CONSTRAINT k_backup_bundle_ck4 CHECK (btrim(schema_release) <> ''),
    CONSTRAINT k_backup_bundle_ck5 CHECK (format_version > 0 AND verified_at >= cutoff_at),
    CONSTRAINT k_backup_bundle_ck6 CHECK ((source = 'created') = (attempt_id IS NOT NULL)),
    CONSTRAINT k_backup_bundle_ck7 CHECK (source <> 'rediscovered' OR verified_by_id IS NOT NULL),
    CONSTRAINT k_backup_bundle_ck8 CHECK (removed_at IS NULL OR removed_at >= verified_at)
);

-- @table Operations ManifestItem D12 49 append
-- مادة ضمن البيان برقمها وبصمتها. المرجع من البيئة الأصلية وقد لا يوجد محليًا.
CREATE TABLE k_manifest_item (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    bundle_id uuid NOT NULL,
    kind varchar(64) NOT NULL,
    original_ref uuid NOT NULL,
    size_bytes bigint NOT NULL,
    sha256 varchar(64) NOT NULL,
    CONSTRAINT k_manifest_item_uq1 UNIQUE (bundle_id, kind, original_ref),
    CONSTRAINT k_manifest_item_ck1 CHECK (btrim(kind) <> ''),
    CONSTRAINT k_manifest_item_ck2 CHECK (sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT k_manifest_item_ck3 CHECK (size_bytes >= 0)
);

-- @table Operations RestoreAttempt D12 55 normal
-- استرداد إلى بيئة معزولة. يظل الاستبدال النشط قرارًا منفصلًا.
CREATE TABLE k_restore_attempt (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    version bigint NOT NULL DEFAULT 1,
    bundle_id uuid NOT NULL,
    job_id uuid NOT NULL,
    target_ref uuid NOT NULL,
    manager_id uuid NOT NULL,
    confirmed_at timestamptz NOT NULL,
    started_at timestamptz NOT NULL,
    ended_at timestamptz,
    state varchar(32) NOT NULL DEFAULT 'running',
    CONSTRAINT k_restore_attempt_uq1 UNIQUE (job_id),
    CONSTRAINT k_restore_attempt_ck1 CHECK (version > 0),
    CONSTRAINT k_restore_attempt_ck2 CHECK (state IN ('running','reconciling','verified','blocked','failed')),
    CONSTRAINT k_restore_attempt_ck3 CHECK (confirmed_at <= started_at),
    CONSTRAINT k_restore_attempt_ck4 CHECK (ended_at IS NULL OR (started_at IS NOT NULL AND ended_at >= started_at)),
    CONSTRAINT k_restore_attempt_ck5 CHECK ((state IN ('running','reconciling')) = (ended_at IS NULL))
);

-- @table Operations RestoreCheck D12 55 append
-- مراجعة حداثة الإذن أو التصحيح أو سلامة المادة. الحجب يستمر عند غياب مصدر موثوق.
CREATE TABLE k_restore_check (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
    restore_id uuid NOT NULL,
    kind varchar(64) NOT NULL,
    resource_ref uuid,
    source_ref uuid,
    covered_until timestamptz,
    checked_at timestamptz NOT NULL,
    reviewer_id uuid NOT NULL,
    outcome varchar(32) NOT NULL,
    reason text NOT NULL,
    CONSTRAINT k_restore_check_ck1 CHECK (btrim(kind) <> ''),
    CONSTRAINT k_restore_check_ck2 CHECK (outcome IN ('verified','blocked','conflict')),
    CONSTRAINT k_restore_check_ck3 CHECK (btrim(reason) <> ''),
    CONSTRAINT k_restore_check_ck4 CHECK (outcome <> 'verified' OR (source_ref IS NOT NULL AND covered_until IS NOT NULL))
);

-- Relationships
ALTER TABLE k_active_session ADD CONSTRAINT k_active_session_fk1 FOREIGN KEY (account_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_authorization ADD CONSTRAINT k_authorization_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_authorization ADD CONSTRAINT k_authorization_fk2 FOREIGN KEY (recorded_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_engagement ADD CONSTRAINT k_engagement_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_engagement ADD CONSTRAINT k_engagement_fk2 FOREIGN KEY (dictionary_version_id) REFERENCES k_dictionary_version (id) ON DELETE NO ACTION;
ALTER TABLE k_engagement ADD CONSTRAINT k_engagement_fk3 FOREIGN KEY (scope_version_id) REFERENCES k_scope_version (id) ON DELETE NO ACTION;
ALTER TABLE k_engagement ADD CONSTRAINT k_engagement_fk4 FOREIGN KEY (created_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_engagement ADD CONSTRAINT k_engagement_fk5 FOREIGN KEY (scope_version_id, id, client_id) REFERENCES k_scope_version (id, engagement_id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_scope_version ADD CONSTRAINT k_scope_version_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_scope_version ADD CONSTRAINT k_scope_version_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_scope_version ADD CONSTRAINT k_scope_version_fk3 FOREIGN KEY (authorization_id) REFERENCES k_authorization (id) ON DELETE NO ACTION;
ALTER TABLE k_scope_version ADD CONSTRAINT k_scope_version_fk4 FOREIGN KEY (created_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_scope_version ADD CONSTRAINT k_scope_version_fk5 FOREIGN KEY (engagement_id, client_id) REFERENCES k_engagement (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_scope_version ADD CONSTRAINT k_scope_version_fk6 FOREIGN KEY (authorization_id, client_id) REFERENCES k_authorization (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_assignment ADD CONSTRAINT k_assignment_fk1 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_assignment ADD CONSTRAINT k_assignment_fk2 FOREIGN KEY (account_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_assignment ADD CONSTRAINT k_assignment_fk3 FOREIGN KEY (assigned_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk3 FOREIGN KEY (authorization_id) REFERENCES k_authorization (id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk4 FOREIGN KEY (scope_version_id) REFERENCES k_scope_version (id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk5 FOREIGN KEY (assignment_id) REFERENCES k_assignment (id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk6 FOREIGN KEY (followup_assignment_id) REFERENCES k_followup_assignment (id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk7 FOREIGN KEY (actor_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk8 FOREIGN KEY (engagement_id, client_id) REFERENCES k_engagement (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk9 FOREIGN KEY (authorization_id, client_id) REFERENCES k_authorization (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk10 FOREIGN KEY (scope_version_id, engagement_id, client_id) REFERENCES k_scope_version (id, engagement_id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk11 FOREIGN KEY (assignment_id, engagement_id, actor_id) REFERENCES k_assignment (id, engagement_id, account_id) ON DELETE NO ACTION;
ALTER TABLE k_decision_context ADD CONSTRAINT k_decision_context_fk12 FOREIGN KEY (followup_assignment_id, actor_id, client_id) REFERENCES k_followup_assignment (id, account_id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_request_record ADD CONSTRAINT k_request_record_fk1 FOREIGN KEY (actor_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_request_record ADD CONSTRAINT k_request_record_fk2 FOREIGN KEY (context_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_request_record ADD CONSTRAINT k_request_record_fk3 FOREIGN KEY (context_id, actor_id) REFERENCES k_decision_context (id, actor_id) ON DELETE NO ACTION;
ALTER TABLE k_view_preference ADD CONSTRAINT k_view_preference_fk1 FOREIGN KEY (account_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_task ADD CONSTRAINT k_task_fk1 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_task ADD CONSTRAINT k_task_fk2 FOREIGN KEY (creator_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_task ADD CONSTRAINT k_task_fk3 FOREIGN KEY (confirmation_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_task ADD CONSTRAINT k_task_fk4 FOREIGN KEY (confirmation_id, engagement_id) REFERENCES k_decision_context (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_operation ADD CONSTRAINT k_operation_fk1 FOREIGN KEY (task_id) REFERENCES k_task (id) ON DELETE NO ACTION;
ALTER TABLE k_operation ADD CONSTRAINT k_operation_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_operation ADD CONSTRAINT k_operation_fk3 FOREIGN KEY (profile_version_id) REFERENCES k_profile_version (id) ON DELETE NO ACTION;
ALTER TABLE k_operation ADD CONSTRAINT k_operation_fk4 FOREIGN KEY (task_id, engagement_id) REFERENCES k_task (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_dependency ADD CONSTRAINT k_dependency_fk1 FOREIGN KEY (task_id) REFERENCES k_task (id) ON DELETE NO ACTION;
ALTER TABLE k_dependency ADD CONSTRAINT k_dependency_fk2 FOREIGN KEY (consumer_operation_id) REFERENCES k_operation (id) ON DELETE NO ACTION;
ALTER TABLE k_dependency ADD CONSTRAINT k_dependency_fk3 FOREIGN KEY (provider_operation_id) REFERENCES k_operation (id) ON DELETE NO ACTION;
ALTER TABLE k_dependency ADD CONSTRAINT k_dependency_fk4 FOREIGN KEY (consumer_operation_id, task_id) REFERENCES k_operation (id, task_id) ON DELETE NO ACTION;
ALTER TABLE k_dependency ADD CONSTRAINT k_dependency_fk5 FOREIGN KEY (provider_operation_id, task_id) REFERENCES k_operation (id, task_id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk1 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk2 FOREIGN KEY (task_id) REFERENCES k_task (id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk3 FOREIGN KEY (operation_id) REFERENCES k_operation (id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk4 FOREIGN KEY (request_id) REFERENCES k_request_record (id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk5 FOREIGN KEY (actor_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk6 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk7 FOREIGN KEY (task_id, engagement_id) REFERENCES k_task (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk8 FOREIGN KEY (operation_id, task_id) REFERENCES k_operation (id, task_id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk9 FOREIGN KEY (request_id, actor_id) REFERENCES k_request_record (id, actor_id) ON DELETE NO ACTION;
ALTER TABLE k_workflow_decision ADD CONSTRAINT k_workflow_decision_fk10 FOREIGN KEY (authority_id, actor_id, engagement_id) REFERENCES k_decision_context (id, actor_id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_attempt ADD CONSTRAINT k_attempt_fk1 FOREIGN KEY (operation_id) REFERENCES k_operation (id) ON DELETE NO ACTION;
ALTER TABLE k_attempt ADD CONSTRAINT k_attempt_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_attempt ADD CONSTRAINT k_attempt_fk3 FOREIGN KEY (previous_id) REFERENCES k_attempt (id) ON DELETE NO ACTION;
ALTER TABLE k_attempt ADD CONSTRAINT k_attempt_fk4 FOREIGN KEY (operation_id, engagement_id) REFERENCES k_operation (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_attempt ADD CONSTRAINT k_attempt_fk5 FOREIGN KEY (previous_id, operation_id) REFERENCES k_attempt (id, operation_id) ON DELETE NO ACTION;
ALTER TABLE k_job ADD CONSTRAINT k_job_fk1 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_job ADD CONSTRAINT k_job_fk2 FOREIGN KEY (operation_id) REFERENCES k_operation (id) ON DELETE NO ACTION;
ALTER TABLE k_job ADD CONSTRAINT k_job_fk3 FOREIGN KEY (attempt_id) REFERENCES k_attempt (id) ON DELETE NO ACTION;
ALTER TABLE k_job ADD CONSTRAINT k_job_fk4 FOREIGN KEY (request_id) REFERENCES k_request_record (id) ON DELETE NO ACTION;
ALTER TABLE k_job ADD CONSTRAINT k_job_fk5 FOREIGN KEY (attempt_id, operation_id, engagement_id) REFERENCES k_attempt (id, operation_id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_job_lease ADD CONSTRAINT k_job_lease_fk1 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_effect ADD CONSTRAINT k_effect_fk1 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_effect ADD CONSTRAINT k_effect_fk2 FOREIGN KEY (lease_id) REFERENCES k_job_lease (id) ON DELETE NO ACTION;
ALTER TABLE k_effect ADD CONSTRAINT k_effect_fk3 FOREIGN KEY (lease_id, job_id) REFERENCES k_job_lease (id, job_id) ON DELETE NO ACTION;
ALTER TABLE k_effect ADD CONSTRAINT k_effect_fk4 FOREIGN KEY (job_id, owner_type, effect_key) REFERENCES k_job (id, owner_type, effect_key) ON DELETE NO ACTION;
ALTER TABLE k_job_event ADD CONSTRAINT k_job_event_fk1 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_outbox_event ADD CONSTRAINT k_outbox_event_fk1 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_publish_attempt ADD CONSTRAINT k_publish_attempt_fk1 FOREIGN KEY (outbox_id) REFERENCES k_outbox_event (id) ON DELETE NO ACTION;
ALTER TABLE k_reader_profile ADD CONSTRAINT k_reader_profile_fk1 FOREIGN KEY (manager_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_profile_version ADD CONSTRAINT k_profile_version_fk1 FOREIGN KEY (profile_id) REFERENCES k_reader_profile (id) ON DELETE NO ACTION;
ALTER TABLE k_profile_version ADD CONSTRAINT k_profile_version_fk2 FOREIGN KEY (author_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_batch ADD CONSTRAINT k_batch_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_batch ADD CONSTRAINT k_batch_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_batch ADD CONSTRAINT k_batch_fk3 FOREIGN KEY (submitted_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_batch ADD CONSTRAINT k_batch_fk4 FOREIGN KEY (engagement_id, client_id) REFERENCES k_engagement (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_receipt ADD CONSTRAINT k_receipt_fk1 FOREIGN KEY (batch_id) REFERENCES k_batch (id) ON DELETE NO ACTION;
ALTER TABLE k_receipt ADD CONSTRAINT k_receipt_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_receipt ADD CONSTRAINT k_receipt_fk3 FOREIGN KEY (request_id) REFERENCES k_request_record (id) ON DELETE NO ACTION;
ALTER TABLE k_receipt ADD CONSTRAINT k_receipt_fk4 FOREIGN KEY (submitted_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_receipt ADD CONSTRAINT k_receipt_fk5 FOREIGN KEY (batch_id, engagement_id) REFERENCES k_batch (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_receipt ADD CONSTRAINT k_receipt_fk6 FOREIGN KEY (request_id, submitted_by_id) REFERENCES k_request_record (id, actor_id) ON DELETE NO ACTION;
ALTER TABLE k_working_copy ADD CONSTRAINT k_working_copy_fk1 FOREIGN KEY (receipt_id) REFERENCES k_receipt (id) ON DELETE NO ACTION;
ALTER TABLE k_working_copy ADD CONSTRAINT k_working_copy_fk2 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_working_copy ADD CONSTRAINT k_working_copy_fk3 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_working_copy ADD CONSTRAINT k_working_copy_fk4 FOREIGN KEY (receipt_id, engagement_id) REFERENCES k_receipt (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_working_copy ADD CONSTRAINT k_working_copy_fk5 FOREIGN KEY (job_id, engagement_id) REFERENCES k_job (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_integrity_check ADD CONSTRAINT k_integrity_check_fk1 FOREIGN KEY (receipt_id) REFERENCES k_receipt (id) ON DELETE NO ACTION;
ALTER TABLE k_integrity_check ADD CONSTRAINT k_integrity_check_fk2 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_integrity_check ADD CONSTRAINT k_integrity_check_fk3 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_integrity_check ADD CONSTRAINT k_integrity_check_fk4 FOREIGN KEY (receipt_id, engagement_id) REFERENCES k_receipt (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_integrity_check ADD CONSTRAINT k_integrity_check_fk5 FOREIGN KEY (job_id, engagement_id) REFERENCES k_job (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_output ADD CONSTRAINT k_output_fk1 FOREIGN KEY (attempt_id) REFERENCES k_attempt (id) ON DELETE NO ACTION;
ALTER TABLE k_output ADD CONSTRAINT k_output_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_output ADD CONSTRAINT k_output_fk3 FOREIGN KEY (receipt_id) REFERENCES k_receipt (id) ON DELETE NO ACTION;
ALTER TABLE k_output ADD CONSTRAINT k_output_fk4 FOREIGN KEY (attempt_id, engagement_id) REFERENCES k_attempt (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_output ADD CONSTRAINT k_output_fk5 FOREIGN KEY (receipt_id, engagement_id) REFERENCES k_receipt (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_operation_input ADD CONSTRAINT k_operation_input_fk1 FOREIGN KEY (operation_id) REFERENCES k_operation (id) ON DELETE NO ACTION;
ALTER TABLE k_operation_input ADD CONSTRAINT k_operation_input_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_operation_input ADD CONSTRAINT k_operation_input_fk3 FOREIGN KEY (receipt_id) REFERENCES k_receipt (id) ON DELETE NO ACTION;
ALTER TABLE k_operation_input ADD CONSTRAINT k_operation_input_fk4 FOREIGN KEY (accepted_output_id) REFERENCES k_output (id) ON DELETE NO ACTION;
ALTER TABLE k_operation_input ADD CONSTRAINT k_operation_input_fk5 FOREIGN KEY (accepted_attempt_id) REFERENCES k_attempt (id) ON DELETE NO ACTION;
ALTER TABLE k_operation_input ADD CONSTRAINT k_operation_input_fk6 FOREIGN KEY (operation_id, engagement_id) REFERENCES k_operation (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_operation_input ADD CONSTRAINT k_operation_input_fk7 FOREIGN KEY (receipt_id, engagement_id) REFERENCES k_receipt (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_operation_input ADD CONSTRAINT k_operation_input_fk8 FOREIGN KEY (accepted_output_id, accepted_attempt_id, receipt_id, engagement_id) REFERENCES k_output (id, attempt_id, receipt_id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_reading_context ADD CONSTRAINT k_reading_context_fk1 FOREIGN KEY (receipt_id) REFERENCES k_receipt (id) ON DELETE NO ACTION;
ALTER TABLE k_reading_context ADD CONSTRAINT k_reading_context_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_reading_context ADD CONSTRAINT k_reading_context_fk3 FOREIGN KEY (input_id) REFERENCES k_operation_input (id) ON DELETE NO ACTION;
ALTER TABLE k_reading_context ADD CONSTRAINT k_reading_context_fk4 FOREIGN KEY (current_reading_id) REFERENCES k_reading (id) ON DELETE NO ACTION;
ALTER TABLE k_reading_context ADD CONSTRAINT k_reading_context_fk5 FOREIGN KEY (receipt_id, engagement_id) REFERENCES k_receipt (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_reading_context ADD CONSTRAINT k_reading_context_fk6 FOREIGN KEY (input_id, receipt_id) REFERENCES k_operation_input (id, receipt_id) ON DELETE NO ACTION;
ALTER TABLE k_reading_context ADD CONSTRAINT k_reading_context_fk7 FOREIGN KEY (current_reading_id, id) REFERENCES k_reading (id, context_id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk1 FOREIGN KEY (context_id) REFERENCES k_reading_context (id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk2 FOREIGN KEY (receipt_id) REFERENCES k_receipt (id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk3 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk4 FOREIGN KEY (batch_id) REFERENCES k_batch (id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk5 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk6 FOREIGN KEY (input_id) REFERENCES k_operation_input (id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk7 FOREIGN KEY (operation_id) REFERENCES k_operation (id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk8 FOREIGN KEY (profile_version_id) REFERENCES k_profile_version (id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk9 FOREIGN KEY (receipt_id, engagement_id, batch_id) REFERENCES k_receipt (id, engagement_id, batch_id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk10 FOREIGN KEY (context_id, receipt_id) REFERENCES k_reading_context (id, receipt_id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk11 FOREIGN KEY (job_id, engagement_id) REFERENCES k_job (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk12 FOREIGN KEY (input_id, operation_id, receipt_id) REFERENCES k_operation_input (id, operation_id, receipt_id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk13 FOREIGN KEY (job_id, operation_id) REFERENCES k_job (id, operation_id) ON DELETE NO ACTION;
ALTER TABLE k_reading ADD CONSTRAINT k_reading_fk14 FOREIGN KEY (context_id, input_id) REFERENCES k_reading_context (id, input_id) ON DELETE NO ACTION;
ALTER TABLE k_application_decision ADD CONSTRAINT k_application_decision_fk1 FOREIGN KEY (context_id) REFERENCES k_reading_context (id) ON DELETE NO ACTION;
ALTER TABLE k_application_decision ADD CONSTRAINT k_application_decision_fk2 FOREIGN KEY (previous_id) REFERENCES k_reading (id) ON DELETE NO ACTION;
ALTER TABLE k_application_decision ADD CONSTRAINT k_application_decision_fk3 FOREIGN KEY (selected_id) REFERENCES k_reading (id) ON DELETE NO ACTION;
ALTER TABLE k_application_decision ADD CONSTRAINT k_application_decision_fk4 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_application_decision ADD CONSTRAINT k_application_decision_fk5 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_application_decision ADD CONSTRAINT k_application_decision_fk6 FOREIGN KEY (previous_id, context_id) REFERENCES k_reading (id, context_id) ON DELETE NO ACTION;
ALTER TABLE k_application_decision ADD CONSTRAINT k_application_decision_fk7 FOREIGN KEY (selected_id, context_id) REFERENCES k_reading (id, context_id) ON DELETE NO ACTION;
ALTER TABLE k_application_decision ADD CONSTRAINT k_application_decision_fk8 FOREIGN KEY (context_id, engagement_id) REFERENCES k_reading_context (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_application_decision ADD CONSTRAINT k_application_decision_fk9 FOREIGN KEY (authority_id, engagement_id) REFERENCES k_decision_context (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_observation ADD CONSTRAINT k_observation_fk1 FOREIGN KEY (reading_id) REFERENCES k_reading (id) ON DELETE NO ACTION;
ALTER TABLE k_observation ADD CONSTRAINT k_observation_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_observation ADD CONSTRAINT k_observation_fk3 FOREIGN KEY (batch_id) REFERENCES k_batch (id) ON DELETE NO ACTION;
ALTER TABLE k_observation ADD CONSTRAINT k_observation_fk4 FOREIGN KEY (reading_id, engagement_id, batch_id) REFERENCES k_reading (id, engagement_id, batch_id) ON DELETE NO ACTION;
ALTER TABLE k_reading_issue ADD CONSTRAINT k_reading_issue_fk1 FOREIGN KEY (reading_id) REFERENCES k_reading (id) ON DELETE NO ACTION;
ALTER TABLE k_asset ADD CONSTRAINT k_asset_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_service ADD CONSTRAINT k_service_fk1 FOREIGN KEY (asset_id) REFERENCES k_asset (id) ON DELETE NO ACTION;
ALTER TABLE k_asset_source ADD CONSTRAINT k_asset_source_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_asset_source ADD CONSTRAINT k_asset_source_fk2 FOREIGN KEY (asset_id) REFERENCES k_asset (id) ON DELETE NO ACTION;
ALTER TABLE k_asset_source ADD CONSTRAINT k_asset_source_fk3 FOREIGN KEY (service_id) REFERENCES k_service (id) ON DELETE NO ACTION;
ALTER TABLE k_asset_source ADD CONSTRAINT k_asset_source_fk4 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_asset_source ADD CONSTRAINT k_asset_source_fk5 FOREIGN KEY (observation_id) REFERENCES k_observation (id) ON DELETE NO ACTION;
ALTER TABLE k_asset_source ADD CONSTRAINT k_asset_source_fk6 FOREIGN KEY (asset_id, client_id) REFERENCES k_asset (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_asset_source ADD CONSTRAINT k_asset_source_fk7 FOREIGN KEY (engagement_id, client_id) REFERENCES k_engagement (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_asset_source ADD CONSTRAINT k_asset_source_fk8 FOREIGN KEY (observation_id, engagement_id) REFERENCES k_observation (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_asset_source ADD CONSTRAINT k_asset_source_fk9 FOREIGN KEY (service_id, asset_id) REFERENCES k_service (id, asset_id) ON DELETE NO ACTION;
ALTER TABLE k_asset_relation ADD CONSTRAINT k_asset_relation_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_asset_relation ADD CONSTRAINT k_asset_relation_fk2 FOREIGN KEY (from_asset_id) REFERENCES k_asset (id) ON DELETE NO ACTION;
ALTER TABLE k_asset_relation ADD CONSTRAINT k_asset_relation_fk3 FOREIGN KEY (to_asset_id) REFERENCES k_asset (id) ON DELETE NO ACTION;
ALTER TABLE k_asset_relation ADD CONSTRAINT k_asset_relation_fk4 FOREIGN KEY (from_asset_id, client_id) REFERENCES k_asset (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_asset_relation ADD CONSTRAINT k_asset_relation_fk5 FOREIGN KEY (to_asset_id, client_id) REFERENCES k_asset (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_relation_source ADD CONSTRAINT k_relation_source_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_relation_source ADD CONSTRAINT k_relation_source_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_relation_source ADD CONSTRAINT k_relation_source_fk3 FOREIGN KEY (relation_id) REFERENCES k_asset_relation (id) ON DELETE NO ACTION;
ALTER TABLE k_relation_source ADD CONSTRAINT k_relation_source_fk4 FOREIGN KEY (observation_id) REFERENCES k_observation (id) ON DELETE NO ACTION;
ALTER TABLE k_relation_source ADD CONSTRAINT k_relation_source_fk5 FOREIGN KEY (engagement_id, client_id) REFERENCES k_engagement (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_relation_source ADD CONSTRAINT k_relation_source_fk6 FOREIGN KEY (observation_id, engagement_id) REFERENCES k_observation (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_relation_source ADD CONSTRAINT k_relation_source_fk7 FOREIGN KEY (relation_id, client_id) REFERENCES k_asset_relation (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_finding ADD CONSTRAINT k_finding_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_finding ADD CONSTRAINT k_finding_fk2 FOREIGN KEY (asset_id) REFERENCES k_asset (id) ON DELETE NO ACTION;
ALTER TABLE k_finding ADD CONSTRAINT k_finding_fk3 FOREIGN KEY (service_id) REFERENCES k_service (id) ON DELETE NO ACTION;
ALTER TABLE k_finding ADD CONSTRAINT k_finding_fk4 FOREIGN KEY (asset_id, client_id) REFERENCES k_asset (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_finding ADD CONSTRAINT k_finding_fk5 FOREIGN KEY (service_id, asset_id) REFERENCES k_service (id, asset_id) ON DELETE NO ACTION;
ALTER TABLE k_occurrence ADD CONSTRAINT k_occurrence_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_occurrence ADD CONSTRAINT k_occurrence_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_occurrence ADD CONSTRAINT k_occurrence_fk3 FOREIGN KEY (finding_id) REFERENCES k_finding (id) ON DELETE NO ACTION;
ALTER TABLE k_occurrence ADD CONSTRAINT k_occurrence_fk4 FOREIGN KEY (batch_id) REFERENCES k_batch (id) ON DELETE NO ACTION;
ALTER TABLE k_occurrence ADD CONSTRAINT k_occurrence_fk5 FOREIGN KEY (engagement_id, client_id) REFERENCES k_engagement (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_occurrence ADD CONSTRAINT k_occurrence_fk6 FOREIGN KEY (finding_id, client_id) REFERENCES k_finding (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_occurrence ADD CONSTRAINT k_occurrence_fk7 FOREIGN KEY (batch_id, engagement_id) REFERENCES k_batch (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_field_source ADD CONSTRAINT k_field_source_fk1 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_field_source ADD CONSTRAINT k_field_source_fk2 FOREIGN KEY (batch_id) REFERENCES k_batch (id) ON DELETE NO ACTION;
ALTER TABLE k_field_source ADD CONSTRAINT k_field_source_fk3 FOREIGN KEY (occurrence_id) REFERENCES k_occurrence (id) ON DELETE NO ACTION;
ALTER TABLE k_field_source ADD CONSTRAINT k_field_source_fk4 FOREIGN KEY (observation_id) REFERENCES k_observation (id) ON DELETE NO ACTION;
ALTER TABLE k_field_source ADD CONSTRAINT k_field_source_fk5 FOREIGN KEY (occurrence_id, engagement_id, batch_id) REFERENCES k_occurrence (id, engagement_id, batch_id) ON DELETE NO ACTION;
ALTER TABLE k_field_source ADD CONSTRAINT k_field_source_fk6 FOREIGN KEY (observation_id, engagement_id, batch_id) REFERENCES k_observation (id, engagement_id, batch_id) ON DELETE NO ACTION;
ALTER TABLE k_match_decision ADD CONSTRAINT k_match_decision_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_match_decision ADD CONSTRAINT k_match_decision_fk2 FOREIGN KEY (left_finding_id) REFERENCES k_finding (id) ON DELETE NO ACTION;
ALTER TABLE k_match_decision ADD CONSTRAINT k_match_decision_fk3 FOREIGN KEY (right_finding_id) REFERENCES k_finding (id) ON DELETE NO ACTION;
ALTER TABLE k_match_decision ADD CONSTRAINT k_match_decision_fk4 FOREIGN KEY (previous_id) REFERENCES k_match_decision (id) ON DELETE NO ACTION;
ALTER TABLE k_match_decision ADD CONSTRAINT k_match_decision_fk5 FOREIGN KEY (actor_context_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_match_decision ADD CONSTRAINT k_match_decision_fk6 FOREIGN KEY (left_finding_id, client_id) REFERENCES k_finding (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_match_decision ADD CONSTRAINT k_match_decision_fk7 FOREIGN KEY (right_finding_id, client_id) REFERENCES k_finding (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_match_decision ADD CONSTRAINT k_match_decision_fk8 FOREIGN KEY (actor_context_id, client_id) REFERENCES k_decision_context (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_match_decision ADD CONSTRAINT k_match_decision_fk9 FOREIGN KEY (previous_id, client_id) REFERENCES k_match_decision (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_finding_decision ADD CONSTRAINT k_finding_decision_fk1 FOREIGN KEY (finding_id) REFERENCES k_finding (id) ON DELETE NO ACTION;
ALTER TABLE k_finding_decision ADD CONSTRAINT k_finding_decision_fk2 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_finding_decision ADD CONSTRAINT k_finding_decision_fk3 FOREIGN KEY (occurrence_id) REFERENCES k_occurrence (id) ON DELETE NO ACTION;
ALTER TABLE k_finding_decision ADD CONSTRAINT k_finding_decision_fk4 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_finding_decision ADD CONSTRAINT k_finding_decision_fk5 FOREIGN KEY (finding_id, client_id) REFERENCES k_finding (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_finding_decision ADD CONSTRAINT k_finding_decision_fk6 FOREIGN KEY (occurrence_id, finding_id) REFERENCES k_occurrence (id, finding_id) ON DELETE NO ACTION;
ALTER TABLE k_finding_decision ADD CONSTRAINT k_finding_decision_fk7 FOREIGN KEY (authority_id, client_id) REFERENCES k_decision_context (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_batch_comparison ADD CONSTRAINT k_batch_comparison_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_batch_comparison ADD CONSTRAINT k_batch_comparison_fk2 FOREIGN KEY (baseline_id) REFERENCES k_batch (id) ON DELETE NO ACTION;
ALTER TABLE k_batch_comparison ADD CONSTRAINT k_batch_comparison_fk3 FOREIGN KEY (candidate_id) REFERENCES k_batch (id) ON DELETE NO ACTION;
ALTER TABLE k_batch_comparison ADD CONSTRAINT k_batch_comparison_fk4 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_batch_comparison ADD CONSTRAINT k_batch_comparison_fk5 FOREIGN KEY (baseline_id, client_id) REFERENCES k_batch (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_batch_comparison ADD CONSTRAINT k_batch_comparison_fk6 FOREIGN KEY (candidate_id, client_id) REFERENCES k_batch (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_batch_comparison ADD CONSTRAINT k_batch_comparison_fk7 FOREIGN KEY (authority_id, client_id) REFERENCES k_decision_context (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_dictionary_version ADD CONSTRAINT k_dictionary_version_fk1 FOREIGN KEY (author_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_dictionary_entry ADD CONSTRAINT k_dictionary_entry_fk1 FOREIGN KEY (dictionary_version_id) REFERENCES k_dictionary_version (id) ON DELETE NO ACTION;
ALTER TABLE k_dictionary_entry ADD CONSTRAINT k_dictionary_entry_fk2 FOREIGN KEY (alias_of_id) REFERENCES k_dictionary_entry (id) ON DELETE NO ACTION;
ALTER TABLE k_dictionary_entry ADD CONSTRAINT k_dictionary_entry_fk3 FOREIGN KEY (alias_of_id, dictionary_version_id, category) REFERENCES k_dictionary_entry (id, dictionary_version_id, category) ON DELETE NO ACTION;
ALTER TABLE k_dictionary_proposal ADD CONSTRAINT k_dictionary_proposal_fk1 FOREIGN KEY (proposer_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_dictionary_proposal ADD CONSTRAINT k_dictionary_proposal_fk2 FOREIGN KEY (entry_id) REFERENCES k_dictionary_entry (id) ON DELETE NO ACTION;
ALTER TABLE k_dictionary_proposal ADD CONSTRAINT k_dictionary_proposal_fk3 FOREIGN KEY (reviewer_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_knowledge_batch ADD CONSTRAINT k_knowledge_batch_fk1 FOREIGN KEY (imported_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_knowledge_batch ADD CONSTRAINT k_knowledge_batch_fk2 FOREIGN KEY (applied_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_knowledge_row ADD CONSTRAINT k_knowledge_row_fk1 FOREIGN KEY (batch_id) REFERENCES k_knowledge_batch (id) ON DELETE NO ACTION;
ALTER TABLE k_reference_revision ADD CONSTRAINT k_reference_revision_fk1 FOREIGN KEY (batch_id) REFERENCES k_knowledge_batch (id) ON DELETE NO ACTION;
ALTER TABLE k_reference_revision ADD CONSTRAINT k_reference_revision_fk2 FOREIGN KEY (previous_id) REFERENCES k_reference_revision (id) ON DELETE NO ACTION;
ALTER TABLE k_reference_revision ADD CONSTRAINT k_reference_revision_fk3 FOREIGN KEY (batch_id, source) REFERENCES k_knowledge_batch (id, source) ON DELETE NO ACTION;
ALTER TABLE k_reference_revision ADD CONSTRAINT k_reference_revision_fk4 FOREIGN KEY (previous_id, source, external_key) REFERENCES k_reference_revision (id, source, external_key) ON DELETE NO ACTION;
ALTER TABLE k_enrichment ADD CONSTRAINT k_enrichment_fk1 FOREIGN KEY (finding_id) REFERENCES k_finding (id) ON DELETE NO ACTION;
ALTER TABLE k_enrichment ADD CONSTRAINT k_enrichment_fk2 FOREIGN KEY (revision_id) REFERENCES k_reference_revision (id) ON DELETE NO ACTION;
ALTER TABLE k_enrichment ADD CONSTRAINT k_enrichment_fk3 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_enrichment ADD CONSTRAINT k_enrichment_fk4 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_enrichment ADD CONSTRAINT k_enrichment_fk5 FOREIGN KEY (finding_id, client_id) REFERENCES k_finding (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_enrichment ADD CONSTRAINT k_enrichment_fk6 FOREIGN KEY (authority_id, client_id) REFERENCES k_decision_context (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_deadline_policy ADD CONSTRAINT k_deadline_policy_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_deadline_policy ADD CONSTRAINT k_deadline_policy_fk2 FOREIGN KEY (approved_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_followup_cycle ADD CONSTRAINT k_followup_cycle_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_followup_cycle ADD CONSTRAINT k_followup_cycle_fk2 FOREIGN KEY (finding_id) REFERENCES k_finding (id) ON DELETE NO ACTION;
ALTER TABLE k_followup_cycle ADD CONSTRAINT k_followup_cycle_fk3 FOREIGN KEY (founding_occurrence_id) REFERENCES k_occurrence (id) ON DELETE NO ACTION;
ALTER TABLE k_followup_cycle ADD CONSTRAINT k_followup_cycle_fk4 FOREIGN KEY (policy_id) REFERENCES k_deadline_policy (id) ON DELETE NO ACTION;
ALTER TABLE k_followup_cycle ADD CONSTRAINT k_followup_cycle_fk5 FOREIGN KEY (finding_id, client_id) REFERENCES k_finding (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_followup_cycle ADD CONSTRAINT k_followup_cycle_fk6 FOREIGN KEY (founding_occurrence_id, finding_id) REFERENCES k_occurrence (id, finding_id) ON DELETE NO ACTION;
ALTER TABLE k_followup_cycle ADD CONSTRAINT k_followup_cycle_fk7 FOREIGN KEY (policy_id, client_id) REFERENCES k_deadline_policy (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_followup_assignment ADD CONSTRAINT k_followup_assignment_fk1 FOREIGN KEY (cycle_id) REFERENCES k_followup_cycle (id) ON DELETE NO ACTION;
ALTER TABLE k_followup_assignment ADD CONSTRAINT k_followup_assignment_fk2 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_followup_assignment ADD CONSTRAINT k_followup_assignment_fk3 FOREIGN KEY (account_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_followup_assignment ADD CONSTRAINT k_followup_assignment_fk4 FOREIGN KEY (assigned_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_followup_assignment ADD CONSTRAINT k_followup_assignment_fk5 FOREIGN KEY (cycle_id, client_id) REFERENCES k_followup_cycle (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_due_change ADD CONSTRAINT k_due_change_fk1 FOREIGN KEY (cycle_id) REFERENCES k_followup_cycle (id) ON DELETE NO ACTION;
ALTER TABLE k_due_change ADD CONSTRAINT k_due_change_fk2 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_due_change ADD CONSTRAINT k_due_change_fk3 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_due_change ADD CONSTRAINT k_due_change_fk4 FOREIGN KEY (cycle_id, client_id) REFERENCES k_followup_cycle (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_due_change ADD CONSTRAINT k_due_change_fk5 FOREIGN KEY (authority_id, client_id) REFERENCES k_decision_context (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_risk_acceptance ADD CONSTRAINT k_risk_acceptance_fk1 FOREIGN KEY (cycle_id) REFERENCES k_followup_cycle (id) ON DELETE NO ACTION;
ALTER TABLE k_risk_acceptance ADD CONSTRAINT k_risk_acceptance_fk2 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_risk_acceptance ADD CONSTRAINT k_risk_acceptance_fk3 FOREIGN KEY (finding_id) REFERENCES k_finding (id) ON DELETE NO ACTION;
ALTER TABLE k_risk_acceptance ADD CONSTRAINT k_risk_acceptance_fk4 FOREIGN KEY (requester_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_risk_acceptance ADD CONSTRAINT k_risk_acceptance_fk5 FOREIGN KEY (approver_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_risk_acceptance ADD CONSTRAINT k_risk_acceptance_fk6 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_risk_acceptance ADD CONSTRAINT k_risk_acceptance_fk7 FOREIGN KEY (cycle_id, client_id, finding_id, scope_key) REFERENCES k_followup_cycle (id, client_id, finding_id, scope_key) ON DELETE NO ACTION;
ALTER TABLE k_risk_acceptance ADD CONSTRAINT k_risk_acceptance_fk8 FOREIGN KEY (authority_id, approver_id, client_id) REFERENCES k_decision_context (id, actor_id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk1 FOREIGN KEY (cycle_id) REFERENCES k_followup_cycle (id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk2 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk3 FOREIGN KEY (finding_id) REFERENCES k_finding (id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk4 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk5 FOREIGN KEY (receipt_id) REFERENCES k_receipt (id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk6 FOREIGN KEY (occurrence_id) REFERENCES k_occurrence (id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk7 FOREIGN KEY (submitted_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk8 FOREIGN KEY (reviewer_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk9 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk10 FOREIGN KEY (cycle_id, client_id, finding_id) REFERENCES k_followup_cycle (id, client_id, finding_id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk11 FOREIGN KEY (engagement_id, client_id) REFERENCES k_engagement (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk12 FOREIGN KEY (receipt_id, engagement_id) REFERENCES k_receipt (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk13 FOREIGN KEY (occurrence_id, engagement_id, finding_id) REFERENCES k_occurrence (id, engagement_id, finding_id) ON DELETE NO ACTION;
ALTER TABLE k_verification ADD CONSTRAINT k_verification_fk14 FOREIGN KEY (authority_id, reviewer_id, client_id) REFERENCES k_decision_context (id, actor_id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk2 FOREIGN KEY (finding_id) REFERENCES k_finding (id) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk3 FOREIGN KEY (closed_cycle_id) REFERENCES k_followup_cycle (id) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk4 FOREIGN KEY (new_occurrence_id) REFERENCES k_occurrence (id) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk5 FOREIGN KEY (new_cycle_id) REFERENCES k_followup_cycle (id) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk6 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk7 FOREIGN KEY (closed_cycle_id, client_id, finding_id, scope_key) REFERENCES k_followup_cycle (id, client_id, finding_id, scope_key) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk8 FOREIGN KEY (new_cycle_id, finding_id, scope_key, new_occurrence_id) REFERENCES k_followup_cycle (id, finding_id, scope_key, founding_occurrence_id) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk9 FOREIGN KEY (new_occurrence_id, finding_id) REFERENCES k_occurrence (id, finding_id) ON DELETE NO ACTION;
ALTER TABLE k_return_decision ADD CONSTRAINT k_return_decision_fk10 FOREIGN KEY (authority_id, client_id) REFERENCES k_decision_context (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_working_draft ADD CONSTRAINT k_working_draft_fk1 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_working_draft ADD CONSTRAINT k_working_draft_fk2 FOREIGN KEY (editor_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_draft_version ADD CONSTRAINT k_draft_version_fk1 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_draft_version ADD CONSTRAINT k_draft_version_fk2 FOREIGN KEY (submitted_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_draft_version ADD CONSTRAINT k_draft_version_fk3 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_draft_version ADD CONSTRAINT k_draft_version_fk4 FOREIGN KEY (previous_id) REFERENCES k_draft_version (id) ON DELETE NO ACTION;
ALTER TABLE k_draft_version ADD CONSTRAINT k_draft_version_fk5 FOREIGN KEY (authority_id, submitted_by_id, engagement_id) REFERENCES k_decision_context (id, actor_id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_draft_version ADD CONSTRAINT k_draft_version_fk6 FOREIGN KEY (previous_id, engagement_id) REFERENCES k_draft_version (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_snapshot ADD CONSTRAINT k_snapshot_fk1 FOREIGN KEY (draft_id) REFERENCES k_draft_version (id) ON DELETE NO ACTION;
ALTER TABLE k_snapshot ADD CONSTRAINT k_snapshot_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_snapshot ADD CONSTRAINT k_snapshot_fk3 FOREIGN KEY (draft_id, engagement_id) REFERENCES k_draft_version (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_snapshot_item ADD CONSTRAINT k_snapshot_item_fk1 FOREIGN KEY (snapshot_id) REFERENCES k_snapshot (id) ON DELETE NO ACTION;
ALTER TABLE k_snapshot_item ADD CONSTRAINT k_snapshot_item_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_snapshot_item ADD CONSTRAINT k_snapshot_item_fk3 FOREIGN KEY (occurrence_id) REFERENCES k_occurrence (id) ON DELETE NO ACTION;
ALTER TABLE k_snapshot_item ADD CONSTRAINT k_snapshot_item_fk4 FOREIGN KEY (snapshot_id, engagement_id) REFERENCES k_snapshot (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_snapshot_item ADD CONSTRAINT k_snapshot_item_fk5 FOREIGN KEY (occurrence_id, engagement_id) REFERENCES k_occurrence (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_review_decision ADD CONSTRAINT k_review_decision_fk1 FOREIGN KEY (draft_id) REFERENCES k_draft_version (id) ON DELETE NO ACTION;
ALTER TABLE k_review_decision ADD CONSTRAINT k_review_decision_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_review_decision ADD CONSTRAINT k_review_decision_fk3 FOREIGN KEY (snapshot_id) REFERENCES k_snapshot (id) ON DELETE NO ACTION;
ALTER TABLE k_review_decision ADD CONSTRAINT k_review_decision_fk4 FOREIGN KEY (reviewer_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_review_decision ADD CONSTRAINT k_review_decision_fk5 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_review_decision ADD CONSTRAINT k_review_decision_fk6 FOREIGN KEY (draft_id, engagement_id) REFERENCES k_draft_version (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_review_decision ADD CONSTRAINT k_review_decision_fk7 FOREIGN KEY (snapshot_id, draft_id) REFERENCES k_snapshot (id, draft_id) ON DELETE NO ACTION;
ALTER TABLE k_review_decision ADD CONSTRAINT k_review_decision_fk8 FOREIGN KEY (authority_id, reviewer_id, engagement_id) REFERENCES k_decision_context (id, actor_id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_review_note ADD CONSTRAINT k_review_note_fk1 FOREIGN KEY (decision_id) REFERENCES k_review_decision (id) ON DELETE NO ACTION;
ALTER TABLE k_review_note ADD CONSTRAINT k_review_note_fk2 FOREIGN KEY (snapshot_id) REFERENCES k_snapshot (id) ON DELETE NO ACTION;
ALTER TABLE k_review_note ADD CONSTRAINT k_review_note_fk3 FOREIGN KEY (item_id) REFERENCES k_snapshot_item (id) ON DELETE NO ACTION;
ALTER TABLE k_review_note ADD CONSTRAINT k_review_note_fk4 FOREIGN KEY (decision_id, accepted, snapshot_id) REFERENCES k_review_decision (id, accepted, snapshot_id) ON DELETE NO ACTION;
ALTER TABLE k_review_note ADD CONSTRAINT k_review_note_fk5 FOREIGN KEY (item_id, snapshot_id) REFERENCES k_snapshot_item (id, snapshot_id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_request ADD CONSTRAINT k_suggestion_request_fk1 FOREIGN KEY (decision_id) REFERENCES k_review_decision (id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_request ADD CONSTRAINT k_suggestion_request_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_request ADD CONSTRAINT k_suggestion_request_fk3 FOREIGN KEY (snapshot_id) REFERENCES k_snapshot (id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_request ADD CONSTRAINT k_suggestion_request_fk4 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_request ADD CONSTRAINT k_suggestion_request_fk5 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_request ADD CONSTRAINT k_suggestion_request_fk6 FOREIGN KEY (decision_id, accepted, engagement_id) REFERENCES k_review_decision (id, accepted, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_request ADD CONSTRAINT k_suggestion_request_fk7 FOREIGN KEY (decision_id, snapshot_id) REFERENCES k_review_decision (id, snapshot_id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_request ADD CONSTRAINT k_suggestion_request_fk8 FOREIGN KEY (authority_id, engagement_id) REFERENCES k_decision_context (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_request ADD CONSTRAINT k_suggestion_request_fk9 FOREIGN KEY (job_id, engagement_id) REFERENCES k_job (id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_item ADD CONSTRAINT k_suggestion_item_fk1 FOREIGN KEY (request_id) REFERENCES k_suggestion_request (id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_item ADD CONSTRAINT k_suggestion_item_fk2 FOREIGN KEY (snapshot_id) REFERENCES k_snapshot (id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_item ADD CONSTRAINT k_suggestion_item_fk3 FOREIGN KEY (item_id) REFERENCES k_snapshot_item (id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_item ADD CONSTRAINT k_suggestion_item_fk4 FOREIGN KEY (reviewer_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_item ADD CONSTRAINT k_suggestion_item_fk5 FOREIGN KEY (request_id, snapshot_id) REFERENCES k_suggestion_request (id, snapshot_id) ON DELETE NO ACTION;
ALTER TABLE k_suggestion_item ADD CONSTRAINT k_suggestion_item_fk6 FOREIGN KEY (item_id, snapshot_id) REFERENCES k_snapshot_item (id, snapshot_id) ON DELETE NO ACTION;
ALTER TABLE k_recommendation ADD CONSTRAINT k_recommendation_fk1 FOREIGN KEY (decision_id) REFERENCES k_review_decision (id) ON DELETE NO ACTION;
ALTER TABLE k_recommendation ADD CONSTRAINT k_recommendation_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_recommendation ADD CONSTRAINT k_recommendation_fk3 FOREIGN KEY (snapshot_id) REFERENCES k_snapshot (id) ON DELETE NO ACTION;
ALTER TABLE k_recommendation ADD CONSTRAINT k_recommendation_fk4 FOREIGN KEY (item_id) REFERENCES k_snapshot_item (id) ON DELETE NO ACTION;
ALTER TABLE k_recommendation ADD CONSTRAINT k_recommendation_fk5 FOREIGN KEY (author_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_recommendation ADD CONSTRAINT k_recommendation_fk6 FOREIGN KEY (decision_id, accepted, engagement_id) REFERENCES k_review_decision (id, accepted, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_recommendation ADD CONSTRAINT k_recommendation_fk7 FOREIGN KEY (decision_id, snapshot_id) REFERENCES k_review_decision (id, snapshot_id) ON DELETE NO ACTION;
ALTER TABLE k_recommendation ADD CONSTRAINT k_recommendation_fk8 FOREIGN KEY (item_id, snapshot_id) REFERENCES k_snapshot_item (id, snapshot_id) ON DELETE NO ACTION;
ALTER TABLE k_report ADD CONSTRAINT k_report_fk1 FOREIGN KEY (decision_id) REFERENCES k_review_decision (id) ON DELETE NO ACTION;
ALTER TABLE k_report ADD CONSTRAINT k_report_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_report ADD CONSTRAINT k_report_fk3 FOREIGN KEY (editor_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_report ADD CONSTRAINT k_report_fk4 FOREIGN KEY (decision_id, accepted, engagement_id) REFERENCES k_review_decision (id, accepted, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_report_version ADD CONSTRAINT k_report_version_fk1 FOREIGN KEY (report_id) REFERENCES k_report (id) ON DELETE NO ACTION;
ALTER TABLE k_report_version ADD CONSTRAINT k_report_version_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_report_version ADD CONSTRAINT k_report_version_fk3 FOREIGN KEY (decision_id) REFERENCES k_review_decision (id) ON DELETE NO ACTION;
ALTER TABLE k_report_version ADD CONSTRAINT k_report_version_fk4 FOREIGN KEY (issued_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_report_version ADD CONSTRAINT k_report_version_fk5 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_report_version ADD CONSTRAINT k_report_version_fk6 FOREIGN KEY (report_id, decision_id, engagement_id) REFERENCES k_report (id, decision_id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_report_version ADD CONSTRAINT k_report_version_fk7 FOREIGN KEY (authority_id, issued_by_id, engagement_id) REFERENCES k_decision_context (id, actor_id, engagement_id) ON DELETE NO ACTION;
ALTER TABLE k_report_correction ADD CONSTRAINT k_report_correction_fk1 FOREIGN KEY (report_id) REFERENCES k_report (id) ON DELETE NO ACTION;
ALTER TABLE k_report_correction ADD CONSTRAINT k_report_correction_fk2 FOREIGN KEY (previous_id) REFERENCES k_report_version (id) ON DELETE NO ACTION;
ALTER TABLE k_report_correction ADD CONSTRAINT k_report_correction_fk3 FOREIGN KEY (replacement_id) REFERENCES k_report_version (id) ON DELETE NO ACTION;
ALTER TABLE k_report_correction ADD CONSTRAINT k_report_correction_fk4 FOREIGN KEY (requested_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_report_correction ADD CONSTRAINT k_report_correction_fk5 FOREIGN KEY (previous_id, report_id) REFERENCES k_report_version (id, report_id) ON DELETE NO ACTION;
ALTER TABLE k_report_correction ADD CONSTRAINT k_report_correction_fk6 FOREIGN KEY (replacement_id, report_id) REFERENCES k_report_version (id, report_id) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk1 FOREIGN KEY (client_id) REFERENCES k_client (id) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk2 FOREIGN KEY (engagement_id) REFERENCES k_engagement (id) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk3 FOREIGN KEY (report_version_id) REFERENCES k_report_version (id) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk4 FOREIGN KEY (authority_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk5 FOREIGN KEY (authorization_id) REFERENCES k_authorization (id) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk6 FOREIGN KEY (request_id) REFERENCES k_request_record (id) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk7 FOREIGN KEY (engagement_id, client_id) REFERENCES k_engagement (id, client_id) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk8 FOREIGN KEY (report_version_id, engagement_id, sha256) REFERENCES k_report_version (id, engagement_id, sha256) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk9 FOREIGN KEY (authorization_id, client_id, purpose, recipient_ref) REFERENCES k_authorization (id, client_id, purpose, recipient_ref) ON DELETE NO ACTION;
ALTER TABLE k_delivery ADD CONSTRAINT k_delivery_fk10 FOREIGN KEY (authority_id, engagement_id, authorization_id) REFERENCES k_decision_context (id, engagement_id, authorization_id) ON DELETE NO ACTION;
ALTER TABLE k_health_measurement ADD CONSTRAINT k_health_measurement_fk1 FOREIGN KEY (component_id) REFERENCES k_component (id) ON DELETE NO ACTION;
ALTER TABLE k_audit_event ADD CONSTRAINT k_audit_event_fk1 FOREIGN KEY (context_id) REFERENCES k_decision_context (id) ON DELETE NO ACTION;
ALTER TABLE k_audit_event ADD CONSTRAINT k_audit_event_fk2 FOREIGN KEY (actor_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_audit_event ADD CONSTRAINT k_audit_event_fk3 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_audit_event ADD CONSTRAINT k_audit_event_fk4 FOREIGN KEY (context_id, actor_id) REFERENCES k_decision_context (id, actor_id) ON DELETE NO ACTION;
ALTER TABLE k_alert ADD CONSTRAINT k_alert_fk1 FOREIGN KEY (component_id) REFERENCES k_component (id) ON DELETE NO ACTION;
ALTER TABLE k_alert ADD CONSTRAINT k_alert_fk2 FOREIGN KEY (acknowledged_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_notification ADD CONSTRAINT k_notification_fk1 FOREIGN KEY (recipient_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_notification ADD CONSTRAINT k_notification_fk2 FOREIGN KEY (alert_id) REFERENCES k_alert (id) ON DELETE NO ACTION;
ALTER TABLE k_backup_schedule ADD CONSTRAINT k_backup_schedule_fk1 FOREIGN KEY (manager_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_backup_attempt ADD CONSTRAINT k_backup_attempt_fk1 FOREIGN KEY (schedule_id) REFERENCES k_backup_schedule (id) ON DELETE NO ACTION;
ALTER TABLE k_backup_attempt ADD CONSTRAINT k_backup_attempt_fk2 FOREIGN KEY (manager_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_backup_attempt ADD CONSTRAINT k_backup_attempt_fk3 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_backup_bundle ADD CONSTRAINT k_backup_bundle_fk1 FOREIGN KEY (attempt_id) REFERENCES k_backup_attempt (id) ON DELETE NO ACTION;
ALTER TABLE k_backup_bundle ADD CONSTRAINT k_backup_bundle_fk2 FOREIGN KEY (verified_by_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_manifest_item ADD CONSTRAINT k_manifest_item_fk1 FOREIGN KEY (bundle_id) REFERENCES k_backup_bundle (id) ON DELETE NO ACTION;
ALTER TABLE k_restore_attempt ADD CONSTRAINT k_restore_attempt_fk1 FOREIGN KEY (bundle_id) REFERENCES k_backup_bundle (id) ON DELETE NO ACTION;
ALTER TABLE k_restore_attempt ADD CONSTRAINT k_restore_attempt_fk2 FOREIGN KEY (job_id) REFERENCES k_job (id) ON DELETE NO ACTION;
ALTER TABLE k_restore_attempt ADD CONSTRAINT k_restore_attempt_fk3 FOREIGN KEY (manager_id) REFERENCES k_account (id) ON DELETE NO ACTION;
ALTER TABLE k_restore_check ADD CONSTRAINT k_restore_check_fk1 FOREIGN KEY (restore_id) REFERENCES k_restore_attempt (id) ON DELETE NO ACTION;
ALTER TABLE k_restore_check ADD CONSTRAINT k_restore_check_fk2 FOREIGN KEY (reviewer_id) REFERENCES k_account (id) ON DELETE NO ACTION;

-- Access paths
CREATE INDEX k_active_session_ix1 ON k_active_session (expires_at);
CREATE INDEX k_client_ix1 ON k_client (name, id);
CREATE INDEX k_authorization_ix1 ON k_authorization (client_id, purpose, ends_at);
CREATE INDEX k_authorization_ix2 ON k_authorization (recorded_by_id);
CREATE INDEX k_engagement_ix1 ON k_engagement (client_id, status, created_at DESC, id);
CREATE INDEX k_engagement_ix2 ON k_engagement (dictionary_version_id);
CREATE INDEX k_engagement_ix3 ON k_engagement (scope_version_id);
CREATE INDEX k_engagement_ix4 ON k_engagement (created_by_id);
CREATE INDEX k_scope_version_ix1 ON k_scope_version (client_id);
CREATE INDEX k_scope_version_ix2 ON k_scope_version (authorization_id);
CREATE INDEX k_scope_version_ix3 ON k_scope_version (created_by_id);
CREATE INDEX k_assignment_ix1 ON k_assignment (account_id, ends_at, engagement_id);
CREATE INDEX k_assignment_ix2 ON k_assignment (engagement_id);
CREATE INDEX k_assignment_ix3 ON k_assignment (assigned_by_id);
CREATE INDEX k_decision_context_ix1 ON k_decision_context (actor_id, decided_at DESC);
CREATE INDEX k_decision_context_ix2 ON k_decision_context (client_id, decided_at DESC);
CREATE INDEX k_decision_context_ix3 ON k_decision_context (engagement_id);
CREATE INDEX k_decision_context_ix4 ON k_decision_context (authorization_id);
CREATE INDEX k_decision_context_ix5 ON k_decision_context (scope_version_id);
CREATE INDEX k_decision_context_ix6 ON k_decision_context (assignment_id);
CREATE INDEX k_decision_context_ix7 ON k_decision_context (followup_assignment_id);
CREATE INDEX k_request_record_ix1 ON k_request_record (created_at) WHERE state = 'pending';
CREATE INDEX k_request_record_ix2 ON k_request_record (context_id);
CREATE INDEX k_task_ix1 ON k_task (engagement_id, state, created_at DESC, id);
CREATE INDEX k_task_ix2 ON k_task (creator_id);
CREATE INDEX k_task_ix3 ON k_task (confirmation_id);
CREATE INDEX k_operation_ix1 ON k_operation (engagement_id, state, created_at DESC, id);
CREATE INDEX k_operation_ix2 ON k_operation (profile_version_id);
CREATE INDEX k_dependency_ix1 ON k_dependency (task_id);
CREATE INDEX k_dependency_ix2 ON k_dependency (provider_operation_id);
CREATE INDEX k_workflow_decision_ix1 ON k_workflow_decision (engagement_id);
CREATE INDEX k_workflow_decision_ix2 ON k_workflow_decision (task_id);
CREATE INDEX k_workflow_decision_ix3 ON k_workflow_decision (operation_id);
CREATE INDEX k_workflow_decision_ix4 ON k_workflow_decision (actor_id);
CREATE INDEX k_workflow_decision_ix5 ON k_workflow_decision (authority_id);
CREATE UNIQUE INDEX k_attempt_ux1 ON k_attempt (operation_id) WHERE outcome IN ('running','unknown');
CREATE INDEX k_attempt_ix2 ON k_attempt (engagement_id);
CREATE INDEX k_attempt_ix3 ON k_attempt (previous_id);
CREATE INDEX k_job_ix1 ON k_job (queue, priority, available_at, id) WHERE state = 'queued';
CREATE INDEX k_job_ix2 ON k_job (lease_until) WHERE state = 'leased';
CREATE INDEX k_job_ix3 ON k_job (owner_type, owner_ref);
CREATE INDEX k_job_ix4 ON k_job (engagement_id, state, created_at);
CREATE INDEX k_job_ix5 ON k_job (operation_id);
CREATE INDEX k_job_ix6 ON k_job (attempt_id);
CREATE INDEX k_job_ix7 ON k_job (request_id);
CREATE UNIQUE INDEX k_job_lease_ux1 ON k_job_lease (job_id) WHERE released_at IS NULL;
CREATE INDEX k_effect_ix1 ON k_effect (job_id);
CREATE INDEX k_effect_ix2 ON k_effect (lease_id);
CREATE INDEX k_job_event_ix1 ON k_job_event (occurred_at);
CREATE INDEX k_outbox_event_ix1 ON k_outbox_event (available_at, id) WHERE confirmed_at IS NULL;
CREATE INDEX k_outbox_event_ix2 ON k_outbox_event (job_id);
CREATE INDEX k_publish_attempt_ix1 ON k_publish_attempt (outbox_id, sent_at DESC);
CREATE INDEX k_reader_profile_ix1 ON k_reader_profile (manager_id);
CREATE UNIQUE INDEX k_profile_version_ux1 ON k_profile_version (profile_id) WHERE state = 'published';
CREATE INDEX k_profile_version_ix2 ON k_profile_version (author_id);
CREATE INDEX k_batch_ix1 ON k_batch (engagement_id, observed_at DESC, id);
CREATE INDEX k_batch_ix2 ON k_batch (client_id);
CREATE INDEX k_batch_ix3 ON k_batch (submitted_by_id);
CREATE INDEX k_receipt_ix1 ON k_receipt (engagement_id, sha256);
CREATE INDEX k_receipt_ix2 ON k_receipt (batch_id);
CREATE INDEX k_receipt_ix3 ON k_receipt (submitted_by_id);
CREATE INDEX k_working_copy_ix1 ON k_working_copy (created_at) WHERE state = 'ready';
CREATE INDEX k_working_copy_ix2 ON k_working_copy (job_id);
CREATE INDEX k_working_copy_ix3 ON k_working_copy (engagement_id);
CREATE INDEX k_integrity_check_ix1 ON k_integrity_check (receipt_id, checked_at DESC);
CREATE INDEX k_integrity_check_ix2 ON k_integrity_check (job_id);
CREATE INDEX k_integrity_check_ix3 ON k_integrity_check (engagement_id);
CREATE INDEX k_output_ix1 ON k_output (engagement_id);
CREATE INDEX k_output_ix2 ON k_output (receipt_id);
CREATE INDEX k_operation_input_ix1 ON k_operation_input (engagement_id);
CREATE INDEX k_operation_input_ix2 ON k_operation_input (receipt_id);
CREATE INDEX k_operation_input_ix3 ON k_operation_input (accepted_output_id);
CREATE INDEX k_operation_input_ix4 ON k_operation_input (accepted_attempt_id);
CREATE UNIQUE INDEX k_reading_context_ux1 ON k_reading_context (input_id) WHERE input_id IS NOT NULL;
CREATE UNIQUE INDEX k_reading_context_ux2 ON k_reading_context (receipt_id, import_ref) WHERE import_ref IS NOT NULL;
CREATE INDEX k_reading_context_ix3 ON k_reading_context (receipt_id);
CREATE INDEX k_reading_context_ix4 ON k_reading_context (engagement_id);
CREATE INDEX k_reading_context_ix5 ON k_reading_context (input_id);
CREATE INDEX k_reading_context_ix6 ON k_reading_context (current_reading_id);
CREATE INDEX k_reading_ix1 ON k_reading (context_id, started_at DESC, id);
CREATE INDEX k_reading_ix2 ON k_reading (receipt_id);
CREATE INDEX k_reading_ix3 ON k_reading (engagement_id);
CREATE INDEX k_reading_ix4 ON k_reading (batch_id);
CREATE INDEX k_reading_ix5 ON k_reading (input_id);
CREATE INDEX k_reading_ix6 ON k_reading (operation_id);
CREATE INDEX k_reading_ix7 ON k_reading (profile_version_id);
CREATE INDEX k_application_decision_ix1 ON k_application_decision (previous_id);
CREATE INDEX k_application_decision_ix2 ON k_application_decision (selected_id);
CREATE INDEX k_application_decision_ix3 ON k_application_decision (engagement_id);
CREATE INDEX k_application_decision_ix4 ON k_application_decision (authority_id);
CREATE INDEX k_observation_ix1 ON k_observation (engagement_id, batch_id, kind, id);
CREATE INDEX k_observation_ix2 ON k_observation (batch_id);
CREATE INDEX k_reading_issue_ix1 ON k_reading_issue (reading_id, impact);
CREATE INDEX k_asset_ix1 ON k_asset (client_id, display_name, id);
CREATE INDEX k_asset_source_ix1 ON k_asset_source (asset_id, field, created_at DESC);
CREATE INDEX k_asset_source_ix2 ON k_asset_source (client_id);
CREATE INDEX k_asset_source_ix3 ON k_asset_source (service_id);
CREATE INDEX k_asset_source_ix4 ON k_asset_source (engagement_id);
CREATE INDEX k_asset_source_ix5 ON k_asset_source (observation_id);
CREATE INDEX k_asset_relation_ix1 ON k_asset_relation (client_id);
CREATE INDEX k_asset_relation_ix2 ON k_asset_relation (to_asset_id);
CREATE INDEX k_relation_source_ix1 ON k_relation_source (client_id);
CREATE INDEX k_relation_source_ix2 ON k_relation_source (engagement_id);
CREATE INDEX k_relation_source_ix3 ON k_relation_source (observation_id);
CREATE INDEX k_finding_ix1 ON k_finding (client_id, asset_id, definition_key, location_key);
CREATE INDEX k_finding_ix2 ON k_finding (client_id, verdict, priority, id);
CREATE INDEX k_finding_ix3 ON k_finding (asset_id);
CREATE INDEX k_finding_ix4 ON k_finding (service_id);
CREATE INDEX k_occurrence_ix1 ON k_occurrence (engagement_id, observed_at DESC, id);
CREATE INDEX k_occurrence_ix2 ON k_occurrence (finding_id, observed_at DESC, id);
CREATE INDEX k_occurrence_ix3 ON k_occurrence (client_id);
CREATE INDEX k_occurrence_ix4 ON k_occurrence (batch_id);
CREATE INDEX k_field_source_ix1 ON k_field_source (occurrence_id, field, id);
CREATE INDEX k_field_source_ix2 ON k_field_source (engagement_id);
CREATE INDEX k_field_source_ix3 ON k_field_source (batch_id);
CREATE INDEX k_field_source_ix4 ON k_field_source (observation_id);
CREATE UNIQUE INDEX k_match_decision_ux1 ON k_match_decision (previous_id) WHERE action = 'undo';
CREATE INDEX k_match_decision_ix2 ON k_match_decision (client_id);
CREATE INDEX k_match_decision_ix3 ON k_match_decision (left_finding_id);
CREATE INDEX k_match_decision_ix4 ON k_match_decision (right_finding_id);
CREATE INDEX k_match_decision_ix5 ON k_match_decision (previous_id);
CREATE INDEX k_match_decision_ix6 ON k_match_decision (actor_context_id);
CREATE INDEX k_finding_decision_ix1 ON k_finding_decision (client_id);
CREATE INDEX k_finding_decision_ix2 ON k_finding_decision (occurrence_id);
CREATE INDEX k_finding_decision_ix3 ON k_finding_decision (authority_id);
CREATE INDEX k_batch_comparison_ix1 ON k_batch_comparison (client_id);
CREATE INDEX k_batch_comparison_ix2 ON k_batch_comparison (baseline_id);
CREATE INDEX k_batch_comparison_ix3 ON k_batch_comparison (candidate_id);
CREATE INDEX k_batch_comparison_ix4 ON k_batch_comparison (authority_id);
CREATE UNIQUE INDEX k_dictionary_version_ux1 ON k_dictionary_version (state) WHERE state IN ('draft','published');
CREATE INDEX k_dictionary_version_ix2 ON k_dictionary_version (author_id);
CREATE INDEX k_dictionary_entry_ix1 ON k_dictionary_entry (alias_of_id);
CREATE INDEX k_dictionary_proposal_ix1 ON k_dictionary_proposal (proposer_id);
CREATE INDEX k_dictionary_proposal_ix2 ON k_dictionary_proposal (entry_id);
CREATE INDEX k_dictionary_proposal_ix3 ON k_dictionary_proposal (reviewer_id);
CREATE INDEX k_knowledge_batch_ix1 ON k_knowledge_batch (source, created_at DESC, id);
CREATE INDEX k_knowledge_batch_ix2 ON k_knowledge_batch (imported_by_id);
CREATE INDEX k_knowledge_batch_ix3 ON k_knowledge_batch (applied_by_id);
CREATE INDEX k_reference_revision_ix1 ON k_reference_revision (batch_id);
CREATE INDEX k_reference_revision_ix2 ON k_reference_revision (previous_id);
CREATE INDEX k_enrichment_ix1 ON k_enrichment (finding_id, created_at DESC, id);
CREATE INDEX k_enrichment_ix2 ON k_enrichment (revision_id);
CREATE INDEX k_enrichment_ix3 ON k_enrichment (authority_id);
CREATE INDEX k_enrichment_ix4 ON k_enrichment (client_id);
CREATE INDEX k_deadline_policy_ix1 ON k_deadline_policy (approved_by_id);
CREATE UNIQUE INDEX k_followup_cycle_ux1 ON k_followup_cycle (finding_id, scope_key) WHERE closed_at IS NULL;
CREATE INDEX k_followup_cycle_ix2 ON k_followup_cycle (current_due, id) WHERE closed_at IS NULL;
CREATE INDEX k_followup_cycle_ix3 ON k_followup_cycle (client_id);
CREATE INDEX k_followup_cycle_ix4 ON k_followup_cycle (founding_occurrence_id);
CREATE INDEX k_followup_cycle_ix5 ON k_followup_cycle (policy_id);
CREATE INDEX k_followup_assignment_ix1 ON k_followup_assignment (account_id, ends_at, cycle_id);
CREATE INDEX k_followup_assignment_ix2 ON k_followup_assignment (cycle_id);
CREATE INDEX k_followup_assignment_ix3 ON k_followup_assignment (client_id);
CREATE INDEX k_followup_assignment_ix4 ON k_followup_assignment (assigned_by_id);
CREATE INDEX k_due_change_ix1 ON k_due_change (client_id);
CREATE INDEX k_due_change_ix2 ON k_due_change (authority_id);
CREATE INDEX k_risk_acceptance_ix1 ON k_risk_acceptance (ends_at, id) WHERE state = 'accepted';
CREATE INDEX k_risk_acceptance_ix2 ON k_risk_acceptance (cycle_id);
CREATE INDEX k_risk_acceptance_ix3 ON k_risk_acceptance (client_id);
CREATE INDEX k_risk_acceptance_ix4 ON k_risk_acceptance (finding_id);
CREATE INDEX k_risk_acceptance_ix5 ON k_risk_acceptance (requester_id);
CREATE INDEX k_risk_acceptance_ix6 ON k_risk_acceptance (approver_id);
CREATE INDEX k_risk_acceptance_ix7 ON k_risk_acceptance (authority_id);
CREATE UNIQUE INDEX k_verification_ux1 ON k_verification (cycle_id) WHERE outcome = 'verified';
CREATE INDEX k_verification_ix2 ON k_verification (cycle_id);
CREATE INDEX k_verification_ix3 ON k_verification (client_id);
CREATE INDEX k_verification_ix4 ON k_verification (finding_id);
CREATE INDEX k_verification_ix5 ON k_verification (engagement_id);
CREATE INDEX k_verification_ix6 ON k_verification (receipt_id);
CREATE INDEX k_verification_ix7 ON k_verification (occurrence_id);
CREATE INDEX k_verification_ix8 ON k_verification (submitted_by_id);
CREATE INDEX k_verification_ix9 ON k_verification (reviewer_id);
CREATE INDEX k_verification_ix10 ON k_verification (authority_id);
CREATE UNIQUE INDEX k_return_decision_ux1 ON k_return_decision (closed_cycle_id, new_occurrence_id) WHERE accepted;
CREATE INDEX k_return_decision_ix2 ON k_return_decision (client_id);
CREATE INDEX k_return_decision_ix3 ON k_return_decision (finding_id);
CREATE INDEX k_return_decision_ix4 ON k_return_decision (closed_cycle_id);
CREATE INDEX k_return_decision_ix5 ON k_return_decision (new_occurrence_id);
CREATE INDEX k_return_decision_ix6 ON k_return_decision (authority_id);
CREATE INDEX k_working_draft_ix1 ON k_working_draft (editor_id);
CREATE INDEX k_draft_version_ix1 ON k_draft_version (submitted_at, id);
CREATE INDEX k_draft_version_ix2 ON k_draft_version (submitted_by_id);
CREATE INDEX k_draft_version_ix3 ON k_draft_version (authority_id);
CREATE INDEX k_draft_version_ix4 ON k_draft_version (previous_id);
CREATE INDEX k_snapshot_ix1 ON k_snapshot (engagement_id);
CREATE INDEX k_snapshot_item_ix1 ON k_snapshot_item (engagement_id);
CREATE INDEX k_snapshot_item_ix2 ON k_snapshot_item (occurrence_id);
CREATE INDEX k_review_decision_ix1 ON k_review_decision (engagement_id);
CREATE INDEX k_review_decision_ix2 ON k_review_decision (snapshot_id);
CREATE INDEX k_review_decision_ix3 ON k_review_decision (reviewer_id);
CREATE INDEX k_review_decision_ix4 ON k_review_decision (authority_id);
CREATE INDEX k_review_note_ix1 ON k_review_note (decision_id);
CREATE INDEX k_review_note_ix2 ON k_review_note (snapshot_id);
CREATE INDEX k_review_note_ix3 ON k_review_note (item_id);
CREATE UNIQUE INDEX k_suggestion_request_ux1 ON k_suggestion_request (decision_id) WHERE state IN ('queued','working','succeeded');
CREATE INDEX k_suggestion_request_ix2 ON k_suggestion_request (decision_id);
CREATE INDEX k_suggestion_request_ix3 ON k_suggestion_request (engagement_id);
CREATE INDEX k_suggestion_request_ix4 ON k_suggestion_request (snapshot_id);
CREATE INDEX k_suggestion_request_ix5 ON k_suggestion_request (authority_id);
CREATE INDEX k_suggestion_item_ix1 ON k_suggestion_item (snapshot_id);
CREATE INDEX k_suggestion_item_ix2 ON k_suggestion_item (item_id);
CREATE INDEX k_suggestion_item_ix3 ON k_suggestion_item (reviewer_id);
CREATE INDEX k_recommendation_ix1 ON k_recommendation (decision_id);
CREATE INDEX k_recommendation_ix2 ON k_recommendation (engagement_id);
CREATE INDEX k_recommendation_ix3 ON k_recommendation (snapshot_id);
CREATE INDEX k_recommendation_ix4 ON k_recommendation (item_id);
CREATE INDEX k_recommendation_ix5 ON k_recommendation (author_id);
CREATE INDEX k_report_ix1 ON k_report (engagement_id);
CREATE INDEX k_report_ix2 ON k_report (editor_id);
CREATE UNIQUE INDEX k_report_version_ux1 ON k_report_version (report_id) WHERE replaced_at IS NULL;
CREATE INDEX k_report_version_ix2 ON k_report_version (engagement_id);
CREATE INDEX k_report_version_ix3 ON k_report_version (decision_id);
CREATE INDEX k_report_version_ix4 ON k_report_version (issued_by_id);
CREATE INDEX k_report_version_ix5 ON k_report_version (authority_id);
CREATE UNIQUE INDEX k_report_correction_ux1 ON k_report_correction (previous_id) WHERE state IN ('pending','applied');
CREATE INDEX k_report_correction_ix2 ON k_report_correction (report_id);
CREATE INDEX k_report_correction_ix3 ON k_report_correction (previous_id);
CREATE INDEX k_report_correction_ix4 ON k_report_correction (requested_by_id);
CREATE INDEX k_delivery_ix1 ON k_delivery (client_id);
CREATE INDEX k_delivery_ix2 ON k_delivery (engagement_id);
CREATE INDEX k_delivery_ix3 ON k_delivery (authority_id);
CREATE INDEX k_delivery_ix4 ON k_delivery (authorization_id);
CREATE UNIQUE INDEX k_component_ux1 ON k_component (kind) WHERE kind = 'local_model' AND active;
CREATE INDEX k_health_measurement_ix1 ON k_health_measurement (component_id, measured_at DESC, id);
CREATE INDEX k_health_measurement_ix2 ON k_health_measurement (measured_at);
CREATE INDEX k_audit_event_ix1 ON k_audit_event (actor_id, occurred_at DESC, id);
CREATE INDEX k_audit_event_ix2 ON k_audit_event (object_type, object_ref, occurred_at DESC);
CREATE INDEX k_audit_event_ix3 ON k_audit_event (request_ref);
CREATE INDEX k_audit_event_ix4 ON k_audit_event (context_id);
CREATE INDEX k_audit_event_ix5 ON k_audit_event (job_id);
CREATE UNIQUE INDEX k_alert_ux1 ON k_alert (cause_key) WHERE resolved_at IS NULL;
CREATE INDEX k_alert_ix2 ON k_alert (component_id);
CREATE INDEX k_alert_ix3 ON k_alert (acknowledged_by_id);
CREATE INDEX k_notification_ix1 ON k_notification (recipient_id, created_at DESC, id) WHERE read_at IS NULL;
CREATE INDEX k_notification_ix2 ON k_notification (alert_id);
CREATE INDEX k_notification_ix3 ON k_notification (read_at, id) WHERE read_at IS NOT NULL AND alert_id IS NULL;
CREATE INDEX k_backup_schedule_ix1 ON k_backup_schedule (next_run_at) WHERE enabled;
CREATE INDEX k_backup_schedule_ix2 ON k_backup_schedule (manager_id);
CREATE INDEX k_backup_attempt_ix1 ON k_backup_attempt (schedule_id);
CREATE INDEX k_backup_attempt_ix2 ON k_backup_attempt (manager_id);
CREATE INDEX k_backup_bundle_ix1 ON k_backup_bundle (verified_at DESC) WHERE removed_at IS NULL;
CREATE INDEX k_backup_bundle_ix2 ON k_backup_bundle (verified_by_id);
CREATE INDEX k_restore_attempt_ix1 ON k_restore_attempt (bundle_id);
CREATE INDEX k_restore_attempt_ix2 ON k_restore_attempt (manager_id);
CREATE INDEX k_restore_check_ix1 ON k_restore_check (restore_id, outcome, id);
CREATE INDEX k_restore_check_ix2 ON k_restore_check (reviewer_id);

CREATE FUNCTION k_guard_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Append-only relation %', TG_TABLE_NAME USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER k_scope_version_fixed BEFORE UPDATE OR DELETE ON k_scope_version FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_decision_context_fixed BEFORE UPDATE OR DELETE ON k_decision_context FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_workflow_decision_fixed BEFORE UPDATE OR DELETE ON k_workflow_decision FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_effect_fixed BEFORE UPDATE OR DELETE ON k_effect FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_receipt_fixed BEFORE UPDATE OR DELETE ON k_receipt FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_integrity_check_fixed BEFORE UPDATE OR DELETE ON k_integrity_check FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_operation_input_fixed BEFORE UPDATE OR DELETE ON k_operation_input FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_application_decision_fixed BEFORE UPDATE OR DELETE ON k_application_decision FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_observation_fixed BEFORE UPDATE OR DELETE ON k_observation FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_reading_issue_fixed BEFORE UPDATE OR DELETE ON k_reading_issue FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_asset_source_fixed BEFORE UPDATE OR DELETE ON k_asset_source FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_relation_source_fixed BEFORE UPDATE OR DELETE ON k_relation_source FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_occurrence_fixed BEFORE UPDATE OR DELETE ON k_occurrence FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_field_source_fixed BEFORE UPDATE OR DELETE ON k_field_source FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_match_decision_fixed BEFORE UPDATE OR DELETE ON k_match_decision FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_finding_decision_fixed BEFORE UPDATE OR DELETE ON k_finding_decision FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_batch_comparison_fixed BEFORE UPDATE OR DELETE ON k_batch_comparison FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_knowledge_row_fixed BEFORE UPDATE OR DELETE ON k_knowledge_row FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_reference_revision_fixed BEFORE UPDATE OR DELETE ON k_reference_revision FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_enrichment_fixed BEFORE UPDATE OR DELETE ON k_enrichment FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_deadline_policy_fixed BEFORE UPDATE OR DELETE ON k_deadline_policy FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_due_change_fixed BEFORE UPDATE OR DELETE ON k_due_change FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_return_decision_fixed BEFORE UPDATE OR DELETE ON k_return_decision FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_draft_version_fixed BEFORE UPDATE OR DELETE ON k_draft_version FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_snapshot_fixed BEFORE UPDATE OR DELETE ON k_snapshot FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_snapshot_item_fixed BEFORE UPDATE OR DELETE ON k_snapshot_item FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_review_decision_fixed BEFORE UPDATE OR DELETE ON k_review_decision FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_review_note_fixed BEFORE UPDATE OR DELETE ON k_review_note FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_delivery_fixed BEFORE UPDATE OR DELETE ON k_delivery FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_audit_event_fixed BEFORE UPDATE OR DELETE ON k_audit_event FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_manifest_item_fixed BEFORE UPDATE OR DELETE ON k_manifest_item FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_restore_check_fixed BEFORE UPDATE OR DELETE ON k_restore_check FOR EACH ROW EXECUTE FUNCTION k_guard_history();

-- Nullable keys use MATCH SIMPLE. Lock the immutable membership of both parents
-- to cover the independent branch even when a compound key contains NULL.
CREATE FUNCTION k_guard_reading() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM k_job
                   WHERE id = NEW.job_id AND operation_id IS NOT DISTINCT FROM NEW.operation_id
                   FOR SHARE)
       OR NOT EXISTS (SELECT 1 FROM k_reading_context
                      WHERE id = NEW.context_id AND input_id IS NOT DISTINCT FROM NEW.input_id
                      FOR SHARE) THEN
        RAISE EXCEPTION 'Reading context or job does not match its input' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_reading_branch BEFORE INSERT OR UPDATE ON k_reading
FOR EACH ROW EXECUTE FUNCTION k_guard_reading();

CREATE FUNCTION k_guard_identity() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    field_name text;
BEGIN
    FOREACH field_name IN ARRAY TG_ARGV LOOP
        IF (to_jsonb(NEW) -> field_name) IS DISTINCT FROM (to_jsonb(OLD) -> field_name) THEN
            RAISE EXCEPTION 'Fixed identity %.%', TG_TABLE_NAME, field_name USING ERRCODE = '23514';
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_context_identity BEFORE UPDATE ON k_reading_context
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('receipt_id','input_id','import_ref','engagement_id');
CREATE TRIGGER k_job_identity BEFORE UPDATE ON k_job
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('engagement_id','operation_id','attempt_id','owner_type','owner_ref','effect_key');
CREATE TRIGGER k_reading_identity BEFORE UPDATE ON k_reading
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('context_id','job_id','input_id','operation_id','receipt_id','profile_version_id','reader_release');
CREATE TRIGGER k_cycle_identity BEFORE UPDATE ON k_followup_cycle
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('finding_id','scope_key','founding_occurrence_id','number','original_due','starts_at','manual_reason','policy_id');
CREATE TRIGGER k_auth_identity BEFORE UPDATE ON k_authorization
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('client_id','contract_ref','revision','grantor','purpose','scope','recipient_ref','starts_at','ends_at','recorded_by_id');
CREATE TRIGGER k_assignment_identity BEFORE UPDATE ON k_assignment
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('engagement_id','account_id','role','starts_at','assigned_by_id');
CREATE TRIGGER k_followup_identity BEFORE UPDATE ON k_followup_assignment
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('cycle_id','account_id','role','starts_at','permissions','assigned_by_id');

-- The write and its effect receipt belong in ONE database transaction.
CREATE FUNCTION k_guard_effect() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
DECLARE
    j k_job%ROWTYPE;
    l k_job_lease%ROWTYPE;
    stamp timestamptz;
BEGIN
    SELECT * INTO STRICT j FROM k_job WHERE id = NEW.job_id FOR UPDATE;
    SELECT * INTO STRICT l FROM k_job_lease WHERE id = NEW.lease_id FOR UPDATE;
    stamp := clock_timestamp();
    IF j.state <> 'leased' OR l.job_id <> j.id OR l.generation <> j.lease_generation
       OR l.worker_ref IS DISTINCT FROM j.worker_ref OR l.released_at IS NOT NULL
       OR l.starts_at > stamp OR least(l.expires_at, j.lease_until) <= stamp THEN
        RAISE EXCEPTION 'Invalid or expired lease' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_effect_fence BEFORE INSERT ON k_effect
FOR EACH ROW EXECUTE FUNCTION k_guard_effect();

-- Draft and immutable snapshot are written together, in FK order.
CREATE FUNCTION k_require_snapshot() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM k_snapshot WHERE draft_id = NEW.id) THEN
        RAISE EXCEPTION 'Missing submission snapshot' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER k_draft_snapshot AFTER INSERT ON k_draft_version
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION k_require_snapshot();

CREATE FUNCTION k_guard_suggestion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.state NOT IN ('queued','working') OR TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Request history is final' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_suggestion_terminal BEFORE UPDATE OR DELETE ON k_suggestion_request
FOR EACH ROW EXECUTE FUNCTION k_guard_suggestion();
CREATE TRIGGER k_request_identity BEFORE UPDATE ON k_suggestion_request
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('job_id','decision_id','snapshot_id','authority_id','model_release','context_digest');

CREATE FUNCTION k_guard_report() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.replaced_at IS NOT NULL OR NEW.replaced_at IS NULL
       OR (to_jsonb(OLD) - ARRAY['body','storage_key','replaced_at','version'])
          IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['body','storage_key','replaced_at','version']) THEN
        RAISE EXCEPTION 'Published reports permit supersession only' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_report_sealed BEFORE UPDATE OR DELETE ON k_report_version
FOR EACH ROW EXECUTE FUNCTION k_guard_report();

CREATE FUNCTION k_require_correction() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM k_report_correction c
        JOIN k_report_version v ON v.id = c.replacement_id
        WHERE c.previous_id = NEW.id AND c.state = 'applied'
              AND v.revision = NEW.revision + 1
    ) THEN
        RAISE EXCEPTION 'Missing correction record and successor' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER k_report_successor AFTER UPDATE ON k_report_version
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION k_require_correction();

-- The version is compared by the service. Direct updates must increment it too.
CREATE FUNCTION k_guard_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.version <> OLD.version + 1 OR NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'Expected a single version increment on %', TG_TABLE_NAME USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
DO $$
DECLARE
    rel record;
BEGIN
    FOR rel IN SELECT table_name FROM information_schema.columns
               WHERE table_schema = 'kashif_spec' AND column_name = 'version'
    LOOP
        EXECUTE format('CREATE TRIGGER k_version_step BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION k_guard_version()', rel.table_name);
    END LOOP;
END;
$$;

CREATE FUNCTION k_guard_applied_reading() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
BEGIN
    IF NEW.current_reading_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM k_application_decision d
        JOIN k_reading r ON r.id = d.selected_id
        WHERE d.context_id = NEW.id AND d.revision = NEW.version
          AND d.previous_id IS NOT DISTINCT FROM OLD.current_reading_id
          AND d.selected_id = NEW.current_reading_id AND r.state IN ('complete','partial')
    ) THEN
        RAISE EXCEPTION 'Missing application decision or unreadable result' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE FUNCTION k_initial_context() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.current_reading_id IS NOT NULL OR NEW.version <> 1 THEN
        RAISE EXCEPTION 'Create an empty reading context first' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_reading_initial BEFORE INSERT ON k_reading_context
FOR EACH ROW EXECUTE FUNCTION k_initial_context();
CREATE CONSTRAINT TRIGGER k_applied_reading AFTER UPDATE ON k_reading_context
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
WHEN (OLD.current_reading_id IS DISTINCT FROM NEW.current_reading_id)
EXECUTE FUNCTION k_guard_applied_reading();

-- DB03. Immutable identities and one-way transitions, including writes outside the ORM.
CREATE TRIGGER k_request_payload BEFORE UPDATE ON k_request_record
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('actor_id','period_key','action','request_key','body_digest');
CREATE TRIGGER k_request_final BEFORE UPDATE ON k_request_record
FOR EACH ROW WHEN (OLD.state <> 'pending') EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_lease_identity BEFORE UPDATE ON k_job_lease
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('job_id','generation','worker_ref','starts_at');
CREATE TRIGGER k_correction_identity BEFORE UPDATE ON k_report_correction
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('report_id','previous_id','requested_by_id','reason');
CREATE TRIGGER k_risk_identity BEFORE UPDATE ON k_risk_acceptance
FOR EACH ROW EXECUTE FUNCTION k_guard_identity('cycle_id','client_id','finding_id','scope_key','requester_id','starts_at','ends_at','reason');

-- A closed interval can be replaced by a new grant, never lengthened in place.
CREATE FUNCTION k_guard_period_end() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.ends_at IS NOT NULL AND (NEW.ends_at IS NULL OR NEW.ends_at > OLD.ends_at
        OR (OLD.ends_at <= clock_timestamp() AND NEW.ends_at <> OLD.ends_at)) THEN
        RAISE EXCEPTION 'Do not reopen an assignment' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_assignment_period BEFORE UPDATE ON k_assignment
FOR EACH ROW EXECUTE FUNCTION k_guard_period_end();
CREATE TRIGGER k_followup_period BEFORE UPDATE ON k_followup_assignment
FOR EACH ROW EXECUTE FUNCTION k_guard_period_end();
CREATE TRIGGER k_authorization_revoked BEFORE UPDATE ON k_authorization
FOR EACH ROW WHEN (OLD.revoked_at IS NOT NULL) EXECUTE FUNCTION k_guard_history();

-- Keep decisions that underpin other records. Never authorize with a mutable copy.
CREATE TRIGGER k_correction_final BEFORE UPDATE ON k_report_correction
FOR EACH ROW WHEN (OLD.state <> 'pending') EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_correction_trace BEFORE DELETE ON k_report_correction
FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_risk_final BEFORE UPDATE ON k_risk_acceptance
FOR EACH ROW WHEN (OLD.state IN ('rejected','revoked')) EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_risk_trace BEFORE DELETE ON k_risk_acceptance
FOR EACH ROW EXECUTE FUNCTION k_guard_history();
CREATE FUNCTION k_guard_risk_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.state = 'accepted' AND (NEW.state <> 'revoked'
        OR NEW.approver_id IS DISTINCT FROM OLD.approver_id
        OR NEW.authority_id IS DISTINCT FROM OLD.authority_id
        OR NEW.decided_at IS DISTINCT FROM OLD.decided_at
        OR NEW.proof_ref IS DISTINCT FROM OLD.proof_ref) THEN
        RAISE EXCEPTION 'Revoke the acceptance or create another request' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_risk_transition BEFORE UPDATE ON k_risk_acceptance
FOR EACH ROW EXECUTE FUNCTION k_guard_risk_transition();

CREATE FUNCTION k_guard_job_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.last_seq < OLD.last_seq OR NEW.lease_generation < OLD.lease_generation
        OR (NEW.state = 'leased' AND NEW.lease_generation = OLD.lease_generation
            AND (OLD.state <> 'leased' OR NEW.worker_ref IS DISTINCT FROM OLD.worker_ref
                 OR OLD.lease_until <= clock_timestamp() OR NEW.lease_until < OLD.lease_until)) THEN
        RAISE EXCEPTION 'Stale worker generation, renewal or event cursor' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_job_progress BEFORE UPDATE ON k_job
FOR EACH ROW EXECUTE FUNCTION k_guard_job_progress();
CREATE TRIGGER k_closed_lease BEFORE UPDATE ON k_job_lease
FOR EACH ROW WHEN (OLD.released_at IS NOT NULL) EXECUTE FUNCTION k_guard_history();
CREATE TRIGGER k_lease_expiry BEFORE UPDATE ON k_job_lease
FOR EACH ROW WHEN (NEW.expires_at <> OLD.expires_at AND
    (OLD.expires_at <= clock_timestamp() OR NEW.expires_at < OLD.expires_at))
EXECUTE FUNCTION k_guard_history();

-- Once published, change availability only. A new definition needs a new revision.
CREATE FUNCTION k_guard_publication() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.state = 'draft' THEN
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
    END IF;
    IF TG_OP = 'DELETE' OR NEW.state = 'draft' OR OLD.state = 'revoked'
       OR (OLD.state = 'retired' AND NEW.state <> 'revoked')
       OR (to_jsonb(OLD) - ARRAY['state','version','reason'])
          IS DISTINCT FROM (to_jsonb(NEW) - ARRAY['state','version','reason']) THEN
        RAISE EXCEPTION 'Published version is sealed' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_profile_publication BEFORE UPDATE OR DELETE ON k_profile_version
FOR EACH ROW EXECUTE FUNCTION k_guard_publication();
CREATE TRIGGER k_dictionary_publication BEFORE UPDATE OR DELETE ON k_dictionary_version
FOR EACH ROW EXECUTE FUNCTION k_guard_publication();

CREATE FUNCTION k_guard_dictionary_entry() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
DECLARE
    parent_id uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN parent_id := OLD.dictionary_version_id;
    ELSE parent_id := NEW.dictionary_version_id; END IF;
    IF (TG_OP = 'UPDATE' AND NEW.dictionary_version_id <> OLD.dictionary_version_id)
       OR NOT EXISTS (SELECT 1 FROM k_dictionary_version
                      WHERE id = parent_id AND state = 'draft' FOR SHARE) THEN
        RAISE EXCEPTION 'Edit entries only in the source draft' USING ERRCODE = '23514';
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_dictionary_edit BEFORE INSERT OR UPDATE OR DELETE ON k_dictionary_entry
FOR EACH ROW EXECUTE FUNCTION k_guard_dictionary_entry();

CREATE TRIGGER k_reading_final BEFORE UPDATE OR DELETE ON k_reading
FOR EACH ROW WHEN (OLD.state <> 'running') EXECUTE FUNCTION k_guard_history();

-- The previous DB01 deferred trigger checks pointer -> decision. Check the inverse too.
CREATE FUNCTION k_require_pointer() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM k_reading r JOIN k_profile_version p ON p.id = r.profile_version_id
                   WHERE r.id = NEW.selected_id AND p.state <> 'revoked' FOR SHARE OF p) THEN
        RAISE EXCEPTION 'Reader trust withdrawn' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM k_reading_context
                   WHERE id = NEW.context_id AND version = NEW.revision
                     AND current_reading_id = NEW.selected_id FOR SHARE) THEN
        RAISE EXCEPTION 'Decision must be paired with its context update' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER k_decision_pointer AFTER INSERT ON k_application_decision
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION k_require_pointer();
CREATE TRIGGER k_context_step BEFORE UPDATE ON k_reading_context
FOR EACH ROW WHEN (OLD.current_reading_id IS NOT DISTINCT FROM NEW.current_reading_id)
EXECUTE FUNCTION k_guard_history();

-- Supersession requires a forward chain. A historic delivery stays valid as history only.
CREATE FUNCTION k_require_predecessor() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
BEGIN
    IF NEW.replaced_at IS NOT NULL OR (NEW.revision > 1 AND NOT EXISTS (
        SELECT 1 FROM k_report_correction c JOIN k_report_version p ON p.id = c.previous_id
        WHERE c.replacement_id = NEW.id AND c.state = 'applied' AND p.replaced_at IS NOT NULL
          AND p.revision + 1 = NEW.revision
    )) THEN
        RAISE EXCEPTION 'Expected a current edition with its correction history' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER k_report_predecessor AFTER INSERT ON k_report_version
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION k_require_predecessor();

CREATE FUNCTION k_guard_correction() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
BEGIN
    IF NEW.state = 'applied' AND NOT EXISTS (
        SELECT 1 FROM k_report_version p, k_report_version r
        WHERE p.id = NEW.previous_id AND r.id = NEW.replacement_id
          AND p.replaced_at IS NOT NULL AND p.revision + 1 = r.revision
    ) THEN
        RAISE EXCEPTION 'Invalid correction direction' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER k_correction_chain AFTER INSERT OR UPDATE ON k_report_correction
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION k_guard_correction();

CREATE FUNCTION k_guard_delivery() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, kashif_spec AS $$
BEGIN
    -- Same lock order for simultaneous withdrawal and replacement. The service still
    -- checks the active user, current time, scope, file bytes and download permission.
    IF NOT EXISTS (SELECT 1 FROM k_request_record q JOIN k_decision_context c ON c.actor_id = q.actor_id
                   WHERE q.id = NEW.request_id AND c.id = NEW.authority_id)
       OR NOT EXISTS (SELECT 1 FROM k_authorization
                   WHERE id = NEW.authorization_id AND revoked_at IS NULL
                     AND NEW.received_at >= starts_at AND NEW.received_at < ends_at FOR SHARE)
       OR NOT EXISTS (SELECT 1 FROM k_report_version
                      WHERE id = NEW.report_version_id AND replaced_at IS NULL FOR SHARE) THEN
        RAISE EXCEPTION 'Delivery authorization or report is no longer valid' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER k_delivery_current BEFORE INSERT ON k_delivery
FOR EACH ROW EXECUTE FUNCTION k_guard_delivery();

COMMIT;
