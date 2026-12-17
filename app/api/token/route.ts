import { NextResponse } from 'next/server';
import { reserveGemini } from '@/lib/server-usage';
import { GoogleGenAI } from '@google/genai';

export async function POST(request: Request) {
  try {
    const apiKey = await reserveGemini(request, 'live');
    if (apiKey instanceof Response) return apiKey;

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: 'v1beta' },
    });

    const now = Date.now();
    const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
    const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();

    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime,
        httpOptions: { apiVersion: 'v1beta' },
      },
    });

    if (!token?.name) {
      return NextResponse.json(
        { error: 'Failed to mint ephemeral token.' },
        { status: 502 }
      );
    }

    return NextResponse.json({
      token: token.name,
      expiresAt: expireTime,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Token creation failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
