import {createClient} from '@supabase/supabase-js';
const URL='https://vasrxqzpymoctxayfrex.supabase.co', PUB='sb_publishable_bghdwAXi760MvH-mpwfdIQ_NyNhZFnO', SVC=process.env.SVC;
const ok=(n,c,x='')=>console.log((c?'PASS':'FAIL')+' '+n+(x?' — '+x:''));
const admin=createClient(URL,SVC,{auth:{persistSession:false}});
const code=()=>String(Math.floor(100000+Math.random()*900000));
const A={phone:'0500000001',pw:code()}, E={phone:'0500000002',pw:code()};
const ids=[];
async function mk(u,name,isAdmin){const {data,error}=await admin.auth.admin.createUser({email:u.phone+'@gan.local',password:u.pw,email_confirm:true});if(error)throw error;ids.push(data.user.id);
  const {error:pe}=await admin.from('profiles').insert({id:data.user.id,full_name:name,is_admin:isAdmin,planned_start:'07:30',login_phone:u.phone});if(pe)throw pe;return data.user.id}
const cl=()=>createClient(URL,PUB,{auth:{persistSession:false}});
try{
  // signup must be blocked
  const s0=cl(); const {error:su}=await s0.auth.signUp({email:'0509999999@gan.local',password:'x123456'}); ok('public sign-up blocked',!!su,su?.message);
  const aid=await mk(A,'בדיקה מנהלת',true), eid=await mk(E,'בדיקה עובדת',false);
  await admin.from('gan_settings').upsert({id:1,address:'בדיקה',lat:32.0853,lng:34.7818,radius_m:150,grace_min:10});
  const e=cl(); const {error:le}=await e.auth.signInWithPassword({email:E.phone+'@gan.local',password:'000000'}); ok('wrong code rejected',!!le);
  await e.auth.signInWithPassword({email:E.phone+'@gan.local',password:E.pw});
  const w=await e.rpc('whoami'); ok('employee whoami',w.data?.has_profile===true);
  const c1=await e.rpc('clock_in',{p_lat:32.0854,p_lng:34.7819,p_acc:10}); ok('clock in inside radius',c1.data?.in_loc==='ok',c1.error?.message);
  const c2=await e.rpc('clock_in',{p_lat:32.0854,p_lng:34.7819,p_acc:10}); ok('double clock-in blocked',!!c2.error,c2.error?.message);
  const ins=await e.from('shifts').insert({emp_id:eid,work_date:'2026-12-01',clock_in:new Date().toISOString(),in_loc:'ok'}); ok('direct shift insert denied',!!ins.error);
  const c3=await e.rpc('clock_out',{p_lat:33,p_lng:35,p_acc:10}); ok('clock out far → pending',c3.data?.status==='pending',c3.error?.message);
  const c4=await e.rpc('clock_out',{}); ok('clock out without open shift blocked',!!c4.error);
  const srv=new Date(c1.data.clock_in), drift=Math.abs(srv-Date.now())/1000; ok('server timestamp used',drift<120,`drift ${drift.toFixed(1)}s`);
  const cr=await e.from('correction_requests').insert({emp_id:eid,work_date:c1.data.work_date,kind:'in',req_in:'07:30',reason:'בדיקה'}); ok('correction request',!cr.error,cr.error?.message);
  const vis=await e.from('profiles').select('id'); ok('employee sees only own profile',vis.data?.length===1);
  const au=await e.from('audit_log').select('id'); ok('employee cannot read audit',(au.data||[]).length===0);
  const ad=await e.rpc('admin_set_shift',{p_id:null,p_emp:eid,p_date:'2026-12-01',p_in:'07:00',p_out:'15:00',p_reason:'x'}); ok('employee blocked from admin fn',!!ad.error);
  const fe=await e.functions.invoke('staff',{body:{action:'reset',emp:eid}}); ok('employee blocked from staff fn',!!fe.error);
  const a=cl(); await a.auth.signInWithPassword({email:A.phone+'@gan.local',password:A.pw});
  const all=await a.from('shifts').select('*'); ok('admin sees shifts',all.data?.length>=1);
  const d1=await a.rpc('admin_decide_shift',{p_id:c3.data.id,p_approve:true,p_reason:'בדיקה'}); ok('admin approves pending',!d1.error,d1.error?.message);
  const crid=(await a.from('correction_requests').select('id').eq('status','pending')).data[0].id;
  const d2=await a.rpc('admin_decide_correction',{p_id:crid,p_approve:true,p_reason:'בדיקה'}); ok('admin approves correction',!d2.error,d2.error?.message);
  const f=await a.functions.invoke('staff',{body:{action:'create',name:'בדיקה שלישית',phone:'0500000003',role:'סייעת',start:'07:30'}});
  ok('staff function creates employee',f.data?.code?.length===6,f.error?(await f.error.context?.text?.()):'');
  if(f.data?.code){const n=cl();const {error}=await n.auth.signInWithPassword({email:'0500000003@gan.local',password:f.data.code});ok('new employee can log in',!error);
    const nid=(await admin.from('profiles').select('id').eq('login_phone','0500000003')).data[0]?.id;if(nid)ids.push(nid);
    const r=await a.functions.invoke('staff',{body:{action:'reset',emp:nid}});ok('reset code',r.data?.code?.length===6);}
  const log=await a.from('audit_log').select('action'); ok('audit entries written',log.data?.length>=3,log.data?.map(x=>x.action).join(' | '));
}catch(err){console.log('ERROR',err.message||err)}
finally{
  // cleanup test data
  for(const t of ['audit_log','correction_requests','shifts','absences'])await admin.from(t).delete().in(t==='audit_log'?'actor_id':'emp_id',ids);
  await admin.from('audit_log').delete().in('emp_id',ids);
  await admin.from('profiles').delete().in('id',ids);
  await admin.from('gan_settings').delete().eq('id',1);
  for(const i of ids)await admin.auth.admin.deleteUser(i);
  const left=await admin.from('profiles').select('id'); const u=await admin.auth.admin.listUsers();
  console.log('cleanup: profiles left',left.data?.length,'users left',u.data?.users?.length);
}
