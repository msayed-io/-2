# ENGINE_GUIDE.md — محرك تتبع التلاوة القرآنية (Quran Tracking Engine)

مكتبة TypeScript مستقلة مضبوطة بدقة، مستخرجة منطقياً من مستودع **Natlu** المرجعي
(`github.com/Recite-Quran/Natlu`) ومبنية للعمل مع حزمة **`@quran-lab/tajweedformer` (SDK v4)**
في تطبيقات الويب و Capacitor.

كل سطر في هذه المكتبة مراجَع سطراً بسطر مقابل مصدرين:
1. كود Natlu الأصلي (`highlighting_controller.dart`, `main.dart`, `app_state.dart`,
   `app_audio_processor.dart`, `tracking_screen.dart`) — منطق التتبع والتظليل ودورة الحياة.
2. التوثيق الرسمي الحرفي لـ SDK v4 (`sdk.quranlab.ai/docs`: quickstart/web, feedback,
   engine, reference, concepts, errors) — واجهة الجلسات ومحرك التقييم المعاير.

---

## 1) محتويات الحزمة (البنية المعيارية الموحدة)

> للدليل التشغيلي الكامل للدمج في أي مشروع آخر (React أو Vanilla TS)، راجع أيضاً **`src/engine/SKILL.md`**.

```
src/engine/
├── index.ts                       نقطة التصدير الوحيدة (Public Barrel) — استورد منها كل شيء
├── QuranTrackingEngine.ts         العقل المنسق المستقل عن أي إطار واجهة (useSyncExternalStore / Vanilla TS)
├── SKILL.md                       وثيقة المهارة والمعمارية المحمولة لإسقاط المجلد في أي مشروع
├── core/
│   ├── types.ts                   العقد الموحد للأنواع ومفردات الرموز (38 token) وبِتّات الإحداثيات
│   ├── config.ts                  إعدادات المحرك المثلى وقواعد التجويد وأزمنة التلاوة
│   ├── sessionConfig.ts           اختيار السياق الزمني (c16/c32/c64) وقراءة سياق المعايرة
│   ├── modelManager.ts            المدير الدافئ (Warm Singleton) + عداد RMS + الكتم البرمجي + دورة الحياة
│   └── referenceManager.ts        محوّل مراجع السور والآيات المستقل عن ملفات الواجهة
├── tracking/
│   ├── liveAligner.ts             التتبع اللحظي للكلمات + قياس سرعة النطق التكيفية (phonemesPerSec)
│   ├── alignmentEngine.ts         محرك المطابقة الصارمة (Strict Lip-Sync) والكبسولة العائمة
│   └── reanchorEngine.ts          محرك إعادة التموضع التلقائي والقفز الأمامي للآيات
├── evaluation/
│   ├── feedbackEngine.ts          محرك الفحص المعاير بدقة double-precision (خطوات 01–14 الرسمية)
│   ├── phoneticInspector.ts       محلل البصمة الصوتية والفواصل الزمنية الدقيقة للمدود والمخارج
│   ├── wordFeedback.ts            ملخص ملاحظات الكلمات والآيات الخالية من المصطلحات البرمجية
│   └── tajweedEvaluator.ts        واجهة التقييم الموحدة
├── memory/
│   ├── highlightStore.ts          مخزن حالات الكلمات الثنائي المضغوط (HighlightStore 1:1)
│   ├── masteryTracker.ts          استمرارية الجلسة وحفظ المتقن سابقاً + قائمة مواضع المراجعة المرتبة
│   └── hifdh.ts                   محرك وضع الحفظ الصارم وإخفاء/إظهار الكلمات
└── localization/
    ├── labelsAr.ts                التسميات العربية لأخطاء التجويد والأصوات
    └── rulings.ts                 رسائل الأمانة العلمية وإرشادات الخطأ الخالية من الفتاوى
```

---

## 2) التثبيت والتهيئة

### أ. التثبيت

```bash
npm install @quran-lab/tajweedformer@4.1.2
```

أو عبر وسم السكربت (يضع `QuranLab` على الصفحة — مناسب لـ Capacitor):

```html
<script src="https://web.quranlab.ai/4/loader.js" crossorigin="anonymous"></script>
```

> **مهم لـ Capacitor**: حسب توثيق Quran Lab الرسمي، صفحة `capacitor://localhost`
> لا تشغّل إطار Quran Lab. الحل الرسمي: قدّم صفحتك من نطاق https خاص بك
> وادمجها `<iframe src="https://app.example.org/recite.html" allow="microphone">`
> — وعلى Android يكفي ضبط `server.hostname` على نطاقك.

### ب. سياسة أمان المحتوى (CSP)

أضف وفق التوثيق الرسمي:

```
script-src  https://web.quranlab.ai https://web2.quranlab.ai https://web-b.tajweedformer.com https://web-g.tajweedformer.com https://web-a.tajweedformer.com blob:
frame-src   https://web.quranlab.ai https://web2.quranlab.ai https://web-b.tajweedformer.com https://web-g.tajweedformer.com https://web-a.tajweedformer.com
connect-src https://web.quranlab.ai https://web2.quranlab.ai https://web-b.tajweedformer.com https://web-g.tajweedformer.com https://web-a.tajweedformer.com https://api.quranlab.ai https://api-b.tajweedformer.com https://api-g.tajweedformer.com https://api-a.tajweedformer.com https://*.r2.cloudflarestorage.com
```

وأبقِ `Permissions-Policy: microphone=(self)`.

### ج. الإنشاء والتهيئة عند تحميل الصفحة (وليس عند ضغط المايك!)

```ts
import { QuranTrackingEngine } from './engine';

const engine = new QuranTrackingEngine({
  key: import.meta.env.VITE_QURANLAB_KEY,   // مفتاح web: qlk_v1_… (مقيّد بنطاقك)
  config: {
    listeningContext: 'balanced',            // السياق المتوازن (افتراضي هذه الحزمة)
    // للتعلم بدون معلم، توصي Quran Lab بـ 'strict' (أقل إنذارات كاذبة: 0.5%)
    wordLevel: 'general',
    enableAutoReanchor: true,
    enableEarlyMatching: true,
    liveConfidenceFloor: 0.75,               // قاعدة التزامن الصارمة
    liveWindowWords: 2,                      // الكلمة الحالية + التالية فقط
    endOnSilenceMs: 1500,                    // النطاق المسموح 500..60000
  },
  // المرة الأولى فقط: نسبة تنزيل النموذج (55.5 MB في SDK v4)
  onModelProgress: (fraction, loaded, total) => {
    progressBar.value = Math.round(fraction * 100);   // تظهر في المرة الأولى فقط
  },
  onStatus: (s) => updateMicButton(s),      // idle/downloading/warming/ready/listening/…

  // ── أحداث الكبسولة العائمة ──
  onWordChange:    (surah, ayah, wordIndex) => moveCapsuleTo(surah, ayah, wordIndex),
  onWordProgress:  (p) => resizeCapsule(p.wordIndex, p.progress, p.startMs, p.endMs),
  onWordEvaluated: (e) => paintWord(e.surah, e.ayah, e.wordIndex, e.status, e.errors),
  onAyahComplete:  (a) => onAyahFinished(a.surah, a.ayah),
});

// عند تحميل الصفحة — الإحماء الصامت في الخلفية (مرة واحدة):
const teardown = engine.init();
```

> لماذا `engine.init()` عند تحميل الصفحة؟ هذا هو نمط **Warm Singleton** المطلوب:
> يُنشأ `TajweedClient` ويُفتح `client.model()` مرة واحدة في الخلفية، فيكون زر
> المايك جاهزاً **بتأخير 0ms** دون أي شاشة "جاري التحضير". بعد أول تنزيل يُفتح
> النموذج من تخزين المتصفح — حتى دون إنترنت.

---

## 3) ربط زر المايك الفوري

```ts
micButton.onclick = async () => {
  if (engine.isRecording) {
    // إيقاف: إنهاء الأخذ + الفحص المعاير على heads الأخذ كاملاً + أحكام الكلمات
    const evaluation = await engine.stopRecitation();
    // evaluation: { words, sites, madd, heardOnly, calibrationSha256, setUsed }
  } else {
    // بدء: فوري 0ms متى كان النموذج دافئاً — لا شاشة تحضير
    try {
      await engine.startRecitation(surah, ayah);
    } catch (e: any) {
      if (e.code === 'needs_connection') showDownloadConsentDialog();
      if (e.code === 'microphone_denied')  showMicPermissionHelp();
    }
  }
};
```

### سلوكيات مطابقة لـ Natlu حرفياً

- **أول مرة فقط**: يظهر شريط نسبة التنزيل فوق زر المايك (مثل `mic_bar.dart` في Natlu).
  بعدها: الضغطة تفتح المايك فوراً.
- **موافقة النطاق الترددي على الويب** (اختيارية): مرّر
  `requestDownloadConsent: () => Promise<boolean>` و `isModelCached: () => Promise<boolean>`
  — فيُحمَّم النموذج بصمت إن كان مخزَّناً، وإلا يُستأذن المستخدم قبل أول تنزيل
  (سلوك Natlu بحرفيته في `_init`).
- **قفل الضغط المزدوج**: ضغطتان سريعتان على المايك لا تسبّبان أي عطل (قفل `_isToggling`).
- **كتم برمجي**: `engine.setVerseAudioPlaying(true)` أثناء تشغيل صوت آية — فلا يسمع
  النموذج صوت السماعة (سلوك Natlu في `_startAudioRecordingStream`).
- **عند إخفاء التبويب**: يُنهى الأخذ تلقائياً ويُحرَّر المايك (`visibilitychange`)
  — فلا يظهر خطأ `session_open` ولا `client_exists` عند العودة.
- **حدود الآيات**: لا يُمسح مخزن الصوت عند الانتقال بين الآيات (تعليقات Natlu
  الحرفية: المسح "يُسقط أول حرفين من الآية التالية"). المحاذاة تنتقل تحت الأخذ نفسه.
- **مسح التظليل عند بدء التسجيل**: يُمسح تظليل الآية الحالية وما بعدها فقط،
  والآيات السابقة محفوظة دائماً (سلوك Natlu الحرفي).

---

## 4) أحداث الكبسولة العائمة الأربعة

### `onWordChange(surah, ayah, wordIndex)`
الكلمة التي يجب أن تستقر عليها الكبسولة الآن. تُطلق فقط عند تغيّر فعلي.
**قاعدة صارمة**: لا قفز استباقي — المؤشر البصري يسبق الحقيقة المستقرة بكلمة واحدة
كحد أقصى، وفقط عندما سُمعت بداية الكلمة التالية بثقة ≥ 0.75 والكلمة الحالية مكتملة صوتياً.

### `onWordProgress(p: WordProgress)`
```ts
{ surah, ayah, wordIndex, progress /* 0..1 */, startMs, endMs, live }
```
- `progress = matchedPhonemes / expectedWordPhonemes` — نسبة اكتمال فونيمات الكلمة.
- `startMs/endMs` من الطوابع الزمنية الحقيقية للرمز (`firstMs`/`lastMs`) — فتحرّك
  عرض الكبسولة وموضعها بنعومة **متزامنة مع سرعة القارئ الفعلية** (تحقيق أو حدر).
- `live: true` أثناء النطق النشط، `false` عند التثبيت.

**مثال كبسولة متحركة:**

```ts
function resizeCapsule(wordIndex: number, progress: number, startMs: number, endMs: number) {
  const el = wordEls[wordIndex];
  const rect = el.getBoundingClientRect();
  capsule.style.transform = `translateX(${rect.left + rect.width * progress}px)`;
  capsule.style.width = `${Math.max(8, rect.width * progress)}px`;
  // endMs - startMs يمنحك المدة الفعلية لنطق الكلمة لمزامنة الحركة (transition)
  capsule.style.transitionDuration = `${Math.min(120, Math.max(30, endMs - startMs))}ms`;
}
```

### `onWordEvaluated(e: WordEvaluation)`
```ts
{ surah, ayah, wordIndex, status: WordStatus, errors: ReciterError[] }
```
يُطلق لكل كلمة **بعد انتهاء الأخذ** (وهذا شرط توثيق Quran Lab: "Flags come from
the whole take, once it has ended"). الحالات 1:1 مع Natlu:

| الحالة | المعنى | اللون المقترح |
|---|---|---|
| `WordStatus.Unread = 0` | لم تُقرأ | — |
| `WordStatus.Green = 1` | صحيحة | أخضر |
| `WordStatus.Yellow = 2` | ملاحظة تجويد (`errors` تحتوي التفاصيل) | كهرماني |
| `WordStatus.Red = 3` | خطأ نطق | أحمر |
| `WordStatus.Neutral = 4` | نُطقت (بلا حكم) | محايد |

### `onAyahComplete({ surah, ayah })`
تكتمل الآية (بعد التقييم)، أو الآيات التي قفزها القارئ (الالتقاط الاستباقي —
نظير حلقة `_ingestEngineState` في Natlu). يُطلق **مرة واحدة** لكل آية.

---

## 5) قاعدة التزامن الصارمة (Strict Lip-Sync) — كيف تعمل بالضبط

طبقتان منفصلتان تماماً في `alignmentEngine.ts`:

1. **الحقيقة المستقرة (Truth)**: لا يحرّكها إلا `chunk.decoded.settled` —
   تُستهلك الرموز المستقرة **مرة واحدة فقط** (مؤشر `_consumed` أحادي الاتجاه)،
   ويجب أن يطابق معرّف الرمز المستقر معرّف الفونيم المتوقع في المصحف
   (**مطابقة طبق الأصل**) أو يكون فاصل كلمات. أي رمز لا يطابق شيئاً يُتجاهل
   ولا يحرّك الكبسولة إطلاقاً.

2. **الطبقة البصرية (Visual)**: تُدمج الحقيقة مع الفونيمات النشطة:
   - الثقة يجب أن تكون **≥ 0.75** (`liveConfidenceFloor`).
   - يجب أن يطابق معرّف الفونيم بداية الكلمة الحالية (الفونيم المتوقع التالي فيها)
     **أو** بداية الكلمة التالية **حصراً** (نافذة: الكلمة الحالية + التالية فقط).
   - أول فونيم غير موثوق يوقف المسح فوراً.
   **النتيجة**: المؤشر البصري يسبق الحقيقة المستقرة بكلمة واحدة كحد أقصى، وعندما
   تصل الرموز المستقرة تؤكد ما عُرض بالضبط — فلا قفز ولا وميض ولا عدّ مزدوج.

---

## 6) إعادة التموضع التلقائي (`reanchorEngine.ts`)

يعالج — دون تجمد الكبسولة أو تشتتها:

| الحالة | السلوك |
|---|---|
| **التردد** | توقف > 100ms (`reanchorStallThresholdMs` — قيمة Natlu الفعلية في `app_state.dart`) → إعادة قفل على الكلمة الحالية |
| **تصحيح القارئ لنفسه** | فونيم نشط ≥0.75 يطابق بداية الكلمة الحالية بعد تقدّم فيها → إعادة قفل على الكلمة (إعادة الكلمة) |
| **إعادة الآية من البداية** | فونيم نشط ≥0.75 يطابق بداية الكلمة الأولى → قفيل نظيف إلى الكلمة 0 |
| **العودة كلمة للخلف** | فونيم نشط ≥0.75 يطابق بداية الكلمة السابقة → سحب الكبسولة كلمة واحدة للخلف فقط (نافذة ضيقة) |
| **القفز بين الآيات** | `catchUpForward` — نقل حرفي لحلقة Natlu: كل آية تخطّاها المؤشر تُعلَن مكتملة (`onAyahComplete`) |
| **نافذة إعادة التوجيه** | نقل حرفي لمنطق `_isRetargeting` في Natlu: أثناء دمج إحداثيات عابر للسور/الآيات، الأحداث لا تُتبع حتى يستقر الإحداثي (`engine.isCoordinateSettled`) |

كل سياسات إعادة التموضع **تسحب المؤشر للخلف فقط** (نحو ما يقوله الصوت فعلاً) —
التقدم للأمام حكر على الدفق المستقر. مرّر `onReanchor` لمراقبة كل عملية.

---

## 7) تقييم التجويد المعاير (`tajweedEvaluator.ts`)

نقل حرفي لخطوات التوثيق الرسمي **01–14**، مربوط حصرياً بـ `model.calibration`:

- **لا معايرة (`calibration === null`) → لا أعلام إطلاقاً** — يُعرض ما سُمع فقط
  (لا عتبات من عندنا أبداً — هذا شرط منع الأخطاء الوهمية).
- **لا مرجع (`reference === null`) →** تُستخدم وحدات جدول quran-tajweed-phonetics
  (مرّر `phoneticJoinProvider` بوحداتها)، وإلا فلا حكم.
- **رواية أخرى غير حفص →** عرض مسموع فقط، لا أعلام (`riwaya`).
- **بروتوكول الحالات** (حرفياً من التوثيق): `validated` يظهر افتراضياً؛
  `experimental`/`unverified` يظهران فقط عند تفعيلهما
  (`optInExperimental`/`optInUnverified` في الإعدادات) ويُوسمان بـ
  `notValidatedYet: true`؛ `off` لا يظهر أبداً.
  (في 4.0.0: التشديد `off` والقلقلة `experimental` — تُقرأ الحالة من النموذج المحمَّل.)
- العتبات: مجموعات المعايرة الرسمية `strict/balanced/sensitive/very_sensitive`
  (الافتراضي هنا `balanced`؛ توصية التوثيق للمتعلم الفردي `strict` = أقل إنذارات كاذبة).
  عتبة العلم: **أكبر قطعياً** من العتبة (التساوي لا يُعلَّم).
- المدود: النسبة r = طول المد / وسيط الحركات القصيرة، والعدّ من قطوع المعايرة
  (`madd.preset_cuts.<set>.<class>`) — مع تصنيف lazim/muttasil/free/fixed2 من
  join الداتا سيت (بادئات القواعد R187/R188/R011_MUQATTAAT، R185_MUTTASIL،
  R186_MUNFASIL/R189_AARED/R184_SILAH_KUBRA) وتعديل المد العارض عند الوقف.
- القلقلة: P(burst) من `attr_qalqalah` على الإطارات e+2..e+13 مقابل `qalqalah.preset_tau`.
- التشديد: P(held) من `gem` class 1 على امتداد الحرف مقابل `gemination.preset_tau`.
- مخرج الكلمة (الخطوة 14): مجموعاته الخاصة `strict/general/beginner` (`wordLevel`).
- النتائج خادمة للأمانة: اعرض دائماً بجانب أي تقييم تلقائي:
  **"التقييم التجويدي التلقائي قد يخطئ، ولا يغني عن الشيخ المتقن."**
  (`TajweedEvaluator.DISCLAIMER_AR` / `DISCLAIMER_EN`).

### جدول join الداتا سيت (مرة واحدة عند بناء التطبيق)

يبني تطبيقك `AyahPhoneticJoin` لكل آية من ملفات
`huggingface.co/datasets/Quran-Lab/quran-tajweed-phonetics` (`quran_phonetics.jsonl`)
حسب توثيق المرجع، ويمرره:

```ts
phoneticJoinProvider: (surah, ayah) => joinTable[`${surah}:${ayah}`] ?? null
// الشكل: { surah, ayah, lengthening: [{unit, cls, counts, ruleId?}], geminate: number[] }
// وعند غياب model.reference أضف: units, wordOfUnit, words (ناتج phones_to_tj3_units)
```

---

## 8) مرجع الواجهة الكامل (API Reference)

### `QuranTrackingEngine` (الواجهة العليا)
| العضو | الوصف |
|---|---|
| `init(): () => void` | إحماء خلفي + ربط visibilitychange؛ يُرجع دالة تنظيف |
| `startRecitation(surah, ayah)` | بدء فوري (0ms عند الدفء) |
| `stopRecitation(): Promise<TakeEvaluation\|null>` | إنهاء + فحص معاير كامل |
| `cancelRecitation()` | إلغاء بلا تقييم |
| `setAyah(surah, ayah)` | اختيار آية (يفتح نافذة إعادة التوجيه) |
| `setVerseAudioPlaying(bool)` | الكتم البرمجي أثناء صوت الآيات |
| `isRecording`, `heardText`, `status`, `isCoordinateSettled` | حالة حية |
| `isWordGreen/Yellow/Red/Neutral/Read(s, a, w)` | قراءات O(1) من المخزن |
| `getWordStatus`, `getWordErrors`, `completedAyahsFor`, `hasAyahHighlights` | قراءات Natlu المطابقة |
| `clearHighlightsForwardFrom(surah, fromAyah)` | مسح أمامي (سلوك Natlu) |
| `currentProgress: WordProgress` | موضع الكبسولة اللحظي |
| `store: HighlightStore` | الوصول المباشر للمخزن + `buildSnapshotMap()` للمزامنة الشبكية |

### `TajweedModelManager` (مفرد لكل مفتاح)
`instance(opts)` · `schedulePrewarm()` · `cancelPrewarm()` · `prewarm()` ·
`ensureEngineReady()` · `getModel()` · `startTake()` · `startPushSession()` ·
`endTake(session)` · `cancelTake()` · `bindVisibility()` · `dispose()` ·
`shouldAcceptAudio(isVerseAudioPlaying, isRecording)`

### `AlignmentEngine`
`loadAyah(s, a)` · `startNewTake()` · `ingestChunk(decoded)` · `reanchorTo(w)` ·
`setSettledWord(w)` · `state` · `currentWord` · `capsuleWord` · `wordCount` ·
`expectedUnitsOfWord(w)` · `onStall` · `setHandlers(...)`

### `ReanchorEngine`
`setTargetAyah(s, a)` · `catchUpForward(surah, fromAyah, toAyah)` · `noteIngested(s, a)` ·
`handleChunk(decoded)` · `onStall()` · `isRetargeting` · `isCoordinateSettled`

### `TajweedEvaluator`
`evaluate(surah, ayah, heads): Promise<TakeEvaluation>` ·
`CalibrationReader` · `statusAllows(status, opts)` · `maddClassFromRuleIds` ·
`maddCountFromRatio` · `medianMean` · `DISCLAIMER_AR/EN`

### `HighlightStore` (نقل Natlu الحرفي)
`setWordStatus` · `markGreen/Yellow/Red/Neutral` · `markAyahCompleted` ·
`getWordStatus` · `isGreen/Yellow/Red/Neutral/Read` · `errorsFor` ·
`completedAyahsFor` · `hasAyahHighlights` · `buildSnapshotMap` (radix-16) ·
`clearAll/clearSurah/clearAllExceptSurah/clearSurahFromAyah` · `ingestAyah`

### `config.ts`
`DEFAULT_ENGINE_CONFIG` (سياق balanced، c16_l64/320ms، auto-reanchor، 0.75، نافذة كلمتان،
صمت 1500ms) · `STRICT_SAFE_SET` · `KNOWN_STREAMING_CONTEXTS` ·
`instantiateTajweedRule` (1:1 مع Natlu: ruleId 1..7,9,10 + سرعات المد) ·
`hydrateReciterError` · `buildSessionOptions` · `resolveStreamingContext`

---

## 9) أكواد الأخطاء (من التوثيق الرسمي — تُعاد كما هي مع `fix` ورابط)

`invalid_argument` · `invalid_key` · `sdk_too_old` · `server_rejected` ·
`client_exists` · `model_unavailable` · `needs_connection` · `download_failed` ·
`storage_full` · `storage_failed` · `model_missing` · `model_invalid` ·
`signature_invalid` · `checksum_mismatch` · `model_incompatible` ·
`runtime_unsupported` · `reference_missing` · `session_open` · `session_closed` ·
`cancelled` · `engine_failed` · `microphone_denied` · `microphone_unavailable` ·
`interrupted` · `sharing_unavailable`

كل خطأ يصل إلى تطبيقك بالشكل: `{ code, message, fix, docs }` — اعرض `fix` للمستخدم.

---

## 10) قيود يجب التصميم حولها (من التوثيق الرسمي)

1. **آية واحدة من البداية للنهاية لكل أخذ** — الحدود والعتبات معايرة على ذلك.
   عند وصل آيتين بلا وقفة يتغير آخر كلمة في الأولى (قراءة صحيحة) — لا تعلّم داخلها.
2. **الأعلام بعد الأخذ فقط** — أثناء التلاوة اعرض المسموع والتتبع اللحظي فقط.
3. **أضعف الحالات**: تسجيلات الهاتف وأصوات الأطفال — لكل العتبات.
4. **الغنة والتفخيم**: لا عتبات مُصدَّرة لهما في 4.0.0 — لا تعلّمهما أبداً.
5. **المد اللازم**: مواقع معايرته قليلة — أضعف فئات المد.
6. **اختبر محركك بمتجهات Quran Lab الرسمية**: لكل معايرة ملف متجات منشور على
   `sdk.quranlab.ai/engine-vectors/` — شغّل حالاته في اختبارات مشروعك
   (سماحية: 0.001 ناتس للنسب، 0.0001 للاحتمالات، 0.001 للنسب الزمنية).

---

## 11) مثال ربط كامل (ويب)

```ts
import { QuranTrackingEngine, WordStatus } from './engine';

const engine = new QuranTrackingEngine({
  key: import.meta.env.VITE_QURANLAB_KEY,
  onModelProgress: (f) => { if (f < 1) showProgress(f); else hideProgress(); },
  onStatus: (s) => {
    micBtn.dataset.state = s; // ready → جاهز 0ms، downloading → أول مرة فقط
  },
  onWordChange: (s, a, w) => scrollCapsuleToWord(s, a, w),
  onWordProgress: (p) => animateCapsule(p),
  onWordEvaluated: (e) => {
    const el = wordEl(e.surah, e.ayah, e.wordIndex);
    el.dataset.status = String(e.status);       // 1 أخضر، 2 كهرماني، 3 أحمر، 4 محايد
    if (e.status === WordStatus.Yellow) {
      el.title = e.errors.map((x) => x.expectedRule?.nameAr ?? x.errorType).join('، ');
    }
  },
  onAyahComplete: (a) => showAyahDone(a.surah, a.ayah),
  onReanchor: (reason, from, to) => console.debug('reanchor', reason, from, to),
});

engine.init(); // الإحماء الخلفي — مرة واحدة عند تحميل الصفحة

micBtn.onclick = async () => {
  micBtn.disabled = true;                       // قفل الضغط المزدفع
  try {
    if (engine.isRecording) await engine.stopRecitation();
    else await engine.startRecitation(currentSurah, currentAyah);
  } catch (e: any) {
    alert(`${e.message}\n${e.fix ?? ''}`);       // الأخطاء تأتي جاهزة الإرشاد
  } finally {
    micBtn.disabled = false;
  }
};
```

---

## 12) مصدر كل منطق (Audit Trail)

| المنطق | المصدر |
|---|---|
| حزم الإحداثيات bit-exact | Natlu `QuranCoordinate` |
| حالات الكلمات 1–4 + قاعدة "التأكيد الأصفر لا يمحو دليلاً" | Natlu `HighlightStore` |
| الالتقاط الاستباقي + نافذة إعادة التوجيه | Natlu `_ingestEngineState`, `_beginRetarget/_endRetarget` |
| قواعد التجويد 1..10 + سرعات المد | Natlu `instantiateTajweedRule` + `recitationSpeed` |
| underheld/overheld | Natlu `hydrateRemoteError` |
| ترتيب زر المايك + قفل الضغط المزدوج + الكتم البرمجي + قاعدة حدود الآيات | Natlu `main.dart _toggleRecord` |
| الإحماء المؤجل 1500ms + epoch + فرع الويب (المخزّن فقط) + موافقة التنزيل | Natlu `_scheduleEnginePrewarm/_ensureEngineReady` |
| إيقاف التسجيل عند الإخفاء | Natlu `tracking_screen.dart` lifecycle |
| سلسلة 16kHz أحادي (للتكامل مع push) | Natlu `app_audio_processor.dart` (chunkMs=480) |
| جلسات listen/session/chunks/finish + الأكواد الـ26 + السياقات c8..c24 | `sdk.quranlab.ai/docs` |
| خطوات الفحص 01–14 + بروتوكول الحالات + المتجهات | `docs/engine`, `docs/feedback` |
| join الداتا سيت (المد/التشديد/الوحدات) | `docs/reference` |
