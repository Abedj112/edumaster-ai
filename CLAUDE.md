# CLAUDE.md — EduMaster AI

دليل المشروع للمطوّرين ولأي وكيل برمجي (Claude Code). **الإصدار الحالي 3.0.0 (جاهزية الإنتاج — انظر «القسم −1» أدناه)؛ المرحلة 6 من 6 ✅ (1.0.0) — الخريطة المعرفية التفاعلية، لوحة الجودة والتنبؤ، تكامل Google Classroom.** ثم تحديث لاحق: دخول عبر Google ومجموعات بأكواد انضمام وحذف جولة العرض.


## −6) الواجبات والرفع المجزَّأ (يسبق باقي الوثيقة عند التعارض)

- **المخطط 11**: `assignments` و`assignmentSubmissions` (أنواع في `types/edumaster.ts`). تسليم واحد لكل طالب لكل واجب؛ السلامة في `integrity.ts` (الواجب ضمن مجموعة ومدرس/مساق متطابقين، الدرجة 0..maxGrade، بلا تكرار) دون اشتراط عضوية الطالب الحالية (إخراج طالب لا يكسر الحفظ).
- **المنطق** `lib/assignments.ts`: `createAssignment` · `setAssignmentStatus` · `deleteAssignment`/`removeAssignments` · `assertCanSubmit` · `submitAssignment` · `gradeSubmission` وبناة العرض. القواعد: التسليم الأول بعد الموعد مقبول ويُوسَم متأخراً، الاستبدال قبل الموعد فقط (409 `deadline_passed`) وبشرط أن يكون الواجب مفتوحاً (409 `assignment_closed`) وغير مقيَّم (409 `already_graded`) والمجموعة غير مؤرشفة. الكتابة لمدرس المجموعة فقط؛ رئيس القسم قراءة لمدرسي قسمه (`lib/assignmentAccess.ts`)؛ ضمان الجودة بلا وصول.
- **المسارات** (كلها `requireRole`): `GET/POST /api/assignments` · `GET/PATCH/DELETE /api/assignments/:id` · `POST /api/assignments/:id/submit` (طالب) · `PATCH /api/assignments/:id/submissions/:submissionId` (تقييم) · `GET /api/assignments/summary` (الشارة) · `GET /api/assignment-files/:fileId[?inline=1]`.
- **الرفع المجزَّأ** `lib/uploads.ts` + `app/api/uploads/[id]/route.ts` + عميل `lib/uploadClient.ts`: `PUT` جزء خام ≤ 3MB (`purpose,name,mime,size,count,index`) · `POST` إنهاء · `DELETE` إلغاء. الأغراض: `lecture` (50MB) و`assignment_reference` (50MB) للمدرس، و`assignment_submission` (25MB) للطالب؛ الحدود في `lib/uploadLimits.ts` (`UPLOAD_LIMIT_MB`, `UPLOAD_CHUNK_BYTES`). المستهلكون (`/api/lectures/upload` وإنشاء الواجب والتسليم) يستدعون `assembleUpload` بعد التحقق من الصلاحية ثم `discardUpload` عند النجاح. المخزن: `edumaster_upload_chunks` أو القرص أو الذاكرة (نسخة واحدة).
- **الملفات** `lib/assignmentFiles.ts`: `edumaster_assignment_files` (BYTEA) أو `assignment-files/<id>.bin`؛ `contentMatchesExtension` يتحقق من التوقيع الثنائي. تُحذف البايتات بعد نجاح الحفظ (استبدال/حذف واجب/حذف مجموعة)، والسجل الوصفي يُؤرشف أولاً عبر `UpdateOptions.archivePayloads`.
- **الواجهة**: `components/teacher/AssignmentsPanel.tsx` و`components/student/AssignmentsStudent.tsx` و`components/UploadProgress.tsx` و`components/assignments/FileLinks.tsx`؛ الشارة `useAssignmentBadge` + `assignmentBadgeStore`.
- **قواعد يجب الحفاظ عليها**: لا تُضاف `assignments`/`assignmentSubmissions` إلى قوائم قراءة `edumaster_reader`؛ لا كتابة بايتات قبل التحقق من الأهلية؛ لا تعديل ملف رُفع يحمل `uploadId` لمستخدم آخر. الفحص: `npm run verify:assignments`.

## −5) استجابة فورية لمحادثات «دراستي» (يسبق باقي الوثيقة عند التعارض)

- **بث جلسة المفاهيم**: `POST /api/student/session/stream` (`student`، SSE عبر ReadableStream، `maxDuration` 90، ترويسة `x-accel-buffering: no`). الجسم نفسه كـ `POST /api/student/session` بـ `action:"answer"`. الأحداث: `meta` ثم `delta` (نص مرشد) ثم `done` (`NourDonePayload`: `view` و`evaluation` و`finalText` و`replaced` و`mode`) أو `error`. المنطق في `lib/nourStream.ts` (`runNourTurn`) والعميل `lib/nourStreamClient.ts` (`streamNourTurn`، لا EventSource).
- **وضعان للدور**: `stream` (الرد يُخطَّط من تقييم محلي لحظي ويُبثّ فوراً) و`wait` (يُنتظر التقييم الكامل ثم يُرسل `finalText`) — يُختار بـ `classifyTurn`. إن اختلف النص المحفوظ عن المبثوث يحمل `done` الحقلين `finalText` و`replaced` وتعرض الواجهة المحفوظ.
- **الحفظ غير الحاجب**: `after()` + `lib/sessionWrites.ts` (`trackSessionWrite`/`awaitSessionWrite`): كل قراءة أو كتابة لاحقة للجلسة (`GET/POST /api/student/session`، `/api/student/overview`، والبث) تنتظر الكتابة المعلّقة. الدور الذي ينهي الجلسة يُحفظ قبل `done` لأن `applyTurn` يولّد معرّفات عشوائية.
- **النموذج المباشر**: `aiModels.planChatModel`/`effectiveChatModel` — الأول `gemini-2.5-flash-lite` (`GEMINI_CHAT_MODEL` يغيّره) بمفتاح ذاكرة `chat:<model>` في `workingModels`. `aiRoles`: `CHAT_MAX_TOKENS=600` و`CHAT_HISTORY_MESSAGES=6` ودور `nourChat` (نص حر، thinkingBudget=0، `chat:true`).
- **Groq**: `lib/groq.ts` (`GROQ_API_KEY`، `GROQ_MODEL`، `GROQ_BASE_URL`، قاطع دائرة 30ث، مهلة أول جزء 6ث ومهلة خمول 15ث) و`aiEngine.streamFastChat(config, request, {allowGroq})` يجرّب Groq ثم يرجع فوراً إلى Gemini قبل أول جزء. `allowGroq=false` عندما يرسل الطالب مفتاحه الخاص (`resolved.source === "request"`).
- **التسخين**: `GET /api/health/warm` (مسار عام ضمن `PUBLIC` في verify-security، يردّ `{ok:true}` فقط، حد 30/دقيقة) + `lib/warm.ts` (`warmServer`، TTL 4 دقائق) من `StudentApp` (تبويبتا الرئيسية/المكتبة) و`NourSessionPanel` (فتح الجلسة وعند التركيز على الكتابة).
- **المساعد الدراسي**: يرسل `history` (آخر 6 رسائل مكتملة، `buildStudyHistory`) لنوع «اسأل» فقط ويدخل الطلب كوسم `<history>` معقَّم.
- **الفحوص**: `verify:study` (126) و`verify:security` (107) و`verify:navigation`.

## −4) وضع التركيز بملء الشاشة للمحادثة (يسبق باقي الوثيقة عند التعارض)

- **المكونات المشتركة**: `components/FocusShell.tsx` (`FocusShell` Portal إلى `document.body` بـ `fixed inset-x-0 top-0 z-50 h-[100dvh]`، `FocusBar` شريط h-12، `useVisualViewportBox`، `useBodyScrollLock`) و`components/ChatParts.tsx` (`ChatComposer` textarea متمدد 60→160px بخط 16px مع Enter/Shift+Enter وsafe-area وزر ≥48px، و`ChatText`). أي محادثة جديدة للطالب تُبنى عليهما لا على حقول ad-hoc.
- **`NourSessionPanel`** يلفّ كل حالاته (تحميل/بدء/جلسة) بـ `FocusShell` ويستقبل `onBack` من `StudentApp` (لا يُرسم `backToList` فوقه). شارة الشريط زر `progress-toggle` يفتح `progress-panel` كورقة كاملة على الهاتف ويكون عموداً ثابتاً من `lg`. المسودة في `DRAFTS` (Map بالذاكرة). testids محفوظة: `session-start`, `start-session`, `session-active`, `chat-box`, `messages` (حاوية التمرير)، `answer-input`, `send-answer`, `hint-btn`, `end-btn`, `confirm-end`, `session-ended`, `live-mastery`, `grounding`، وجديدة: `focus-shell`, `focus-bar`, `focus-back`, `focus-title`, `progress-toggle`, `progress-panel`, `progress-close`, `inline-eval`, `chat-composer`.
- **`StudyAssistant`** يأخذ `focusMode/onFocusModeChange` ويطلب التركيز عند `onFocus` للصندوق؛ `DocumentViewer` يحمل الحالة `aiFocus` ويحوّل جذره إلى `fixed inset-x-0 top-0 z-50 h-[100dvh]` (بارتفاع `visualViewport`) ويخفي الترويسة والمستند وشريط التبويب. التحويل بتبديل classes فقط (بلا إعادة تركيب) كي يبقى التركيز على الصندوق ولا تُغلق لوحة المفاتيح.
- **قواعد**: لا تعطّل textarea أثناء الانتظار (تُغلق لوحة المفاتيح على الهاتف)؛ حجم خط الحقول 16px كحد أدنى؛ الـ Portal يستعمل z-50 وتبقى الإشعارات (z-9999) والتنبيهات (z-10000) فوقه.
- **الفحص**: `verify:navigation` (8 فحوص مصدرية جديدة).

## −3) قارئ «دراستي» الهادئ + الويدجات العلوية (يسبق باقي الوثيقة عند التعارض)

- **`DocumentViewer`** يقبل `immersive` (يمرّره `LibraryPanel` للطالب). شريط علوي موحّد `viewer-bar` (رجوع، عنوان، «صفحة N من M»، «المزيد ⋯» `viewer-more`). الأدوات الثانوية كلها داخل قائمة المزيد (`mode-*`, `viewer-download`, `viewer-fullscreen`, `viewer-side-toggle`، والتكبير). لا تُضف أزراراً ثانوية خارجها.
- **سطح المكتب**: `viewer-side` بعرض `min(480px,38vw)` أو `min(600px,52vw)` عند `side-expand`، تبويبات `side-tab-study|main`. الهاتف (`useIsMobile` عبر `matchMedia(max-width:767px)`): جذر `fixed` أسفله شريط `mobile-tabs` بثلاثة أزرار (`m-tab-doc|ai|qa`)، والارتفاع من `visualViewport`. كل الأقسام تبقى مركّبة وتُخفى بصنف `hidden` (لا تفقد المحادثة).
- **`LibraryPanel.onReadingChange`** ⇒ `StudentApp` يخفي الشرائط المثبّتة ويعرض المحتوى بكامل العرض أثناء القراءة. الشرائط المثبّتة تبدأ من `top-14` كي لا تتداخل مع الشريط العلوي.
- **الويدجات** (`FloatingWidgets`: الإشعارات + Gemini + زر القائمة للهاتف) لم تعد عائمة أسفل اليسار: في `AppShell` تُرسم داخل شريط `sticky top-0 z-40 h-14` (`data-testid="top-strip"`، `pointer-events-none` للشريط و`pointer-events-auto` للحبّة) أول عمود المحتوى، وفي الصفحة الرئيسية بجانب الشعار. `NotificationsCenter` يرسم لوحته عبر `createPortal` فلا يتأثر بالسياقات التراصّية.
- **فخ مهم**: لا تستعمل `animation-fill-mode: both/forwards` مع `transform` على حاويات الصفحة (`animate-rise` الآن `backwards`)، لأن `transform` الباقي يجعل الحاوية أصل `position: fixed` ويُزيح كل العناصر الثابتة بداخلها.
- **المساعد**: `TUTOR_MAX_TOKENS=600`، `meta` مبكر من `runStudy` (ثانٍ فقط عند اختلاف النموذج/تحذير)، كاش العميل في `sessionStorage` بمفتاح يتضمن `user.id`. الفحوص: `verify:study` (97) و`verify:navigation`.

## −2) تحسين الأداء — المساعد الدراسي المتدفق (يسبق باقي الوثيقة عند التعارض)

- **المسار** `POST /api/ai/study` (`requireRole` طالب + مدرس/رئيس قسم؛ ضمان الجودة 403): جسم `aiStudyBody` **strict** (`lectureId`, `page` محلي ≥1, `kind` ∈ explain|summarize|questions|ask, `question` ≤400 وإلزامي لـ ask). الاستجابة SSE: `meta` (source ai|cache|local، model، pages، chars، truncated، warnings) ثم `delta{text}` ثم `done{chars,ms,cached,finishReason}` أو `error`. ترويسات: `text/event-stream; charset=utf-8`, `cache-control: no-store, no-transform`, `x-accel-buffering: no`. حد المعدل 30/دقيقة و300/ساعة لكل مستخدم. 423 للطالب أثناء كويز مباشر، 404 لصفحة خارج `approvedPageRange`، 403 لمحاضرة بلا نطاق معتمد.
- **الملفات الجديدة**: `lib/studyContext.ts` (STUDY_LIMITS، `sliceStudyContext`، `buildLocalPages`، تحييد وسوم `<data>/<question>`)، `lib/studyCache.ts` (LRU+TTL، المفتاح `lectureId|page|kind|fingerprint`)، `lib/studyEngine.ts` (`runStudy` مولّد غير متزامن: كاش ⇒ بث Gemini ⇒ رجوع محلي)، `lib/studyStream.ts` (عميل SSE + `parseSseBlock`)، `components/viewer/StudyAssistant.tsx`، `components/useVisiblePolling.ts`، `scripts/verify-study.ts`.
- **المحرك** (`aiEngine.ts`): `ModelRequest.thinkingBudget/signal/plainText`؛ `streamModel` (Gemini بث حقيقي، غيره جزء واحد)؛ إعادة المحاولة بلا `thinkingConfig` عند 400 يذكر thinking **على النموذج نفسه** (الفحص `status !== 404` وليس `isModelNotFound` لأن نص `INVALID_ARGUMENT` يطابق نمطه)؛ الرجوع بين النماذج عند 404 قبل أول جزء فقط؛ لا إعادة استدعاء بعد بدء البث.
- **قواعد يجب الحفاظ عليها**: لا يخرج للنموذج نص خارج نطاق الطالب؛ الكاش لا يخزّن «اسأل» ولا المحلي ولا المقطوع؛ بصمة السياق جزء من المفتاح؛ أي استطلاع دوري جديد يُبنى بـ `useVisiblePolling` لا `setInterval` مباشر؛ كاش الخادم داخل العملية فقط (لا تعِد بمشاركته بين نسخ serverless).
- **الفحص**: `npm run verify:study` ضمن `verify:all`.

## −1) الإصدار 3.0.0 — جاهزية الإنتاج (يسبق باقي الوثيقة عند التعارض)

- **إنتاج بلا بيانات عرض**: `NODE_ENV=production` يعطّل بذرة العرض و`/api/auth/demo` نهائياً؛ القاعدة تبدأ فارغة (كلية وقسم من `EDUMASTER_COLLEGE_NAME/DEPARTMENT_NAME`). حسابات العرض والبذرة تبقى للتطوير والاختبارات فقط (تعتمد عليها فحوص verify:*). كل الرسوم/الخريطة/الجودة تتحمل 0 سجل (`verify:empty`).
- **الأدوار**: `student | instructor | dept_head | qa_admin`. `roleAllowed` (`src/lib/roles.ts`): رئيس القسم يجتاز أي بوابة تذكر `instructor`، والمدرس لا يجتاز بوابة `dept_head` وحدها. الدور من البريد: `EDUMASTER_UNIVERSITY_DOMAIN` (تطابق النطاق بالضبط) ⇒ مدرس، وقوائم `EDUMASTER_DEPT_HEAD_EMAILS/INSTRUCTOR_EMAILS/QA_EMAILS` تتجاوز. تفعيل رئيس القسم: `POST /api/auth/dept-head {code}` (مقارنة sha256 + `timingSafeEqual`، حدّ معدل، 503 إن لم يُضبط الرمز، والقيم النموذجية تُرفض). `userFromToken` يشترط تطابق دور القاعدة مع دور الكوكي فتُبطَل الجلسة القديمة عند الترقية ويُعاد توقيعها.
- **عودة رئيس القسم**: `DELETE /api/auth/dept-head` (`canRevertDeptHead` في `lib/deptHead.ts`): يتحقق من دور الجلسة، يعيد الدور instructor في القاعدة ويُعيد توقيع الكوكي (`setSessionCookie`) في الاستجابة نفسها؛ 403 `not_revertible` للحساب التجريبي/غير الجامعي. الترقية مجدداً بالكود ممكنة.
- **الرسائل السرية** (`/api/messages/confidential`، `[id]`): لرئيس القسم وحده؛ معرَّفة بالاسم دائماً (لا إرسال مجهول، ومسار `track` حُذف)؛ الرمز البرمجي (admin bearer) يُرفض صراحة (403). المجهولة: بلا studentId/name/number، تذكرة `CF-…` تُعرَض مرة واحدة ويُخزَّن HMAC(deriveSecret("confidential-ticket")) فقط، وختم زمني مقرَّب للساعة، وحدود معدل في الذاكرة. الجدول append-only (الحالة/updatedAt قابلان للتعديل، الردود لا تُحذف) ويحميه `appendOnlyViolations` ومشغّل الحذف في PG. الاستثناء الوحيد: `DELETE /api/messages/confidential/[id]` وعلى القائمة (حذف الكل) لرئيس القسم فقط عبر `deleteConfidential/deleteAllConfidential` مع `removableConfidentialIds` + أرشفة (`confidential-delete`). لا سياسة RLS لـ `edumaster_reader` عليه.
- **التحقق (zod)**: `src/lib/validation.ts` (`parseBody`/`parseQuery`/`parseIdParam`) و`src/lib/schemas.ts` (مخطط لكل مسار). البوابة الأولى للشكل والنوع والحدود؛ المدققات الدلالية الحالية طبقة ثانية. معرّف السجل `^[A-Za-z0-9_.:@-]{1,120}$`. الحقول المجهولة تُسقَط (و`.strict()` في المسارات الجديدة). أي مسار جديد يقرأ مدخلات **يجب** أن يمرّ بها، ويُضاف إلى `scripts/verify-validation.ts` (RBAC بلا جلسة/دور خاطئ + حالات ملغّمة + بصمة القاعدة قبل/بعد).
- **طبقة القاعدة** `src/lib/db/`: الاستيرادات صارت `@/lib/db/storage|pgStore|pgSchema`. `MIGRATIONS` الآن اثنان (2 = فهارس جزئية + تحديث مشغّل الحذف ليشمل confidentialMessages). `SCHEMA_VERSION=9`. في الإنتاج بلا `DATABASE_URL` لا يفشل البدء (للإبقاء على Docker/Railway بقرص) لكن `storage.warning` ولافتة تظهر.
- **الأمان**: ترويسات في `next.config.mjs` (X-Frame-Options DENY، nosniff، Referrer-Policy، Permissions-Policy، COOP، HSTS)، `vercel.json` بمهل الدوال، حدّ المعدل في ذاكرة العملية (حدّ معروف على serverless).
- **حدود صادقة**: لم تُختبر اتصالات حية بـ Google/Neon/Vercel (فقط محاكاة Google وPGlite)؛ لم يُضف مشغّل Neon serverless (يُستعمل `pg` مع رابط مجمَّع)؛ SSE لحظي لعملية واحدة؛ لم يُشغَّل HawkScan (لا مفتاح).

## 0) الإصدار 2.1.0 — ما تغيّر (يسبق باقي الوثيقة عند التعارض)

- **التخزين**: `DATABASE_URL` ⇒ PostgreSQL (`src/lib/db/pgStore.ts`، `pgSchema.ts`؛ سكربت SQL: `db/postgres/001_init.sql` عبر `npm run db:sql`). صف لكل سجل (JSONB)، `revision` تفاؤلي مع إعادة محاولة في `updateDatabase`، ولا رجوع صامت إلى الذاكرة. RLS: `ENABLE`+`FORCE` على الجداول الثلاثة، `edumaster_app` (كامل) و`edumaster_reader` (NOLOGIN، يُحدَّد نطاقه بـ GUCs `app.scope/user_id/student_id/section_ids/student_ids` بعد `SET LOCAL ROLE`)، وسحب صلاحيات `anon`/`authenticated`. **حد صادق**: خادم التطبيق يقرأ الكائن كاملاً بدور الخدمة، وRLS يحمي الوصول المباشر للقاعدة/PostgREST؛ والـSSE لحظي لكل عملية (process) وليس موزّعاً.
- **حارس التبويب** (`src/lib/tabGuard.ts`, `RouteGuard.tsx`): كوكي الجلسة بلا Max-Age، وكوكي `edumaster_boot` (120 ثانية) يستهلكه أول تحميل ويضع `sessionStorage["edumaster.tab"]`؛ بلا علامة ⇒ `/login?reason=new-tab`. `EDUMASTER_TAB_GUARD=off` يعطّله. `/student/attend` مستثناة (مسح QR) والحارس الخادمي يبقى. **حد معلوم**: «تكرار التبويب» في المتصفح ينسخ sessionStorage.
- **نبض الفهم حُذف** بالكامل (الترحيل 8 يحذف `livePulses`). **SCHEMA_VERSION = 8**.
- **خطط المدرس** (`src/lib/teacherPlans.ts`, `/api/teacher/plans`): مسودات قواعدية بأدلة (إعادة شرح مفهوم، دعم فردي، أسئلة ضعيفة، متابعة غياب) + تحسين Gemini بلا بيانات شخصية (`mergeAiText`)؛ الحالات: suggested→approved→applied/dismissed؛ التطبيق يرسل إشعاراً شخصياً؛ مجموعة مؤرشفة ⇒ 409.
- **دورة حياة المجموعة**: `PATCH /api/groups/:id` الإجراءات `archive|restore|delete` (الحذف للمؤرشفة فقط، `confirm` = اسم المجموعة أو كودها). الطالب: `PATCH /api/groups/:id/membership` `hide|unhide`.
- **حضور QR**: `/api/attendance/session` (المدرس: start/end/GET لحظي) و`/api/attendance/scan` (الطالب). رمز HMAC لكل شريحة 15 ثانية (يقبل الحالية والسابقة، لا يُخزَّن). 410 `token_expired`، 409 `session_closed`. الكتابة في ورقة الحضور التراكمية نفسها؛ المتأخر = غائب.
- **الواجهة**: `components/IconTile.tsx` إطار الأيقونة الموحّد؛ المجموعات صفوف (`GroupsPanel`, `GroupCard`, `TeacherHub`, `StudentHub`).
- **الفحوص**: `verify:v3` · `verify:pg` · `verify:v3:pg` ضمن `verify:all`.

## 0.2) الإصدار 2.2.1 (ألوان غامقة غنية)
- كل الأسطح الملوّنة (بطاقات `ToneCard`/`ToneSurface`، بانرات الكويز والاستطلاع، المحاضرة الإلكترونية، رأس المجموعة، تنبيهات الطالب، رأس النوافذ) صارت تدرّجات **غامقة** (600→900) بنص أبيض على غرار زر «فتح»؛ لا تعد إلى ألوان `-50/-100` الباهتة للأسطح.
- `IconTile` له `variant="glass"` (أبيض شفاف) للاستعمال فوق بطاقة غامقة؛ `StatusChip` له `onDark` (شارة بيضاء) ويستعمل شارات صلبة غامقة على الأسطح الفاتحة.
- الشارات (`chip`) صلبة: `bg-<لون>-700 text-white`. وأزرار القنوات في بطاقة المجموعة بتدرّج فيروزي غامق. زر جديد `Button tone="light"` للاستعمال فوق سطح غامق.
- لوحات النماذج (حقول إدخال) تبقى بيضاء بشريط علوي/جانبي ملوّن غامق بدل التعبئة الباهتة.

## 0.1) الإصدار 2.2.0 (يضاف إلى 2.1.0)

- **الواجهة**: كل الألوان تمر من رموز `brand`/`ink`/`coral`/`sun` في `tailwind.config.ts`؛ لا تستعمل ألواناً صلبة جديدة خارجها. الأيقونات دائماً عبر `IconTile`، والبطاقات عبر `ToneCard`/`.card`، والأزرار عبر `Button`. الشريط الجانبي داكن (فيروزي) في `AppShell`.
- **الصوت والرسائل**: `src/lib/beep.ts` (playMessageSound/playAlertSound، كتم محفوظ، `installAudioUnlock`)، `SoundToggle.tsx` (`SoundButton` في الشريط العلوي)، `src/lib/unreadStore.ts` (عدّاد غير المقروء)، `RealtimeNotifier.tsx` (SSE ⇒ Toast + نغمة + عدّاد).
- **المحاضرة الإلكترونية**: `Section.onlineLecture` (حقل اختياري بلا ترحيل)، `src/lib/onlineLecture.ts` (تحقق صارم لرابط Meet، الحالات scheduled|live|ended، الإخفاء عن الطالب قبل البث)، `src/app/api/online-lecture/route.ts`، واجهات `OnlineLecturePanel` (مدرس) و`OnlineLectureStudent` و`OnlineLectureCard`. نوع الإشعار الجديد `online_lecture`. الحذف النهائي للمجموعة يزيل الرابط.

## 1) قواعد إلزامية في كل المراحل

1. **البنية**: Next.js 15 (App Router) + TypeScript (`strict`) + Tailwind CSS مع RTL كامل وخط Cairo + Lucide React + Recharts.
2. **الجوهر التربوي (لا يُمسّ)**:
   - «مرشد» التلميذ الافتراضي (Teachable Agent): الطالب يشرح لمرشد، ولا يُجيب عن أسئلة.
   - **قفل النطاق**: لا يُسأل الطالب إلا عن صفحات اعتمدها المدرس (`Lecture.approvedPageRange`).
   - **اعتماد المدرس للأسئلة**: سؤال غير معتمد لا يُنشر ولا يُقيَّم به أحد.
   - **التقييم الدلالي المرتبط بالمحاضرة (RAG)**، **التشخيص الرباعي للفجوات**، **المسار العلاجي + إعادة التحقق**، **الخريطة المعرفية**، **لوحة ضمان الجودة والتنبؤ بالتعثر**.
3. **جودة الكود**: كل ملف كامل بلا اختصارات؛ ممنوع `// TODO` و`// rest of code`؛ `npm run typecheck` و`npm run build` يجب أن ينجحا.
4. **التسليم**: في نهاية كل مرحلة يُضغط المشروع في `.zip` نظيف بلا `node_modules` و`.next` و`.git`.

## 2) الأوامر

| الأمر | الوظيفة |
|---|---|
| `npm run dev` | تشغيل التطوير على `http://localhost:3000` |
| `npm run build` / `npm start` | بناء وتشغيل الإنتاج |
| `npm run typecheck` | فحص TypeScript (يشمل `scripts/`) |
| `npm run verify:seed` | يولّد بيانات الانطلاق ويفحص سلامتها (يخرج بكود 1 عند أي خطأ) |
| `npm run verify:rag` | يختبر محرك RAG والتقييم والمزوّد الوهمي (77 فحصاً، بلا شبكة) |
| `npm run verify:auth` | يختبر التسجيل والدخول وحماية المسارات بالأدوار وعزل بيانات الطلبة (≈200 فحص، بمجلد بيانات مؤقت) |
| `npm run user:create -- --role … --email … --name … --password …` | ينشئ حساب مدرس/ضمان جودة/طالب (التسجيل الذاتي للطلبة فقط) |
| `npm run verify:qa` | يختبر الخريطة المعرفية ولوحة الجودة والتنبؤ والتنبيهات وتكامل Classroom (جسر + OAuth بمحاكاة Google) وترحيل المخطط 3→4 |
| `npm run verify:groups` | يختبر الدخول عبر Google (state/nonce، الأدوار بقوائم البريد، النطاقات) والمجموعات وأكواد الانضمام (≈99 فحصاً) |
| `npm run rename:assistant -- --to "الاسم"` | يغيّر اسم المساعد المعروض في كل الملفات (المعرّفات الداخلية `nour` تبقى) |
| `npm run verify:security` | تدقيق الأمان (≈92 فحصاً): Open Redirect، حالة OAuth (CSRF)، سر الجلسة، 401 على كل مسار×طريقة، مصفوفة الأدوار، عزل الطلبة/المدرسين، الرفع، الترويسات، تسرّب الأسرار، حراس الصفحات |
| `npm run verify:cycle` | الحلقة المغلقة كاملة عبر مسارات حقيقية: حوار مرشد ← تشخيص بصفحات ← خطة علاجية ← تحقق بأسئلة جديدة ← قبل/بعد ← خطر QA (33 فحصاً) |
| `npm run verify:empty` | القاعدة الفارغة مقابل `EDUMASTER_SEED=demo`: لا NaN/قسمة على صفر، كتابة ذرّية، بديل الذاكرة (48 فحصاً) |
| `npm run verify:all` | typecheck ثم كل فحوصات verify:* |
| `npm run mock:gemini` | خادم Gemini وهمي محلي (`GEMINI_BASE_URL`) للاختبار دون مفتاح |
| `npm run db:reset` | يعيد توليد `.data/db.json` |

## 3) شجرة الملفات

```
edumaster-ai/
├─ CLAUDE.md · README.md · package.json · tsconfig.json
├─ tailwind.config.ts · postcss.config.mjs · next.config.mjs
├─ .env.example · .gitignore
├─ scripts/
│  ├─ verify-seed.ts        فحص بيانات الانطلاق والحالات المرجعية
│  ├─ verify-rag.ts · mock-gemini.ts   فحص RAG والمزوّد الوهمي
│  ├─ verify-auth.ts        فحص المصادقة والصلاحيات وعزل الطلبة
│  ├─ create-user.ts        إنشاء حساب مدرس/ضمان جودة/طالب
│  └─ reset-db.ts           إعادة تهيئة القاعدة
└─ src/
   ├─ app/
   │  ├─ layout.tsx         lang="ar" dir="rtl" + خط Cairo
   │  ├─ page.tsx           نظرة عامة وحالة البيانات (Server Component، للمدرس وضمان الجودة)
   │  ├─ login/             تسجيل الدخول + إنشاء حساب طالب + الدخول السريع التجريبي
   │  ├─ teacher/           لوحة المدرس (محاضرات+نطاق · بنك الأسئلة)
   │  ├─ student/           تجربة الطالب: جلسة مرشد متعددة الأدوار + التشخيص + المسار العلاجي + إعادة التحقق
   │  ├─ knowledge-map/     خريطة المفاهيم SVG (لون = إتقان، رمادي = خارج النطاق)
   │  ├─ qa/                ضمان الجودة والتنبؤ بالتعثر
   │  ├─ globals.css · icon.svg
   │  └─ api/               auth · state · lectures · questions · ai · session · teacher · student · rag
   ├─ components/           StatusCharts · AppShell (الشريط الجانبي القابل للطي + شريط الجوال + قائمة المستخدم) · cards (بطاقات pastel: ToneCard/EmptyState/SectionTitle…) · ui (+Modal) · aiProviders
   │  ├─ auth/              LoginView · DemoCards
   │  ├─ session/RouteGuard.tsx        حارس المسارات في المتصفح (لتجربة المستخدم فقط)
   │  ├─ AiSettingsModal · RagEvidence · RubricBars   نافذة الإعدادات (Gemini افتراضي) · درج الأدلة · أشرطة المصفوفة
   │  ├─ session/SessionProvider.tsx   المستخدم الحالي + إعدادات الذكاء + apiFetch + logout
   │  ├─ teacher/           TeacherApp · LecturesPanel · QuestionsPanel · PulsePanel · StudentsPanel (تقدم الطلبة)
   │  └─ student/           StudentApp (المحور) · NourSessionPanel · DiagnosisCard · RemedialPanel
   │                         VerificationPanel · BeforeAfterCard · PulseButtons · parts
   ├─ types/edumaster.ts            كل الأنواع (المصدر الوحيد للمخطط)
   ├─ data/
   │  ├─ seedData.ts        التجميع: كليات، مساقات، محاضرات، أسئلة، QA، الحسابات
   │  ├─ seedUsers.ts       حسابات العرض الخمسة (بلا كلمات مرور)
   │  ├─ seedConcepts.ts    20 مفهوماً + 70 نقطة رئيسة + 21 علاقة متطلب (مولَّد من المرجع)
   │  ├─ seedSections.ts    الشعب الثلاث (42 / 36 / 28 طالباً)
   │  ├─ seedRoster.ts      أسماء + 9 طلبة مرجعيين بجلسات مرشد مكتوبة
   │  └─ seedLearning.ts    محاولات، إتقان، تشخيص، خطط، إعادة تحقق، جلسات
   └─ lib/
      ├─ db/                طبقة التخزين: storage.ts (JSON/ذاكرة + واجهة موحَّدة)، pgStore.ts (PostgreSQL)، pgSchema.ts (ترحيلات)، policy.ts (تحذيرات الإنتاج)
      ├─ integrity.ts       فحص السلامة المرجعية والتربوية
      ├─ scope.ts           قفل النطاق (الصفحات/المفاهيم المعتمدة)
      ├─ graph.ts           الخريطة المعرفية (ترتيب طوبولوجي، كشف الدورات)
      ├─ diagnosis.ts       التشخيص الرباعي + حدود الإتقان
      ├─ evaluation.ts      المُقيِّم المحلي بالكلمات المفتاحية (يُستبدل بـ RAG لاحقاً)
      ├─ risk.ts            نموذج التنبؤ بالتعثر + فترات الثقة
      ├─ analytics.ts       تحليلات ضمان الجودة (مساق/قسم/كلية)
      ├─ labels.ts          التسميات العربية · dates.ts · random.ts
      ├─ auth.ts            scrypt + جلسات HMAC-SHA256 + ملف الارتباط + `requireRole`/`requireAuth` + CSRF (الأصل=المضيف)
      ├─ access.ts          ملكية المدرس للمساق، عزل الطالب (`resolveStudentTarget`)، نطاق الرؤية
      ├─ permissions.ts     الصلاحيات لكل دور + خريطة المسارات للأدوار + روابط الشريط
      ├─ pageGuard.ts       حراس Server Components (توجيه إلى /login أو صفحة الدور)
      ├─ progress.ts        تقدم الطلبة ومقارنة الشعب
      ├─ demoAccounts.ts    نصوص بطاقات الدخول السريع + `ROLE_HOME`
      ├─ http.ts · rateLimit.ts · mutate.ts   أدوات الـ API وغلاف التعديل الآمن
      ├─ text.ts            تطبيع/تجذيع عربي، TF-IDF، تشابه
      ├─ semantic.ts        المقيّم الدلالي المحلي (يعمل بلا مفتاح)
      ├─ documents.ts       استخراج النص من PDF (ترتيب عربي صحيح) / TXT / MD
      ├─ contentAnalysis.ts محلل المفاهيم المحلي (مقاطع، مفاهيم، CLO، بلوم، متطلبات)
      ├─ questionDrafts.ts  مسودّات الأسئلة الأربعة ومعايير التقييم
      ├─ aiEngine.ts        Anthropic/OpenAI/Gemini عبر fetch + رجوع محلي تلقائي
      ├─ ingest.ts          بناء المحاضرة + المقاطع + المفاهيم + الأسئلة المسودّة
      ├─ aiScope.ts · teacherActions.ts   قفل النطاق للذكاء، اعتماد النطاق/الأسئلة
      ├─ limits.ts          حدود الإدخال المشتركة بين الخادم والعميل (بلا اعتماديات node)
      ├─ nour.ts            محرك جلسة مرشد: مراحل الأسئلة، الاستقصاء، التلميحات، الإنهاء، التشخيص (خادم فقط)
      ├─ remedial.ts        قوالب الخطة العلاجية لكل فجوة + محتوى محلي + ترقية بالذكاء الاصطناعي
      ├─ remedialFlow.ts    ترتيب الخطوات، التحقق من الاستجابات، إعادة المحاولة بعد الفشل
      ├─ verification.ts    اختيار أسئلة جديدة (نفس CLO وبلوم) + تطبيق النتيجة وتحديث الإتقان
      └─ studentView.ts     بناء أشكال الاستجابة لواجهة الطالب (أنواع في types/student.ts)
```

`.data/db.json` يُنشأ تلقائياً عند أول طلب ولا يدخل Git.

## 4) مخطط قاعدة البيانات (`EduMasterDatabase`)

| المجموعة | الحقول/العلاقات الأساسية |
|---|---|
| `meta` | `schemaVersion` (=3), `appVersion` (=0.5.0), `seededAt`, `updatedAt`, `revision` |
| `users` | **`UserAccount`**: `role` (student/instructor/qa_admin), `email`, `studentNumber`, `studentId`/`teacherId`/`departmentId`، **`passwordHash`** (scrypt؛ فارغ للحسابات التجريبية)، `demo`, `disabled`. **ليست ضمن `COLLECTION_NAMES` ولا تظهر في أي عرض من `/api/state`** |
| `colleges` → `departments` → `teachers` | `Department.collegeId`، `Teacher.departmentId` |
| `courses` | `departmentId`، `clos[]` (6 لكل مساق، أوزانها تجمع 1، `target`)، `totalPages` |
| `sections` | شعبة واحدة لكل مساق: `courseId`, `teacherId`, `studentIds[]`, `groupCode`, `capacity` |
| `students` | `sectionIds[]`, `studentNumber` (9 أرقام), `learnerProfile` |
| `lectures` | `courseId`, ترقيم صفحات **تراكمي بلا تداخل**، **`approvedPageRange {from,to}\|null`**, `approvedBy/At` |
| `chunks` | وحدة RAG: `lectureId`, `page`, `text`, `conceptIds[]` |
| `concepts` | `lectureId`, `page`, `bloomLevel`, `cloIds[]`, **`prerequisites[]`** (DAG), `keyPoints[]` (`chunkId`, `page`), `checkQuestion` |
| `questions` | `conceptId`, `cloId`, `kind` (conceptual / linking / applied / analytical), `rubric[]`, **`approved`**, `reviewStatus`, `published` |
| `sessions` | جلسة مرشد: `messages[]`, `explanationScore`, `matched/missingKeyPointIds`, `outcome` |
| `attempts` | `studentId`, `questionId`, `kind`, `phase` (assessment/verification), `score`, `coverage` |
| `mastery` | معرّف `studentId:conceptId`، `status` (mastered ≥80 / partial ≥50 / gap)، `kindScores` |
| `diagnoses` | `primaryGap` من 4 أنواع، `secondaryGaps`, `dimensionScores`, `confidence`, `evidence`, `resolved` |
| `remedialPlans` | `diagnosisId`, `gapType`, `steps[]`, `status` (assigned → in_progress → completed → verified / verification_failed), `verificationId` |
| `verifications` | **قبل/بعد**: `before`, `after`, `delta`, `improved`, `passed`, `gapResolved` |
| `livePulses` | `sectionId`, `lectureId`, `signals[]` (صفحات معتمدة فقط), `clarityIndex`, `confusedPages[]`, `timeline[]` |
| `qa.departments` / `qa.colleges` | ملخصات المساقات، تحقق CLO، توزيع الفجوات، طلبة معرّضون، **`StruggleRisk {riskScore, confidenceInterval, uncertainty, drivers}`**، توصيات |

### الثوابت المنفّذة في `integrity.ts`
معرّفات فريدة · سلامة كل مرجع · CLO أوزانها = 1 · لا فجوات/تداخل في صفحات المحاضرات · النطاق المعتمد داخل حدود المحاضرة · صفحة كل مفهوم ونقطة داخل محاضرته · `approved ⇔ reviewStatus='approved'` · `published ⇒ approved` وداخل النطاق · لا محاولات/إتقان/جلسات خارج النطاق · الخريطة المعرفية بلا دورات · `delta = after − before` · نتيجة التحقق تطابق حالة الخطة.

## 5) مسارات الـ API

`/api/state` (Node runtime، `force-dynamic`، `Cache-Control: no-store`)

| الطلب | الوصف |
|---|---|
| `GET /api/state` | ملخص الحالة (`SystemStatus`): أعداد المجموعات، الخريطة، تقرير السلامة |
| `GET /api/state?view=full` | القاعدة كاملة |
| `GET /api/state?view=collection&name=<اسم>&limit=&offset=` | مجموعة واحدة بترقيم |
| `GET /api/state?view=qa` | بيانات ضمان الجودة |
| `POST` `{ "action": "reset" }` | إعادة بيانات الانطلاق |
| `PUT` `<EduMasterDatabase>` | استبدال كامل؛ يُرفض إن كان الشكل خاطئاً أو فشل فحص السلامة |
| `PATCH` `{ collection, upsert?: [], remove?: [] }` | تعديل عناصر؛ يُعاد حساب QA، ويُرفض (422) أي تعديل يزيد أخطاء السلامة |

**الصلاحيات (المرحلة 5)**: القراءة `summary` للمدرس/ضمان الجودة، و`full|collection|qa` لضمان الجودة فقط؛ `POST reset` و`PUT` للمدرس؛ `PATCH` للمدرس ضمن مساقاته فقط. الرمز البرمجي `EDUMASTER_ADMIN_TOKEN` (`Authorization: Bearer …` أو `x-admin-token`) ما زال يمنح وصولاً كاملاً للسكربتات الخارجية. أكواد الأخطاء: 400 طلب خاطئ · **401 بلا هوية** · **403 دور/ملكية/أصل غير مسموح** · 413 حجم · 422 كسر السلامة · 429 تحديد المعدل.

### مسارات المرحلة 2

| المسار | الوصف |
|---|---|
| `POST /api/lectures/upload` | FormData: `file` (PDF/TXT/MD ≤ 15MB), `courseId`, `title?`, `chapter?` → ترقيم تراكمي، مقاطع، مفاهيم، أسئلة مسودّة `approved:false` (النطاق غير معتمد) |
| `GET /api/lectures/:id` | المحاضرة + نص كل صفحة + المفاهيم |
| `PUT /api/lectures/:id/scope` | `{from,to}` أو `{clear:true}`؛ ينشر/يوقف نشر الأسئلة المعتمدة تبعاً للنطاق، ويرفض (422) التقليص الكاسر للسلامة |
| `GET /api/questions` | `courseId, lectureId, conceptId, bloom, status, published` |
| `PATCH /api/questions/:id` | `{action: approve\|unapprove\|reject\|edit, text?}`؛ التعديل يلغي الاعتماد |
| `POST /api/questions` | إجراء جماعي `{ids, action}` |
| `POST /api/ai/generate` | `{conceptId, kinds?, perKind?}` مقفل بالنطاق (409 خارجه)، الناتج مسودّات |
| `POST /api/ai/evaluate` | `{questionId\|conceptId, answer}` تقييم دلالي مقفل بالنطاق، لا يكتب في القاعدة |
| `GET/POST /api/ai/status` | حالة المحرك / اختبار اتصال فعلي |
| `GET /api/session` | وضع الكتابة وحالة الذكاء والتخزين |
| `GET /api/teacher/bootstrap` | كل بيانات شاشة المدرس |

**ترويسات الذكاء** (اختيارية، لا تُخزَّن ولا تُسجَّل): `x-ai-provider` · `x-ai-key` · `x-ai-model`. أي فشل للمزوّد يرجع تلقائياً للمحرك المحلي مع تحذير في `warnings`.

**أوضاع الكتابة** (`auth.ts`): `token` (الرمز مضبوط) · `open` (تطوير أو `EDUMASTER_DEMO_MODE`) · `disabled` (إنتاج بلا رمز → 403).
**التخزين**: ملف JSON، وعند فشل الكتابة (نظام ملفات للقراءة فقط) أو `EDUMASTER_STORAGE=memory` يتحول تلقائياً إلى الذاكرة.

### مسارات المرحلة 3 (واجهة الطالب)

القراءة مفتوحة، وكتابة الطالب (جلسات/خطوات/تحقق) لا تتطلب رمز المدرس لكنها تمر عبر `guardedUpdate` وتخضع لتحديد المعدل لكل عميل. **لا توجد مصادقة طلبة بعد**: الهوية تُختار من قائمة الشعبة.

| المسار | الوصف |
|---|---|
| `GET /api/student/overview` | بلا معامل: قائمة الطلبة. مع `?studentId=`: المساقات والمحاضرات ذات **النطاق المعتمد** والمفاهيم المؤهلة (لها أسئلة `approved` منشورة) + الإتقان + الخطط + البثوث المباشرة |
| `GET /api/student/session` | `?sessionId=` أو `?studentId=&conceptId=` → `SessionView` (رسائل، مراحل، نقاط رئيسة، صفحات الاستناد، الإتقان الحي) |
| `POST /api/student/session/stream` | SSE لدور `answer` (meta/delta/done/error) — انظر القسم −5 |
| `GET /api/health/warm` | عام: تسخين `SELECT 1`، يردّ `{ok:true}` |
| `POST /api/student/session` | `start·answer·hint·end`. `start` يستأنف الجلسة الجارية (409 إن وُجدت خطة مفتوحة أو لا أسئلة معتمدة). `answer` يقيّم دلالياً (ذكاء أو محلي) ثم يكتب المحاولة والإتقان |
| `GET /api/student/remedial` | `?studentId=&planId=` الخطة بمحتواها (يُستكمل محلياً إن غاب) |
| `POST /api/student/remedial` | `complete_step` (بالترتيب؛ استجابة ≥ 12 كلمة أو `choice` لسؤال التحقق؛ الخاطئ لا يكتب) · `personalize` (ترقية بنموذج لغة) · `retry` (خطة جديدة بعد فشل التحقق) |
| `POST /api/student/verification` | `start` أسئلة **جديدة غير مكرّرة** (نفس CLO ونفس مستوى بلوم) · `submit` تقييم + محاولات `phase=verification` + تحديث الإتقان + نتيجة قبل/بعد |

**مسار الطالب**: مساق ← محاضرة معتمدة ← مفهوم ← جلسة مرشد (مراحل: فهم، ربط، تطبيق، تحليل؛ جولتان–ثلاث لكل مرحلة؛ 3 تلميحات؛ حد 24 رسالة) ← `GapDiagnosis` بالسبب والاقتباس والصفحات ← `RemedialPlan` (مفهوم: شرح+تشبيه+مثال · ربط: خريطة · تطبيق: تدريب موجّه · تحليل: دراسة حالة؛ تنتهي بسؤال تحقق) ← إعادة تحقق ← `VerificationResult`.

**قواعد المرحلة 3 المنفّذة**
- النجاح = كل بُعد مُعاد اختباره ≥ 60 **و** متوسطها ≥ 80 (`VERIFICATION_PASS_MEAN`/`VERIFICATION_DIMENSION_MIN`). عند الفشل يُحفظ أفضل إتقان سابق (`keepBest`) وتُفتح خطة جديدة بنفس التشخيص (`round+1`).
- لا يُعرض على الطالب سؤال غير معتمد أبداً. إذا نفد بنك الأسئلة الجديدة يعيد `start` الكود 409 `waitingForTeacher` وتُنشأ **مسودّات** `-q-<kind>-N` بانتظار اعتماد المدرس.
- بيانات الانطلاق: 137 سؤالاً (80 أساسياً + 57 صيغة معتمدة `-q-<kind>-2` للمفاهيم داخل النطاق)، و`SCHEMA_VERSION` بقي 2 (الحقول الجديدة اختيارية فقط). `APP_VERSION = 0.3.0` (رُفع إلى `0.4.0` في المرحلة 4).
- جلسة مرشد مقفلة بالنطاق: التحاور والتقييم بنصوص الصفحات المعتمدة فقط (`approvedContextChunks`).

**قيود معروفة**: تقليص النطاق المعتمد بعد وجود إتقان/جلسات طلبة على المفاهيم المتأثرة يُرفض (422) بقواعد السلامة · لا مصادقة طلبة (الهوية من القائمة) · ترقية المحتوى بالذكاء الاصطناعي لم تُختبر بمفاتيح مزوّدين حقيقية (المسار المحلي مختبَر كاملاً) · لم يُشغَّل HawkScan (`HAWK_API_KEY` غير مضبوط).

### مسارات المرحلة 4 (RAG والتقييم الدلالي وGemini أولاً)

| المسار | الوصف |
|---|---|
| `POST /api/rag/retrieve` | `{query?, conceptId?, questionId?, lectureId?, courseId?, topK?}` → `{rag, citations[], warnings?}`؛ استرجاع هجين **داخل `approvedPageRange` فقط**. سؤال غير منشور يتطلب صلاحية المدرس. `GET` يصف المحرك |
| `POST /api/ai/status` | اختبار اتصال فعلي: `{ok, mode, status ("Gemini Live"\|"Offline Smart Engine"), model, requestedModel, fellBackFrom, latencyMs, fastModel, fastLatencyMs, structuredOutputs, embeddings}` |

**الملفات الجديدة**: `aiModels.ts` (محلّل الأسماء المستعارة وسلسلة التراجع عند 404 وتذكّر النموذج العامل 30 د) · `aiSchema.ts` (مخططات `responseSchema`) · `aiRoles.ts` (`systemInstruction` لكل دور) · `ragEngine.ts` (مقاطع فرعية ≈320 حرفاً بتداخل جملة، تطبيع عربي، BM25 + تضمينات `gemini-embedding-001` بمخزن LRU، دمج 0.4/0.6، توسيع الاستعلام بعناوين المتطلبات وزن 0.5، حدّ ملاءمة 0.15، قاطع دارة 60ث) · `rubric.ts` (المصفوفة الرباعية وأسقفها) · `ragEvaluate.ts` · `nourAi.ts`.

**قواعد المرحلة 4 المنفّذة**
- **Gemini أولاً**: `AI_PROVIDER=gemini` افتراضياً؛ العميق `gemini-3.8-flash` (أو `GEMINI_MODEL`) والسريع `gemini-3.5-flash-lite` (الافتراضيان منذ 2.0.1؛ `gemini-2.5-flash` يبقى في سلسلة الرجوع التلقائية). الأسماء المتقاعدة/العامة تُوجَّه تلقائياً إلى السلسلة (2.5 ← 3.5 ← 3.6 ← 3.7)، وعند 404 ينتقل الاستدعاء إلى التالي دون ظهور خطأ، وتُظهر الواجهة النموذج الفعلي و`fellBackFrom`. REST v1beta مع Structured Outputs؛ الحرارة 0.2 للتقييم و0.6 لمرشد؛ `systemInstruction` لكل دور.
- **كل مخرَج يحمل `citations {pageNumber, paragraph, snippet, relevanceScore}`** مستخرجة فعلاً من نص المحاضرة: الأسئلة المولَّدة، ردود مرشد، التشخيص، الأنشطة العلاجية، رسالة الختام. بلا مفتاح: BM25 عربي + توسيع المتطلبات (`Local Semantic RAG`)؛ معه: `Gemini <النموذج> + Embeddings`.
- **المصفوفة الرباعية** (دقة · ربط بالمتطلب · تمثيل تطبيقي · تعليل سببي) بأوزان حسب نوع السؤال، وأسقف: <5 كلمات→12، لا تطابق→12/45، «لا أعرف»→40، تطبيقي بلا مثال ≤68، تحليلي بلا تعليل ≤68، ربط بلا ذكر المتطلب ≤68. مسار الذكاء يمزج درجة النموذج 50/50 بالمحلية (حدّ ±35).
- **مرشد يستقصي المتطلب الضعيف أولاً** (إتقانه المسجَّل < `DIMENSION_WEAK_THRESHOLD` وداخل النطاق) مرة واحدة لكل جلسة (`session.prerequisiteProbed`).
- **الواجهة**: `AiSettingsModal` (تبويب Gemini افتراضي، مفتاح AI Studio المجاني، قوائم النماذج + اسم مخصص، زر «اختبار الاتصال بـ Gemini» بزمن ms وشارة `Gemini Live`/`Offline Smart Engine`) · `RagEvidence` (درج أدلة قابل للطي بشارة المحرك والتطابق الدلالي %) تحت ردود مرشد وفي «تحليل آخر شرح» والتشخيص وخطوات المسار العلاجي وصفوف بنك الأسئلة · `RubricBars`.
- `APP_VERSION = 0.4.0`، `SCHEMA_VERSION` بقي 2 (كل الحقول الجديدة اختيارية).

**قيود معروفة (المرحلة 4)**: لم يُختبر Gemini بمفتاح حقيقي (التحقق مقابل خادم وهمي محلي يحاكي v1beta) · HawkScan غير مُشغَّل (`HAWK_API_KEY` غير مضبوط) · التضمينات تُخزَّن في الذاكرة فقط (تضيع عند إعادة التشغيل) وبحدّ ≤400 مقطع.

### المرحلة 5 — المصادقة والأدوار (0.5.0)

- **الافتراضيان (2.0.1)**: `gemini-3.8-flash` (عميق) و`gemini-3.5-flash-lite` (سريع). سلسلة الرجوع عند 404: العميق 3.8 ← 3.7 ← 3.6 ← 3.5 ← `gemini-2.5-flash`؛ السريع 3.5-lite ← 3.1-lite ← 2.5-flash-lite ← 2.5-flash. التضمين `gemini-embedding-001` + BM25 عربي محلي كبديل. (`aiModels.ts`)
- **المصادقة** (`lib/auth.ts`، `node:crypto` فقط): `scrypt` (N=16384, r=8, p=1، ملح 16 بايت، مقارنة بزمن ثابت) · رمز جلسة `base64url(payload).base64url(HMAC-SHA256)` داخل ملف ارتباط `edumaster_session` (`HttpOnly; SameSite=Lax; Path=/`، و`Secure` خلف HTTPS) · السر من `EDUMASTER_SESSION_SECRET` وإلا يُولَّد ويُحفظ في `.data/session-secret` (0600) · بصمة التجزئة داخل الرمز فتغيير كلمة المرور أو تعطيل الحساب يُبطل الجلسات فوراً · الدخول برسالة فشل واحدة وتجزئة وهمية للحسابات غير الموجودة (لا تعداد حسابات) · تحديد معدل لكل عميل ولكل معرّف · فحص `Origin == Host` على الطلبات المعدِّلة المعتمدة على ملف الارتباط (CSRF).
- **مسارات المصادقة**: `GET /api/auth/google[?code=&next=]` (بدء الدخول بحالة موقَّعة + nonce) · `GET /api/auth/google/callback` (يُنشئ/يطابق الحساب؛ الدور افتراضياً طالب، ومدرس/جودة بقوائم `EDUMASTER_INSTRUCTOR_EMAILS`/`EDUMASTER_QA_EMAILS`) · `POST /api/auth/login` (كلمة مرور — للحسابات المنشأة بـ `user:create` فقط، بلا واجهة) · `POST /api/auth/logout` · `GET /api/auth/me` (المستخدم والدور والصلاحيات) · `GET|POST /api/auth/demo` (الدخول السريع). `GET /api/session` يتطلب هوية ويعيد المستخدم وحالة الذكاء.
- **الحسابات التجريبية** (`seedUsers.ts`): ليان (متعثرة، bigo)، أحمد (فشل تحققه الأول — **ليس «متقناً» في بيانات الانطلاق**)، سارة (متقنة)، د. سامي المصري (مدرس DS)، أ. د. منى الخطيب (ضمان الجودة). بلا كلمات مرور، وتعمل **فقط** عبر `/api/auth/demo` حين يكون `EDUMASTER_DEMO_MODE=true` (أو خارج الإنتاج)؛ وفي الإنتاج بلا هذا المتغير تُرفض وتبطل جلساتها.
- **مصفوفة الصلاحيات (تُفرض في الخادم)**:

| المورد | طالب | مدرس | ضمان الجودة | رمز برمجي |
|---|---|---|---|---|
| `/api/student/*` قراءة | نفسه فقط | طلبة شعبه | الكل | الكل |
| `/api/student/*` كتابة (جلسة، خطة، تحقق) | نفسه فقط | ✗ | ✗ | ✓ |
| `/api/lectures/*` (رفع، نطاق، قراءة النص الخام) · `/api/ai/generate` · `POST /api/questions` · `PATCH /api/questions/:id` | ✗ | مساقاته فقط | ✗ (للقراءة فقط) | ✓ |
| `GET /api/questions*` (نماذج الإجابات) | ✗ | مساقاته | الكل | ✓ |
| `/api/teacher/bootstrap` · `/api/teacher/students` | ✗ | مساقاته/شعبه | الكل | ✓ |
| `/api/state` | ✗ | summary · reset · PUT · PATCH بمساقاته | summary · full · collection · qa | ✓ |
| `/api/ai/evaluate` · `/api/rag/retrieve` | ✓ (المنشور فقط) | ✓ | ✓ | ✓ |
| الصفحات | `/student` · `/knowledge-map` (إتقانه فقط) | `/` · `/teacher` · `/knowledge-map` | `/` · `/teacher` (قراءة) · `/qa` · `/knowledge-map` | — |

- **ملكية المساق**: يملك المدرس المساق إن كان له فيه شعبة (`access.ts`). تعديل/قراءة مساق غيره ⇒ 403 `not_your_course`.
- **عزل الطالب**: `resolveStudentTarget` تُلزم هوية الطالب من الجلسة؛ أي `studentId` مختلف ⇒ 403 `other_student`، وتخمين معرّف جلسة/خطة طالب آخر لا يكشف شيئاً.
- **الصفحات**: حراس خادم (`pageGuard.ts`) على `/` و`/qa` و`/knowledge-map` تمنع تسرّب بيانات الصفحات المولَّدة على الخادم، و`RouteGuard` في المتصفح لتجربة التوجيه فقط.
- **لوحات جديدة**: «تقدم الطلبة» في لوحة المدرس (`GET /api/teacher/students`) وجدول «مقارنة الشعب» في `/qa`.

**قيود معروفة (المرحلة 5)**: لا استرجاع كلمة مرور ولا تأكيد بريد (يلزم خدمة بريد خارجية) · حد المعدل في ذاكرة العملية (لا يشارك بين نسخ متعددة) · `PUT /api/state` و`reset` مقصوران على `qa_admin` أو `EDUMASTER_ADMIN_TOKEN` (منذ 1.0.0) · «إعادة التهيئة» تحذف الحسابات المسجَّلة وتعيد الحسابات التجريبية فقط · لا قفل لحسابات بعد محاولات فاشلة سوى تحديد المعدل · التخزين ملف JSON (أنسب لخادم واحد).

### ملفات المرحلة 6 (1.0.0)

```
src/lib/knowledgeMap.ts        بناء الخريطة: تخطيط طبقي، ألوان، مسار السبب الجذري، اختناق (>30% وعيّنة ≥3)
src/lib/qaShared.ts            ثوابت وحالات المخرجات (75/60) المشتركة مع العميل
src/lib/qaReport.ts            لوحة الجودة، CSV (BOM + حماية حقن الصيغ)، نص التنبيه العلاجي
src/lib/secretBox.ts           AES-256-GCM لرموز OAuth (iv.tag.cipher)
src/lib/classroom.ts           OAuth موقَّع، مزوّد Google (REST) ومزوّد الجسر، استيراد الطلبة/المحاضرات
src/lib/groups.ts              المجموعات وأكواد الانضمام (إنشاء/تجديد/انضمام)
src/lib/googleAuth.ts          دخول Google (OAuth code flow، state/nonce، الأدوار)
src/lib/brand.ts               اسم المساعد المعروض (ASSISTANT_NAME)
src/data/classroomBridge.ts    كتالوج وضع الجسر (3 مساقات، 5 مواد)
src/app/api/knowledge-map · qa · qa/export · qa/alerts · notifications
src/app/api/integrations/classroom (+ /callback) · groups (+ /[id], /join) · auth/google (+ /callback)
src/app/knowledge-map · qa · qa/report
src/components/knowledge/KnowledgeGraph.tsx · qa/QaBoard.tsx · teacher/ClassroomPanel.tsx
src/components/student/StudentAlerts.tsx · GroupsBar.tsx · teacher/GroupsPanel.tsx
```

**مخطط 4**: `notifications` و`classroomSyncs` و`classroomLinks`؛ `Student.source/externalId`؛ الترحيل من 2 و3 في `migrateStored`.

**المسارات**: `GET /api/knowledge-map?course=&section=` (كل الأدوار بنطاقها) · `GET /api/qa` و`/api/qa/export?format=csv` (مدرس بنطاق شعبته، ضمان جودة كل شيء) · `GET|POST /api/qa/alerts` (409 لتكرار تنبيه غير مقروء لنفس المفهوم، 403 خارج النطاق) · `GET|POST /api/notifications` (الطالب) · `GET|POST /api/integrations/classroom` (مدرس فقط: `?course=` معاينة، `?action=connect`، POST `import_students|import_lecture|disconnect`) · `GET|POST /api/groups` (طالب: مجموعاتي؛ مدرس: مجموعاته مع الأكواد وإنشاء مجموعة) · `PATCH /api/groups/[id]` (`regenerate_code|set_invite|update`، لمالك المجموعة فقط) · `POST /api/groups/join` (طالب، {code}؛ أخطاء: `invalid_code` 404، `invite_closed` 403، `group_full`/`already_in_course` 409).

**قرارات يجب الحفاظ عليها**: الاختناق طبقة مستقلة (حلقة/شارة) لا تغيّر لون العقدة · المحاضرة المستوردة من Classroom مسودة بلا نطاق معتمد وأسئلتها غير منشورة · `PUT /api/state` لا يمسح `classroomLinks` والحسابات · كود الانضمام = `Section.groupCode` (يُقارَن بتجاهل الحالة والشرطات والمسافات والأرقام العربية) · لا ينضم الطالب لمجموعتين في المساق نفسه · الحسابات التجريبية لا تُطابَق بالبريد في تدفق Google · أسماء الملفات الداخلية `nour` لم تتغير (الاسم المعروض فقط).

**قيود معروفة (1.0.0)**: «إعادة التهيئة» تحذف الحسابات المسجَّلة · حد المعدل في ذاكرة العملية · تعريف «المتعثر» (فجوة أو تشخيص مفتوح) يُنتج عقد اختناق كثيرة في بيانات الانطلاق · مسار Google OAuth الحقيقي مُختبَر بمحاكاة الشبكة فقط (بلا بيانات اعتماد فعلية) · طلبة Classroom المستوردون بلا دخول حتى يسجّلوا بالبريد نفسه.

### ملفات الإصدار 1.2.0 (المخطط 5)

- **التنقل**: `lib/navigation.ts` (روابط الشريط الجانبي حسب الدور + `?tab=`) · `components/AppShell.tsx` (يستعمل `useSearchParams` داخل Suspense، الطي في localStorage) · `AppNav.tsx` حُذف.
- **البطاقات**: `components/cards.tsx` (`TONE_STYLES` بفئات Tailwind حرفية — لا تُبنى ديناميكياً وإلا حذفها JIT).
- **المجموعات**: `lib/groupManage.ts` (غلاف: لون/صورة data URL ≤220k، `removeStudentFromGroup` يضيف إلى `Section.formerStudentIds` ليبقى قيد عضوية المحاولات سليماً، ويُمسح عند إعادة الانضمام) · `lib/groupViews.ts` · `api/groups/[id]` (GET أعضاء؛ PATCH: regenerate_code|set_invite|update|set_cover|remove_student).
- **الكويز المباشر**: `lib/liveQuiz.ts` + `api/live-quiz` (GET/POST) + `api/live-quiz/[id]` (PATCH launch|close|delete) + `api/live-quiz/[id]/answer` (POST). كويز مباشر واحد لكل مجموعة؛ إجابة نهائية واحدة لكل سؤال؛ الجواب الصحيح لا يصل للطالب إلا بعد إجابته أو بعد الإغلاق؛ التحديث بالاستطلاع (3ث) لا WebSocket. المخزن `db.liveQuizzes`.
- **الحضور**: `lib/attendance.ts` + `api/attendance` (GET/PUT/DELETE، `format=csv`) — كشف واحد لكل (مجموعة، تاريخ)؛ CSV بـBOM وحماية من حقن الصيغ. المخزن `db.attendance`.
- **الواجهات**: `components/teacher/{GroupsPanel,LiveQuizPanel,AttendancePanel,useTeacherGroups}` · `components/student/{StudentApp,LiveQuizStudent,PulseButtons}`.
- الاسم المعروض للمساعد في `lib/brand.ts` (`ASSISTANT_NAME = "مرشد"`)؛ المعرّفات الداخلية (`nour`) لم تتغير عمداً.
- الفحص: `npm run verify:live` (54 فحصاً) ضمن `verify:all`.

### ملفات الإصدار 2.0.0 (المخطط 7)

- **قاعدة فارغة**: `data/initialDatabase.ts` (`createEmptyDatabase`: كلية `col-main` + قسم `dep-main` فقط؛ `isDemoSeedRequested()` ⇐ `EDUMASTER_SEED=demo`). كل سكربتات `verify:*` تضبط `EDUMASTER_SEED=demo` في أول الملف. `lib/groups.ts::resolveOrCreateCourse` ينشئ المساق (CLO1 افتراضي بوزن 1) أو يعيد استخدام نفس الرقم في قسم المدرس؛ `classroomMode()` ⇒ `google|bridge|off` (الجسر الوهمي للعرض فقط).
- **مركز المجموعات**: التوجيه بالرابط — `lib/navigation.ts` (`GROUP_PARAM="g"`، `isHubView`، `hrefForItem`)؛ `components/hub/{TeacherHub,StudentHub,GroupCard,CreateGroupDialog,GroupHeader}` · `components/useGroups.ts` (مخزن مشترك: طلب واحد، حداثة 8ث، `invalidateGroups/resetGroups`). **لا تستعمل `group` كمعامل** (يستعمله رد Google).
- **AppShell**: وضع hub (شريط علوي فقط) مقابل workspace (شريط جانبي مثبّت من md، طيّ تلقائي تحت xl، زر تبديل دائم، درج تحت md، `h-dvh`).
- **الاستطلاعات**: `Poll` في `types` + مصفوفة `polls` (المخطط 7، ترحيل v6) · `lib/{polls,pollLimits}.ts` · `api/polls[/id[/vote]]` · أحداث SSE الصامتة `poll_vote` (للمدرس) و`poll_update` (للطلبة) · `components/{PollBars,teacher/PollsPanel,student/PollsStudent}`. استطلاع مفتوح واحد لكل مجموعة؛ الطالب لا يرى النسب قبل `shareResults`.
- **العارض**: أصل الملف في `<dataDir>/lecture-files/<id>.bin` (`lib/lectureFiles.ts`) و`Lecture.hasOriginal`؛ `lib/lectureAccess.ts` (الطالب: النطاق المعتمد فقط، والأصل الكامل لا يُقدَّم إلا إن شمل النطاق المحاضرة كلها) · `api/lectures` (قائمة) · `[id]/file` (nosniff + CSP sandbox) · `[id]/pages` · `lib/documents.ts` (PPTX/DOCX عبر jszip) · `components/viewer/{LibraryPanel,DocumentViewer,PdfCanvas,AnonSidePanel}` (pdf.js كسول؛ خطوط وcmaps وwasm في `public/pdfjs` تُنسخ تلقائياً من node_modules عبر `scripts/copy-pdfjs-assets.mjs` — postinstall/prebuild/predev — ولا تُرفع إلى git؛ الـcanvas بدقة `devicePixelRatio`؛ زر «تحميل PDF» في الشريط).
- **الشخصية**: `components/BotAvatar.tsx` (SVG أصلي، mood). **المحادثة**: `NourSessionPanel` بارتفاع ثابت، `min-h-0`، تمرير للأسفل فقط إن كان المستخدم قرب القاع، و`apiRef` لمنع إعادة تهيئة الجلسة.
- الفحص: `npm run verify:polls` (46 فحصاً: استطلاعات، عارض، PPTX/DOCX، قاعدة فارغة) ضمن `verify:all`؛ `npm run check:google` لفحص إعداد Google.

### ملفات الإصدار 1.4.0

- **البث اللحظي**: `lib/realtime.ts` (سجل مشتركين في `globalThis` + `publishDiff(before, after)` يُستدعى من `storage.updateDatabase` **بعد** نجاح الكتابة؛ الجديد = ذيل المصفوفات لأنها إلحاق فقط) · `api/events` (SSE، مفتاح `teacher:<id>`/`student:<id>`، نبضة كل 20ث، `no-transform` كي لا يضغطه Next) · واجهة: `components/RealtimeNotifier.tsx` (يُركَّب في AppShell: Toast + نغمة + حدث DOM `edumaster:realtime`) · `components/useRealtimeRefresh.ts` (اللوحات تُعيد التحميل فوراً) · `lib/beep.ts` · `components/SoundToggle.tsx`.
- **رسائل الطالب**: `lib/messages.ts` (`sendStudentMessage` نوع `direct`، `studentSent`، `InboxItem` في `buildMessageLog`) · `api/messages/direct` · `api/notifications` يعيد `sent`. أسئلة مجهولة: `GET` للمدرس فقط.
- **السجل الدائم**: `lib/appendOnly.ts` (`appendOnlyViolations` يُستدعى في `updateDatabase` فيرفض الكتابة) · `lib/messageSeal.ts` (`appendMessage/appendAnon` هما الإلحاق الوحيد المسموح؛ `verifySeals` في فحص السلامة) · `storage.replaceDatabase` يبقي الرسائل/الأسئلة/الإشعارات الحالية دائماً · `resetDatabase` يؤرشف في `message-archive/`. **استثناءان مصرَّح بهما صراحةً**: (1) أسئلة المحاضرة المجهولة: المدرس صاحب المجموعة يحذف سؤالاً أو الكل (`deleteAnonQuestion/deleteAnonQuestionsOfSection`)؛ (2) الرسائل السرية: رئيس القسم وحده. كلاهما يمرّ بمجموعتي معرّفات صريحتين `removableAnonQuestionIds/removableConfidentialIds` يملؤهما المُعدِّل (الحارس يرفض أي حذف خارجهما) وتُؤرشَف نسخة قبل الحذف (`anon-question-delete`/`confidential-delete` في `edumaster_archive`، أو `message-archive/deleted-*.json`) ويُفتح مشغّل PG بـ `app.allow_purge`. **قرار يجب الحفاظ عليه**: لا تُضف أي `DELETE` ولا تقليماً لباقي المصفوفات (الرسائل، الإشعارات…)؛ للحالة التشغيلية فقط حقول `status/handledAt/readByTeacherAt/readAt`. إزالة الازدواجية (dedupe 60ث) تخصّ الإشعارات التلقائية المتطابقة فقط.
- **الشعار**: `components/HebronLogo.tsx` + `public/hebron-university-logo.png`.

### ملفات الإصدار 1.3.0 (المخطط 6)

- **المساق اليدوي**: `Section.courseName/courseCode` (تسميات على المجموعة لا سجلات `Course` جديدة، لتفادي أخطاء أوزان مخرجات التعلّم) · `lib/groups.ts` (`cleanCourseName/Code`، كود الانضمام يبدأ بالرمز) · `groupViews.ts`/`studentView.ts` يفضّلان التسميات.
- **البروفايل**: `lib/profile.ts` (data URL ≤120k، فحص البايتات السحرية JPEG/PNG/WebP، `canViewAvatar`: مدرس↔طلبته وضمان الجودة للجميع) · `api/profile` (GET/PATCH) · `api/profile/avatar/[userId]` (بايتات + nosniff + CSP) · `lib/avatarUrl.ts` · `components/{Avatar,ProfileDialog}.tsx`. `AuthUser.avatarUrl` رابط بنسخة `?v=` لا بيانات.
- **الأسئلة المجهولة**: `lib/anonQuestions.ts` · `api/anon-questions[/id]`. **لا حقل مؤلف إطلاقاً** (والسلامة ترفض `studentId/authorId`)؛ حد المعدل في الذاكرة فقط كي لا يُربط سؤال بطالب في التخزين. تصل المدرس وحده (1.4.0: لا خلاصة للزملاء).
- **Excel التراكمي**: `lib/attendanceXlsx.ts` (exceljs، يُبنى عند الطلب من كل الكشوف فيبقى الملف واحداً بأعمدة تتزايد؛ المتأخر = «غائب»؛ COUNTIF حقيقية) · `lib/attendance.ts` (`countAbsences`, `absenceStats`, `notifyAbsences` لمن صار غائباً حديثاً فقط، دون تكرار عند إعادة الحفظ).
- **الرسائل/الإشعارات**: `lib/messages.ts` (`notifyStudents` موحَّد: يكتب سجل المدرس + إشعاراً لكل طالب، مع إزالة تكرار 60ث) · `lib/messageLimits.ts` (ثوابت آمنة للعميل) · `api/messages[/reply]` · `api/notifications` (يعيد `replies`) · أنواع الإشعار `remedial_alert|lecture_update|quiz_launched|group_update|absence|message` · `components/teacher/MessagesPanel` و`components/student/StudentMessages`. محفّزات تلقائية: `liveQuiz.ts` (إطلاق)، `lectures/upload`، `lectures/[id]/scope`، `groups/[id]` (تعديل)، `attendance.ts` (غياب).
- **حارس الكويز**: `lib/liveQuiz.ts` (`recordViolation`، `QUIZ_MAX_VIOLATIONS=3`، دمج حدثين خلال 2ث، من أنهى كل الأسئلة لا يُعاقَب، `submitAnswer` يرفض المقفول 403 `quiz_locked`) · `api/live-quiz/[id]/violation` · `lib/examGuard.ts` (حالة «اختبار جارٍ» يقرؤها `AppShell` لمنع الخروج) · الحارس في `LiveQuizStudent.tsx` (`useExamGuard`).
- الفحص: `npm run verify:features` (66 فحصاً) ضمن `verify:all`.

### تدقيق 2.0.1 (أمان + منطق + نماذج) — قواعد يجب الحفاظ عليها
- **`next` (إعادة التوجيه)**: `safeNextPath` في `googleAuth.ts` يقبل مساراً داخلياً نسبياً فقط يبدأ بـ `/` لا بـ `//`، ويرفض `\` وأي محرف تحكم/مسافة وأي مسار يُحلَّل إلى أصل آخر و`/api/*` و`/login*`. يُطبَّق في `/login` وبدء Google والـ callback (الحالة الموقَّعة تحمل `nx` المنقّى).
- **حالة OAuth**: `createLoginState`/`verifyLoginState` (HMAC + بذرة في ملف ارتباط HttpOnly على `/api/auth/google` + صلاحية 10 دقائق)؛ حالة Classroom مرتبطة بمعرّف المدرس بمفتاح مشتق منفصل.
- **سر الجلسة**: `isPlaceholderSecret` يرفض القيم النموذجية (`change-me…`، `your-secret…`، حرف مكرّر…) مع تحذير، ويولّد سراً عشوائياً بدلها. `.env.example` لا يحمل سراً جاهزاً. السر الحقيقي: 96 سداسياً في `.env.local`.
- **CSRF**: `isSameOrigin` يرفض `Sec-Fetch-Site: cross-site` حتى بلا `Origin`، ويطابق `Origin`/`Host` لباقي الطلبات غير القراءة.
- **حراس الصفحات**: كل `page.tsx` عدا `/login` يستدعي `requirePageUser` (وفحص ذلك آلي في `verify:security`). حماية البيانات الفعلية تبقى في الـ API (`requireRole` + `resolveStudentTarget`).
- **اختبار الأمان** يمسح كل `route.ts` تلقائياً: أي مسار جديد بلا حارس يُفشل `verify:security`؛ أضف المسار العام الجديد (إن وُجد) إلى قائمة PUBLIC فقط عند الضرورة.
- **`.env.local`**: مُستثنى في `.gitignore` مع `.env*.local` و`.data/`؛ `EDUMASTER_SEED=demo` للتجربة فقط.

## 6) قرارات تصميم يجب الحفاظ عليها

- ترقيم الصفحات **تراكمي على مستوى المساق**؛ مفهوم «ضمن النطاق» إذا كانت **كل** صفحات نقاطه الرئيسة معتمدة.
- أنواع الأسئلة الأربعة تقيس الأبعاد الأربعة للفجوة؛ البُعد ضعيف تحت 60.
- بيانات QA **تُحسب من بيانات الطلبة** ولا تُكتب يدوياً؛ نموذج الخطر انحدار لوجستي أساسي بفترات ثقة (دلتا) وعتبة تعثر 0.45.
- بيانات الانطلاق حتمية (`mulberry32`) فنفس المعرّف يعطي نفس الدرجات.
- كل تعديل من واجهة المدرس يمر عبر `guardedUpdate` (مقارنة أخطاء السلامة قبل/بعد → 422) وتُعاد QA.
- `generate`/`evaluate` لا يقرآن إلا نص الصفحات المعتمدة؛ مدخلات الطالب تُمرَّر للنموذج كبيانات داخل `<data>` (دفاع من حقن التعليمات).
- نشر السؤال = معتمد **و** مفهومه داخل النطاق (يُزامَن تلقائياً عند تغيير النطاق أو الاعتماد).
- الحالات المرجعية: ليان (خطة bigo → تحقق ناجح 31→82)، أحمد (خطة keys → فشل التحقق 28→49)، دانة (bias → ناجح 65→84).

## 7) خارطة المراحل

1. ✅ الأساس وطبقة البيانات
2. ✅ استيعاب المحاضرات، المحرك الهجين، لوحة المدرس
3. ✅ واجهة الطالب وجلسة «مرشد»، التشخيص الرباعي، المسار العلاجي، إعادة التحقق
4. ✅ RAG واعٍ بالصفحات، التقييم الدلالي الرباعي، Gemini أولاً
5. ✅ المصادقة الحقيقية، الأدوار الثلاثة (RBAC)، إدارة حسابات الطلبة
6. ✅ الخريطة المعرفية، لوحة الجودة والتنبؤ، تكامل Classroom (1.0.0)
7. ✅ الشريط الجانبي والبطاقات، غلاف المجموعات وإدارة الطلبة، الكويز المباشر، الحضور (1.2.0)
8. ✅ المساق اليدوي، البروفايل، الأسئلة المجهولة، Excel التراكمي، الرسائل والإشعارات، حارس الكويز (1.3.0)
9. ✅ البث اللحظي SSE، رسائل الطالب للمدرس، السجل الدائم غير القابل للحذف، شعار جامعة الخليل (1.4.0)
10. ✅ قاعدة فارغة، مركز المجموعات، الاستطلاعات المباشرة، العارض المدمج، شخصية مرشد، شريط جانبي متجاوب (2.0.0)

**6/6 ✅ — اكتملت المراحل.**
