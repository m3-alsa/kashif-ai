import {findings as sampleFindings, levels} from '../src/features/shell/sample';
// Isolated visual sample adapted from the supplied SecOps prototype. No session or service client.
import {createRoot} from 'react-dom/client';
import {KashifLogo} from '../src/Brand';
import './sample.css';
import React, { useState, useMemo, useEffect } from 'react';
import {
  LayoutDashboard,
  ShieldAlert,
  FileCode2,
  Workflow,
  Plug,
  Briefcase,
  Bookmark,
  Eye,
  Bell,
  Search,
  Sun,
  Moon,
  Globe,
  ChevronRight,
  ChevronLeft,
  RefreshCw,
  Plus,
  Download,
  Filter,
  ArrowUpRight,
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Info,
  Clock,
  Copy,
  Check,
  Save,
  Trash2,
  ArrowUp,
  ArrowDown,
  GitBranch,
  Lock,
  Activity,
  Terminal,
  Menu,
  X,
  Layers,
  Pin,
  Users,
  Cpu,
  ExternalLink,
  Columns,
  History,
  RotateCcw,
  Sparkles,
  FileJson,
  Code2,
  Server,
  Radar,
  Sliders,
  Box,
  FileText,
  Play,
  Square,
  ShieldCheck,
  HeartPulse,
  Printer,
  Gauge,
  Crosshair,
  Radio
} from 'lucide-react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  Tooltip,
  XAxis,
  YAxis,
  CartesianGrid
} from 'recharts';

// ============================================================================
// 1. TRANSLATIONS & LOCALIZATION DICTIONARY (EN / AR)
// ============================================================================
const I18N = {
  en: {
    brandSub: 'Network Security Assessment',
    workspace: 'Workspace',
    operationsGroup: 'Active Scanning & Ops',
    systemGroup: 'Governance & Engines',
    navDashboard: 'Dashboard',
    navFindings: 'Findings',
    navEvidence: 'Evidence Record',
    navReports: 'Report Studio',
    navScanLaunch: 'Launch Scan',
    navOperations: 'Operations Monitor',
    navComposer: 'Task Composer',
    navProfiles: 'Profile Editor (Zenmap)',
    navEngines: 'Engines & Templates',
    navReaders: 'Output Readers',
    quickViews: 'Quick Views',
    bookmarked: 'Bookmarked',
    inReview: 'In review',
    apiConnected: 'Offline sample',
    live: 'Live',
    sampleData: 'Sample workspace',
    roleAnalyst: 'Analyst',
    roleManager: 'Manager',
    roleReviewer: 'Reviewer',
    searchPlaceholder: 'Search findings, tasks, IPs, readers... (/)',
    analystTitle: 'Analyst Workspace',
    analystSub: 'Launch assessment pipelines, review evidence, and triage active findings.',
    managerTitle: 'Manager Overview',
    managerSub: 'Oversee client engagements, authorizations, component health, and team velocity.',
    reviewerTitle: 'Reviewer Workspace',
    reviewerSub: 'Inspect forensic evidence, validate findings, and approve assessment sign-offs.',
    refresh: 'Sync now',
    allTasks: 'All tasks',
    drafts: 'Drafts',
    inProgress: 'In progress',
    completed: 'Completed',
    partialFailed: 'Partial / Needs attention',
    myEngagements: 'Active Engagements',
    recentTasks: 'Recent Tasks & Activity',
    newTask: 'New task',
    openWorkspace: 'Open workspace',
    manageClients: 'Manage clients',
    telemetryTitle: 'Findings & Scan Velocity (7 Days)',
    adminStrip: 'Platform Administration',
    exportCsv: 'Export CSV',
    findingsTitle: 'Security Findings',
    evidenceTitle: 'Evidence Record',
    backToFindings: 'Back to Findings',
    openNewTab: 'Open standalone',
    analystNote: 'Analyst Forensic Note',
    notePlaceholder: 'Document verification steps, false-positive analysis, or remediation context...',
    saveNote: 'Save note',
    unsavedTitle: 'Leave with unsaved changes?',
    unsavedBody: 'You have modified the forensic analyst note. Save your draft before navigating away, discard your edits, or stay here to continue writing.',
    stayHere: 'Stay here',
    discard: 'Discard',
    saveAndLeave: 'Save & leave',
    opsTitle: 'Operations Workspace',
    opsSub: 'Real-time execution telemetry with side-by-side pinned run inspection.',
    composerTitle: 'Task Composer',
    composerSub: 'Visual assessment pipeline builder with contract-verified reader options.',
    readersTitle: 'Tool Integrations & Readers',
    readersSub: 'Manage schema contracts, revision diffs, and live synthetic parser previews.',
    pinnedInspector: 'Pinned Side-by-Side Comparison',
    saveDraft: 'Save draft',
    publishRevision: 'Publish revision',
    resetPublished: 'Reset to published',
    compatibleSettings: 'Settings match local contract v1',
    syntheticPreview: 'Live Synthetic Preview',
    scanLaunchTitle: 'Active Scan Launcher',
    scanLaunchSub: 'Launch container-sandboxed scans using Manager-approved profiles & RFC1918 Scope Guard.',
    profilesTitle: 'Scan Profile Studio (Zenmap-Style)',
    profilesSub: 'Manager-exclusive profile builder generating allowlisted shell=False execution specs.',
    enginesTitle: 'Engines Health & Template Governance',
    enginesSub: 'Control ephemeral Docker runners, verify isolation health, and govern Nuclei template packs.',
    reportsTitle: 'Assessment Report Studio',
    reportsSub: 'Compile live executive, technical, and audit reports directly from deduplicated findings.'
  },
  ar: {
    brandSub: 'منصة تقييم أمن الشبكات',
    workspace: 'مساحة العمل',
    operationsGroup: 'الفحص النشط والعمليات',
    systemGroup: 'الحوكمة والمحركات',
    navDashboard: 'لوحة القيادة',
    navFindings: 'النتائج الأمنية',
    navEvidence: 'سجل الأدلة',
    navReports: 'منشئ التقارير',
    navScanLaunch: 'إطلاق فحص جديد',
    navOperations: 'مراقبة العمليات',
    navComposer: 'مصمم المهام',
    navProfiles: 'محرر البروفايلات (Zenmap)',
    navEngines: 'المحركات والقوالب',
    navReaders: 'قوالب قراءة المخرجات',
    quickViews: 'وصول سريع',
    bookmarked: 'المحفوظات',
    inReview: 'قيد المراجعة',
    apiConnected: 'عرض تجريبي دون اتصال',
    live: 'مباشر',
    sampleData: 'بيئة تجريبية',
    roleAnalyst: 'محلل أمني',
    roleManager: 'مدير النظام',
    roleReviewer: 'مراجع جودة',
    searchPlaceholder: 'ابحث في الثغرات، المهام، العناوين... (/)',
    analystTitle: 'مساحة عمل المحلل الأمني',
    analystSub: 'إدارة مهام الفحص، تحليل الأدلة الرقمية، ومتابعة نتائج التقييم النشطة.',
    managerTitle: 'النظرة الشاملة للمدير',
    managerSub: 'متابعة العملاء، الصلاحيات، جاهزية المكونات، وأداء فرق التقييم الأمني.',
    reviewerTitle: 'مساحة عمل المراجع',
    reviewerSub: 'فحص الأدلة الجنائية، التحقق من دقة النتائج، واعتماد تقارير التقييم.',
    refresh: 'تحديث الآن',
    allTasks: 'إجمالي المهام',
    drafts: 'المسودات',
    inProgress: 'قيد التنفيذ',
    completed: 'المكتملة',
    partialFailed: 'جزئية / تتطلب انتباه',
    myEngagements: 'المشاريع والتكليفات النشطة',
    recentTasks: 'أحدث المهام والنشاط',
    newTask: 'مهمة جديدة',
    openWorkspace: 'فتح المساحة',
    manageClients: 'إدارة العملاء',
    telemetryTitle: 'معدل اكتشاف النتائج والفحص (آخر 7 أيام)',
    adminStrip: 'إدارة المنصة والمكونات',
    exportCsv: 'تصدير CSV',
    findingsTitle: 'سجل النتائج الأمنية',
    evidenceTitle: 'سجل الدليل الرقمي',
    backToFindings: 'العودة للنتائج',
    openNewTab: 'فتح في نافذة مستقلة',
    analystNote: 'ملاحظات المحلل الفني',
    notePlaceholder: 'أضف ملاحظات التحقق، سياق الخطورة، أو توصيات المعالجة الأولية...',
    saveNote: 'حفظ الملاحظة',
    unsavedTitle: 'المغادرة مع وجود تعديلات غير محفوظة؟',
    unsavedBody: 'لقد قمت بتعديل ملاحظة المحلل دون حفظها. يمكنك حفظ المسودة قبل المغادرة، أو تجاهل التعديلات، أو البقاء لإكمال الكتابة.',
    stayHere: 'البقاء هنا',
    discard: 'تجاهل التعديلات',
    saveAndLeave: 'حفظ ومغادرة',
    opsTitle: 'مساحة مراقبة العمليات',
    opsSub: 'متابعة لحظية لتنفيذ القارئات مع مقارنة جانبية للمخرجات المثبتة.',
    composerTitle: 'مصمم مسارات المهام',
    composerSub: 'بناء تسلسل عمليات الفحص (Nmap & Nuclei) مع ضبط الاعتماديات وخيارات القراءة.',
    readersTitle: 'تكامل الأدوات وقوالب القراءة',
    readersSub: 'إدارة عقود القراءة، مقارنة الإصدارات، والمعاينة الاصطناعية الفورية.',
    pinnedInspector: 'لوحة المقارنة الجانبية المثبتة',
    saveDraft: 'حفظ المسودة',
    publishRevision: 'نشر الإصدار',
    resetPublished: 'إعادة للافتراضي',
    compatibleSettings: 'الإعدادات متوافقة مع العقد المحلي v1',
    syntheticPreview: 'المعاينة الاصطناعية الحية',
    scanLaunchTitle: 'إطلاق فحص شبكي نشط',
    scanLaunchSub: 'تشغيل فحوصات معزولة داخل حاويات باستخدام البروفايلات المعتمدة من المدير وفاحص النطاق RFC1918.',
    profilesTitle: 'محرر بروفايلات الفحص (بأسلوب Zenmap)',
    profilesSub: 'صلاحية حصرية للمدير لتوليد مواصفات تنفيذ آمنة (shell=False) ونشرها للمحللين.',
    enginesTitle: 'صحة المحركات وحوكمة القوالب',
    enginesSub: 'مراقبة حاويات Docker المعزولة وتفعيل أو تعطيل حزم قوالب Nuclei المتاحة للمحللين.',
    reportsTitle: 'استوديو بناء التقارير',
    reportsSub: 'توليد وتصدير تقارير تنفيذية وتقنية مباشرة من النتائج الموحدة وملاحظات المراجع.'
  }
};

// ============================================================================
// 2. REALISTIC SEED DATA (FAITHFUL TO KASHIF AI SCREENSHOTS)
// ============================================================================
const VELOCITY_DATA = [
  { day: 'Dec 17', critical: 1, high: 2, medium: 4, scans: 6 },
  { day: 'Dec 18', critical: 2, high: 3, medium: 5, scans: 9 },
  { day: 'Dec 19', critical: 2, high: 5, medium: 7, scans: 12 },
  { day: 'Dec 20', critical: 3, high: 6, medium: 9, scans: 14 },
  { day: 'Dec 21', critical: 4, high: 8, medium: 12, scans: 18 },
  { day: 'Dec 22', critical: 4, high: 8, medium: 11, scans: 16 },
  { day: 'Dec 23', critical: 4, high: 8, medium: 12, scans: 21 }
];

const SEVERITY_SPARKS = {
  Critical: [{ v: 1 }, { v: 2 }, { v: 1 }, { v: 3 }, { v: 2 }, { v: 4 }, { v: 4 }],
  High: [{ v: 3 }, { v: 4 }, { v: 3 }, { v: 6 }, { v: 5 }, { v: 8 }, { v: 8 }],
  Medium: [{ v: 6 }, { v: 8 }, { v: 7 }, { v: 10 }, { v: 9 }, { v: 11 }, { v: 12 }],
  Low: [{ v: 5 }, { v: 7 }, { v: 9 }, { v: 6 }, { v: 8 }, { v: 7 }, { v: 7 }],
  Info: [{ v: 2 }, { v: 4 }, { v: 3 }, { v: 6 }, { v: 4 }, { v: 5 }, { v: 5 }]
};

// Share all 36 synthetic records with the in-app sample, including severity totals.
const INITIAL_FINDINGS = sampleFindings.map(f => ({
  ...f, evidenceId:f.evidence, asset:f.asset.host, ip:f.asset.ip, lastSeen:f.seen,
  bookmarked:['F-035','F-028','F-014'].includes(f.id), excerptAr:f.note,
}));

function exportFindings(rows) {
  const keys = ['id','title','severity','asset','ip','source','status','lastSeen'];
  const lines = rows.map(item => keys.map(key => '"'+String(item[key]).replaceAll('"','""')+'"').join(','));
  const link = document.createElement('a');
  link.download = 'cedar-sample.csv';
  link.href = URL.createObjectURL(new Blob([[keys.join(','), ...lines].join('\r\n')], {type:'text/csv'}));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const INITIAL_OPERATIONS = [
  {
    id: 'op-22',
    code: '#2.2',
    hash: 'a7ac2011',
    reader: 'Nuclei JSONL',
    type: 'jsonl',
    service: 'Web',
    host: 'gateway.cedar.example',
    task: '#2 · Office evidence review',
    status: 'Cancelled',
    progressDone: 0,
    progressTotal: 13,
    attempt: 'Attempt 1 · 901ef21a',
    lastEvent: '23 Dec, 02:18:30',
    nextStep: 'Review gap',
    outputId: '00000000-cancelled-gap-review',
    timeline: [
      { label: 'Attempt queued', time: '23 Dec, 02:18:19', done: true },
      { label: 'Invalid line threshold exceeded', time: '23 Dec, 02:18:28', done: false },
      { label: 'Cancelled by fail-fast policy', time: '23 Dec, 02:18:30', done: false }
    ]
  },
  {
    id: 'op-21',
    code: '#2.1',
    hash: 'f5e138c3',
    reader: 'Nmap XML',
    type: 'xml',
    service: 'Directory',
    host: 'directory.cedar.example',
    task: '#2 · Office evidence review',
    status: 'Completed',
    progressDone: 4,
    progressTotal: 4,
    attempt: 'Attempt 1 · 50aadbd0 · Latest',
    lastEvent: '23 Dec, 02:18:29',
    nextStep: 'Inspect',
    outputId: '53331a4d-8001-5250-a406-e967c7cecfd6',
    timeline: [
      { label: 'Attempt started', time: '23 Dec, 02:18:24', done: true },
      { label: '4/4 XML blocks validated', time: '23 Dec, 02:18:28', done: true },
      { label: 'Completed · Saved to vault', time: '23 Dec, 02:18:29', done: true }
    ]
  },
  {
    id: 'op-23',
    code: '#2.3',
    hash: '12cd49e0',
    reader: 'Nmap XML',
    type: 'xml',
    service: 'Directory',
    host: 'intranet.cedar.example',
    task: '#2 · Office evidence review',
    status: 'Completed',
    progressDone: 4,
    progressTotal: 4,
    attempt: 'Attempt 1 · 10f7911f · Latest',
    lastEvent: '23 Dec, 02:18:30',
    nextStep: 'Inspect',
    outputId: '8821c09e-4120-49f1-b291-cc10fa908e12',
    timeline: [
      { label: 'Attempt started', time: '23 Dec, 02:18:24', done: true },
      { label: 'Last job event', time: '23 Dec, 02:18:30', done: true },
      { label: 'Completed', time: '23 Dec, 02:18:30', done: true }
    ]
  },
  {
    id: 'op-11',
    code: '#1.1',
    hash: '4d2fb4f8',
    reader: 'Nmap XML',
    type: 'xml',
    service: 'Office Core',
    host: 'portal.cedar.example',
    task: '#1 · Office evidence review',
    status: 'Draft',
    progressDone: 0,
    progressTotal: 4,
    attempt: 'Not launched',
    lastEvent: 'Pending run',
    nextStep: 'Open draft',
    outputId: 'draft-staged-not-executed',
    timeline: [{ label: 'Staged in composer', time: '23 Dec, 01:40:12', done: true }]
  },
  {
    id: 'op-12',
    code: '#1.2',
    hash: '0a79a150',
    reader: 'Nuclei JSONL',
    type: 'jsonl',
    service: 'API Edge',
    host: 'api.cedar.example',
    task: '#1 · Office evidence review',
    status: 'Draft',
    progressDone: 0,
    progressTotal: 6,
    attempt: 'Not launched',
    lastEvent: 'Pending run',
    nextStep: 'Open draft',
    outputId: 'draft-staged-not-executed',
    timeline: [{ label: 'Staged in composer', time: '23 Dec, 01:42:05', done: true }]
  },
  {
    id: 'op-13',
    code: '#1.3',
    hash: '7b19e0cc',
    reader: 'Nmap XML',
    type: 'xml',
    service: 'VPN Edge',
    host: 'vpn.cedar.example',
    task: '#1 · Office evidence review',
    status: 'Draft',
    progressDone: 0,
    progressTotal: 4,
    attempt: 'Not launched',
    lastEvent: 'Pending run',
    nextStep: 'Open draft',
    outputId: 'draft-staged-not-executed',
    timeline: [{ label: 'Staged in composer', time: '23 Dec, 01:45:19', done: true }]
  }
];

const INITIAL_PIPELINE_STEPS = [
  {
    id: 'step-1',
    source: 'Nmap',
    revision: 'Nmap XML · r2',
    format: 'XML · catalog-1.0',
    input: 'Office inventory.xml · Synthetic',
    sections: 'Hosts',
    publishedSections: 'Hosts',
    missingFields: 'Flag for review',
    preserveSource: 'Yes',
    waitFor: [],
    linked: true
  },
  {
    id: 'step-2',
    source: 'Nuclei',
    revision: 'Nuclei JSONL · r2',
    format: 'JSONL · catalog-1.0',
    input: 'Gateway templates.jsonl · Synthetic',
    sections: 'All findings',
    publishedSections: 'All findings',
    missingFields: 'Partial review',
    preserveSource: 'Yes',
    waitFor: ['step-1'],
    linked: true
  },
  {
    id: 'step-3',
    source: 'Nmap',
    revision: 'Nmap XML · r2',
    format: 'XML · catalog-1.0',
    input: 'Office inventory.xml · Synthetic',
    sections: 'Hosts and services',
    publishedSections: 'Hosts',
    missingFields: 'Flag for review',
    preserveSource: 'Yes',
    waitFor: [],
    linked: true
  }
];

// 4. HELPER STYLE UTILITIES
// ============================================================================
function getSeverityBadge(sev, dark) {
  const styles = {
    Critical: dark
      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
      : 'bg-rose-50 text-rose-700 border-rose-200',
    High: dark
      ? 'bg-orange-500/15 text-orange-300 border-orange-500/30'
      : 'bg-orange-50 text-orange-700 border-orange-200',
    Medium: dark
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      : 'bg-amber-50 text-amber-700 border-amber-200',
    Low: dark
      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
      : 'bg-sky-50 text-sky-700 border-sky-200',
    Info: dark
      ? 'bg-slate-500/20 text-slate-300 border-slate-500/30'
      : 'bg-slate-100 text-slate-600 border-slate-200'
  };
  return styles[sev] || styles.Info;
}

function getStatusDot(status) {
  switch (status) {
    case 'Completed':
    case 'COMPLETED':
    case 'Resolved':
    case 'Active':
    case 'Published':
      return 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.65)]';
    case 'In review':
    case 'Partial':
    case 'Draft':
    case 'QUEUED':
    case 'PARSING':
      return 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.6)]';
    case 'Cancelled':
    case 'CANCELLED':
    case 'Needs review':
      return 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.65)]';
    default:
      return 'bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.65)]';
  }
}

// ============================================================================
// 5. MAIN APPLICATION COMPONENT
// ============================================================================
export default function App() {
  // Core App Shell States
  const [dark, setDark] = useState(true);
  const [lang, setLang] = useState('en');
  const [role, setRole] = useState('analyst'); // 'analyst' | 'manager' | 'reviewer'
  const [activeView, setActiveView] = useState('dashboard'); // dashboard | findings | evidence | operations | composer | readers
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  useEffect(() => {
    const close = event => {if(event.key === 'Escape') setMobileMenuOpen(false)};
    window.addEventListener('keydown',close);
    return () => window.removeEventListener('keydown',close);
  }, []);
  const [globalQuery, setGlobalQuery] = useState('');
  const [toast, setToast] = useState(null);
  const [lastSynced, setLastSynced] = useState('21:52:52');

  // Findings & Evidence States
  const [findings, setFindings] = useState(INITIAL_FINDINGS);
  const [selectedSeverity, setSelectedSeverity] = useState('All');
  const [quickFilter, setQuickFilter] = useState('All'); // All | Bookmarked | In review
  const [selectedFindingId, setSelectedFindingId] = useState('F-022');
  const [savedNote, setSavedNote] = useState('');
  const [draftNote, setDraftNote] = useState('');
  const [pendingNavigation, setPendingNavigation] = useState(null);

  // Operations Workspace States
  const [operations, setOperations] = useState(INITIAL_OPERATIONS);
  const [opsStatusFilter, setOpsStatusFilter] = useState('All');
  const [opsGroupMode, setOpsGroupMode] = useState('Services*');
  const [opsCompact, setOpsCompact] = useState(false);
  const [pinnedA, setPinnedA] = useState('op-21');
  const [pinnedB, setPinnedB] = useState('op-23');
  const [panelTabA, setPanelTabA] = useState('Outputs');
  const [panelTabB, setPanelTabB] = useState('Timeline');
  const [copiedId, setCopiedId] = useState(null);

  // Task Composer States
  const [taskName, setTaskName] = useState('Office evidence review');
  const [onFailure, setOnFailure] = useState('Stop remaining rows');
  const [pipelineSteps, setPipelineSteps] = useState(INITIAL_PIPELINE_STEPS);
  const [selectedStepId, setSelectedStepId] = useState('step-3');
  const [draftVersion, setDraftVersion] = useState(2);

  // Tool Integrations / Readers States
  const [selectedReader, setSelectedReader] = useState('nuclei-jsonl'); // 'nuclei-jsonl' | 'nmap-xml'
  const [readerMode, setReaderMode] = useState('diff'); // 'diff' | 'edit'
  const [nucleiInvalidLines, setNucleiInvalidLines] = useState('Partial review');
  const [nucleiPublished, setNucleiPublished] = useState(false);
  const [nmapSections, setNmapSections] = useState('Hosts and services');
  const [nmapMissingFields, setNmapMissingFields] = useState('Flag for review');
  const [nmapMaxBytes, setNmapMaxBytes] = useState('16777216');
  const [nmapAllowSections, setNmapAllowSections] = useState(false);
  const [nmapAllowMissing, setNmapAllowMissing] = useState(true);

  const [reportConfig, setReportConfig] = useState({
    type: 'executive',
    title: 'Cedar Trading — Internal Network Security Assessment Report',
    includeSummary: true,
    includeSeverityMatrix: true,
    includeFindings: true,
    includeRemediation: true
  });

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);
  const t = I18N[lang];
  const isRtl = lang === 'ar';
  const noteIsDirty = activeView === 'evidence' && draftNote !== savedNote;

  // Toast helper (replaces any alert/confirm)
  const showToast = (message, tone = 'cyan') => {
    setToast({ message, tone, id: Date.now() });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Safe navigation wrapper triggering Unsaved Changes Guard (d02-guard redesign)
  const navigateTo = (targetView, extraCallback = null) => {
    if (noteIsDirty && targetView !== 'evidence') {
      setPendingNavigation({ targetView, extraCallback });
      return;
    }
    setActiveView(targetView);
    window.scrollTo(0,0);
    setMobileMenuOpen(false);
    if (extraCallback) extraCallback();
  };

  const handleSyncNow = () => {
    const now = new Date();
    const formatted = now.toTimeString().slice(0, 8);
    setLastSynced(formatted);
    showToast(lang === 'ar' ? 'حُدّث العرض التجريبي' : 'Sample view refreshed', 'emerald');
  };

  const handleCopy = async (value, id) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      showToast(isRtl ? 'تعذّر النسخ' : 'Could not copy', 'rose');
      return;
    }
    setCopiedId(id);
    showToast(lang === 'ar' ? 'تم النسخ إلى الحافظة' : 'Copied to clipboard', 'cyan');
    setTimeout(() => setCopiedId(null), 1600);
  };

  // Derived Counts & Filtered Collections
  const severityCounts = useMemo(() => Object.fromEntries(
    levels.map(level => [level, findings.filter(f => f.severity === level).length])
  ), [findings]);

  const filteredFindings = useMemo(() => {
    return findings.filter((item) => {
      if (selectedSeverity !== 'All' && item.severity !== selectedSeverity) return false;
      if (quickFilter === 'Bookmarked' && !item.bookmarked) return false;
      if (quickFilter === 'In review' && item.status !== 'In review') return false;
      if (globalQuery.trim()) {
        const q = globalQuery.toLowerCase();
        return (
          item.title.toLowerCase().includes(q) ||
          item.id.toLowerCase().includes(q) ||
          item.asset.toLowerCase().includes(q) ||
          item.ip.includes(q) ||
          item.source.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [findings, selectedSeverity, quickFilter, globalQuery]);

  const activeFinding = useMemo(
    () => findings.find((f) => f.id === selectedFindingId) || findings[0],
    [findings, selectedFindingId]
  );

  const filteredOperations = useMemo(() => {
    return operations.filter((op) => {
      if (opsStatusFilter !== 'All') {
        if (opsStatusFilter === 'Needs review' && op.status !== 'Cancelled') return false;
        if (opsStatusFilter !== 'Needs review' && op.status !== opsStatusFilter) return false;
      }
      if (globalQuery.trim()) {
        const q = globalQuery.toLowerCase();
        return (
          op.reader.toLowerCase().includes(q) ||
          op.code.toLowerCase().includes(q) ||
          op.hash.toLowerCase().includes(q) ||
          op.service.toLowerCase().includes(q) ||
          op.status.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [operations, opsStatusFilter, globalQuery]);

  const selectedStep = useMemo(
    () => pipelineSteps.find((s) => s.id === selectedStepId) || pipelineSteps[0],
    [pipelineSteps, selectedStepId]
  );

  // Surface Theme Tokens
  const bgCanvas = dark ? 'bg-[#060B14] text-slate-100' : 'bg-[#F4F7FB] text-slate-900';
  const bgSidebar = dark ? 'bg-[#09101E]/95 border-slate-800/80' : 'bg-white border-slate-200/90';
  const bgTopbar = dark ? 'bg-[#09101E]/80 border-slate-800/80' : 'bg-white/85 border-slate-200/90';
  const cardSurface = dark
    ? 'bg-[#0D1628]/90 border-slate-800/90 shadow-[0_8px_30px_rgba(0,0,0,0.28)]'
    : 'bg-white border-slate-200/90 shadow-[0_4px_20px_rgba(15,23,42,0.04)]';
  const subSurface = dark
    ? 'bg-[#08101F] border-slate-800/80'
    : 'bg-slate-50/90 border-slate-200/80';
  const inputSurface = dark
    ? 'bg-[#08101F] border-slate-700/80 text-slate-100 placeholder-slate-500 focus:border-cyan-400'
    : 'bg-white border-slate-300/90 text-slate-900 placeholder-slate-400 focus:border-cyan-600';
  const mutedText = dark ? 'text-slate-400' : 'text-slate-500';
  const subtleBorder = dark ? 'border-slate-800/80' : 'border-slate-200/80';

  // Navigation items
  const navGroups = [
    {
      label: t.workspace,
      items: [
        { id: 'dashboard', label: t.navDashboard, icon: LayoutDashboard },
        { id: 'findings', label: t.navFindings, icon: ShieldAlert, badge: String(findings.length) },
        { id: 'evidence', label: t.navEvidence, icon: FileCode2, badge: noteIsDirty ? '•' : null },
        { id: 'reports', label: t.navReports, icon: FileText }
      ]
    },
    {
      label: t.operationsGroup,
      items: [
        {
          id: 'scan_launch',
          label: t.navScanLaunch,
          icon: Radar,
          badge: 'Demo'
        },
        { id: 'operations', label: t.navOperations, icon: Activity, badge: '6' },
        { id: 'composer', label: t.navComposer, icon: Workflow, badge: String(pipelineSteps.length) }
      ]
    },
    {
      label: t.systemGroup,
      items: [
        { id: 'scan_profiles', label: t.navProfiles, icon: Sliders, badge: 'Demo' },
        { id: 'engines', label: t.navEngines, icon: Box, badge: '2' },
        { id: 'readers', label: t.navReaders, icon: Plug, badge: '2' }
      ]
    }
  ];

  // Role-specific KPI config (faithful to c04-analyst, c04-manager, c04-reviewer)
  const roleConfig = {
    analyst: {
      title: t.analystTitle,
      subtitle: t.analystSub,
      user: 'Samir Ali',
      roleBadge: t.roleAnalyst,
      initials: 'SA',
      kpis: [
        { label: t.allTasks, value: 6, icon: Layers, accent: 'cyan', trend: '+1 today' },
        { label: t.drafts, value: 3, icon: FileCode2, accent: 'indigo', trend: 'Staged' },
        { label: t.inProgress, value: 0, icon: Activity, accent: 'sky', trend: 'Idle' },
        { label: t.completed, value: 2, icon: CheckCircle2, accent: 'emerald', trend: '100% valid' },
        { label: t.partialFailed, value: 1, icon: AlertTriangle, accent: 'amber', trend: 'Needs triage' }
      ]
    },
    manager: {
      title: t.managerTitle,
      subtitle: t.managerSub,
      user: 'Test Manager',
      roleBadge: t.roleManager,
      initials: 'TM',
      kpis: [
        { label: t.allTasks, value: 4, icon: Layers, accent: 'cyan', trend: '1 Engagement' },
        { label: t.drafts, value: 1, icon: FileCode2, accent: 'indigo', trend: 'Unpublished' },
        { label: t.inProgress, value: 1, icon: Activity, accent: 'sky', trend: '2 Analysts' },
        { label: t.completed, value: 2, icon: CheckCircle2, accent: 'emerald', trend: 'SLA on track' },
        { label: t.partialFailed, value: 0, icon: AlertTriangle, accent: 'amber', trend: 'Zero alerts' }
      ]
    },
    reviewer: {
      title: t.reviewerTitle,
      subtitle: t.reviewerSub,
      user: 'Case Reviewer',
      roleBadge: t.roleReviewer,
      initials: 'CR',
      kpis: [
        { label: t.allTasks, value: 24, icon: Layers, accent: 'cyan', trend: 'Assigned' },
        { label: t.drafts, value: 0, icon: FileCode2, accent: 'indigo', trend: 'Ready' },
        { label: t.inProgress, value: 9, icon: Eye, accent: 'sky', trend: 'In review' },
        { label: t.completed, value: 14, icon: CheckCircle2, accent: 'emerald', trend: 'Signed off' },
        { label: t.partialFailed, value: 1, icon: AlertTriangle, accent: 'amber', trend: 'Partial log' }
      ]
    }
  }[role];

  // Composer step mutations
  const addPipelineStep = (source) => {
    const newId = `step-${Date.now()}`;
    const isNmap = source === 'Nmap';
    const newStep = {
      id: newId,
      source,
      revision: isNmap ? 'Nmap XML · r2' : 'Nuclei JSONL · r2',
      format: isNmap ? 'XML · catalog-1.0' : 'JSONL · catalog-1.0',
      input: isNmap ? 'Office inventory.xml · Synthetic' : 'Web checks.jsonl · Synthetic',
      sections: isNmap ? 'Hosts' : 'All findings',
      publishedSections: isNmap ? 'Hosts' : 'All findings',
      missingFields: 'Flag for review',
      preserveSource: 'Yes',
      waitFor: [],
      linked: true
    };
    setPipelineSteps((prev) => [...prev, newStep]);
    setSelectedStepId(newId);
    showToast(`${source} operation added to pipeline`, 'cyan');
  };

  const moveStep = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= pipelineSteps.length) return;
    const copy = [...pipelineSteps];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    setPipelineSteps(copy);
  };

  const duplicateStep = (step) => {
    const dup = { ...step, id: `step-${Date.now()}` };
    setPipelineSteps((prev) => [...prev, dup]);
    setSelectedStepId(dup.id);
    showToast('Operation duplicated', 'cyan');
  };

  const deleteStep = (id) => {
    if (pipelineSteps.length <= 1) {
      showToast('Pipeline must retain at least 1 operation', 'amber');
      return;
    }
    const next = pipelineSteps.filter((s) => s.id !== id).map((s) => ({
      ...s,
      waitFor: s.waitFor.filter((w) => w !== id)
    }));
    setPipelineSteps(next);
    if (selectedStepId === id) setSelectedStepId(next[0].id);
  };

  const updateSelectedStep = (patch) => {
    setPipelineSteps((prev) =>
      prev.map((s) => (s.id === selectedStep.id ? { ...s, ...patch } : s))
    );
  };

  // Toggle Bookmark on Finding
  const toggleBookmark = (id, e) => {
    e.stopPropagation();
    setFindings((prev) =>
      prev.map((f) => (f.id === id ? { ...f, bookmarked: !f.bookmarked } : f))
    );
  };

  // ============================================================================
  // RENDER: VIEW 1 — UNIFIED ROLE-ADAPTIVE DASHBOARD (c04-analyst/manager/reviewer)
  // ============================================================================
  const renderDashboard = () => (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-400 border border-cyan-500/25">
              <Sparkles className="w-3 h-3" />
              {roleConfig.roleBadge} View
            </span>
            <span className={`text-xs font-mono ${mutedText}`}>Updated {lastSynced}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{roleConfig.title}</h1>
          <p className={`text-sm mt-1 ${mutedText}`}>{roleConfig.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Interactive Role Switcher Pill */}
          <div className={`inline-flex p-1 rounded-xl border ${subSurface}`}>
            {['analyst', 'manager', 'reviewer'].map((r) => (
              <button
                key={r}
                onClick={() => setRole(r)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                  role === r
                    ? 'bg-gradient-to-r from-cyan-500 to-sky-600 text-white shadow-sm'
                    : `${mutedText} hover:text-cyan-400`
                }`}
              >
                {r === 'analyst' ? t.roleAnalyst : r === 'manager' ? t.roleManager : t.roleReviewer}
              </button>
            ))}
          </div>

          <button
            onClick={handleSyncNow}
            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer hover:border-cyan-500/50 ${cardSurface}`}
          >
            <RefreshCw className="w-3.5 h-3.5 text-cyan-400" />
            {t.refresh}
          </button>
        </div>
      </div>

      {/* 5-Column Bento KPI Grid */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {roleConfig.kpis.map((kpi, idx) => {
          const Icon = kpi.icon;
          const accentMap = {
            cyan: 'from-cyan-500/20 to-sky-500/5 text-cyan-400 border-cyan-500/30',
            indigo: 'from-indigo-500/20 to-violet-500/5 text-indigo-400 border-indigo-500/30',
            sky: 'from-sky-500/20 to-cyan-500/5 text-sky-400 border-sky-500/30',
            emerald: 'from-emerald-500/20 to-teal-500/5 text-emerald-400 border-emerald-500/30',
            amber: 'from-amber-500/20 to-orange-500/5 text-amber-400 border-amber-500/30'
          }[kpi.accent];

          return (
            <button
              key={idx}
              onClick={() => navigateTo(idx === 1 ? 'composer' : 'operations')}
              className={`group text-start p-4 rounded-2xl border transition-all duration-200 hover:-translate-y-0.5 hover:border-cyan-500/50 cursor-pointer ${cardSurface}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className={`w-10 h-10 rounded-xl bg-gradient-to-br border flex items-center justify-center ${accentMap}`}>
                  <Icon className="w-5 h-5" />
                </div>
                <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${subSurface} ${mutedText}`}>
                  {kpi.trend}
                </span>
              </div>
              <div className="mt-4">
                <div className="text-3xl whitespace-nowrap font-bold tabular-nums tracking-tight">{kpi.value}</div>
                <div className={`text-xs font-medium mt-1 truncate ${mutedText}`}>{kpi.label}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Main Content Grid: Engagements + Recent Tasks + Telemetry Chart */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Active Engagements Card */}
        <div className={`xl:col-span-5 rounded-2xl border p-5 flex flex-col justify-between ${cardSurface}`}>
          <div>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Briefcase className="w-4 h-4 text-cyan-400" />
                <h2 className="font-semibold text-sm">{t.myEngagements}</h2>
                <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-400">1</span>
              </div>
              <button
                onClick={() => navigateTo('findings')}
                className="text-xs font-medium text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
              >
                {role === 'manager' ? t.manageClients : 'Directory'}
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className={`rounded-xl border p-4 transition-all hover:border-cyan-500/40 ${subSurface}`}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-xs font-mono text-cyan-400">
                    <span>Cedar Trading</span>
                    <span className="opacity-40">·</span>
                    <span>ENG-01</span>
                  </div>
                  <h3 className="text-base font-bold mt-1">Annual review</h3>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Active
                </span>
              </div>

              {/* Scope pills & timeline progress */}
              <div className="flex flex-wrap gap-2 mt-3">
                <span className={`text-[11px] px-2 py-0.5 rounded-md border ${subtleBorder} ${mutedText}`}>
                  Scope: <strong className={dark ? 'text-slate-200' : 'text-slate-800'}>Office</strong>
                </span>
                <span className={`text-[11px] px-2 py-0.5 rounded-md border ${subtleBorder} ${mutedText}`}>
                  Excluded: <strong className="text-rose-400">Finance</strong>
                </span>
                <span className={`text-[11px] px-2 py-0.5 rounded-md border ${subtleBorder} ${mutedText}`}>
                  Assets: <strong className="text-cyan-400">8</strong>
                </span>
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between text-[11px] mb-1.5">
                  <span className={mutedText}>Engagement window progress</span>
                  <span className="font-mono text-cyan-400">Ends 23 Jan 2027</span>
                </div>
                <div className={`h-1.5 w-full rounded-full overflow-hidden ${dark ? 'bg-slate-800' : 'bg-slate-200'}`}>
                  <div className="h-full w-[38%] rounded-full bg-gradient-to-r from-cyan-400 to-sky-500" />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 mt-4 pt-3 border-t border-slate-700/30">
                <button
                  onClick={() => navigateTo('scan_launch')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-cyan-500 to-sky-600 text-white hover:brightness-110 transition-all shadow-[0_4px_14px_rgba(6,182,212,0.3)] cursor-pointer"
                >
                  <Radar className="w-3.5 h-3.5" />
                  {t.navScanLaunch}
                </button>
                <button
                  onClick={() => navigateTo('composer')}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer hover:border-cyan-500/40 ${cardSurface}`}
                >
                  <Plus className="w-3.5 h-3.5 text-cyan-400" />
                  {role === 'analyst' ? t.newTask : t.openWorkspace}
                </button>
                <button
                  onClick={() => navigateTo('findings')}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer hover:border-cyan-500/40 ${cardSurface}`}
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
                  {findings.length} {isRtl?'نتيجة':'Findings'}
                </button>
              </div>
            </div>
          </div>

          {/* Manager-specific Administration Strip (from c04-manager.png) */}
          <div className={`mt-4 pt-4 border-t ${subtleBorder}`}>
            <div className="flex items-center justify-between text-xs mb-2.5">
              <span className={`font-semibold flex items-center gap-1.5 ${mutedText}`}>
                <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                {t.adminStrip}
              </span>
              <span className="text-[11px] text-emerald-400 font-mono">Docker Runners Healthy</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: isRtl ? 'محرر Zenmap' : 'Zenmap Profiles', view: 'scan_profiles' },
                { label: isRtl ? 'المحركات والقوالب' : 'Engines & Packs', view: 'engines' },
                { label: isRtl ? 'منشئ التقارير' : 'Report Studio', view: 'reports' }
              ].map((link, i) => (
                <button
                  key={i}
                  onClick={() => navigateTo(link.view)}
                  className={`px-2.5 py-2 rounded-xl border text-[11px] font-medium flex items-center justify-between transition-all hover:border-cyan-500/40 cursor-pointer ${subSurface}`}
                >
                  <span className="truncate">{link.label}</span>
                  <ArrowUpRight className="w-3 h-3 text-cyan-400 flex-shrink-0" />
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Right Side: Telemetry Area Chart + Recent Tasks */}
        <div className="xl:col-span-7 space-y-5">
          {/* Interactive Recharts Velocity Chart */}
          <div className={`rounded-2xl border p-5 ${cardSurface}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <div>
                <h2 className="font-semibold text-sm">{t.telemetryTitle}</h2>
                <p className={`text-xs ${mutedText}`}>Cedar Trading · Engagement 142 (Nuclei & Nmap)</p>
              </div>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-cyan-400" /> Scans
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-400" /> Medium
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-rose-400" /> Critical/High
                </span>
              </div>
            </div>
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={VELOCITY_DATA} margin={{ top: 6, right: 8, left: -24, bottom: 0 }}>
                  <defs>
                    <linearGradient id="gradScans" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#06B6D4" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#06B6D4" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="gradHigh" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#F43F5E" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#F43F5E" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={dark ? '#1E293B' : '#E2E8F0'} vertical={false} />
                  <XAxis dataKey="day" tick={{ fontSize: 11, fill: dark ? '#94A3B8' : '#64748B' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: dark ? '#94A3B8' : '#64748B' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: dark ? '#0D1628' : '#FFFFFF',
                      borderColor: dark ? '#1E293B' : '#E2E8F0',
                      borderRadius: '12px',
                      fontSize: '12px'
                    }}
                  />
                  <Area type="monotone" dataKey="scans" stroke="#22D3EE" strokeWidth={2.2} fill="url(#gradScans)" />
                  <Area type="monotone" dataKey="medium" stroke="#FBBF24" strokeWidth={2} fillOpacity={0} />
                  <Area type="monotone" dataKey="high" stroke="#FB7185" strokeWidth={2} fill="url(#gradHigh)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Recent Tasks Card */}
          <div className={`rounded-2xl border p-5 ${cardSurface}`}>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-cyan-400" />
                <h2 className="font-semibold text-sm">{t.recentTasks}</h2>
                <span className={`text-[11px] px-2 py-0.5 rounded-full ${subSurface} ${mutedText}`}>Training excluded</span>
              </div>
              <button
                onClick={() => navigateTo('operations')}
                className="text-xs font-medium text-cyan-400 hover:text-cyan-300 cursor-pointer"
              >
                View all operations
              </button>
            </div>

            <div className="space-y-2.5">
              {[
                {
                  id: '#1',
                  name: 'Review archived inventory',
                  meta: 'Cedar Trading / Annual review · 3 operations',
                  status: 'Partial',
                  target: 'composer'
                },
                {
                  id: '#2',
                  name: 'Office evidence review',
                  meta: 'Cedar Trading / ENG-01 · 2 completed, 1 gap',
                  status: 'In review',
                  target: 'operations'
                }
              ].map((task) => (
                <div
                  key={task.id}
                  onClick={() => navigateTo(task.target)}
                  className={`group flex items-center justify-between p-3.5 rounded-xl border transition-all cursor-pointer hover:border-cyan-500/40 ${subSurface}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="font-mono text-xs font-bold px-2 py-1 rounded-lg bg-cyan-500/15 text-cyan-400">
                      {task.id}
                    </span>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate group-hover:text-cyan-400 transition-colors">
                        {task.name}
                      </div>
                      <div className={`text-xs truncate ${mutedText}`}>{task.meta}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 flex-shrink-0">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/25">
                      <span className={`w-1.5 h-1.5 rounded-full ${getStatusDot(task.status)}`} />
                      {task.status}
                    </span>
                    <ChevronRight className={`w-4 h-4 ${mutedText} group-hover:text-cyan-400 transition-transform ${isRtl ? 'rotate-180' : ''}`} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  // ============================================================================
  // RENDER: VIEW 2 — FINDINGS EXPLORER (d02-findings.png redesign)
  // ============================================================================
  const renderFindings = () => {
    const sevCards = [
      { key: 'Critical', color: '#F43F5E', icon: XCircle },
      { key: 'High', color: '#F97316', icon: AlertTriangle },
      { key: 'Medium', color: '#F59E0B', icon: AlertTriangle },
      { key: 'Low', color: '#0EA5E9', icon: CheckCircle2 },
      { key: 'Info', color: '#94A3B8', icon: Info }
    ];

    return (
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-cyan-400 font-medium mb-1">
              <span>Cedar Trading</span>
              <ChevronRight className={`w-3.5 h-3.5 ${isRtl ? 'rotate-180' : ''}`} />
              <span>Engagement 142</span>
            </div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t.findingsTitle}</h1>
              <span className="font-mono text-xs font-bold px-2.5 py-1 rounded-full bg-cyan-500/15 text-cyan-400 border border-cyan-500/25">
                36
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => exportFindings(filteredFindings)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-cyan-500 to-sky-600 text-white shadow-[0_4px_16px_rgba(6,182,212,0.3)] hover:brightness-110 transition-all cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              {t.exportCsv}
            </button>
          </div>
        </div>

        {/* Severity KPI Sparkline Strip */}
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3.5">
          {sevCards.map(({ key, color, icon: Icon }) => {
            const active = selectedSeverity === key;
            return (
              <button
                key={key}
                onClick={() => setSelectedSeverity(active ? 'All' : key)}
                className={`p-4 rounded-2xl border text-start transition-all cursor-pointer ${
                  active
                    ? 'border-cyan-400 ring-2 ring-cyan-400/20 ' + cardSurface
                    : `${cardSurface} hover:border-slate-500/50`
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color }}>
                    <Icon className="w-3.5 h-3.5" />
                    {key}
                  </span>
                  {active && (
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300">
                      Filtered
                    </span>
                  )}
                </div>
                <div className="flex items-end justify-between mt-3 gap-2">
                  <span className="text-3xl whitespace-nowrap font-bold tabular-nums">{severityCounts[key]}</span>
                  <div className="w-24 max-w-[55%] h-10">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={SEVERITY_SPARKS[key]}>
                        <defs>
                          <linearGradient id={`spark-${key}`} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor={color} stopOpacity={0.35} />
                            <stop offset="95%" stopColor={color} stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <Area
                          type="monotone"
                          dataKey="v"
                          stroke={color}
                          strokeWidth={2}
                          fill={`url(#spark-${key})`}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Interactive Findings Data Table */}
        <div className={`rounded-2xl border overflow-hidden ${cardSurface}`}>
          {/* Filter Toolbar */}
          <div className={`p-4 border-b flex flex-col md:flex-row md:items-center justify-between gap-3 ${subtleBorder}`}>
            <div className="flex flex-wrap items-center gap-2">
              {['All', 'Bookmarked', 'In review'].map((f) => (
                <button
                  key={f}
                  onClick={() => setQuickFilter(f)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    quickFilter === f
                      ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30'
                      : `${subSurface} ${mutedText} border hover:text-cyan-400`
                  }`}
                >
                  {f === 'Bookmarked' ? `${t.bookmarked} (${findings.filter((x) => x.bookmarked).length})` : f}
                </button>
              ))}
              {selectedSeverity !== 'All' && (
                <button
                  onClick={() => setSelectedSeverity('All')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/15 text-rose-400 border border-rose-500/25 cursor-pointer"
                >
                  Severity: {selectedSeverity}
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1 md:w-64">
                <Search className={`w-3.5 h-3.5 absolute top-1/2 -translate-y-1/2 ${isRtl ? 'right-3' : 'left-3'} ${mutedText}`} />
                <input
                  value={globalQuery}
                  onChange={(e) => setGlobalQuery(e.target.value)}
                  placeholder={isRtl ? 'بحث بالمعرف أو المضيف أو العنوان' : 'Filter by ID, host, IP…'}
                  className={`w-full text-xs py-2 rounded-xl border outline-none transition-colors ${isRtl ? 'pr-9 pl-3' : 'pl-9 pr-3'} ${inputSurface}`}
                />
              </div>
            </div>
          </div>

          {/* Responsive Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className={`text-[11px] uppercase tracking-wider border-b ${subtleBorder} ${mutedText}`}>
                  <th className="py-3.5 px-4 text-start font-semibold">{isRtl?'النتيجة':'Finding'}</th>
                  <th className="py-3.5 px-4 text-start font-semibold">{isRtl?'الخطورة':'Severity'}</th>
                  <th className="py-3.5 px-4 text-start font-semibold">{isRtl?'الأصل والعنوان':'Asset & IP'}</th>
                  <th className="py-3.5 px-4 text-start font-semibold">{isRtl?'المصدر':'Source'}</th>
                  <th className="py-3.5 px-4 text-start font-semibold">{isRtl?'الحالة':'Status'}</th>
                  <th className="py-3.5 px-4 text-start font-semibold">{isRtl?'آخر ظهور':'Last seen'}</th>
                  <th className="py-3.5 px-4 text-end font-semibold">{isRtl?'الإجراءات':'Actions'}</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${dark ? 'divide-slate-800/70' : 'divide-slate-200/80'}`}>
                {filteredFindings.map((item) => (
                  <tr
                    key={item.id}
                    tabIndex={0}
                    onKeyDown={event => {if(event.key==='Enter' && event.target===event.currentTarget)event.currentTarget.click()}}
                    onClick={() => {
                      setSelectedFindingId(item.id);
                      navigateTo('evidence');
                    }}
                    className={`group transition-colors cursor-pointer ${
                      dark ? 'hover:bg-cyan-500/[0.06]' : 'hover:bg-sky-50/70'
                    }`}
                  >
                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-sm group-hover:text-cyan-400 transition-colors">
                        {item.title}
                      </div>
                      <div className={`text-[11px] font-mono mt-0.5 ${mutedText}`}>{item.id}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg border ${getSeverityBadge(item.severity, dark)}`}>
                        {item.severity}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-xs font-medium">{item.asset}</div>
                      <div className={`text-[11px] font-mono ${mutedText}`}>{item.ip}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg ${subSurface}`}>
                        {item.source === 'Nuclei' ? (
                          <FileJson className="w-3.5 h-3.5 text-indigo-400" />
                        ) : (
                          <Code2 className="w-3.5 h-3.5 text-cyan-400" />
                        )}
                        {item.source}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <span className="inline-flex items-center gap-2 text-xs font-medium">
                        <span className={`w-2 h-2 rounded-full ${getStatusDot(item.status)}`} />
                        {item.status}
                      </span>
                    </td>
                    <td className={`py-3.5 px-4 text-xs font-mono ${mutedText}`}>{item.lastSeen}</td>
                    <td className="py-3.5 px-4 text-end">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={(e) => toggleBookmark(item.id, e)}
                          title="Bookmark finding"
                          className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
                            item.bookmarked
                              ? 'bg-cyan-500/15 border-cyan-500/30 text-cyan-400'
                              : `${subtleBorder} ${mutedText} hover:text-cyan-400`
                          }`}
                        >
                          <Bookmark className="w-3.5 h-3.5" fill={item.bookmarked ? 'currentColor' : 'none'} />
                        </button>
                        <span className={`p-1.5 rounded-lg ${mutedText} group-hover:text-cyan-400`}>
                          <ArrowUpRight className="w-4 h-4" />
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className={`px-4 py-3 border-t flex items-center justify-between text-xs ${subtleBorder} ${mutedText}`}>
            <span>{filteredFindings.length} / {findings.length}</span>
            <span className="font-mono">{isRtl?'اختر نتيجة لمراجعة الدليل':'Select a finding to inspect evidence'}</span>
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // RENDER: VIEW 3 — EVIDENCE RECORD & UNSAVED CHANGES GUARD (d02-evidence & d02-guard)
  // ============================================================================
  const renderEvidence = () => (
    <div className="space-y-6 max-w-5xl mx-auto">
      {/* Top Breadcrumb + Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <button
            onClick={() => navigateTo('findings')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-400 hover:text-cyan-300 mb-2 cursor-pointer"
          >
            <ArrowLeft className={`w-3.5 h-3.5 ${isRtl ? 'rotate-180' : ''}`} />
            {activeFinding.id} · {t.backToFindings}
          </button>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t.evidenceTitle}</h1>
            <span className="font-mono text-xs px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-400 border border-cyan-500/30">
              {activeFinding.evidenceId}
            </span>
          </div>
        </div>
        <button
          onClick={() => showToast('Opened standalone read-only receipt view', 'cyan')}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-semibold hover:border-cyan-500/40 transition-all cursor-pointer ${cardSurface}`}
        >
          <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
          {t.openNewTab}
        </button>
      </div>

      {/* Main Evidence Artifact Card */}
      <div className={`rounded-2xl border overflow-hidden ${cardSurface}`}>
        <div className={`p-5 border-b flex flex-wrap items-center justify-between gap-3 ${subtleBorder}`}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <FileCode2 className="w-5 h-5" />
            </div>
            <div>
              <div className="font-mono text-sm font-bold">{activeFinding.file}</div>
              <div className="flex items-center gap-2 mt-1">
                <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${getSeverityBadge(activeFinding.severity, dark)}`}>
                  {activeFinding.severity}
                </span>
                <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                  <span className={`w-2 h-2 rounded-full ${getStatusDot(activeFinding.status)}`} />
                  {activeFinding.status}
                </span>
              </div>
            </div>
          </div>

          <button
            onClick={() => handleCopy(`${activeFinding.asset} (${activeFinding.ip}) — ${activeFinding.title}`, 'ev-copy')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${subSurface}`}
          >
            {copiedId === 'ev-copy' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            Copy receipt
          </button>
        </div>

        {/* Metadata 4-Column Grid */}
        <div className={`grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x ${dark ? 'divide-slate-800/80' : 'divide-slate-200/80'}`}>
          {[
            { label: 'Asset', value: activeFinding.asset, mono: true },
            { label: 'IP Address', value: activeFinding.ip, mono: true },
            { label: 'Detection Source', value: activeFinding.source, mono: false },
            { label: 'Observed (UTC)', value: `${activeFinding.lastSeen}, 2026 UTC`, mono: true }
          ].map((meta, i) => (
            <div key={i} className="p-4">
              <div className={`text-[11px] uppercase tracking-wider font-semibold ${mutedText}`}>{meta.label}</div>
              <div className={`text-sm font-semibold mt-1 truncate ${meta.mono ? 'font-mono' : ''}`}>{meta.value}</div>
            </div>
          ))}
        </div>

        {/* Forensic Code Excerpt Block */}
        <div className="p-5">
          <div data-terminal className="rounded-xl border border-cyan-500/30 bg-[#050A14] text-slate-200 overflow-hidden shadow-inner">
            <div className="px-4 py-2.5 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between text-xs">
              <span className="font-mono text-cyan-400 flex items-center gap-2">
                <Terminal className="w-3.5 h-3.5" />
                Saved excerpt · Line {activeFinding.line}
              </span>
              <span className="text-[11px] text-slate-400 font-mono">SHA-256 verified</span>
            </div>
            <div className="p-4 font-mono text-xs space-y-2 leading-relaxed">
              <div className="flex gap-4 opacity-45">
                <span className="select-none w-8 text-end">{activeFinding.line - 1}</span>
                <span>{`{"host":"${activeFinding.asset}","ip":"${activeFinding.ip}","tls_handshake":"completed"}`}</span>
              </div>
              <div className="flex gap-4 bg-cyan-500/15 -mx-4 px-4 py-1.5 border-l-2 border-cyan-400">
                <span className="select-none w-8 text-end text-cyan-400 font-bold">{activeFinding.line}</span>
                <span className="text-cyan-200 font-semibold">
                  {`{"template-id":"ssl-cert-mismatch","finding":"${activeFinding.title}","severity":"${activeFinding.severity.toLowerCase()}"}`}
                </span>
              </div>
              <div className="flex gap-4 opacity-45">
                <span className="select-none w-8 text-end">{activeFinding.line + 1}</span>
                <span>{`{"custody_receipt":"${activeFinding.evidenceId}","verified":true}`}</span>
              </div>
            </div>
            {/* Bilingual Reviewer Note Callout (Faithful to Arabic line in d02-evidence.png) */}
            <div className="px-4 py-3 bg-cyan-950/35 border-t border-cyan-500/20 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white">{activeFinding.title}</span>
              <span dir="rtl" className="text-xs text-cyan-300 font-medium">
                {activeFinding.excerptAr}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Analyst Note Card (triggers Unsaved Changes Guard Modal when dirty!) */}
      <div className={`rounded-2xl border p-5 ${cardSurface}`}>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-cyan-400" />
            <h2 className="font-semibold text-sm">{t.analystNote}</h2>
          </div>
          {noteIsDirty ? (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 border border-amber-500/30">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              Unsaved draft · Try clicking another tab to test Guard Modal
            </span>
          ) : (
            <span className={`text-xs ${mutedText}`}>Synced for session</span>
          )}
        </div>

        <textarea
          rows={4}
          value={draftNote}
          onChange={(e) => setDraftNote(e.target.value)}
          placeholder={t.notePlaceholder}
          className={`w-full rounded-xl border p-3.5 text-sm outline-none transition-all resize-y ${inputSurface}`}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 mt-3.5">
          <p className={`text-xs ${mutedText}`}>
            Tip: Type a note and click any navigation link to preview the redesigned Unsaved Changes Guard modal.
          </p>
          <div className="flex items-center gap-2">
            {noteIsDirty && (
              <button
                onClick={() => setDraftNote(savedNote)}
                className={`px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${subSurface}`}
              >
                {t.discard}
              </button>
            )}
            <button
              onClick={() => {
                setSavedNote(draftNote);
                showToast('Forensic analyst note saved', 'emerald');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-cyan-500 to-sky-600 text-white shadow-[0_4px_14px_rgba(6,182,212,0.28)] hover:brightness-110 transition-all cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {t.saveNote}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  // ============================================================================
  // RENDER: VIEW 4 — OPERATIONS WORKSPACE & PINNED A/B INSPECTOR (d05-1-workspace)
  // ============================================================================
  const renderPinnedPanel = (slotLabel, opId, activeTab, setActiveTab, onUnpin) => {
    const op = operations.find((o) => o.id === opId);
    if (!op) {
      return (
        <div className={`rounded-2xl border border-dashed p-8 text-center ${subtleBorder} ${mutedText}`}>
          <Pin className="w-6 h-6 mx-auto mb-2 opacity-40" />
          <div className="text-sm font-semibold">Slot {slotLabel} Empty</div>
          <p className="text-xs mt-1">Pin any operation from the table above to compare runs side-by-side.</p>
        </div>
      );
    }

    return (
      <div className={`rounded-2xl border overflow-hidden flex flex-col ${cardSurface}`}>
        <div className={`p-4 border-b flex items-center justify-between gap-3 ${subtleBorder}`}>
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-gradient-to-br from-cyan-500 to-sky-600 text-white font-bold text-xs flex items-center justify-center shadow-sm flex-shrink-0">
              {slotLabel}
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm truncate">{op.reader}</span>
                <span className={`font-mono text-xs ${mutedText}`}>{op.code}</span>
              </div>
              <div className={`text-[11px] font-mono truncate ${mutedText}`}>
                {op.hash} · {op.host}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <span className={`hidden sm:inline-flex text-[11px] font-mono px-2.5 py-1 rounded-lg border ${subSurface}`}>
              {op.attempt}
            </span>
            <button
              onClick={onUnpin}
              className={`p-1.5 rounded-lg border hover:text-rose-400 transition-colors cursor-pointer ${subtleBorder} ${mutedText}`}
              title="Unpin panel"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className={`px-4 pt-2 border-b flex items-center gap-4 text-xs font-semibold ${subtleBorder}`}>
          {['Status', 'Timeline', 'Outputs', 'Findings'].map((tab) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`pb-2.5 border-b-2 transition-colors cursor-pointer ${
                activeTab === tab
                  ? 'border-cyan-400 text-cyan-400'
                  : `border-transparent ${mutedText} hover:text-slate-300`
              }`}
            >
              {tab}
            </button>
          ))}
        </div>

        {/* Tab Body */}
        <div className="p-4 flex-1 min-h-[168px]">
          {activeTab === 'Outputs' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">Vault Receipt · Saved</span>
                <span className="text-emerald-400 font-mono text-[11px]">Integrity Verified</span>
              </div>
              <div className={`p-3 rounded-xl border font-mono text-xs flex items-center justify-between gap-2 ${subSurface}`}>
                <span className="text-cyan-400 truncate">{op.outputId}</span>
                <button
                  onClick={() => handleCopy(op.outputId, `out-${slotLabel}`)}
                  className="p-1.5 rounded-lg hover:bg-cyan-500/15 text-cyan-400 cursor-pointer flex-shrink-0"
                >
                  {copiedId === `out-${slotLabel}` ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
              <p className={`text-xs ${mutedText}`}>
                Simulated D06 record linked to Cedar Trading Annual Review engagement.
              </p>
            </div>
          )}

          {activeTab === 'Timeline' && (
            <div className="space-y-3">
              {op.timeline.map((ev, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <span className={`w-2 h-2 rounded-full ${ev.done ? 'bg-emerald-400' : 'bg-rose-400'}`} />
                    <span className="font-medium">{ev.label}</span>
                  </div>
                  <span className={`font-mono text-[11px] ${mutedText}`}>{ev.time}</span>
                </div>
              ))}
            </div>
          )}

          {activeTab === 'Status' && (
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className={`p-3 rounded-xl border ${subSurface}`}>
                <div className={mutedText}>State</div>
                <div className="font-bold mt-1 flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${getStatusDot(op.status)}`} />
                  {op.status}
                </div>
              </div>
              <div className={`p-3 rounded-xl border ${subSurface}`}>
                <div className={mutedText}>Blocks processed</div>
                <div className="font-mono font-bold mt-1 text-cyan-400">
                  {op.progressDone} / {op.progressTotal} blocks
                </div>
              </div>
            </div>
          )}

          {activeTab === 'Findings' && (
            <div className="space-y-2 text-xs">
              <div className={`p-3 rounded-xl border flex items-center justify-between ${subSurface}`}>
                <div>
                  <div className="font-semibold">F-021 · Unsupported database release</div>
                  <div className={mutedText}>{op.host}</div>
                </div>
                <button
                  onClick={() => navigateTo('findings')}
                  className="text-cyan-400 font-semibold hover:underline cursor-pointer"
                >
                  Inspect
                </button>
              </div>
            </div>
          )}
        </div>

        <div className={`px-4 py-2.5 border-t flex items-center justify-between text-xs ${subtleBorder} ${mutedText}`}>
          <span>{op.task}</span>
          <button
            onClick={() => navigateTo('composer')}
            className="text-cyan-400 font-semibold inline-flex items-center gap-1 hover:underline cursor-pointer"
          >
            Task composer <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  };

  const renderOperations = () => {
    const statusChips = [
      { key: 'All', label: 'Operations', count: 6, dot: 'bg-cyan-400' },
      { key: 'In progress', label: 'In progress', count: 0, dot: 'bg-sky-400' },
      { key: 'Completed', label: 'Completed', count: 2, dot: 'bg-emerald-400' },
      { key: 'Needs review', label: 'Needs review', count: 1, dot: 'bg-rose-400' },
      { key: 'Draft', label: 'Drafts', count: 3, dot: 'bg-slate-400' }
    ];

    return (
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-cyan-400 font-medium mb-1">
              <span>Staged tasks</span>
              <span>·</span>
              <span>Annual review</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t.opsTitle}</h1>
            <p className={`text-sm mt-1 ${mutedText}`}>{t.opsSub}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setOpsCompact(!opsCompact)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${
                opsCompact ? 'border-cyan-400 text-cyan-400 ' + cardSurface : cardSurface
              }`}
            >
              <Columns className="w-3.5 h-3.5" />
              {opsCompact ? 'Compact' : 'Comfortable'}
            </button>
            <button
              onClick={() => showToast('Workspace layout & pinned slots saved', 'emerald')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-cyan-500 to-sky-600 text-white shadow-[0_4px_14px_rgba(6,182,212,0.28)] cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              Save layout
            </button>
          </div>
        </div>

        {/* Status Summary Pills */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {statusChips.map((chip) => {
            const active = opsStatusFilter === chip.key;
            return (
              <button
                key={chip.key}
                onClick={() => setOpsStatusFilter(chip.key)}
                className={`p-3.5 rounded-2xl border text-start transition-all cursor-pointer ${
                  active
                    ? 'bg-gradient-to-br from-cyan-500/20 to-sky-600/10 border-cyan-400 shadow-[0_0_20px_rgba(6,182,212,0.16)]'
                    : `${cardSurface} hover:border-slate-500/50`
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-2xl font-bold tabular-nums">{chip.count}</span>
                  <span className={`w-2 h-2 rounded-full ${chip.dot}`} />
                </div>
                <div className={`text-xs font-medium mt-1 ${mutedText}`}>{chip.label}</div>
              </button>
            );
          })}
        </div>

        {/* Operations Table */}
        <div className={`rounded-2xl border overflow-hidden ${cardSurface}`}>
          <div className={`p-3.5 border-b flex flex-wrap items-center justify-between gap-3 ${subtleBorder}`}>
            <div className={`inline-flex p-1 rounded-xl border ${subSurface}`}>
              {['Operations', 'Hosts*', 'Services*'].map((mode) => (
                <button
                  key={mode}
                  onClick={() => setOpsGroupMode(mode)}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer ${
                    opsGroupMode === mode ? 'bg-cyan-500/20 text-cyan-400' : mutedText
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
            <div className="text-xs font-mono text-cyan-400 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              Auto refresh 3s · 2/2 pinned
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className={`text-[11px] uppercase tracking-wider border-b ${subtleBorder} ${mutedText}`}>
                  <th className="py-3 px-4 text-start font-semibold">Operation</th>
                  <th className="py-3 px-4 text-start font-semibold">Pin A/B</th>
                  <th className="py-3 px-4 text-start font-semibold">{opsGroupMode === 'Hosts*' ? 'Host' : 'Service'}</th>
                  <th className="py-3 px-4 text-start font-semibold">{isRtl?'الحالة':'Status'}</th>
                  <th className="py-3 px-4 text-start font-semibold">Progress</th>
                  <th className="py-3 px-4 text-start font-semibold">Last event</th>
                  <th className="py-3 px-4 text-end font-semibold">Next step</th>
                </tr>
              </thead>
              <tbody className={`divide-y ${dark ? 'divide-slate-800/70' : 'divide-slate-200/80'}`}>
                {filteredOperations.map((op) => {
                  const pct = op.progressTotal > 0 ? Math.round((op.progressDone / op.progressTotal) * 100) : 0;
                  const isA = pinnedA === op.id;
                  const isB = pinnedB === op.id;
                  return (
                    <tr
                      key={op.id}
                      className={`transition-colors ${dark ? 'hover:bg-cyan-500/[0.05]' : 'hover:bg-sky-50/60'}`}
                    >
                      <td className={`${opsCompact ? 'py-2' : 'py-3.5'} px-4`}>
                        <div className="flex items-center gap-2.5">
                          <div className={`w-8 h-8 rounded-lg border flex items-center justify-center ${subSurface}`}>
                            {op.type === 'xml' ? (
                              <Code2 className="w-4 h-4 text-cyan-400" />
                            ) : (
                              <FileJson className="w-4 h-4 text-indigo-400" />
                            )}
                          </div>
                          <div>
                            <div className="font-semibold text-xs sm:text-sm">{op.reader}</div>
                            <div className={`text-[11px] font-mono ${mutedText}`}>
                              {op.code} · {op.hash}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className={`${opsCompact ? 'py-2' : 'py-3.5'} px-4`}>
                        <div className="inline-flex items-center gap-1">
                          <button
                            onClick={() => setPinnedA(op.id)}
                            className={`w-6 h-6 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                              isA
                                ? 'bg-cyan-500 text-white shadow-sm'
                                : `${subSurface} border ${mutedText} hover:border-cyan-400`
                            }`}
                            title="Pin to Slot A"
                          >
                            A
                          </button>
                          <button
                            onClick={() => setPinnedB(op.id)}
                            className={`w-6 h-6 rounded-md text-[11px] font-bold transition-all cursor-pointer ${
                              isB
                                ? 'bg-sky-500 text-white shadow-sm'
                                : `${subSurface} border ${mutedText} hover:border-sky-400`
                            }`}
                            title="Pin to Slot B"
                          >
                            B
                          </button>
                        </div>
                      </td>
                      <td className={`${opsCompact ? 'py-2' : 'py-3.5'} px-4 text-xs font-medium`}>
                        {opsGroupMode === 'Hosts*' ? op.host : op.service}
                      </td>
                      <td className={`${opsCompact ? 'py-2' : 'py-3.5'} px-4`}>
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                          <span className={`w-2 h-2 rounded-full ${getStatusDot(op.status)}`} />
                          {op.status}
                        </span>
                      </td>
                      <td className={`${opsCompact ? 'py-2' : 'py-3.5'} px-4`}>
                        <div className="w-28">
                          <div className="flex items-center justify-between text-[11px] font-mono mb-1">
                            <span>
                              {op.progressDone}/{op.progressTotal}
                            </span>
                            <span className={mutedText}>{pct}%</span>
                          </div>
                          <div className={`h-1.5 rounded-full overflow-hidden ${dark ? 'bg-slate-800' : 'bg-slate-200'}`}>
                            <div
                              className={`h-full rounded-full ${
                                op.status === 'Cancelled' ? 'bg-rose-500' : 'bg-gradient-to-r from-cyan-400 to-emerald-400'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className={`${opsCompact ? 'py-2' : 'py-3.5'} px-4 text-xs font-mono ${mutedText}`}>
                        {op.lastEvent}
                      </td>
                      <td className={`${opsCompact ? 'py-2' : 'py-3.5'} px-4 text-end`}>
                        <button
                          onClick={() => {
                            if (op.status === 'Draft') navigateTo('composer');
                            else setPinnedA(op.id);
                          }}
                          className="text-xs font-semibold text-cyan-400 hover:underline cursor-pointer"
                        >
                          {op.nextStep}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Side-by-Side Pinned Comparison Panels (A & B) */}
        <div>
          <div className="flex items-center gap-2 mb-3">
            <Pin className="w-4 h-4 text-cyan-400" />
            <h2 className="font-semibold text-sm">{t.pinnedInspector}</h2>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {renderPinnedPanel('A', pinnedA, panelTabA, setPanelTabA, () => setPinnedA(null))}
            {renderPinnedPanel('B', pinnedB, panelTabB, setPanelTabB, () => setPinnedB(null))}
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // RENDER: VIEW 5 — TASK COMPOSER PIPELINE STUDIO (d04-2-composer redesign)
  // ============================================================================
  const renderComposer = () => {
    const selectedIdx = pipelineSteps.findIndex((s) => s.id === selectedStep.id);

    return (
      <div className="space-y-6">
        {/* Header + Scope Hero Banner */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-cyan-400 font-medium mb-1">
              <span>Cedar Trading / ENG-01</span>
              <span>·</span>
              <span>Task #1</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t.composerTitle}</h1>
            <p className={`text-sm mt-1 ${mutedText}`}>{t.composerSub}</p>
          </div>
          <div className="flex items-center gap-2.5">
            <span className={`text-xs font-mono px-3 py-2 rounded-xl border ${subSurface} ${mutedText}`}>
              Saved · v{draftVersion}
            </span>
            <button
              onClick={() => {
                setDraftVersion((v) => v + 1);
                showToast(`Draft saved as v${draftVersion + 1}`, 'emerald');
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-cyan-500 to-sky-600 text-white shadow-[0_4px_16px_rgba(6,182,212,0.3)] hover:brightness-110 transition-all cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {t.saveDraft}
            </button>
          </div>
        </div>

        {/* Scope Banner & Task Meta Bar */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 rounded-2xl p-5 bg-gradient-to-br from-[#0C2442] via-[#0B1C34] to-[#081326] border border-cyan-500/30 text-white shadow-[0_10px_30px_rgba(6,182,212,0.12)]">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">Engagement Scope</span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-cyan-400/15 text-cyan-200 border border-cyan-400/30">
                Sample inputs
              </span>
            </div>
            <h2 className="text-lg font-bold mt-1.5">Annual review</h2>
            <div className="flex flex-wrap gap-2 mt-3 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-white/10 text-cyan-100">Scope · Office</span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-200 border border-rose-400/20">
                Excluded · Finance
              </span>
            </div>
            <div className="text-[11px] font-mono text-slate-300 mt-3 pt-3 border-t border-white/10">
              23 Dec 2026, 01:18 – 22 Jan 2027, 01:19
            </div>
          </div>

          <div className={`lg:col-span-7 rounded-2xl border p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 ${cardSurface}`}>
            <div>
              <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>Task name</label>
              <input
                value={taskName}
                onChange={(e) => setTaskName(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-medium outline-none ${inputSurface}`}
              />
            </div>
            <div>
              <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>On failure policy</label>
              <select
                value={onFailure}
                onChange={(e) => setOnFailure(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-medium outline-none ${inputSurface}`}
              >
                <option>Stop remaining rows</option>
                <option>Continue independent rows</option>
                <option>Pause & notify reviewer</option>
              </select>
            </div>
          </div>
        </div>

        {/* 2-Column Split Studio: Left Pipeline Sequence | Right Live Step Inspector */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Operations Sequence */}
          <div className={`lg:col-span-5 rounded-2xl border p-5 space-y-4 ${cardSurface}`}>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-semibold text-sm">Operations · {pipelineSteps.length}</h2>
                <p className="text-xs text-emerald-400 mt-0.5">All inputs linked</p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => addPipelineStep('Nmap')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold hover:border-cyan-400 hover:text-cyan-400 transition-colors cursor-pointer ${subSurface}`}
                >
                  <Plus className="w-3.5 h-3.5" /> Nmap
                </button>
                <button
                  onClick={() => addPipelineStep('Nuclei')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-semibold hover:border-indigo-400 hover:text-indigo-400 transition-colors cursor-pointer ${subSurface}`}
                >
                  <Plus className="w-3.5 h-3.5" /> Nuclei
                </button>
              </div>
            </div>

            <div className="space-y-3">
              {pipelineSteps.map((step, idx) => {
                const isSelected = step.id === selectedStep.id;
                const isModified = step.sections !== step.publishedSections;
                return (
                  <div key={step.id} className="relative">
                    {/* Visual Pipeline Connector */}
                    {idx > 0 && (
                      <div className={`w-0.5 h-3 mx-auto -mt-3 mb-0 ${dark ? 'bg-slate-700' : 'bg-slate-300'}`} />
                    )}
                    <div
                      onClick={() => setSelectedStepId(step.id)}
                      className={`p-4 rounded-xl border transition-all cursor-pointer ${
                        isSelected
                          ? 'border-cyan-400 bg-cyan-500/10 shadow-[0_0_20px_rgba(6,182,212,0.14)]'
                          : `${subSurface} hover:border-slate-500/50`
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3">
                          <span
                            className={`w-8 h-8 rounded-lg font-mono text-xs font-bold flex items-center justify-center flex-shrink-0 ${
                              isSelected
                                ? 'bg-cyan-500 text-white'
                                : dark
                                ? 'bg-slate-800 text-slate-300'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <div>
                            <div className="font-bold text-sm">{step.source} · r2</div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
                              <span className="text-emerald-400 inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" /> Sample linked
                              </span>
                              {isModified && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 font-semibold">
                                  1 changed
                                </span>
                              )}
                            </div>
                            {step.waitFor.length > 0 && (
                              <div className={`mt-1.5 inline-flex items-center gap-1 text-[11px] font-mono ${mutedText}`}>
                                <GitBranch className="w-3 h-3 text-cyan-400" />
                                After #{pipelineSteps.findIndex((x) => x.id === step.waitFor[0]) + 1}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Quick Reorder / Duplicate / Delete Controls */}
                        <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                          <button
                            onClick={() => moveStep(idx, -1)}
                            disabled={idx === 0}
                            className={`p-1.5 rounded-lg hover:bg-slate-700/40 disabled:opacity-25 cursor-pointer ${mutedText}`}
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => moveStep(idx, 1)}
                            disabled={idx === pipelineSteps.length - 1}
                            className={`p-1.5 rounded-lg hover:bg-slate-700/40 disabled:opacity-25 cursor-pointer ${mutedText}`}
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => duplicateStep(step)}
                            className={`p-1.5 rounded-lg hover:bg-slate-700/40 cursor-pointer ${mutedText}`}
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => deleteStep(step.id)}
                            className="p-1.5 rounded-lg hover:bg-rose-500/20 text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Live Selected Operation Inspector */}
          <div className={`lg:col-span-7 rounded-2xl border p-5 space-y-5 ${cardSurface}`}>
            <div className={`pb-4 border-b flex items-center justify-between ${subtleBorder}`}>
              <div className="flex items-center gap-2.5">
                <Workflow className="w-4 h-4 text-cyan-400" />
                <h2 className="font-bold text-base">Operation {selectedIdx + 1}</h2>
              </div>
              <span className="font-mono text-xs px-2.5 py-1 rounded-lg bg-cyan-500/15 text-cyan-400">
                {selectedStep.format}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>Source</label>
                <select
                  value={selectedStep.source}
                  onChange={(e) => {
                    const isNmap = e.target.value === 'Nmap';
                    updateSelectedStep({
                      source: e.target.value,
                      revision: isNmap ? 'Nmap XML · r2' : 'Nuclei JSONL · r2',
                      format: isNmap ? 'XML · catalog-1.0' : 'JSONL · catalog-1.0'
                    });
                  }}
                  className={`w-full px-3 py-2.5 rounded-xl border text-sm outline-none ${inputSurface}`}
                >
                  <option value="Nmap">Nmap</option>
                  <option value="Nuclei">Nuclei</option>
                </select>
              </div>
              <div>
                <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>Reader revision</label>
                <input
                  readOnly
                  value={selectedStep.revision}
                  className={`w-full px-3 py-2.5 rounded-xl border text-sm font-mono opacity-80 ${inputSurface}`}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>Primary input</label>
                <select
                  value={selectedStep.input}
                  onChange={(e) => updateSelectedStep({ input: e.target.value })}
                  className={`w-full px-3 py-2.5 rounded-xl border text-sm outline-none ${inputSurface}`}
                >
                  <option>Office inventory.xml · Synthetic</option>
                  <option>Gateway templates.jsonl · Synthetic</option>
                  <option>Directory hosts.xml · Vault upload</option>
                </select>
              </div>
            </div>

            {/* Reading Options Box */}
            <div className={`rounded-xl border p-4 space-y-4 ${subSurface}`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-cyan-400">Reading Options</span>
                <button
                  onClick={() => {
                    updateSelectedStep({
                      sections: selectedStep.publishedSections,
                      missingFields: 'Flag for review'
                    });
                    showToast('Reading options reset to published contract', 'cyan');
                  }}
                  className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-lg border hover:border-cyan-400 cursor-pointer ${cardSurface}`}
                >
                  <RotateCcw className="w-3 h-3" />
                  {t.resetPublished}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className={`text-xs font-semibold ${mutedText}`}>Sections</label>
                    <span className="text-[11px] font-mono text-emerald-400">
                      Published · {selectedStep.publishedSections}
                    </span>
                  </div>
                  <select
                    value={selectedStep.sections}
                    onChange={(e) => updateSelectedStep({ sections: e.target.value })}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-medium outline-none ${inputSurface}`}
                  >
                    <option>Hosts</option>
                    <option>Hosts and services</option>
                    <option>All findings</option>
                  </select>
                </div>

                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>Missing fields</label>
                  <select
                    value={selectedStep.missingFields}
                    onChange={(e) => updateSelectedStep({ missingFields: e.target.value })}
                    className={`w-full px-3 py-2 rounded-xl border text-xs font-medium outline-none ${inputSurface}`}
                  >
                    <option>Flag for review</option>
                    <option>Partial review</option>
                    <option>Reject file</option>
                  </select>
                </div>

                <div className="sm:col-span-2 flex items-center justify-between p-3 rounded-xl border border-slate-700/30 bg-slate-500/5">
                  <div className="flex items-center gap-2">
                    <Lock className="w-4 h-4 text-cyan-400" />
                    <div>
                      <div className="text-xs font-semibold">Preserve source: Yes</div>
                      <div className={`text-[11px] ${mutedText}`}>Locked by local schema contract v1</div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-400">Locked</span>
                </div>
              </div>
            </div>

            {/* Wait for Completion Dependencies */}
            <div>
              <div className="flex items-center gap-2 text-xs font-bold mb-1">
                <GitBranch className="w-4 h-4 text-cyan-400" />
                Wait for completion
              </div>
              <p className={`text-xs mb-3 ${mutedText}`}>
                Leave unchecked for parallel independent execution. Circular links are automatically prevented.
              </p>
              <div className="flex flex-wrap gap-2">
                {pipelineSteps
                  .filter((s) => s.id !== selectedStep.id)
                  .map((other) => {
                    const otherNum = pipelineSteps.findIndex((x) => x.id === other.id) + 1;
                    const checked = selectedStep.waitFor.includes(other.id);
                    return (
                      <button
                        key={other.id}
                        onClick={() => {
                          const nextWait = checked
                            ? selectedStep.waitFor.filter((w) => w !== other.id)
                            : [...selectedStep.waitFor, other.id];
                          updateSelectedStep({ waitFor: nextWait });
                        }}
                        className={`inline-flex items-center gap-2 px-3 py-2 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                          checked
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                            : `${subSurface} ${mutedText}`
                        }`}
                      >
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border ${
                            checked ? 'bg-cyan-500 border-cyan-400 text-white' : 'border-slate-500'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                        #{otherNum} · {other.source}
                      </button>
                    );
                  })}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // RENDER: VIEW 6 — TOOL INTEGRATIONS & READERS (d04-1-jsonl & d04-1-xml)
  // ============================================================================
  const renderReaders = () => {
    const isJsonl = selectedReader === 'nuclei-jsonl';

    const jsonlDiffRows = [
      { setting: 'Format', before: 'JSONL', after: 'JSONL', changed: false },
      { setting: 'Contract', before: 'v1', after: 'v1', changed: false },
      { setting: 'Release', before: 'catalog-1.0', after: 'catalog-1.0', changed: false },
      { setting: 'Max bytes', before: '16,777,216', after: '16,777,216', changed: false },
      { setting: 'Required', before: 'template-id, matched-at', after: 'template-id, matched-at', changed: false },
      { setting: 'Invalid lines', before: 'Reject file · editable', after: `${nucleiInvalidLines} · editable`, changed: true },
      { setting: 'Index rejected', before: 'Yes · locked', after: 'Yes · locked', changed: false },
      { setting: 'Retain metadata', before: 'Yes · editable', after: 'Yes · editable', changed: false }
    ];

    return (
      <div className="space-y-6">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-cyan-400 font-medium mb-1">
              <span>Tool integrations</span>
              <span>·</span>
              <span>{isJsonl ? 'Nuclei Result templates' : 'Nmap Reading profiles'}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t.readersTitle}</h1>
            <p className={`text-sm mt-1 ${mutedText}`}>{t.readersSub}</p>
          </div>

          <button
            onClick={() => showToast('Reader registration wizard ready', 'cyan')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-cyan-500 to-sky-600 text-white shadow-[0_4px_14px_rgba(6,182,212,0.28)] cursor-pointer self-start"
          >
            <Plus className="w-3.5 h-3.5" />
            Register reader
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Master List: Readers & Revisions */}
          <div className={`lg:col-span-4 rounded-2xl border p-4 space-y-5 h-fit ${cardSurface}`}>
            <div>
              <div className={`text-xs font-bold uppercase tracking-wider mb-3 ${mutedText}`}>Readers (2)</div>
              <div className="space-y-2">
                {[
                  { id: 'nuclei-jsonl', name: 'Nuclei JSONL', sub: 'nuclei-jsonl · Enabled', icon: FileJson, tone: 'indigo' },
                  { id: 'nmap-xml', name: 'Nmap XML', sub: 'nmap-xml · Enabled', icon: Code2, tone: 'cyan' }
                ].map((r) => {
                  const Icon = r.icon;
                  const active = selectedReader === r.id;
                  return (
                    <button
                      key={r.id}
                      onClick={() => {
                        setSelectedReader(r.id);
                        setReaderMode(r.id === 'nuclei-jsonl' ? 'diff' : 'edit');
                      }}
                      className={`w-full p-3.5 rounded-xl border text-start flex items-center gap-3 transition-all cursor-pointer ${
                        active
                          ? 'border-cyan-400 bg-cyan-500/10 shadow-[0_0_16px_rgba(6,182,212,0.12)]'
                          : `${subSurface} hover:border-slate-500/50`
                      }`}
                    >
                      <div className={`w-9 h-9 rounded-lg flex items-center justify-center ${active ? 'bg-cyan-500/20 text-cyan-400' : 'bg-slate-500/10 text-slate-400'}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-sm">{r.name}</div>
                        <div className={`text-[11px] font-mono ${mutedText}`}>{r.sub}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={`pt-4 border-t ${subtleBorder}`}>
              <div className={`text-xs font-bold uppercase tracking-wider mb-3 flex items-center gap-1.5 ${mutedText}`}>
                <History className="w-3.5 h-3.5" /> Revisions
              </div>
              <div className="space-y-2">
                <div className="p-3 rounded-xl border border-cyan-500/40 bg-cyan-500/10 flex items-center justify-between text-xs">
                  <span className="font-bold">{isJsonl ? 'Revision 2' : 'Revision 1'}</span>
                  <span className={`px-2 py-0.5 rounded-md font-semibold ${nucleiPublished && isJsonl ? 'bg-emerald-500/20 text-emerald-400' : 'bg-amber-500/20 text-amber-400'}`}>
                    {nucleiPublished && isJsonl ? 'Published' : 'Draft'}
                  </span>
                </div>
                {isJsonl && (
                  <div className={`p-3 rounded-xl border flex items-center justify-between text-xs ${subSurface}`}>
                    <span className="font-medium">Revision 1</span>
                    <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-400 font-semibold">
                      Published
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Detail Panel: Diff Table OR Edit Draft Form + Live Synthetic Preview */}
          <div className={`lg:col-span-8 rounded-2xl border p-5 space-y-5 ${cardSurface}`}>
            <div className={`pb-4 border-b flex flex-wrap items-center justify-between gap-3 ${subtleBorder}`}>
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-lg font-bold">{isJsonl ? 'Nuclei JSONL' : 'Nmap XML'}</h2>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
                    <Activity className="w-3 h-3" /> Enabled
                  </span>
                </div>
                <p className={`text-xs mt-1 font-mono ${mutedText}`}>
                  Contract v1 · Local package catalog-1.0 · Max 16 MiB
                </p>
              </div>

              <div className={`inline-flex p-1 rounded-xl border ${subSurface}`}>
                <button
                  onClick={() => setReaderMode('diff')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    readerMode === 'diff' ? 'bg-cyan-500/20 text-cyan-400' : mutedText
                  }`}
                >
                  Revision Diff
                </button>
                <button
                  onClick={() => setReaderMode('edit')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    readerMode === 'edit' ? 'bg-cyan-500/20 text-cyan-400' : mutedText
                  }`}
                >
                  Edit Draft
                </button>
              </div>
            </div>

            {readerMode === 'diff' ? (
              <div className={`rounded-xl border overflow-hidden ${subtleBorder}`}>
                <table className="w-full text-start border-collapse text-xs">
                  <thead>
                    <tr className={`${subSurface} border-b ${subtleBorder} ${mutedText}`}>
                      <th className="py-3 px-4 text-start font-semibold">Setting</th>
                      <th className="py-3 px-4 text-start font-semibold">Before · Rev 1</th>
                      <th className="py-3 px-4 text-start font-semibold">After · Rev 2</th>
                    </tr>
                  </thead>
                  <tbody className={`divide-y ${dark ? 'divide-slate-800/70' : 'divide-slate-200/80'}`}>
                    {jsonlDiffRows.map((row) => (
                      <tr
                        key={row.setting}
                        className={row.changed ? (dark ? 'bg-indigo-500/15' : 'bg-indigo-50/80') : ''}
                      >
                        <td className="py-3 px-4 font-semibold">
                          <div className="flex items-center gap-2">
                            <span>{row.setting}</span>
                            {row.changed && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-500/25 text-indigo-300">
                                Changed
                              </span>
                            )}
                          </div>
                        </td>
                        <td className={`py-3 px-4 font-mono ${row.changed ? 'text-rose-400 line-through opacity-80' : mutedText}`}>
                          {row.before}
                        </td>
                        <td className={`py-3 px-4 font-mono font-semibold ${row.changed ? 'text-emerald-400' : ''}`}>
                          {row.after}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className={`p-3 rounded-xl border ${subSurface}`}>
                    <div className={`text-[11px] ${mutedText}`}>File format</div>
                    <div className="font-mono font-bold text-sm text-cyan-400 mt-0.5">{isJsonl ? 'JSONL' : 'XML'}</div>
                  </div>
                  <div className={`p-3 rounded-xl border ${subSurface}`}>
                    <div className={`text-[11px] ${mutedText}`}>Contract</div>
                    <div className="font-mono font-bold text-sm text-cyan-400 mt-0.5">v1</div>
                  </div>
                  <div className={`p-3 rounded-xl border ${subSurface}`}>
                    <div className={`text-[11px] ${mutedText}`}>Local package</div>
                    <div className="font-mono font-bold text-sm text-cyan-400 mt-0.5">catalog-1.0</div>
                  </div>
                </div>

                <div>
                  <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>
                    Maximum file size in bytes · Up to 16 MiB
                  </label>
                  <input
                    value={nmapMaxBytes}
                    onChange={(e) => setNmapMaxBytes(e.target.value)}
                    className={`w-full px-3.5 py-2.5 rounded-xl border text-sm font-mono outline-none ${inputSurface}`}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>
                      {isJsonl ? 'Invalid lines policy' : 'Sections'}
                    </label>
                    {isJsonl ? (
                      <select
                        value={nucleiInvalidLines}
                        onChange={(e) => setNucleiInvalidLines(e.target.value)}
                        className={`w-full px-3 py-2.5 rounded-xl border text-sm outline-none ${inputSurface}`}
                      >
                        <option>Partial review</option>
                        <option>Reject file</option>
                        <option>Skip invalid lines</option>
                      </select>
                    ) : (
                      <select
                        value={nmapSections}
                        onChange={(e) => setNmapSections(e.target.value)}
                        className={`w-full px-3 py-2.5 rounded-xl border text-sm outline-none ${inputSurface}`}
                      >
                        <option>Hosts and services</option>
                        <option>Hosts only</option>
                        <option>Full XML tree</option>
                      </select>
                    )}
                    <label className="inline-flex items-center gap-2 mt-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={nmapAllowSections}
                        onChange={(e) => setNmapAllowSections(e.target.checked)}
                        className="accent-cyan-500 rounded"
                      />
                      <span className={mutedText}>Allow analyst changes</span>
                    </label>
                  </div>

                  <div>
                    <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>Missing fields</label>
                    <select
                      value={nmapMissingFields}
                      onChange={(e) => setNmapMissingFields(e.target.value)}
                      className={`w-full px-3 py-2.5 rounded-xl border text-sm outline-none ${inputSurface}`}
                    >
                      <option>Flag for review</option>
                      <option>Drop incomplete record</option>
                      <option>Fail job immediately</option>
                    </select>
                    <label className="inline-flex items-center gap-2 mt-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={nmapAllowMissing}
                        onChange={(e) => setNmapAllowMissing(e.target.checked)}
                        className="accent-cyan-500 rounded"
                      />
                      <span className={mutedText}>Allow analyst changes</span>
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* Live Synthetic Preview Simulator */}
            <div data-terminal className="rounded-xl border border-cyan-500/25 bg-[#050A14] text-slate-200 overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-semibold text-cyan-400 flex items-center gap-2">
                  <Terminal className="w-3.5 h-3.5" />
                  {t.syntheticPreview}
                </span>
                <span className="text-[11px] text-slate-400">Example only · No file processed</span>
              </div>
              <div className="p-4 space-y-3">
                <pre className="p-3 rounded-lg bg-[#0B1426] border border-slate-800 font-mono text-xs text-cyan-300 overflow-x-auto">
                  {isJsonl ? `{"template-id":"sample-02"}` : `<host><status state="up"/></host>`}
                </pre>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500 text-[11px]">Present</div>
                    <div className="font-mono font-semibold text-emerald-400 mt-0.5">
                      {isJsonl ? 'template-id' : 'host.status'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 text-[11px]">Missing</div>
                    <div className="font-mono font-semibold text-amber-400 mt-0.5">
                      {isJsonl ? 'matched-at' : 'host.address'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500 text-[11px]">Location</div>
                    <div className="font-mono font-semibold mt-0.5">{isJsonl ? 'Line 2' : 'Host 2'}</div>
                  </div>
                  <div>
                    <div className="text-slate-500 text-[11px]">Evaluated Policy</div>
                    <div className="font-semibold text-cyan-300 mt-0.5">
                      {isJsonl
                        ? nucleiInvalidLines === 'Partial review'
                          ? 'Index & review valid'
                          : nucleiInvalidLines
                        : nmapMissingFields}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Footer Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400 font-medium">
                <CheckCircle2 className="w-4 h-4" />
                {t.compatibleSettings}
              </span>
              <button
                onClick={() => {
                  if (isJsonl && readerMode === 'diff') {
                    setNucleiPublished(true);
                    showToast('Revision 2 published cleanly (existing references preserved)', 'emerald');
                  } else {
                    showToast('Reader draft settings saved', 'emerald');
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-cyan-500 to-sky-600 text-white shadow-[0_4px_16px_rgba(6,182,212,0.3)] hover:brightness-110 transition-all cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                {readerMode === 'diff' ? t.publishRevision : t.saveDraft}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // RENDER: VIEW 10 — REPORT STUDIO (REVIEWER FOCUS)
  // ============================================================================
  const renderReportStudio = () => {
    const openCount = findings.filter((f) => f.status !== 'Resolved').length;

    const exportMarkdown = () => {
      let md = `# ${reportConfig.title}\n\n- Engagement: Cedar Trading · ENG-01\n- Total Findings: ${findings.length} (${openCount} open)\n\n`;
      if (reportConfig.includeFindings) {
        findings.forEach((f, idx) => {
          md += `### ${idx + 1}. ${f.title} (${f.severity} · ${f.status})\n- Asset: \`${f.asset}\` (${f.ip})\n- Source: ${f.source} · Evidence: ${f.evidenceId}\n\n`;
        });
      }
      handleCopy(md, 'rpt-md');
    };

    return (
      <div className="space-y-6">
        <div>
          <div className="flex items-center gap-2 text-xs text-cyan-400 font-medium mb-1">
            <span>Cedar Trading · ENG-01</span>
            <span>·</span>
            <span>Reviewer Sign-off & Delivery</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{t.reportsTitle}</h1>
          <p className={`text-sm mt-1 ${mutedText}`}>{t.reportsSub}</p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left Builder Config */}
          <div className={`xl:col-span-4 rounded-2xl border p-5 space-y-4 h-fit ${cardSurface}`}>
            <h2 className="font-bold text-sm">{isRtl ? 'إعدادات التقرير' : 'Report Configuration'}</h2>
            <div>
              <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>Report Title</label>
              <input
                value={reportConfig.title}
                onChange={(e) => setReportConfig((prev) => ({ ...prev, title: e.target.value }))}
                className={`w-full px-3.5 py-2 rounded-xl border text-xs font-medium outline-none ${inputSurface}`}
              />
            </div>
            <div>
              <label className={`block text-xs font-semibold mb-1.5 ${mutedText}`}>Template Format</label>
              <select
                value={reportConfig.type}
                onChange={(e) => setReportConfig((prev) => ({ ...prev, type: e.target.value }))}
                className={`w-full px-3.5 py-2 rounded-xl border text-xs font-medium outline-none ${inputSurface}`}
              >
                <option value="executive">Executive Summary Report</option>
                <option value="technical">Technical Engineering Report</option>
                <option value="audit">Compliance & Custody Audit</option>
              </select>
            </div>

            <div className="space-y-2 pt-1">
              {[
                ['includeSummary', 'Executive Summary & Scope'],
                ['includeSeverityMatrix', 'Severity Distribution Matrix'],
                ['includeFindings', 'Deduplicated Findings & Evidence'],
                ['includeRemediation', 'Analyst Notes & Remediation']
              ].map(([key, label]) => (
                <label key={key} className={`p-2.5 rounded-xl border flex items-center gap-2.5 text-xs cursor-pointer ${subSurface}`}>
                  <input
                    type="checkbox"
                    checked={reportConfig[key]}
                    onChange={(e) => setReportConfig((prev) => ({ ...prev, [key]: e.target.checked }))}
                    className="accent-cyan-500"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>

            <div className="pt-2 space-y-2">
              <button
                onClick={exportMarkdown}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-sky-600 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                {isRtl ? 'نسخ التقرير بصيغة Markdown' : 'Copy Report as Markdown'}
              </button>
              <button
                onClick={() => window.print()}
                className={`w-full py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer ${subSurface}`}
              >
                <Printer className="w-3.5 h-3.5" />
                {isRtl ? 'طباعة / تصدير PDF' : 'Print / Save PDF'}
              </button>
            </div>
          </div>

          {/* Right Live Document Preview */}
          <div data-sample-paper className={`xl:col-span-8 rounded-2xl border p-6 sm:p-8 space-y-6 ${cardSurface}`}>
            <div className={`pb-5 border-b flex flex-wrap items-start justify-between gap-4 ${subtleBorder}`}>
              <div>
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/25 text-[11px] font-bold uppercase">
                  {reportConfig.type} · Confidential
                </span>
                <h2 className="text-xl font-bold mt-2">{reportConfig.title}</h2>
                <p className={`text-xs mt-1 font-mono ${mutedText}`}>
                  Generated 2026-12-26 · Scope: Cedar Trading Internal RFC1918 VLANs
                </p>
              </div>
              <div className={`text-end font-mono text-xs ${mutedText}`}>
                <div className="font-bold text-cyan-400">KASHIF AI</div>
                <div>REF: RPT-142-Q4</div>
              </div>
            </div>

            {reportConfig.includeSummary && (
              <section className="space-y-2">
                <h3 className="text-sm font-bold text-cyan-400">1. Executive Summary</h3>
                <p className={`text-xs sm:text-sm leading-relaxed ${mutedText}`}>
                  Sandboxed assessment runs across 3 authorized internal VLANs identified{' '}
                  <strong className={dark ? 'text-white' : 'text-slate-900'}>{findings.length}</strong> sample tracked findings (
                  <strong className={dark ? 'text-white' : 'text-slate-900'}>{openCount}</strong> requiring active remediation) from
                  36 total engagement records.
                </p>
              </section>
            )}

            {reportConfig.includeSeverityMatrix && (
              <section className="space-y-3">
                <h3 className="text-sm font-bold text-cyan-400">2. Risk Distribution</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                  {['Critical', 'High', 'Medium', 'Low'].map((sev) => (
                    <div key={sev} className={`p-3 rounded-xl border ${subSurface}`}>
                      <div className={`text-xs font-semibold ${getSeverityBadge(sev, dark)} inline-block px-2 py-0.5 rounded-md border`}>
                        {sev}
                      </div>
                      <div className="text-2xl font-bold font-mono mt-1.5">{severityCounts[sev]}</div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {reportConfig.includeFindings && (
              <section className="space-y-3">
                <h3 className="text-sm font-bold text-cyan-400">3. Verified Findings & Custody Receipts</h3>
                <div className="space-y-2.5">
                  {findings.slice(0, 5).map((f) => (
                    <div key={f.id} className={`p-3.5 rounded-xl border space-y-1.5 ${subSurface}`}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-xs sm:text-sm">
                          {f.id} · {f.title}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-md border ${getSeverityBadge(f.severity, dark)}`}>
                            {f.severity}
                          </span>
                          <span className={`text-xs ${mutedText}`}>{f.status}</span>
                        </div>
                      </div>
                      <div className={`text-[11px] font-mono ${mutedText}`}>
                        Asset: {f.asset} ({f.ip}) · Source: {f.source} · Receipt: {f.evidenceId}
                      </div>
                      {reportConfig.includeRemediation && (
                        <div className="text-xs text-emerald-400 pt-1">
                          Reviewer note: {savedNote && f.id === activeFinding.id ? savedNote : f.excerptAr}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        </div>
      </div>
    );
  };

  // ============================================================================
  // 6. MAIN UNIFIED SHELL RENDER (SIDEBAR + TOPBAR + CONTENT + MODALS)
  // ============================================================================
  return (
    <div data-appearance={dark?"dark":"light"} dir={isRtl ? 'rtl' : 'ltr'} className={`min-h-screen flex transition-colors duration-300 ${bgCanvas}`}>
      <style>{`
        body {
          font-family: ${isRtl ? "'IBM Plex Sans Arabic', 'Inter Variable', sans-serif" : "'Inter Variable', 'IBM Plex Sans Arabic', sans-serif"};
        }
        .font-mono {
          font-family: 'JetBrains Mono Variable', ui-monospace, SFMono-Regular, monospace;
        }
      `}</style>

      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs lg:hidden"
        />
      )}

      {/* UNIFIED SIDEBAR NAVIGATION */}
      <aside
        className={`fixed lg:sticky top-0 z-50 h-screen flex flex-col border-e transition-all duration-300 ${bgSidebar} ${
          sidebarCollapsed ? 'w-20' : 'w-64'
        } ${
          mobileMenuOpen
            ? 'translate-x-0'
            : isRtl
            ? 'translate-x-full lg:translate-x-0'
            : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Brand Header */}
        <div className={`h-16 px-4 flex items-center justify-between border-b ${subtleBorder}`}>
          <KashifLogo collapsed={sidebarCollapsed} subtitle={t.brandSub} />
          <button
            aria-label={isRtl?'تبديل القائمة':'Toggle sidebar'}
            aria-expanded={!sidebarCollapsed}
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            className={`hidden lg:flex p-1.5 rounded-lg border hover:text-cyan-400 transition-colors cursor-pointer ${subtleBorder} ${mutedText}`}
          >
            {sidebarCollapsed ? (
              <ChevronRight className={`w-4 h-4 ${isRtl ? 'rotate-180' : ''}`} />
            ) : (
              <ChevronLeft className={`w-4 h-4 ${isRtl ? 'rotate-180' : ''}`} />
            )}
          </button>
          <button
            aria-label={isRtl?'إغلاق القائمة':'Close menu'} onClick={() => setMobileMenuOpen(false)}
            className={`lg:hidden p-1.5 rounded-lg ${mutedText}`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Active Engagement Context Switcher */}
        {!sidebarCollapsed && (
          <div className="px-3.5 pt-4">
            <button
              onClick={() => navigateTo('dashboard')}
              className={`w-full p-3 rounded-xl border text-start flex items-center justify-between gap-2 transition-all hover:border-cyan-500/40 cursor-pointer ${subSurface}`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400 flex-shrink-0">
                  <Server className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold truncate">Cedar Trading</div>
                  <div className={`text-[11px] font-mono truncate ${mutedText}`}>Engagement 142</div>
                </div>
              </div>
              <ChevronRight className={`w-3.5 h-3.5 ${mutedText} ${isRtl ? 'rotate-180' : ''}`} />
            </button>
          </div>
        )}

        {/* Navigation Links */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {navGroups.map((group) => (
            <div key={group.label}>
              {!sidebarCollapsed && (
                <div className={`px-3 mb-2 text-[10px] font-bold uppercase tracking-widest ${mutedText}`}>
                  {group.label}
                </div>
              )}
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = activeView === item.id;
                  return (
                    <button
                      key={item.id}
                      data-view={item.id} onClick={() => navigateTo(item.id)}
                      title={sidebarCollapsed ? item.label : undefined}
                      className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                        active
                          ? 'bg-gradient-to-r from-cyan-500/20 to-sky-500/10 text-cyan-400 border border-cyan-500/30 shadow-[0_0_15px_rgba(6,182,212,0.12)]'
                          : `${mutedText} border border-transparent hover:text-cyan-400 ${
                              dark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-100'
                            }`
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Icon className="w-4 h-4 flex-shrink-0" />
                        {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                      </div>
                      {!sidebarCollapsed && item.badge && (
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md ${
                            active ? 'bg-cyan-500/25 text-cyan-300' : dark ? 'bg-slate-800 text-slate-400' : 'bg-slate-200 text-slate-600'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Quick Views (from d02-findings sidebar) */}
          {!sidebarCollapsed && (
            <div>
              <div className={`px-3 mb-2 text-[10px] font-bold uppercase tracking-widest ${mutedText}`}>
                {t.quickViews}
              </div>
              <div className="space-y-1">
                <button
                  onClick={() =>
                    navigateTo('findings', () => {
                      setQuickFilter('Bookmarked');
                      setSelectedSeverity('All');
                    })
                  }
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${mutedText} hover:text-cyan-400`}
                >
                  <span className="flex items-center gap-2.5">
                    <Bookmark className="w-3.5 h-3.5" /> {t.bookmarked}
                  </span>
                  <span className="font-mono text-[11px]">{findings.filter((f) => f.bookmarked).length}</span>
                </button>
                <button
                  onClick={() =>
                    navigateTo('findings', () => {
                      setQuickFilter('In review');
                      setSelectedSeverity('All');
                    })
                  }
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${mutedText} hover:text-cyan-400`}
                >
                  <span className="flex items-center gap-2.5">
                    <Eye className="w-3.5 h-3.5" /> {t.inReview}
                  </span>
                  <span className="font-mono text-[11px]">{findings.filter(f => f.status === 'In review').length}</span>
                </button>
              </div>
            </div>
          )}
        </nav>

        {/* System Status Footer */}
        <div className={`p-3.5 border-t ${subtleBorder}`}>
          <div className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${subSurface}`}>
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] flex-shrink-0 animate-pulse" />
              {!sidebarCollapsed && (
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold truncate">{t.apiConnected}</div>
                  <div className={`text-[10px] font-mono ${mutedText}`}>Checked {lastSynced}</div>
                </div>
              )}
            </div>
            {!sidebarCollapsed && (
              <button
                onClick={handleSyncNow}
                className={`p-1 rounded-lg hover:text-cyan-400 cursor-pointer ${mutedText}`}
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* MAIN CONTENT AREA */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Glassmorphic Top Command Header */}
        <header className={`sticky top-0 z-30 h-16 px-4 sm:px-6 border-b backdrop-blur-md flex items-center justify-between gap-3 ${bgTopbar}`}>
          <div className="flex items-center gap-3 flex-1 max-w-xl">
            <button
              aria-label={isRtl?'فتح القائمة':'Open menu'} onClick={() => setMobileMenuOpen(true)}
              className={`lg:hidden p-2 rounded-xl border ${subtleBorder}`}
            >
              <Menu className="w-4 h-4" />
            </button>

            <div className="relative flex-1 hidden sm:block">
              <Search className={`w-4 h-4 absolute top-1/2 -translate-y-1/2 ${isRtl ? 'right-3.5' : 'left-3.5'} ${mutedText}`} />
              <input
                value={globalQuery}
                onChange={(e) => setGlobalQuery(e.target.value)}
                placeholder={t.searchPlaceholder}
                className={`w-full text-xs py-2.5 rounded-xl border outline-none transition-all ${
                  isRtl ? 'pr-10 pl-4' : 'pl-10 pr-4'
                } ${inputSurface}`}
              />
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Live Pulse Chip */}
            <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 " />
              {isRtl ? 'عرض تجريبي' : 'Sample data'}
            </span>

            {/* Language Switcher (EN / AR) */}
            <button
              data-language onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-semibold hover:border-cyan-500/40 transition-all cursor-pointer ${subSurface}`}
              title="Toggle Arabic / English"
            >
              <Globe className="w-3.5 h-3.5 text-cyan-400" />
              <span>{lang === 'en' ? 'العربية' : 'EN'}</span>
            </button>

            {/* Theme Switcher */}
            <button
              data-theme-toggle onClick={() => setDark(!dark)}
              className={`p-2 rounded-xl border hover:border-cyan-500/40 transition-all cursor-pointer ${subSurface}`}
              title="Toggle Light / Dark theme"
            >
              {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
            </button>

            {/* Notifications */}
            <button
              onClick={() => showToast('2 new telemetry events in Cedar Trading · ENG-01', 'cyan')}
              className={`relative p-2 rounded-xl border hover:border-cyan-500/40 transition-all cursor-pointer ${subSurface}`}
            >
              <Bell className="w-4 h-4" />
              <span className="absolute -top-1 -end-1 w-4 h-4 rounded-full bg-cyan-500 text-white text-[10px] font-bold flex items-center justify-center">
                2
              </span>
            </button>

            {/* User Profile Pill */}
            <button
              onClick={() => setRole(role === 'analyst' ? 'manager' : role === 'manager' ? 'reviewer' : 'analyst')}
              title="Click to cycle role (Analyst / Manager / Reviewer)"
              className={`flex items-center gap-2.5 ps-1.5 pe-3 py-1 rounded-xl border hover:border-cyan-500/40 transition-all cursor-pointer ${subSurface}`}
            >
              <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-cyan-400 to-sky-600 text-white text-xs font-bold flex items-center justify-center">
                {roleConfig.initials}
              </div>
              <div className="hidden md:block text-start">
                <div className="text-xs font-bold leading-none">{roleConfig.user}</div>
                <div className={`text-[10px] mt-0.5 ${mutedText}`}>{roleConfig.roleBadge}</div>
              </div>
            </button>
          </div>
        </header>

        {/* Active View Viewport */}
        <main data-current={activeView} className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1600px] w-full mx-auto">
          <p className={`mb-3 text-xs ${dark?"text-cyan-300":"text-cyan-700"}`}>{isRtl ? 'بيانات تجريبية · التغييرات مؤقتة' : 'Sample workspace · Changes are temporary'}</p>
          {activeView === 'dashboard' && renderDashboard()}
          {activeView === 'findings' && renderFindings()}
          {activeView === 'evidence' && renderEvidence()}
          {activeView === 'reports' && renderReportStudio()}
          {activeView === 'scan_launch' && <StaticPreview view={activeView} rtl={isRtl} surface={cardSurface} />}
          {activeView === 'operations' && renderOperations()}
          {activeView === 'composer' && renderComposer()}
          {activeView === 'scan_profiles' && <StaticPreview view={activeView} rtl={isRtl} surface={cardSurface} />}
          {activeView === 'engines' && <StaticPreview view={activeView} rtl={isRtl} surface={cardSurface} />}
          {activeView === 'readers' && renderReaders()}
        </main>
      </div>

      {/* UNSAVED CHANGES GUARD MODAL (Redesigned from d02-guard.png) */}
      {pendingNavigation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-md">
          <div className={`w-full max-w-md rounded-2xl border p-6 shadow-2xl ${cardSurface}`}>
            <div className="flex items-start gap-3.5">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 flex-shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold">{t.unsavedTitle}</h3>
                <p className={`text-xs leading-relaxed mt-1.5 ${mutedText}`}>{t.unsavedBody}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 mt-6">
              <button
                onClick={() => setPendingNavigation(null)}
                className={`px-3.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer ${subSurface}`}
              >
                {t.stayHere}
              </button>
              <button
                onClick={() => {
                  const target = pendingNavigation;
                  setDraftNote(savedNote);
                  setPendingNavigation(null);
                  setActiveView(target.targetView);
                  if (target.extraCallback) target.extraCallback();
                }}
                className="px-3.5 py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400 text-xs font-semibold hover:bg-rose-500/20 cursor-pointer"
              >
                {t.discard}
              </button>
              <button
                onClick={() => {
                  const target = pendingNavigation;
                  setSavedNote(draftNote);
                  setPendingNavigation(null);
                  setActiveView(target.targetView);
                  if (target.extraCallback) target.extraCallback();
                  showToast('Note saved before leaving', 'emerald');
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-cyan-500 to-sky-600 text-white shadow-[0_4px_14px_rgba(6,182,212,0.3)] cursor-pointer"
              >
                {t.saveAndLeave}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IN-APP TOAST NOTIFICATION */}
      {toast && (
        <div className="fixed bottom-5 end-5 z-50 animate-bounce">
          <div
            className={`px-4 py-3 rounded-xl border shadow-2xl backdrop-blur-md flex items-center gap-2.5 text-xs font-semibold ${
              dark ? 'bg-[#0D1628]/95 border-cyan-500/40 text-slate-100' : 'bg-white border-cyan-500/40 text-slate-900'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                toast.tone === 'emerald' ? 'bg-emerald-400' : toast.tone === 'amber' ? 'bg-amber-400' : 'bg-cyan-400'
              }`}
            />
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );

}

function StaticPreview({view,rtl,surface}) {
  const pages = {
    scan_launch: [Radar, 'Launch scan', 'إطلاق الفحص', ['Engagement','Profile','Scope'], ['التكليف','الملف','النطاق']],
    scan_profiles: [Sliders, 'Profile editor','محرر الملفات', ['Name','Description','Revision'],['الاسم','الوصف','الإصدار']],
    engines: [Box,'Engines & templates','المحركات والقوالب',['Engine','Status','Template library'],['المحرك','الحالة','مكتبة القوالب']]
  };
  const [Icon,en,ar,labels,arabic]=pages[view];
  const values = {
    scan_launch: ['Cedar Trading · ENG-01', rtl?'مراجعة سنوية':'Annual review', rtl?'غير محدد':'Not set'],
    scan_profiles: [rtl?'المكتب':'Office', rtl?'نموذج للعرض':'Sample profile', 'v1'],
    engines: [rtl?'غير متصل':'Disconnected', rtl?'غير نشط':'Inactive', rtl?'فارغة':'Empty']
  }[view];
  return <section>
    <h1 className="flex items-center gap-3 text-2xl font-bold"><Icon className="text-cyan-400"/>{rtl?ar:en}</h1>
    <div className={`mt-6 rounded-2xl border p-6 ${surface}`}>
      <p className="flex items-center gap-2 text-sm"><Lock size={16}/>{rtl?'معاينة مرئية فقط · لا يوجد اتصال بمحرك':'Visual preview only · No engine connected'}</p>
      <div className="mt-6 grid gap-4 sm:grid-cols-3">{(rtl?arabic:labels).map((label,i)=>
        <div key={label} className="rounded-xl border border-slate-500/30 p-4 text-sm">{label}<div className="mt-3 text-base font-semibold">{values[i]}</div></div>)}</div>
    </div>
    <div className={`mt-5 rounded-2xl border p-6 ${surface}`}>
      <h2 className="flex gap-2 font-semibold"><History size={18}/>{rtl?'سجل النشاط':'Activity history'}</h2>
      <div className="mt-5 rounded-xl border border-dashed border-slate-500/40 p-12 text-center text-sm">
        {rtl?'لا توجد أحداث في هذه المعاينة':'No events in this preview'}
      </div>
    </div>
  </section>;
}
createRoot(document.getElementById('root')).render(<App/>);
