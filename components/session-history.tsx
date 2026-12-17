'use client';

import { useEffect, useRef, useState } from 'react';
import { duration, historyStore, reviewText, type SessionReview } from '@/lib/session-history';
import { criteria, score } from '@/lib/mock-interview';

const button = 'rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-semibold text-zinc-800 hover:bg-zinc-100';

function download(review: SessionReview) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([reviewText(review)], { type: 'text/plain;charset=utf-8' }));
  link.download = 'rocket-review-' + review.endedAt + '.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function Review({ review }: { review: SessionReview }) {
  const [search, setSearch] = useState('');
  const [answers, setAnswers] = useState(false);
  const query = search.trim().toLowerCase();
  const turns = review.text?.turns.filter(t => t.text.toLowerCase().includes(query));
  const suggestions = review.text?.suggestions.filter(a =>
    (a.question + ' ' + a.answer).toLowerCase().includes(query));
  return <div className="space-y-5">
    <div>
      <h3 className="text-xl font-semibold">{review.company} · {review.role}</h3>
      <p className="text-xs text-zinc-500">{new Date(review.endedAt).toLocaleString()}</p>
    </div>
    <div className="grid grid-cols-3 gap-2">
      {[['Listening', duration(review.listeningMs)], ['Questions', review.questions], review.mock ? ['Practice score', score(review.mock.scores) + '/5'] : ['AI answers', review.answers]].map(([label, count]) =>
        <div key={label} className="rounded-xl bg-zinc-100 p-3">
          <div className="text-xl font-semibold tabular-nums">{count}</div>
          <div className="text-xs text-zinc-600">{label}</div>
        </div>)}
    </div>
    {review.mock && <div className="rounded-xl bg-violet-50 p-4 text-sm">
      <h3 className="mb-2 font-semibold">Mock interview · {review.mock.completed} scored</h3>
      {criteria.map(key => <p key={key}>{key} · {review.mock!.scores[key]} / 5</p>)}
      <p className="mt-2 text-xs">AI coaching estimates based only on submitted answers.</p>
    </div>}
    <div className="space-y-2">
      {Object.entries(review.categories).sort((a, b) => b[1] - a[1]).map(([type, count]) =>
        <div key={type} className="flex items-center gap-3 text-xs">
          <span className="w-24">{type}</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-zinc-100">
            <div className="h-full rounded-full bg-violet-500" style={{ width: (100 * count / review.questions) + '%' }} />
          </div>
          {count}
        </div>)}
      <p className="text-sm">Words transcribed · You {review.candidateWords} · Interviewer {review.interviewerWords}</p>
      <p className="text-xs text-zinc-500">{review.mock ? 'Word counts include typed and dictated answers. Listening time only measures microphone use.' : 'Question types and speaker labels are estimates. Without tab audio or Voice ID, speech defaults to the interviewer unless My turn is active. AI answers include manual requests and revisions.'}</p>
    </div>
    {!review.text ? <p className="text-sm text-zinc-600">Summary only. No transcript or AI answers were saved.</p> : <>
      {review.text.partial && <p className="text-xs text-amber-800">Only text captured after saving was enabled is available.</p>}
      <div className="flex flex-wrap gap-2">
        <button className={button} aria-pressed={!answers} onClick={() => setAnswers(false)}>Transcript ({review.text.turns.length})</button>
        <button className={button} aria-pressed={answers} onClick={() => setAnswers(true)}>{review.mock ? 'Coaching feedback' : 'AI suggestions'} ({review.text.suggestions.length})</button>
      </div>
      <input className="w-full rounded-lg border border-zinc-200 p-2 text-sm" type="search"
        placeholder="Search saved text" aria-label="Search saved text" value={search} onChange={e => setSearch(e.target.value)} />
      <div className="space-y-3 text-sm">
        {answers ? suggestions?.map((a, i) => <details key={i} className="rounded-xl bg-violet-50 p-3">
          <summary className="cursor-pointer font-semibold">{a.question}</summary>
          <p className="mt-3 whitespace-pre-wrap">{a.answer}</p>
        </details>) : turns?.map((turn, i) => <div key={i} className="rounded-xl bg-zinc-50 p-3">
          <p className="mb-1 text-xs font-semibold text-zinc-500">
            {turn.speaker === 'ME' ? 'You' : turn.speaker === 'INTERVIEWER' ? 'Interviewer' : 'Unknown'} · {new Date(turn.timestamp).toLocaleTimeString()}
          </p>
          <p>{turn.text}</p>
        </div>)}
        {!(answers ? suggestions : turns)?.length && <p>No matching entries.</p>}
      </div>
    </>}
  </div>;
}

export function SessionHistory({ owner, initial, warning, onClose }: {
  owner: string; initial?: SessionReview; warning: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState(initial);
  const [rows, setRows] = useState<SessionReview[]>();
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');

  useEffect(() => {
    dialog.current?.showModal();
    historyStore.list(owner).then(setRows).catch(() => setError('Could not read local session history.'));
  }, [owner]);

  async function remove(review: SessionReview, onlyText: boolean) {
    if (!window.confirm(onlyText ? 'Permanently delete saved text and keep the summary?' : 'Delete this review from this device?')) return;
    try {
      if (onlyText) {
        const summary = { ...review, text: undefined };
        await historyStore.save(owner, summary);
        setRows(prev => prev?.map(row => row.id === summary.id ? summary : row));
        setSelected(summary);
      } else {
        await historyStore.remove(owner, review.id);
        setRows(prev => prev?.filter(row => row.id !== review.id));
        setSelected(undefined);
      }
    } catch { setError('Unable to update local history. Please retry.'); }
  }

  const filtered = rows?.filter(row => (row.company + ' ' + row.role).toLowerCase().includes(filter.trim().toLowerCase()));
  return <dialog ref={dialog} onClose={onClose} aria-label="Session history"
    className="m-auto max-h-[88dvh] w-[min(94vw,680px)] rounded-2xl bg-white text-zinc-900 shadow-xl backdrop:bg-black/50 [overflow-wrap:anywhere]">
    <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-zinc-100 bg-white p-4">
      {selected ? <button className={button} onClick={() => setSelected(undefined)}>All reviews</button>
        : <h2 className="font-semibold">Session history</h2>}
      <button className={button} onClick={() => dialog.current?.close()}>Close</button>
    </header>
    <div className="space-y-4 p-5 [&_button[aria-pressed=true]]:bg-violet-100">
      {(warning || error) && <p role="alert" className="text-sm text-red-700">{warning || error}</p>}
      {selected ? <>
        <div className="flex flex-wrap gap-2">
          <button className={button} onClick={() => download(selected)}>Export text</button>
          {selected.text && <button className={button} onClick={() => remove(selected, true)}>Delete text</button>}
          <button className={button} onClick={() => remove(selected, false)}>Delete review</button>
        </div>
        <Review key={selected.id} review={selected} />
      </> : <>
        <p className="text-xs text-zinc-500">Reviews are stored only in this browser. Clearing site data removes them.</p>
        <input type="search" value={filter} onChange={e => setFilter(e.target.value)} aria-label="Search reviews"
          placeholder="Search by company or role" className="w-full rounded-lg border border-zinc-200 p-2 text-sm" />
        {filtered?.map(row => <button key={row.id} onClick={() => setSelected(row)}
          className="block w-full space-y-1 rounded-xl border border-zinc-200 p-4 text-left hover:bg-violet-50">
          <strong>{row.company} · {row.role}</strong>
          <p className="text-xs text-zinc-500">{new Date(row.endedAt).toLocaleString()} · {duration(row.listeningMs)} · {row.questions} questions · {row.text ? 'Saved text' : 'Summary only'}</p>
        </button>)}
        {filtered?.length === 0 && <p className="text-sm">{filter ? 'No matching reviews.' : 'No completed sessions on this device yet.'}</p>}
      </>}
    </div>
  </dialog>;
}
