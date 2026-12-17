'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { CodingWorkspace } from './coding-workspace';
import { splitSolution, type CodingRequest, type Language } from '@/lib/coding';
import { AnswerPreferences } from './answer-preferences';
import { Readiness } from './readiness';
import { resolvePreferences, type Preferences } from '@/lib/answer-preferences';
import { refinements, type RefinementAction } from '@/lib/refinement';
import type { InterviewSession } from '@/lib/sessions';
import { liveDraft, type TranscriptState } from '@/lib/question-gate';

function LiveCaption({ text }: { text: string }) {
  const line = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const element = line.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [text]);

  return (
    <div className="shrink-0 border-b border-white/10 bg-black/15 px-4 py-2 sm:px-5">
      <h2 className="mb-1 text-xs font-semibold text-[#cef574]">Interviewer · Live transcript</h2>
      <p ref={line} className="max-h-[min(15dvh,4.5rem)] overflow-y-auto overscroll-contain text-base leading-6 text-zinc-100 [overflow-wrap:anywhere]">
        {text || 'Waiting for speech…'}
      </p>
    </div>
  );
}

const CodeBlock = dynamic(() => import('./code-block'));

export interface QaCard {
  language?: Language;
  id: string;
  question: string;
  answer: string;
  modelUsed: string;
  answerType?: string;
  timestamp: number;
}

function renderFormattedLine(line: string, idx: number) {
  const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return (
    <p key={idx} className="leading-relaxed">
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
          return (
            <strong key={i} className="font-semibold text-white">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith('`') && part.endsWith('`')) {
          return (
            <code
              key={i}
              className="rounded bg-[#0c0814] px-1.5 py-0.5 font-mono text-[0.84em] text-[#c9f24a]"
            >
              {part.slice(1, -1)}
            </code>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </p>
  );
}

function FormattedAnswer({ text }: { text: string }) {
  const blocks = text.split(/(```[\s\S]*?(?:```|$))/g);
  return (
    <div className="space-y-4 text-zinc-100 [overflow-wrap:anywhere]">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```')) {
          const code = block.replace(/^```[^\n]*\n?/, '').replace(/```$/, '');
          const tag = block.slice(3).split(/\s/)[0].toLowerCase();
          return <CodeBlock key={bIdx} code={code} tag={tag} complete={block.length > 3 && block.endsWith('```')} />;
        }
        return (
          <div key={bIdx} className="space-y-3">
            {block
              .split('\n')
              .map((l) => l.trim())
              .filter(Boolean)
              .map((line, lIdx) => renderFormattedLine(line, lIdx))}
          </div>
        );
      })}
    </div>
  );
}

type StudioProps = {
  apiKey: string;
  resumeName?: string;
  session: InterviewSession;
  status: string;
  note: string;
  micNote: string;
  paused: boolean;
  tabAudio: boolean;
  voiceId: boolean;
  speaker: string;
  micLevel: number;
  tabLevel: number;
  transcript: TranscriptState;
  cards: QaCard[];
  onDisplayedAnswer: (answer: string) => void;
  streaming: QaCard | null;
  meta: string;
  lastQuestion: string;
  onTabAudio: (value: boolean) => void;
  onListen: () => void;
  onStop: () => void;
  onPause: () => void;
  onExit: () => void;
  saveText: boolean;
  onRetention: (enabled: boolean) => void;
  onAnswer: (question: string) => void;
  onRefine: (card: QaCard, action: RefinementAction) => void;
  onSolve: (task: CodingRequest) => void;
  onPreferences: (value: Preferences) => void;
};

const paths = {
  back: 'M19 12H5m6-6-6 6 6 6',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  focus: 'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M8 12h8',
  expand: 'M14 4h6v6m0-6-7 7M4 14v6h6m-6 0 7-7',
  controls: 'M3 7h4m4 0h10M3 17h10m4 0h4M7 5h4v4H7zM13 15h4v4h-4z',
  wave: 'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  send: 'M12 20V4m-7 7 7-7 7 7',
  image: 'M3 5h18v14H3zM3 16l6-6 5 5 3-3 4 4M16 8h1',
  close: 'M6 6l12 12M18 6 6 18',
};

function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function SessionTime({ running }: { running: boolean }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    if (!running) return;
    let previous = Date.now();
    const timer = setInterval(() => {
      const now = Date.now();
      const delta = now - previous;
      previous = now;
      setElapsed(ms => ms + delta);
    }, 1000);
    return () => clearInterval(timer);
  }, [running]);
  const seconds = Math.floor(elapsed / 1000);
  return <span className="font-mono tabular-nums">{String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}</span>;
}

function Meter({ label, level }: { label: string; level: number }) {
  return <div className="flex items-center justify-between gap-3 text-xs text-zinc-300">
    {label}
    <div className="flex gap-0.5" aria-hidden="true">
      {Array.from({ length: 18 }, (_, i) => <span key={i} className={`h-3 w-1 rounded-sm ${i < level * 18 ? 'bg-[#cef574]' : 'bg-white/15'}`} />)}
    </div>
  </div>;
}

const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 text-xs font-medium text-zinc-200 hover:bg-white/10 disabled:cursor-default disabled:opacity-35';
const icon = button + ' w-10 shrink-0 px-0 aria-pressed:border-[#cef574]/40 aria-pressed:text-[#cef574]';

export function InterviewStudio(p: StudioProps) {
  const [manual, setManual] = useState('');
  const [toolsOpen, setToolsOpen] = useState(false);
  const [focus, setFocus] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [fontSize, setFontSize] = useState(21);
  const [selected, setSelected] = useState<string | null>(null);
  const [warning, setWarning] = useState('');
  const [language, setLanguage] = useState<Language>('Python');
  const [revision, setRevision] = useState<QaCard>();
  const [panel, setPanel] = useState<'settings' | 'transcript' | 'readiness' | 'coding'>('settings');
  const panelTitle = { settings: 'Studio settings', transcript: 'Live transcript',
    readiness: 'Readiness check', coding: revision ? 'Modify solution' : 'Coding mode' }[panel];
  const dialog = useRef<HTMLDialogElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const running = ['connecting', 'listening', 'reconnecting'].includes(p.status);
  const compact = running && !toolsOpen;
  const cards = p.streaming ? [p.streaming, ...p.cards] : p.cards;
  const index = Math.max(0, cards.findIndex(card => card.id === selected));
  const card = cards[index];
  const { onDisplayedAnswer } = p;
  useEffect(() => {
    onDisplayedAnswer(card?.answer || '');
  }, [card?.answer, onDisplayedAnswer]);
  const draft = liveDraft(p.transcript);
  const caption = draft || p.transcript.committedTurns.at(-1)?.text || '';
  const question = manual.trim() || p.lastQuestion;
  const preferences = resolvePreferences(p.session.responseStyle, p.session.speakingStyle);

  useEffect(() => {
    function sync() { setFullscreen(Boolean(document.fullscreenElement)); }
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);

  async function toggleFullscreen() {
    try {
      setWarning('');
      if (document.fullscreenElement) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    } catch {
      setWarning('Fullscreen is unavailable in this browser. Try focus mode.');
    }
  }

  function send() {
    if (!question) return;
    setSelected(null);
    setManual('');
    setToolsOpen(false);
    input.current?.blur();
    p.onAnswer(question);
  }

  function open(which: typeof panel) {
    setPanel(which);
    dialog.current?.showModal();
  }

  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (dialog.current?.open || event.ctrlKey || event.metaKey || event.altKey || event.repeat ||
          event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLSelectElement) return;
      switch (event.key.toLowerCase()) {
        case '/':
          setToolsOpen(true);
          requestAnimationFrame(() => input.current?.focus());
          break;
        case 'f': setFocus(v => !v); break;
        case 'escape': setFocus(false); break;
        case 'm': if (running) p.onPause(); break;
        case 'arrowleft': if (cards[index + 1]) setSelected(cards[index + 1].id); break;
        case 'arrowright': if (index) setSelected(index === 1 ? null : cards[index - 1].id); break;
        default: return;
      }
      event.preventDefault();
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const transcript = <>
    <div className="space-y-3 border-b border-white/10 pb-4">
      {p.tabAudio && <Meter label="Meeting tab" level={p.tabLevel} />}
      <Meter label="Microphone" level={p.micLevel} />
      {!p.tabAudio && <p className="text-xs text-zinc-400">{p.voiceId
        ? 'Voice ID · ' + (p.speaker === 'ME' ? 'Your voice filtered' : p.speaker === 'INTERVIEWER' ? 'Interviewer' : 'Ready')
        : 'Voice ID is off. Set it up on this device to help hide your speech.'}</p>}
    </div>
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto py-4 text-sm leading-relaxed [overflow-wrap:anywhere]">
      {draft && <p className="text-[#cef574]">{draft}</p>}
      {[...p.transcript.committedTurns].reverse().map(turn => (
        <div key={turn.id}>
          <p className={`mb-1 text-xs font-semibold ${turn.speaker === 'ME' ? 'text-sky-300' : 'text-violet-300'}`}>
            {turn.speaker === 'ME' ? 'You' : 'Interviewer'}
          </p>
          {turn.text}
        </div>
      ))}
      {!draft && !p.transcript.committedTurns.length && <p className="text-zinc-400">
        {running ? 'Waiting for speech…' : 'Your conversation will appear here as you speak.'}
      </p>}
    </div>
  </>;

  return (
    <div ref={root} className="flex h-dvh flex-col overflow-hidden bg-[#100e18] font-sans text-zinc-100 [color-scheme:dark] [&_button:enabled]:cursor-pointer">
      <header className="flex shrink-0 items-center gap-2 border-b border-white/10 px-2 py-1.5 sm:gap-4 sm:px-6 sm:py-3">
        <button className={button + ' shrink-0'} aria-label="Return to sessions" title="End session and review" onClick={p.onExit}>
          <Icon name="back" /><span className="hidden sm:inline">End &amp; review</span>
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold">{p.session.company || 'Interview'} <span className="font-normal text-zinc-400">{p.session.role}</span></h1>
          <div className="flex items-center gap-1.5 whitespace-nowrap text-xs text-zinc-400">
            <span className={`size-2 rounded-full ${p.status === 'listening' ? 'bg-[#cef574]' : running ? 'bg-amber-300' : 'bg-zinc-500'}`} />
            <span role="status" className="capitalize">{p.status === 'idle' ? 'Ready' : p.status}</span>
            <SessionTime running={running} />
            {p.saveText && <span className="text-amber-200" title="Saving transcript and AI answers on this device">Saving text</span>}
          </div>
        </div>
        <span className="hidden text-xs text-zinc-400 sm:block">{p.paused ? 'Auto paused' : p.session.autoAnswer ? 'Auto-answer on' : 'Manual mode'}</span>
        <div className="flex gap-1.5">
          <button className={icon + ' max-sm:hidden'} title="Focus mode (F)" aria-label="Focus mode" aria-pressed={focus} onClick={() => setFocus(!focus)}><Icon name="focus" /></button>
          <button className={icon + ' max-sm:hidden'} title="Fullscreen" aria-label="Fullscreen" aria-pressed={fullscreen} onClick={toggleFullscreen}><Icon name="expand" /></button>
          <button className={icon} title="Studio settings" aria-label="Studio settings" onClick={() => open('settings')}><Icon name="controls" /></button>
        </div>
      </header>
      {(p.note || p.micNote || warning) && <div role="status" className="max-h-20 overflow-auto bg-amber-300/10 px-4 py-2 text-center text-xs text-amber-200">
        {[p.note, p.micNote, warning].filter(Boolean).join(' · ')}
      </div>}
      <main className="mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 gap-4 p-2 sm:p-5">
        <section aria-label="AI answers" className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#1b1826]">
          {(running || caption) && <LiveCaption text={caption} />}
          <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-3 py-1 sm:px-5 sm:py-2">
            <span className="mr-auto flex min-w-0 items-center gap-2 text-xs font-semibold text-[#cef574]">
              <Icon name="wave" /><span className="truncate">{card?.language || card?.answerType || 'AI answers'}</span>
            </span>
            {running && <button className={button + ' sm:hidden'} aria-expanded={toolsOpen} onClick={() => setToolsOpen(!toolsOpen)}>Tools</button>}
            {index > 0 && <button onClick={() => setSelected(null)} className="text-xs text-[#cef574]">Latest</button>}
            <button className={icon} disabled={index >= cards.length - 1} aria-label="Older answer" title="Older answer (←)" onClick={() => setSelected(cards[index + 1].id)}><Icon name="left" /></button>
            <span className="text-xs tabular-nums text-zinc-400">{cards.length - index} / {cards.length}</span>
            <button className={icon} disabled={!index} aria-label="Newer answer" title="Newer answer (→)" onClick={() => setSelected(index === 1 ? null : cards[index - 1].id)}><Icon name="right" /></button>
          </div>
          <div key={card?.id || 'empty'} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {card ? (
              <article className="mx-auto max-w-[920px] space-y-3 px-4 py-3 [overflow-wrap:anywhere] sm:space-y-5 sm:p-9">
                <h2 className={'border-l-2 border-violet-400 pl-4 text-sm leading-relaxed break-words text-violet-200 sm:text-base' + (caption === card.question ? ' max-sm:sr-only' : '')}>{card.question}</h2>
                <div style={{ fontSize }}>
                  {!card.answer ? <span role="status" className="text-zinc-400">Preparing answer…</span>
                    : card.language ? splitSolution(card.answer).map((part, i) => (
                      <section key={i} className="mb-6">
                        {part.title && <h3 className="mb-2 text-sm font-semibold text-[#cef574]">{part.title}</h3>}
                        <FormattedAnswer text={part.text} />
                      </section>
                    )) : <FormattedAnswer text={card.answer} />}
                </div>
                {card.answer && !p.streaming && !focus && <div className="flex flex-wrap gap-2 border-t border-white/10 pt-5">
                  {card.language ? <button className={button} onClick={() => {
                    setRevision(card);
                    open('coding');
                  }}>Modify solution</button> : (Object.keys(refinements) as RefinementAction[]).map(action =>
                    <button key={action} className={button} onClick={() => {
                      setSelected(null);
                      p.onRefine(card, action);
                    }}>{action}</button>
                  )}
                </div>}
              </article>
            ) : (
              <div className="flex min-h-full flex-col items-center justify-center bg-[radial-gradient(ellipse_at_center,#34294966,transparent_70%)] p-6 text-center">
                <div className="mb-5 flex h-14 items-center gap-1 text-[#cef574]" aria-hidden="true">
                  {[9,18,28,14,36,52,27,18,38,23,12].map((height, i) => <span key={i}
                    className={`w-1 rounded-full bg-current ${running ? 'motion-safe:animate-pulse' : ''}`}
                    style={{ height, animationDelay: i * 90 + 'ms', opacity: 1 - Math.abs(i - 5) / 8 }} />)}
                </div>
                <h2 className="text-xl font-semibold tracking-tight sm:text-3xl">
                  {running ? 'Listening for your first question' : 'Ready when you are'}
                </h2>
                <p className="mt-3 max-w-sm text-sm leading-relaxed text-zinc-400">
                  {running ? p.session.autoAnswer && !p.paused ? 'Answers will appear here as questions come in.' : 'Select Answer now when you want a suggestion.'
                    : 'Start listening or type a practice question below. You can adjust the answer length and speaking style in settings.'}
                </p>
                {!running && <label className="mt-5 flex items-center gap-2 text-sm text-zinc-200">
                  <input type="checkbox" className="accent-[#cef574]" checked={p.tabAudio} onChange={e => p.onTabAudio(e.target.checked)} />
                  Include meeting tab audio
                </label>}
                {!running && <button className={button + ' mt-4'} onClick={() => open('readiness')}>Check readiness</button>}
              </div>
            )}
          </div>
          {compact && <div role="status" className="flex shrink-0 items-center gap-2 border-t border-white/10 px-3 py-1 text-xs text-zinc-400 sm:hidden">
            <span className="truncate">{p.paused ? 'Auto-answer paused' : p.meta}</span>
            <button className="ml-auto min-h-8 shrink-0 text-violet-200" onClick={() => open('transcript')}>Transcript</button>
          </div>}
          <div className={'flex shrink-0 items-center gap-2 border-t border-white/10 px-3 py-2 text-xs text-zinc-400' + (compact ? ' max-sm:hidden' : '')}>
            <button className={icon} aria-label="Decrease text size" disabled={fontSize <= 16} onClick={() => setFontSize(fontSize - 1)}>A−</button>
            <span className="tabular-nums">{fontSize}px</span>
            <button className={icon} aria-label="Increase text size" disabled={fontSize >= 36} onClick={() => setFontSize(fontSize + 1)}>A+</button>
            <span className="ml-auto truncate" title={p.meta}>{index ? card.modelUsed : p.meta}</span>
            <button className={button + (focus ? '' : ' lg:hidden')} onClick={() => open('transcript')}>Transcript</button>
          </div>
        </section>
        {!focus && <aside className="hidden w-[26%] shrink-0 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#191622] p-5 lg:flex">
          <h2 className="mb-5 text-sm font-semibold">Live transcript</h2>
          {transcript}
        </aside>}
      </main>
      <footer className="shrink-0 border-t border-white/10 bg-[#15121f] p-2 pb-[max(.5rem,env(safe-area-inset-bottom))] sm:p-3 sm:px-6">
        {compact && <div className="grid grid-cols-[1.5fr_1fr_1fr] gap-2 text-sm font-semibold sm:hidden">
          <button className="min-h-12 rounded-xl bg-[#cef574] text-zinc-950 disabled:opacity-40" disabled={!question} onClick={send}>{manual.trim() ? 'Send draft' : 'Answer now'}</button>
          <button className="rounded-xl bg-white/10 aria-pressed:text-amber-200" aria-pressed={p.paused} onClick={p.onPause}>{p.paused ? 'Resume' : 'Pause'}</button>
          <button className="rounded-xl bg-rose-400/15 text-rose-200" onClick={p.onStop}>Stop</button>
        </div>}
        <div className={'mx-auto flex max-w-[1440px] flex-col gap-2 lg:flex-row' + (compact ? ' max-sm:hidden' : '')}>
          <form className="flex min-w-0 flex-1 items-center rounded-xl border border-white/15 bg-black/20 p-1 focus-within:border-violet-400"
            onSubmit={e => { e.preventDefault(); send(); }}>
            <input ref={input} className="min-w-0 flex-1 bg-transparent px-3 text-base outline-none placeholder:text-zinc-500 sm:text-sm" value={manual}
              aria-label="Manual question" placeholder="Type a question…" onChange={e => setManual(e.target.value)} />
            <button className={button} disabled={!question}><Icon name="send" />Answer now</button>
          </form>
          <div className="flex gap-2 max-sm:[&_button]:px-2">
            <button className={`min-h-11 flex-1 whitespace-nowrap rounded-xl px-3 text-xs font-semibold sm:px-6 sm:text-sm ${running ? 'bg-rose-400/15 text-rose-200' : 'bg-[#cef574] text-zinc-950 hover:brightness-105'}`}
              onClick={running ? p.onStop : p.onListen}>{running ? 'Stop listening' : 'Start listening'}</button>
            <button className={button + ' flex-1 whitespace-nowrap aria-pressed:text-amber-200'} disabled={!running} aria-pressed={p.paused} onClick={p.onPause}>{p.paused ? 'Resume' : 'My turn'}</button>
            <button className={button + ' flex-1 whitespace-nowrap'} onClick={() => {
              setRevision(undefined);
              open('coding');
            }}><Icon name="image" />Coding</button>
          </div>
        </div>
      </footer>
      <dialog ref={dialog} aria-label={panelTitle} onClose={() => setPanel('settings')}
        className="m-auto max-h-[85dvh] w-[min(92vw,480px)] overflow-auto rounded-2xl border border-white/15 bg-[#201b2e] p-5 text-zinc-100 backdrop:bg-black/65">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-semibold">{panelTitle}</h2>
          <button className={icon} aria-label="Close" onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </div>
        {panel === 'coding' ? <CodingWorkspace initial={revision ? '' : manual}
          language={revision?.language || language} previous={revision?.answer} onSolve={task => {
            dialog.current?.close();
            setLanguage(task.language);
            setSelected(null);
            if (!revision) setManual('');
            p.onSolve(task);
          }} /> : panel === 'readiness' ? <Readiness session={p.session} resumeName={p.resumeName}
          apiKey={p.apiKey} tabAudio={p.tabAudio} onStart={() => {
            dialog.current?.close();
            p.onListen();
          }} /> : panel === 'transcript' ? transcript : <div className="space-y-5 text-sm">
          <button className={button + ' sm:hidden'} onClick={() => { dialog.current?.close(); toggleFullscreen(); }}>{fullscreen ? 'Exit fullscreen' : 'Fullscreen'}</button>
          <AnswerPreferences live value={preferences} onChange={p.onPreferences} />
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={p.saveText} onChange={e => p.onRetention(e.target.checked)} className="accent-[#cef574]" />
            Save transcript and AI answers
          </label>
          <p className="text-xs text-zinc-400">Enable with everyone’s permission. Only new text is kept on this device. Turning this off discards captured text for this run. Return to sessions to save your review.</p>
          <p className="text-xs text-zinc-400">Changes apply to the next answer and save for this session.</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" disabled={running} checked={p.tabAudio} className="accent-[#cef574]" onChange={e => p.onTabAudio(e.target.checked)} />
            Include meeting tab audio
          </label>
          <p className="text-xs text-zinc-400">{running ? 'Stop listening before changing audio sources.' : 'Select the meeting tab and enable audio sharing when prompted. Only tab speech will trigger answers in this mode.'}</p>
          {!running && <button className={button} onClick={() => setPanel('readiness')}>Check readiness</button>}
          {!p.tabAudio && <p className="text-xs text-zinc-400">Pause hides microphone captions and stops automatic answers while you speak. Audio processing continues. Saved reviews can still include your speech.</p>}
          <div className="space-y-2 border-t border-white/10 pt-4 text-xs text-zinc-300">
            <h3 className="font-semibold">Keyboard shortcuts</h3>
            <p>F · Focus mode &nbsp; / · Type question &nbsp; M · My turn</p>
            <p>← · Older answer &nbsp; → · Newer answer</p>
          </div>
        </div>}
      </dialog>
    </div>
  );
}
