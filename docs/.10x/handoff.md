# تسليم مواصفات kashif AI

## Current Handoff

راجع [سجل التنفيذ](../../PROGRESS.md) عند الاستئناف. يوضح [قرار الاختبار](decisions/qa/shell.md) حدود عينة D02.1. أعد اختبار الرجوع وإخفاء المحتوى بعد انتهاء الجلسة عند إدخال الحسابات. راجع [النتائج](reviews/2026-12-22-qa-report.md).

### DEV01

راجع [DEV01](../development/DEV01.md) و[قرار ترتيب المهام](decisions/engineering-manager/development-plan.md). يبدأ D01 بعد توجيه القائد في مستودع مستقل. لا يُغلق K11 بمعالجة الملفات.

### API02

راجع [API02](../api/API02.md) واعتمد [جدول نقل الحقول](../api/handoffs.txt) في تصميم اختبارات الدمج مع بيانات E07–E09. نفّذ فحصَي العقود والرحلات عند أي تعديل.

### API01

[api-contracts](decisions/architect/api-contracts.md) · راجع [الوحدات والتدفقات](../diagrams/kashif-atlas.html) و[الفهرس](../api/index.html). طابق نماذج DRF مع [OpenAPI](../api/openapi.json) وقناة البث مع [JSON Schema](../api/events.schema.json). اختبر الحالات المؤجلة في الرحلة المتصلة قبل قبول أي مرحلة تطوير.

## Handoff History

### DB03

- ابدأ من [database-review](decisions/dba/database-review.md) و[المخطط المرجعي](../database/schema.sql). أعد التحقق في بيئة الاختبار بالأمر `python -B database/verify_db03.py` بعد توفير المتطلبات الواردة في [DB03](../database/DB03.md).
- عند إنشاء مشروع Django اتبع [دليل الترحيلات](../database/README.md) لفحص `makemigrations --check --dry-run` و`sqlmigrate` و`migrate` والرجوع على قاعدة مؤقتة. لا تشغّل ملف SQL المرجعي فوق قاعدة التطبيق. قِس كلفة فهرس الإشعارات مع الكتابات والأدوار المقيدة.

انظر [سجل الاستئناف](../REVIEW-PROGRESS.md) لحالة التطوير.
