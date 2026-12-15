import { and, count, eq, sql } from 'drizzle-orm';
import { getDb } from '../../../db';
import { sources, products } from '../../../db/schema';
import { ensureCatalogSource, syncSource, SHARED_CATALOG_OWNER } from '../../../lib/service';
import { env } from 'cloudflare:workers';
import { getChatGPTUser } from '../../chatgpt-auth';
import { sameRequestOrigin } from '../../../lib/request-origin';
import { verifyCatalogJob } from '../../../lib/catalog-job-auth.mjs';
export const dynamic='force-dynamic';
// Sites relies on dispatch's owner-private access policy. Netlify accepts the
// owner session or a purpose-bound catalogue job signature. This writer never
// touches personal shopping lists.
export async function POST(request:Request){
  const job=env.APP_RUNTIME==='netlify'&&await verifyCatalogJob(request,process.env.APP_SESSION_SECRET);
  if(!job && env.APP_RUNTIME==='netlify' && process.env.VERCEL==='1' && (await getChatGPTUser())?.role!=='admin')
    return Response.json({error:'Только для администратора'},{status:403});
  if(env.APP_RUNTIME==='netlify' && !job&&!await getChatGPTUser())return Response.json({error:'Войдите в аккаунт'},{status:401});
  if(!job&&!sameRequestOrigin(request))return Response.json({error:'Запрос отклонён'},{status:403});
  const options = request.headers.get('content-type')?.includes('application/json') ? await request.json().catch(() => null) : null;
  const manual = !!options && typeof options === 'object' && 'mode' in options && options.mode === 'manual';
  const automatic = !manual;
  try{await ensureCatalogSource();const rows=await getDb().select().from(sources).where(and(eq(sources.enabled,1),eq(sources.owner,SHARED_CATALOG_OWNER)));const results=await Promise.all(rows.map(async source=>({sourceId:source.id,...await syncSource(source.id,source.owner,automatic)})));return Response.json({results},{headers:{'Cache-Control':'private, no-store'}});}catch(error){console.error('catalog refresh failed',error);return Response.json({error:'Обновление не выполнено'},{status:500});}
}
export async function GET() {
  if (env.APP_RUNTIME === 'netlify' && !await getChatGPTUser()) return Response.json({ error: 'Войдите в аккаунт' }, { status: 401 });
  const rows = await getDb().select({
    id: sources.id, store: sources.store, city: sources.city, url: sources.url,
    status: sources.status, message: sources.message, lastSuccess: sources.lastSuccess,
    products: count(products.id),
    regionVerifiedProducts: count(sql`case when ${products.regionVerified} = 1 then 1 end`),
  }).from(sources).leftJoin(products, and(eq(products.sourceId, sources.id), eq(products.updatedAt, sources.lastSuccess)))
    .where(eq(sources.owner, SHARED_CATALOG_OWNER)).groupBy(sources.id);
  return Response.json({ sources: rows, products: rows.reduce((total, row) => total + row.products, 0), checkedAt: new Date().toISOString() },
    { headers: { 'Cache-Control': 'private, no-store' } });
}
