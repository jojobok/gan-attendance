// בדיקת עשן לאפליקציה המחוברת, עם שרת מדומה בזיכרון (במקום Supabase).
const {chromium}=require('playwright');const path=require('path');
const FAKE=`window.supabase={createClient(){
 const db={profiles:[],gan_settings:[],shifts:[],correction_requests:[],absences:[],audit_log:[]};let uid=null;const users={'0501111111@gan.local':{id:'u-admin',pw:'111111'},'0502222222@gan.local':{id:'u-ruti',pw:'222222'}};
 const id=()=>Math.random().toString(36).slice(2);const now=()=>new Date().toISOString();const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Jerusalem'}).format(new Date());
 const Q=t=>{let rows=()=>db[t].slice(),f=[],single=false,op='select',payload=null;const b={select(){return b},order(){return b},limit(){return b},range(){return b},gte(c,v){f.push(r=>r[c]>=v);return b},lte(c,v){f.push(r=>r[c]<=v);return b},eq(c,v){f.push(r=>r[c]===v);return b},maybeSingle(){single=true;return b},insert(p){op='insert';payload=p;return b},delete(){op='delete';return b},
  then(res,rej){let data=null;if(op==='insert'){db[t].push({id:id(),created_at:now(),status:'pending',...payload})}else if(op==='delete'){db[t]=db[t].filter(r=>!f.every(g=>g(r)))}else{data=rows().filter(r=>f.every(g=>g(r)));if(single)data=data[0]||null}return Promise.resolve({data,error:null}).then(res,rej)}};return b};
 const rpcs={whoami:()=>({has_profile:db.profiles.some(p=>p.id===uid),any_admin:db.profiles.some(p=>p.is_admin)}),
  claim_first_admin:a=>{db.profiles.push({id:uid,full_name:a.p_name,job_title:'מנהלת',is_admin:true,active:true,login_phone:'0501111111'});db.gan_settings.push({address:'x',lat:31.7,lng:35.2,radius_m:150,grace_min:10})},
  clock_in:a=>{if(db.shifts.some(s=>s.emp_id===uid&&!s.clock_out))throw{message:'כבר יש משמרת פתוחה'};const s={id:id(),emp_id:uid,work_date:day(),clock_in:now(),clock_out:null,in_loc:a.p_lat?'ok':'denied',status:a.p_lat?'ok':'pending'};db.shifts.push(s);return s},
  clock_out:a=>{const s=db.shifts.find(s=>s.emp_id===uid&&!s.clock_out);if(!s)throw{message:'אין משמרת פתוחה'};s.clock_out=now();s.out_loc='ok';return s},
  admin_save_settings:a=>{db.gan_settings[0]={address:a.p_address,lat:a.p_lat,lng:a.p_lng,radius_m:a.p_radius,grace_min:a.p_grace}},
  admin_decide_shift:a=>{db.shifts.find(s=>s.id===a.p_id).status=a.p_approve?'ok':'rejected';db.audit_log.push({at:now(),actor_id:uid,emp_id:'u-ruti',action:'אישור',reason:a.p_reason,details:{}})},
  set_my_note:()=>{}};
 return{auth:{async getSession(){return{data:{session:uid?{user:{id:uid}}:null}}},async signInWithPassword({email,password}){const u=users[email];if(!u||u.pw!==password)return{error:{message:'Invalid login credentials'}};uid=u.id;return{error:null}},async signOut(){uid=null}},
  from:Q,async rpc(n,a){try{return{data:rpcs[n](a||{}),error:null}}catch(e){return{data:null,error:e}}},
  functions:{async invoke(n,{body}){if(body.action==='create'){const pid='u-ruti';db.profiles.push({id:pid,full_name:body.name,job_title:body.role,planned_start:body.start+':00',active:true,is_admin:false,login_phone:body.phone});return{data:{ok:true,code:'222222'}}}return{data:{ok:true}}}}}}};`;
(async()=>{const b=await chromium.launch();const ctx=await b.newContext({viewport:{width:390,height:844},geolocation:{latitude:31.7,longitude:35.2},permissions:['geolocation']});const p=await ctx.newPage();
const errs=[];p.on('pageerror',e=>errs.push(e.message));
await p.route('**/vendor/supabase-*.js',r=>r.fulfill({contentType:'text/javascript',body:FAKE}));
await p.route('**/config.js',r=>r.fulfill({contentType:'text/javascript',body:"window.GAN_CONFIG={supabaseUrl:'https://x.supabase.co',supabaseKey:'k'}"}));
await p.route('**/leaflet.min.js',r=>r.fulfill({path:'/tmp/claude-0/s/752103467288/scratchpad/pkg/lf/package/dist/leaflet.js'}));
await p.route('**/leaflet.min.css',r=>r.fulfill({path:'/tmp/claude-0/s/752103467288/scratchpad/pkg/lf/package/dist/leaflet.css'}));
await p.route('https://tile.openstreetmap.org/**',r=>r.fulfill({status:204}));
await p.route('https://nominatim.openstreetmap.org/**',r=>r.fulfill({contentType:'application/json',body:JSON.stringify([{display_name:'הרצל 10, רחובות',lat:'31.8969',lon:'34.8086'},{display_name:'הרצל 10, ראשון לציון',lat:'31.96',lon:'34.80'}])}));
await p.goto('file://'+path.resolve(__dirname,'../docs/shaon/index.html'));
const type=async(ph,pin)=>{await p.fill('#ph',ph);for(const k of pin)await p.click(`[data-k="${k}"]`)};
await type('0501111111','999999');await p.waitForSelector('#pinErr:not(:empty)');console.log('bad code:',await p.textContent('#pinErr'));
await type('0501111111','111111');await p.waitForSelector('#claim');console.log('first-admin setup shown');
await p.click('#claim');await p.waitForSelector('.tabs');console.log('manager view');
await p.click('[data-tab=staff]');await p.fill('#nn','רותי כהן');await p.fill('#np','0502222222');await p.click('#nadd');await p.waitForSelector('#sheet .ok');console.log('code shown:',await p.textContent('#sheet .t'));await p.click('[data-s=x]');
for(const t of ['today','month','req','abs','me','set'])await p.click(`[data-tab=${t}]`);
await p.fill('#sa','הרצל 10 רחובות');await p.click('#find');await p.click('[data-hit="0"]');await p.waitForSelector('#map .leaflet-interactive');console.log('geocoded:',await p.inputValue('#sl'),await p.inputValue('#sg'));
await p.click('#ssave');await p.waitForSelector('#sok:not(.hide)');console.log('settings saved');
await p.click('#outBtn');await type('0502222222','222222');await p.waitForSelector('[data-act=clockIn]');
await p.click('[data-act=clockIn]');await p.click('[data-s=go]');await p.waitForSelector('#sheet .ok');console.log('employee in:',await p.textContent('#sheet h2'));await p.click('[data-s=x]');
console.log('start disabled:',await p.$eval('[data-act=clockIn]',e=>e.disabled));
await p.click('[data-act=clockOut]');await p.waitForSelector('#sheet .ok');console.log('employee out:',await p.textContent('#sheet h2'));await p.click('[data-s=x]');
await p.click('[data-act=fixReq]');await p.fill('#fi','07:30');await p.fill('#fr','שכחתי');await p.click('[data-s=send]');await p.waitForSelector('#sheet .ok');console.log('fix request:',await p.textContent('#sheet h2'));await p.click('[data-s=x]');
await p.click('[data-act=myHours]');console.log('my hours rows:',await p.$$eval('#sheet tbody tr',x=>x.length));await p.click('[data-s=x]');
await p.screenshot({path:'/tmp/live-emp.png'});
await p.click('#outBtn');await type('0501111111','111111');await p.waitForSelector('.tabs');await p.click('[data-tab=req]');console.log('pending requests:',await p.$$eval('.req',x=>x.length));
console.log('overflow:',await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth));
console.log('errors:',errs);await b.close()})();
