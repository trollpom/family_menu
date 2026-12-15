import { and, eq, inArray, isNull, lt, ne, or, sql, desc } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '../db';
import * as t from '../db/schema';
import { builtinRecipes, catalogRefreshIntervalMs, catalogSyncLeaseMs, type State, type Recipe } from './model';
import { collect, validateSourceUrl, download, robotsAllows, type CollectedProduct } from './collector';
import { catalogLease, saveCatalogBatch } from './catalog-storage';
import { advanceSmartCatalog, type SmartSnapshot } from './smart-catalog';
import { advanceSparSearch, type SparSnapshot } from './spar-search';
import { advanceMagnitCatalog, type MagnitSnapshot } from './magnit-catalog';
import { roleAllows } from './permissions';
import { regionalCatalogs, regionalSource, officialCatalogs, officialSource } from './catalog-prices';
import type { ChatGPTUser } from '../app/chatgpt-auth';
const str=z.string().trim().min(1).max(200),id=z.string().min(1).max(100),cents=z.number().int().min(0).max(100000000);
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v=>!Number.isNaN(Date.parse(v+'T12:00:00Z')));
const itemInput=z.object({name:str,quantity:z.number().min(0.001).max(100000),unit:z.enum(['шт','кг','г','л','мл','уп']),price:cents.nullable().default(null),category:str.default('Продукты'),note:z.string().max(1000).default(''),important:z.number().int().min(0).max(1).default(0),barcode:z.string().regex(/^\d{8,14}$/).nullable().optional(),store:z.string().max(100).nullable().optional(),sourceUrl:z.string().url().max(1500).nullable().optional()});
const now=()=>new Date().toISOString(),uid=()=>crypto.randomUUID();
export const SHARED_CATALOG_OWNER='site-catalog';
export async function ensureCatalogSource(){const db=getDb(),rows=[{id:'vkusvill-makarony',owner:SHARED_CATALOG_OWNER,store:'vkusvill',city:'Регион не подтверждён',url:'https://vkusvill.ru/goods/krupy-makarony-muka/makarony/'},...[...officialCatalogs,...regionalCatalogs].map(s=>({...s,owner:SHARED_CATALOG_OWNER}))],ops:any[]=[];for(let i=0;i<rows.length;i+=10)ops.push(db.insert(t.sources).values(rows.slice(i,i+10)).onConflictDoNothing());ops.push(db.update(t.sources).set({url:'https://www.perekrestok.ru/cat',lastAttempt:null,status:'waiting',message:'Проверяем официальный электронный каталог товаров'}).where(and(eq(t.sources.id,'nn-official-perekrestok'),eq(t.sources.owner,SHARED_CATALOG_OWNER),eq(t.sources.url,'https://www.perekrestok.ru/booklets/niznij-novgorod'))));ops.push(db.update(t.sources).set({url:'https://magnit.ru/categories',lastAttempt:null,status:'waiting',message:'Подключаем полный электронный каталог Магнита, Ленина, 50'}).where(and(eq(t.sources.id,'nn-official-magnit'),eq(t.sources.url,'https://magnit.ru/promo-catalog?shopCode=520011'))));
for(const sourceId of ['nn-official-spar','nn-official-smart'])ops.push(db.update(t.sources).set({lastAttempt:null,status:'waiting',message:'Загружаем расширенный каталог по всем страницам; прежние цены сохранены'}).where(and(eq(t.sources.id,sourceId),eq(t.sources.status,'ok'),sql`${t.sources.message} not like '%Просмотрено:%'`)));
await db.batch(ops as any);}
async function hash(value:string){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(v=>v.toString(16).padStart(2,'0')).join('');}
export class AppError extends Error { constructor(message:string,public status=400){super(message);} }
async function listAccess(listId:string,user:string,mode:'read'|'write'|'buy'|'owner'='write') {
  const db=getDb();const list=(await db.select().from(t.lists).where(eq(t.lists.id,listId)))[0];if(!list)throw new AppError('Список не найден',404);
  let role=list.owner===user?'owner':null;
  if(!role&&list.groupId)role=(await db.select().from(t.members).where(and(eq(t.members.groupId,list.groupId),eq(t.members.userId,user))))[0]?.role;
  if(!role||!roleAllows(role,mode))throw new AppError('Недостаточно прав для этого списка',403);return list;
}
async function groupAccess(groupId:string,user:string,ownerOnly=false) {
  const db=getDb();const group=(await db.select().from(t.groups).where(eq(t.groups.id,groupId)))[0],member=(await db.select().from(t.members).where(and(eq(t.members.groupId,groupId),eq(t.members.userId,user))))[0];
  if(!group||(group.owner!==user&&(!member||ownerOnly)))throw new AppError('Нет доступа к группе',403);return group;
}
export async function getState(user:ChatGPTUser):Promise<State> {
  const db=getDb();await db.insert(t.profiles).values({id:user.userId,name:user.fullName||'Друг',email:user.email,city:'Нижний Новгород',createdAt:now()}).onConflictDoNothing();
  await ensureCatalogSource();
  const memberships=await db.select().from(t.members).where(eq(t.members.userId,user.userId)),groupIds=memberships.map(m=>m.groupId);
  const groupRows=await db.select().from(t.groups).where(groupIds.length?or(eq(t.groups.owner,user.userId),inArray(t.groups.id,groupIds)):eq(t.groups.owner,user.userId)),accessibleGroups=groupRows.map(g=>g.id);
  const listRows=await db.select().from(t.lists).where(accessibleGroups.length?or(eq(t.lists.owner,user.userId),inArray(t.lists.groupId,accessibleGroups)):eq(t.lists.owner,user.userId)).orderBy(desc(t.lists.createdAt)),listIds=listRows.map(l=>l.id);
  const [profile,itemRows,memberRows,sourceRows,productRows,ownRecipes]=await Promise.all([db.select().from(t.profiles).where(eq(t.profiles.id,user.userId)),listIds.length?db.select().from(t.items).where(and(inArray(t.items.listId,listIds),eq(t.items.deleted,0))):Promise.resolve([]),accessibleGroups.length?db.select().from(t.members).where(inArray(t.members.groupId,accessibleGroups)):Promise.resolve([]),db.select().from(t.sources).where(or(eq(t.sources.owner,user.userId),eq(t.sources.owner,SHARED_CATALOG_OWNER))),db.select().from(t.products).where(or(eq(t.products.owner,user.userId),eq(t.products.owner,SHARED_CATALOG_OWNER))),db.select().from(t.recipes).where(eq(t.recipes.owner,user.userId))]);
  const corrections = user.role ? await getDb().all<{id:string;changes:string}>(sql`SELECT id,changes FROM fm_corrections`) : [];
  const edits = new Map(corrections.map(c => [c.id,JSON.parse(c.changes)]));
  const recipes = builtinRecipes.map(recipe => ({...recipe,...edits.get(recipe.id)}));
  return {role:user.role,profile:profile[0],lists:listRows.map(l=>({...l,role:l.owner===user.userId?'owner':memberships.find(m=>m.groupId===l.groupId)?.role})),items:itemRows,groups:groupRows.map(g=>({...g,role:g.owner===user.userId?'owner':memberships.find(m=>m.groupId===g.id)?.role,members:memberRows.filter(m=>m.groupId===g.id)})),sources:sourceRows,products:productRows,recipes:[...recipes,...ownRecipes.map(r=>({...JSON.parse(r.data),id:r.id,own:true}) as Recipe)],syncedAt:now()};
}
type CatalogSnapshot = SparSnapshot | MagnitSnapshot | SmartSnapshot;
const catalogLabels = {
  spar: 'SPAR · поиск по ингредиентам',
  magnit: 'Магнит · каталог, Ленина, 50',
  smart: 'Смарт · каталог, Федосеенко, 44А',
};
const alreadySyncing = { message: 'Каталог уже обновляется или недавно проверен' };

export async function syncSource(sourceId: string, userId: string, automatic = false) {
  const db = getDb();
  const [source] = await db.select().from(t.sources).where(and(
    eq(t.sources.id, sourceId), or(eq(t.sources.owner, userId), eq(t.sources.owner, SHARED_CATALOG_OWNER)),
  ));
  if (!source?.enabled) throw new AppError('Источник не найден', 404);
  const official = officialSource(source.url, source.store);
  const resumable = official && (source.store === 'spar' || source.store === 'magnit' || source.store === 'smart');
  const attempt = now();
  const cooldown = new Date(Date.now() - (automatic ? catalogRefreshIntervalMs : 60000)).toISOString();
  const expiredLease = new Date(Date.now() - catalogSyncLeaseMs).toISOString();
  const [acquired] = await db.update(t.sources).set({
    lastAttempt: attempt, status: 'syncing', message: 'Обновляем каталог…',
  }).where(and(eq(t.sources.id, source.id), eq(t.sources.enabled, 1), or(
    and(eq(t.sources.status, 'syncing'), lt(t.sources.lastAttempt, expiredLease)),
    and(ne(t.sources.status, 'syncing'), or(isNull(t.sources.lastAttempt), lt(t.sources.lastAttempt, cooldown),
      resumable ? eq(t.sources.status, 'continuing') : undefined)),
  ))).returning({ id: t.sources.id });
  if (!acquired) return alreadySyncing;

  let previous: CatalogSnapshot | undefined;
  try {
    let rows: CollectedProduct[];
    let checkpoint = { data: '{}', startedAt: attempt, reset: true };
    let finish = true;
    let message = '';
    if (resumable) {
      const [savedJob] = await db.select().from(t.catalogJobs).where(eq(t.catalogJobs.sourceId, source.id));
      if (savedJob) {
        try { previous = JSON.parse(savedJob.data) ?? undefined; } catch { /* Start a new download. */ }
      }
      const legacyRows = previous?.products ?? [];
      const progress = previous && { ...previous, products: [], hasStagedProducts: previous.hasStagedProducts || legacyRows.length > 0 };
      const request = (url: URL, body?: Record<string, unknown>) => download(url, false, body);
      const result = source.store === 'spar'
        ? await advanceSparSearch(download, robotsAllows, progress as SparSnapshot | undefined)
        : source.store === 'magnit'
          ? await advanceMagnitCatalog(request, robotsAllows, progress as MagnitSnapshot | undefined)
          : await advanceSmartCatalog(request, robotsAllows, progress as SmartSnapshot | undefined, progress ? 2 : 0);
      const snapshot = result.snapshot;
      const resumed = previous?.kind === snapshot.kind && previous.startedAt === snapshot.startedAt;
      rows = resumed ? [...legacyRows, ...snapshot.products] : snapshot.products;
      checkpoint = {
        data: JSON.stringify({ ...snapshot, products: [], failures: 0, hasStagedProducts: !!snapshot.hasStagedProducts || rows.length > 0 }),
        startedAt: snapshot.startedAt,
        reset: !resumed,
      };
      finish = result.done;
      const label = catalogLabels[source.store as keyof typeof catalogLabels];
      message = finish
        ? ` · ${label}. Просмотрено: ${snapshot.scanned}. Запросов: ${snapshot.calls}.`
        : `${label}. Просмотрено: ${snapshot.scanned}. Осталось страниц: ${snapshot.pending.length}. Доступна последняя успешная выгрузка.`;
    } else {
      rows = await collect(source.store, source.url);
      if (!rows.length) throw new Error('В источнике нет подтверждённых цен для продуктов меню.');
    }

    const [saved] = await saveCatalogBatch({
      source: { ...source, city: (official || regionalSource(source.url, source.store))?.city ?? source.city },
      attempt,
      rows: await Promise.all(rows.map(async row => ({ ...row, id: `${source.id}:${await hash(row.url + '|' + row.name)}` }))),
      checkpoint,
      finish,
      message,
    });
    return saved ? { message: saved.message, ...(!finish ? { continuing: true } : {}) } : alreadySyncing;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Не удалось обновить каталог';
    const temporary = error instanceof Error && /Timeout|Abort|timed out|fetch failed|HTTP 50[0234]/i.test(error.name + ' ' + message);
    const failures = (previous?.failures ?? 0) + 1;
    const continuing = !!previous && temporary && failures <= 2;
    const lease = catalogLease(source.id, attempt);
    const failSource = db.update(t.sources).set({
      status: continuing ? 'continuing' : 'error',
      message: (message + (previous ? ' Прогресс загрузки и прежние цены сохранены.' : '')).slice(0, 350),
    }).where(lease);
    if (previous) {
      const failJob = db.update(t.catalogJobs).set({
        data: sql`json_set(${t.catalogJobs.data}, '$.failures', ${failures})`, updatedAt: now(),
      }).where(and(eq(t.catalogJobs.sourceId, source.id), sql`exists (select 1 from ${t.sources} where ${lease})`));
      await db.batch([failJob, failSource]);
    } else await failSource;
    return { message, ...(continuing ? { continuing: true } : {}) };
  }
}
export async function act(user:ChatGPTUser,input:Record<string,unknown>):Promise<Record<string,unknown>> {
  const db=getDb(),userId=user.userId;
  switch(input.action){
    case 'createList':{const v=z.object({name:str,icon:z.string().max(20).default('🛒'),budget:cents.default(0),date:date.nullable().default(null),groupId:id.nullable().default(null)}).parse(input);if(v.groupId){await groupAccess(v.groupId,userId);const m=(await db.select().from(t.members).where(and(eq(t.members.groupId,v.groupId),eq(t.members.userId,userId))))[0];if(m&&!roleAllows(m.role,'write'))throw new AppError('В этой группе нельзя создавать списки',403);}const listId=uid();await db.insert(t.lists).values({id:listId,owner:userId,...v,createdAt:now()});return {id:listId};}
    case 'updateList':{const v=z.object({id,revision:z.number().int(),name:str.optional(),icon:z.string().max(20).optional(),budget:cents.optional(),date:date.nullable().optional(),favorite:z.number().int().min(0).max(1).optional(),archived:z.number().int().min(0).max(1).optional(),groupId:id.nullable().optional()}).parse(input);await listAccess(v.id,userId,v.groupId!==undefined?'owner':'write');if(v.groupId)await groupAccess(v.groupId,userId,true);const {id:listId,revision,...patch}=v;const changed=await db.update(t.lists).set({...patch,revision:sql`${t.lists.revision}+1`}).where(and(eq(t.lists.id,listId),eq(t.lists.revision,revision))).returning();if(!changed.length)throw new AppError('Список изменился на другом устройстве. Обновите и повторите.',409);return {};}
    case 'duplicateList':{const v=z.object({id}).parse(input),list=await listAccess(v.id,userId,'read'),copyId=uid(),old=await db.select().from(t.items).where(and(eq(t.items.listId,v.id),eq(t.items.deleted,0)));const ops:any[]=[db.insert(t.lists).values({id:copyId,owner:userId,name:list.name+' — копия',icon:list.icon,budget:list.budget,createdAt:now()})];old.forEach(i=>ops.push(db.insert(t.items).values({...i,id:uid(),listId:copyId,bought:0,boughtAt:null,revision:0})));await db.batch(ops as any);return {id:copyId};}
    case 'addItems':{const v=z.object({listId:id,items:z.array(itemInput).min(1).max(100)}).parse(input),list=await listAccess(v.listId,userId);if(list.archived)throw new AppError('Сначала восстановите список из архива');const count=(await db.select({n:sql<number>`count(*)`}).from(t.items).where(and(eq(t.items.listId,v.listId),eq(t.items.deleted,0))))[0].n;if(count+v.items.length>500)throw new AppError('В списке может быть до 500 покупок');await db.batch(v.items.map(i=>db.insert(t.items).values({id:uid(),listId:v.listId,...i})) as any);return {};}
    case 'updateItem':{const v=z.object({id,revision:z.number().int(),name:str.optional(),quantity:z.number().min(0.001).max(100000).optional(),unit:z.enum(['шт','кг','г','л','мл','уп']).optional(),price:cents.nullable().optional(),category:str.optional(),note:z.string().max(1000).optional(),bought:z.number().int().min(0).max(1).optional(),important:z.number().int().min(0).max(1).optional(),favorite:z.number().int().min(0).max(1).optional(),deleted:z.number().int().min(0).max(1).optional()}).parse(input),item=(await db.select().from(t.items).where(eq(t.items.id,v.id)))[0];if(!item)throw new AppError('Товар не найден',404);const {id:itemId,revision,...patch}=v;await listAccess(item.listId,userId,Object.keys(patch).length===1&&patch.bought!==undefined?'buy':'write');const changed=await db.update(t.items).set({...patch,...(patch.bought!==undefined?{boughtAt:patch.bought?now():null}:{}),revision:sql`${t.items.revision}+1`}).where(and(eq(t.items.id,itemId),eq(t.items.revision,revision))).returning();if(!changed.length)throw new AppError('Покупка изменена на другом устройстве. Обновите список.',409);return {};}
    case 'createGroup':{const v=z.object({name:str}).parse(input),groupId=uid();await db.batch([db.insert(t.groups).values({id:groupId,owner:userId,name:v.name,createdAt:now()}),db.insert(t.members).values({id:groupId+':'+userId,groupId,userId,name:user.fullName||user.email,role:'owner'})]);return {id:groupId};}
    case 'invite':{const v=z.object({groupId:id,role:z.enum(['editor','shopper','viewer'])}).parse(input);await groupAccess(v.groupId,userId,true);const token=uid()+uid();await db.insert(t.invites).values({hash:await hash(token),groupId:v.groupId,role:v.role,expiresAt:new Date(Date.now()+7*86400000).toISOString()});return {token};}
    case 'join':{const v=z.object({token:z.string().min(60).max(100)}).parse(input),invitation=(await db.select().from(t.invites).where(eq(t.invites.hash,await hash(v.token))))[0];if(!invitation||invitation.revoked||invitation.expiresAt<now())throw new AppError('Приглашение недействительно или истекло');await db.insert(t.members).values({id:invitation.groupId+':'+userId,groupId:invitation.groupId,userId,name:user.fullName||user.email,role:invitation.role}).onConflictDoNothing();return {id:invitation.groupId};}
    case 'revokeInvites':{const v=z.object({groupId:id}).parse(input);await groupAccess(v.groupId,userId,true);await db.update(t.invites).set({revoked:1}).where(eq(t.invites.groupId,v.groupId));return {};}
    case 'removeMember':{const v=z.object({groupId:id,userId:id}).parse(input),group=await groupAccess(v.groupId,userId,true);if(group.owner===v.userId)throw new AppError('Владельца нельзя удалить');await db.delete(t.members).where(and(eq(t.members.groupId,v.groupId),eq(t.members.userId,v.userId)));return {};}
    case 'profile':{const v=z.object({name:str.optional(),city:str.optional(),theme:z.enum(['light','dark','system']).optional(),recipeFavorites:z.array(id).max(500).optional()}).parse(input),{recipeFavorites,...patch}=v;await db.update(t.profiles).set({...patch,...(recipeFavorites?{recipeFavorites:JSON.stringify(recipeFavorites)}:{})}).where(eq(t.profiles.id,userId));return {};}
    case 'createRecipe':{const v=z.object({name:str,subtitle:z.string().max(200).default('Мой любимый рецепт'),emoji:z.string().max(20).default('🍽️'),color:z.string().regex(/^#[0-9a-f]{6}$/i).default('#e5eddd'),time:z.number().int().min(1).max(1440),portions:z.number().int().min(1).max(100),category:str,ingredients:z.array(z.object({name:str,quantity:z.number().min(0.001).max(100000),unit:z.enum(['шт','кг','г','л','мл','уп']),category:str.optional()})).min(1).max(60),steps:z.array(z.string().min(1).max(2000)).min(1).max(40)}).parse(input),recipeId=uid();await db.insert(t.recipes).values({id:recipeId,owner:userId,data:JSON.stringify(v),createdAt:now()});return {id:recipeId};}
    case 'addSource':{const v=z.object({store:str,city:str,url:z.string().max(1500)}).parse(input);validateSourceUrl(v.url,v.store);const count=(await db.select({n:sql<number>`count(*)`}).from(t.sources).where(eq(t.sources.owner,userId)))[0].n;if(count>=20)throw new AppError('Можно подключить до 20 страниц');const sourceId=uid();await db.insert(t.sources).values({id:sourceId,owner:userId,...v});return {id:sourceId};}
    case 'toggleSource':{const v=z.object({id,enabled:z.number().int().min(0).max(1)}).parse(input);await db.update(t.sources).set({enabled:v.enabled}).where(and(eq(t.sources.id,v.id),eq(t.sources.owner,userId)));return {};}
    case 'sync':{const v=z.object({sourceId:id,automatic:z.boolean().default(false)}).parse(input);return await syncSource(v.sourceId,userId,v.automatic);}
    default:throw new AppError('Неизвестное действие');
  }
}
