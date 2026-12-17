export const profileFields = {
  role: 'Role and experience level',
  skills: 'Skills and tools',
  experience: 'Employers, dates and responsibilities',
  projects: 'Projects and contributions',
  results: 'Achievements and metrics',
  education: 'Education and certifications',
  industry: 'Industry experience',
  leadership: 'Leadership examples',
};

export type ProfileField = keyof typeof profileFields;
export type CandidateProfile = Record<ProfileField, string>;
export const profileKeys = Object.keys(profileFields) as ProfileField[];
export const fieldLimit = 1200;

export function readProfile(input: unknown): CandidateProfile | undefined {
  if (!input || typeof input !== 'object') return;
  const profile = {} as CandidateProfile;
  for (const key of profileKeys) {
    const value = (input as Record<string, unknown>)[key];
    if (typeof value !== 'string' || value.length > fieldLimit) return;
    profile[key] = value.trim();
  }
  return Object.values(profile).some(Boolean) ? profile : undefined;
}

// Only exact resume excerpts may enter an AI draft. Users can add their own facts at review.
export function extractDraft(input: unknown, resume: string) {
  if (!input || typeof input !== 'object') return;
  const source = resume.replace(/\s+/g, ' ');
  const draft = {} as CandidateProfile;
  for (const key of profileKeys) {
    const quotes = (input as Record<string, unknown>)[key];
    const accepted = new Set<string>();
    if (Array.isArray(quotes)) {
      for (const quote of quotes) {
        if (typeof quote !== 'string') continue;
        const text = quote.trim().replace(/\s+/g, ' ');
        if (text && source.includes(text) && [...accepted, text].join('\n').length <= fieldLimit) {
          accepted.add(text);
        }
      }
    }
    draft[key] = [...accepted].join('\n');
  }
  return readProfile(draft);
}
