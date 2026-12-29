import { ExternalLink } from 'lucide-react';
import { toArabicIndic } from '../ui/recitationShell';

/**
 * «المصادر» — Mandatory attribution page crediting QUL (KFGQPC V2 1421H layout),
 * King Fahd Glorious Quran Printing Complex (QPC V2 Font & Script),.
 */
export function SourcesView() {
  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-6 sm:px-6">
      <div>
        <h1 className="text-lg font-bold text-white">المصادر والتراخيص</h1>
        <p className="mt-1 text-xs leading-relaxed text-[#BCBCBC]">
          يعتمد عرض المصحف على طبعة مصحف المدينة النبوية (١٤٢١هـ — رواية حفص عن عاصم، إصدار QPC V2) دون تعديل أو خلط بين طبعات مختلفة.
        </p>
      </div>

      <section className="space-y-2 rounded-2xl bg-[#161616] p-4">
        <h2 className="text-sm font-bold text-white">تخطيط صفحات المصحف — KFGQPC V2 layout (1421H print)</h2>
        <p className="text-xs leading-relaxed text-[#BCBCBC]">
          تم الاعتماد على تخطيط الصفحات والأسطر ومواضع أسماء السور والبسملة والأسطر الموسَّطة من مكتبة
          {' '}Quranic Universal Library (QUL) — Tarteel AI
          {' '}المستمد من طبعة مجمع الملك فهد لطباعة المصحف الشريف لعام ١٤٢١هـ ({toArabicIndic(604)} صفحة، {toArabicIndic(114)} سورة، {toArabicIndic(6236)} آية).
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <a
            href="https://qul.tarteel.ai/resources/mushaf-layout/kfgqpc-v2-layout-1421h-print"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white underline underline-offset-4 hover:opacity-80"
          >
            <span>صفحة التخطيط في QUL</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a
            href="https://qul.tarteel.ai/resources/mushaf-layout/kfgqpc-v2-layout-1421h-print?tab=licence"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#BCBCBC] underline underline-offset-4 hover:text-white"
          >
            <span>رابط رخصة التخطيط (QUL Licence)</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </section>

      <section className="space-y-2 rounded-2xl bg-[#161616] p-4">
        <h2 className="text-sm font-bold text-white">خطوط العرض — QPC V2 Font (٦٠٤ خطوط)</h2>
        <p className="text-xs leading-relaxed text-[#BCBCBC]">
          خط متجهي مستقل لكل صفحة من صفحات المصحف الشريف، من إصدار مجمع الملك فهد لطباعة المصحف الشريف بالمدينة النبوية (بخط عثمان طه)، مستضاف محلياً على خادم التطبيق دون تنزيل من المستخدم أو CDN خارجي.
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <a
            href="https://qul.tarteel.ai/resources/font/qpc-v2-font"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white underline underline-offset-4 hover:opacity-80"
          >
            <span>صفحة الخط في QUL</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a
            href="https://qul.tarteel.ai/resources/font/qpc-v2-font?tab=licence"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#BCBCBC] underline underline-offset-4 hover:text-white"
          >
            <span>شروط استخدام مجمع الملك فهد</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </section>

      <section className="space-y-2 rounded-2xl bg-[#161616] p-4">
        <h2 className="text-sm font-bold text-white">نص الرموز والنص القرآني المستقل</h2>
        <ul className="space-y-1.5 text-xs leading-relaxed text-[#BCBCBC]">
          <li>• <strong className="text-white">رموز العرض:</strong> QPC V2 Glyph - Word by Word (<span dir="ltr">code_v2</span>) كما وردت من المصدر دون تعديل أو تطبيع Unicode.</li>
          <li>• <strong className="text-white">النص المستقل للبحث والنسخ وقارئ الشاشة:</strong> QPC Hafs (<span dir="ltr">text_qpc_hafs</span>) محفوظ منفصلاً عن رموز العرض.</li>
          <li>• <strong className="text-white">التحقق من السلامة:</strong> تُحفظ بصمات SHA-256 لجميع ملفات الصفحات والخطوط ({toArabicIndic(604)} ملف بيانات + {toArabicIndic(604)} خط) ويُتحقق منها آلياً عند البناء.</li>
        </ul>
      </section>

      <section className="space-y-2 rounded-2xl bg-[#161616] p-4" data-testid="engine-licenses-section">
        <h2 className="text-sm font-bold text-white">محرك التلاوة — quran_tarteel (٢٫١٫٠) ونموذج QuranLab TajweedFormer</h2>
        <p className="text-xs leading-relaxed text-[#BCBCBC]">
          يُستخدم محرك <span dir="ltr">quran_tarteel</span> الأصلي كما هو (نسخة الويب WebAssembly) دون أي تعديل في نواته أو عتباته، مع نموذج
          {' '}<span dir="ltr">quranlab_tajweedformer</span> الذي يعمل عبر QuranLab. المحرك وقف لله تعالى: التطبيق مجاني بالكامل لكل المستخدمين،
          بلا إعلانات أو رسوم أو اشتراكات، والتزاماً بشرط الوقف لا يجوز تحويله إلى استخدام تجاري.
        </p>
        <ul className="space-y-1.5 text-xs leading-relaxed text-[#BCBCBC]">
          <li>• <strong className="text-white">ترقيم الكلمات:</strong> يُطابق المحرك ({toArabicIndic(77433)} كلمة) ترقيم مصحف التطبيق ({toArabicIndic(77429)} رمزاً) في {toArabicIndic(6236)} آية عبر فهرس مطابقة لأربع آيات تُطبع فيها كلمتان كرمز واحد.</li>
          <li>• <strong className="text-white">التحقق:</strong> تُقارن بصمة ملف أصوات الكلمات المضمَّن وتُعاد مقارنة نتائج المحرك مع مرجعه الأصلي (تطابق تام).</li>
        </ul>
        <div className="flex flex-wrap gap-3 pt-1">
          <a
            href="/licenses/quran-tarteel/quran_tarteel_LICENSE"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-white underline underline-offset-4 hover:opacity-80"
          >
            <span>رخصة quran_tarteel (وقف — مجاني بلا تجارة)</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a
            href="/licenses/quran-tarteel/quranlab_tajweedformer_LICENSE"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#BCBCBC] underline underline-offset-4 hover:text-white"
          >
            <span>رخصة Quran-Lab No-Profit (NPL-1.3)</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </section>


    </div>
  );
}
