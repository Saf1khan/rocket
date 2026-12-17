'use client';
import { aiFetch } from '@/lib/ai-fetch';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CodingRequest } from '@/lib/coding';
import type { User } from '@supabase/supabase-js';
import { cloudClient } from '@/lib/cloud';
import { Account } from '@/components/account';
import { UsagePanel } from '@/components/usage-panel';
import { SessionHistory } from '@/components/session-history';
import { MockInterview } from '@/components/mock-interview';
import { historyStore, SessionRecorder, type SessionReview } from '@/lib/session-history';
import { useWorkspace } from '@/components/use-workspace';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { candidateChannel, connectChannel, requestAudio } from '@/lib/audio-channel';
import { AnswerScheduler } from '@/lib/answer-scheduler';
import { InterviewerChannel, micSpeaker } from '@/lib/interviewer-channel';
import { ConversationMemory } from '@/lib/conversation-memory';
import { CandidateProfileEditor } from '@/components/candidate-profile-editor';
import { AnswerPreferences } from '@/components/answer-preferences';
import { resolvePreferences, type Preferences } from '@/lib/answer-preferences';
import { InterviewStudio, type QaCard } from '@/components/interview-studio';
import type { Refinement } from '@/lib/refinement';
import { answerMaterials, extractCustomVocabulary } from '@/lib/prompts';
import {
  INITIAL_TRANSCRIPT_STATE,
  liveDraft,
  QuestionDetector,
  schedulePreview,
  isSelfEchoOfAnswer,
  type TranscriptState,
  type LiveTranscriptEvent,
} from '@/lib/question-gate';
import { GeminiLiveTranscriber } from '@/lib/live-transcribe';
import {
  enrollmentFrames, voicePrompts,
  classifySpeakerChunk,
} from '@/lib/voiceprint';
import { recordVoice } from '@/lib/voice-enrollment';
import {
  createNewSession,
  createSavedDocument,
  createSavedResume,
  type InterviewSession,
  type SessionType,
} from '@/lib/sessions';
import {
  MeniscusTabBar,
  type MeniscusTabItem,
} from '@/components/ui/meniscus-liquid-tab-bar';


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
  const [user, setUser] = useState<User | null>();
  useEffect(() => {
    const client = cloudClient();
    if (!client) {
      queueMicrotask(() => setUser(null));
      return;
    }
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);
  if (user === undefined) return <p role="status" className="p-6">Opening Rocket…</p>;
  return <WorkspaceApp key={user?.id ?? 'guest'} user={user} />;
}

function WorkspaceApp({ user }: { user: User | null }) {
  const reducedMotion = useReducedMotion();

  const { workspace, persistWorkspace, status: syncStatus, warning, refresh, copyGuest } = useWorkspace(user?.id);
  const [activeTab, setActiveTab] = useState<DashboardTab>('sessions');
  const [typeFilter, setTypeFilter] = useState<'all' | SessionType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'past'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const recorder = useRef<SessionRecorder | null>(null);
  const historyOwner = user?.id ?? 'guest';
  const [saveText, setSaveText] = useState(false);
  const [freePractice, setFreePractice] = useState(false);
  const [history, setHistory] = useState<SessionReview | 'list' | null>(null);
  const [historyError, setHistoryError] = useState('');
  const [finishing, setFinishing] = useState(false);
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
  const recording = useRef<AbortController | null>(null);
  useEffect(() => () => recording.current?.abort(), [activeTab, showCreateModal, activeSessionId]);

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

  const workspaceRef = useRef(workspace);
  const pausedRef = useRef(paused);
  const transcriptRef = useRef(transcript);
  const activeSessionRef = useRef<InterviewSession | undefined>(undefined);
  const speakerVotesRef = useRef<Array<'ME' | 'INTERVIEWER'>>([]);
  const displayedAnswer = useRef('');
  const rememberDisplayed = useCallback((answer: string) => { displayedAnswer.current = answer; }, []);
  const [interviewer] = useState(() => new InterviewerChannel());
  const qaCardsRef = useRef<QaCard[]>([]);
  const [tabLevel, setTabLevel] = useState(0);
  const [micNote, setMicNote] = useState('');
  const candidateRef = useRef<GeminiLiveTranscriber | null>(null);
  const captureId = useRef(0);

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
  }, [qaCards]);

  const transcriberRef = useRef<GeminiLiveTranscriber | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamsRef = useRef<MediaStream[]>([]);
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const visibilityHandlerRef = useRef<(() => void) | null>(null);
  const [scheduler] = useState(() => new AnswerScheduler());
  const [memory] = useState(() => new ConversationMemory());
  const [detector] = useState(() => new QuestionDetector());
  const cancelPreview = useRef<(() => void) | null>(null);
  const lastSpeech = useRef(-Infinity);
  const resumePdfInputRef = useRef<HTMLInputElement | null>(null);
  const docPdfInputRef = useRef<HTMLInputElement | null>(null);


  const triggerAnswer = useCallback(
    async (
      questionText: string,
      opts?: { force?: boolean; coding?: CodingRequest; refinement?: Refinement }
    ) => {
      const cleanQ = questionText.trim();
      const coding = opts?.coding;
      if (!cleanQ && !coding?.imageBase64) return;
      if (!opts?.force && pausedRef.current) return;
      const exchange = coding || opts?.refinement ? undefined : memory.capture(cleanQ);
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
          question: cleanQ || 'Screenshot problem',
          language: coding?.language,
          answer: '',
          modelUsed: sess?.model || 'gemini-3.5-flash-lite',
          timestamp: Date.now(),
        });
        setAnswerMeta('Generating...');

        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (ws.byokKey.trim()) headers['x-gemini-key'] = ws.byokKey.trim();

        try {
          const res = await aiFetch('/api/answer', {
            method: 'POST',
            headers,
            signal,
            body: JSON.stringify(coding ? {
              question: cleanQ,
              coding: { language: coding.language, previous: coding.previous },
              imageBase64: coding.imageBase64,
              imageMimeType: coding.imageBase64 ? 'image/jpeg' : undefined,
              model: sess?.model,
            } : {
              question: cleanQ,
              refinement: opts?.refinement,
              conversation: exchange?.context(),
              ...answerMaterials({
                resume: resume?.content || '',
                profile: resume?.profile,
                documents: doc?.content,
                jobDescription: sess?.jobDescription || '',
              }),
              sessionType: sess?.sessionType || 'interview',
              ...resolvePreferences(sess?.responseStyle, sess?.speakingStyle),
              model: sess?.model || 'gemini-3.5-flash-lite',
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
                question: cleanQ || 'Screenshot problem',
                language: coding?.language,
                answer: accumulated,
                answerType,
                modelUsed,
                timestamp: Date.now(),
              });
            }
          }

          const finalTrimmed = accumulated.trim();
          if (finalTrimmed && !finalTrimmed.startsWith('[SKIP]')) {
            if (!opts?.refinement) exchange?.answered(finalTrimmed);
            const doneCard: QaCard = {
              id: cardId,
              question: cleanQ || 'Screenshot problem',
              language: coding?.language,
              answer: finalTrimmed,
              answerType,
              modelUsed,
              timestamp: Date.now(),
            };
            setStreamingCard(null);
            recorder.current?.recordAnswer(doneCard);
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
    if (!captureTabAudio && isSelfEchoOfAnswer(question, displayedAnswer.current)) {
      setAnswerMeta('Reading aloud — skipped');
      return;
    }
    triggerAnswer(question);
  }, [captureTabAudio, detector, scheduler, triggerAnswer]);

  const liveText = liveDraft(transcript);
  useEffect(() => {
    cancelPreview.current?.();
    const sess = activeSessionRef.current;
    if (!sess?.autoAnswer || paused || status !== 'listening') return;

    if (!liveText) return;
    const turn = scheduler.turn;

    const preview = detector.detect(liveText, false);
    if (!preview.question && !preview.interrupt) return;

    cancelPreview.current = schedulePreview(preview.question || liveText, () => lastSpeech.current, () => {
      const latest = transcriptRef.current;
      if (scheduler.turn !== turn || liveDraft(latest) !== liveText) return;
      if (micSpeaker(speakerVotesRef.current) !== 'INTERVIEWER' && workspaceRef.current.voiceProfile && !captureTabAudio) {
        setAnswerMeta('Your voice detected — skipped');
        return;
      }
      considerQuestion(liveText, false);
    });

    return cancelPreview.current;
  }, [detector, scheduler, liveText, paused, status, captureTabAudio, considerQuestion]);

  const stopSession = useCallback(() => {
    recorder.current?.listening(false);
    cancelPreview.current?.();
    lastSpeech.current = -Infinity;
    scheduler.stop();
    detector.reset();
    setStreamingCard(null);
    setPaused(false);
    setAnswerMeta('');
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

  const startLiveSession = async (dictate?: (event: LiveTranscriptEvent) => void) => {
    const useTab = captureTabAudio && !dictate;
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
      interviewer.reset();

      let tabStream: MediaStream | null = null;
      if (useTab) {
        tabStream = await requestAudio('tab');
        if (!keep(tabStream)) return;
        const track = tabStream.getAudioTracks()[0];
        track.onended = () => fail('Tab audio ended. Restart listening to share the meeting tab again.');
      }

      const micStream = await requestAudio('mic');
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
        if (!useTab) return fail('Microphone disconnected. Reconnect and start listening again.');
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
            recorder.current?.listening(nextStatus === 'listening');
            if (nextStatus === 'error') return fail(detail || 'Transcription stopped. Restart listening.');
            setStatus(nextStatus);
            if (nextStatus === 'listening') {
              setStatusNote(detail || '');
            } else if (nextStatus === 'reconnecting') {
              cancelPreview.current?.();
              lastSpeech.current = -Infinity;
              transcriptRef.current = { ...transcriptRef.current, activeTurnText: '', interimText: '' };
              setTranscript(transcriptRef.current);
              speakerVotesRef.current = [];
              interviewer.reset();
              if (detail) setStatusNote(detail);
            } else if (detail !== undefined) {
              setStatusNote(detail);
            }
          },
          onTranscript: (evt) => {
            if (!current() || transcriberRef.current !== transcriber) return;
            if (dictate) return dictate(evt);
            const { visible, turn, reading } = interviewer.update(transcriptRef.current, evt, useTab ? undefined : {
              paused: pausedRef.current,
              votes: speakerVotesRef.current,
              enrolled: Boolean(workspaceRef.current.voiceProfile),
              answers: [displayedAnswer.current, qaCardsRef.current[0]?.answer || ''],
            });
            transcriptRef.current = visible;
            setTranscript(visible);

            if (evt.turnComplete) {
              cancelPreview.current?.();
              if (turn && turn.speaker !== 'UNKNOWN') {
                if (!reading) memory.record(turn);
                recorder.current?.recordTurn(turn);
              }
              if (
                turn?.speaker === 'INTERVIEWER' &&
                sess?.autoAnswer &&
                !pausedRef.current
              ) {
                considerQuestion(turn.text, true);
              } else {
                detector.reset();
              }
              scheduler.turn++;
              speakerVotesRef.current = [];
            }
          },
        },
        ws.byokKey,
        useTab ? 'tab' : 'mic'
      );

      transcriberRef.current = transcriber;

      connectChannel(audioCtx, tabStream ?? micStream, tabStream ? setTabLevel : setMicLevel, pcm => {
        if (current()) transcriber.sendPcmChunk(pcm);
      }, (time, pcm) => {
        if (!current()) return;
        lastSpeech.current = time;
        if (tabStream || dictate || !workspaceRef.current.voiceProfile) return;
        const pcmInt16 = new Int16Array(pcm);
        const cls = classifySpeakerChunk(
          pcmInt16,
          workspaceRef.current.voiceProfile,
          workspaceRef.current.voiceThreshold
        );
        if (cls.isSpeech && cls.speaker !== 'UNKNOWN') {
          speakerVotesRef.current = [
            ...speakerVotesRef.current.slice(-18),
            cls.speaker,
          ];
          setDetectedSpeaker(micSpeaker(speakerVotesRef.current));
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
            if (turn) {
              if (!isSelfEchoOfAnswer(turn.text, displayedAnswer.current)) memory.record(turn);
              recorder.current?.recordTurn(turn);
            }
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

  useEffect(() => {
    if (activeSessionId && !activeSession) {
      queueMicrotask(() => {
        stopSession();
        memory.reset();
        setActiveSessionId(null);
      });
    }
  }, [activeSessionId, activeSession, memory, stopSession]);

  const handleVoiceEnrollment = async () => {
    if (recording.current) {
      recording.current.abort();
      return;
    }
    const controller = new AbortController();
    recording.current = controller;
    setEnrolling(true);
    setEnrollProgress(0);
    setEnrollMsg('Waiting for microphone access…');
    try {
      const profile = await recordVoice(controller.signal, frames => {
        setEnrollProgress(Math.round(frames * 100 / enrollmentFrames));
        if (frames % 100 === 0 && frames < enrollmentFrames) {
          setEnrollMsg(`Part ${frames / 100 + 1} of 3 · ${voicePrompts[frames / 100]}`);
        }
      });
      controller.signal.throwIfAborted();
      persistWorkspace(prev => ({ ...prev, voiceProfile: profile }));
      setEnrollMsg('Voice ID ready. Three samples analyzed on this device.');
    } catch (err) {
      setEnrollMsg(controller.signal.aborted ? 'Recording cancelled.' : err instanceof Error ? err.message : 'Mic enrollment failed');
    } finally {
      recording.current = null;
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

      const res = await aiFetch('/api/parse-job', {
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

      const res = await aiFetch('/api/extract', {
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
    setSaveText(false);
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
    launchSession(newSess.id, saveText);
  };

  function launchSession(id: string, retain = false) {
    setFreePractice(false);
    recorder.current = new SessionRecorder();
    recorder.current.setRetention(retain);
    setSaveText(retain);
    setHistoryError('');
    memory.reset();
    setStatusNote('');
    setStatus('idle');
    qaCardsRef.current = [];
    displayedAnswer.current = '';
    setQaCards([]);
    setAnswerMeta('');
    setPaused(false);
    transcriptRef.current = INITIAL_TRANSCRIPT_STATE;
    setTranscript(INITIAL_TRANSCRIPT_STATE);
    setActiveSessionId(id);
  }

  async function finishSession(session: InterviewSession) {
    if (!recorder.current) return;
    stopSession();
    const review = recorder.current.finish(session);
    recorder.current = null;
    memory.reset();
    qaCardsRef.current = [];
    setQaCards([]);
    transcriptRef.current = INITIAL_TRANSCRIPT_STATE;
    setTranscript(INITIAL_TRANSCRIPT_STATE);
    if (review) {
      setFinishing(true);
      try {
        await historyStore.save(historyOwner, review);
      } catch {
        setHistoryError('This review could not be saved. Export it before closing.');
      } finally {
        setFinishing(false);
      }
      persistWorkspace(prev => ({
        ...prev,
        sessions: prev.sessions.map(s => s.id === session.id ? { ...s, status: 'past' } : s),
      }));
      setHistory(review);
      setStatusFilter('all');
    }
    setActiveSessionId(null);
  }


  const account = <Account user={user} workspace={workspace} status={syncStatus}
    onImport={copyGuest} onRefresh={refresh} />;
  if (syncStatus === 'loading') return <p role="status" className="p-6">Opening workspace…</p>;
  if (syncStatus === 'unavailable') return (
    <main className="mx-auto max-w-lg space-y-4 p-8">
      <h1 className="text-xl font-semibold">Couldn’t load your workspace</h1>
      <p>Check your connection and database setup. No cloud data was replaced.</p>
      <button className="mr-3 rounded-lg border p-2" onClick={() => refresh()}>Retry</button>
      {account}
    </main>
  );
  if (finishing) return <p role="status" className="p-6">Saving local review…</p>;
  if (activeSession?.sessionType === 'mock' && !freePractice) {
    return <MockInterview key={activeSession.id} session={activeSession}
      resume={workspace.resumes.find(r => r.id === activeSession.resumeId)}
      apiKey={workspace.byokKey} status={status} level={micLevel} note={statusNote}
      onStartMic={startLiveSession} onStopMic={stopSession}
      onRound={round => recorder.current?.recordRound(round)}
      onExit={() => finishSession(activeSession)} onStudio={() => setFreePractice(true)}
      saveText={saveText} onRetention={enabled => {
        recorder.current?.setRetention(enabled);
        setSaveText(enabled);
      }} />;
  }
  if (activeSession) {
    const lastQuestion = liveText ||
      transcript.committedTurns.slice().reverse().find(t => t.speaker !== 'ME')?.text || '';
    return (
      <InterviewStudio
        key={activeSession.id}
        session={activeSession}
        apiKey={workspace.byokKey}
        resumeName={workspace.resumes.find(r => r.id === activeSession.resumeId)?.name}
        status={status}
        note={statusNote}
        micNote={micNote}
        paused={paused}
        tabAudio={captureTabAudio}
        voiceId={Boolean(workspace.voiceProfile)}
        speaker={detectedSpeaker}
        micLevel={micLevel}
        tabLevel={tabLevel}
        transcript={transcript}
        cards={qaCards}
        onDisplayedAnswer={rememberDisplayed}
        streaming={streamingCard}
        meta={answerMeta}
        lastQuestion={lastQuestion}
        onTabAudio={setCaptureTabAudio}
        onListen={() => startLiveSession()}
        onStop={stopSession}
        onPause={() => {
          pausedRef.current = !pausedRef.current;
          setPaused(pausedRef.current);
          if (pausedRef.current && !captureTabAudio) {
            cancelPreview.current?.();
            if (liveDraft(transcriptRef.current)) {
              const { visible } = interviewer.update(transcriptRef.current, {}, {
                paused: true, enrolled: false, votes: [], answers: [],
              });
              transcriptRef.current = visible;
              setTranscript(visible);
            }
          }
        }}
        onExit={() => finishSession(activeSession)}
        saveText={saveText}
        onRetention={enabled => {
          recorder.current?.setRetention(enabled);
          setSaveText(enabled);
        }}
        onAnswer={question => triggerAnswer(question, { force: true })}
        onRefine={(card, action) => triggerAnswer(card.question, {
          force: true, refinement: { action, answer: card.answer },
        })}
        onSolve={coding => triggerAnswer(coding.question, { force: true, coding })}
        onPreferences={next => persistWorkspace(prev => ({
          ...prev,
          sessions: prev.sessions.map(session => session.id === activeSession.id
            ? { ...session, ...next } : session),
        }))}
      />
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
      {history && <SessionHistory owner={historyOwner} initial={history === 'list' ? undefined : history}
        warning={historyError} onClose={() => { setHistory(null); setHistoryError(''); }} />}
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
            {account}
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

            <UsagePanel personal={Boolean(workspace.byokKey.trim())} />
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

        {(warning || syncStatus === 'offline' || syncStatus === 'conflict') && (
          <p role="alert" className="bg-amber-100 px-4 py-2 text-center text-xs text-amber-900">
            {warning || 'Changes may be unsaved. Open your account to review sync before leaving.'}
          </p>
        )}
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

                  <button type="button" onClick={() => setHistory('list')}
                    className="rounded-xl border border-zinc-200 bg-white px-4 py-2 text-sm font-semibold">
                    Session history
                  </button>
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
                          : '2. Record Your Voice (30s) →'}
                      </p>
                      <p className="mt-1 text-xs text-zinc-600">
                        Helps keep your speech out of live interviewer captions and automatic answers.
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
                            {sess.status === 'past' ? 'Practice again →' : 'Launch →'}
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
                    Record your voice on the device you use for interviews. Voice ID helps filter your speech from live captions and auto-answer.
                  </p>
                </div>

                <div className="space-y-4 rounded-2xl border border-white/90 bg-white/80 p-6 shadow-sm backdrop-blur-md">
                  <div className="rounded-xl border border-zinc-200/80 bg-white/90 p-4 text-sm text-zinc-700">
                    <p className="mb-1 text-xs font-semibold uppercase text-emerald-700">
                      30 seconds · Three 10-second parts
                    </p>
                    {enrolling ? <span role="status">{enrollMsg}</span> : <>
                      Start with a natural introduction, then read two short passages at different volumes.
                      Only voice measurements are saved on this device. The recording is discarded.
                      {workspace.voiceProfile && !workspace.voiceProfile.samples && ' Your earlier profile still works. Record again to upgrade.'}
                    </>}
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
                      onClick={handleVoiceEnrollment}
                      className="rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-600 disabled:opacity-50"
                    >
                      {enrolling
                        ? `Cancel · ${enrollProgress}%`
                        : workspace.voiceProfile
                        ? 'Re-record My Voice (30s)'
                        : 'Record My Voice (30s)'}
                    </button>

                    {workspace.voiceProfile && !enrolling && (
                      <button
                        type="button"
                        onClick={() => {
                          persistWorkspace((p) => ({ ...p, voiceProfile: null }));
                          setEnrollMsg('');
                        }}
                        className="rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50"
                      >
                        Clear Voiceprint
                      </button>
                    )}
                  </div>

                  {!enrolling && enrollMsg && (
                    <p role="status" className="text-sm font-medium text-zinc-700">{enrollMsg}</p>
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
                  {formType === 'mock' ? (
                    <p className="rounded-xl bg-violet-50 p-4 text-sm text-violet-900">
                      An AI interviewer will ask one question at a time and coach you on relevance, clarity and depth. Type or dictate your answers.
                    </p>
                  ) : <>
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-zinc-900">
                          Voice Recognition Filter (Phone Mic)
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          {workspace.voiceProfile
                            ? `Calibrated (~${workspace.voiceProfile.pitchHz}Hz). Voice filtering is active.`
                            : 'Record 30 seconds to help filter your voice. Only voice measurements are saved on this device.'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleVoiceEnrollment}
                        className="shrink-0 rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-600 disabled:opacity-50"
                      >
                        {enrolling
                          ? `Cancel · ${enrollProgress}%`
                          : workspace.voiceProfile
                          ? 'Re-record 30s'
                          : 'Record 30s'}
                      </button>
                    </div>
                    {enrollMsg && (
                      <p role="status" className="mt-2 text-sm font-medium text-zinc-700">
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
                  </>}

                  <label className="flex items-center justify-between gap-3 rounded-xl border border-zinc-200 p-3.5">
                    <span className="text-xs font-semibold text-zinc-900">Save transcript and AI answers
                      <span className="mt-1 block text-[11px] font-normal text-zinc-500">
                        This run only, in this browser. Enable with permission from everyone. Off saves only a summary when you leave the studio.
                      </span>
                    </span>
                    <input type="checkbox" checked={saveText} onChange={e => setSaveText(e.target.checked)}
                      className="h-4 w-4 shrink-0 accent-emerald-600" />
                  </label>

                  <div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-zinc-800">
                        AI Model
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
                          gemini-3.5-flash-lite
                        </option>
                        <option value="gemini-flash-lite-latest">
                          gemini-flash-lite-latest (Auto Latest Lite)
                        </option>
                        <option value="gemini-3.8-flash">
                          gemini-3.8-flash
                        </option>
                      </select>
                    </div>

                  </div>
                  {formType !== 'mock' && <AnswerPreferences value={formPreferences} onChange={setFormPreferences} />}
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
