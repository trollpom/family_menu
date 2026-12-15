import {
  generateRegistrationOptions, generateAuthenticationOptions, verifyRegistrationResponse,
  verifyAuthenticationResponse, type AuthenticationResponseJSON, type RegistrationResponseJSON
} from '@simplewebauthn/server';
import { accountUser, accountsEnabled, bytes64, challengeName, cookie, cookieName,
  days, db, digest, ownerID, randomToken, readHash, sql } from '../../../lib/accounts';
import { sameRequestOrigin } from '../../../lib/request-origin';
import { builtinRecipes } from '../../../lib/model';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
function send(body:unknown, status=200, cookies:string[]=[]) {
  const headers=new Headers({'Cache-Control':'private, no-store'});
  for(const item of cookies) headers.append('Set-Cookie',item);
  return Response.json(body,{status,headers});
}
const fail=(error:string,status=400)=>send({error},status);
const nameSchema=z.string().trim().min(1).max(80);
const clearChallenge=cookie(challengeName,'',0);
const credentials=(id:string)=>sql('SELECT id, credential, public_key, counter FROM fm_accounts WHERE credential=? AND disabled=0',id)
  .first<{id:string;credential:string; public_key:string;counter:number}>();

async function newSession(userID:string,guest:boolean,previous:string,ops:D1PreparedStatement[] = []) {
  const token=randomToken(), now=Date.now();
  await db().batch([...ops,
    sql('DELETE FROM fm_sessions WHERE hash=? OR expires<=?',previous,now),
    sql('INSERT INTO fm_sessions(hash,user_id,guest,expires) VALUES (?,?,?,?)',await digest(token),userID,+guest,now+days*1000)
  ]);
  return send({ok:true},200,[cookie(cookieName,token,days),clearChallenge]);
}

async function admin(input:Record<string,unknown>) {
  if(input.action==='admin.users') {
    const users=await sql(`SELECT a.id,p.name,a.disabled,a.created_at FROM fm_accounts a
      JOIN profiles p ON p.id=a.id WHERE a.role='user' ORDER BY a.created_at DESC`).all();
    return send({users:users.results});
  }
  if(input.action==='admin.access') {
    const {id,disabled}=z.object({id:z.string().uuid(),disabled:z.boolean()}).parse(input);
    const ops=[sql("UPDATE fm_accounts SET disabled=? WHERE id=? AND role='user' RETURNING id",+disabled,id)];
    if(disabled) ops.push(sql("DELETE FROM fm_sessions WHERE user_id=? AND guest=0",id));
    const [updated]=await db().batch(ops);
    return updated.results.length?send({ok:true}):fail('Аккаунт не найден.',404);
  }
  if(input.action==='admin.recipe') {
    const id=z.string().parse(input.id);
    if(!builtinRecipes.some(r=>r.id===id)) return fail('Выберите рецепт из книги.');
    if(input.reset===true) await sql('DELETE FROM fm_corrections WHERE id=?',id).run();
    else {
      const changes=z.object({name:nameSchema,time:z.number().int().min(1).max(1440),
        steps:z.array(z.string().trim().min(1).max(2000)).min(1).max(40)}).parse(input);
      await sql('INSERT INTO fm_corrections(id,changes) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET changes=excluded.changes',
        id,JSON.stringify(changes)).run();
    }
    return send({ok:true});
  }
  return fail('Неизвестная команда.');
}

export async function POST(request:Request) {
  if(!accountsEnabled()) return new Response(null,{status:404});
  const origin=process.env.FAMILY_ORIGIN;
  if(!origin || !request.headers.get('origin') || request.headers.get('origin')!==origin || !sameRequestOrigin(request))
    return fail('Откройте основной адрес «Семейного меню».',403);
  const rpID=new URL(origin).hostname;
  if(!request.headers.get('content-type')?.startsWith('application/json')) return fail('Нужен JSON.',415);
  try {
    const body=await request.text();
    if(body.length>100000) return fail('Запрос слишком большой.',413);
    const input=z.record(z.unknown()).parse(JSON.parse(body));
    const action=z.string().parse(input.action);
    const previous=await readHash(request.headers);
    if(action==='logout') {
      await db().batch([sql('DELETE FROM fm_sessions WHERE hash=?',previous),
        sql('DELETE FROM fm_challenges WHERE hash=?',await readHash(request.headers,challengeName))]);
      return send({ok:true},200,[cookie(cookieName,'',0),clearChallenge]);
    }
    const current=await accountUser(request.headers);
    if(action.startsWith('admin.')) return current?.role==='admin'?await admin(input):fail('Недостаточно прав.',403);
    if(action==='guest') return current?send({ok:true}):await newSession(crypto.randomUUID(),true,previous);
    if(current && current.role!=='guest') return fail('Вы уже вошли. Обновите страницу.',409);

    if(['register','owner','login'].includes(action)) {
      const name=action==='login'?'':nameSchema.parse(input.name);
      const userID=action==='owner'?ownerID:current?.userId||crypto.randomUUID();
      if(action==='owner') {
        const secret=process.env.ADMIN_INVITE;
        if(!secret || secret.length<32 || typeof input.invite!=='string' ||
           await digest(input.invite.trim())!==await digest(secret) ||
           await sql('SELECT 1 FROM fm_accounts WHERE id=?',ownerID).first())
          return fail('Код неверный или уже использован. Если аккаунт активирован, нажмите «Войти».',403);
      }
      const options=action==='login'
        ?await generateAuthenticationOptions({rpID,userVerification:'required',timeout:120000})
        :await generateRegistrationOptions({rpID,rpName:'Семейное меню',
          userID:new TextEncoder().encode(userID),userName:name+' · '+userID.slice(0,6),userDisplayName:name,
          timeout:120000,attestationType:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'}});
      const nonce=randomToken();
      await db().batch([
        sql('DELETE FROM fm_challenges WHERE expires<=? OR hash=?',Date.now(),await readHash(request.headers,challengeName)),
        sql('INSERT INTO fm_challenges VALUES(?,?,?,?,?,?)',await digest(nonce),action,userID,name,options.challenge,Date.now()+180000)
      ]);
      return send({options},200,[cookie(challengeName,nonce,180)]);
    }
    if(action!=='finish') return fail('Неизвестная команда.');
    const challengeHash=await readHash(request.headers,challengeName);
    if(!challengeHash) return fail('Запустите вход заново.');
    const challenge=await sql('DELETE FROM fm_challenges WHERE hash=? AND expires>? RETURNING *',challengeHash,Date.now())
      .first<{user_id:string;purpose:string;challenge:string;name:string}>();
    if(!challenge) return fail('Время подтверждения истекло. Попробуйте ещё раз.');
    const verify={expectedOrigin:origin,expectedRPID:rpID,expectedChallenge:challenge.challenge,requireUserVerification:true};
    const invalid=()=>fail('Не удалось подтвердить ключ. Попробуйте ещё раз.',401);
    if(challenge.purpose==='login') {
      const response=input.response as AuthenticationResponseJSON;
      const record=await credentials(z.string().min(1).max(2048).parse(response?.id));
      if(!record) return invalid();
      const result=await verifyAuthenticationResponse({...verify,response,credential:{
        id:record.credential,publicKey:Uint8Array.from(atob(record.public_key),c=>c.charCodeAt(0)),counter:record.counter
      }}).catch(()=>null);
      if(!result?.verified) return invalid();
      const updated=await sql('UPDATE fm_accounts SET counter=? WHERE id=? AND disabled=0 AND counter=? RETURNING id',
        result.authenticationInfo.newCounter,record.id,record.counter).first();
      if(!updated) return invalid();
      return await newSession(record.id,false,previous);
    }
    const isOwner=challenge.purpose==='owner', id=challenge.user_id;
    if((!isOwner && current && current.userId!==id) || (isOwner!==(id===ownerID))) return invalid();
    const result=await verifyRegistrationResponse({...verify,response:input.response as RegistrationResponseJSON}).catch(()=>null);
    if(!result?.verified || !result.registrationInfo) return invalid();
    const cred=result.registrationInfo.credential;
    const ops=[
      sql('INSERT INTO fm_accounts(id,role,credential,public_key,counter,created_at) VALUES (?,?,?,?,?,?)',
        id,isOwner?'admin':'user',cred.id,bytes64(cred.publicKey),cred.counter,Date.now()),
      sql(`INSERT INTO profiles(id,name,email,city,created_at) VALUES(?,?,'','Нижний Новгород',?)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name`,id,challenge.name,new Date().toISOString()),
      sql('DELETE FROM fm_sessions WHERE user_id=? AND guest=1',id)
    ];
    return await newSession(id,false,previous,ops);
  } catch(e) {
    if(e instanceof z.ZodError || e instanceof SyntaxError) return fail('Проверьте заполненные поля.');
    console.error('Account storage failure',e instanceof Error ? {
      type:e.name, reason:e.message.replace(/[^a-zA-Z0-9 .:;_-]/g,' ').replace(/[a-zA-Z0-9_-]{20,}/g,'…').slice(0,120)
    } : 'unknown');
    return fail('Не удалось сохранить данные. Повторите попытку.',503);
  }
}
