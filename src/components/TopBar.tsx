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
    <header className="sticky top-0 z-30 border-b border-[#13201C]/10 bg-[#FAF8F4]/95 backdrop-blur-sm dark:border-white/10 dark:bg-[#0E1513]/95">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('recite')}
          className="flex shrink-0 items-center gap-2.5 whitespace-nowrap text-xl font-bold tracking-tight text-[#0F4C3A] transition-opacity hover:opacity-80 dark:text-[#7CD0B1]"
        >
          <img
            src="/icon-192.png"
            alt=""
            width={28}
            height={28}
            className="h-7 w-7 rounded-md object-cover"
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
                    ? 'border-[#0F5A45] text-[#0F4C3A] dark:border-[#53B694] dark:text-[#F0EDE5]'
                    : 'border-transparent text-[#55635D] hover:text-[#13201C] dark:text-[#9CB0A8] dark:hover:text-[#F0EDE5]'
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
          className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
            listening
              ? 'bg-[#B54534] text-white hover:bg-[#993829] dark:bg-[#C85644] dark:hover:bg-[#B24736]'
              : 'bg-[#0F5A45] text-white hover:bg-[#0B4635] dark:bg-[#2F8B6D] dark:hover:bg-[#27765C]'
          }`}
        >
          {listening ? <Square className="h-4 w-4 fill-current" /> : <Mic className="h-4 w-4" />}
          <span>{listening ? 'إيقاف التلاوة' : 'ابدأ التلاوة'}</span>
        </button>
      </div>

      {/* Mobile compact single-line navigation */}
      <nav
        aria-label="التنقل للهاتف"
        className="flex items-center justify-around border-t border-[#13201C]/8 px-2 py-2 text-xs font-medium md:hidden dark:border-white/8"
      >
        {NAV_ITEMS.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 transition-colors ${
                isActive
                  ? 'bg-[#0F5A45]/10 text-[#0F4C3A] dark:bg-[#53B694]/15 dark:text-[#7CD0B1]'
                  : 'text-[#55635D] dark:text-[#9CB0A8]'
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
