import { cloudClient } from './cloud';

export async function aiFetch(path: '/api/usage' | '/api/answer' | '/api/mock' | '/api/token' |
  '/api/extract' | '/api/parse-job' | '/api/profile', options: RequestInit) {
  const client = cloudClient();
  if (!client) return fetch(path, options);
  const { data, error } = await client.auth.getSession();
  if (error) throw new Error('Please sign in again.');
  const headers = new Headers(options.headers);
  if (data.session) headers.set('Authorization', 'Bearer ' + data.session.access_token);
  return fetch(path, { ...options, headers });
}
