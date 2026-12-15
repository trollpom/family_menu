'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { Fingerprint, ShieldCheck, UserRound, LogOut } from 'lucide-react';
import type { State } from '../lib/model';

async function request(action:string,data:Record<string,unknown>={}) {
  const response=await fetch('/api/accounts',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action,...data}),cache:'no-store'});
  type Options = Parameters<typeof startAuthentication>[0]['optionsJSON'] & Parameters<typeof startRegistration>[0]['optionsJSON'];
  const result=await response.json().catch(()=>({error:'Не удалось получить ответ сервера.'})) as {error?:string;options:Options;users:User[]};
  if(!response.ok || result.error) throw new Error(result.error||'Повторите попытку.');
  return result;
}
const errorText=(e:unknown)=>e instanceof Error?e.message:'Повторите попытку.';

export function GuestStart() {
  const started=useRef(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(started.current) return;
    started.current=true;
    async function open() {
      if(Number(sessionStorage.getItem('guest-start'))>Date.now()-10000)
        throw new Error('Включите cookie для этого сайта и повторите попытку.');
      await request('guest');
      sessionStorage.setItem('guest-start',String(Date.now()));
      location.reload();
    }
    void open().catch(e=>setError(errorText(e)));
  },[]);
  return <main className="login"><section className="entry">
    <img className="cover-art" alt="" src="/kitchen/pasta-table.webp"/>
    <h1>Семейное <em>меню</em></h1>
    {error?<><p role="alert">{error}</p><button className="secondary" onClick={()=>{sessionStorage.removeItem('guest-start');location.reload()}}>Попробовать снова</button></>
      :<p role="status">Открываем меню…</p>}
    <a className="text-action" href="/login">Войти в свой аккаунт</a>
  </section></main>;
}

type Mode='register'|'login'|'owner';
const labels={register:'Создать аккаунт',login:'Войти',owner:'Активировать администратора'};
export function AccountPage({isGuest}:{isGuest:boolean}) {
  const [mode,setMode]=useState<Mode>('login'), [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const choose=(m:Mode)=>{setMode(m);setError('')};
  useEffect(()=>{if(location.hash==='#owner') choose('owner');else if(location.hash==='#register') choose('register')},[]);
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(busy) return;
    setError('');setBusy(true);
    try {
      if(!window.PublicKeyCredential) throw new Error('Откройте ссылку в актуальном Safari, Chrome или Edge с поддержкой ключей доступа.');
      const form=new FormData(event.currentTarget);
      const {options}=await request(mode,{name:form.get('name'),invite:form.get('invite')});
      const response=await (mode==='login'?startAuthentication({optionsJSON:options}):startRegistration({optionsJSON:options}))
        .catch(()=>{throw new Error('Устройство не подтвердило вход. Повторите попытку или откройте сайт в обычном браузере.')});
      await request('finish',{response});
      location.replace('/');
    }catch(e){setError(errorText(e));setBusy(false)}
  }
  return <main className="login"><section className="entry">
    <a href="/" aria-label="На главную"><img className="cover-art" alt="" src="/kitchen/pasta-table.webp" /></a>
    <h1>Семейное <em>меню</em></h1>
    <div className="entry-tabs">{(['login','register'] as Mode[]).map(m=>
      <button key={m} type="button" disabled={busy} aria-pressed={mode===m} onClick={()=>choose(m)}>{labels[m]}</button>)}</div>
    <form onSubmit={submit} key={mode}>
      {mode==='owner' && <><h2>Первый вход владельца</h2>
        <label>Одноразовый код из Vercel<input name="invite" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} required maxLength={100}/></label>
        <p>Код ADMIN_INVITE нужен один раз. После активации используйте обычный вход.</p></>}
      {mode!=='login' && <label>Ваше имя<input name="name" required maxLength={80} autoComplete="nickname" placeholder="Например, Евгений" /></label>}
      <p>{mode==='login'?'Подтвердите вход сохранённым ключом доступа на телефоне или компьютере.':'Сохраните ключ доступа в менеджере ключей устройства. Он понадобится для повторного входа.'}</p>
      {isGuest && <p>{mode==='register'?'Меню и покупки из этого браузера сохранятся в аккаунте.':'При входе откроются данные аккаунта. Чтобы сохранить текущие гостевые покупки, создайте новый аккаунт.'}</p>}
      {error && <p role="alert">{error}</p>}
      <button className="primary wide" disabled={busy}><Fingerprint size={19}/>{busy?'Подтвердите на устройстве…':labels[mode]}</button>
    </form>
    <a className="text-action" href="/">Продолжить без аккаунта</a>
    {mode!=='owner' && <button className="entry-owner" disabled={busy} onClick={()=>choose('owner')}>Я владелец сайта</button>}
  </section></main>;
}

type User={id:string;name:string;disabled:number;created_at:number};
type Props={state:State;refresh:()=>Promise<void>};
function AdminPanel({state,refresh}:Props) {
  const [users,setUsers]=useState<User[]|null>(null),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const recipes=state.recipes.filter(r=>!r.own);
  const [id,setId]=useState(recipes[0]?.id),[version,setVersion]=useState(0);
  const recipe=recipes.find(r=>r.id===id);
  async function load(){setUsers((await request('admin.users')).users)}
  useEffect(()=>{void load().catch(e=>setMessage(errorText(e)))},[]);
  async function save(action:string,data:Record<string,unknown>) {
    if(busy) return;
    setMessage('');setBusy(true);
    try {
      await request(action,data);
      if(action==='admin.access') await load();
      else {await refresh();setVersion(v=>v+1)}
      setMessage('Изменения сохранены.');
    }catch(e){setMessage(errorText(e))}finally{setBusy(false)}
  }
  return <section className="settings-card admin-panel">
    <h2>Управление сайтом</h2>
    <details><summary>Пользователи {users && '· '+users.length}</summary>
      {!users?.length && <p>{users?'Зарегистрированных пользователей пока нет.':'Загружаем…'}</p>}
      {users?.map(u=><div key={u.id} className="user-row">
        <div><strong>{u.name}</strong><p>{new Date(u.created_at).toLocaleDateString('ru-RU')} · {u.id.slice(0,8)} · {u.disabled?'Доступ закрыт':'Активен'}</p></div>
        <button className="secondary" disabled={busy} onClick={()=>{
          if(!u.disabled && !confirm('Закрыть доступ для '+u.name+' и завершить все сеансы?'))return;
          void save('admin.access',{id:u.id,disabled:!u.disabled});
        }}>{u.disabled?'Вернуть доступ':'Заблокировать'}</button>
      </div>)}
    </details>
    <details><summary>Общая книга рецептов</summary>
      <p>Правки увидят все. Личные рецепты и готовые планы останутся без изменений.</p>
      <label>Рецепт<select value={id} onChange={e=>{setId(e.target.value);setMessage('')}}>{recipes.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      {recipe && <form key={id+version} onSubmit={e=>{
        e.preventDefault();const f=new FormData(e.currentTarget);
        void save('admin.recipe',{id,name:f.get('name'),time:Number(f.get('time')),steps:String(f.get('steps')).split('\n').map(s=>s.trim()).filter(Boolean)});
      }}>
        <label>Название<input name="name" defaultValue={recipe.name} required maxLength={80}/></label>
        <label>Время приготовления, мин<input name="time" type="number" defaultValue={recipe.time} min={1} max={1440} required/></label>
        <label>Каждый шаг с новой строки<textarea name="steps" defaultValue={recipe.steps.join('\n')} rows={6} required/></label>
        <div className="entry-actions"><button className="primary" disabled={busy}>Сохранить для всех</button>
        <button type="button" className="secondary" disabled={busy} onClick={()=>{if(confirm('Вернуть исходный рецепт?'))void save('admin.recipe',{id,reset:true})}}>Вернуть оригинал</button></div>
      </form>}
    </details>
    {message && <p role="status">{message}</p>}
  </section>;
}

export function AccountSettings(props:Props) {
  const {role}=props.state;
  const [error,setError]=useState('');
  return <div className="account-settings"><section className="settings-card">
    <h2>{role==='admin'?<ShieldCheck/>:<UserRound/>} {role==='admin'?'Администратор':role==='guest'?'Гостевой режим':'Личный аккаунт'}</h2>
    {role==='guest'?<>
      <p>Гостевой доступ действует 30 дней в этом браузере. Создайте аккаунт, чтобы не потерять меню и покупки.</p>
      <div className="entry-actions"><a className="primary" href="/login#register">Создать аккаунт</a><a className="secondary" href="/login">Войти</a></div>
    </>:<button className="text-action" onClick={async()=>{
      try{await request('logout');sessionStorage.removeItem('guest-start');location.replace('/')}catch(e){setError(errorText(e))}
    }}><LogOut size={18}/>Выйти из аккаунта</button>}
    {error && <p role="alert">{error}</p>}
  </section>{role==='admin' && <AdminPanel {...props}/>}</div>;
}
