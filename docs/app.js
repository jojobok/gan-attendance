// שעון נוכחות | גן ילדי ישראל — אפליקציה מחוברת ל-Supabase.
// שעת כל דיווח נקבעת בשרת. הרשאות נאכפות בשרת (RLS + פונקציות). הקוד כאן הוא ממשק בלבד.
{
const TZ='Asia/Jerusalem', DOMAIN='gan.local';
const cfg=window.GAN_CONFIG||{};
const sb=window.supabase.createClient(cfg.supabaseUrl,cfg.supabaseKey,{auth:{persistSession:true,autoRefreshToken:true}});
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad2=n=>String(n).padStart(2,'0');
const P=new Intl.DateTimeFormat('en-GB',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function il(ms){const p={};for(const x of P.formatToParts(new Date(ms)))p[x.type]=x.value;return{date:`${p.year}-${p.month}-${p.day}`,time:`${p.hour}:${p.minute}`,sec:p.second}}
const HD=new Intl.DateTimeFormat('he-IL',{timeZone:TZ,weekday:'long',day:'numeric',month:'long',year:'numeric'});
const HS=new Intl.DateTimeFormat('he-IL',{timeZone:'UTC',weekday:'short',day:'numeric',month:'numeric'});
const HM=new Intl.DateTimeFormat('he-IL',{timeZone:'UTC',month:'long',year:'numeric'});
const wd=d=>new Date(d+'T12:00:00Z').getUTCDay();
const shortDay=d=>HS.format(new Date(d+'T12:00:00Z'));
const monthName=ym=>HM.format(new Date(ym+'-15T12:00:00Z'));
const mins=t=>{const[h,m]=String(t).split(':').map(Number);return h*60+m};
const hm=m=>{m=Math.round(m);return`${Math.floor(m/60)}:${pad2(m%60)}`};
const tOf=ms=>ms?il(ms).time:'';
const today=()=>il(Date.now()).date;
const isWork=d=>wd(d)<=4;
function addDays(d,n){const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)}
const ymAdd=(ym,n)=>{const[y,m]=ym.split('-').map(Number);const d=new Date(Date.UTC(y,m-1+n,15));return d.toISOString().slice(0,7)};
const lastDay=ym=>addDays(ymAdd(ym,1)+'-01',-1);

/* ---------- state ---------- */
let S={emps:[],shifts:[],corr:[],abs:[],audit:[],settings:{}}, me=null, mgrTab='today', loadedFrom=null;
const emp=id=>S.emps.find(e=>e.id===id)||{id,name:'—',role:'',start:null};
const meP=()=>emp(me);
const openShift=id=>S.shifts.find(s=>s.emp===id&&!s.out&&s.status!=='rejected'&&s.date===today());
const absOn=(id,d)=>S.abs.find(a=>a.emp===id&&d>=a.from&&d<=a.to);
const lateBy=sh=>{const e=emp(sh.emp);if(!e.start||!sh.in)return 0;const l=mins(tOf(sh.in))-mins(e.start);return l>(S.settings.grace??10)?l:0};
const dur=sh=>sh.status!=='rejected'&&sh.in&&sh.out?Math.max(0,(sh.out-sh.in)/6e4):0;
const ms=v=>v?Date.parse(v):null;
const mapShift=r=>({id:r.id,emp:r.emp_id,date:r.work_date,in:ms(r.clock_in),out:ms(r.clock_out),inLoc:r.in_loc,outLoc:r.out_loc,status:r.status,note:r.emp_note||'',edited:r.edited});
const ERR=e=>{const m=String(e?.message||e||'');if(/fetch|network|Failed/i.test(m))return'אין חיבור לאינטרנט. הפעולה לא נשלחה, נסי שוב.';return m||'אירעה שגיאה'};

async function q(p){const{data,error}=await p;if(error)throw error;return data}
async function loadShifts(from,to){
  let rows=[],i=0;
  for(;;){const d=await q(sb.from('shifts').select('*').gte('work_date',from).lte('work_date',to).order('clock_in').range(i,i+999));rows=rows.concat(d);if(d.length<1000)break;i+=1000}
  S.shifts=S.shifts.filter(s=>s.date<from||s.date>to).concat(rows.map(mapShift));
}
async function load(){
  const admin=meP().admin;
  const [profiles,settings,corr,abs]=await Promise.all([
    q(sb.from('profiles').select('*').order('full_name')),
    q(sb.from('gan_settings').select('*').maybeSingle()),
    q(sb.from('correction_requests').select('*').order('created_at',{ascending:false}).limit(200)),
    q(sb.from('absences').select('*').gte('to_date',addDays(today(),-400)))]);
  S.emps=profiles.map(p=>({id:p.id,name:p.full_name,role:p.job_title,admin:p.is_admin,start:p.planned_start?p.planned_start.slice(0,5):null,active:p.active,phone:p.login_phone}));
  S.settings=settings?{address:settings.address,lat:settings.lat,lng:settings.lng,radius:settings.radius_m,grace:settings.grace_min}:{address:'',lat:null,lng:null,radius:150,grace:10};
  S.corr=corr.map(c=>({id:c.id,emp:c.emp_id,date:c.work_date,kind:c.kind,inT:c.req_in?.slice(0,5)||'',outT:c.req_out?.slice(0,5)||'',reason:c.reason,status:c.status,by:c.decided_by,note:c.decision_reason||'',at:ms(c.created_at)}));
  S.abs=abs.map(a=>({id:a.id,emp:a.emp_id,from:a.from_date,to:a.to_date,type:a.kind,note:a.note||''}));
  loadedFrom=ymAdd(today().slice(0,7),-2)+'-01';
  await loadShifts(loadedFrom,today());
  if(admin){
    const au=await q(sb.from('audit_log').select('*').order('at',{ascending:false}).limit(300));
    S.audit=au.map(a=>({at:ms(a.at),by:emp(a.actor_id).name,emp:a.emp_id?emp(a.emp_id).name:'—',action:a.action,details:fmtDetails(a.details),reason:a.reason}));
  }
}
function fmtDetails(d){
  if(!d||typeof d!=='object')return d==null?'':String(d);
  const sh=x=>x&&x.clock_in?`${x.work_date} ${tOf(ms(x.clock_in))}–${x.clock_out?tOf(ms(x.clock_out)):'?'}`:'';
  if(d.before!==undefined||d.after!==undefined){
    const b=typeof d.before==='object'?sh(d.before):d.before, a=typeof d.after==='object'?sh(d.after):d.after;
    return [b||'אין',a].filter(x=>x!==undefined&&x!==null).join(' ← ');
  }
  if(d.from_date)return `${d.from_date} – ${d.to_date}`;
  if(d.name)return d.name;
  return '';
}
async function refresh(){try{await load()}catch(e){toast(ERR(e))}render()}

/* ---------- sheet & toast ---------- */
function sheet(h){$('#sheet').innerHTML=h;$('#veil').classList.remove('hide');const f=$('#sheet [autofocus]');f&&f.focus()}
function close(){$('#veil').classList.add('hide')}
$('#veil').addEventListener('click',e=>{if(e.target.id==='veil')close()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
function bindX(){const x=$('#sheet [data-s=x]');if(x)x.onclick=()=>{close();render()}}
function toast(m){sheet(`<div class="center"><div class="ok w">!</div><h2>${esc(m)}</h2><button class="btn pri" style="width:100%" data-s="x" autofocus>סגירה</button></div>`);bindX()}
function busy(m){sheet(`<div class="center"><h2>${esc(m)}</h2><p class="mute">רגע אחד</p></div>`)}

/* ---------- login ---------- */
let pin='', phone='';
try{phone=localStorage.getItem('gan-phone')||''}catch(e){}
function login(msg=''){
  $('#outBtn').classList.add('hide');
  $('#app').innerHTML=`<div class="narrow"><h2>כניסה לשעון הנוכחות</h2>
  <div class="f"><label for="ph">מספר הטלפון שלך</label><input id="ph" type="tel" inputmode="numeric" autocomplete="username" placeholder="05XXXXXXXX" value="${esc(phone)}" style="direction:ltr;text-align:right;font-size:22px"></div>
  <p class="center" style="margin:14px 0 0">הקוד האישי שלך (6 ספרות)</p>
  <div class="pin">${[0,1,2,3,4,5].map(i=>`<span style="width:42px">${pin.length>i?'●':''}</span>`).join('')}</div>
  <p class="err center" id="pinErr">${esc(msg)}</p>
  <div class="pad">${[1,2,3,4,5,6,7,8,9,'',0,'⌫'].map(k=>k===''?'<span></span>':`<button data-k="${k}" aria-label="${k==='⌫'?'מחיקה':k}">${k}</button>`).join('')}</div>
  <p class="center mute" style="font-size:15px">שכחת את הקוד? דקלה יכולה לתת לך קוד חדש.</p>
  <p class="center"><button class="link" data-act="privacy">מדיניות פרטיות</button></p></div>`;
  $('#ph').oninput=e=>{phone=e.target.value.replace(/\D/g,'').slice(0,10);e.target.value=phone};
}
async function tryLogin(){
  if(!/^05\d{8}$/.test(phone)){pin='';login('יש להקליד מספר טלפון מלא (10 ספרות)');return}
  busy('נכנסים…');
  const{error}=await sb.auth.signInWithPassword({email:`${phone}@${DOMAIN}`,password:pin});
  pin='';close();
  if(error){login(/fetch|network/i.test(error.message)?'אין חיבור לאינטרנט':'מספר הטלפון או הקוד שגויים');return}
  try{localStorage.setItem('gan-phone',phone)}catch(e){}
  boot();
}
$('#app').addEventListener('click',e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.k!==undefined){
    if(b.dataset.k==='⌫')pin=pin.slice(0,-1);else if(pin.length<6)pin+=b.dataset.k;
    if(pin.length===6){tryLogin();return}
    document.querySelectorAll('.pin span').forEach((s,i)=>s.textContent=pin.length>i?'●':'');return}
  const a=b.dataset.act;if(a&&ACT[a])ACT[a](b);
});
$('#outBtn').onclick=async()=>{await sb.auth.signOut();me=null;S={emps:[],shifts:[],corr:[],abs:[],audit:[],settings:{}};login()};

/* ---------- employee ---------- */
let tick=null;
function empView(box){
  const e=meP(),o=openShift(me),t=today(),todays=S.shifts.filter(s=>s.emp===me&&s.date===t&&s.status!=='rejected'),last=todays.at(-1);
  let st='עדיין לא התחלת עבודה היום';
  if(o)st=`במשמרת מאז ${tOf(o.in)}`;else if(last)st=`סיימת היום ב-${tOf(last.out)} · ${hm(dur(last))} שעות`;
  const ab=absOn(me,t);
  const old=S.shifts.find(s=>s.emp===me&&!s.out&&s.date<t&&s.status!=='rejected'&&!S.corr.some(c=>c.emp===me&&c.date===s.date&&c.status==='pending'));
  const pend=S.corr.filter(c=>c.emp===me&&c.status==='pending').length+S.shifts.filter(s=>s.emp===me&&s.status==='pending').length;
  box.innerHTML=`<div class="narrow">
  <section class="face"><div class="nm">${esc(e.name)}</div><div class="dt">${HD.format(new Date())}</div>
  <div class="clock" id="clk">--:--</div>
  <div class="state">${ab?`היום רשום: ${esc(ab.type)} · `:''}${esc(st)}</div></section>
  <button class="big start" data-act="clockIn" ${o?'disabled':''}>התחלת עבודה</button>
  <button class="big stop" data-act="clockOut" ${o?'':'disabled'}>סיום עבודה</button>
  <div class="row2"><button class="btn" data-act="myHours">השעות שלי</button><button class="btn" data-act="fixReq">בקשת תיקון שעות</button></div>
  ${old?`<p class="center" style="margin-top:14px"><span class="tag r">חסרה שעת סיום ב${shortDay(old.date)}</span> <button class="link" data-act="fixReq">לבקש תיקון</button></p>`:''}
  ${pend?`<p class="center" style="margin-top:14px"><span class="tag y">${pend===1?'בקשה אחת ממתינה':pend+' בקשות ממתינות'} לאישור</span></p>`:''}
  <p class="center"><button class="link" data-act="privacy">איך משתמשים במיקום שלי? מדיניות פרטיות</button></p></div>`;
  const draw=()=>{const c=$('#clk');if(!c){clearInterval(tick);return}const x=il(Date.now());c.innerHTML=`${x.time}<small>${x.sec}</small>`};
  clearInterval(tick);draw();tick=setInterval(draw,1000);
}
function getPos(){
  // נקרא רק ברגע הלחיצה. אין מעקב רציף או ברקע. הקואורדינטות נשלחות לשרת לחישוב בלבד ולא נשמרות.
  return new Promise(res=>{
    if(!navigator.geolocation)return res(null);
    navigator.geolocation.getCurrentPosition(p=>res({lat:p.coords.latitude,lng:p.coords.longitude,acc:p.coords.accuracy}),()=>res(null),{enableHighAccuracy:true,timeout:12000,maximumAge:0});
  });
}
function explainLoc(next){
  let ok=false;try{ok=localStorage.getItem('gan-loc-ok')==='1'}catch(e){}
  if(ok)return next();
  sheet(`<h2>בדיקת מיקום קצרה</h2><p>כשאת לוחצת על כניסה או יציאה, הטלפון בודק פעם אחת אם את בגן.</p>
  <ul><li>אין מעקב רציף ואין מעקב ברקע.</li><li>המיקום עצמו לא נשמר. נשמר רק אם הוא אומת או לא.</li><li>אם הבדיקה לא מצליחה, הדיווח נשמר ונשלח לאישור דקלה.</li></ul>
  <p class="mute">הטלפון עשוי לשאול "לאפשר מיקום?". בחרי "אפשר".</p>
  <button class="btn pri" style="width:100%" data-s="go" autofocus>הבנתי, אפשר להמשיך</button>`);
  $('#sheet [data-s=go]').onclick=()=>{try{localStorage.setItem('gan-loc-ok','1')}catch(e){}next()};
}
async function punch(kind){
  busy('בודקים מיקום…');
  const pos=await getPos();
  busy('שולחים דיווח…');
  const{data,error}=await sb.rpc(kind==='in'?'clock_in':'clock_out',{p_lat:pos?.lat??null,p_lng:pos?.lng??null,p_acc:pos?.acc??null});
  if(error){await load().catch(()=>{});render();toast(ERR(error));return}
  const sh=mapShift(data), ok=(kind==='in'?sh.inLoc:sh.outLoc)==='ok', t=tOf(kind==='in'?sh.in:sh.out);
  const word=kind==='in'?'התחלת העבודה נרשמה':'סיום העבודה נרשם';
  await load().catch(()=>{});
  if(ok){sheet(`<div class="center"><div class="ok">✓</div><h2>${word}</h2><p style="font-size:22px"><b class="t">${t}</b></p>${kind==='out'?`<p>עבדת היום ${hm(dur(sh))} שעות</p>`:''}<button class="btn pri" style="width:100%" data-s="x" autofocus>סגירה</button></div>`);bindX();return}
  const why=pos?'נראה שאת לא בטווח הגן':'לא התקבלה הרשאת מיקום';
  sheet(`<div class="center"><div class="ok w">!</div><h2>${word} · ממתין לאישור</h2><p><b class="t">${t}</b> · ${why}</p></div>
  <p>הדיווח <b>לא נמחק</b>. דקלה תאשר אותו. אפשר להוסיף הסבר קצר:</p>
  <div class="f"><label for="why">הסבר (לא חובה)</label><input id="why" maxlength="300" placeholder="למשל: הייתי בחצר, הטלפון לא קלט"></div>
  <button class="btn pri" style="width:100%" data-s="send">שליחה לדקלה</button>`);
  $('#sheet [data-s=send]').onclick=async()=>{const n=$('#why').value.trim();if(n)await sb.rpc('set_my_note',{p_id:sh.id,p_note:n});close();refresh()};
}
function monthRows(id,ym){
  const days=[],t=today();
  for(let d=ym+'-01';d.slice(0,7)===ym&&d<=t;d=addDays(d,1)){
    const sh=S.shifts.filter(s=>s.emp===id&&s.date===d),ab=absOn(id,d);
    if(!sh.length&&!isWork(d)&&!ab)continue;
    days.push({d,sh,ab});
  }
  return days;
}
function sumMonth(id,ym){let tot=0,late=0,miss=0,days=0;for(const r of monthRows(id,ym)){const v=r.sh.filter(s=>s.status!=='rejected');if(v.length)days++;for(const s of v){tot+=dur(s);if(lateBy(s))late++;if(!s.out&&r.d<today())miss++}if(!v.length&&!r.ab&&isWork(r.d)&&r.d<today()&&emp(id).start)miss++}return{tot,late,miss,days}}
const statusTags=x=>`${lateBy(x)?`<span class="tag r">איחור ${lateBy(x)} דק'</span> `:''}${x.status==='pending'?'<span class="tag y">ממתין לאישור</span> ':''}${x.status==='rejected'?'<span class="tag r">נדחה</span> ':''}${x.edited?'<span class="tag b">תוקן ידנית</span>':''}`;
const ACT={
  clockIn:()=>{if(openShift(me))return toast('כבר יש לך משמרת פתוחה');explainLoc(()=>punch('in'))},
  clockOut:()=>{if(!openShift(me))return toast('אין משמרת פתוחה');explainLoc(()=>punch('out'))},
  privacy:()=>privacy(),
  myHours:()=>{
    const ym=today().slice(0,7),rows=monthRows(me,ym),s=sumMonth(me,ym);
    sheet(`<h2>השעות שלי · ${monthName(ym)}</h2><div class="kpis"><div class="kpi"><b>${hm(s.tot)}</b><span>שעות החודש</span></div><div class="kpi"><b>${s.days}</b><span>ימי עבודה</span></div></div>
    <div class="scroll"><table><thead><tr><th>יום</th><th class="n">כניסה</th><th class="n">יציאה</th><th class="n">שעות</th></tr></thead><tbody>
    ${rows.slice().reverse().map(r=>r.sh.length?r.sh.map(x=>`<tr><td>${shortDay(r.d)} ${x.status==='pending'?'<span class="tag y">ממתין</span>':x.status==='rejected'?'<span class="tag r">נדחה</span>':''}</td><td class="n">${tOf(x.in)}</td><td class="n">${x.out?tOf(x.out):'<span class="tag r">חסר</span>'}</td><td class="n">${x.out?hm(dur(x)):'–'}</td></tr>`).join(''):`<tr><td>${shortDay(r.d)}</td><td colspan="3" class="mute">${r.ab?esc(r.ab.type):r.d===today()?'עוד לא דווח':'אין דיווח'}</td></tr>`).join('')||'<tr><td colspan="4" class="mute">אין עדיין דיווחים החודש</td></tr>'}
    </tbody></table></div><button class="btn" style="width:100%;margin-top:14px" data-s="x">סגירה</button>`);bindX();
  },
  fixReq:()=>{
    const t=today();
    sheet(`<h2>בקשת תיקון שעות</h2><p class="mute">דקלה תקבל את הבקשה ותאשר או תדחה.</p>
    <div class="f"><label for="fd">תאריך</label><input id="fd" type="date" value="${t}" max="${t}"></div>
    <div class="f"><label for="fk">מה צריך לתקן?</label><select id="fk"><option value="in">שעת התחלה</option><option value="out">שעת סיום</option><option value="both">שכחתי לדווח את כל היום</option></select></div>
    <div class="grid2"><div class="f"><label for="fi">שעת התחלה</label><input id="fi" type="time"></div><div class="f"><label for="fo">שעת סיום</label><input id="fo" type="time"></div></div>
    <div class="f"><label for="fr">סיבה</label><textarea id="fr" rows="2" maxlength="500" placeholder="למשל: שכחתי ללחוץ ביציאה"></textarea></div>
    <p class="err" id="fe"></p><div class="row2"><button class="btn" data-s="x">ביטול</button><button class="btn pri" data-s="send">שליחה</button></div>`);
    bindX();
    $('#sheet [data-s=send]').onclick=async()=>{const k=$('#fk').value,i=$('#fi').value,o=$('#fo').value,r=$('#fr').value.trim(),d=$('#fd').value;
      if(!d||d>t)return $('#fe').textContent='יש לבחור תאריך עד היום';
      if((k!=='out'&&!i)||(k!=='in'&&!o))return $('#fe').textContent='יש למלא את השעה';
      if(k==='both'&&mins(o)<=mins(i))return $('#fe').textContent='שעת הסיום צריכה להיות אחרי ההתחלה';
      if(r.length<2)return $('#fe').textContent='יש לכתוב סיבה קצרה';
      const{error}=await sb.from('correction_requests').insert({emp_id:me,work_date:d,kind:k,req_in:k!=='out'?i:null,req_out:k!=='in'?o:null,reason:r});
      if(error)return $('#fe').textContent=ERR(error);
      await load().catch(()=>{});
      sheet(`<div class="center"><div class="ok">✓</div><h2>הבקשה נשלחה לדקלה</h2><button class="btn pri" data-s="x" autofocus>סגירה</button></div>`);bindX()};
  },
};

/* ---------- manager ---------- */
function mgrView(){
  const pend=S.corr.filter(c=>c.status==='pending').length+S.shifts.filter(s=>s.status==='pending').length;
  const tabs=[['today','היום'],['month','שעות וחודשי'],['req','בקשות'],['abs','חופשות והיעדרויות'],['staff','עובדות'],['set','הגדרות ותיעוד'],['me','הדיווח שלי']];
  $('#app').innerHTML=`<nav class="tabs" role="tablist">${tabs.map(([k,l])=>`<button role="tab" data-tab="${k}" aria-selected="${mgrTab===k}">${l}${k==='req'&&pend?`<span class="cnt">${pend}</span>`:''}</button>`).join('')}</nav><section id="pane"></section>`;
  document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>{mgrTab=b.dataset.tab;mgrView()});
  ({today:mToday,month:mMonth,req:mReq,abs:mAbs,staff:mStaff,set:mSet,me:()=>empView($('#pane'))})[mgrTab]();
  if(!S.settings.lat&&mgrTab==='today')$('#pane').insertAdjacentHTML('afterbegin','<p class="req"><b>כדאי להגדיר את מיקום הגן</b> בלשונית "הגדרות ותיעוד" כדי שאימות המיקום יעבוד.</p>');
}
const staffList=()=>S.emps.filter(e=>e.active&&(!e.admin||e.start));
function mToday(){
  const t=today(),nowM=mins(il(Date.now()).time);
  const rows=staffList().map(e=>{const sh=S.shifts.filter(s=>s.emp===e.id&&s.date===t&&s.status!=='rejected'),ab=absOn(e.id,t),o=sh.find(s=>!s.out),l=sh[0]&&lateBy(sh[0]);
    let k,lab;if(o){k='in';lab='במשמרת'}else if(sh.length){k='done';lab='סיימה'}else if(ab){k='off';lab=ab.type}else if(isWork(t)&&e.start&&nowM>mins(e.start)+(S.settings.grace??10)){k='none';lab='טרם דיווחה · באיחור'}else{k='wait';lab='טרם דיווחה'}
    return{e,sh,k,lab,l,pend:sh.some(s=>s.status==='pending')}});
  const c=k=>rows.filter(r=>r.k===k).length;
  $('#pane').innerHTML=`<h2>היום בגן · ${HD.format(new Date())}</h2>
  <div class="kpis"><div class="kpi"><b>${c('in')}</b><span>במשמרת עכשיו</span></div><div class="kpi"><b>${c('done')}</b><span>סיימו עבודה</span></div><div class="kpi"><b>${c('none')+c('wait')}</b><span>טרם דיווחו</span></div><div class="kpi"><b>${rows.filter(r=>r.l).length}</b><span>איחורים היום</span></div><div class="kpi"><b>${c('off')}</b><span>בחופשה / היעדרות</span></div></div>
  ${rows.length?`<div class="cards">${rows.map(r=>`<article class="tc ${r.k}"><b>${esc(r.e.name)}</b> <span class="role">· ${esc(r.e.role)}</span><div><span class="tag ${({in:'g',done:'b',none:'r',off:'y',wait:''})[r.k]}">${esc(r.lab)}</span> ${r.l?`<span class="tag r">איחור ${r.l} דק'</span>`:''} ${r.pend?'<span class="tag y">מיקום לא אומת</span>':''}</div>
  <div class="times"><span>כניסה <b class="t">${r.sh[0]?tOf(r.sh[0].in):'–'}</b></span><span>יציאה <b class="t">${r.sh.at(-1)?.out?tOf(r.sh.at(-1).out):'–'}</b></span></div>
  <div class="mute" style="font-size:14px">שעת התחלה מתוכננת <span class="t">${esc(r.e.start||'–')}</span></div></article>`).join('')}</div>`:'<div class="empty">עדיין אין עובדות במערכת. מוסיפים בלשונית "עובדות".</div>'}
  <p class="center"><button class="btn sm" id="rf">רענון</button></p>`;
  $('#rf').onclick=refresh;
}
let selEmp=null,selYm=null;
function mMonth(){
  selYm=selYm||today().slice(0,7);
  const staff=staffList();selEmp=selEmp&&staff.some(e=>e.id===selEmp)?selEmp:staff[0]?.id;
  if(!selEmp){$('#pane').innerHTML='<div class="empty">אין עובדות להצגה</div>';return}
  const yms=Array.from({length:13},(_,i)=>ymAdd(today().slice(0,7),-i));
  const rows=monthRows(selEmp,selYm),s=sumMonth(selEmp,selYm);
  $('#pane').innerHTML=`<h2>שעות עבודה · ${monthName(selYm)}</h2>
  <div class="scroll"><table><thead><tr><th>עובדת</th><th class="n">ימים</th><th class="n">שעות</th><th class="n">איחורים</th><th class="n">חסרים</th><th></th></tr></thead><tbody>
  ${staff.map(e=>{const x=sumMonth(e.id,selYm);return`<tr><td>${esc(e.name)}</td><td class="n">${x.days}</td><td class="n">${hm(x.tot)}</td><td class="n">${x.late||'–'}</td><td class="n">${x.miss?`<span class="tag r">${x.miss}</span>`:'–'}</td><td class="n"><button class="btn sm" data-emp="${e.id}">פירוט</button></td></tr>`}).join('')}</tbody></table></div>
  <h3>פירוט יומי</h3>
  <div class="bar"><div class="f"><label for="me">עובדת</label><select id="me">${staff.map(e=>`<option value="${e.id}" ${e.id===selEmp?'selected':''}>${esc(e.name)}</option>`).join('')}</select></div>
  <div class="f"><label for="mm">חודש</label><select id="mm">${yms.map(y=>`<option value="${y}" ${y===selYm?'selected':''}>${monthName(y)}</option>`).join('')}</select></div>
  <button class="btn pri" id="xls">הורדת דוח Excel</button><button class="btn" id="addDay">הוספת יום ידנית</button></div>
  <p class="mute">${esc(emp(selEmp).name)}: ${hm(s.tot)} שעות · ${s.days} ימי עבודה · ${s.late} איחורים · ${s.miss} דיווחים חסרים</p>
  <div class="scroll"><table class="stack"><thead><tr><th>תאריך</th><th class="n">כניסה</th><th class="n">יציאה</th><th class="n">שעות</th><th>הערות</th><th></th></tr></thead><tbody>
  ${rows.slice().reverse().map(r=>r.sh.length?r.sh.map(x=>`<tr><td>${shortDay(r.d)}</td><td class="n">${tOf(x.in)}</td><td class="n">${x.out?tOf(x.out):'<span class="tag r">חסר</span>'}</td><td class="n">${x.out?hm(dur(x)):'–'}</td><td>${statusTags(x)}${x.note?` <span class="mute">"${esc(x.note)}"</span>`:''}</td><td class="n"><button class="btn sm" data-edit="${x.id}">עריכה</button></td></tr>`).join(''):`<tr><td>${shortDay(r.d)}</td><td></td><td></td><td></td><td>${r.ab?`<span class="tag y">${esc(r.ab.type)}</span>`:r.d<today()?'<span class="tag r">אין דיווח</span>':'<span class="tag">טרם דווח</span>'}</td><td class="n"><button class="btn sm" data-addd="${r.d}">הוספה</button></td></tr>`).join('')||'<tr><td colspan="6" class="mute">אין נתונים לחודש הזה</td></tr>'}
  </tbody></table></div>`;
  $('#me').onchange=e=>{selEmp=e.target.value;mMonth()};
  $('#mm').onchange=async e=>{selYm=e.target.value;const f=selYm+'-01';if(f<loadedFrom){busy('טוען…');try{await loadShifts(f,addDays(loadedFrom,-1));loadedFrom=f}catch(err){return toast(ERR(err))}close()}mMonth()};
  $('#pane').querySelectorAll('[data-emp]').forEach(b=>b.onclick=()=>{selEmp=b.dataset.emp;mMonth();$('#me').scrollIntoView({behavior:'smooth'})});
  $('#pane').querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>editShift(S.shifts.find(x=>x.id===b.dataset.edit)));
  $('#pane').querySelectorAll('[data-addd]').forEach(b=>b.onclick=()=>editShift(null,b.dataset.addd));
  $('#addDay').onclick=()=>editShift(null,today());
  $('#xls').onclick=()=>excel(selEmp,selYm);
}
function editShift(x,date){
  const e=emp(x?x.emp:selEmp);
  sheet(`<h2>${x?'עריכת':'הוספת'} דיווח · ${esc(e.name)}</h2>
  <div class="f"><label for="ed">תאריך</label><input id="ed" type="date" value="${x?x.date:date}" max="${today()}"></div>
  <div class="grid2"><div class="f"><label for="ei">כניסה</label><input id="ei" type="time" value="${x?tOf(x.in):(e.start||'')}"></div><div class="f"><label for="eo">יציאה</label><input id="eo" type="time" value="${x&&x.out?tOf(x.out):''}"></div></div>
  <div class="f"><label for="er">סיבת התיקון (חובה, נשמרת בתיעוד)</label><input id="er" placeholder="למשל: שכחה לדווח, אושר טלפונית"></div>
  <p class="err" id="ee"></p><div class="row2">${x?'<button class="btn danger" data-s="del">מחיקת הדיווח</button>':'<button class="btn" data-s="x">ביטול</button>'}<button class="btn pri" data-s="ok">שמירה</button></div>`);
  bindX();
  const reason=()=>{const r=$('#er').value.trim();if(r.length<2)$('#ee').textContent='יש לכתוב סיבה';return r.length<2?'':r};
  $('#sheet [data-s=ok]').onclick=async()=>{const d=$('#ed').value,i=$('#ei').value,o=$('#eo').value,r=reason();if(!r)return;
    if(!d||!i)return $('#ee').textContent='חסרים תאריך או שעת כניסה';if(o&&mins(o)<=mins(i))return $('#ee').textContent='היציאה צריכה להיות אחרי הכניסה';
    const{error}=await sb.rpc('admin_set_shift',{p_id:x?x.id:null,p_emp:e.id,p_date:d,p_in:i,p_out:o||null,p_reason:r});
    if(error)return $('#ee').textContent=ERR(error);close();refresh()};
  const del=$('#sheet [data-s=del]');if(del)del.onclick=async()=>{const r=reason();if(!r)return;const{error}=await sb.rpc('admin_delete_shift',{p_id:x.id,p_reason:r});if(error)return $('#ee').textContent=ERR(error);close();refresh()};
}
function mReq(){
  const loc=S.shifts.filter(s=>s.status==='pending'),cr=S.corr.filter(c=>c.status==='pending'),done=S.corr.filter(c=>c.status!=='pending').slice(0,10);
  const kind={in:'תיקון שעת התחלה',out:'תיקון שעת סיום',both:'דיווח יום שלם'};
  $('#pane').innerHTML=`<h2>בקשות לאישור</h2>
  ${!loc.length&&!cr.length?'<div class="empty">אין בקשות ממתינות. הכל מעודכן.</div>':''}
  ${loc.map(s=>`<div class="req"><b>${esc(emp(s.emp).name)}</b> · <span class="tag y">מיקום לא אומת</span><div>${shortDay(s.date)} · כניסה <b class="t">${tOf(s.in)}</b>${s.out?` · יציאה <b class="t">${tOf(s.out)}</b>`:''}</div>${s.note?`<div class="mute">"${esc(s.note)}"</div>`:''}
  <div class="acts"><input placeholder="סיבת ההחלטה (חובה)" data-r="${s.id}"><button class="btn sm pri" data-ls="${s.id}" data-v="ok">אישור</button><button class="btn sm" data-ls="${s.id}" data-v="no">דחייה</button></div></div>`).join('')}
  ${cr.map(c=>`<div class="req"><b>${esc(emp(c.emp).name)}</b> · <span class="tag b">${kind[c.kind]}</span><div>${shortDay(c.date)}${c.inT?` · התחלה <b class="t">${c.inT}</b>`:''}${c.outT?` · סיום <b class="t">${c.outT}</b>`:''}</div><div class="mute">"${esc(c.reason)}"</div>
  <div class="acts"><input placeholder="סיבת ההחלטה (חובה)" data-r="${c.id}"><button class="btn sm pri" data-cr="${c.id}" data-v="ok">אישור</button><button class="btn sm" data-cr="${c.id}" data-v="no">דחייה</button></div></div>`).join('')}
  ${done.length?`<h3>החלטות אחרונות</h3><div class="scroll"><table class="stack"><thead><tr><th>עובדת</th><th>בקשה</th><th>החלטה</th><th>מאשרת</th><th>סיבה</th></tr></thead><tbody>${done.map(c=>`<tr><td>${esc(emp(c.emp).name)}</td><td>${kind[c.kind]} · ${shortDay(c.date)}</td><td><span class="tag ${c.status==='approved'?'g':'r'}">${c.status==='approved'?'אושר':'נדחה'}</span></td><td>${esc(emp(c.by).name)}</td><td>${esc(c.note)}</td></tr>`).join('')}</tbody></table></div>`:''}`;
  const getR=id=>{const i=$(`[data-r="${id}"]`),v=i.value.trim();if(v.length<2){i.focus();i.placeholder='יש לכתוב סיבה לפני ההחלטה';i.style.borderColor='var(--end)';return''}return v};
  const go=async(fn,args)=>{const{error}=await sb.rpc(fn,args);if(error)return toast(ERR(error));refresh()};
  $('#pane').querySelectorAll('[data-ls]').forEach(b=>b.onclick=()=>{const r=getR(b.dataset.ls);if(r)go('admin_decide_shift',{p_id:b.dataset.ls,p_approve:b.dataset.v==='ok',p_reason:r})});
  $('#pane').querySelectorAll('[data-cr]').forEach(b=>b.onclick=()=>{const r=getR(b.dataset.cr);if(r)go('admin_decide_correction',{p_id:b.dataset.cr,p_approve:b.dataset.v==='ok',p_reason:r})});
}
function mAbs(){
  const staff=staffList(),t=today(),list=S.abs.slice().sort((a,b)=>b.from.localeCompare(a.from));
  $('#pane').innerHTML=`<h2>חופשות והיעדרויות</h2><div class="grid2"><div>
  <div class="f"><label for="ae">עובדת</label><select id="ae">${staff.map(e=>`<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></div>
  <div class="grid2"><div class="f"><label for="af">מתאריך</label><input id="af" type="date" value="${t}"></div><div class="f"><label for="at">עד תאריך</label><input id="at" type="date" value="${t}"></div></div>
  <div class="f"><label for="ay">סוג</label><select id="ay"><option>חופשה</option><option>מחלה</option><option>מילואים</option><option>היעדרות אחרת</option></select></div>
  <div class="f"><label for="an">הערה</label><input id="an"></div><p class="err" id="aerr"></p><button class="btn pri" id="aadd">הוספה</button></div>
  <div>${list.length?`<div class="scroll"><table class="stack"><thead><tr><th>עובדת</th><th>תאריכים</th><th>סוג</th><th>הערה</th><th></th></tr></thead><tbody>${list.map(a=>`<tr><td>${esc(emp(a.emp).name)}</td><td>${shortDay(a.from)}${a.to!==a.from?' – '+shortDay(a.to):''}</td><td><span class="tag y">${esc(a.type)}</span></td><td>${esc(a.note)}</td><td class="n"><button class="btn sm" data-del="${a.id}">הסרה</button></td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">אין היעדרויות רשומות</div>'}</div></div>`;
  $('#aadd').onclick=async()=>{const a={emp_id:$('#ae').value,from_date:$('#af').value,to_date:$('#at').value,kind:$('#ay').value,note:$('#an').value.trim()||null,created_by:me};
    if(!a.emp_id)return $('#aerr').textContent='אין עובדות';if(!a.from_date||!a.to_date||a.to_date<a.from_date)return $('#aerr').textContent='בדקי את התאריכים';
    const{error}=await sb.from('absences').insert(a);if(error)return $('#aerr').textContent=ERR(error);refresh()};
  $('#pane').querySelectorAll('[data-del]').forEach(b=>b.onclick=async()=>{const{error}=await sb.from('absences').delete().eq('id',b.dataset.del);if(error)return toast(ERR(error));refresh()});
}
async function staffFn(body){
  const{data,error}=await sb.functions.invoke('staff',{body});
  if(error){let m=error.message;try{const j=await error.context.json();m=j.error||m}catch(e){}throw new Error(/Failed to send|fetch/i.test(m)?'שירות ניהול העובדות עדיין לא הותקן או שאין חיבור':m)}
  return data;
}
function showCode(name,code){sheet(`<div class="center"><div class="ok">✓</div><h2>הקוד של ${esc(name)}</h2><p style="font-size:44px;font-weight:800;letter-spacing:.1em;direction:ltr" class="t">${esc(code)}</p><p>מסרי לה את הקוד באופן אישי. <b>הוא לא יוצג שוב.</b><br>אם הוא יישכח, אפשר ליצור קוד חדש.</p><button class="btn pri" style="width:100%" data-s="x" autofocus>רשמתי, סגירה</button></div>`);bindX()}
function mStaff(){
  const all=S.emps.slice().sort((a,b)=>(b.active-a.active)||a.name.localeCompare(b.name,'he'));
  $('#pane').innerHTML=`<h2>עובדות</h2><div class="grid2"><div>
  <h3 style="margin-top:0">הוספת עובדת</h3>
  <div class="f"><label for="nn">שם מלא</label><input id="nn" autocomplete="off"></div>
  <div class="f"><label for="np">טלפון נייד (משמש לכניסה)</label><input id="np" type="tel" inputmode="numeric" placeholder="05XXXXXXXX" style="direction:ltr;text-align:right"></div>
  <div class="grid2"><div class="f"><label for="nr">תפקיד</label><select id="nr"><option>סייעת</option><option>גננת</option><option>סייעת צהריים</option><option>אחר</option></select></div><div class="f"><label for="ns">שעת התחלה</label><input id="ns" type="time" value="07:30"></div></div>
  <p class="err" id="nerr"></p><button class="btn pri" id="nadd">הוספה ויצירת קוד כניסה</button></div>
  <div><div class="scroll"><table class="stack"><thead><tr><th>שם</th><th>תפקיד</th><th>טלפון</th><th>מצב</th><th></th></tr></thead><tbody>
  ${all.map(e=>`<tr><td>${esc(e.name)}</td><td>${esc(e.role)}</td><td class="t">${esc(e.phone||'')}</td><td>${e.active?'<span class="tag g">פעילה</span>':'<span class="tag">מושבתת</span>'}${e.admin?' <span class="tag b">מנהלת</span>':''}</td><td class="n">${e.id===me?'':`<button class="btn sm" data-reset="${e.id}">קוד חדש</button> <button class="btn sm" data-tog="${e.id}">${e.active?'השבתה':'הפעלה'}</button>`}</td></tr>`).join('')}
  </tbody></table></div><p class="mute" style="font-size:15px">עובדת מושבתת לא יכולה להיכנס, והנתונים שלה נשמרים.</p></div></div>`;
  $('#nadd').onclick=async()=>{const body={action:'create',name:$('#nn').value.trim(),phone:$('#np').value.replace(/\D/g,''),role:$('#nr').value,start:$('#ns').value||null};
    if(body.name.length<2)return $('#nerr').textContent='יש למלא שם';if(!/^05\d{8}$/.test(body.phone))return $('#nerr').textContent='מספר טלפון לא תקין';
    busy('יוצרים חשבון…');try{const r=await staffFn(body);await load();render();showCode(body.name,r.code)}catch(e){close();$('#nerr').textContent=ERR(e)}};
  $('#pane').querySelectorAll('[data-reset]').forEach(b=>b.onclick=async()=>{const e=emp(b.dataset.reset);busy('יוצרים קוד חדש…');try{const r=await staffFn({action:'reset',emp:e.id});showCode(e.name,r.code)}catch(err){toast(ERR(err))}});
  $('#pane').querySelectorAll('[data-tog]').forEach(b=>b.onclick=async()=>{const e=emp(b.dataset.tog);busy('מעדכנים…');try{await staffFn({action:e.active?'deactivate':'activate',emp:e.id});await refresh()}catch(err){toast(ERR(err))}});
}
function mSet(){
  const g=S.settings,staff=S.emps.filter(e=>e.active);
  $('#pane').innerHTML=`<h2>הגדרות הגן</h2><div class="grid2"><div>
  <div class="f"><label for="sa">כתובת הגן (רחוב, מספר ועיר)</label><input id="sa" value="${esc(g.address)}" placeholder="למשל: הרצל 10, רחובות"></div>
  <button class="btn pri" id="find" style="width:100%">איתור הכתובת במפה</button>
  <div id="hits"></div>
  <div id="map" style="height:260px;border-radius:16px;margin:12px 0;${g.lat?'':'display:none'}"></div>
  <p class="mute" id="maphint" style="font-size:15px;${g.lat?'':'display:none'}">הנקודה הירוקה היא מיקום הגן. אם היא לא מדויקת, לחצי על המקום הנכון במפה.</p>
  <details><summary class="mute">אפשרויות נוספות</summary>
  <button class="btn" id="here" style="width:100%;margin-top:8px">אני עומדת בגן: קבעי את המיקום שלי</button>
  <div class="grid2"><div class="f"><label for="sl">קו רוחב</label><input id="sl" inputmode="decimal" value="${g.lat??''}"></div><div class="f"><label for="sg">קו אורך</label><input id="sg" inputmode="decimal" value="${g.lng??''}"></div></div></details>
  <div class="f"><label for="sr">רדיוס אימות: <b id="srv">${g.radius}</b> מטר</label><input id="sr" type="range" min="50" max="500" step="10" value="${g.radius}"></div>
  <div class="f"><label for="sc">איחור נספר אחרי (דקות)</label><input id="sc" type="number" min="0" max="60" value="${g.grace}"></div>
  <p class="err" id="serr"></p><button class="btn pri" id="ssave">שמירת הגדרות</button> <span id="sok" class="tag g hide">נשמר</span></div>
  <div><h3 style="margin-top:0">שעות התחלה מתוכננות</h3><table><tbody>${staff.map(e=>`<tr><td>${esc(e.name)}<div class="mute" style="font-size:14px">${esc(e.role)}</div></td><td class="n"><input type="time" data-st="${e.id}" value="${e.start||''}" style="border:2px solid var(--line);border-radius:10px;padding:8px;background:var(--bg)"></td></tr>`).join('')}</tbody></table></div></div>
  <h3>תיעוד שינויים ידניים</h3><p class="mute">כל תיקון נשמר עם שם המאשרת, התאריך והסיבה. אי אפשר למחוק את התיעוד.</p>
  <div class="scroll"><table class="stack"><thead><tr><th>מתי</th><th>מאשרת</th><th>עובדת</th><th>פעולה</th><th>פרטים</th><th>סיבה</th></tr></thead><tbody>${S.audit.map(a=>`<tr><td class="t">${il(a.at).date.split('-').reverse().join('.')} ${tOf(a.at)}</td><td>${esc(a.by)}</td><td>${esc(a.emp)}</td><td>${esc(a.action)}</td><td>${esc(a.details)}</td><td>${esc(a.reason)}</td></tr>`).join('')||'<tr><td colspan="6" class="mute">אין עדיין רשומות</td></tr>'}</tbody></table></div>
  <p><button class="link" data-act="privacy">מדיניות פרטיות</button></p>`;
  let map=null,pt=null,ring=null;
  const setPt=(lat,lng,zoom)=>{$('#sl').value=(+lat).toFixed(6);$('#sg').value=(+lng).toFixed(6);showMap(+lat,+lng,zoom)};
  const showMap=async(lat,lng,zoom)=>{
    $('#map').style.display='';$('#maphint').style.display='';
    try{await loadLeaflet()}catch(e){$('#map').style.display='none';return}
    if(!map){map=L.map('map').setView([lat,lng],zoom||17);L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);
      map.on('click',e=>{setPt(e.latlng.lat,e.latlng.lng);$('#serr').textContent='המיקום עודכן. לחצי "שמירת הגדרות".'})}
    else if(zoom)map.setView([lat,lng],zoom);
    pt?pt.setLatLng([lat,lng]):pt=L.circleMarker([lat,lng],{radius:9,color:'#fff',weight:3,fillColor:'#1f9d55',fillOpacity:1}).addTo(map);
    ring?ring.setLatLng([lat,lng]).setRadius(+$('#sr').value):ring=L.circle([lat,lng],{radius:+$('#sr').value,color:'#1f9d55',weight:2,fillOpacity:.12}).addTo(map);
  };
  if(isFinite(g.lat)&&g.lat!==null)showMap(g.lat,g.lng,16);
  $('#sr').oninput=e=>{$('#srv').textContent=e.target.value;ring&&ring.setRadius(+e.target.value)};
  $('#find').onclick=async()=>{const a=$('#sa').value.trim();if(a.length<3)return $('#serr').textContent='יש לכתוב כתובת';
    $('#hits').innerHTML='<p class="mute">מחפשים…</p>';
    try{const r=await fetch('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=il&accept-language=he&q='+encodeURIComponent(a));const j=await r.json();
      if(!j.length){$('#hits').innerHTML='<p class="err">הכתובת לא נמצאה. נסי לכתוב רחוב, מספר ועיר, או לחצי על המיקום במפה.</p>';if(!map)showMap(31.9,34.85,8);return}
      $('#hits').innerHTML=(j.length>1?'<p class="mute">בחרי את הכתובת הנכונה:</p>':'')+j.map((h,i)=>`<button class="btn sm" style="width:100%;text-align:start;margin-bottom:6px" data-hit="${i}">${esc(h.display_name)}</button>`).join('');
      $('#hits').querySelectorAll('[data-hit]').forEach(b=>b.onclick=()=>{const h=j[+b.dataset.hit];setPt(h.lat,h.lon,17);$('#hits').innerHTML='';$('#serr').textContent='נמצא. בדקי שהנקודה במקום הנכון ולחצי "שמירת הגדרות".'});
      if(j.length===1)$('#hits [data-hit]').click();
    }catch(e){$('#hits').innerHTML='<p class="err">החיפוש נכשל. בדקי חיבור לאינטרנט ונסי שוב.</p>'}};
  $('#sl').onchange=$('#sg').onchange=()=>{const a=parseFloat($('#sl').value),b=parseFloat($('#sg').value);if(isFinite(a)&&isFinite(b))showMap(a,b,16)};
  $('#here').onclick=async()=>{busy('מאתרים מיקום…');const p=await getPos();close();if(!p)return $('#serr').textContent='לא התקבל מיקום. יש לאשר הרשאת מיקום בדפדפן.';setPt(p.lat,p.lng,17);$('#serr').textContent=`המיקום נקלט (דיוק כ-${Math.round(p.acc)} מ'). לחצי "שמירת הגדרות".`};
  $('#ssave').onclick=async()=>{const lat=parseFloat($('#sl').value),lng=parseFloat($('#sg').value),addr=$('#sa').value.trim();
    if(!isFinite(lat)||!isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180)return $('#serr').textContent='יש להגדיר מיקום תקין';
    const n={p_address:addr||'—',p_lat:lat,p_lng:lng,p_radius:+$('#sr').value,p_grace:+$('#sc').value};
    const ch=n.p_address!==g.address||lat!==g.lat||lng!==g.lng||n.p_radius!==g.radius||n.p_grace!==g.grace;
    try{
      if(ch){const{error}=await sb.rpc('admin_save_settings',n);if(error)throw error}
      for(const e of staff){const v=$(`[data-st="${e.id}"]`).value;if(v&&v!==e.start){const{error}=await sb.rpc('admin_set_start',{p_emp:e.id,p_start:v});if(error)throw error}}
      await load();mSet();$('#sok').classList.remove('hide');
    }catch(e){$('#serr').textContent=ERR(e)}};
}
let leafP=null;
const loadLeaflet=()=>leafP=leafP||new Promise((ok,no)=>{const c=document.createElement('link');c.rel='stylesheet';c.href='https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css';document.head.append(c);const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js';s.onload=ok;s.onerror=()=>{leafP=null;no()};document.head.append(s)});
/* ---------- excel ---------- */
let xlsxP=null;
const loadX=()=>xlsxP=xlsxP||new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';s.onload=ok;s.onerror=()=>{xlsxP=null;no()};document.head.append(s)});
async function excel(id,ym){
  const btn=$('#xls');btn.disabled=true;btn.textContent='מכין קובץ…';
  try{
    await loadX();const e=emp(id),rows=monthRows(id,ym),s=sumMonth(id,ym),n=il(Date.now());
    const aoa=[[`דוח נוכחות · ${e.name} · ${monthName(ym)}`],[`גן ילדי ישראל · הופק ${n.date} ${n.time} (שעון ישראל)`],[],['תאריך','יום','כניסה','יציאה','שעות','איחור (דק\')','אימות מיקום','הערות']];
    const dn=['ראשון','שני','שלישי','רביעי','חמישי','שישי','שבת'];
    for(const r of rows){if(!r.sh.length)aoa.push([r.d.split('-').reverse().join('/'),dn[wd(r.d)],'','','','','',r.ab?r.ab.type:r.d<today()?'אין דיווח':'']);
      for(const x of r.sh)aoa.push([r.d.split('-').reverse().join('/'),dn[wd(r.d)],tOf(x.in),x.out?tOf(x.out):'חסר',x.out&&x.status!=='rejected'?+(dur(x)/60).toFixed(2):'',lateBy(x)||'',x.inLoc==='manual'?'ידני':x.inLoc==='ok'&&(!x.out||x.outLoc==='ok'||x.outLoc==='manual')?'אומת':'לא אומת',[x.status==='pending'?'ממתין לאישור':'',x.status==='rejected'?'נדחה':'',x.edited?'תוקן ידנית':'',x.note].filter(Boolean).join(', ')])}
    aoa.push([],['סה"כ שעות','',hm(s.tot),'','',+(s.tot/60).toFixed(2)],['ימי עבודה',s.days],['איחורים',s.late],['דיווחים חסרים',s.miss]);
    const wb=XLSX.utils.book_new(),ws=XLSX.utils.aoa_to_sheet(aoa);ws['!cols']=[{wch:12},{wch:8},{wch:8},{wch:8},{wch:8},{wch:10},{wch:12},{wch:30}];
    XLSX.utils.book_append_sheet(wb,ws,'נוכחות');
    const au=S.audit.filter(a=>a.emp===e.name).map(a=>[il(a.at).date,tOf(a.at),a.by,a.action,a.details,a.reason]);
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['תאריך','שעה','מאשרת','פעולה','פרטים','סיבה'],...au]),'תיעוד תיקונים');
    wb.Workbook={Views:[{RTL:true}]};
    const blob=new Blob([XLSX.write(wb,{bookType:'xlsx',type:'array'})],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
    const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`נוכחות-${e.name}-${ym}.xlsx`;document.body.append(a);a.click();a.remove();
    btn.textContent='הדוח הורד ✓';
  }catch(err){btn.textContent='ההורדה לא הושלמה, נסי שוב'}
  setTimeout(()=>{btn.disabled=false;btn.textContent='הורדת דוח Excel'},2500);
}
/* ---------- privacy ---------- */
function privacy(){
  sheet(`<div class="priv"><h2>מדיניות פרטיות</h2><p class="mute">טיוטה. טעונה בדיקה משפטית לפני שימוש מלא.</p>
  <h3>מה נאסף</h3><ul><li>שם, תפקיד ומספר טלפון (לכניסה בלבד).</li><li>שעות התחלה וסיום עבודה, לפי שעון השרת (אזור זמן ישראל).</li><li>תוצאת בדיקת המיקום בלבד: "אומת" או "לא אומת". המיקום נשלח לשרת לחישוב המרחק מהגן ו<b>אינו נשמר</b>.</li><li>בקשות תיקון, חופשות והיעדרויות, ותיעוד החלטות המנהלת.</li></ul>
  <h3>מתי נבדק המיקום</h3><p>רק ברגע הלחיצה על "התחלת עבודה" או "סיום עבודה". אין מעקב רציף ואין מעקב ברקע. אפשר לסרב להרשאה: הדיווח יישמר ויישלח לאישור ידני.</p>
  <h3>למה</h3><p>ניהול נוכחות ושכר כנדרש בדין. בדיקת המיקום היא עזר בלבד, ואינה הוכחה מוחלטת לזהות או לנוכחות.</p>
  <h3>מי רואה</h3><p>כל עובדת רואה רק את הדיווחים שלה. המנהלת רואה את כל הדיווחים. ההרשאות נאכפות בשרת.</p>
  <h3>איפה נשמר</h3><p>בשרת מאובטח של Supabase באירופה (פרנקפורט), בתעבורה מוצפנת.</p>
  <h3>כמה זמן נשמר</h3><p>רישומי נוכחות נשמרים לתקופה הנדרשת לפי דיני העבודה והשכר בישראל (מוצע: 7 שנים, לאישור יועץ משפטי), ואחר כך נמחקים.</p>
  <h3>זכויות</h3><p>אפשר לבקש מדקלה לעיין בנתונים ולבקש לתקן מידע שגוי.</p>
  <button class="btn pri" style="width:100%" data-s="c" autofocus>הבנתי</button></div>`);
  $('#sheet [data-s=c]').onclick=close;
}
/* ---------- first-time setup ---------- */
function setupView(anyAdmin){
  if(anyAdmin){$('#app').innerHTML=`<div class="narrow"><h2>החשבון לא פעיל</h2><p>החשבון שלך עדיין לא הוגדר או שהושבת. פני לדקלה.</p></div>`;return}
  $('#app').innerHTML=`<div class="narrow"><h2>הגדרה ראשונית</h2><p>עדיין אין מנהלת במערכת. מי שנכנסת עכשיו תוגדר כמנהלת.</p>
  <div class="f"><label for="an1">השם שלך</label><input id="an1" value="דקלה חיים"></div><p class="err" id="aerr1"></p>
  <button class="btn pri" style="width:100%" id="claim">אני המנהלת, להמשיך</button></div>`;
  $('#claim').onclick=async()=>{const{error}=await sb.rpc('claim_first_admin',{p_name:$('#an1').value});if(error)return $('#aerr1').textContent=ERR(error);boot()};
}
function render(){
  if(!me)return login();
  $('#outBtn').classList.remove('hide');
  meP().admin?mgrView():empView($('#app'));
}
async function boot(){
  if(!cfg.supabaseUrl){$('#app').innerHTML='<div class="empty">חסרות הגדרות חיבור</div>';return}
  const{data:{session}}=await sb.auth.getSession();
  if(!session){me=null;return login()}
  me=session.user.id;
  $('#app').innerHTML='<div class="empty">טוען…</div>';
  try{
    const w=await q(sb.rpc('whoami'));
    $('#outBtn').classList.remove('hide');
    if(!w.has_profile)return setupView(w.any_admin);
    await load();
  }catch(e){$('#app').innerHTML=`<div class="empty">${esc(ERR(e))}<p><button class="btn" onclick="location.reload()">נסי שוב</button></p></div>`;return}
  render();
}
// חזרה לאפליקציה אחרי זמן: רענון נתונים
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&me&&S.emps.length)refresh()});
boot();
if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
}
