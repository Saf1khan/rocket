import type { ConversationContext } from './conversation-memory';

const guidance = {
  Introduction: 'Give a conversational introduction linking current background, one relevant example and the target role. Avoid a chronological resume recital.',
  Behavioral: 'Use a brief STAR story without headings. Give the situation and task in one sentence, emphasize personal actions, then the supported outcome or lesson. If no example is available, clearly frame a hypothetical response.',
  Project: 'Explain the project goal, personal contribution, a decision and its outcome. Distinguish team work from personal ownership. Keep all facts tied to one project.',
  HR: 'Answer candidly and diplomatically. Connect motivation to this role where relevant. Never invent salary, availability, work authorization, preferences or reasons for leaving. Ask for missing specifics or give a neutral way to discuss them.',
  Coding: 'State the approach, then give a compact working solution in the requested language. Respect constraints and cover an edge case. Include time and space complexity when meaningful. For debugging, identify the cause and smallest fix.',
  'System design': 'State key assumptions, sketch the components and data flow, then explain one bottleneck, failure mode or trade-off. Label estimates as assumptions.',
  Technical: 'Lead with a precise explanation, then a small example or trade-off if useful. For comparisons, explain when to choose each option. Avoid unsolicited code.',
  General: 'Answer the actual request directly in the appropriate domain. If the request is ambiguous, ask one focused clarification. Do not force a technical or interview format.',
  Screenshot: 'Use the visible task as primary context. Ignore unrelated prior speech. If unreadable, ask for a clearer image. For code, explain the approach, provide a compact solution and check edge cases. Otherwise answer the visible question directly.',
};

type Kind = keyof typeof guidance;
export type AnswerStrategy = { kind: Kind; followUp: boolean };

const introduction = /\b(?:tell (?:me|us) about yourself|introduce yourself|walk (?:me|us) through your (?:resume|cv|background)|give (?:me|us) a brief introduction)\b/;
const story = /\b(?:a time (?:when |you )|an example of (?:when|how) you|a situation (?:where|when)|biggest (?:mistake|failure)|(?:challeng|difficult).{0,30}(?:faced|overcame))/;
const interpersonal = /\b(?:handle|handled|resolve|resolved|deal with|dealt with).{0,30}(?:conflict|disagreement|pressure|feedback|a failure)\b/;
const explicitCode = /\b(?:write|show|give|provide|fix|debug|complete)\b.{0,45}\b(?:code|function|program|query|sql|algorithm|implementation|method|bug)\b/;
const language = /^(?:(?:can you |please )?(?:do|write|implement|solve|show) (?:it|this|that) )?in (?:java|python|javascript|typescript|c#|c\+\+|rust|golang|go|sql)$/;
const hiring = /\b(?:salary|compensation|notice period|relocate|availability to start|work authorization|hire you|why (?:us|this (?:role|company)|do you want|are you (?:interested|leaving))|your (?:strengths?|weaknesses?|career goals)|yourself in (?:five|5) years|when can you (?:start|join)|questions for (?:me|us))\b/;
const project = /\b(?:your (?:\w+ ){0,3}(?:project|projects|contribution|responsibilities|previous role)|project you|did you (?:build|work on|contribute|use|choose)|your role in)\b/;
const architecture = /\b(?:design|architect|scale|build|implement)\b.{0,70}\b(?:system|service|platform|url shortener|rate limiter|distributed|architecture|pipeline|chat app|scalable|millions|api gateway)\b/;

function classify(text: string): Kind {
  if (introduction.test(text)) return 'Introduction';
  if (story.test(text)) return 'Behavioral';
  if (explicitCode.test(text) || language.test(text)) return 'Coding';
  if (hiring.test(text)) return 'HR';
  if (project.test(text)) return 'Project';
  if (/\b(?:design|build|implement) (?:an? )?(?:lru cache|data structure|stack|queue)\b/.test(text)) return 'Coding';
  if (architecture.test(text) || /\bhow would you (?:design|scale|architect)\b/.test(text)) return 'System design';
  if (interpersonal.test(text)) return 'Behavioral';
  if (/^(?:(?:please|can you|could you) )*(?:implement|solve|code|optimize this code|debug|reverse|sort)\b/.test(text)) return 'Coding';
  if (/^(?:what (?:is|are|does)|how (?:does|do|would)|explain|compare|contrast|define|difference between|describe|can you explain)\b|\b(?:complexity|algorithm|trade-offs?|scalability)\b/.test(text)) return 'Technical';
  return 'General';
}

function normalize(text: string) {
  return text.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[?!.]+$/, '');
}

export function selectStrategy(question: string, context?: ConversationContext, image = false): AnswerStrategy {
  if (image) return { kind: 'Screenshot', followUp: false };
  const text = normalize(question).split(/[?!.]\s+/).at(-1)!.replace(/^(?:and|so|okay|now)[, ]+/, '');
  const kind = classify(text);
  const continuation = /^(?:why|how|what else|then what|another approach|any drawbacks|trade-?offs|(?:time|space) complexity|(?:can you )?(?:explain (?:it|that)|elaborate|give (?:me )?an example)|what about (?:that|it|scaling|security|latency|failures|performance|scalability))$/.test(text);
  if (!continuation) return { kind, followUp: false };
  const recent = Array.isArray(context?.recent) ? context.recent : [];
  for (const turn of [...recent.slice(-8)].reverse()) {
    if (turn?.speaker !== 'INTERVIEWER' || typeof turn.text !== 'string') continue;
    const prior = normalize(turn.text);
    if (prior === text || /^(why|how|okay|thanks|sure|what else)$/.test(prior)) continue;
    return { kind: classify(prior), followUp: true };
  }
  const previous = context?.suggestion?.question;
  return { kind: typeof previous === 'string' ? classify(normalize(previous)) : kind, followUp: true };
}

export function strategyInstruction(strategy: AnswerStrategy, detailed: boolean) {
  if (strategy.followUp) {
    return 'Follow-up (' + strategy.kind + ' context). Address only the new point. Do not repeat the original answer, story or code. ' +
      'If the subject is missing, ask for clarification. Aim for ' + (detailed ? '3–5' : '1–3') + ' sentences.';
  }
  return strategy.kind + ' response. ' + guidance[strategy.kind] +
    (detailed ? ' Include relevant supporting detail.' : ' Keep only the most useful details.');
}
