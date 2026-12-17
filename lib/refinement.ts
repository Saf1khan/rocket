export const refinements = {
  Shorter: 'Condense the answer to one or two spoken sentences. Preserve the key point.',
  Explain: 'Explain the same idea in plain language using a concrete analogy if helpful.',
  Example: 'Give one concrete example. Clearly mark hypothetical examples and never invent personal experience.',
  Code: 'Provide a compact working code example with a brief explanation. Respect the requested language.',
  Regenerate: 'Give a fresh answer to the same question with a different explanation. Preserve verified facts.',
};

export type RefinementAction = keyof typeof refinements;
export type Refinement = { action: RefinementAction; answer: string };

export function readRefinement(value: unknown): Refinement | undefined {
  if (!value || typeof value !== 'object') return;
  const { action, answer } = value as Partial<Refinement>;
  if (typeof action !== 'string' || !Object.hasOwn(refinements, action) ||
      typeof answer !== 'string' || !answer.trim()) return;
  return { action, answer: answer.slice(0, 8000) };
}
