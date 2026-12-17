'use client';

import { useEffect, useRef, useState } from 'react';
import { checkAnswer, checkAudio, checkTranscription, type CheckResult } from '@/lib/readiness';
import type { InterviewSession } from '@/lib/sessions';

type Check = 'mic' | 'tab' | 'live' | 'answer';
type Result = CheckResult & { state: 'checking' | 'passed' | 'failed' };
const labels = { mic: 'Microphone', tab: 'Meeting tab', live: 'Live transcription', answer: 'AI answer' };

export function Readiness({ session, resumeName, tabAudio, apiKey, onStart }: {
  session: InterviewSession;
  resumeName?: string;
  tabAudio: boolean;
  apiKey: string;
  onStart: () => void;
}) {
  const [results, setResults] = useState<Partial<Record<Check, Result>>>({});
  const [level, setLevel] = useState(0);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const checks: Check[] = tabAudio ? ['tab', 'mic', 'live', 'answer'] : ['mic', 'live', 'answer'];
  const pending = checks.find(key => results[key]?.state === 'checking');
  const passed = checks.filter(key => results[key]?.state === 'passed').length;

  async function run(key: Check) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLevel(0);
    const update = (result: Result) => {
      if (!controller.signal.aborted) setResults(prev => ({ ...prev, [key]: result }));
    };
    update({ state: 'checking', detail: key === 'mic' ? 'Speak for a few seconds…'
      : key === 'tab' ? 'Play sound in the shared tab…' : 'Connecting…' });
    try {
      const result = await (key === 'live' ? checkTranscription(apiKey, controller.signal)
        : key === 'answer' ? checkAnswer(session.model, apiKey, controller.signal)
        : checkAudio(key, controller.signal, setLevel));
      update({ state: 'passed', ...result });
    } catch (error) {
      update({ state: 'failed', detail: error instanceof Error ? error.message : 'Check failed. Please retry.' });
    } finally {
      active.current = null;
    }
  }

  return <div className="space-y-4 text-sm">
    <p className="text-xs leading-relaxed text-zinc-300">
      Audio tests stay on this device. Service tests use your Gemini quota. The AI test asks “What is teamwork?” without sending your resume or transcript.
    </p>
    <div className="rounded-xl bg-black/20 p-3 text-xs text-zinc-300">
      <p className="break-words">Resume · {resumeName || (session.resumeId ? 'No longer available' : 'None selected')}</p>
      <p className="mt-1">Job description · {session.jobDescription?.trim() ? 'Added' : 'Not provided'}</p>
    </div>
    <div aria-live="polite">
      <div className="flex items-center justify-between text-xs font-medium text-zinc-300">
        <span>{passed === checks.length ? 'All checks passed' : 'Optional checks'}</span>
        <span>{passed} / {checks.length} passed</span>
      </div>
      {checks.map(key => {
        const result = results[key];
        return <div key={key} className="border-b border-white/10 py-3">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{labels[key]}</p>
              <p className={`mt-1 break-words text-xs ${result?.state === 'passed' ? 'text-[#cef574]' : result?.state === 'failed' ? 'text-amber-200' : 'text-zinc-400'}`}>
                {result?.detail || 'Not tested'}
              </p>
            </div>
            <button disabled={!!pending} onClick={() => run(key)} aria-label={'Test ' + labels[key]}
              className="rounded-lg border border-white/15 px-3 py-2 text-xs hover:bg-white/10 disabled:opacity-50">
              {pending === key ? 'Testing…' : result ? 'Retry' : 'Test'}
            </button>
          </div>
          {pending === key && (key === 'mic' || key === 'tab') && (
            <meter className="mt-2 w-full" aria-label="Audio level" value={level} min={0} max={1} />
          )}
          {result?.sample && <p className="mt-2 text-xs leading-relaxed text-zinc-300">{result.sample}</p>}
        </div>;
      })}
    </div>
    {tabAudio && <p className="text-xs text-zinc-400">Testing releases the shared tab. Select it again when you start listening.</p>}
    <button className="w-full rounded-xl bg-[#cef574] py-3 font-semibold text-zinc-950 disabled:opacity-50"
      disabled={!!pending} onClick={onStart}>Start listening</button>
  </div>;
}
