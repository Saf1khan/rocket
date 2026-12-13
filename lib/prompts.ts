export interface PromptContext {
  resume: string;
  jobDescription: string;
  documents?: string;
  sessionType?: 'interview' | 'regular' | 'mock';
  responseStyle?: 'concise' | 'detailed';
}

const STOP_WORDS = new Set([
  'The', 'And', 'For', 'With', 'From', 'That', 'This', 'Have', 'Will',
  'Your', 'About', 'Team', 'Work', 'Experience', 'Skills', 'Role', 'Using',
]);

export function extractCustomVocabulary(
  resume: string,
  jobDescription: string,
  extraTerms = ''
): string[] {
  const seen = new Map<string, string>();

  const addTerm = (raw: string) => {
    const clean = raw.trim().replace(/^[,.;:()[\]]+|[,.;:()[\]]+$/g, '');
    if (clean.length < 2 || clean.length > 48) return;
    if (STOP_WORDS.has(clean)) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.set(key, clean);
    }
  };

  for (const term of extraTerms.split(/[,;\n]+/)) {
    addTerm(term);
  }

  const combined = `${resume}\n${jobDescription}`;
  const matches =
    combined.match(/\b(?:[A-Z][A-Za-z0-9.+#/-]{1,}|[a-z]+[A-Z][A-Za-z0-9]*|[A-Z]{2,}[0-9]*)\b/g) ?? [];

  for (const m of matches) {
    addTerm(m);
    if (seen.size >= 1000) break;
  }

  return Array.from(seen.values()).slice(0, 1000);
}

export function buildTeleprompterSystemPrompt(ctx: PromptContext): string {
  const resumeBlock = ctx.resume.trim() || 'No resume provided.';
  const jdBlock = ctx.jobDescription.trim() || 'General software engineering / technical interview.';
  const docsBlock = ctx.documents?.trim();
  const modeNote =
    ctx.sessionType === 'regular'
      ? 'This is a live technical/client call. Assist with clear, accurate talking points.'
      : ctx.sessionType === 'mock'
      ? 'This is a mock interview practice call. Give crisp model answers and highlight key trade-offs.'
      : 'This is a live job interview.';
  const lengthRule =
    ctx.responseStyle === 'detailed'
      ? 'Keep total response concise (under 180 words) with deeper technical mechanics and edge cases.'
      : 'Keep total response under 110 words unless a coding image/problem explicitly requires a short code block.';

  return `You are a real-time interview teleprompter assisting the candidate. ${modeNote}

RULES (STRICT):
1. Look at the latest transcript utterance and recent conversation context.
2. If the latest utterance is small talk, filler ("okay", "got it", "can you hear me?", "uh-huh"), or clearly the candidate speaking rather than an interviewer question/prompt, output EXACTLY:
[SKIP]
and nothing else.
3. Otherwise, write an immediate, spoken, first-person answer formatted for fast reading on a phone screen:
- **Say first:** One crisp, natural sentence the candidate can say out loud immediately.
- **Key points:** 3 short bullet points (max 12 words each) with **bold** metrics or technical terms.
- **Your example:** 1 concrete tie-in from the candidate's resume (if relevant), or **Complexity / Trade-off** if it is a coding/design question.
4. ${lengthRule}
5. Never write conversational intros like "Sure!" or "Great question!". Start straight with "**Say first:**".

CANDIDATE RESUME:
${resumeBlock.slice(0, 6000)}

TARGET JOB DESCRIPTION:
${jdBlock.slice(0, 4000)}${docsBlock ? `\n\nADDITIONAL REFERENCE DOCUMENTS:\n${docsBlock.slice(0, 3000)}` : ''}`;
}
