import { NextResponse } from 'next/server';
import { reserveGemini } from '@/lib/server-usage';
import { GoogleGenAI } from '@google/genai';
import { isSafePublicHttpUrl } from '@/lib/sessions';

export async function POST(request: Request) {
  try {

    const { url } = (await request.json()) as { url?: string };
    if (!url || !isSafePublicHttpUrl(url)) {
      return NextResponse.json({ error: 'Enter a valid public https:// job URL.' }, { status: 400 });
    }

    const pageRes = await fetch(url, {
      signal: AbortSignal.timeout(6000),
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    if (!pageRes.ok) {
      return NextResponse.json(
        { error: `Could not fetch job link (HTTP ${pageRes.status}). Paste description manually.` },
        { status: 422 }
      );
    }

    const html = await pageRes.text();
    const stripped = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .slice(0, 14000);

    const apiKey = await reserveGemini(request, 'job');
    if (apiKey instanceof Response) return apiKey;
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: 'v1beta' },
    });

    const result = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Extract JSON from this job posting text with exact keys {"company": string, "role": string, "jobDescription": string}. Keep jobDescription concise (key responsibilities + required tech stack).\n\nTEXT:\n${stripped}`,
            },
          ],
        },
      ],
      config: { responseMimeType: 'application/json', maxOutputTokens: 3000 },
    });

    const parsed = JSON.parse(result.text || '{}') as {
      company?: string;
      role?: string;
      jobDescription?: string;
    };

    return NextResponse.json({
      company: parsed.company || '',
      role: parsed.role || '',
      jobDescription: parsed.jobDescription || '',
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to import job link' },
      { status: 500 }
    );
  }
}
