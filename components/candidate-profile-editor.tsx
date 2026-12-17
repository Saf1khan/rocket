'use client';
import { aiFetch } from '@/lib/ai-fetch';

import { useEffect, useRef, useState } from 'react';
import { fieldLimit, profileFields, profileKeys, readProfile, type CandidateProfile } from '@/lib/candidate-profile';
import type { SavedResume } from '@/lib/sessions';

export function CandidateProfileEditor({ resume, apiKey, onSave }: {
  resume: SavedResume;
  apiKey: string;
  onSave: (profile?: CandidateProfile) => void;
}) {
  const [draft, setDraft] = useState<Partial<CandidateProfile> | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function analyze() {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey?.trim()) headers['x-gemini-key'] = apiKey.trim();
      const response = await aiFetch('/api/profile', {
        method: 'POST', headers, signal: controller.signal,
        body: JSON.stringify({ resume: resume.content }),
      });
      const result = await response.json();
      const profile = readProfile(result.profile);
      if (!response.ok || !profile) throw new Error(result.error || 'No profile found.');
      setDraft(profile);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Analysis failed.');
    } finally {
      setBusy(false);
    }
  }

  const validated = draft && readProfile(Object.fromEntries(profileKeys.map(k => [k, draft[k] || ''])));
  return (
    <div className="mt-3 border-t border-zinc-200 pt-3 text-xs text-zinc-700">
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-semibold">{resume.profile ? 'Reviewed profile active' : 'Using resume text'}</span>
        {!draft && <>
          <button type="button" disabled={busy} onClick={analyze}
            className="rounded-lg bg-zinc-900 px-3 py-2 font-semibold text-white disabled:opacity-50">
            {busy ? 'Analyzing…' : 'Analyze with Gemini'}
          </button>
          <button type="button" disabled={busy} className="underline" onClick={() => {
            setError('');
            setDraft(resume.profile || {});
          }}>{resume.profile ? 'Edit profile' : 'Enter manually'}</button>
        </>}
      </div>
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      {draft && <div className="mt-3 space-y-3">
        <p>Check each fact against your resume. Saving replaces the resume text used for answers across sessions linked to this resume. Leave unknown fields blank.</p>
        <details>
          <summary className="cursor-pointer font-semibold">Compare with original resume</summary>
          <p className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words">{resume.content}</p>
        </details>
        <div className="grid gap-3 sm:grid-cols-2">
          {profileKeys.map(key => (
            <label key={key} className="font-medium">{profileFields[key]}
              <textarea rows={key === 'role' ? 2 : 4} maxLength={fieldLimit}
                className="mt-1 block w-full rounded-lg border border-zinc-200 bg-white p-2 font-normal"
                value={draft[key] || ''} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
            </label>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" disabled={!validated} onClick={() => {
            if (validated) { onSave(validated); setDraft(null); }
          }} className="rounded-lg bg-zinc-900 px-3 py-2 font-semibold text-white disabled:opacity-40">Save reviewed profile</button>
          <button type="button" onClick={() => setDraft(null)}>Cancel</button>
          {resume.profile && <button type="button" className="ml-auto underline" onClick={() => {
            onSave(undefined);
            setDraft(null);
          }}>Remove profile and use resume</button>}
        </div>
      </div>}
    </div>
  );
}
