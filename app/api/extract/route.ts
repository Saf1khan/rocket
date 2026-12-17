import { NextResponse } from 'next/server';
import { reserveGemini } from '@/lib/server-usage';
import { GoogleGenAI } from '@google/genai';

export async function POST(request: Request) {
  try {

    const body = (await request.json()) as {
      base64?: string;
      mimeType?: string;
      fileName?: string;
    };

    if (!body.base64) {
      return NextResponse.json({ error: 'File content missing.' }, { status: 400 });
    }

    const mime = body.mimeType || 'application/pdf';
    if (mime.startsWith('text/') || body.fileName?.match(/\.(txt|md|csv)$/i)) {
      const text = Buffer.from(body.base64, 'base64').toString('utf-8');
      return NextResponse.json({ text });
    }

    const apiKey = await reserveGemini(request, 'pdf');
    if (apiKey instanceof Response) return apiKey;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: 'v1beta' },
    });

    const result = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      config: { maxOutputTokens: 8000 },
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { data: body.base64, mimeType: mime } },
            {
              text: 'Extract all text, skills, work history, metrics, and project details cleanly as plain text/markdown. Preserve every technical keyword and number accurately.',
            },
          ],
        },
      ],
    });

    return NextResponse.json({ text: (result.text ?? '').trim() });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Extraction failed' },
      { status: 500 }
    );
  }
}
