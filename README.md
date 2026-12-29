# مُرتَّل — تلاوة القرآن الكريم بالرسم العثماني


## المزايا

- **الخط العثماني الأصلي محلياً**: خط `KFGQPC Uthmanic Hafs` (`public/fonts/UthmanicHafs1Ver18.woff2`) محمّل مباشرةً داخل التطبيق مع حفظ طويل الأمد (Immutable Caching).
- **القرآن الكريم كاملاً**: جميع السور الـ 114 وملفاتها في `public/data/surahs/` جاهزة دون اعتماد خارجي وقت التشغيل.

## التشغيل محلياً

```bash
npm install
# أنشئ ملف .env.development.local وضع فيه مفتاح التطوير:
npm run dev
```


```bash
npm test
```

## النشر على Vercel (خطوة بخطوة)

المشروع مجهّز بالكامل لـ **Vercel** عبر ملف `vercel.json` (يتضمن إعدادات Vite، وإعادة التوجيه للـ SPA، وسياسات `Content-Security-Policy` الكاملة لمختبر القرآن، و`Permissions-Policy: microphone=(self)`، والتخزين المؤقت للخطوط والبيانات):

1. **ارفع الكود إلى مستودع GitHub / GitLab / Bitbucket** (ملفات `.env*.local` متجاهلة تلقائياً في `.gitignore` ولن تُرفع).
2. **افتح Vercel** → `Add New...` → `Project` → اختر المستودع.
   - سيتم اكتشاف الإعدادات تلقائياً من `vercel.json` (`Build Command: npm run build`, `Output Directory: dist`).
3. **أضف متغير البيئة في Vercel**:
   - ادخل إلى `Project Settings` → `Environment Variables`.
   - أضف المتغير:
4. **أضف رابط موقعك على Vercel في لوحة مختبر القرآن**:
   - بعد أول نشر، انسخ رابط موقعك (مثل `https://your-app.vercel.app`).
5. **أعد النشر (Redeploy)** إذا أضفت متغير البيئة بعد أول نشر.

## ملاحظات الترخيص والخصوصية

هذا التطبيق مجاني وغير ربحي وفق ترخيص **Quran-Lab No-Profit License 1.3 (NPL-1.3)**:
- لا يجوز وضع أي ميزة مدعومة بالنموذج خلف دفع أو اشتراك.
- لا تُقدَّم الملاحظات الآلية كفتوى أو حكم شرعي، ولا تغني عن القراءة على معلم متقن.
