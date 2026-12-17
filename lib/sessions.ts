import type { CandidateProfile } from './candidate-profile';
import type { ResponseStyle, SpeakingStyle } from './answer-preferences';
export type { ResponseStyle } from './answer-preferences';

export type SessionType = 'interview' | 'regular' | 'mock';

export interface SavedResume {
  id: string;
  name: string;
  content: string;
  extraTerms: string;
  profile?: CandidateProfile;
  updatedAt: number;
}

export interface SavedDocument {
  id: string;
  name: string;
  content: string;
  updatedAt: number;
}

export interface InterviewSession {
  id: string;
  sessionType: SessionType;
  company: string;
  role: string;
  jobDescription: string;
  resumeId: string;
  documentId: string;
  model: 'gemini-3.5-flash-lite' | 'gemini-flash-lite-latest' | 'gemini-3.8-flash';
  responseStyle: ResponseStyle;
  speakingStyle?: SpeakingStyle;
  autoAnswer: boolean;
  createdAt: number;
  status: 'active' | 'past';
}

export function createNewSession(
  input: Omit<InterviewSession, 'id' | 'createdAt' | 'status'>
): InterviewSession {
  return {
    ...input,
    id: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    status: 'active',
  };
}

export function createSavedResume(
  name: string,
  content: string,
  extraTerms = ''
): SavedResume {
  return {
    id: `res_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || 'Primary Resume',
    content: content.trim(),
    extraTerms: extraTerms.trim(),
    updatedAt: Date.now(),
  };
}

export function createSavedDocument(name: string, content: string): SavedDocument {
  return {
    id: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim() || 'Reference Notes',
    content: content.trim(),
    updatedAt: Date.now(),
  };
}

export function isSafePublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
