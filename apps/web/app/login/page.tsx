'use client';
import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';

export default function LoginPage() {
  const [phone,setPhone]=useState(''); const [password,setPassword]=useState(''); const [error,setError]=useState(''); const [busy,setBusy]=useState(false); const router=useRouter();
  async function submit(e:FormEvent){e.preventDefault();setError('');setBusy(true);try{const base=process.env.NEXT_PUBLIC_API_URL;if(!base)throw new Error('عنوان API غير مضبوط.');const r=await fetch(`${base}/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'include',body:JSON.stringify({phone,password})});const d=await r.json();if(!r.ok)throw new Error(d.message||'تعذر تسجيل الدخول.');router.push('/');}catch(err){setError(err instanceof Error?err.message:'حدث خطأ غير متوقع.');}finally{setBusy(false)}}
  return <main className="auth-page"><section className="auth-card"><a className="brand auth-brand" href="/"><span className="brand-mark">H</span><span><strong>HIGH SPEED</strong><small>TRANSPORTATION</small></span></a><h1>مرحبًا بعودتك</h1><p>سجّل الدخول لمتابعة حجوزاتك ورحلاتك.</p><form onSubmit={submit}><label>رقم الهاتف<input value={phone} onChange={e=>setPhone(e.target.value)} required autoComplete="tel" placeholder="01xxxxxxxxx" dir="ltr"/></label><label>كلمة المرور<input value={password} onChange={e=>setPassword(e.target.value)} required type="password" autoComplete="current-password"/></label>{error&&<div className="form-error" role="alert">{error}</div>}<button className="button primary auth-submit" disabled={busy}>{busy?'جارٍ الدخول…':'تسجيل الدخول'}</button></form><div className="auth-foot">لا تملك حسابًا؟ <a href="/register">أنشئ حساب عميل</a></div></section></main>;
}



