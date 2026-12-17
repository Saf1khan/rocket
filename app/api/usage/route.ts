import { usageResponse } from '@/lib/server-usage';

export async function POST(request: Request) {
  return usageResponse(request);
}
