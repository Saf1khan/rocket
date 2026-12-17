import { lengths, tones, resolvePreferences, type Preferences } from '@/lib/answer-preferences';

export function AnswerPreferences({ value, onChange, live = false }: {
  value: Preferences;
  onChange: (preferences: Preferences) => void;
  live?: boolean;
}) {
  const select = live
    ? 'mt-1 w-full rounded-lg border border-white/15 bg-[#211a32] p-2 text-xs text-white'
    : 'mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-800';
  return (
    <div className={`grid grid-cols-2 gap-3 text-xs font-semibold ${live ? 'text-zinc-300' : 'text-zinc-800'}`}>
      <label>Answer length
        <select className={select} value={value.responseStyle}
          onChange={e => onChange(resolvePreferences(e.target.value, value.speakingStyle))}>
          {Object.entries(lengths).map(([key, option]) => (
            <option key={key} value={key}>{option.label} · {option.words} words</option>
          ))}
        </select>
      </label>
      <label>Speaking style
        <select className={select} value={value.speakingStyle}
          onChange={e => onChange(resolvePreferences(value.responseStyle, e.target.value))}>
          {Object.entries(tones).map(([key, option]) => (
            <option key={key} value={key}>{option.label}</option>
          ))}
        </select>
      </label>
    </div>
  );
}
