export const criteria = ['Relevance', 'Clarity', 'Depth'] as const;
export type Scores = Record<typeof criteria[number], number>;
export type Evaluation = {
  scores: Scores;
  evidence: string;
  observation: string;
  improvement: string;
};
export type Exchange = { question: string; answer: string };
export type Round = Exchange & Evaluation;
export type MockResult = { next: string; feedback?: Evaluation };
export const lengths = [3, 5, 8];

export function averageScores(rounds: Scores[]): Scores {
  const result = {} as Scores;
  for (const key of criteria) {
    result[key] = Math.round(rounds.reduce((sum, scores) => sum + scores[key], 0) * 10 / rounds.length) / 10;
  }
  return result;
}

export function score(scores: Scores) {
  return (criteria.reduce((sum, key) => sum + scores[key], 0) / criteria.length).toFixed(1);
}

function validText(text: unknown, limit: number): text is string {
  return typeof text === 'string' && Boolean(text.trim()) && text.length <= limit;
}

export function validExchanges(value: unknown, count: number): value is Exchange[] {
  return lengths.includes(count) && Array.isArray(value) && value.length <= count &&
    value.every(item => validText(item?.question, 900) && validText(item?.answer, 5000));
}

const normalized = (text: string) => text.trim().replace(/\s+/g, ' ');

export function readMockResult(raw: unknown, rounds: Exchange[], count: number): MockResult | undefined {
  if (!raw || typeof raw !== 'object') return;
  const { next, feedback } = raw as Partial<MockResult>;
  const question = rounds.length === count ? '' : next;
  if (question === undefined || (rounds.length < count && (!validText(question, 900) ||
    !question.trim().endsWith('?') || question.split('?').length !== 2 ||
    rounds.some(item => normalized(item.question).toLowerCase() === normalized(question).toLowerCase())))) return;
  const last = rounds.at(-1);
  if (!last) return { next: question.trim() };
  if (!feedback || !validText(feedback.evidence, 240) || !validText(feedback.observation, 800) ||
      !validText(feedback.improvement, 800) || !normalized(last.answer).includes(normalized(feedback.evidence))) return;
  const scores = {} as Scores;
  for (const key of criteria) {
    const n = feedback.scores?.[key];
    if (!Number.isInteger(n) || n < 1 || n > 5) return;
    scores[key] = n;
  }
  return { next: question.trim(), feedback: { scores, evidence: feedback.evidence,
    observation: feedback.observation, improvement: feedback.improvement } };
}

export function feedbackText(feedback: Evaluation) {
  return [
    criteria.map(key => key + ' ' + feedback.scores[key] + '/5').join(' · '),
    '“' + feedback.evidence + '”', feedback.observation, 'Try next: ' + feedback.improvement,
  ].join('\n');
}
