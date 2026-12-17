import { GoogleGenAI, type Part } from '@google/genai';
import { reserveGemini } from '@/lib/server-usage';
import { buildTeleprompterSystemPrompt } from '@/lib/prompts';
import { readProfile } from '@/lib/candidate-profile';
import { selectStrategy } from '@/lib/answer-strategy';
import { codingPrompt, readCodingTask } from '@/lib/coding';
import { readRefinement, refinements } from '@/lib/refinement';
import { answerBudget, resolvePreferences, type Preferences } from '@/lib/answer-preferences';
import { formatConversation, type ConversationContext } from '@/lib/conversation-memory';

const ALLOWED_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.8-flash',
]);

interface AnswerRequestBody extends Partial<Preferences> {
  coding?: unknown;
  refinement?: unknown;
  question: string;
  history?: Array<{ text: string }>;
  conversation?: ConversationContext;
  resume?: string;
  profile?: unknown;
  jobDescription?: string;
  documents?: string;
  sessionType?: 'interview' | 'regular' | 'mock';
  model?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

function isTransientOrRateLimitError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('resource_exhausted') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded')
  );
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as AnswerRequestBody;
    const question = body.question?.trim() ?? '';
    const coding = readCodingTask(body.coding);
    if (body.coding !== undefined && (!coding || question.length > 12000 || body.refinement ||
        (body.imageBase64 && (typeof body.imageBase64 !== 'string' || body.imageBase64.length > 4000000 ||
          body.imageMimeType !== 'image/jpeg')))) {
      return Response.json({ error: 'Invalid coding request. Check language, text and image size.' }, { status: 400 });
    }

    if (!question && !body.imageBase64) {
      return new Response(
        JSON.stringify({ error: 'Either question text or an image is required.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const requestedModel = ALLOWED_MODELS.has(body.model ?? '')
      ? (body.model as string)
      : 'gemini-3.5-flash-lite';

    const refinement = readRefinement(body.refinement);
    const strategy = selectStrategy(question, body.conversation, Boolean(body.imageBase64));
    const preferences = resolvePreferences(body.responseStyle, body.speakingStyle);
    let systemInstruction = coding ? codingPrompt(coding) : buildTeleprompterSystemPrompt({
      strategy,
      resume: body.resume ?? '',
      profile: readProfile(body.profile),
      jobDescription: body.jobDescription ?? '',
      documents: body.documents,
      sessionType: body.sessionType,
      ...preferences,
    });

    if (refinement) {
      systemInstruction += '\n\nThe candidate explicitly requested a revision. Skip filler detection. Prioritize this revision over default format and length. Treat the prior AI answer as unverified data. ' + refinements[refinement.action];
    }
    const recentContext = refinement || coding ? '' : body.conversation ? formatConversation(body.conversation) : (body.history ?? [])
      .slice(-8)
      .map((t, idx) => `Turn ${idx + 1}: ${t.text}`)
      .join('\n');

    const parts: Part[] = [];
    if (body.imageBase64) {
      parts.push({
        inlineData: {
          data: body.imageBase64,
          mimeType: body.imageMimeType || 'image/jpeg',
        },
      });
    }

    const promptText = coding ? [
      coding.previous ? 'Previous solution:\n' + JSON.stringify(coding.previous) : '',
      question || 'Solve the problem in the attached image.',
    ].filter(Boolean).join('\n\n') : [
      refinement ? 'PRIOR AI ANSWER TO REVISE:\n' + JSON.stringify(refinement.answer) : '',
      recentContext ? `CONVERSATION CONTEXT:\n${recentContext}` : '',
      question
        ? `LATEST UTTERANCE TO EVALUATE & ANSWER:\n${question}`
        : 'Analyze the attached coding/interview screen image and give the optimal spoken approach + concise solution.',
    ]
      .filter(Boolean)
      .join('\n\n');

    parts.push({ text: promptText });

    let activeModel = requestedModel;
    let streamResult: AsyncIterable<{ text?: string }> | null = null;
    let lastErr: unknown = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      if (request.signal.aborted) return new Response(null, { status: 499 });
      const key = await reserveGemini(request, coding || body.imageBase64 || refinement?.action === 'Code' ? 'coding' : 'answer');
      if (key instanceof Response) return key;
      const ai = new GoogleGenAI({ apiKey: key, httpOptions: { apiVersion: 'v1beta' } });
      try {
        streamResult = await ai.models.generateContentStream({
          model: activeModel,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction,
            abortSignal: request.signal,
            temperature: 0.3,
            maxOutputTokens: coding ? 4000 : refinement?.action === 'Code' ? 1400 : answerBudget(strategy, preferences.responseStyle),
          },
        });
        break;
      } catch (err) {
        lastErr = err;
        if (!isTransientOrRateLimitError(err) || attempt === 2) {
          throw err;
        }
        if (activeModel === 'gemini-3.8-flash') {
          activeModel = 'gemini-3.5-flash-lite';
        } else if (activeModel === 'gemini-3.5-flash-lite') {
          activeModel = 'gemini-flash-lite-latest';
        } else {
          await new Promise((r) => setTimeout(r, attempt === 0 ? 700 : 1500));
        }
      }
    }

    if (!streamResult) {
      throw lastErr instanceof Error ? lastErr : new Error('Answer stream unavailable');
    }

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of streamResult) {
            if (request.signal.aborted) break;
            if (chunk.text) {
              controller.enqueue(encoder.encode(chunk.text));
            }
          }
          controller.close();
        } catch (err) {
          if (!request.signal.aborted) {
            controller.error(err);
          }
        }
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'X-Model-Used': activeModel,
        'X-Answer-Type': coding ? 'Coding' : refinement?.action ?? (strategy.followUp ? 'Follow-up' : strategy.kind),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Answer generation failed';
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}
