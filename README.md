# kashif AI

الجيل الثاني · مستودع مستقل. [سجل التنفيذ](PROGRESS.md) · [مرجع التصميم](docs/README.md) · [المهام](docs/development/index.html) · [دليل تحقق التأسيس](tests/D01.1.md)

## التشغيل المحلي على Windows

تحتاج Python 3.12 وuv وNode وpnpm وDocker Desktop بحاويات Linux. إصدارات الاختبار والبصمات في دليلي [D01.1](tests/D01.1.md) و[D01.2](tests/D01.2.md). عند إعداد جهاز جديد، اجلب صورتي PostgreSQL وRabbitMQ بالمرجعين الكاملين الموجودين في [ملف Compose](infrastructure/compose.yaml) قبل التشغيل. لا يستخدم البرنامج صورًا بديلة تلقائيًا.

من جذر المستودع، نفذ عند التأسيس أو عند تغير الأقفال. على هذه النسخة المحلية توجد uv في المجلد .tools المستبعد من Git.

```powershell
.\.tools\bin\uv.exe sync --locked --python 3.12
pnpm --dir apps/web install --frozen-lockfile --ignore-scripts
pnpm --dir apps/web build
```

إذا كانت uv مثبتة على جهاز آخر فاستعمل `uv` بدل المسار المحلي. لتشغيل النسخة المبنية افتح طرفيتين في جذر المستودع.

```powershell
.\.venv\Scripts\python.exe -B scripts/local.py development serve
```

```powershell
pnpm --dir apps/web preview
```

افتح [مساحة المحلل](http://127.0.0.1:4174/) أو [الصفحة الثالثة](http://127.0.0.1:4174/engagements/142/findings?page=3). تظهر عينات اصطناعية موسومة **Sample data**. لا تستخدم بيانات فعلية. يبقى نص الملاحظة حتى التحديث أو إغلاق التبويب. راجع [اختبار D02.1 وقفل الواجهة الحالي](docs/.10x/reviews/2026-12-22-qa-report.md).

افتح [صفحة الجاهزية](http://127.0.0.1:4174/readiness) واضغط **Check again**. تتصل الصفحة بـ[خادم التطوير](http://127.0.0.1:8011/health/ready/) عبر وكيل Vite. يدل النجاح على إمكان قراءة بنية جدول الحساب بحساب التشغيل وقت الفحص. أثناء تطوير الواجهة استخدم `pnpm --dir apps/web dev` على المنفذ 5174. تتوقف كل طرفية بـ Ctrl+C. لإيقاف قاعدة التطوير مع حفظ حجم البيانات نفّذ الأمر التالي.

```powershell
.\.venv\Scripts\python.exe -B scripts/local.py development stop
```

## مراجعة D01.2

بعد تثبيت تبعيات Python، نفذ الأوامر التالية من جذر المستودع. ينشئ submit عملًا اصطناعيًا جديدًا في كل مرة. يعمل الناشر والعامل كل منهما لدورة واحدة مع --once. للتشغيل المستمر استخدم طرفية لكل منهما دون هذا الخيار وأوقفهما قبل إيقاف الحاويات.

```powershell
.\.venv\Scripts\python.exe -B scripts/local.py development up
.\.venv\Scripts\python.exe -B scripts/local.py development submit
.\.venv\Scripts\python.exe -B scripts/local.py development publisher --once
.\.venv\Scripts\python.exe -B scripts/local.py development worker --once
.\.venv\Scripts\python.exe -B scripts/local.py development status
```

يعرض status جاهزية الوسيط وعدد طلبات النشر غير المؤكدة وعدد الأعمال المكتملة تراكميًا. تعني confirmed أن الوسيط تسلّم الرسالة، وتعني done أن قاعدة البيانات سجلت أثر العمل. تعني idle غياب رسالة مؤهلة في تلك اللحظة. لا تعكس صفحة الجاهزية في المتصفح حالة العامل. راجع [نتائج الانقطاع والتعافي](tests/D01.2.md).

## حدود البيئات

- يقبل المشغّل development أو demo مع up أو serve أو stop. يفصل مشروع Compose والحجم والدور واسم قاعدة البيانات والأسرار لكل بيئة. يُسند PostgreSQL منفذًا محليًا تلقائيًا. استخدم بيئة خادم واحدة في كل مرة على 8011. العرض التجريبي في هذه المرحلة محلي فقط، ولم يُجهّز بعد لنشر أو عرض بيانات حقيقية.
- يقبل test إجراء verify فقط، ويُنشئ مشروعًا فريدًا بقاعدة مؤقتة على tmpfs. ينفذ الترحيل العكسي هناك فقط. [تفاصيل الاختبار](tests/D01.1.md).
- يحفظ المشغّل أسرار البيئتين الدائمتين في ملفات محلية داخل `.local/` مستبعدة من Git. هذه ملفات نصية حساسة، يجب حصر قراءتها في حساب التطوير المحلي. فقدانها يفصل البيئة عن حجمها. لا تنقلها أو تُعِد توليدها فوق قاعدة موجودة. لا توجد حسابات مستخدمين افتراضية.
- يعمل PostgreSQL وRabbitMQ في Compose بحجمين منفصلين لكل بيئة دائمة. يستمع الوسيط على 127.0.0.1 فقط، على 15681 للتطوير و15682 للعرض ومنفذ مؤقت للاختبار. يعمل الخادم والناشر والعامل والواجهة بأدوات محلية. لم تُجهز خدمة إنتاج أو TLS أو تسجيل الدخول بعد.
