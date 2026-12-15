import { env } from 'cloudflare:workers';
import type { ChatGPTUser } from '../app/chatgpt-auth';

export const accountsEnabled = () => env.APP_RUNTIME === 'netlify' && process.env.VERCEL === '1';
export const ownerID = 'netlify-owner';
export const cookieName = '__Host-family';
export const challengeName = '__Host-family-challenge';
export const days = 30 * 86400;
export const db = () => env.DB!;
export const sql = (query: string, ...args: (string|number)[]) =>
  args.length ? db().prepare(query).bind(...args) : db().prepare(query);
export function bytes64(value: Uint8Array) {
  return btoa(Array.from(value, b => String.fromCharCode(b)).join(''));
}
export function randomToken() {
  return bytes64(crypto.getRandomValues(new Uint8Array(32))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}
export async function digest(token: string) {
  return bytes64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token))));
}
export function cookie(name: string, value: string, seconds: number) {
  return name+'='+value+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age='+seconds;
}
export async function readHash(headers: Headers, name=cookieName) {
  const token = headers.get('cookie')?.split(';').map(x=>x.trim()).find(x=>x.startsWith(name+'='))?.slice(name.length+1);
  return token && /^[\w-]{43}$/.test(token) ? digest(token) : '';
}

export async function accountUser(headers: Headers): Promise<ChatGPTUser|null> {
  const token = await readHash(headers);
  if (!token) return null;
  const row = await sql(`SELECT s.user_id id, s.guest, a.role, p.name
    FROM fm_sessions s LEFT JOIN fm_accounts a ON a.id=s.user_id
    LEFT JOIN profiles p ON p.id=s.user_id WHERE s.hash=? AND s.expires>?
    AND ((s.guest=1 AND a.id IS NULL AND s.user_id!='netlify-owner') OR (s.guest=0 AND a.disabled=0))`,
    token,Date.now()).first<{id:string; guest:number; role:'admin'|'user'|null; name:string|null}>();
  if(!row) return null;
  const name=row.name || (row.guest?'Гость':'Моя семья');
  return {userId:row.id, displayName:name, fullName:name, email:'', role:row.role ?? 'guest'};
}
