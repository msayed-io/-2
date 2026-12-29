export function TajweedRulesView() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 py-6 sm:px-6" dir="rtl">
      <section className="rounded-2xl bg-[#161616] p-4 text-xs leading-7 text-[#BCBCBC]">
        <h1 className="text-base font-bold text-white">مراجع أحكام التجويد</h1>
        <p className="mt-2">هذه الصفحة مرجع تعليمي مستقل عن محرك التلاوة. ستبقى واجهة المراجع متاحة عند تركيب الحزمة الرسمية لاحقاً.</p>
      </section>
      <section className="rounded-2xl bg-[#161616] p-4 text-xs leading-7 text-[#BCBCBC]">
        <h2 className="font-semibold text-white">تنبيه علمي</h2>
        <p className="mt-2">التطبيق لا يصدر حكماً صوتياً أو تقييماً آلياً في هذه المرحلة؛ التلقي من قارئ متقن هو المرجع.</p>
      </section>
    </div>
  );
}
