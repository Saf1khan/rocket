export const creditCosts = { answer: 1, coding: 3, mock: 2, live: 3, pdf: 2, profile: 2, job: 1 } as const;
export type Feature = keyof typeof creditCosts;
export type Plan = 'guest' | 'free' | 'pro';
export type Usage = {
  plan: Plan;
  used: number;
  limit: number;
  counts: Partial<Record<Feature, number>>;
  resets: string;
  expires: string | null;
  blocked: 'account' | 'shared' | null;
  storage: 'cloud' | 'instance';
};

export function nextMonth(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}
