'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { candidateChannel, connectChannel } from '@/lib/audio-channel';
import { AnswerScheduler } from '@/lib/answer-scheduler';
import { ConversationMemory } from '@/lib/conversation-memory';
import { CandidateProfileEditor } from '@/components/candidate-profile-editor';
import { AnswerPreferences } from '@/components/answer-preferences';
import { resolvePreferences, tones, lengths, type Preferences } from '@/lib/answer-preferences';
import { extractCustomVocabulary } from '@/lib/prompts';
import {
  INITIAL_TRANSCRIPT_STATE,
  applySmartTranscriptEvent,
  QuestionDetector,
  getTriggerDelayMs,
  isSelfEchoOfAnswer,
  type TranscriptState,
} from '@/lib/question-gate';
import { GeminiLiveTranscriber } from '@/lib/live-transcribe';
import {
  buildVoiceProfile,
  classifySpeakerChunk,
  type VoiceProfile,
} from '@/lib/voiceprint';
import {
  createNewSession,
  createSavedDocument,
  createSavedResume,
  type InterviewSession,
  type SavedDocument,
  type SavedResume,
  type SessionType,
} from '@/lib/sessions';
import {
  MeniscusTabBar,
  type MeniscusTabItem,
} from '@/components/ui/meniscus-liquid-tab-bar';

const STORE_KEY = 'rocket_workspace_v3';

type DashboardTab = 'sessions' | 'resumes' | 'documents' | 'voice';

const TAB_ACCENTS: Record<DashboardTab, string> = {
  sessions: '#c9f24a',
  resumes: '#ffd23f',
  documents: '#ffa02e',
  voice: '#ff4d7d',
};

const DASHBOARD_TABS: MeniscusTabItem[] = [
  {
    id: 'sessions',
    label: 'Sessions',
    accent: TAB_ACCENTS.sessions,
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="4" width="18" height="14" rx="3" />
        <path d="M8 21h8" />
        <path d="M12 18v3" />
      </svg>
    ),
  },
  {
    id: 'resumes',
    label: 'Resumes',
    accent: TAB_ACCENTS.resumes,
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <path d="M14 2v6h6" />
        <path d="M8 13h8" />
        <path d="M8 17h5" />
      </svg>
    ),
  },
  {
    id: 'documents',
    label: 'Documents',
    accent: TAB_ACCENTS.documents,
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
      </svg>
    ),
  },
  {
    id: 'voice',
    label: 'Voice ID',
    accent: TAB_ACCENTS.voice,
    icon: (
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        <line x1="12" y1="19" x2="12" y2="22" />
      </svg>
    ),
  },
];

interface QaCard {
  id: string;
  question: string;
  answer: string;
  modelUsed: string;
  answerType?: string;
  timestamp: number;
}

interface WorkspaceData {
  resumes: SavedResume[];
  documents: SavedDocument[];
  sessions: InterviewSession[];
  voiceProfile: VoiceProfile | null;
  voiceThreshold: number;
  byokKey: string;
}

const DEFAULT_WORKSPACE: WorkspaceData = {
  resumes: [],
  documents: [],
  sessions: [],
  voiceProfile: null,
  voiceThreshold: 0.72,
  byokKey: '',
};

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
              className="rounded bg-[#0c0814] px-1.5 py-0.5 font-mono text-sm text-[#c9f24a]"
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
  const blocks = text.split(/(```[\s\S]*?```)/g);
  return (
    <div className="space-y-2 text-base text-zinc-200 sm:text-lg">
      {blocks.map((block, bIdx) => {
        if (block.startsWith('```') && block.endsWith('```')) {
          const code = block.replace(/^```[^\n]*\n?/, '').replace(/```$/, '');
          return (
            <pre
              key={bIdx}
              className="overflow-x-auto rounded-lg border border-white/10 bg-[#0c0814] p-3 font-mono text-sm text-[#c9f24a]"
            >
              <code>{code}</code>
            </pre>
          );
        }
        return (
          <div key={bIdx} className="space-y-1.5">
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

async function compressImageFile(
  file: File
): Promise<{ base64: string; mimeType: string }> {
  const bitmap = await createImageBitmap(file);
  const maxDim = 1280;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const width = Math.round(bitmap.width * scale);
  const height = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  const base64 = dataUrl.split(',')[1] || '';
  return { base64, mimeType: 'image/jpeg' };
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      resolve(result.split(',')[1] || '');
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export default function RocketCopilotApp() {
  const reducedMotion = useReducedMotion();

  const [workspace, setWorkspace] = useState<WorkspaceData>(DEFAULT_WORKSPACE);
  const [activeTab, setActiveTab] = useState<DashboardTab>('sessions');
  const [typeFilter, setTypeFilter] = useState<'all' | SessionType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'past'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [showKeyInput, setShowKeyInput] = useState(false);

  // 2-Step ParakeetAI-Style Create Session Modal
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [modalStep, setModalStep] = useState<1 | 2>(1);
  const [formType, setFormType] = useState<SessionType>('interview');
  const [showJobLinkInput, setShowJobLinkInput] = useState(false);
  const [jobLinkUrl, setJobLinkUrl] = useState('');
  const [importingLink, setImportingLink] = useState(false);
  const [jobLinkError, setJobLinkError] = useState('');
  const [formCompany, setFormCompany] = useState('');
  const [formRole, setFormRole] = useState('Software Engineer');
  const [formJd, setFormJd] = useState('');
  const [formResumeId, setFormResumeId] = useState('');
  const [formDocId, setFormDocId] = useState('');
  const [formModel, setFormModel] = useState<'gemini-3.5-flash-lite' | 'gemini-flash-lite-latest' | 'gemini-3.8-flash'>('gemini-3.5-flash-lite');
  const [formPreferences, setFormPreferences] = useState<Preferences>({
    responseStyle: 'balanced', speakingStyle: 'natural',
  });
  const [formAutoAnswer, setFormAutoAnswer] = useState(true);

  // Resume & Document Upload Forms
  const [resName, setResName] = useState('');
  const [resContent, setResContent] = useState('');
  const [resTerms, setResTerms] = useState('');
  const [uploadingRes, setUploadingRes] = useState(false);
  const [docName, setDocName] = useState('');
  const [docContent, setDocContent] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);

  // Voice Enrollment State
  const [enrolling, setEnrolling] = useState(false);
  const [enrollProgress, setEnrollProgress] = useState(0);
  const [enrollMsg, setEnrollMsg] = useState('');

  // Live Copilot State
  const [status, setStatus] = useState<'idle' | 'connecting' | 'listening' | 'reconnecting' | 'stopped' | 'error'>('idle');
  const [statusNote, setStatusNote] = useState('');
  const [paused, setPaused] = useState(false);
  const [captureTabAudio, setCaptureTabAudio] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [detectedSpeaker, setDetectedSpeaker] = useState<'ME' | 'INTERVIEWER' | 'UNKNOWN'>('UNKNOWN');
  const [transcript, setTranscript] = useState<TranscriptState>(INITIAL_TRANSCRIPT_STATE);
  const [qaCards, setQaCards] = useState<QaCard[]>([]);
  const [streamingCard, setStreamingCard] = useState<QaCard | null>(null);
  const [answerMeta, setAnswerMeta] = useState('');
  const [manualInput, setManualInput] = useState('');

  const workspaceRef = useRef(workspace);
  const pausedRef = useRef(paused);
  const transcriptRef = useRef(transcript);
  const activeSessionRef = useRef<InterviewSession | undefined>(undefined);
  const speakerVotesRef = useRef<Array<'ME' | 'INTERVIEWER'>>([]);
  const latestDisplayedAnswerRef = useRef('');
  const qaCardsRef = useRef<QaCard[]>([]);
  const [tabLevel, setTabLevel] = useState(0);
  const [micNote, setMicNote] = useState('');
  const candidateRef = useRef<GeminiLiveTranscriber | null>(null);
  const captureId = useRef(0);
  const answersScrollRef = useRef<HTMLDivElement | null>(null);

  const activeSession = workspace.sessions.find((s) => s.id === activeSessionId);

  useEffect(() => {
    workspaceRef.current = workspace;
  }, [workspace]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

  useEffect(() => {
    activeSessionRef.current = activeSession;
  }, [activeSession]);

  useEffect(() => {
    qaCardsRef.current = qaCards;
    latestDisplayedAnswerRef.current =
      streamingCard?.answer || qaCards[0]?.answer || '';
  }, [streamingCard?.answer, qaCards]);

  const transcriberRef = useRef<GeminiLiveTranscriber | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const visibilityHandlerRef = useRef<(() => void) | null>(null);
  const [scheduler] = useState(() => new AnswerScheduler());
  const [memory] = useState(() => new ConversationMemory());
  const [detector] = useState(() => new QuestionDetector());
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const resumePdfInputRef = useRef<HTMLInputElement | null>(null);
  const docPdfInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const raw = localStorage.getItem(STORE_KEY) || localStorage.getItem('rocket_workspace_v2');
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<WorkspaceData>;
          setWorkspace({ ...DEFAULT_WORKSPACE, ...parsed });
        }
      } catch {
        // ignore invalid storage
      }
    });
  }, []);

  const persistWorkspace = (updater: (prev: WorkspaceData) => WorkspaceData) => {
    setWorkspace((prev) => {
      const next = updater(prev);
      try {
        localStorage.setItem(STORE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const getCurrentTurnSpeaker = useCallback((): 'ME' | 'INTERVIEWER' => {
    const recentVotes = speakerVotesRef.current.slice(-8);
    if (recentVotes.length === 0) return 'INTERVIEWER';
    const meCount = recentVotes.filter((v) => v === 'ME').length;
    return meCount / recentVotes.length >= 0.6 ? 'ME' : 'INTERVIEWER';
  }, []);

  const triggerAnswer = useCallback(
    async (
      questionText: string,
      opts?: { force?: boolean; imageBase64?: string; imageMimeType?: string }
    ) => {
      const cleanQ = questionText.trim();
      if (!cleanQ && !opts?.imageBase64) return;
      if (!opts?.force && pausedRef.current) return;
      const exchange = memory.capture(cleanQ);
      const requestedAt = performance.now();
      const elapsed = () => ((performance.now() - requestedAt) / 1000).toFixed(1);
      return scheduler.submit(cleanQ, async (signal) => {
        if (!opts?.force && pausedRef.current) return;
        const sess = activeSessionRef.current;
        const ws = workspaceRef.current;
        const resume = ws.resumes.find((r) => r.id === sess?.resumeId);
        const doc = ws.documents.find((d) => d.id === sess?.documentId);

        const cardId = `qa_${Date.now()}`;
        setStreamingCard({
          id: cardId,
          question: cleanQ || 'Screen / Code Photo Analysis',
          answer: '',
          modelUsed: sess?.model || 'gemini-3.5-flash-lite',
          timestamp: Date.now(),
        });
        setAnswerMeta('Generating...');
        answersScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });

        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (ws.byokKey.trim()) headers['x-gemini-key'] = ws.byokKey.trim();

        try {
          const res = await fetch('/api/answer', {
            method: 'POST',
            headers,
            signal,
            body: JSON.stringify({
              question: cleanQ,
              conversation: exchange.context(),
              resume: resume?.profile ? '' : resume?.content || '',
              profile: resume?.profile,
              documents: doc?.content || '',
              jobDescription: sess?.jobDescription || '',
              sessionType: sess?.sessionType || 'interview',
              ...resolvePreferences(sess?.responseStyle, sess?.speakingStyle),
              model: sess?.model || 'gemini-3.5-flash-lite',
              imageBase64: opts?.imageBase64,
              imageMimeType: opts?.imageMimeType,
            }),
          });

          if (!res.ok || !res.body) {
            const errJson = await res.json().catch(() => ({}));
            throw new Error(errJson.error || `HTTP ${res.status}`);
          }

          const modelUsed = res.headers.get('X-Model-Used') || 'gemini-3.5-flash-lite';
          const answerType = res.headers.get('X-Answer-Type') || undefined;
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let accumulated = '';
          let firstText = '';

          while (true) {
            const { done, value } = await reader.read();
            if (signal.aborted) return;
            if (done) break;
            accumulated += decoder.decode(value, { stream: true });

            const trimmed = accumulated.trim();
            if ((trimmed === '[SKIP]' || trimmed.startsWith('[SKIP]')) && !opts?.force) {
              setStreamingCard(null);
              setAnswerMeta('Skipped filler');
              return;
            }

            if (trimmed && !'[SKIP]'.startsWith(trimmed) && !trimmed.startsWith('[SKIP]')) {
              if (!firstText) {
                firstText = elapsed();
                setAnswerMeta(`First text ${firstText}s`);
              }
              setStreamingCard({
                id: cardId,
                question: cleanQ || 'Screen / Code Photo Analysis',
                answer: accumulated,
                answerType,
                modelUsed,
                timestamp: Date.now(),
              });
            }
          }

          const finalTrimmed = accumulated.trim();
          if (finalTrimmed && !finalTrimmed.startsWith('[SKIP]')) {
            exchange.answered(finalTrimmed);
            const doneCard: QaCard = {
              id: cardId,
              question: cleanQ || 'Screen / Code Photo Analysis',
              answer: finalTrimmed,
              answerType,
              modelUsed,
              timestamp: Date.now(),
            };
            setStreamingCard(null);
            qaCardsRef.current = [doneCard, ...qaCardsRef.current].slice(0, 20);
            setQaCards(qaCardsRef.current);
            setAnswerMeta(`First text ${firstText || elapsed()}s · Total ${elapsed()}s · ${modelUsed}`);
          } else {
            setStreamingCard(null);
            setAnswerMeta(opts?.force ? 'No clear question detected' : 'Skipped filler');
          }
        } catch (err) {
          if (signal.aborted || (err as Error).name === 'AbortError') return;
          setStreamingCard(null);
          setAnswerMeta(`Error: ${err instanceof Error ? err.message : 'Answer failed'}`);
        }
      }, opts?.force);
    },
    [scheduler, memory]
  );

  const considerQuestion = useCallback((text: string, final: boolean) => {
    const { question, interrupt } = detector.detect(text, final);
    if (interrupt && scheduler.interrupt(!question)) {
      setStreamingCard(null);
      setAnswerMeta('Waiting for revised question');
    }
    if (!question) return;
    if (!captureTabAudio && isSelfEchoOfAnswer(question, latestDisplayedAnswerRef.current)) {
      setAnswerMeta('Reading aloud — skipped');
      return;
    }
    triggerAnswer(question);
  }, [captureTabAudio, detector, scheduler, triggerAnswer]);

  useEffect(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    const sess = activeSessionRef.current;
    if (!sess?.autoAnswer || paused || status !== 'listening') return;

    const liveText = transcript.activeTurnText || transcript.interimText || '';
    if (!liveText) return;
    const turn = scheduler.turn;

    const delayMs = getTriggerDelayMs(liveText);

    debounceTimerRef.current = setTimeout(() => {
      const latest = transcriptRef.current;
      if (scheduler.turn !== turn || (latest.activeTurnText || latest.interimText) !== liveText) return;
      const turnSpeaker = getCurrentTurnSpeaker();
      if (turnSpeaker === 'ME' && workspaceRef.current.voiceProfile && !captureTabAudio) {
        setAnswerMeta('Your voice detected — skipped');
        return;
      }
      considerQuestion(liveText, false);
    }, delayMs);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [scheduler, transcript.activeTurnText, transcript.interimText, paused, status, captureTabAudio, getCurrentTurnSpeaker, considerQuestion]);

  const stopSession = useCallback(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    scheduler.stop();
    detector.reset();
    setStreamingCard(null);
    captureId.current++;
    candidateRef.current?.stop();
    candidateRef.current = null;
    transcriberRef.current?.stop();
    transcriberRef.current = null;

    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    for (const s of streamsRef.current) {
      s.getTracks().forEach((t) => t.stop());
    }
    streamsRef.current = [];
    setMicLevel(0);
    setTabLevel(0);
    setMicNote('');
    setDetectedSpeaker('UNKNOWN');
    transcriptRef.current = { ...transcriptRef.current, activeTurnText: '', interimText: '' };
    setTranscript(transcriptRef.current);

    if (visibilityHandlerRef.current) {
      document.removeEventListener('visibilitychange', visibilityHandlerRef.current);
      visibilityHandlerRef.current = null;
    }

    if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }
    setStatus('stopped');
  }, [scheduler, detector]);

  const startLiveSession = async () => {
    const id = ++captureId.current;
    const current = () => captureId.current === id;
    const keep = (stream: MediaStream) => {
      if (!current()) {
        stream.getTracks().forEach(track => track.stop());
        return false;
      }
      streamsRef.current.push(stream);
      return true;
    };
    const fail = (message: string) => {
      if (!current()) return;
      stopSession();
      setStatus('error');
      setStatusNote(message);
    };
    setStatus('connecting');
    try {
      setStatusNote('');
      speakerVotesRef.current = [];

      let tabStream: MediaStream | null = null;
      if (captureTabAudio) {
        if (!navigator.mediaDevices?.getDisplayMedia) {
          throw new Error('Tab capture unavailable. Use a supported browser or disable Tab Audio.');
        }
        tabStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        if (!keep(tabStream)) return;
        const track = tabStream.getAudioTracks()[0];
        if (!track || track.readyState !== 'live') {
          throw new Error('Select the meeting tab and enable Share tab audio, then try again.');
        }
        const surface = tabStream.getVideoTracks()[0]?.getSettings().displaySurface;
        if (surface && surface !== 'browser') {
          throw new Error('Choose a browser tab to isolate meeting audio.');
        }
        track.onended = () => fail('Tab audio ended. Restart listening to share the meeting tab again.');
        tabStream.getVideoTracks().forEach(t => t.stop());
      }

      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (!keep(micStream)) return;

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      audioCtx.onstatechange = () => {
        if (audioCtx.state === 'suspended') {
          audioCtx.resume().catch(() => {});
        }
      };

      const micTrack = micStream.getAudioTracks()[0];
      micTrack.onended = () => {
        if (!current()) return;
        if (!captureTabAudio) return fail('Microphone disconnected. Reconnect and start listening again.');
        candidateRef.current?.stop();
        candidateRef.current = null;
        setMicLevel(0);
        setMicNote('Microphone disconnected. Meeting audio is still active.');
      };

      await audioCtx.audioWorklet.addModule('/pcm-processor.js');
      if (!current()) return;

      const sess = activeSessionRef.current;
      const ws = workspaceRef.current;
      const resume = ws.resumes.find((r) => r.id === sess?.resumeId);
      const doc = ws.documents.find((d) => d.id === sess?.documentId);
      const vocab = extractCustomVocabulary(
        `${resume?.content || ''}\n${doc?.content || ''}`,
        sess?.jobDescription || '',
        resume?.extraTerms || ''
      );

      const transcriber = new GeminiLiveTranscriber(
        vocab,
        {
          onStatusChange: (nextStatus, detail) => {
            if (!current()) return;
            if (nextStatus === 'error') return fail(detail || 'Transcription stopped. Restart listening.');
            setStatus(nextStatus);
            if (nextStatus === 'listening') {
              setStatusNote(detail || '');
            } else if (nextStatus === 'reconnecting') {
              if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
              transcriptRef.current = { ...transcriptRef.current, activeTurnText: '', interimText: '' };
              setTranscript(transcriptRef.current);
              speakerVotesRef.current = [];
              if (detail) setStatusNote(detail);
            } else if (detail !== undefined) {
              setStatusNote(detail);
            }
          },
          onTranscript: (evt) => {
            const turnSpeaker = captureTabAudio ? 'INTERVIEWER' :
              pausedRef.current ? 'ME' : getCurrentTurnSpeaker();
            if (transcriberRef.current !== transcriber) return;
            const before = transcriptRef.current;
            const next = applySmartTranscriptEvent(before, { ...evt, speaker: turnSpeaker });
            transcriptRef.current = next;
            setTranscript(next);

            if (evt.turnComplete) {
              const turn = next.committedTurns !== before.committedTurns
                ? next.committedTurns.at(-1) : undefined;
              if (turn) memory.record(turn);
              const completed = turn?.text;
              if (
                completed &&
                sess?.autoAnswer &&
                !pausedRef.current &&
                (turnSpeaker !== 'ME' || !ws.voiceProfile || captureTabAudio)
              ) {
                considerQuestion(completed, true);
              } else {
                detector.reset();
              }
              scheduler.turn++;
              speakerVotesRef.current = [];
            }
          },
        },
        ws.byokKey,
        captureTabAudio ? 'tab' : 'mic'
      );

      transcriberRef.current = transcriber;

      connectChannel(audioCtx, tabStream ?? micStream, tabStream ? setTabLevel : setMicLevel, pcm => {
        if (!current()) return;
        transcriber.sendPcmChunk(pcm);
        if (tabStream) return;
        const pcmInt16 = new Int16Array(pcm);
        const cls = classifySpeakerChunk(
          pcmInt16,
          workspaceRef.current.voiceProfile,
          workspaceRef.current.voiceThreshold
        );
        if (cls.isSpeech && cls.speaker !== 'UNKNOWN') {
          setDetectedSpeaker(cls.speaker);
          speakerVotesRef.current = [
            ...speakerVotesRef.current.slice(-18),
            cls.speaker,
          ];
        }
      });

      const starting = transcriber.start();
      if (tabStream && micTrack.readyState === 'live') {
        let mergeCandidate = candidateChannel();
        const candidate = new GeminiLiveTranscriber(vocab, {
          onStatusChange: (state) => {
            if (!current() || candidateRef.current !== candidate) return;
            if (state === 'reconnecting') mergeCandidate = candidateChannel();
            setMicNote(state === 'listening' ? '' : state === 'error'
              ? 'Your transcript is unavailable. Meeting audio is still active.'
              : 'Connecting microphone transcript...');
          },
          onTranscript: event => {
            if (!current() || candidateRef.current !== candidate) return;
            const next = mergeCandidate(transcriptRef.current, event);
            if (next === transcriptRef.current) return;
            const turn = next.committedTurns.at(-1);
            if (turn) memory.record(turn);
            transcriptRef.current = next;
            setTranscript(next);
          },
        }, ws.byokKey);
        candidateRef.current = candidate;
        connectChannel(audioCtx, micStream, setMicLevel, pcm => candidate.sendPcmChunk(pcm));
        void candidate.start().catch(() => {
          if (current() && candidateRef.current === candidate) {
            setMicNote('Your transcript is unavailable. Meeting audio is still active.');
          }
        });
      }

      await starting;
      if (!current()) return;
      if ('wakeLock' in navigator) {
        navigator.wakeLock
          .request('screen')
          .then((sentinel) => {
            if (current()) wakeLockRef.current = sentinel;
            else void sentinel.release();
          })
          .catch(() => {});
      }

      const onVisibilityChange = () => {
        if (document.visibilityState === 'visible') {
          if (audioCtxRef.current?.state === 'suspended') {
            audioCtxRef.current.resume().catch(() => {});
          }
          if ('wakeLock' in navigator && !wakeLockRef.current) {
            navigator.wakeLock
              .request('screen')
              .then((sentinel) => {
                if (current()) wakeLockRef.current = sentinel;
                else void sentinel.release();
              })
              .catch(() => {});
          }
        }
      };
      visibilityHandlerRef.current = onVisibilityChange;
      document.addEventListener('visibilitychange', onVisibilityChange);
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Failed to start audio');
    }
  };

  useEffect(() => {
    return () => stopSession();
  }, [stopSession]);

  const handleVoiceEnrollment = async () => {
    setEnrolling(true);
    setEnrollProgress(0);
    setEnrollMsg('Read the sample paragraph aloud for 6 seconds...');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      await ctx.audioWorklet.addModule('/pcm-processor.js');
      const node = new AudioWorkletNode(ctx, 'pcm-processor');
      const src = ctx.createMediaStreamSource(stream);
      src.connect(node);

      const chunks: Int16Array[] = [];
      const started = Date.now();
      const durationMs = 6000;

      node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer }>) => {
        chunks.push(new Int16Array(e.data.pcm.slice(0)));
        const pct = Math.min(100, Math.round(((Date.now() - started) / durationMs) * 100));
        setEnrollProgress(pct);
      };

      await new Promise((r) => setTimeout(r, durationMs));

      stream.getTracks().forEach((t) => t.stop());
      await ctx.close();

      const profile = buildVoiceProfile(chunks);
      if (!profile) {
        setEnrollMsg('Could not hear clear speech — speak closer and retry.');
      } else {
        persistWorkspace((prev) => ({ ...prev, voiceProfile: profile }));
        setEnrollMsg(`Voiceprint ready! Pitch ~${profile.pitchHz}Hz`);
      }
    } catch (err) {
      setEnrollMsg(err instanceof Error ? err.message : 'Mic enrollment failed');
    } finally {
      setEnrolling(false);
    }
  };

  const handleImportJobLink = async () => {
    if (!jobLinkUrl.trim()) return;
    setImportingLink(true);
    setJobLinkError('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (workspace.byokKey.trim()) headers['x-gemini-key'] = workspace.byokKey.trim();

      const res = await fetch('/api/parse-job', {
        method: 'POST',
        headers,
        body: JSON.stringify({ url: jobLinkUrl.trim() }),
      });
      const data = (await res.json()) as {
        company?: string;
        role?: string;
        jobDescription?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Import failed');
      if (data.company) setFormCompany(data.company);
      if (data.role) setFormRole(data.role);
      if (data.jobDescription) setFormJd(data.jobDescription);
      setShowJobLinkInput(false);
    } catch (err) {
      setJobLinkError(err instanceof Error ? err.message : 'Could not import job');
    } finally {
      setImportingLink(false);
    }
  };

  const handleUploadFile = async (
    file: File,
    target: 'resume' | 'document'
  ) => {
    const setBusy = target === 'resume' ? setUploadingRes : setUploadingDoc;
    setBusy(true);
    try {
      const base64 = await fileToBase64(file);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (workspace.byokKey.trim()) headers['x-gemini-key'] = workspace.byokKey.trim();

      const res = await fetch('/api/extract', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          base64,
          mimeType: file.type || 'application/pdf',
          fileName: file.name,
        }),
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok || !data.text) throw new Error(data.error || 'Parse failed');

      const cleanTitle = file.name.replace(/\.[^.]+$/, '');
      if (target === 'resume') {
        setResName(cleanTitle);
        setResContent(data.text);
      } else {
        setDocName(cleanTitle);
        setDocContent(data.text);
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to parse file');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveResume = () => {
    if (!resContent.trim()) return;
    const saved = createSavedResume(resName, resContent, resTerms);
    persistWorkspace((prev) => ({ ...prev, resumes: [saved, ...prev.resumes] }));
    setFormResumeId(saved.id);
    setResName('');
    setResContent('');
    setResTerms('');
  };

  const handleSaveDocument = () => {
    if (!docContent.trim()) return;
    const saved = createSavedDocument(docName, docContent);
    persistWorkspace((prev) => ({ ...prev, documents: [saved, ...prev.documents] }));
    setFormDocId(saved.id);
    setDocName('');
    setDocContent('');
  };

  const openCreateModal = () => {
    setModalStep(1);
    setJobLinkError('');
    setFormResumeId((prev) => workspace.resumes.some(r => r.id === prev) ? prev : workspace.resumes[0]?.id || '');
    setFormDocId((prev) => prev || workspace.documents[0]?.id || '');
    setShowCreateModal(true);
  };

  const handleCreateSession = () => {
    const newSess = createNewSession({
      sessionType: formType,
      company: formCompany.trim() || 'Target Company',
      role: formRole.trim() || 'Software Engineer',
      jobDescription: formJd.trim(),
      resumeId: formResumeId || workspace.resumes[0]?.id || '',
      documentId: formDocId || '',
      model: formModel,
      ...formPreferences,
      autoAnswer: formAutoAnswer,
    });
    persistWorkspace((prev) => ({
      ...prev,
      sessions: [newSess, ...prev.sessions],
    }));
    setShowCreateModal(false);
    launchSession(newSess.id);
  };

  function launchSession(id: string) {
    memory.reset();
    qaCardsRef.current = [];
    latestDisplayedAnswerRef.current = '';
    setQaCards([]);
    setAnswerMeta('');
    setPaused(false);
    setManualInput('');
    transcriptRef.current = INITIAL_TRANSCRIPT_STATE;
    setTranscript(INITIAL_TRANSCRIPT_STATE);
    setActiveSessionId(id);
  }

  const handlePhotoSnap = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setAnswerMeta('Compressing image...');
      const { base64, mimeType } = await compressImageFile(file);
      const recentText =
        transcript.activeTurnText ||
        transcript.committedTurns.slice().reverse().find(t => t.speaker !== 'ME')?.text ||
        '';
      await triggerAnswer(recentText, {
        force: true,
        imageBase64: base64,
        imageMimeType: mimeType,
      });
    } catch (err) {
      setAnswerMeta(err instanceof Error ? err.message : 'Image upload failed');
    }
  };

  const handleManualSend = () => {
    const text =
      manualInput.trim() ||
      transcript.activeTurnText ||
      transcript.interimText ||
      transcript.committedTurns.slice().reverse().find(t => t.speaker !== 'ME')?.text ||
      '';
    if (!text) return;
    setManualInput('');
    triggerAnswer(text, { force: true });
  };

  // ================= LIVE INTERVIEW TELEPROMPTER STUDIO (MENISCUS DARK) =================
  if (activeSession) {
    const isRunning =
      status === 'connecting' || status === 'listening' || status === 'reconnecting';
    const currentLive = transcript.activeTurnText || transcript.interimText;
    const preferences = resolvePreferences(activeSession.responseStyle, activeSession.speakingStyle);

    return (
      <div
        className="flex min-h-dvh flex-col text-zinc-100"
        style={{
          background:
            'radial-gradient(88% 52% at 50% 4%, #342846, transparent 76%), linear-gradient(180deg, #2b2138, #110c18)',
        }}
      >
        <header className="flex items-center justify-between border-b border-white/10 bg-[#1b1529]/75 px-4 py-3 backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                stopSession();
                memory.reset();
                setActiveSessionId(null);
              }}
              className="rounded-xl border border-white/15 bg-[#0c0814]/80 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/30"
            >
              ← Sessions
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    status === 'listening'
                      ? 'animate-pulse bg-[#c9f24a] shadow-[0_0_10px_#c9f24a]'
                      : isRunning
                      ? 'bg-[#ffd23f]'
                      : 'bg-zinc-600'
                  }`}
                />
                <h1 className="text-sm font-semibold text-white">
                  {activeSession.company} · {activeSession.role}
                </h1>
              </div>
              <p className="text-[11px] text-zinc-400">
                {paused ? 'Paused (Your Turn)' : status}
                {workspace.voiceProfile && !captureTabAudio
                  ? ` · Voice ID: ${
                      detectedSpeaker === 'ME'
                        ? 'You (Ignored)'
                        : detectedSpeaker === 'INTERVIEWER'
                        ? 'Interviewer'
                        : 'Ready'
                    }`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <label className="hidden items-center gap-1.5 text-xs text-zinc-300 sm:flex">
              <input
                type="checkbox"
                disabled={isRunning}
                checked={captureTabAudio}
                onChange={(e) => setCaptureTabAudio(e.target.checked)}
                className="accent-[#c9f24a]"
              />
              Tab Audio
            </label>
            <span className="rounded-full border border-[#c9f24a]/35 bg-[#c9f24a]/10 px-2.5 py-1 text-xs font-medium text-[#c9f24a]">
              {activeSession.autoAnswer ? 'Auto-Answer ON' : 'Manual Mode'}
            </span>
          </div>
        </header>

        <main className="mx-auto grid w-full max-w-6xl flex-1 gap-3 p-3 pb-36 sm:p-4 lg:grid-cols-12 lg:gap-4">
          {/* Primary Larger Panel: AI Teleprompter Answers (Top on mobile, Right 8 cols on desktop) */}
          <section
            ref={answersScrollRef}
            className="order-1 flex flex-col gap-3 overflow-y-auto lg:order-2 lg:col-span-8 lg:max-h-[calc(100dvh-11rem)]"
          >
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                AI Answers
              </span>
              <span className="text-xs text-zinc-400">{answerMeta}</span>
            </div>

            <details className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs text-zinc-300">
              <summary className="cursor-pointer">
                Answer preferences · {lengths[preferences.responseStyle].label} · {tones[preferences.speakingStyle].label}
              </summary>
              <div className="mt-3">
                <AnswerPreferences live value={preferences} onChange={next => {
                  persistWorkspace(prev => ({
                    ...prev,
                    sessions: prev.sessions.map(session => session.id === activeSession.id
                      ? { ...session, ...next } : session),
                  }));
                }} />
                <p className="mt-2 text-zinc-400">Applies to the next answer and saves for this session.</p>
              </div>
            </details>

            {statusNote && (
              <div
                className={`rounded-xl border px-3 py-2 text-xs ${
                  status === 'reconnecting'
                    ? 'border-amber-400/40 bg-amber-950/50 text-amber-200'
                    : 'border-red-500/40 bg-red-950/60 text-red-200'
                }`}
              >
                {statusNote}
              </div>
            )}

            {streamingCard && (
              <div className="rounded-2xl border border-[#c9f24a]/50 bg-[#1b1529]/95 p-4 shadow-[0_0_32px_rgba(201,242,74,0.14),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-xl sm:p-6">
                <div className="mb-3 flex items-start justify-between gap-2 border-b border-white/10 pb-2">
                  <p className="line-clamp-2 text-xs font-medium text-[#c9f24a]/90">
                    Q: {streamingCard.question}
                  </p>
                  <span className="shrink-0 animate-pulse rounded-full bg-[#c9f24a]/15 px-2 py-0.5 text-[11px] font-medium text-[#c9f24a]">
                    {streamingCard.answerType || 'Live'}
                  </span>
                </div>
                {streamingCard.answer ? (
                  <FormattedAnswer text={streamingCard.answer} />
                ) : (
                  <p className="text-base text-zinc-400">Thinking...</p>
                )}
              </div>
            )}

            {qaCards.map((card, idx) => (
              <div
                key={card.id}
                className={`rounded-2xl border p-4 backdrop-blur-xl sm:p-6 ${
                  idx === 0 && !streamingCard
                    ? 'border-[#c9f24a]/35 bg-[#1b1529]/90 shadow-[0_12px_36px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)]'
                    : 'border-white/10 bg-[#1b1529]/60 opacity-85'
                }`}
              >
                <div className="mb-3 flex items-start justify-between gap-2 border-b border-white/10 pb-2">
                  <p className="line-clamp-2 text-xs font-medium text-emerald-300/90">
                    Q: {card.question}
                  </p>
                  <span className="shrink-0 text-[10px] text-zinc-500">
                    {card.answerType || card.modelUsed}
                  </span>
                </div>
                <FormattedAnswer text={card.answer} />
              </div>
            ))}

            {!streamingCard && qaCards.length === 0 && (
              <div className="flex min-h-[42dvh] flex-1 items-center justify-center rounded-2xl border border-dashed border-white/15 bg-[#0c0814]/45 p-8 text-center text-sm text-zinc-400">
                Ready for {activeSession.company}. Tap <strong>Start Listening</strong> below—answers appear here automatically.
              </div>
            )}
          </section>

          {/* Compact Secondary Panel: Live Transcript (Compact strip on mobile, Left 4 cols on desktop) */}
          <section className="order-2 flex flex-col rounded-2xl border border-white/10 bg-[#1b1529]/65 p-3 shadow-[0_10px_28px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl lg:order-1 lg:col-span-4 lg:p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                {captureTabAudio ? 'Meeting tab' : 'Live Hearing'}
              </span>
              <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[#0c0814]">
                <div
                  className="h-full bg-[#c9f24a] shadow-[0_0_8px_#c9f24a] transition-all duration-75"
                  style={{ width: `${Math.round((captureTabAudio ? tabLevel : micLevel) * 100)}%` }}
                />
              </div>
            </div>

            {captureTabAudio && (
              <div className="mb-2 text-xs text-zinc-400">
                <div className="flex items-center justify-between">
                  Your mic
                  <div className="h-1.5 w-20 overflow-hidden rounded-full bg-[#0c0814]">
                    <div className="h-full bg-sky-400" style={{ width: `${Math.round(micLevel * 100)}%` }} />
                  </div>
                </div>
                {micNote && <p className="mt-1 text-amber-200">{micNote}</p>}
              </div>
            )}
            <div className="max-h-24 flex-1 space-y-1.5 overflow-y-auto text-xs lg:max-h-[65vh]">
              {currentLive && (
                <div className="rounded-xl border border-[#c9f24a]/30 bg-[#c9f24a]/10 p-2 text-zinc-100">
                  <span className="mr-1.5 text-[10px] font-bold uppercase text-[#c9f24a]">
                    {detectedSpeaker === 'ME' ? 'You' : 'Live'}
                  </span>
                  {currentLive}
                </div>
              )}

              {[...transcript.committedTurns].reverse().map((turn) => (
                <div
                  key={turn.id}
                  className={`rounded-xl p-2 text-xs ${
                    turn.speaker === 'ME'
                      ? 'border border-sky-400/20 bg-sky-950/35 text-sky-200'
                      : 'border border-white/10 bg-[#0c0814]/80 text-zinc-300'
                  }`}
                >
                  <span className="mr-1.5 font-semibold uppercase text-zinc-400">
                    [{turn.speaker === 'ME' ? 'You' : 'Interviewer'}]
                  </span>
                  {turn.text}
                </div>
              ))}

              {!currentLive && transcript.committedTurns.length === 0 && (
                <p className="text-xs text-zinc-500">
                  Waiting for speech...
                </p>
              )}
            </div>
          </section>
        </main>

        <footer className="fixed inset-x-0 bottom-0 border-t border-white/10 bg-[#0c0814]/90 p-3 backdrop-blur-xl">
          <div className="mx-auto max-w-4xl space-y-2">
            <input
              type="text"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleManualSend();
              }}
              placeholder="Enter a message or leave blank and tap Answer Now..."
              className="w-full rounded-xl border border-white/15 bg-[#1b1529] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-400 focus:border-[#c9f24a] focus:outline-none"
            />

            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={isRunning ? stopSession : startLiveSession}
                className={`rounded-xl py-2.5 text-xs font-semibold transition sm:text-sm ${
                  isRunning
                    ? 'bg-red-600 text-white hover:bg-red-500'
                    : 'bg-[#c9f24a] text-zinc-950 shadow-[0_0_20px_rgba(201,242,74,0.28)] hover:brightness-105'
                }`}
              >
                {isRunning ? 'Stop' : 'Start Listening'}
              </button>

              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                className={`rounded-xl border py-2.5 text-xs font-semibold transition sm:text-sm ${
                  paused
                    ? 'border-[#ffd23f] bg-[#ffd23f]/20 text-[#ffd23f]'
                    : 'border-white/15 bg-[#1b1529] text-zinc-200 hover:border-white/30'
                }`}
              >
                {paused ? 'Resume Auto' : 'My Turn'}
              </button>

              <button
                type="button"
                onClick={handleManualSend}
                className="rounded-xl bg-sky-500 py-2.5 text-xs font-semibold text-white hover:bg-sky-400 sm:text-sm"
              >
                Answer Now
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl border border-violet-400/40 bg-violet-500/20 py-2.5 text-xs font-semibold text-violet-200 hover:bg-violet-500/30 sm:text-sm"
              >
                Snap Code
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handlePhotoSnap}
                className="hidden"
              />
            </div>
          </div>
        </footer>
      </div>
    );
  }

  // ================= MENISCUS LIGHT WORKSPACE DASHBOARD =================
  const filteredSessions = workspace.sessions.filter((s) => {
    if (typeFilter !== 'all' && s.sessionType !== typeFilter) return false;
    if (statusFilter !== 'all' && s.status !== statusFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        s.company.toLowerCase().includes(q) ||
        s.role.toLowerCase().includes(q) ||
        s.jobDescription.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const activeAccent = TAB_ACCENTS[activeTab];

  return (
    <div
      className="relative flex min-h-dvh flex-col overflow-x-hidden text-zinc-900"
      style={{
        background:
          'radial-gradient(88% 52% at 50% 4%, #ffffff, transparent 76%), linear-gradient(180deg, #f3eef8, #e2daec)',
      }}
    >
      {/* Subtle Meniscus Radial Color Wash */}
      <motion.div
        aria-hidden="true"
        animate={{
          background: `radial-gradient(60% 42% at 50% 10%, ${activeAccent}30, transparent 72%)`,
        }}
        transition={reducedMotion ? { duration: 0.05 } : { duration: 0.45 }}
        className="pointer-events-none fixed inset-0 z-0"
      />

      {/* Clean Top Header */}
      <header className="sticky top-0 z-20 border-b border-white/70 bg-white/65 backdrop-blur-xl">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-zinc-900 text-sm font-bold text-white shadow-sm">
              R
            </span>
            <span className="text-base font-bold tracking-tight text-zinc-900">
              Rocket AI
            </span>
            <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
              Free Gemini
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab === 'sessions' && (
              <div className="hidden items-center gap-1 rounded-full border border-zinc-200/80 bg-white/80 p-1 sm:flex">
                {(
                  [
                    ['all', 'All'],
                    ['interview', 'Interview'],
                    ['regular', 'Regular'],
                    ['mock', 'Mock'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTypeFilter(key)}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      typeFilter === key
                        ? 'bg-zinc-900 text-white shadow-xs'
                        : 'text-zinc-600 hover:text-zinc-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowKeyInput((v) => !v)}
              className="rounded-xl border border-zinc-200/90 bg-white/80 px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-white"
            >
              {workspace.byokKey ? 'BYOK ✓' : 'API Key'}
            </button>

            <button
              type="button"
              onClick={openCreateModal}
              className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 sm:text-sm"
            >
              + Create session
            </button>
          </div>
        </div>

        {showKeyInput && (
          <div className="mx-auto flex max-w-5xl items-center gap-2 border-t border-zinc-200/70 px-4 py-2.5 sm:px-6">
            <label className="text-xs font-medium text-zinc-600">
              Optional BYOK Gemini Key:
            </label>
            <input
              type="password"
              value={workspace.byokKey}
              onChange={(e) =>
                persistWorkspace((p) => ({ ...p, byokKey: e.target.value }))
              }
              placeholder="Leave blank to use Vercel server key"
              className="flex-1 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs text-zinc-800 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        )}
      </header>

      {/* Main Content with AnimatePresence Blur-Slide Transitions */}
      <main className="relative z-10 mx-auto w-full max-w-5xl flex-1 px-4 pt-6 pb-28 sm:px-6">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            initial={
              reducedMotion
                ? { opacity: 1 }
                : { opacity: 0, y: 10, filter: 'blur(6px)' }
            }
            animate={
              reducedMotion
                ? { opacity: 1 }
                : { opacity: 1, y: 0, filter: 'blur(0px)' }
            }
            exit={
              reducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: -8, filter: 'blur(6px)' }
            }
            transition={{ duration: reducedMotion ? 0.05 : 0.22 }}
          >
            {activeTab === 'sessions' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-2xl font-bold tracking-tight text-zinc-900">
                      Call Sessions
                    </h1>
                    <p className="text-sm text-zinc-600">
                      Prepare for calls and launch real-time AI answers.
                    </p>
                  </div>

                  {/* Mobile Session Type Pills */}
                  <div className="flex items-center gap-1 rounded-full border border-zinc-200/80 bg-white/80 p-1 sm:hidden">
                    {(
                      [
                        ['all', 'All'],
                        ['interview', 'Interview'],
                        ['regular', 'Regular'],
                        ['mock', 'Mock'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setTypeFilter(key)}
                        className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                          typeFilter === key
                            ? 'bg-zinc-900 text-white'
                            : 'text-zinc-600'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Filter & Search Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1 rounded-xl border border-white/80 bg-white/75 p-1 backdrop-blur-md">
                    {(['all', 'active', 'past'] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setStatusFilter(tab)}
                        className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize transition ${
                          statusFilter === tab
                            ? 'bg-zinc-900 text-white'
                            : 'text-zinc-600 hover:text-zinc-900'
                        }`}
                      >
                        {tab}
                      </button>
                    ))}
                  </div>

                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search by role or company..."
                    className="w-full rounded-xl border border-white/80 bg-white/80 px-3.5 py-2 text-sm text-zinc-800 backdrop-blur-md sm:w-72 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                {/* Setup Onboarding Strip */}
                {(!workspace.voiceProfile || workspace.resumes.length === 0) && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setActiveTab('resumes')}
                      className="rounded-2xl border border-white/85 bg-white/75 p-4 text-left shadow-sm backdrop-blur-md transition hover:border-emerald-500"
                    >
                      <p className="text-xs font-semibold text-emerald-700">
                        {workspace.resumes.length > 0
                          ? '1. Resume Added ✓'
                          : '1. Upload or Paste Resume →'}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        Supports PDF upload or plain text so answers use your real projects.
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveTab('voice')}
                      className="rounded-2xl border border-white/85 bg-white/75 p-4 text-left shadow-sm backdrop-blur-md transition hover:border-emerald-500"
                    >
                      <p className="text-xs font-semibold text-emerald-700">
                        {workspace.voiceProfile
                          ? '2. Voice ID Calibrated ✓'
                          : '2. Record Your Voice (6s) →'}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        Recognizes your voice and ignores your own answers automatically.
                      </p>
                    </button>
                  </div>
                )}

                {/* Session Cards */}
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {filteredSessions.map((sess) => {
                    const res = workspace.resumes.find((r) => r.id === sess.resumeId);
                    return (
                      <div
                        key={sess.id}
                        className="flex flex-col justify-between rounded-2xl border border-white/90 bg-white/80 p-5 shadow-[0_8px_28px_rgba(40,20,75,0.06)] backdrop-blur-md transition hover:border-zinc-300"
                      >
                        <div>
                          <div className="flex items-center justify-between text-[11px] font-medium uppercase text-zinc-400">
                            <span>{new Date(sess.createdAt).toLocaleDateString()}</span>
                            <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 text-zinc-600">
                              {sess.sessionType}
                            </span>
                          </div>
                          <h2 className="mt-2 text-base font-bold text-zinc-900">
                            {sess.company}
                          </h2>
                          <p className="text-sm text-zinc-600">{sess.role}</p>
                          <p className="mt-2 line-clamp-2 text-xs text-zinc-500">
                            {sess.jobDescription || 'General technical & behavioral session'}
                          </p>
                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-zinc-200/70 pt-3">
                          <span className="truncate pr-2 text-xs text-zinc-500">
                            {res ? res.name : 'No resume'}
                          </span>
                          <button
                            type="button"
                            onClick={() => launchSession(sess.id)}
                            className="shrink-0 rounded-xl bg-zinc-900 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-600"
                          >
                            Launch →
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  {filteredSessions.length === 0 && (
                    <div className="col-span-full rounded-2xl border border-dashed border-zinc-300/80 bg-white/60 p-12 text-center backdrop-blur-md">
                      <p className="text-sm text-zinc-600">
                        No sessions found. Click <strong>+ Create session</strong> to set up your call.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'resumes' && (
              <div className="mx-auto max-w-3xl space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-2xl font-bold text-zinc-900">Resumes</h1>
                    <p className="text-sm text-zinc-600">
                      Upload a PDF resume or paste your experience & metrics.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={uploadingRes}
                    onClick={() => resumePdfInputRef.current?.click()}
                    className="rounded-xl border border-white/90 bg-white/85 px-4 py-2 text-xs font-semibold text-zinc-800 shadow-xs hover:bg-white"
                  >
                    {uploadingRes ? 'Extracting PDF...' : '+ Upload PDF / TXT'}
                  </button>
                  <input
                    ref={resumePdfInputRef}
                    type="file"
                    accept=".pdf,.txt,.md,application/pdf,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) handleUploadFile(file, 'resume');
                    }}
                  />
                </div>

                <div className="space-y-3 rounded-2xl border border-white/90 bg-white/80 p-5 shadow-sm backdrop-blur-md">
                  <input
                    type="text"
                    value={resName}
                    onChange={(e) => setResName(e.target.value)}
                    placeholder="Resume Name (e.g., Safwan_Khan_Resume)"
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-emerald-500 focus:outline-none"
                  />
                  <textarea
                    rows={7}
                    value={resContent}
                    onChange={(e) => setResContent(e.target.value)}
                    placeholder="Uploaded PDF text appears here, or paste your resume directly..."
                    className="w-full rounded-xl border border-zinc-200 bg-white p-3 text-sm text-zinc-900 focus:border-emerald-500 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={resTerms}
                    onChange={(e) => setResTerms(e.target.value)}
                    placeholder="Key technical terms for voice accuracy (e.g., Kafka, Redis, Kubernetes)"
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveResume}
                    className="rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-600"
                  >
                    Save Resume
                  </button>
                </div>

                <div className="space-y-2.5">
                  {workspace.resumes.map((r) => (
                    <div
                      key={r.id}
                      className="rounded-xl border border-white/90 bg-white/80 p-4 backdrop-blur-md"
                    >
                      <div className="flex items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-zinc-900">{r.name}</h3>
                        <p className="line-clamp-1 text-xs text-zinc-500">{r.content}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          persistWorkspace((p) => ({
                            ...p,
                            resumes: p.resumes.filter((item) => item.id !== r.id),
                          }))
                        }
                        className="text-xs font-medium text-red-600 hover:text-red-700"
                      >
                        Delete
                      </button>
                      </div>
                      <CandidateProfileEditor resume={r} apiKey={workspace.byokKey}
                        onSave={(profile) => persistWorkspace(prev => ({
                          ...prev,
                          resumes: prev.resumes.map(item => item.id === r.id
                            ? { ...item, profile, updatedAt: Date.now() } : item),
                        }))}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'documents' && (
              <div className="mx-auto max-w-3xl space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h1 className="text-2xl font-bold text-zinc-900">
                      Documents & STAR Notes
                    </h1>
                    <p className="text-sm text-zinc-600">
                      Attach company research, system design cheat sheets, or STAR stories.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={uploadingDoc}
                    onClick={() => docPdfInputRef.current?.click()}
                    className="rounded-xl border border-white/90 bg-white/85 px-4 py-2 text-xs font-semibold text-zinc-800 shadow-xs hover:bg-white"
                  >
                    {uploadingDoc ? 'Extracting PDF...' : '+ Upload PDF / TXT'}
                  </button>
                  <input
                    ref={docPdfInputRef}
                    type="file"
                    accept=".pdf,.txt,.md,application/pdf,text/plain"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) handleUploadFile(file, 'document');
                    }}
                  />
                </div>

                <div className="space-y-3 rounded-2xl border border-white/90 bg-white/80 p-5 shadow-sm backdrop-blur-md">
                  <input
                    type="text"
                    value={docName}
                    onChange={(e) => setDocName(e.target.value)}
                    placeholder="Document Title (e.g., Behavioral STAR Stories)"
                    className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-emerald-500 focus:outline-none"
                  />
                  <textarea
                    rows={6}
                    value={docContent}
                    onChange={(e) => setDocContent(e.target.value)}
                    placeholder="Paste extra context, company values, or architecture notes..."
                    className="w-full rounded-xl border border-zinc-200 bg-white p-3 text-sm text-zinc-900 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveDocument}
                    className="rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-600"
                  >
                    Save Document
                  </button>
                </div>

                <div className="space-y-2.5">
                  {workspace.documents.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between rounded-xl border border-white/90 bg-white/80 p-4 backdrop-blur-md"
                    >
                      <div>
                        <h3 className="text-sm font-semibold text-zinc-900">{d.name}</h3>
                        <p className="line-clamp-1 text-xs text-zinc-500">{d.content}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          persistWorkspace((p) => ({
                            ...p,
                            documents: p.documents.filter((item) => item.id !== d.id),
                          }))
                        }
                        className="text-xs font-medium text-red-600 hover:text-red-700"
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'voice' && (
              <div className="mx-auto max-w-2xl space-y-5">
                <div>
                  <h1 className="text-2xl font-bold text-zinc-900">
                    Voice Recognition Setup
                  </h1>
                  <p className="text-sm text-zinc-600">
                    Enroll your voice once so Rocket recognizes you vs. the interviewer.
                  </p>
                </div>

                <div className="space-y-4 rounded-2xl border border-white/90 bg-white/80 p-6 shadow-sm backdrop-blur-md">
                  <div className="rounded-xl border border-zinc-200/80 bg-white/90 p-4 text-sm text-zinc-700">
                    <p className="mb-1 text-xs font-semibold uppercase text-emerald-700">
                      Read aloud for 6 seconds:
                    </p>
                    “Hi, I’m a software engineer experienced in building scalable backend APIs,
                    distributed caching with Redis, and real-time microservices in production.”
                  </div>

                  {enrolling && (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200">
                      <div
                        className="h-full bg-emerald-600 transition-all"
                        style={{ width: `${enrollProgress}%` }}
                      />
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={enrolling}
                      onClick={handleVoiceEnrollment}
                      className="rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-600 disabled:opacity-50"
                    >
                      {enrolling
                        ? `Recording (${enrollProgress}%)...`
                        : workspace.voiceProfile
                        ? 'Re-record My Voice (6s)'
                        : 'Record My Voice (6s)'}
                    </button>

                    {workspace.voiceProfile && (
                      <button
                        type="button"
                        onClick={() =>
                          persistWorkspace((p) => ({ ...p, voiceProfile: null }))
                        }
                        className="rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                      >
                        Clear Voiceprint
                      </button>
                    )}
                  </div>

                  {enrollMsg && (
                    <p className="text-xs font-medium text-emerald-700">{enrollMsg}</p>
                  )}

                  {workspace.voiceProfile && (
                    <div className="border-t border-zinc-200/70 pt-3">
                      <label className="mb-1 block text-xs text-zinc-500">
                        Voice Match Sensitivity: {Math.round(workspace.voiceThreshold * 100)}%
                      </label>
                      <input
                        type="range"
                        min={0.55}
                        max={0.88}
                        step={0.02}
                        value={workspace.voiceThreshold}
                        onChange={(e) =>
                          persistWorkspace((p) => ({
                            ...p,
                            voiceThreshold: Number(e.target.value),
                          }))
                        }
                        className="w-full accent-emerald-600"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Floating Bottom Meniscus Liquid Tab Bar */}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-30 flex justify-center px-4">
        <div className="pointer-events-auto w-full max-w-md">
          <MeniscusTabBar
            items={DASHBOARD_TABS}
            value={activeTab}
            onChange={(id) => setActiveTab(id as DashboardTab)}
            theme="light"
            ariaLabel="Rocket AI sections"
          />
        </div>
      </div>

      {/* EXACT PARAKEET-STYLE 2-STEP CREATE SESSION MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white text-zinc-900 shadow-2xl md:flex-row">
            {/* Left Stepper Sidebar */}
            <div className="flex flex-col justify-between border-b border-zinc-200 bg-zinc-50/70 p-6 md:w-64 md:border-b-0 md:border-r">
              <div>
                <h2 className="text-xl font-bold text-zinc-900">Create session</h2>
                <p className="mt-1 text-xs leading-relaxed text-zinc-500">
                  Enter the details & select what you need for this call.
                </p>

                <div className="mt-7 space-y-1">
                  <button
                    type="button"
                    onClick={() => setModalStep(1)}
                    className="flex items-center gap-3 text-left"
                  >
                    <span
                      className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                        modalStep === 1
                          ? 'bg-emerald-600 text-white'
                          : 'bg-emerald-100 text-emerald-700'
                      }`}
                    >
                      {modalStep > 1 ? '✓' : '1'}
                    </span>
                    <span
                      className={`text-sm font-medium ${
                        modalStep === 1 ? 'text-zinc-900' : 'text-zinc-500'
                      }`}
                    >
                      Details
                    </span>
                  </button>

                  <div className="ml-3.5 h-6 w-px bg-zinc-300" />

                  <button
                    type="button"
                    onClick={() => setModalStep(2)}
                    className="flex items-center gap-3 text-left"
                  >
                    <span
                      className={`flex h-7 w-7 items-center justify-center rounded-full border text-xs font-bold ${
                        modalStep === 2
                          ? 'border-emerald-600 bg-emerald-600 text-white'
                          : 'border-zinc-300 bg-white text-zinc-500'
                      }`}
                    >
                      2
                    </span>
                    <span
                      className={`text-sm font-medium ${
                        modalStep === 2 ? 'text-zinc-900' : 'text-zinc-500'
                      }`}
                    >
                      Preferences
                    </span>
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setShowCreateModal(false);
                  setActiveTab('voice');
                }}
                className="mt-6 hidden items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-medium text-zinc-700 hover:bg-zinc-100 md:flex"
              >
                {workspace.voiceProfile ? '✓ Voice ID Ready' : '🎙️ Setup Voice ID'}
              </button>
            </div>

            {/* Right Step Panel */}
            <div className="flex flex-1 flex-col justify-between overflow-y-auto p-6">
              <div className="flex items-start justify-end">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
                >
                  ✕
                </button>
              </div>

              {modalStep === 1 ? (
                <div className="space-y-4">
                  {/* Segmented Session Type Pills */}
                  <div className="grid grid-cols-3 rounded-xl bg-zinc-100 p-1">
                    {(
                      [
                        ['interview', 'Interview'],
                        ['regular', 'Regular'],
                        ['mock', 'Mock'],
                      ] as const
                    ).map(([typeKey, label]) => (
                      <button
                        key={typeKey}
                        type="button"
                        onClick={() => setFormType(typeKey)}
                        className={`rounded-lg py-1.5 text-xs font-semibold transition ${
                          formType === typeKey
                            ? 'bg-white text-zinc-900 shadow-xs'
                            : 'text-zinc-500 hover:text-zinc-800'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* Paste a Job Link */}
                  <div>
                    <p className="mb-1.5 text-xs text-zinc-500">
                      Have a link to the job post? Import the details automatically.
                    </p>
                    {!showJobLinkInput ? (
                      <button
                        type="button"
                        onClick={() => setShowJobLinkInput(true)}
                        className="w-full rounded-xl border border-zinc-200 bg-white py-2.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50"
                      >
                        ✨ Paste a job link
                      </button>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="flex gap-2">
                          <input
                            type="url"
                            value={jobLinkUrl}
                            onChange={(e) => setJobLinkUrl(e.target.value)}
                            placeholder="https://jobs.lever.co/..."
                            className="flex-1 rounded-xl border border-zinc-200 px-3 py-2 text-xs text-zinc-900 focus:border-emerald-500 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={importingLink}
                            onClick={handleImportJobLink}
                            className="rounded-xl bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50"
                          >
                            {importingLink ? 'Importing...' : 'Import'}
                          </button>
                        </div>
                        {jobLinkError && (
                          <p className="text-[11px] text-red-600">{jobLinkError}</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Company & Role */}
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-800">
                        Company
                      </label>
                      <input
                        type="text"
                        value={formCompany}
                        onChange={(e) => setFormCompany(e.target.value)}
                        placeholder="Enter company name"
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-800">
                        Role
                      </label>
                      <input
                        type="text"
                        value={formRole}
                        onChange={(e) => setFormRole(e.target.value)}
                        placeholder="Software Engineer"
                        className="w-full rounded-xl border border-zinc-200 px-3 py-2 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Job Description */}
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-zinc-800">
                      Job Description
                    </label>
                    <textarea
                      rows={4}
                      value={formJd}
                      onChange={(e) => setFormJd(e.target.value)}
                      placeholder="Enter job description"
                      className="w-full rounded-xl border border-zinc-200 p-3 text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none"
                    />
                  </div>

                  {/* Context: CV/Resume & Documents */}
                  <div>
                    <p className="mb-2 text-xs font-medium text-zinc-400">Context</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zinc-800">
                          CV / Resume
                        </label>
                        <select
                          value={formResumeId}
                          onChange={(e) => setFormResumeId(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-800 focus:border-zinc-900 focus:outline-none"
                        >
                          {workspace.resumes.length === 0 ? (
                            <option value="">No resumes saved</option>
                          ) : (
                            workspace.resumes.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}{r.profile ? ' · Reviewed profile' : ' · Resume text'}
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-xs font-semibold text-zinc-800">
                          Documents
                        </label>
                        <select
                          value={formDocId}
                          onChange={(e) => setFormDocId(e.target.value)}
                          className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-800 focus:border-zinc-900 focus:outline-none"
                        >
                          <option value="">
                            {workspace.documents.length === 0
                              ? 'No documents found'
                              : 'None selected'}
                          </option>
                          {workspace.documents.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Step 2: Preferences & Voice Recognition */}
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-zinc-900">
                          Voice Recognition Filter (Phone Mic)
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          {workspace.voiceProfile
                            ? `Calibrated (~${workspace.voiceProfile.pitchHz}Hz) — ignores your voice.`
                            : 'Record 6 seconds so Rocket only answers the interviewer.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={enrolling}
                        onClick={handleVoiceEnrollment}
                        className="shrink-0 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
                      >
                        {enrolling
                          ? `${enrollProgress}%`
                          : workspace.voiceProfile
                          ? 'Re-record'
                          : 'Record 6s'}
                      </button>
                    </div>
                    {enrollMsg && (
                      <p className="mt-2 text-[11px] font-medium text-emerald-700">
                        {enrollMsg}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-zinc-200 p-3.5">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900">
                        Auto-Answer Questions
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        Streams answers automatically after each interviewer question.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={formAutoAnswer}
                      onChange={(e) => setFormAutoAnswer(e.target.checked)}
                      className="h-4 w-4 accent-emerald-600"
                    />
                  </div>

                  <div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-800">
                        AI Model (Free Tier)
                      </label>
                      <select
                        value={formModel}
                        onChange={(e) =>
                          setFormModel(
                            e.target.value as 'gemini-3.5-flash-lite' | 'gemini-flash-lite-latest' | 'gemini-3.8-flash'
                          )
                        }
                        className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs text-zinc-800"
                      >
                        <option value="gemini-3.5-flash-lite">
                          gemini-3.5-flash-lite (Fast · 15 RPM)
                        </option>
                        <option value="gemini-flash-lite-latest">
                          gemini-flash-lite-latest (Auto Latest Lite)
                        </option>
                        <option value="gemini-3.8-flash">
                          gemini-3.8-flash (Smarter · 5 RPM)
                        </option>
                      </select>
                    </div>

                  </div>
                  <AnswerPreferences value={formPreferences} onChange={setFormPreferences} />
                </div>
              )}

              {/* Modal Footer */}
              <div className="mt-6 flex items-center justify-end gap-2 border-t border-zinc-100 pt-4">
                {modalStep === 1 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowCreateModal(false)}
                      className="rounded-xl bg-zinc-100 px-5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-200"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalStep(2)}
                      className="rounded-xl bg-zinc-900 px-6 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
                    >
                      Next
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setModalStep(1)}
                      className="rounded-xl bg-zinc-100 px-5 py-2 text-xs font-semibold text-zinc-700 hover:bg-zinc-200"
                    >
                      Back
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateSession}
                      className="rounded-xl bg-emerald-600 px-6 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Create & Launch
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
