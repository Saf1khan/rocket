import { GoogleGenAI, type Part } from '@google/genai';
import { buildTeleprompterSystemPrompt } from '@/lib/prompts';

const ALLOWED_MODELS = new Set([
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.8-flash',
]);

interface AnswerRequestBody {
  question: string;
  history?: Array<{ text: string }>;
  resume?: string;
  jobDescription?: string;
  documents?: string;
  sessionType?: 'interview' | 'regular' | 'mock';
  responseStyle?: 'concise' | 'detailed';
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
    const headerKey = request.headers.get('x-gemini-key')?.trim();
    const apiKey = process.env.GEMINI_API_KEY?.trim() || headerKey;

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: 'GEMINI_API_KEY is missing.' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const body = (await request.json()) as AnswerRequestBody;
    const question = body.question?.trim() ?? '';

    if (!question && !body.imageBase64) {
      return new Response(
        JSON.stringify({ error: 'Either question text or an image is required.' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const requestedModel = ALLOWED_MODELS.has(body.model ?? '')
      ? (body.model as string)
      : 'gemini-3.5-flash-lite';

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: 'v1beta' },
    });

    const systemInstruction = buildTeleprompterSystemPrompt({
      resume: body.resume ?? '',
      jobDescription: body.jobDescription ?? '',
      documents: body.documents,
      sessionType: body.sessionType,
      responseStyle: body.responseStyle,
    });

    const recentContext = (body.history ?? [])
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

    const promptText = [
      recentContext ? `RECENT TRANSCRIPT CONTEXT:\n${recentContext}` : '',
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
      try {
        streamResult = await ai.models.generateContentStream({
          model: activeModel,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction,
            temperature: 0.3,
            maxOutputTokens: body.responseStyle === 'detailed' ? 700 : 450,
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
