import {useSyncExternalStore} from "react";
import {Languages} from "lucide-react";
import "./locale.css";

// Translate application copy only. API keys, user text and evidence are never dictionary inputs.
const ar:Record<string,string>={
  "Ready":"جاهز",
  "Disabled":"معطّل",
  "Unknown":"غير معروف",
  "Unavailable":"غير متاح",
  "Degraded":"أداء متراجع",
  "Stale":"قديم",
  "Managers":"المديرون",
  "Analysts":"المحللون",
  "Reviewers":"المراجعون",
  "Schedules":"الجداول",
  "Retention":"الاحتفاظ",
  "Recovery":"الاستعادة",
  "Imports":"الاستيراد",
  "References":"المراجع",
  "Suggestions":"الاقتراحات",
  "Deadlines":"المهل",
  "Responsibility":"المسؤولية",
  "Deadline":"المهلة",
  "Risk":"المخاطر",
  "Proof":"الإثبات",
  "History":"السجل",
  "Assets & services":"الأصول والخدمات",
  "Asset":"الأصل",
  "asset":"أصل",
  "assets":"أصول",
  "of":"من",
  "Last observed":"آخر رصد",
  "Observed":"مرصود",
  "observed":"مرصود",
  "inferred":"مستنتج",
  "Inferred":"مستنتج",
  "inferred link":"رابط مستنتج",
  "observed link":"رابط مرصود",
  "Not recorded":"غير مسجل",
  "Services":"الخدمات",
  "Search services":"البحث في الخدمات",
  "Port, transport, product or version":"المنفذ أو البروتوكول أو المنتج أو الإصدار",
  "No matches · Clear search":"لا توجد نتائج · مسح البحث",
  "Software not reported":"البرنامج غير مذكور",
  "Unnamed service":"خدمة بلا اسم",
  "All host fields":"جميع حقول الجهاز",
  "Service unavailable for this asset.":"الخدمة غير متوفرة لهذا الأصل.",
  "No open service with a documented transport and port in the applied readings.":"لا توجد خدمة مفتوحة موثّقة بالبروتوكول والمنفذ في القراءات المعتمدة.",
  "Identity is tied to this source record. Matching addresses are kept separate.":"ترتبط الهوية بسجل المصدر. تبقى العناوين المتطابقة منفصلة.",
  "View findings":"عرض النتائج",
  "View evidence":"عرض الأدلة",
  "View current evidence":"عرض الأدلة الحالية",
  "This source is no longer linked to the selection.":"لم يعد المصدر مرتبطًا باختيارك.",
  "Checking service evidence…":"جارٍ التحقق من أدلة الخدمة…",
  "Retry":"إعادة المحاولة",
  "Refresh":"تحديث",
  "Back to asset":"العودة إلى الأصل",
  "Source observation":"المشاهدة الأصلية",
  "Verifying source…":"جارٍ التحقق من المصدر…",
  "Observation unavailable. Check your assignment.":"المشاهدة غير متاحة. تحقّق من التكليف.",
  "Locator unavailable":"موضع المصدر غير متاح",
  "Type":"النوع",
  "Basis":"الأساس",
  "Sources":"المصادر",
  "From → To":"من ← إلى",
  "Documented relationships":"العلاقات الموثّقة",
  "No documented relationships in this selection.":"لا توجد علاقات موثّقة ضمن التحديد.",
  "No assets yet":"لا توجد أصول بعد",
  "Open Evidence and review a saved reading. Only applied readings contribute to this inventory.":"راجع القراءة المحفوظة في الأدلة. تظهر هنا الأصول من القراءات المعتمدة فقط.",
  "Applied readings":"القراءات المعتمدة",
  "Filter by address, name or ID":"البحث بالعنوان أو الاسم أو المعرّف",
  "Filter assets":"تصفية الأصول",
  "Map":"الخريطة",
  "Table":"الجدول",
  "No matching assets":"لا توجد أصول مطابقة",
  "Clear filters":"مسح المرشحات",
  "Previous":"السابق",
  "Next":"التالي",
  "Asset inventory":"جرد الأصول",
  "Relationships":"العلاقات",
  "Linked":"مرتبط",
  "No visible link":"لا رابط ظاهر",
  "Selected asset":"الأصل المحدد",
  "Selection unavailable":"الاختيار غير متاح",
  "Show all assets":"عرض جميع الأصول",
  "Zoom out":"تصغير",
  "Zoom in":"تكبير",
  "Fit":"ملاءمة",
  "Reset":"إعادة ضبط",
  "Scrollable asset map":"خريطة أصول قابلة للتمرير",
  "No supported links between these assets. Placement does not imply connectivity.":"لا توجد روابط مثبتة بين هذه الأصول. التقارب على الخريطة لا يثبت اتصالها.",
  "host":"جهاز",
  "endpoint":"نقطة اتصال",
  "Could not verify this asset.":"تعذّر التحقق من هذا الأصل.",
  "Inventory unavailable. Check your connection and assignment.":"الجرد غير متاح. تحقق من الاتصال والتكليف.",
  "Checking access to applied readings…":"جارٍ التحقق من صلاحية الوصول للقراءات المعتمدة…",
  "Sign in":"تسجيل الدخول","Sign out":"تسجيل الخروج","Login":"اسم المستخدم","Password":"كلمة المرور",
  "Please wait…":"يرجى الانتظار…","Change password":"تغيير كلمة المرور","Current password":"كلمة المرور الحالية",
  "New password":"كلمة المرور الجديدة","Confirm password":"تأكيد كلمة المرور الجديدة","Cancel":"إلغاء",
  "Use at least 15 characters. Sign in again after saving.":"استخدم 15 محرفًا على الأقل. سجّل الدخول مجددًا بعد الحفظ.",
  "Use your local kashif AI account.":"استخدم حسابك المحلي في كاشف AI.",
  "Sample workspace":"مساحة تجريبية","System readiness":"جاهزية النظام","Checking session…":"جارٍ التحقق من الجلسة…",
  "Network Security Assessment Platform":"منصة تقييم أمن الشبكات","Home":"الرئيسية","Dashboard":"لوحة المؤشرات",
  "Workspace":"مساحة العمل","Resources":"الموارد","Training":"التدريب","Administration":"الإدارة",
  "Clients & engagements":"العملاء والتكليفات","My engagements":"تكليفاتي","Follow-ups":"المتابعة",
  "File readers":"قارئات الملفات","Dictionary":"القاموس","Knowledge":"قاعدة المعرفة","Components":"المكوّنات",
  "Backups":"النسخ الاحتياطي","Employees":"الموظفون","Audit log":"سجل التدقيق","API explorer":"مستعرض API",
  "Training lab":"مختبر التدريب","Engagement":"التكليف","Engagements":"التكليفات","Task monitor":"متابعة المهمة",
  "New task":"مهمة جديدة","Account":"الحساب","Overview":"نظرة عامة","Tasks":"المهام","Operations":"العمليات",
  "Evidence":"الأدلة","Assets":"الأصول","Findings":"النتائج","Submissions":"المسودات","Reports":"التقارير",
  "Delivery & closure":"التسليم والإغلاق","Asset table":"جدول الأصول","Compare batches":"مقارنة الدفعات",
  "analyst":"محلل","manager":"مدير","reviewer":"مراجع","sections":"الأقسام","Language":"اللغة","Toggle sidebar":"تبديل القائمة الجانبية",
  "Open navigation":"فتح القائمة","Close navigation":"إغلاق القائمة","Skip to content":"انتقل للمحتوى",
  "Engagement sections":"أقسام التكليف","Platform":"المنصة","Mobile navigation":"التنقل"
};
const key="kashif.language";
function saved(){
  try{return localStorage.getItem(key)==="ar"?"ar":"en";}catch{return "en";}
}
let lang=saved();
function sync(){
  document.documentElement.lang=lang;
  document.documentElement.dir=lang==="ar"?"rtl":"ltr";
}
sync();
const subscribers=new Set<()=>void>();
function subscribe(update:()=>void){
  subscribers.add(update);
  return ()=>{subscribers.delete(update);};
}
function setLanguage(next:string){
  lang=next==="ar"?"ar":"en";
  sync();
  try{localStorage.setItem(key,lang);}catch{/* Session-only in restricted browsers. */}
  subscribers.forEach(update=>update());
}
const translate=(text:string)=>Object.hasOwn(ar,text)?ar[text]:text;
const english=(text:string)=>text;
export function useText(){
  return useSyncExternalStore(subscribe,()=>lang)==="ar"?translate:english;
}
export function Language(){
  const t=useText();
  return <label className="languageChoice"><Languages size={17} aria-hidden="true"/>
    <select data-language="" aria-label={t("Language")} value={lang} onChange={e=>setLanguage(e.target.value)}>
      <option value="en" lang="en">English</option><option value="ar" lang="ar">العربية</option>
    </select>
  </label>;
}
