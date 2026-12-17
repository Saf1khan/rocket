'use client';
import { aiFetch } from '@/lib/ai-fetch';

import { useEffect, useRef, useState } from 'react';
import type { InterviewSession, SavedResume } from '@/lib/sessions';
import type { LiveTranscriptEvent } from '@/lib/question-gate';
import { averageScores, criteria, lengths, readMockResult, score, type Round, type Scores } from '@/lib/mock-interview';

type Props = {
  session: InterviewSession;
  resume?: SavedResume;
  apiKey: string;
  status: string;
  note: string;
  level: number;
  saveText: boolean;
  onRetention: (enabled: boolean) => void;
  onStartMic: (receive: (event: LiveTranscriptEvent) => void) => void;
  onStopMic: () => void;
  onRound: (round: Round) => void;
  onExit: () => void;
  onStudio: () => void;
};

const primary = 'rounded-xl bg-[#cef574] px-5 py-3 font-semibold text-zinc-950 hover:brightness-105 disabled:opacity-40';
const secondary = 'rounded-xl border border-white/15 bg-white/5 px-4 py-3 hover:bg-white/10 disabled:opacity-40';

function ScoreBars({ scores }: { scores: Scores }) {
  return <div className="space-y-3">
    {criteria.map(key => <div key={key} className="flex items-center gap-3 text-sm">
      <span className="w-20">{key}</span>
      <div className="h-2 flex-1 rounded-full bg-white/10">
        <div className="h-full rounded-full bg-[#cef574]" style={{ width: scores[key] * 20 + '%' }} />
      </div>
      <span className="w-14 text-right tabular-nums">{scores[key]} / 5</span>
    </div>)}
  </div>;
}

export function MockInterview(p: Props) {
  const [count, setCount] = useState(5);
  const [rounds, setRounds] = useState<Round[]>([]);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pending = useRef<AbortController | null>(null);
  const speaking = useRef(false);
  const recording = ['connecting', 'listening', 'reconnecting'].includes(p.status);
  const feedback = question ? undefined : rounds.at(-1);
  const finished = rounds.length === count;
  const summary = finished ? averageScores(rounds.map(round => round.scores)) : null;

  useEffect(() => () => {
    pending.current?.abort();
    if (speaking.current) window.speechSynthesis?.cancel();
  }, []);

  function readQuestion() {
    if (!window.speechSynthesis) return setError('Read aloud is unavailable in this browser.');
    window.speechSynthesis.cancel();
    const speech = new SpeechSynthesisUtterance(question);
    speaking.current = true;
    speech.onend = () => { speaking.current = false; };
    window.speechSynthesis.speak(speech);
  }

  function dictate() {
    if (recording) {
      p.onStopMic();
      return;
    }
    window.speechSynthesis?.cancel();
    let prefix = answer.trim();
    let draft = '';
    p.onStartMic(event => {
      draft = event.cumulativeTurnText?.trim() || event.interimText?.trim() || draft;
      const combined = [prefix, draft].filter(Boolean).join(' ');
      setAnswer(combined);
      if (event.turnComplete) {
        prefix = combined;
        draft = '';
      }
    });
  }

  async function submit() {
    if (pending.current || finished || recording || (question && (!answer.trim() || answer.length > 5000))) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError('');
    if (speaking.current) window.speechSynthesis?.cancel();
    const exchanges = rounds.map(({ question, answer }) => ({ question, answer }));
    if (question) exchanges.push({ question, answer: answer.trim() });
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (p.apiKey?.trim()) headers['x-gemini-key'] = p.apiKey.trim();
      const response = await aiFetch('/api/mock', {
        method: 'POST', headers, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(40000)]),
        body: JSON.stringify({
          count, rounds: exchanges, role: p.session.role, company: p.session.company,
          jobDescription: p.session.jobDescription, model: p.session.model,
          profile: p.resume?.profile, resume: p.resume?.profile ? undefined : p.resume?.content,
        }),
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) throw new Error(data.error || 'Please retry this turn.');
      const result = readMockResult(data, exchanges, count);
      if (!result) throw new Error('Could not verify feedback. Please retry.');
      if (result.feedback) {
        const round = { question, answer: answer.trim(), ...result.feedback };
        p.onRound(round);
        setRounds([...rounds, round]);
        setNext(result.next);
        setAnswer('');
        setQuestion('');
      } else setQuestion(result.next);
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Unable to connect. Please retry.');
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  return <main className="min-h-dvh bg-[#100e18] px-4 py-5 font-sans text-sm text-zinc-100 [color-scheme:dark] [&_button:enabled]:cursor-pointer">
    <div className="mx-auto max-w-3xl space-y-6">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#cef574]">Mock interview</p>
          <h1 className="mt-1 truncate text-lg font-semibold">{p.session.role} · {p.session.company}</h1>
        </div>
        <button className={secondary + ' shrink-0'} onClick={() => {
          if ((busy || recording || answer.trim()) && !window.confirm('Leave practice and discard the current unfinished answer?')) return;
          pending.current?.abort();
          p.onExit();
        }}>{rounds.length ? 'End & review' : 'Exit'}</button>
      </header>
      <div className="flex gap-2" aria-label={rounds.length + ' of ' + count + ' completed'}>
        {Array.from({ length: count }, (_, i) => <div key={i} className={'h-1.5 flex-1 rounded-full ' +
          (i < rounds.length ? 'bg-[#cef574]' : i === rounds.length && question ? 'bg-violet-400' : 'bg-white/10')} />)}
      </div>
      <section className="space-y-5 rounded-3xl border border-white/10 bg-[#1b1826] p-5 sm:p-8 [overflow-wrap:anywhere]">
        {!question && !feedback && <>
          <h2 className="text-2xl font-semibold">Practice with an AI interviewer</h2>
          <p className="leading-relaxed text-zinc-300">Answer one question at a time by typing or dictating. After each answer, review a specific improvement before moving on.</p>
          <p className="text-xs text-violet-200">{p.resume?.name || 'No resume selected'} · {p.session.jobDescription ? 'Job description added' : 'Role-based questions'}</p>
          <fieldset disabled={busy}>
            <legend className="mb-2">Interview length</legend>
            <div className="flex flex-wrap gap-2">{lengths.map(n =>
              <button key={n} className={secondary + ' aria-pressed:border-[#cef574] aria-pressed:text-[#cef574]'} aria-pressed={count === n} onClick={() => setCount(n)}>{n} questions</button>
            )}</div>
          </fieldset>
          <p className="text-xs leading-relaxed text-zinc-400">Gemini receives the selected profile or resume, job details and submitted answers for coaching. Scores are practice estimates, not a hiring prediction.</p>
          <div className="flex flex-wrap gap-3">
            <button disabled={busy} className={primary} onClick={submit}>Start practice</button>
            <button disabled={busy} className={secondary} onClick={p.onStudio}>Open free practice studio</button>
          </div>
        </>}
        {question && <>
          <div className="flex items-center justify-between">
            <span className="text-violet-200">Question {rounds.length + 1} of {count}</span>
            <button className="text-xs underline" disabled={busy || recording} onClick={readQuestion}>Read aloud</button>
          </div>
          <h2 aria-live="polite" className="text-xl font-semibold leading-snug sm:text-2xl">{question}</h2>
          <textarea aria-label="Your answer" className="block w-full rounded-xl border border-white/15 bg-black/20 p-4 text-base leading-relaxed" rows={7}
            readOnly={busy || recording} placeholder="Type your answer or start dictation…" value={answer}
            onChange={e => setAnswer(e.target.value)} />
          {recording && <div role="status">{p.status} <meter aria-label="Mic level" value={p.level} max={1} /></div>}
          {p.note && <p className="text-amber-200">{p.note}</p>}
          <p className="text-xs text-zinc-400">{answer.length > 5000 ? 'Shorten your answer to 5,000 characters.' : 'Dictation uses live transcription. Stop dictation to edit before submitting.'}</p>
          <div className="flex flex-wrap gap-3">
            <button className={secondary} disabled={busy} onClick={dictate}>{recording ? 'Stop dictation' : 'Dictate'}</button>
            <button className={primary} disabled={busy || recording || !answer.trim() || answer.length > 5000} onClick={submit}>Submit answer</button>
          </div>
        </>}
        {feedback && <>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">{finished ? 'Practice complete' : 'Answer ' + rounds.length + ' feedback'}</h2>
            <strong className="text-2xl text-[#cef574]">{score(summary || feedback.scores)} / 5</strong>
          </div>
          {summary && <p>Average across {count} answers</p>}
          <ScoreBars scores={summary || feedback.scores} />
          {summary && <h3 className="font-semibold">Final answer · {score(feedback.scores)} / 5</h3>}
          <blockquote className="border-l-2 border-violet-400 pl-4 text-violet-200">“{feedback.evidence}”</blockquote>
          <p className="leading-relaxed">{feedback.observation}</p>
          <p className="rounded-xl bg-white/5 p-4 leading-relaxed"><strong>Try next · </strong>{feedback.improvement}</p>
          {finished ? <button className={primary} onClick={p.onExit}>Finish and save review</button> :
            <button className={primary} onClick={() => { setQuestion(next); setNext(''); }}>Next question</button>}
        </>}
        {busy && <p role="status">{question ? 'Reviewing your answer…' : 'Preparing your first question…'}</p>}
        {error && <p role="alert" className="text-amber-200">{error}</p>}
      </section>
      <label className="flex items-start gap-3 text-xs leading-relaxed text-zinc-400">
        <input className="mt-1 accent-[#cef574]" type="checkbox" checked={p.saveText} disabled={busy} onChange={e => p.onRetention(e.target.checked)} />
        Save new questions, answers and feedback in this browser. Turning off discards saved text for this run. Scores and summary counts remain.
      </label>
      {rounds.length > 0 && <section className="space-y-2">
        <h2 className="font-semibold">Review your answers</h2>
        {rounds.map((round, index) => <details key={index} className="space-y-3 rounded-xl bg-white/5 p-4 [overflow-wrap:anywhere]">
          <summary className="cursor-pointer">{index + 1}. {round.question} · {score(round.scores)} / 5</summary>
          <p className="whitespace-pre-wrap text-zinc-300">{round.answer}</p>
          <ScoreBars scores={round.scores} />
          <p>{round.observation}</p><p className="text-violet-200">{round.improvement}</p>
        </details>)}
      </section>}
    </div>
  </main>;
}
