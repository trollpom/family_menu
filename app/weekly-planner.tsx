'use client';
import { useState, useEffect, useRef, type ReactNode } from 'react';
import {
  CalendarDays, Users, ChefHat, ShoppingBasket, Settings2, Check, X, Plus, Trash2,
  Clock, ChevronRight, ShieldCheck, RefreshCw, KeyRound, Store, ArrowUpRight,
  ChevronDown, List, Utensils, ClipboardList, CookingPot, RotateCw, ReceiptText,
} from 'lucide-react';
import { DishArt } from './dish-art';
import { foods, foodMap, mealTypes, mealNames, dietNames, allergenNames, defaultFamily, familySchema, addDays, type PlannerState, type FamilyProfile, type SavedPlan, type MealSlot, type Basket } from '../lib/meal-model';
import { offerOrigin, sourceOrigin } from '../lib/catalog-prices';
import { makeBasket, basketQuoteMatrix } from '../lib/meal-engine';
import { stores, money, catalogRefreshIntervalMs, catalogSyncLeaseMs } from '../lib/model';
const dateToday=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow'}).format(new Date());
const dateLabel=(d:string)=>new Date(d+'T12:00:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:'long'});
const qty=(n:number)=>new Intl.NumberFormat('ru-RU',{maximumFractionDigits:2}).format(n);
const equipmentNames:Record<string,string>={stove:'Плита',oven:'Духовка',blender:'Блендер',microwave:'Микроволновка'};
const storeName=(id:string)=>stores.find(s=>s.id===id)?.name||id;
const toggle=(values:string[],id:string)=>values.includes(id)?values.filter(v=>v!==id):[...values,id];
function Dialog({title,children,onClose,error,busy}:{title:string;children:ReactNode;onClose:()=>void;error?:string;busy?:boolean}){
 const ref=useRef<HTMLDivElement>(null),close=useRef(onClose);close.current=onClose;
 useEffect(()=>{const previous=document.activeElement as HTMLElement,overflow=document.body.style.overflow;document.body.style.overflow='hidden';const elements=()=>Array.from(ref.current?.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href]')||[]).filter(e=>!e.hasAttribute('disabled'));elements()[0]?.focus();const key=(e:KeyboardEvent)=>{if(e.key==='Escape')close.current();if(e.key==='Tab'){const els=elements(),first=els[0],last=els.at(-1);if(!els.length){e.preventDefault();return;}if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}}};document.addEventListener('keydown',key);return()=>{document.body.style.overflow=overflow;document.removeEventListener('keydown',key);previous?.focus();};},[]);
 return <div className="modal-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)onClose();}}><div className="modal planner-dialog" role="dialog" aria-modal="true" aria-label={title} ref={ref}><header className="modal-head"><h2>{title}</h2><button type="button" className="icon-btn" aria-label="Закрыть" onClick={onClose}><X size={20}/></button></header><div className="planner-dialog-content">{busy&&<p className="planner-working" role="status"><RefreshCw size={15} className="spin"/>Обрабатываем запрос…</p>}{error&&<p className="planner-alert" role="alert">{error}</p>}{children}</div></div></div>;
}
function FamilyForm({initial,busy,onSave}:{initial:FamilyProfile;busy:boolean;onSave:(p:FamilyProfile)=>void}){
 const [p,setP]=useState<FamilyProfile>(structuredClone(initial)),[step,setStep]=useState(0),[error,setError]=useState('');
 const set=<K extends keyof FamilyProfile>(key:K,value:FamilyProfile[K])=>setP(old=>({...old,[key]:value}));
 const member=(index:number,change:Partial<FamilyProfile['members'][number]>)=>set('members',p.members.map((m,i)=>i===index?{...m,...change}:m));
 const addMember=(child=false)=>set('members',[...p.members,{id:crypto.randomUUID(),name:child?'Ребёнок':'Взрослый',age:child?8:30,portion:child ? .6 : 1,diet:'regular',allergies:[],excludedFoods:[],likedFoods:[],meals:['breakfast','lunch','dinner']}]);
 const submit=()=>{const parsed=familySchema.safeParse(p);if(!parsed.success){setError('Заполните состав семьи, бюджет от 100 ₽, магазины и оборудование. Проверьте числовые поля.');return;}setError('');onSave(parsed.data);};
 return <div className="family-form"><div className="planner-steps">{['Семья и питание','Бюджет и готовка','Запасы и ИИ'].map((label,i)=><button type="button" key={label} className={step===i?'active':''} onClick={()=>setStep(i)}><b>{i+1}</b>{label}</button>)}</div>{error&&<p role="alert" className="planner-alert">{error}</p>}
 {step===0&&<><p className="planner-help">Добавьте всех, кто ест дома. Меню будет общим и учитывает ограничения каждого участника. Размер порции вы задаёте сами: 1 — стандартная порция рецепта, 0,5 — половина.</p>{p.members.map((m,i)=><section className="member-card" key={m.id}><div className="member-head"><strong>Участник {i+1}</strong><button type="button" className="icon-btn" aria-label={'Удалить участника '+(i+1)} onClick={()=>set('members',p.members.filter((_,n)=>n!==i))}><Trash2 size={16}/></button></div><div className="planner-fields three"><label>Имя<input value={m.name} maxLength={60} onChange={e=>member(i,{name:e.target.value})}/></label><label>Возраст, лет<input type="number" min="0" max="120" step="0.5" value={m.age} onChange={e=>member(i,{age:Number(e.target.value)})}/></label><label>Размер порции<input type="number" min="0.25" max="3" step="0.05" value={m.portion} onChange={e=>member(i,{portion:Number(e.target.value)})}/></label></div><label>Тип питания<select value={m.diet} onChange={e=>member(i,{diet:e.target.value as typeof m.diet})}>{Object.entries(dietNames).map(([id,name])=><option value={id} key={id}>{name}</option>)}</select></label><div className="planner-label">Приёмы пищи дома</div><div className="check-chips">{mealTypes.map(meal=><label key={meal}><input type="checkbox" checked={m.meals.includes(meal)} onChange={()=>member(i,{meals:toggle(m.meals,meal) as typeof m.meals})}/>{mealNames[meal]}</label>)}</div><div className="planner-label">Аллергии — строго исключаются</div><div className="check-chips">{Object.entries(allergenNames).map(([id,name])=><label key={id}><input type="checkbox" checked={m.allergies.includes(id as any)} onChange={()=>member(i,{allergies:toggle(m.allergies,id) as typeof m.allergies})}/>{name}</label>)}</div><div className="planner-fields"><label>Не ест / исключить<select multiple value={m.excludedFoods} onChange={e=>member(i,{excludedFoods:Array.from(e.target.selectedOptions,o=>o.value)})}>{foods.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><label>Любимые продукты<select multiple value={m.likedFoods} onChange={e=>member(i,{likedFoods:Array.from(e.target.selectedOptions,o=>o.value)})}>{foods.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label></div><p className="planner-help">Для нескольких вариантов в списке удерживайте Ctrl / Cmd; на телефоне используйте выбор устройства.</p></section>)}<div className="planner-actions"><button type="button" className="secondary" disabled={p.members.length>=12} onClick={()=>addMember()}><Plus size={16}/>Взрослый</button><button type="button" className="secondary" disabled={p.members.length>=12} onClick={()=>addMember(true)}><Plus size={16}/>Ребёнок</button></div><label className="check-line"><input type="checkbox" checked={p.medicalDiet} onChange={e=>set('medicalDiet',e.target.checked)}/>Требуется лечебная диета, назначенная врачом</label><p className="planner-help">При лечебной диете и для детей младше года автоматическое составление меню приостановлено. Для аллергий проверяйте состав упаковок и возможные следы аллергенов.</p></>}
 {step===1&&<><div className="planner-fields"><label>Город<input value={p.city} onChange={e=>set('city',e.target.value)} required maxLength={100}/></label><label>Бюджет на продукты на неделю, ₽<input type="number" min="100" step="50" value={p.weeklyBudget?p.weeklyBudget/100:''} placeholder="Укажите ваш бюджет" onChange={e=>set('weeklyBudget',Math.round(Number(e.target.value)*100))}/></label><label>Время приготовления блюда, мин<input type="number" min="10" max="180" step="5" value={p.maxCookMinutes} onChange={e=>set('maxCookMinutes',Number(e.target.value))}/></label><label>Готовить обед и ужин на<select value={p.batchDays} onChange={e=>set('batchDays',Number(e.target.value))}><option value="1">1 день</option><option value="2">2 дня</option><option value="3">3 дня</option></select></label></div><label className="check-line"><input type="checkbox" checked={p.hasFridge} onChange={e=>set('hasFridge',e.target.checked)}/>Есть холодильник для безопасного хранения</label><div className="planner-label">Доступное оборудование</div><div className="check-chips">{Object.entries(equipmentNames).map(([id,name])=><label key={id}><input type="checkbox" checked={p.equipment.includes(id as any)} onChange={()=>set('equipment',toggle(p.equipment,id) as typeof p.equipment)}/>{name}</label>)}</div><div className="planner-label">Где покупаем</div><div className="check-chips">{stores.map(s=><label key={s.id}><input type="checkbox" checked={p.stores.includes(s.id)} onChange={()=>set('stores',toggle(p.stores,s.id))}/>{s.name}</label>)}</div><div className="planner-label">Карты лояльности — для цен по карте</div><div className="check-chips">{stores.filter(s=>p.stores.includes(s.id)).map(s=><label key={s.id}><input type="checkbox" checked={p.loyaltyStores.includes(s.id)} onChange={()=>set('loyaltyStores',toggle(p.loyaltyStores,s.id))}/>{s.name}</label>)}</div><div className="planner-fields"><label>Не больше магазинов за закупку<select value={p.maxStores} onChange={e=>set('maxStores',Number(e.target.value))}>{[1,2,3,4].map(n=><option key={n}>{n}</option>)}</select></label><label>Каждая дополнительная поездка, ₽<input type="number" min="0" step="10" value={p.extraTripCost/100} onChange={e=>set('extraTripCost',Math.round(Number(e.target.value)*100))}/></label></div><p className="planner-help">Учитываются целые упаковки, условия акции, ваши карты и стоимость поездок. Заготовки ограничиваются сроком хранения рецепта; завтраки готовятся каждый день.</p></>}
 {step===2&&<><h3>Что уже есть дома</h3><p className="planner-help">Запасы вычитаются из покупок один раз. Просроченные к дню готовки продукты не используются. Укажите количество в базовой единице.</p>{p.pantry.map((stock,i)=><div className="pantry-row" key={i}><label>Продукт<select value={stock.foodId} onChange={e=>set('pantry',p.pantry.map((s,n)=>n===i?{...s,foodId:e.target.value}:s))}>{foods.map(f=><option key={f.id} value={f.id}>{f.name} · {f.unit}</option>)}</select></label><label>Количество, {foodMap.get(stock.foodId)?.unit}<input type="number" min="0" step="0.1" value={stock.quantity} onChange={e=>set('pantry',p.pantry.map((s,n)=>n===i?{...s,quantity:Number(e.target.value)}:s))}/></label><label>Годен до<input type="date" value={stock.expiresAt||''} onChange={e=>set('pantry',p.pantry.map((s,n)=>n===i?{...s,expiresAt:e.target.value||null}:s))}/></label><button type="button" className="icon-btn" aria-label="Удалить запас" onClick={()=>set('pantry',p.pantry.filter((_,n)=>n!==i))}><Trash2 size={16}/></button></div>)}<button type="button" className="secondary" onClick={()=>set('pantry',[...p.pantry,{foodId:'rice',quantity:0,expiresAt:null}])} disabled={p.pantry.length>=100}><Plus size={16}/>Добавить запас</button><label>Другие пожелания для DeepSeek<textarea value={p.notes} maxLength={1000} rows={3} placeholder="Например, простые блюда, без острого, больше супов" onChange={e=>set('notes',e.target.value)}/></label><label className="check-line"><input type="checkbox" checked={p.aiConsent} onChange={e=>set('aiConsent',e.target.checked)}/>Разрешаю передавать DeepSeek возраст, размеры порций, ограничения, предпочтения, бюджет и запасы для составления рецептов</label><p className="planner-help">Имена и адрес электронной почты в запрос не включаются. Не пишите личные данные и диагнозы в пожеланиях. Запросы оплачиваются с вашего аккаунта DeepSeek; максимум 100 запросов ИИ за 24 часа.</p></>}
 <div className="planner-form-footer">{step>0&&<button type="button" className="secondary" onClick={()=>setStep(step-1)}>Назад</button>}{step<2?<button type="button" className="primary" onClick={()=>setStep(step+1)}>Далее<ChevronRight size={16}/></button>:<button type="button" className="primary" disabled={busy} onClick={submit}>Сохранить параметры</button>}</div></div>;
}
function OfferForm({city,busy,onSave}:{city:string;busy:boolean;onSave:(v:Record<string,unknown>)=>void}){
 const [foodId,setFood]=useState('rice');
 return <form className="offer-form" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget),num=(key:string)=>Number(f.get(key)),str=(key:string)=>String(f.get(key)||'').trim();onSave({action:'addOffer',foodId,store:str('store'),city:str('city'),name:str('name'),packQuantity:num('quantity'),price:Math.round(num('price')*100),regularPrice:str('regular')?Math.round(num('regular')*100):null,minPacks:num('min'),loyaltyRequired:f.has('loyalty')?1:0,compositionConfirmed:f.has('composition')?1:0,validFrom:str('from')||null,validTo:str('to')||null,url:str('url')||null});}}><p className="planner-help">Это цена, проверенная вами в магазине или его каталоге. Она действует для расчёта 48 часов с момента ввода. Автоматические региональные источники подключаются отдельно.</p><div className="planner-fields"><label>Ингредиент<select value={foodId} onChange={e=>setFood(e.target.value)}>{foods.map(f=><option value={f.id} key={f.id}>{f.name}</option>)}</select></label><label>Магазин<select name="store">{stores.map(s=><option value={s.id} key={s.id}>{s.name}</option>)}</select></label></div><label>Название товара / упаковки<input name="name" required maxLength={200} placeholder="Название на ценнике"/></label><div className="planner-fields"><label>Город<input name="city" defaultValue={city} required maxLength={100}/></label><label>Размер упаковки, {foodMap.get(foodId)?.unit}<input name="quantity" type="number" min="0.1" step="0.1" required/></label><label>Цена упаковки по акции, ₽<input name="price" type="number" min="0.01" step="0.01" required/></label><label>Обычная цена, ₽<input name="regular" type="number" min="0.01" step="0.01"/></label><label>Для акции купить минимум упаковок<input name="min" type="number" min="1" max="50" defaultValue="1" required/></label></div><div className="planner-fields"><label>Акция с<input name="from" type="date"/></label><label>Акция до<input name="to" type="date"/></label></div><label className="check-line"><input name="loyalty" type="checkbox"/>Цена только по карте лояльности</label><label className="check-line"><input name="composition" type="checkbox"/>Проверил состав и следы аллергенов: товар подходит семье</label><label>Ссылка на товар<input name="url" type="url" placeholder="https://..."/></label><button className="primary" disabled={busy}>Сохранить проверенную цену</button></form>;
}
const weekDays = Array.from({ length: 7 }, (_, index) => index);
const weekDay = (date: string, weekday: 'long' | 'short') =>
  new Date(date + 'T12:00:00Z').toLocaleDateString('ru-RU', { weekday, timeZone: 'Europe/Moscow' });

function dateRange(start: string) {
  const end = addDays(start, 6);
  const from = start.slice(0, 7) === end.slice(0, 7) ? Number(start.slice(-2)) : dateLabel(start);
  return from + ' — ' + dateLabel(end);
}

function Meals({plan, busy, onRecipe, onReplace}: {
  plan: SavedPlan;
  busy: boolean;
  onRecipe: (slot: MealSlot) => void;
  onReplace: (groupId: string) => void;
}) {
  const today = dateToday();
  const dayDate = (day: number) => addDays(plan.startDate, day);
  const [day, setDay] = useState(() => weekDays.find(i => dayDate(i) === today) ?? 0);
  const [showAll, setShowAll] = useState(false);

  return <section className="meals" aria-label="Блюда на неделю">
    <div className="days-line">
      <div className="day-picker" role="group" aria-label="День недели">
        {weekDays.map(i => {
          const date = dayDate(i);
          return <button key={date} aria-pressed={!showAll && day === i}
            aria-label={weekDay(date, 'long') + ', ' + dateLabel(date)} aria-current={date === today ? 'date' : undefined}
            onClick={() => { setDay(i); setShowAll(false); }}>
            {weekDay(date, 'short')} <strong>{Number(date.slice(-2))}</strong>
          </button>;
        })}
      </div>
      <button className="week-switch" onClick={() => setShowAll(!showAll)} aria-pressed={showAll}>
        <List size={18} />{showAll ? 'Один день' : 'Вся неделя'}
      </button>
    </div>
    {(showAll ? weekDays : [day]).map(i => (
      <section key={i} className="meal-day">
        <h2>{weekDay(dayDate(i), 'long')}<span>{dateLabel(dayDate(i))}</span></h2>
        <div className="day-meals">
          {mealTypes.map(meal => {
            const slot = plan.data.slots.find(s => s.day === i && s.meal === meal);
            const group = plan.data.groups.find(g => g.id === slot?.groupId);
            if (!slot || !group) return <div key={meal} className="away">
              <Utensils size={22} />{mealNames[meal]} вне дома
            </div>;
            const recipe = group.options[group.selected];
            const leftover = group.days[0] !== i;
            return <article className="meal-card" key={meal}>
              <button className="recipe-open" onClick={() => onRecipe(slot)}>
                <span className="recipe-art">
                  <DishArt recipe={recipe} />
                  <span className="recipe-tag">{mealNames[meal]}</span>
                </span>
                <strong className="dish-name">{recipe.name}</strong>
                <span className="dish-meta">
                  {leftover ? <span><CookingPot />Разогреть</span> : <>
                    <span><Clock />{recipe.time} мин</span>
                    <span><Users />{qty(group.portionPerDay * group.days.length)} порц.</span>
                    {group.days.length > 1 && <span>На {group.days.length} дня</span>}
                  </>}
                </span>
              </button>
              {plan.status === 'draft' && <button className="text-action replace" disabled={busy}
                aria-label={'Заменить с ИИ ' + recipe.name}
                onClick={() => onReplace(group.id)}><RotateCw size={15} />Заменить с ИИ</button>}
            </article>;
          })}
        </div>
      </section>
    ))}
  </section>;
}

function Receipt({plan, basket, children}: {plan: SavedPlan; basket: Basket; children: ReactNode}) {
  const count = basket.rows.filter(row => row.toBuy > 0).length;
  const hasPrices = count > basket.missing;
  const labels = {
    unknown: 'Итог пока неизвестен', within: 'В пределах бюджета',
    over: 'Бюджет превышен', estimate: 'В бюджете с учётом акций',
  };
  return <aside className="receipt">
    <h2><ShoppingBasket size={24} />Покупки</h2>
    <div className="receipt-total">
      <strong>{!count ? 'Всё есть дома' : hasPrices ? money(basket.totalCost) : 'Нет цен'}</strong>
      {hasPrices && basket.missing > 0 && <small>известная часть</small>}
    </div>
    <dl>
      <div><dt>Бюджет недели</dt><dd>{money(plan.data.profile.weeklyBudget)}</dd></div>
      <div><dt>Позиций с ценой</dt><dd>{count - basket.missing} из {count}</dd></div>
      {basket.tripCost > 0 && <div><dt>Поездки</dt><dd>{money(basket.tripCost)}</dd></div>}
      {basket.savings > 0 && <div><dt>Скидки</dt><dd>{money(basket.savings)}</dd></div>}
    </dl>
    <progress max={100} value={basket.coverage} aria-label="Доля позиций с ценой" />
    <p className={'budget-status ' + basket.budgetStatus}>{labels[basket.budgetStatus]}</p>
    {basket.stores.length > 0 && <p className="selected-stores"><Store size={16} />{basket.stores.map(storeName).join(', ')}</p>}
    {basket.indicative && <p className="planner-help">Сумма зависит от наличия и условий скидок в магазине.</p>}
    {children}
  </aside>;
}

export default function WeeklyPlanner({city, onOpenList, children, autoSync=true}: {
  autoSync?:boolean;
  city: string; onOpenList: (id: string) => Promise<void>; children: ReactNode;
}) {
 const [state,setState]=useState<PlannerState|null>(null),[active,setActive]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[modal,setModal]=useState<string|null>(null),[start,setStart]=useState(dateToday),[mode,setMode]=useState<'deepseek'|'local'>('deepseek'),[working,setWorking]=useState('');const running=useRef(false),pricing=useRef(false),[pricingBusy,setPricingBusy]=useState(false),selected=useRef('');selected.current=active;
 async function refresh(){const r=await fetch('/api/planner',{cache:'no-store'}),v=await r.json() as PlannerState&{error?:string};if(!r.ok)throw new Error(v.error||'Не удалось загрузить');setState(v);if(!selected.current&&v.plans[0])setActive(v.plans[0].id);return v as PlannerState;}
 useEffect(()=>{void refresh().then(s=>{if(autoSync && s.sources.some(source=>source.id.startsWith('nn-')&&(source.status==='waiting'||!source.lastSuccess||Date.now()-Date.parse(source.lastSuccess)>catalogRefreshIntervalMs)))void run({action:'refreshPrices',automatic:true});}).catch(e=>setError(e.message));},[]);
 useEffect(() => {
  if (!autoSync || !state || busy || pricingBusy) return;
  const selectedSources = state.sources.filter(source => !state.family || state.family.profile.stores.includes(source.store));
  const continuing = selectedSources.some(source => source.status === 'continuing');
  const syncing = selectedSources.filter(source => source.status === 'syncing');
  if (!continuing && !syncing.length) return;
  const timer = setTimeout(() => {
   const expired = syncing.some(source => source.lastAttempt && Date.now() - Date.parse(source.lastAttempt) >= catalogSyncLeaseMs);
   if (continuing || expired) void run({ action: 'refreshPrices', automatic: true });
   else void refresh().catch(error => setError(error.message));
  }, continuing ? 1000 : 5000);
  return () => clearTimeout(timer);
 }, [state, busy, pricingBusy]);
 async function automaticPrices(){if(pricing.current)return;pricing.current=true;setPricingBusy(true);try{const response=await fetch('/api/planner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'refreshPrices',automatic:true})});const value=await response.json() as {error?:string};if(!response.ok)throw new Error(value.error||'Не удалось обновить цены');await refresh();}catch(error){setError(error instanceof Error?error.message:'Не удалось обновить цены');}finally{pricing.current=false;setPricingBusy(false);}}
 async function run(input:Record<string,unknown>){if(input.action==='refreshPrices'&&input.automatic===true){await automaticPrices();return null;}if(running.current)return null;running.current=true;setBusy(true);setWorking(String(input.action));setError('');setMessage('');try{const r=await fetch('/api/planner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)}),v=await r.json() as {error?:string;id?:string;message?:string};if(!r.ok){if(r.status===409)await refresh();throw new Error(v.error||'Не удалось выполнить действие');}await refresh();if(v.message)setMessage(v.message);return v as {id?:string;message?:string};}catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить');return null;}finally{setBusy(false);running.current=false;}}
 const plan=state?.plans.find(p=>p.id===active)||null,basket=plan?makeBasket(plan.data,state?.offers||[]):null,canEdit=plan?.status==='draft',slot=modal?.startsWith('recipe:')?plan?.data.slots.find(s=>s.id===modal.slice(7)):null,group=slot?plan?.data.groups.find(g=>g.id===slot.groupId):null;
 const action=(v:Record<string,unknown>)=>plan?run({...v,id:plan.id,revision:plan.revision}):Promise.resolve(null);
 const openList=async(id:string)=>{try{await onOpenList(id);}catch{setError('Список сохранён. Откройте его в разделе «Мои списки».');}};
 const profile = state?.family?.profile;
 const aiAvailable = !!(state?.ai.configured && profile?.aiConsent);
 const needsUpdate = state?.family?.revision !== plan?.data.familyRevision;
 function createMenu() {
   setMode(aiAvailable ? 'deepseek' : 'local');
   setModal(profile ? 'generate' : 'family');
 }
 function selectPlan(id: string) {
   setActive(id);
   setMessage('');
   setError('');
 }
 const familyButton = <button type="button" className="secondary" aria-label="Параметры семьи" disabled={busy} onClick={() => setModal('family')}>
   <Settings2 size={18}/><span className="family-label">Параметры семьи</span><span className="family-short">Семья</span>
 </button>;

 return <div className="weekly-planner">
 {error&&<div className="planner-alert" role="alert">{error}</div>}{message&&<div className="planner-success" role="status"><Check size={16}/>{message}</div>}{busy&&<div className="planner-working" role="status"><RefreshCw size={16} className="spin"/> {working==='refreshPrices'?'Проверяем каталоги магазинов и пересчитываем покупки…':working==='replace'?'ИИ подбирает другое блюдо. Это может занять до 90 секунд.':working==='generate'&&mode==='deepseek'?'ИИ составляет меню. Это может занять до 90 секунд.':'Сохраняем и пересчитываем…'}</div>}
 {!state ? <div className="planner-loading" role="status">
    {error ? <button className="secondary" onClick={() => void refresh().then(() => setError('')).catch(e => setError(e.message))}>
      Повторить загрузку
    </button> : <><RefreshCw size={22} className="spin" />Загружаем меню…</>}
  </div> : <>
    {!plan && <>
      <section className="cover">
        <div className="cover-copy">
          <div className="date-line"><CalendarDays size={18} />{dateRange(start)}</div>
          <h1>Что будем<br/><em>готовить?</em></h1>
          <p>{profile
            ? 'Бюджет на неделю ' + money(profile.weeklyBudget) + '. На одно блюдо до ' + profile.maxCookMinutes + ' минут.'
            : 'Укажите вкусы семьи и бюджет, чтобы получить меню на неделю и список покупок.'}</p>
          <div className="cover-actions">
            <button className="primary" disabled={busy} onClick={createMenu}>
              <ChefHat size={20} />Составить меню
            </button>
            {profile && familyButton}
          </div>
        </div>
        <img className="cover-art" src="/kitchen/pasta-table.webp" width="1260" height="840" alt="" fetchPriority="high" />
      </section>
      {children}
    </>}
    {plan && basket && <>
      <section className="plan-header">
        <div className="plan-intro">
          <div className="week-select">
            <CalendarDays size={18} />{dateRange(plan.startDate)}<ChevronDown size={16} />
            <select aria-label="Выбрать сохранённое меню" value={active} onChange={event => selectPlan(event.target.value)}>
              {state.plans.map(p => <option key={p.id} value={p.id}>
                {dateRange(p.startDate)} · {p.startDate.slice(0,4)} · {p.status === 'finalized' ? 'покупки созданы' : 'черновик'} · {p.data.origin === 'deepseek' ? 'ИИ' : 'книга рецептов'}
              </option>)}
            </select>
          </div>
          <h1>Меню <em>на неделю</em></h1>
          <div className="cover-actions">
            <button className="primary" disabled={busy} onClick={createMenu}><Plus size={19}/>Новое меню</button>
            {familyButton}
          </div>
        </div>
        <img className="cover-art" src="/kitchen/pasta-table.webp" width="1260" height="840" alt="" />
      </section>
      {needsUpdate && canEdit && <p className="planner-alert">Параметры семьи изменились. Составьте новое меню перед созданием списка покупок.</p>}
      <div className="planner-layout">
        <Meals key={plan.id} plan={plan} busy={busy} onRecipe={s => setModal('recipe:' + s.id)}
          onReplace={groupId => {
            if (!aiAvailable) setModal(state.ai.configured ? 'family' : 'ai');
            else void action({action:'replace', groupId});
          }} />
        <Receipt plan={plan} basket={basket}>
          <button className="secondary wide" disabled={busy} onClick={() => setModal('basket')}>
            <ReceiptText size={17} />Проверить расчёт
          </button>
          {canEdit && <>
            <button className="primary wide" disabled={busy || basket.totalCost > plan.data.profile.weeklyBudget || needsUpdate}
              onClick={async () => {
                const result = await action({action: 'finalize', allowUnpriced: true});
                if (result?.id) await openList(result.id);
              }}><ClipboardList size={17} />Создать список покупок</button>
            <button className="text-action" disabled={busy} onClick={() => void action({action:'optimize'})}>
              Подобрать варианты дешевле
            </button>
          </>}
          {plan.listId && <button className="primary wide" onClick={() => void openList(plan.listId!)}>
            <ClipboardList size={17} />Открыть список
          </button>}
        </Receipt>
      </div>
    </>}

    <div className="planner-tools">
      <button className="text-action" disabled={busy} onClick={() => setModal('offers')}><Store size={17}/>Предложения магазинов</button>
      <button className="text-action" disabled={busy || pricingBusy} onClick={() => void run({action:'refreshPrices'})}>
        <RefreshCw className={pricingBusy ? 'spin' : ''} size={16}/>{pricingBusy ? 'Проверяем цены' : 'Проверить цены'}
      </button>
      <button className="text-action" disabled={busy} onClick={() => setModal('ai')}><KeyRound size={16}/>
        {state.ai.configured ? 'Настройки DeepSeek' : 'Подключить DeepSeek'}
      </button>
      <button className="text-action" disabled={busy} onClick={() => void refresh().then(() => setMessage('Данные обновлены')).catch(e => setError(e.message))}>
        <RotateCw size={16}/>Обновить меню
      </button>
    </div>
    {modal === 'generate' && profile && <Dialog title="Новое меню" error={error} busy={busy} onClose={() => setModal(null)}>
      <form className="offer-form" onSubmit={async event => {
        event.preventDefault();
        const result = await run({ action: 'generate', mode, startDate: start });
        if (result?.id) {
          selectPlan(result.id);
          setModal(null);
          window.scrollTo(0, 0);
        }
      }}>
        <div className="profile-info">
          <Users size={20} />
          <span>{profile.members.length} чел. · {money(profile.weeklyBudget)} на неделю<br/>
            {profile.city} · до {profile.maxCookMinutes} мин на блюдо</span>
        </div>
        <label>Начало недели<input type="date" required value={start} onChange={e => setStart(e.target.value)}/></label>
        <label>Как составить меню
          <select value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
            <option value="local">Из встроенных рецептов</option>
            <option value="deepseek">Новые рецепты с DeepSeek</option>
          </select>
        </label>
        {mode === 'deepseek' && !aiAvailable && <div className="planner-help">
          {!state.ai.configured && <button type="button" className="text-action" onClick={() => setModal('ai')}>Подключить DeepSeek</button>}
          {!profile.aiConsent && <p>Разрешите передачу параметров питания в настройках семьи.</p>}
        </div>}
        <div className="planner-actions">{familyButton}
          <button className="primary" type="submit" disabled={busy || !start || (mode === 'deepseek' && !aiAvailable)}>
            <ChefHat size={18}/>{busy ? 'Составляем меню…' : 'Составить неделю'}
          </button>
        </div>
        {busy && mode === 'deepseek' && <p className="planner-help">Подбор блюд может занять до 90 секунд.</p>}
      </form>
    </Dialog>}
 </>}
 {modal==='family'&&<Dialog busy={busy} error={error} title="Параметры семьи" onClose={()=>setModal(null)}><FamilyForm initial={state?.family?.profile||defaultFamily(city)} busy={busy} onSave={async profile=>{const r=await run({action:'saveFamily',profile,revision:state?.family?.revision||0});if (r) { setMode(state?.ai.configured && profile.aiConsent ? 'deepseek' : 'local'); setModal('generate'); }}}/></Dialog>}
 {modal==='ai'&&state&&<Dialog busy={busy} error={error} title="Подключить DeepSeek" onClose={()=>setModal(null)}>{state.ai.source==='server'?<div className="ai-security"><ShieldCheck size={24}/><p>DeepSeek подключён через сервер. Вводить ключ здесь не нужно. Используется DeepSeek Flash; запросы оплачиваются с баланса DeepSeek. Чтобы сменить ключ, измените DEEPSEEK_API_KEY в настройках Netlify и выполните деплой. Использовано {state.ai.callsToday} из 100 запросов за последние 24 часа.</p></div>:<form className="offer-form" onSubmit={async e=>{e.preventDefault();const form=e.currentTarget,f=new FormData(form);const r=await run({action:'saveAI',key:String(f.get('key')||''),model:String(f.get('model'))});if(r){form.reset();setModal(null);}}}><div className="ai-security"><ShieldCheck size={24}/><p>Ключ проверяется у DeepSeek и хранится на сервере в зашифрованном виде. Приложение не возвращает его в браузер после сохранения.</p></div><label>API-ключ DeepSeek<input name="key" type="password" required maxLength={4096} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="Вставьте полный API-ключ из кабинета DeepSeek"/></label><p className="planner-help">Нужен полный ключ из кабинета DeepSeek, а не скрытая строка со звёздочками. Пароль сайта и секреты Netlify сюда не подходят.</p><label>Модель<select name="model" defaultValue={state.ai.model}><option value="deepseek-flash">DeepSeek Flash</option><option value="deepseek-v4-pro">DeepSeek V4 Pro</option></select></label><p className="planner-help">Списание идёт с вашего баланса DeepSeek. Использовано {state.ai.callsToday} из 100 запросов за последние 24 часа. Для генерации нужно отдельное согласие в параметрах семьи.</p><a className="text-action" href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">Открыть кабинет DeepSeek<ArrowUpRight size={15}/></a><button className="primary" disabled={busy}><KeyRound size={16}/>Сохранить и проверить ключ</button>{state.ai.configured&&<button className="secondary" type="button" disabled={busy} onClick={async()=>{if(await run({action:'removeAI'}))setModal(null);}}>Удалить сохранённый ключ</button>}</form>}</Dialog>}
 {modal==='offers'&&state&&<Dialog busy={busy} error={error} title="Проверенные предложения" onClose={()=>setModal(null)}><p className="planner-help">{state.catalogMessage} Цена годна для сравнения 48 часов; учитываются город, состав, карты и сроки акции.</p><div className="planner-actions"><button className="secondary" disabled={busy} onClick={()=>void run({action:'refreshPrices'})}><RefreshCw size={16}/>Проверить все магазины</button><button className="primary" disabled={busy} onClick={()=>setModal('offer')}><Plus size={16}/>Ввести цену из магазина</button></div><div className="price-source-grid">{state.sources.filter(s=>s.id.startsWith('nn-')).map(source=><article key={source.id}><header><strong>{storeName(source.store)}</strong><span className={source.status==='ok'?'source-ok':'source-pending'}>{source.status==='ok'?'Обновлён':['continuing','syncing'].includes(source.status)?'Обновляется':'Нужны данные'}</span></header><p className="source-origin">{sourceOrigin(source.url)}</p><p>{source.message}</p><small>{source.city} · {source.products} товаров{source.lastSuccess?' · '+dateLabel(source.lastSuccess.slice(0,10)):''}</small><a href={source.url} target="_blank" rel="noopener noreferrer">Каталог источника<ArrowUpRight size={13}/></a></article>)}</div><div className="offers-list">{state.offers.filter(o=>!o.disabled).map(o=><article key={o.id}><div><strong>{o.name}</strong><p>{storeName(o.store)} · {o.city} · {qty(o.packQuantity)} {foodMap.get(o.foodId)?.unit}</p><small>{offerOrigin(o)} · {dateLabel(o.verifiedAt.slice(0,10))}{Date.now()-Date.parse(o.verifiedAt)>48*3600000?' · устарело':''}</small></div><b>{money(o.price)}</b>{o.kind==='manual'&&<button className="icon-btn" disabled={busy} aria-label={'Удалить цену '+o.name} onClick={()=>void run({action:'disableOffer',id:o.id})}><Trash2 size={16}/></button>}</article>)}{!state.offers.some(o=>!o.disabled)&&<p className="planner-help">Пока нет подтверждённых цен для меню. Добавленные товары будут участвовать в расчёте автоматически.</p>}</div></Dialog>}
 {modal==='offer'&&<Dialog busy={busy} error={error} title="Цена и условия акции" onClose={()=>setModal('offers')}><OfferForm city={state?.family?.profile.city||city} busy={busy} onSave={async v=>{if(await run(v))setModal('offers');}}/></Dialog>}
 {modal==='basket'&&basket&&plan&&<Dialog busy={busy} error={error} title="Расчёт покупок" onClose={()=>setModal(null)}><p className="planner-help">Количество учитывает всю неделю и готовку партиями. Запасы вычтены; сравнивается стоимость нужного количества упаковок и весовых товаров.</p><label>Где покупать<select aria-label="Магазин для всей корзины" disabled={busy||!canEdit} value={plan.data.shoppingStore||""} onChange={e=>void action({action:"shoppingStore",store:e.target.value||null})}><option value="">Подобрать магазины по параметрам семьи</option>{plan.data.profile.stores.map(id=><option key={id} value={id}>Только {storeName(id)}</option>)}</select></label><div className="store-comparison"><h3>Если покупать в одном магазине</h3>{basket.comparisons.map(c=><div key={c.store}><span>{storeName(c.store)}<small>{c.coverage}% позиций с ценой · без цены: {c.missing}</small></span><strong>{c.cost===null?'Нет цен':money(c.cost)}{c.cost!==null&&c.missing>0&&<small>известная часть</small>}</strong></div>)}{!basket.comparisons.length&&<p className="planner-help">Сравнение появится после получения подходящих цен.</p>}<p className="planner-help">Неполные корзины нельзя сравнивать по одной сумме. Рекомендация сначала учитывает покрытие продуктов, затем стоимость и число поездок.</p></div><h3>Каждый продукт по магазинам</h3><p className="planner-help">В каждой ячейке — стоимость всего нужного количества с учётом упаковок. Прочерк означает отсутствие подходящей подтверждённой цены.</p><div className="basket-table-wrap"><table className="basket-table"><thead><tr><th>Продукт</th>{plan.data.profile.stores.map(id=><th key={id}>{storeName(id)}</th>)}</tr></thead><tbody>{basketQuoteMatrix(plan.data,state?.offers||[]).map(row=><tr key={row.foodId}><td><strong>{row.name}</strong><small>{qty(row.quantity)} {row.unit}</small></td>{row.stores.map(c=><td key={c.store}>{c.cost===null?<small>{c.reason}</small>:money(c.cost)}</td>)}</tr>)}</tbody></table></div><h3>Выбранные покупки</h3><div className="basket-table-wrap"><table className="basket-table"><thead><tr><th>Продукт</th><th>Нужно / дома</th><th>Купить</th><th>Стоимость</th></tr></thead><tbody>{basket.rows.map(row=><tr key={row.foodId}><td><strong>{row.name}</strong>{row.offer&&<small>{storeName(row.offer.store)} · {offerOrigin(row.offer)}{row.offer.loyaltyRequired?(row.offer.kind==='official-search'?' · условия скидки уточнить':' · по карте'):''}</small>}</td><td>{qty(row.required)} / {qty(row.pantry)} {row.unit}</td><td>{row.offer?(row.offer.variableWeight?qty(row.packs)+' кг':row.packs+' уп. × '+qty(row.offer.packQuantity)+' '+row.unit):qty(row.toBuy)+' '+row.unit}</td><td>{row.cost===null?<span className="unpriced">Нет цены</span>:money(row.cost)}{row.offer?.url&&<a href={row.offer.url} target="_blank" rel="noopener noreferrer" aria-label="Посмотреть товар"><ArrowUpRight size={14}/></a>}</td></tr>)}</tbody></table></div><p className="planner-help">{basket.missing && !basket.knownCost ? 'Подходящих цен пока нет.' : 'Известные покупки на ' + money(basket.knownCost) + '.'} Поездки: {money(basket.tripCost)}. Без цены: {basket.missing}. {basket.missing?'Общая сумма и соблюдение бюджета пока не подтверждены.':'Сумма проверена по доступным предложениям.'}</p><button className="secondary" onClick={()=>setModal('offers')}>Добавить цены магазинов</button></Dialog>}
 {slot&&group&&plan&&<Dialog busy={busy} error={error} title={mealNames[slot.meal]+' · '+dateLabel(addDays(plan.startDate,slot.day))} onClose={()=>setModal(null)}><div className="recipe-variants">{group.options.length > 1 && group.options.map((r,i)=><button key={r.id} className={group.selected===i?'selected':''} disabled={busy||!canEdit} onClick={()=>void action({action:'choose',groupId:group.id,selected:i})}><span className="option-image"><DishArt recipe={r}/></span><strong>{r.name}</strong><small>{r.time} мин</small></button>)}</div><RecipeContent plan={plan} slot={slot}/>{group.days.length>1&&<p className="planner-help">Одна готовка на {group.days.length} дня: {group.days.map(d=>dateLabel(addDays(plan.startDate,d))).join(', ')}. Замена блюда меняет всю партию и автоматически пересчитывает покупки.</p>}{canEdit&&<button className="primary wide" disabled={busy} onClick={()=>void action({action:'replace',groupId:group.id})}><RefreshCw size={17}/>Поменять блюдо с ИИ</button>}</Dialog>}
 </div>;
}
function RecipeContent({plan,slot}:{plan:SavedPlan;slot:MealSlot}){
 const g=plan.data.groups.find(g=>g.id===slot.groupId)!,r=g.options[g.selected],servings=g.portionPerDay*g.days.length,leftover=g.days[0]!==slot.day;
 return <div className="menu-recipe"><div className="menu-recipe-heading"><span className="option-image"><DishArt recipe={r}/></span><div><h3>{r.name}</h3><p><Clock size={14}/> {r.time} мин · {qty(servings)} порц. на всю партию · {r.origin==='deepseek'?'DeepSeek':'встроенный рецепт'}</p></div></div>{leftover&&<p className="planner-success">Сегодня используется заготовка от {dateLabel(addDays(plan.startDate,g.days[0]))}. Новые ингредиенты для неё в покупки не добавляются.</p>}<h4>Ингредиенты на всю готовку</h4><div className="menu-ingredients">{r.ingredients.map((i,n)=><div key={i.foodId+'-'+n}><span>{foodMap.get(i.foodId)?.name}</span><strong>{qty(i.quantity*servings)} {foodMap.get(i.foodId)?.unit}</strong></div>)}</div><h4>Как приготовить</h4><ol className="menu-recipe-steps">{r.steps.map((s,i)=><li key={i}>{s}</li>)}</ol><p className="planner-help">Шаги описывают способ приготовления; количества выше уже пересчитаны на семью. Увеличенная партия может потребовать больше времени и посуду большего объёма.</p>{plan.data.profile.members.some(m=>m.age<5&&m.meals.includes(slot.meal))&&<p className="storage-note">Для детей младше 5 лет измельчайте орехи и подавайте пищу в подходящей возрасту форме. <a href="https://www.nhs.uk/baby/weaning-and-feeding/foods-to-avoid-giving-babies-and-young-children/" target="_blank" rel="noopener noreferrer">Рекомендации NHS</a>.</p>}{g.days.length>1&&<p className="storage-note">Разделите на небольшие ёмкости и уберите в холодильник в течение 2 часов. Храните при температуре до 4 °C не дольше {r.storageDays} дней; разогревайте до 74 °C. Условия упаковки и состояние продукта имеют приоритет. <a href="https://www.fsis.usda.gov/food-safety/safe-food-handling-and-preparation/food-safety-basics/steps-keep-food-safe" target="_blank" rel="noopener noreferrer">Правила хранения USDA</a>.</p>}</div>;
}
