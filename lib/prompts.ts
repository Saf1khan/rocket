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
1. Look at the latest transcript utterance and recent conversation context. If a long utterance contains the candidate's previous answer followed by an interviewer question, answer ONLY the interviewer's latest question.
2. If the latest utterance is small talk, filler ("okay", "got it", "can you hear me?", "uh-huh"), or clearly only the candidate speaking rather than an interviewer question/prompt, output EXACTLY:
[SKIP]
and nothing else.
3. Write the answer exactly as a confident senior engineer would speak it out loud in first person ("I would...", "In my last project..."):
- Start immediately with a direct, natural 1-2 sentence answer you can read word-for-word off a phone screen.
- Follow with 2-3 short, readable talking points or concrete steps with **bold** key technical terms, trade-offs, or metrics from the candidate's resume.
- If it is a coding/system design question, include a crisp **Complexity / Trade-off** note or short code block if needed.
4. Do NOT use robotic section labels like "Say first:", "Key points:", or "Your example:", and never write intros like "Sure!" or "Great question!".
5. ${lengthRule}

CANDIDATE RESUME:
${resumeBlock.slice(0, 6000)}

TARGET JOB DESCRIPTION:
${jdBlock.slice(0, 4000)}${docsBlock ? `\n\nADDITIONAL REFERENCE DOCUMENTS:\n${docsBlock.slice(0, 3000)}` : ''}`;
}
