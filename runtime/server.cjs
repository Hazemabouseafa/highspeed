const http=require('node:http'), fs=require('node:fs'), path=require('node:path'), c=require('node:crypto');
const dir=process.env.HST_DATA_DIR||path.join(process.cwd(),'.hst-data');
fs.mkdirSync(dir,{recursive:true});
const file=path.join(dir,'state.json'), keyfile=path.join(dir,'key'), setupCodeFile=path.join(dir,'setup-code.txt');
if(!fs.existsSync(keyfile)) fs.writeFileSync(keyfile,c.randomBytes(32),{flag:'wx',mode:0o600});
const key=fs.readFileSync(keyfile);
const configuredOrigin=(process.env.HST_ORIGIN||process.env.SERVICE_URL_HST_8988||process.env.SERVICE_URL_HST||'').trim().replace(/\/+$/,'');
let db=fs.existsSync(file)?JSON.parse(fs.readFileSync(file)):{users:[],trips:[],bookings:[],keys:{},fleet:[]};
function save(next){fs.writeFileSync(file+'.tmp',JSON.stringify(next),{mode:0o600});fs.renameSync(file+'.tmp',file);db=next}
function resolveSetupCode(){
 if(db.users.some(x=>x.role==='admin'))return '';
 const envCode=(process.env.HST_SETUP_CODE||'').trim();
 if(envCode)return envCode;
 if(fs.existsSync(setupCodeFile))return fs.readFileSync(setupCodeFile,'utf8').trim();
 const generated=c.randomBytes(24).toString('hex');
 fs.writeFileSync(setupCodeFile,generated+'\n',{flag:'wx',mode:0o600});
 return generated;
}
function isHttpsRequest(req){
 if(process.env.HST_HTTPS==='1')return true;
 if(process.env.HST_HTTPS==='0')return false;
 const proto=String(req.headers['x-forwarded-proto']||'').split(',')[0].trim().toLowerCase();
 if(proto==='https')return true;
 if(proto==='http')return false;
 return configuredOrigin.startsWith('https://');
}
function resolveOrigin(req){
 if(configuredOrigin)return configuredOrigin;
 const host=String(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0].trim();
 if(!host)return '';
 return (isHttpsRequest(req)?'https://':'http://')+host;
}
function sameOrigin(req){
 const origin=req.headers.origin;
 if(!origin)return true;
 try{
  const originUrl=new URL(origin);
  const host=String(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0].trim();
  if(host&&originUrl.host===host)return true;
  if(configuredOrigin&&origin.replace(/\/+$/,'')===configuredOrigin)return true;
  return false;
 }catch{return false}
}
function parseJson(raw){try{return JSON.parse(raw)}catch{fail('بيانات غير صالحة.',400)}}
const id=()=>c.randomUUID();
const hash=(pw,salt)=>c.scryptSync(pw,salt,64).toString('hex');
function user(name,phone,pw,role){const salt=c.randomBytes(16).toString('hex');return{id:id(),name,phone,salt,hash:hash(pw,salt),role}}
db.requests ??= [];
const sessions=new Map();
const esc=v=>String(v??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
function fail(msg,status=400){throw Object.assign(new Error(msg),{status})}
function required(v,max=120){if(!v?.trim()||v.length>max)fail('راجع الحقول المطلوبة.');return v.trim()}
function password(v){if(!v||v.length<12||v.length>128)fail('استخدم كلمة مرور من ١٢ حرفًا على الأقل.');return v}
function safeSecret(value){const iv=c.randomBytes(12),cipher=c.createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,cipher.update(value,'utf8'),cipher.final(),cipher.getAuthTag()]).toString('base64')}
function secret(provider){const buf=Buffer.from(db.keys[provider]||'','base64');if(!buf.length)return '';const dec=c.createDecipheriv('aes-256-gcm',key,buf.subarray(0,12));dec.setAuthTag(buf.subarray(-16));return Buffer.concat([dec.update(buf.subarray(12,-16)),dec.final()]).toString('utf8')}
async function stripe(path,body,booking){
 const secretKey=secret('الدفع الإلكتروني');
 if(!/^sk_(test|live)_/.test(secretKey))fail('مفتاح Stripe غير مضبوط.',503);
 const headers={Authorization:'Bearer '+secretKey};
 if(body){headers['Idempotency-Key']='hst-'+booking;headers['Content-Type']='application/x-www-form-urlencoded'}
 const r=await fetch('https://api.stripe.com/v1/checkout/sessions'+path,{method:body?'POST':'GET',headers,body,signal:AbortSignal.timeout(12000),redirect:'error'});
 if(!r.ok)fail('تعذر الاتصال بخدمة الدفع.',502);
 return r.json();
}
function authenticStripe(raw,header){
 const signing=secret('Stripe Webhook');
 if(!signing.startsWith('whsec_'))return false;
 const parts=String(header||'').split(','),ts=parts.find(x=>/^t=[0-9]+$/.test(x))?.slice(2);
 if(!ts||Math.abs(Date.now()/1000-Number(ts))>300)return false;
 const expected=c.createHmac('sha256',signing).update(ts+'.').update(raw).digest();
 return parts.filter(x=>/^v1=[0-9a-f]{64}$/.test(x)).some(x=>c.timingSafeEqual(expected,Buffer.from(x.slice(3),'hex')));
}
function settleStripe(session){
 const b=db.bookings.find(x=>x.id===session.client_reference_id);
 if(!b?.online||session.mode!=='payment'||session.currency!=='egp'||session.amount_total!==b.amount*100||!/^cs_/.test(session.id)||b.paid)return;
 if(session.payment_status==='paid'){const next=structuredClone(db),row=next.bookings.find(x=>x.id===b.id);row.paid=true;row.stripeSession=session.id;row.paidVia='stripe';save(next)}
}
function map(t){const k=secret('Google Maps');if(!k)return '';const q=new URLSearchParams({key:k,origin:t.from,destination:t.to});return '<iframe title="خريطة المسار" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" width="100%" height="220" src="https://www.google.com/maps/embed/v1/directions?'+esc(q)+'"></iframe>'}
const statuses={pending:'بانتظار الموافقة',confirmed:'مؤكد',rejected:'مرفوض',cancelled:'ملغي',scheduled:'مجدولة',started:'جارية',completed:'مكتملة'};
const form=(action,body,label)=>'<form method="post" action="/'+action+'">'+body+'<button>'+label+'</button></form>';
const input=(name,label,type='text',extra='')=>'<label>'+label+'<input name="'+name+'" type="'+type+'" required '+extra+'></label>';
const hidden=(name,val)=>'<input type="hidden" name="'+name+'" value="'+esc(val)+'">';
const option=(value,label)=>'<option value="'+esc(value)+'">'+esc(label)+'</option>';
const tripDate=t=>new Date(t.date).toLocaleString('ar-EG',{timeZone:process.env.HST_TIME_ZONE||'Africa/Cairo',dateStyle:'medium',timeStyle:'short'});
const line=t=>esc(t.from)+' ← '+esc(t.to);
function page(title,body,u){return '<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Alexandria:wght@400;600;700;800&amp;family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&amp;display=swap"><link rel="stylesheet" href="/site.css"><title>'+esc(title)+' | High Speed Transportation</title><header><a class="logo" href="/"><i class="brand-emblem" aria-hidden="true"></i><span>HIGH SPEED<br>TRANSPORTATION</span></a><nav><a href="/rides">الرحلات</a>'+(u?'<a href="/panel">مساحتي</a>'+form('logout','','خروج'):'<a href="/login">دخول</a>')+'</nav></header><main>'+body+'</main><footer><a href="/">High Speed Transportation</a><span>حجز الرحلات وإدارة النقل</span></footer></html>'}
const card=(title,body)=>'<section class="card"><h2>'+title+'</h2>'+body+'</section>';
const controls=(action,b,values)=>form(action,hidden('id',b.id)+'<label class="sr">الإجراء</label><select name="value">'+values.map(x=>option(...x)).join('')+'</select>','حفظ');
const available=(t,list=db.bookings)=>t.capacity-list.filter(b=>b.trip===t.id&&b.status==='confirmed').reduce((sum,b)=>sum+b.seats,0);
function bookings(rows,u){return rows.map(b=>{const t=db.trips.find(t=>t.id===b.trip);return card(line(t),'<p>'+esc(tripDate(t))+' · '+(b.full?'مركبة كاملة':(b.seats===1?'مقعد واحد':b.seats===2?'مقعدان':b.seats+(b.seats<=10?' مقاعد':' مقعدًا')))+' · '+b.amount+' ج.م</p><p class="pill">'+statuses[b.status]+' · '+(b.paid?(b.paidVia==='stripe'?'تم الدفع إلكترونيًا':'تم التحصيل نقدًا'):b.online?'دفع إلكتروني قيد المتابعة':'غير مدفوع')+'</p><p class="trip-status">حالة الرحلة · '+esc(statuses[t.status])+'</p>'+(u.role==='rider'&&b.status==='confirmed'&&!b.paid&&db.keys['الدفع الإلكتروني']?form('online-pay',hidden('id',b.id),'ادفع بالبطاقة'):'')+'<small dir="ltr">'+esc(b.id.slice(0,8))+'</small>'+(b.status==='pending'?(u.role==='rider'?controls('decision',b,[['cancelled','إلغاء الطلب']]):controls('decision',b,[['confirmed','موافقة'],['rejected','رفض']])):'')+(u.role==='driver'&&b.status==='confirmed'&&!b.paid&&!b.online?form('cash',hidden('id',b.id),'تسجيل تحصيل النقد'):''))}).join('')||'<p class="empty">لا توجد حجوزات هنا حتى الآن.</p>'}
function requestCards(u){return db.requests.filter(r=>u.role==='admin'||r.rider===u.id).map(r=>card(line(r),'<p>'+esc(tripDate(r))+' · '+r.seats+' ركاب · '+(r.trip?'تمت الجدولة':'بانتظار التعيين')+'</p>'+(u.role==='admin'&&!r.trip?form('assign-request',hidden('request',r.id)+'<label>السائق<select name="driver" required>'+db.users.filter(x=>x.role==='driver').map(d=>option(d.id,d.name)).join('')+'</select></label><label>المركبة<select name="vehicle" required>'+db.fleet.map(v=>option(v.id,v.name)).join('')+'</select></label>'+input('price','سعر المقعد','number','min="1"')+input('fullPrice','سعر المركبة','number','min="1"'),'تعيين الرحلة'):'' ))).join('')}
function adminWorkspace(content) {
 const sections = [['schedule','جدولة رحلة'],['trips','الرحلات'],['bookings','الحجوزات'],['requests','طلبات خارج الجدول'],['fleet','إضافة مركبة'],['drivers','إضافة سائق'],['integrations','مفاتيح التكاملات']];
 for(const [id,label] of sections) content=content.replace('<h2>'+label+'</h2>','<h2 id="ops-'+id+'">'+label+'</h2>');
 const links = sections.map(([id,label])=>'<a href="#ops-'+id+'">'+label+'</a>').join('');
 return '<nav class="admin-jump" aria-label="أقسام إدارة التشغيل">'+links+'</nav><div class="admin-operations">'+content+'</div>';
}
function panel(u){
 if(u.role==='rider')return '<h1>حجوزاتي</h1><a class="button" href="/rides">احجز رحلة</a><a class="button" href="/request">اطلب رحلة خاصة</a><div class="grid">'+bookings(db.bookings.filter(b=>b.rider===u.id),u)+'</div><h2>طلباتي الخاصة</h2><div class="grid">'+requestCards(u)+'</div>';
 const trips=db.trips.filter(t=>u.role==='admin'||t.driver===u.id);
 let out='<h1>'+(u.role==='admin'?'لوحة إدارة التشغيل':'رحلاتي')+'</h1><div class="metrics"><div><strong>'+trips.length+'</strong> الرحلات</div><div><strong>'+trips.filter(t=>t.status==='started').length+'</strong> على الطريق</div><div><strong>'+db.bookings.filter(b=>b.status==='pending'&&trips.some(t=>t.id===b.trip)).length+'</strong> طلبات معلقة</div></div>';
 if(u.role==='admin'){
 const drivers=db.users.filter(x=>x.role==='driver');
 out+='<div class="grid">'+card('إضافة سائق',form('driver',input('name','اسم السائق')+input('phone','رقم الهاتف','tel')+input('password','كلمة المرور الأولية','password','minlength="12"'),'إنشاء حساب السائق')+'<ul>'+drivers.map(d=>'<li>'+esc(d.name)+'</li>').join('')+'</ul>')+
 card('إضافة مركبة',form('vehicle',input('name','اسم المركبة')+input('plate','رقم اللوحة')+'<label>معرف جهاز التتبع<input name="deviceId"></label>'+input('capacity','السعة','number','min="1" max="80"'),'إضافة المركبة')+'<ul>'+db.fleet.map(v=>'<li>'+esc(v.name+' · '+v.plate)+(v.position?' · <a href="https://www.google.com/maps/search/?api=1&amp;query='+encodeURIComponent(v.position.latitude+','+v.position.longitude)+'">آخر موقع</a> · '+esc(v.position.recordedAt):'')+'</li>').join('')+'</ul>')+
 card('جدولة رحلة',drivers.length&&db.fleet.length?form('trip',input('from','الانطلاق')+input('to','الوجهة')+input('date','وقت الانطلاق','datetime-local')+input('end','وقت الانتهاء','datetime-local')+input('price','سعر المقعد بالجنيه','number','min="1"')+input('fullPrice','سعر المركبة بالجنيه','number','min="1"')+'<label>التكرار<select name="repeat">'+option(0,'مرة واحدة')+option(1,'يومي')+option(7,'أسبوعي')+'</select></label>'+input('count','عدد المواعيد','number','min="1" max="52" value="1"')+'<label>نوع الرحلة<select name="kind">'+option('fixed','ثابتة')+option('flex','مرنة')+'</select></label><label>السائق<select name="driver">'+drivers.map(d=>option(d.id,d.name)).join('')+'</select></label><label>المركبة<select name="vehicle">'+db.fleet.map(v=>option(v.id,v.name)).join('')+'</select></label>','نشر الرحلة'):'<p>أضف سائقًا ومركبة لجدولة رحلة.</p>')+
 card('مفاتيح التكاملات','<p>المفاتيح تُحفظ مشفرة على الخادم. يلزم ربط المزود لتفعيل الخدمة.</p>'+['Google Maps','iTrack','الدفع الإلكتروني','Stripe Webhook'].map(x=>form('key',hidden('provider',x)+input('secret',x+(db.keys[x]?' · مفتاح محفوظ':' · لم يُضبط'),'password','autocomplete="off" maxlength="2048"'),'حفظ المفتاح')).join(''))+'</div>';
 }
 out+='<h2>الرحلات</h2><div class="grid">'+(trips.map(t=>card(line(t),'<p>'+esc(tripDate(t))+' · '+statuses[t.status]+'</p>'+(t.status==='scheduled'?controls('status',t,[['started','بدء الرحلة']]):t.status==='started'?controls('status',t,[['completed','إنهاء الرحلة']]):''))).join('')||'<p class="empty">لا توجد رحلات مسندة.</p>')+'</div><h2>الحجوزات</h2><div class="grid">'+bookings(db.bookings.filter(b=>trips.some(t=>t.id===b.trip)),u)+'</div>';
 return out+(u.role==='admin'?'<h2>طلبات خارج الجدول</h2><div class="grid">'+requestCards(u)+'</div>':'');
}
function rideList(u){return '<div class="grid">'+(db.trips.filter(t=>!t.private&&t.status==='scheduled'&&Date.parse(t.date)>Date.now()&&available(t)>0 ).sort((a,b)=>Date.parse(a.date)-Date.parse(b.date)).map(t=>card(line(t),'<p>'+esc(tripDate(t))+' · '+(t.kind==='fixed'?'خط ثابت':'رحلة مرنة')+'</p><p>'+available(t)+' مقاعد متاحة · '+t.price+' ج.م للمقعد</p>'+map(t)+(u?.role==='rider'?form('book',hidden('id',t.id)+input('seats','عدد المقاعد','number','min="1" max="'+available(t)+'" value="1"')+'<label>نوع الحجز<select name="type">'+option('seat','مقاعد')+(available(t)===t.capacity?option('full','مركبة كاملة · '+t.fullPrice+' ج.م'):'')+'</select></label>','احجز بالدفع النقدي'):'<a class="button" href="/login">سجّل الدخول للحجز</a>'))).join('')||'<p class="empty">لا توجد رحلات منشورة ومتاحة الآن.</p>')+'</div>'}
const motionScripts = '<script defer src="https://cdn.jsdelivr.net/npm/gsap@3.13.0/dist/gsap.min.js"></script><script defer src="https://cdn.jsdelivr.net/npm/gsap@3.13.0/dist/ScrollTrigger.min.js"></script><script defer src="/story.js"></script>';
const desk = {
 rider: ['حجوزاتي','راجع طلباتك وتفاصيل رحلاتك القادمة.','حساب الراكب'],
 driver: ['رحلاتي','تابع الرحلات المسندة إليك وحالة الحجوزات.','بوابة السائق'],
 admin: ['إدارة التشغيل','جدول الرحلات وتابع الحجوزات والأسطول من مكان واحد.','لوحة المدير']
};
const networkMap = "<div class=\"net-map\" aria-hidden=\"true\"><div class=\"net-line primary-line\"></div><div class=\"net-line cross-line\"></div><div class=\"net-line spur-line\"></div><div class=\"net-hub\"><i class=\"brand-emblem\"></i></div><i class=\"net-dot one\"></i><i class=\"net-dot two\"></i><i class=\"net-dot three\"></i><i class=\"net-dot four\"></i></div>";
function ticketPage(title, description, label, content) {
 return '<div class="network-workspace"><section class="net-hero net-compact"><div class="net-copy"><h1>'+esc(title)+'</h1><p>'+esc(description)+'</p><a class="net-button" href="#desk-content">عرض التفاصيل <span aria-hidden="true">↓</span></a></div>'+networkMap+'</section><div class="desk-content" id="desk-content">'+content+'</div></div>'+motionScripts;
}

const home="<div class=\"network-home\"><section class=\"net-hero\"><div class=\"net-copy\"><h1>وجهات كتير.<br><em>طريقك واضح.</em></h1><p>اختار رحلتك من المواعيد المتاحة، أو اطلب رحلة على ميعادك.</p><a class=\"net-button\" href=\"/rides\">اختار رحلتك <span aria-hidden=\"true\">←</span></a></div><div class=\"net-map\" aria-hidden=\"true\"><div class=\"net-line primary-line\"></div><div class=\"net-line cross-line\"></div><div class=\"net-line spur-line\"></div><div class=\"net-hub\"><i class=\"brand-emblem\"></i></div><i class=\"net-dot one\"></i><i class=\"net-dot two\"></i><i class=\"net-dot three\"></i><i class=\"net-dot four\"></i></div><a class=\"net-scroll\" href=\"#journey-network\">تابع الرحلة ↓</a></section><section class=\"net-journey\" id=\"journey-network\"><div class=\"net-rail\" aria-hidden=\"true\"><i></i></div><div class=\"net-stops\"><article><h2>اختار خطك.</h2><p>شوف الرحلات المنشورة والمواعيد والأسعار والمقاعد المتاحة.</p><a href=\"/rides\">جدول الرحلات ←</a></article><article><h2>حدد طريقة سفرك.</h2><p>احجز المقاعد اللي تحتاجها، أو اطلب رحلة خاصة بنقطة انطلاق ووجهة من اختيارك.</p><a href=\"/request\">اطلب رحلة خاصة ←</a></article><article><h2>تابع لحد الانطلاق.</h2><p>راجع حالة الحجز وتفاصيل موعدك من حسابك.</p><a href=\"/panel\">حجوزاتي ←</a></article></div></section></div>";
const attempts=new Map();
http.createServer(async(req,res)=>{
 const token=(req.headers.cookie||'').match(/(?:^|; )hst=([a-f0-9]+)/)?.[1], session=sessions.get(token), u=session?.until>Date.now()?db.users.find(x=>x.id===session.uid):null;
 const cookie=(value,age)=>res.setHeader('Set-Cookie','hst='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+age+(isHttpsRequest(req)?'; Secure':''));
 const redirect=(dest='/panel')=>{res.writeHead(303,{Location:dest});res.end()};
 const send=(body,status=200,type='text/html; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'same-origin','Content-Security-Policy':"default-src 'self'; script-src 'self' https://cdn.jsdelivr.net; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; frame-ancestors 'none'; frame-src https://www.google.com; base-uri 'none'; form-action 'self' https://checkout.stripe.com"});res.end(body)};
 try{
 const rawUrl=String(req.url||'/');
 let route;
 try{route=new URL('http://127.0.0.1'+(rawUrl.startsWith('/')?rawUrl:'/'+rawUrl)).pathname}catch{fail('طلب غير صالح.',400)}
 if(req.method==='GET'){
  if(route==='/story.js')return send(fs.readFileSync(path.join(process.cwd(),'runtime/story.js')),200,'application/javascript');
  if(route==='/brand.jpg')return send(fs.readFileSync(path.join(process.cwd(),'runtime/brand.jpg')),200,'image/jpeg');
  if(route==='/site.css')return send(fs.readFileSync(path.join(process.cwd(),'runtime/site.css')),200,'text/css');
  if(route==='/')return send(page('الرئيسية',home+'<script defer src="https://cdn.jsdelivr.net/npm/gsap@3.13.0/dist/gsap.min.js"></script><script defer src="https://cdn.jsdelivr.net/npm/gsap@3.13.0/dist/ScrollTrigger.min.js"></script><script defer src="/story.js"></script>',u));
  if(route==='/rides')return send(page('الرحلات',ticketPage('اختر رحلتك','المواعيد والأسعار والمقاعد المتاحة للرحلات المنشورة.','جدول المغادرة',rideList(u)),u));
  if(route==='/health')return send('ok',200,'text/plain');
  if(route==='/request')return u?.role==='rider'?send(page('طلب رحلة',ticketPage('رحلة على طلبك','اختار موعدك ونقطة الانطلاق والوجهة.','طلب رحلة',card('طلب رحلة خارج الجدول',form('request',input('from','الانطلاق')+input('to','الوجهة')+input('date','وقت الانطلاق','datetime-local')+input('end','وقت الانتهاء','datetime-local')+input('seats','عدد الركاب','number','min="1" max="80"')+'<label>الحجز<select name="type">'+option('seat','مقاعد')+option('full','مركبة كاملة')+'</select></label>','أرسل الطلب'))),u)):redirect('/login');
  if(route==='/panel')return u?send(page('مساحتي',ticketPage(...desk[u.role],(u.role==='admin'?adminWorkspace:content=>content)(panel(u).replace(/^<h1>[^<]*<\/h1>/,''))),u)):redirect('/login');
  if(['/login','/register','/setup'].includes(route)){
   if(route==='/setup'&&!resolveSetupCode())fail('الصفحة غير متاحة.',404);
   const setup=route==='/setup',register=route==='/register';
   return send(page('الحساب','<div class="auth-layout"><aside class="auth-brand"><div class="brand-emblem" role="img" aria-label="شعار High Speed Transportation"></div><strong dir="ltr">High Speed Transportation</strong><p>بوابتك للرحلات وإدارة النقل</p></aside><div class="auth">'+card(setup?'إعداد المدير الأول':register?'إنشاء حساب راكب':'تسجيل الدخول',form(route.slice(1),(setup||register?input('name','الاسم'):'')+input('phone','رقم الهاتف','tel')+input('password','كلمة المرور','password')+(setup?input('code','رمز الإعداد','password'):''),setup?'إنشاء المدير':register?'إنشاء الحساب':'دخول')+(route==='/login'?'<p><a href="/register">أنشئ حساب راكب</a></p>':''))+'</div></div>',u));
  }
  fail('الصفحة غير موجودة.',404);
 }
 if(req.method==='POST'&&route==='/tracking/positions'){
  const token=secret('iTrack'),digest=v=>c.createHash('sha256').update(v).digest();
  if(token.length<24||!c.timingSafeEqual(digest(req.headers.authorization||''),digest('Bearer '+token)))fail('غير مصرح.',401);
  let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>4096)fail('طلب كبير.',413)}
  const {deviceId,latitude,longitude,recordedAt}=parseJson(raw);
  const time=Date.parse(recordedAt),next=structuredClone(db),v=next.fleet.find(x=>x.deviceId&&x.deviceId===deviceId);
  if(!v||!Number.isFinite(latitude)||Math.abs(latitude)>90||!Number.isFinite(longitude)||Math.abs(longitude)>180||!Number.isFinite(time)||time>Date.now()+60000)fail('موقع غير صالح.');
  if(!v.position||time>Date.parse(v.position.recordedAt)){v.position={latitude,longitude,recordedAt:new Date(time).toISOString()};save(next)}
  return send('ok',200,'text/plain');
 }
 if(req.method==='POST'&&route==='/stripe/webhook'){
  let size=0;const chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>262144)fail('طلب كبير.',413);chunks.push(chunk)}
  const raw=Buffer.concat(chunks);
  if(!authenticStripe(raw,req.headers['stripe-signature']))fail('توقيع غير صالح.',400);
  const event=parseJson(raw);
  if(['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type)){
   const sid=event.data?.object?.id;
   if(!/^cs_[a-zA-Z0-9_]+$/.test(sid||''))fail('جلسة غير صالحة.');
   settleStripe(await stripe('/'+sid))
  }
  return send('ok',200,'text/plain')
 }
 if(req.method!=='POST'||!String(req.headers['content-type']||'').startsWith('application/x-www-form-urlencoded')||req.headers['sec-fetch-site']==='cross-site'||!sameOrigin(req))fail('طلب غير مسموح.',403);
 let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>12000)fail('الطلب كبير جدًا.',413)}
 const data=Object.fromEntries(new URLSearchParams(raw)), next=structuredClone(db);
 const need=(...roles)=>{if(!u||!roles.includes(u.role))fail('هذه العملية تتطلب حسابًا مصرحًا.',403)};
 const addUser=role=>{const phone=required(data.phone,30);if(db.users.some(x=>x.phone===phone))fail('الرقم مسجل بالفعل.');const account=user(required(data.name),phone,password(data.password),role);next.users.push(account);return account};
 function signIn(account){const sessionId=c.randomBytes(32).toString('hex');sessions.set(sessionId,{uid:account.id,until:Date.now()+28800000});cookie(sessionId,28800)}
 if(['/login','/register','/setup'].includes(route)){
  const addr=req.socket.remoteAddress;const now=Date.now();let hits=(attempts.get(addr)||[]).filter(t=>now-t<60000);if(hits.length>=12)fail('حاول مرة أخرى بعد دقيقة.',429);hits.push(now);attempts.set(addr,hits);
  if(route==='/login'){const account=db.users.find(x=>x.phone===data.phone);if(!data.password||data.password.length>128)fail('بيانات الدخول غير صحيحة.',401);const digest=hash(data.password,account?.salt||'invalid-account');if(!account||!c.timingSafeEqual(Buffer.from(digest,'hex'),Buffer.from(account.hash,'hex')))fail('بيانات الدخول غير صحيحة.',401);signIn(account)}
  else {
   if(route==='/setup'){const setupCode=resolveSetupCode();if(!setupCode||data.code!==setupCode||db.users.some(x=>x.role==='admin'))fail('رمز الإعداد غير صحيح أو المدير موجود.',403)}
   const account=addUser(route==='/setup'?'admin':'rider');save(next);
   if(route==='/setup')fs.rmSync(setupCodeFile,{force:true});
   signIn(account);
  }
  return redirect();
 }
 if(route==='/online-pay'){
  need('rider');
  const b=next.bookings.find(x=>x.id===data.id&&x.rider===u.id&&x.status==='confirmed'&&!x.paid), origin=resolveOrigin(req);
  if(!b||!origin||!secret('Stripe Webhook').startsWith('whsec_')||!/^sk_(test|live)_/.test(secret('الدفع الإلكتروني')))fail('الدفع غير متاح.',409);
  if(!b.online){b.online=true;save(next)}
  const fields=new URLSearchParams({mode:'payment',success_url:origin+'/panel',cancel_url:origin+'/panel',client_reference_id:b.id,'line_items[0][price_data][currency]':'egp','line_items[0][price_data][unit_amount]':String(b.amount*100),'line_items[0][price_data][product_data][name]':'High Speed Transportation','line_items[0][quantity]':'1'});
  const checkout=await stripe('',fields,b.id);
  if(!checkout.url||new URL(checkout.url).origin!=='https://checkout.stripe.com')fail('جلسة الدفع غير متاحة.',502);
  return redirect(checkout.url)
 }
 if(route==='/logout'){sessions.delete(token);cookie('',0);return redirect('/')}
 if(route==='/driver'){need('admin');addUser('driver')}
 else if(route==='/vehicle'){need('admin');const capacity=Number(data.capacity),plate=required(data.plate);if(!Number.isInteger(capacity)||capacity<1||capacity>80||db.fleet.some(v=>v.plate===plate))fail('راجع السعة ورقم اللوحة.');next.fleet.push({id:id(),name:required(data.name),plate,capacity,deviceId:data.deviceId?required(data.deviceId):null})}
 else if(route==='/key'){need('admin');if(!['Google Maps','iTrack','الدفع الإلكتروني','Stripe Webhook'].includes(data.provider))fail('مزود غير معروف.');next.keys[data.provider]=safeSecret(required(data.secret,2048))}
 else if(route==='/request'){need('rider');const date=new Date(data.date),end=new Date(data.end),seats=Number(data.seats);if(!(date.getTime()>Date.now()&&end>date)||!Number.isInteger(seats)||seats<1||seats>80||!['seat','full'].includes(data.type))fail('راجع الموعد وعدد الركاب.');next.requests.push({id:id(),rider:u.id,from:required(data.from),to:required(data.to),date:date.toISOString(),end:end.toISOString(),seats,full:data.type==='full'})}
 else if(route==='/trip'||route==='/assign-request'){
  need('admin');
  const request=route==='/assign-request'?next.requests.find(r=>r.id===data.request&&!r.trip):null;
  if(route==='/assign-request'&&!request)fail('تم تعيين الطلب أو أنه غير موجود.',409);
  const v=next.fleet.find(x=>x.id===data.vehicle),d=next.users.find(x=>x.id===data.driver&&x.role==='driver'),price=Number(data.price),fullPrice=Number(data.fullPrice);
  const kind=request?'flex':data.kind, step=request?0:Number(data.repeat||0), count=step?Number(data.count):1;
  const base=new Date(request?.date||data.date), finish=new Date(request?.end||data.end);
  if(!v||!d||!['fixed','flex'].includes(kind)||!(base.getTime()>Date.now()&&finish>base)||![price,fullPrice].every(n=>Number.isSafeInteger(n)&&n>0&&n<1000000)||![0,1,7].includes(step)||!Number.isInteger(count)||count<1||count>52||(request&&request.seats>v.capacity))fail('راجع السعة والمواعيد والأسعار.');
  for(let i=0;i<count;i++){
   const date=new Date(base),end=new Date(finish);date.setDate(date.getDate()+step*i);end.setDate(end.getDate()+step*i);
   if(next.trips.some(t=>t.status!=='completed'&&(t.vehicle===v.id||t.driver===d.id)&&Date.parse(t.date)<end&&Date.parse(t.end)>date))fail('تعارض في أحد المواعيد. لم تُحفظ المجموعة.',409);
   const t={id:id(),from:required(request?.from||data.from),to:required(request?.to||data.to),date:date.toISOString(),end:end.toISOString(),price,fullPrice,vehicle:v.id,driver:d.id,capacity:v.capacity,status:'scheduled',kind,private:!!request};
   next.trips.push(t);
   if(request){request.trip=t.id;next.bookings.push({id:id(),rider:request.rider,trip:t.id,full:request.full,seats:request.full?v.capacity:request.seats,amount:request.full?fullPrice:price*request.seats,status:'pending',paid:false})}
  }
 }
 else if(route==='/book'){need('rider');const t=db.trips.find(x=>x.id===data.id);if(!t||t.private||t.status!=='scheduled'||Date.parse(t.date)<=Date.now())fail('الرحلة غير متاحة.',409);const full=data.type==='full',seats=full?t.capacity:Number(data.seats);if(!Number.isSafeInteger(seats)||seats<1||seats>available(t))fail('السعة غير متاحة.',409);next.bookings.push({id:id(),rider:u.id,trip:t.id,full,seats,amount:full?t.fullPrice:seats*t.price,status:t.kind==='fixed'?'confirmed':'pending',paid:false})}
 else if(route==='/status'){need('admin','driver');const t=next.trips.find(x=>x.id===data.id);if(!t||(u.role==='driver'&&u.id!==t.driver))fail('الرحلة غير متاحة.',404);if(!((t.status==='scheduled'&&data.value==='started')||(t.status==='started'&&data.value==='completed')))fail('لا يمكن تغيير الحالة.',409);t.status=data.value;if(t.status==='started')next.bookings.filter(b=>b.trip===t.id&&b.status==='pending').forEach(b=>b.status='rejected')}
 else if(route==='/decision'||route==='/cash'){need('admin','driver','rider');const b=next.bookings.find(x=>x.id===data.id),t=b&&next.trips.find(x=>x.id===b.trip);if(!t||(u.role==='driver'&&t.driver!==u.id)||(u.role==='rider'&&b.rider!==u.id))fail('الحجز غير متاح.',404);if(route==='/cash'){need('driver');if(b.status!=='confirmed'||b.paid||b.online)fail('التحصيل غير متاح.',409);b.paid=true;b.paidVia='cash'}else{if(b.status!=='pending'||!(u.role==='rider'?['cancelled']:['confirmed','rejected']).includes(data.value))fail('القرار غير صالح.',409);if(data.value==='confirmed'&&(t.status!=='scheduled'||Date.parse(t.date)<=Date.now()||b.seats>available(t)))fail('الرحلة أو السعة غير متاحة.',409);b.status=data.value}}
 else fail('الصفحة غير موجودة.',404);
 save(next);redirect();
 }catch(e){if(!e.status)console.error(e);send(page('تعذر الإجراء',card('تعذر إكمال الإجراء','<p>'+esc(e.status?e.message:'حدث خطأ في الخادم.')+'</p><a href="/panel">العودة إلى مساحتي</a>'),u),e.status||500)}
}).listen(Number(process.env.PORT||8988),process.env.HST_BIND||'127.0.0.1',()=>{
 const port=Number(process.env.PORT||8988), bind=process.env.HST_BIND||'127.0.0.1';
 const code=resolveSetupCode();
 if(code&&!(process.env.HST_SETUP_CODE||'').trim())console.log('HST initial setup code (use once on /setup): '+code);
 console.log(`HST listening on http://${bind}:${port}`);
});
