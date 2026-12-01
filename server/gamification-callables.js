const REGION='europe-west3';
const CATALOG=[
{id:'add_travel',title:'Добавить путешествие',icon:'bi-airplane',xp:80,action:'add_travel',target:1},
{id:'add_restaurant',title:'Добавить ресторан',icon:'bi-shop',xp:60,action:'add_restaurant',target:1},
{id:'add_movie',title:'Посмотреть фильм',icon:'bi-film',xp:50,action:'add_movie',target:1},
{id:'add_book',title:'Добавить книгу',icon:'bi-book',xp:55,action:'add_book',target:1},
{id:'add_dream',title:'Записать мечту',icon:'bi-star',xp:45,action:'add_dream',target:1},
{id:'rate_3',title:'Оценить 3 любых элемента',icon:'bi-star-fill',xp:70,action:'rate',target:3},
{id:'write_review',title:'Написать рецензию',icon:'bi-pencil',xp:60,action:'review',target:1},
{id:'add_friend',title:'Добавить друга',icon:'bi-person-plus',xp:100,action:'add_friend',target:1},
{id:'send_5_messages',title:'Отправить 5 сообщений',icon:'bi-chat',xp:40,action:'send_message',target:5}
];
const DAY=()=>new Date().toISOString().slice(0,10);
const ACTION_XP=Object.freeze({add_travel:50,add_restaurant:30,add_movie:20,add_book:25,add_dream:15,complete_dream:100,review:10,add_friend:40,send_message:1});
function levelFromXP(xp){let level=1,total=0;while(total+level*100+50<=xp){total+=level*100+50;level++;}const needed=level*100+50;return{level,currentLevelXP:needed,totalLevelXP:xp-total,progress:Math.min(100,Math.round((xp-total)/needed*100))};}
function seededTasks(uid,date){let seed=0;for(const c of uid+'|'+date)seed=(seed*31+c.charCodeAt(0))>>>0;const items=[...CATALOG];for(let i=items.length-1;i>0;i--){seed=(seed*1664525+1013904223)>>>0;const j=seed%(i+1);[items[i],items[j]]=[items[j],items[i]];}return items.slice(0,3).map(t=>({...t,progress:0,completed:false,claimed:false}));}
async function ensureDailyTaskInTransaction(tx,db,uid,now){
 const date=DAY();const ref=db.collection('users').doc(uid).collection('dailyTasks').doc('current');const snap=await tx.get(ref);
 if(snap.exists&&snap.get('date')===date)return{ref,data:snap.data()};
 const data={date,tasks:seededTasks(uid,date),allCompleted:false,bonusClaimed:false,updatedAt:now};
 tx.set(ref,data);return{ref,data};
}
function achievementAwards(stats,current,now){
 const definitions=[
 ['first_travel',stats.travels||0,[1,5,15,30],['Первопроходец','Путешественник','Глобтроттер','Вокруг света'],'travels','✈️'],
 ['first_movie',stats.movies||0,[1,10,50,100],['Зритель','Киноман','Кинокритик','Спилберг'],'movies','🎬'],
 ['first_restaurant',stats.restaurants||0,[1,10,25],['Дегустатор','Гурман','Ресторанный критик'],'restaurants','🍽️'],
 ['first_book',stats.books||0,[1,10,25,50],['Читатель','Книжный червь','Библиотекарь','Писатель'],'books','📚'],
 ['first_dream',stats.dreams||0,[1,5],['Мечтатель','Визионер'],'dreams','⭐'],
 ['first_friend',stats.friends||0,[1,5,15],['Друг','Душа компании','Социальный магнат'],'friends','👥']
 ];
 const out=Array.isArray(current)?[...current]:[];
 for(const[id,value,thresholds,titles,category,emoji]of definitions){const existing=out.find(x=>x.id===id);const old=existing?.level||0;let level=old;for(let i=0;i<thresholds.length;i++)if(value>=thresholds[i])level=Math.max(level,i+1);if(level>old){const item={id,icon:'',emoji,title:titles[level-1],description:`Достигнут уровень ${level}`,level,category,awardedAt:new Date().toISOString()};const index=out.findIndex(x=>x.id===id);if(index>=0)out[index]=item;else out.push(item);}}
 const dreamExisting=out.find(x=>x.id==='first_dream');if((stats.dreamsCompleted||0)>=3&&(dreamExisting?.level||0)<3){const item={id:'first_dream',icon:'bi-star',emoji:'⭐',title:'Творец',description:'Сбылось 3 мечты',level:3,category:'dreams',awardedAt:new Date().toISOString()};const index=out.findIndex(x=>x.id==='first_dream');if(index>=0)out[index]=item;else out.push(item);}
 const total=['travels','restaurants','movies','books','dreams'].reduce((n,k)=>n+(stats[k]||0),0);
 if(total>=7&&!out.some(x=>x.id==='perfect_week'))out.push({id:'perfect_week',icon:'bi-calendar-check',emoji:'📅',title:'Продуктивный',description:'Добавлено 7+ элементов',level:1,category:'special',awardedAt:new Date().toISOString()});
 if(['travels','restaurants','movies','books','dreams'].every(k=>(stats[k]||0)>0)&&!out.some(x=>x.id==='collector'))out.push({id:'collector',icon:'bi-collection',emoji:'🏆',title:'Коллекционер',description:'Во всех категориях есть хотя бы один элемент',level:1,category:'special',awardedAt:new Date().toISOString()});
 return out;
}
export async function recordVerifiedGamificationEvent(db,uid,action,eventId,FieldValue){
 if(!uid||!action||!eventId)return;
 const userRef=db.collection('users').doc(uid);const eventRef=userRef.collection('gamificationEvents').doc(String(eventId).replace(/[^A-Za-z0-9_-]/g,'_').slice(0,140));
 await db.runTransaction(async tx=>{const [eventSnap,userSnap]=await Promise.all([tx.get(eventRef),tx.get(userRef)]);if(eventSnap.exists)return;
 const now=FieldValue.serverTimestamp();const {ref,data}=await ensureDailyTaskInTransaction(tx,db,uid,now);
 const tasks=data.tasks.map(t=>{if(t.action!==action||t.completed)return t;const progress=Math.min(t.target,(t.progress||0)+1);return{...t,progress,completed:progress>=t.target};});
 tx.set(ref,{tasks,allCompleted:tasks.every(t=>t.completed),updatedAt:now},{merge:true});
 tx.create(eventRef,{action,createdAt:now});
 const user=userSnap.exists?userSnap.data():{};const stats=user.stats||{};const achievements=achievementAwards(stats,user.achievements,now);
 const gained=ACTION_XP[action]||0;const currentXP=Number.isSafeInteger(stats.xp)?stats.xp:0;const nextXP=currentXP+gained;const level=levelFromXP(nextXP);
 const achievementChanged=achievements.length!==(user.achievements||[]).length||achievements.some((a,i)=>a.level!==(user.achievements||[])[i]?.level);
 if(gained>0||achievementChanged)tx.set(userRef,{...(gained>0?{stats:{xp:nextXP,level:level.level}}:{}),...(achievementChanged?{achievements}:{})},{merge:true});
 });
}
export function createGamificationCallables({onCall,HttpsError,getFirestore,FieldValue}){
 const options={region:REGION,enforceAppCheck:true};
 const getMyDailyTasksV1=onCall(options,async request=>{const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Требуется вход');if(request.data&&(!request.data||typeof request.data!=='object'||Array.isArray(request.data)||Object.keys(request.data).length))throw new HttpsError('invalid-argument','Параметры чтения заданий не поддерживаются');const db=getFirestore(),ref=db.collection('users').doc(uid).collection('dailyTasks').doc('current');let data;await db.runTransaction(async tx=>{const now=FieldValue.serverTimestamp();const current=await ensureDailyTaskInTransaction(tx,db,uid,now);data=current.data;});return{...data};});
 const claimMyDailyTaskV1=onCall(options,async request=>{const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Требуется вход');if(!request.data||typeof request.data!=='object'||Array.isArray(request.data)||Object.keys(request.data).length!==1||!Object.hasOwn(request.data,'taskId'))throw new HttpsError('invalid-argument','Некорректный запрос награды');const taskId=request.data.taskId;if(typeof taskId!=='string'||!CATALOG.some(t=>t.id===taskId))throw new HttpsError('invalid-argument','Неизвестное задание');const db=getFirestore(),userRef=db.collection('users').doc(uid);let result;
 await db.runTransaction(async tx=>{const now=FieldValue.serverTimestamp();const userSnap=await tx.get(userRef);const{ref,data}=await ensureDailyTaskInTransaction(tx,db,uid,now);const task=data.tasks.find(t=>t.id===taskId);if(!task||!task.completed||task.claimed)throw new HttpsError('failed-precondition','Задание ещё не выполнено или награда уже получена');const user=userSnap.exists?userSnap.data():{};const stats=user.stats||{};const xp=(Number.isSafeInteger(stats.xp)?stats.xp:0)+task.xp;const level=levelFromXP(xp);const tasks=data.tasks.map(t=>t.id===taskId?{...t,claimed:true}:t);tx.set(ref,{tasks,updatedAt:now},{merge:true});tx.set(userRef,{stats:{xp,level:level.level}},{merge:true});result={xpGained:task.xp,totalXP:xp,...level};});return{success:true,...result};});
 const claimMyDailyBonusV1=onCall(options,async request=>{const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Требуется вход');if(request.data&&(!request.data||typeof request.data!=='object'||Array.isArray(request.data)||Object.keys(request.data).length))throw new HttpsError('invalid-argument','Параметры бонуса не поддерживаются');const db=getFirestore(),userRef=db.collection('users').doc(uid);await db.runTransaction(async tx=>{const now=FieldValue.serverTimestamp();const userSnap=await tx.get(userRef);const{ref,data}=await ensureDailyTaskInTransaction(tx,db,uid,now);if(!data.tasks.every(t=>t.completed)||data.bonusClaimed)throw new HttpsError('failed-precondition','Бонус пока недоступен или уже получен');const user=userSnap.exists?userSnap.data():{};const stats=user.stats||{};const xp=(Number.isSafeInteger(stats.xp)?stats.xp:0)+150;const level=levelFromXP(xp);tx.set(ref,{bonusClaimed:true,updatedAt:now},{merge:true});tx.set(userRef,{stats:{xp,level:level.level}},{merge:true});});return{success:true,xpGained:150};});
 return Object.freeze({getMyDailyTasksV1,claimMyDailyTaskV1,claimMyDailyBonusV1});
}
