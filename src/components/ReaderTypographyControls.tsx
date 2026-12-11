import React from 'react';
import { AlignJustify, Type } from 'lucide-react';
import type {
  ReaderFontSize,
  ReaderLineSpacing,
  ReaderTypographySettings,
} from '../types/research';

interface ReaderTypographyControlsProps {
  value: ReaderTypographySettings;
  onChange: (next: ReaderTypographySettings) => void;
}

const FONT_SIZE_OPTIONS: Array<{
  id: ReaderFontSize;
  label: string;
  pxLabel: string;
}> = [
  { id: 'sm', label: 'S', pxLabel: '15px' },
  { id: 'md', label: 'M', pxLabel: '17px' },
  { id: 'lg', label: 'L', pxLabel: '19px' },
  { id: 'xl', label: 'XL', pxLabel: '21px' },
];

const LINE_SPACING_OPTIONS: Array<{
  id: ReaderLineSpacing;
  label: string;
}> = [
  { id: 'compact', label: '1.45' },
  { id: 'standard', label: '1.65' },
  { id: 'relaxed', label: '1.85' },
  { id: 'loose', label: '2.05' },
];

export function getReaderProseClasses(
  typography: ReaderTypographySettings
): string {
  const sizeClass =
    typography.fontSize === 'sm'
      ? 'text-[15px]'
      : typography.fontSize === 'md'
        ? 'text-[17px]'
        : typography.fontSize === 'lg'
          ? 'text-[19px]'
          : 'text-[21px]';

  const leadingClass =
    typography.lineSpacing === 'compact'
      ? 'leading-[1.45]'
      : typography.lineSpacing === 'standard'
        ? 'leading-[1.65]'
        : typography.lineSpacing === 'relaxed'
          ? 'leading-[1.85]'
          : 'leading-[2.05]';

  return `${sizeClass} ${leadingClass}`;
}

export const ReaderTypographyControls: React.FC<
  ReaderTypographyControlsProps
> = ({ value, onChange }) => {
  return (
    <div
      className="flex flex-wrap items-center gap-5 text-xs print:hidden"
      role="group"
      aria-label="Reader typography controls"
    >
      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500 whitespace-nowrap">
          <Type className="w-3.5 h-3.5" />
          Size
        </span>
        <div className="flex items-center gap-2">
          {FONT_SIZE_OPTIONS.map((opt) => {
            const active = value.fontSize === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                title={`Font size ${opt.pxLabel}`}
                aria-pressed={active}
                onClick={() => onChange({ ...value, fontSize: opt.id })}
                className={`px-1.5 py-1 text-xs font-mono-tabular transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-blue-700 dark:text-blue-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500 whitespace-nowrap">
          <AlignJustify className="w-3.5 h-3.5" />
          Spacing
        </span>
        <div className="flex items-center gap-2">
          {LINE_SPACING_OPTIONS.map((opt) => {
            const active = value.lineSpacing === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                title={`Line spacing ${opt.label}`}
                aria-pressed={active}
                onClick={() => onChange({ ...value, lineSpacing: opt.id })}
                className={`px-1.5 py-1 text-xs font-mono-tabular transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'text-blue-700 dark:text-blue-400 font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
