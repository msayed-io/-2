import { Mic, Square } from 'lucide-react';

export type ActiveTab = 'recite' | 'surahs' | 'rules' | 'diagnostics';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  listening: boolean;
  onPrimaryAction: () => void;
  disabled?: boolean;
}

const NAV_ITEMS: { id: ActiveTab; label: string }[] = [
  { id: 'recite', label: 'التلاوة' },
  { id: 'surahs', label: 'السور' },
  { id: 'rules', label: 'أحكام التجويد' },
  { id: 'diagnostics', label: 'التشخيص' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  listening,
  onPrimaryAction,
  disabled,
}: TopBarProps) {
  return (
    <header className="sticky top-0 z-30 border-b-[3px] border-double border-[#8C5A2B]/25 bg-[#FAF6EE]/95 backdrop-blur-md dark:border-[#DEAB65]/30 dark:bg-[#06201D]/92">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('recite')}
          className="font-display-kufi flex shrink-0 items-center gap-2.5 whitespace-nowrap text-2xl font-bold tracking-tight text-[#8C5A2B] transition-opacity hover:opacity-85 dark:text-[#DEAB65]"
        >
          <img
            src="/icon-192.png"
            alt=""
            width={28}
            height={28}
            className="h-7 w-7 rounded-md border border-[#DEAB65]/40 object-cover"
          />
          <span>مُرتَّل</span>
        </button>

        {/* Zone 2: 4 clean single-line navigation links */}
        <nav
          aria-label="التنقل الرئيسي"
          className="hidden items-center gap-6 text-sm font-medium md:flex"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`shrink-0 whitespace-nowrap border-b-2 pb-1 transition-colors ${
                  isActive
                    ? 'border-[#8C5A2B] text-[#1C1917] dark:border-[#DEAB65] dark:text-[#DEAB65]'
                    : 'border-transparent text-[#6B4E2E] hover:text-[#1C1917] dark:text-[#C5D2C9] dark:hover:text-[#F3E9D6]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action */}
        <button
          type="button"
          onClick={onPrimaryAction}
          disabled={disabled}
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-4 py-2 text-sm font-semibold transition-all disabled:opacity-50 ${
            listening
              ? 'bg-[#B54534] text-white hover:bg-[#993829]'
              : 'bg-linear-to-b from-[#F0C987] to-[#C8924A] text-[#06201D] shadow-sm hover:brightness-105'
          }`}
        >
          {listening ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-4 w-4" />}
          <span>{listening ? 'إيقاف التلاوة' : 'ابدأ التلاوة'}</span>
        </button>
      </div>

      {/* Mobile compact single-line navigation (keeps total sticky height < 15% of 844px) */}
      <nav
        aria-label="التنقل للهاتف"
        className="flex items-center justify-around border-t border-[#8C5A2B]/15 px-2 py-1.5 text-xs font-medium md:hidden dark:border-[#DEAB65]/20"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 transition-colors ${
                isActive
                  ? 'bg-[#DEAB65]/20 text-[#5E3A0D] dark:bg-[#DEAB65]/18 dark:text-[#DEAB65]'
                  : 'text-[#6B4E2E] dark:text-[#C5D2C9]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
