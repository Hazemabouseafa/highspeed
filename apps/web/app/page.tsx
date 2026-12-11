'use client';

import { useState } from 'react';
import { Activity, ArrowDownLeft, ArrowUpLeft, Bell, BusFront, CalendarDays, ChevronDown, CircleHelp, Clock3, Gauge, MapPin, Menu, Navigation, Search, Settings2, ShieldCheck, UserRound, UsersRound, WalletCards } from 'lucide-react';

const trips = [
  { id: 'TR-2048', route: 'وسط البلد ← المطار', driver: 'محمود حسن', vehicle: 'تويوتا هايس · ن ج س ٤٢١', time: '09:40', seats: '8 / 14', state: 'في الطريق', tone: 'green' },
  { id: 'TR-2051', route: 'المعادي ← مدينة نصر', driver: 'أحمد سامي', vehicle: 'هيونداي H1 · س م د ٨١٢', time: '10:15', seats: '5 / 12', state: 'مجدولة', tone: 'blue' },
  { id: 'TR-2054', route: 'الجيزة ← العاصمة الإدارية', driver: 'سارة علي', vehicle: 'تويوتا كوستر · ق هـ ر ٣١٠', time: '10:30', seats: '11 / 20', state: 'بانتظار السائق', tone: 'amber' },
  { id: 'TR-2058', route: 'شبرا ← التجمع الخامس', driver: 'غير معيّن', vehicle: '—', time: '11:00', seats: 'طلب مرن', state: 'بحاجة لموافقة', tone: 'red' },
];
const nav = [
  { label: 'نظرة عامة', icon: Gauge }, { label: 'الحجوزات', icon: CalendarDays, count: '12' }, { label: 'الرحلات', icon: Navigation },
  { label: 'الأسطول', icon: BusFront }, { label: 'السائقون', icon: UsersRound }, { label: 'العملاء', icon: UserRound },
  { label: 'المدفوعات', icon: WalletCards },
];

export default function Home() {
  const [active, setActive] = useState('نظرة عامة');
  const [search, setSearch] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const visibleTrips = trips.filter(t => `${t.id} ${t.route} ${t.driver}`.includes(search));
  return <main className="shell">
    <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
      <a className="brand" href="#home" aria-label="High Speed Transportation الصفحة الرئيسية"><span className="brand-mark"><BusFront size={21}/></span><span><strong>HIGH SPEED</strong><small>TRANSPORTATION</small></span></a>
      <div className="company-switch"><span className="company-icon">H</span><span><b>High Speed</b><small>مساحة الشركة</small></span><ChevronDown size={15}/></div>
      <div className="nav-label">مساحة التشغيل</div>
      <nav aria-label="التنقل الرئيسي">{nav.map(({label,icon:Icon,count})=><button key={label} onClick={()=>{setActive(label);setMenuOpen(false)}} className={`nav-item ${active===label?'selected':''}`}><Icon size={18}/><span>{label}</span>{count&&<em>{count}</em>}</button>)}</nav>
      <div className="nav-label lower">الإعدادات</div>
      <button className={`nav-item ${active==='الإعدادات'?'selected':''}`} onClick={()=>setActive('الإعدادات')}><Settings2 size={18}/><span>إعدادات النظام</span></button>
      <div className="sidebar-bottom"><div className="support"><CircleHelp size={17}/><span>مركز المساعدة</span><ArrowUpLeft size={15}/></div><div className="user-chip"><span className="avatar">م</span><span><b>مدير النظام</b><small>مدير الشركة</small></span><ChevronDown size={15}/></div></div>
    </aside>
    <section className="workspace">
      <header className="topbar"><div className="topbar-start"><button className="icon-button menu-toggle" aria-label="فتح القائمة" onClick={()=>setMenuOpen(!menuOpen)}><Menu size={19}/></button><div className="crumb">التشغيل <span>/</span> <b>{active}</b></div></div><div className="top-actions"><div className="connection"><span/> بيانات تشغيل تجريبية</div><a className="top-link" href="/book">حجز عميل</a><a className="top-link" href="/my-bookings">حجوزاتي</a><a className="top-link" href="/driver">بوابة السائق</a><a className="top-link" href="/admin">الإدارة</a><a className="top-link" href="/login">دخول</a><button className="icon-button notification" aria-label="الإشعارات"><Bell size={18}/><i/></button><div className="top-user"><span className="avatar">م</span><span><b>مساحة العرض</b><small>بيانات توضيحية</small></span><ChevronDown size={15}/></div></div></header>
      <div className="content" id="home">
        <div className="welcome-row"><div><div className="date-line"><CalendarDays size={14}/> {new Intl.DateTimeFormat('ar-EG',{weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date())}</div><h1>{active === 'نظرة عامة' ? 'مساحة تشغيل تجريبية' : active}</h1><p>إليك نظرة توضيحية على واجهة إدارة الرحلات والأسطول.</p></div><div className="welcome-actions"><a className="button secondary" href="/admin/bookings"><CalendarDays size={16}/> مراجعة الحجوزات</a><a className="button primary" href="/admin"><span>＋</span> إعداد التشغيل</a></div></div>
        <div className="stats-grid">
          <article className="stat"><div className="stat-top"><span>رحلات اليوم</span><span className="stat-icon violet"><Navigation size={17}/></span></div><div className="stat-value">٢٤ <small>رحلة</small></div><div className="stat-foot"><span className="trend"><ArrowUpLeft size={13}/> ٣ رحلات</span> مقارنة بالأمس</div></article>
          <article className="stat"><div className="stat-top"><span>حجوزات مؤكدة</span><span className="stat-icon teal"><CalendarDays size={17}/></span></div><div className="stat-value">١٨٦ <small>حجز</small></div><div className="stat-foot"><span className="trend"><ArrowUpLeft size={13}/> ١٢٪</span> خلال آخر ٧ أيام</div></article>
          <article className="stat"><div className="stat-top"><span>مركبات على الطريق</span><span className="stat-icon amber"><BusFront size={17}/></span></div><div className="stat-value">١٧ <small>من ٢٢</small></div><div className="stat-foot"><span className="neutral-dot"/> ٣ جاهزة · ٢ خارج الخدمة</div></article>
          <article className="stat"><div className="stat-top"><span>طلبات تحتاج إجراء</span><span className="stat-icon rose"><Activity size={17}/></span></div><div className="stat-value">٠٧ <small>طلبات</small></div><div className="stat-foot"><span className="urgent-dot"/> ٣ طلبات مرنة بانتظار الموافقة</div></article>
        </div>
        <div className="operations-grid">
          <section className="panel fleet-panel"><div className="panel-head"><div><h2>حركة الأسطول</h2><p>المواقع وحالة المركبات</p></div><button className="button secondary small"><span className="live-dot"/> مباشر <ChevronDown size={14}/></button></div>
            <div className="map-frame"><div className="map-grid"/><svg className="map-lines" viewBox="0 0 700 310" preserveAspectRatio="none" aria-hidden="true"><path d="M-20 232 C70 204 72 114 175 138 S300 253 374 204 475 63 540 103 654 217 735 128"/><path className="road minor" d="M48 -20 C120 52 198 44 244 124 S329 235 292 330"/><path className="road minor" d="M488 -20 C449 64 493 100 462 171 S524 256 556 330"/><path className="route-line" d="M30 212 C102 185 94 108 177 132 S301 236 374 189 461 65 530 100"/></svg><span className="district d1">مدينة نصر</span><span className="district d2">المعادي</span><span className="district d3">وسط البلد</span><span className="district d4">مصر الجديدة</span><span className="map-pin pin1"><BusFront size={13}/></span><span className="map-pin pin2"><BusFront size={13}/></span><span className="map-pin pin3"><BusFront size={13}/></span><span className="map-pin pin4"><BusFront size={13}/></span><span className="map-home"><MapPin size={15}/></span><div className="map-legend"><span><i className="legend-live"/> على الطريق</span><span><i className="legend-stop"/> متوقفة</span></div><div className="map-zoom"><button aria-label="تكبير الخريطة">＋</button><button aria-label="تصغير الخريطة">−</button></div><div className="map-attribution">معاينة بصرية · اربط مزود الخرائط لعرض المواقع الفعلية</div></div>
          </section>
          <section className="panel approvals-panel"><div className="panel-head"><div><h2>بانتظار الإجراء</h2><p>طلبات تحتاج مراجعتك</p></div><span className="count-badge">٣</span></div><div className="approval-list"><article className="approval"><span className="approval-icon coral"><Navigation size={17}/></span><div className="approval-copy"><b>طلب رحلة مرنة</b><small>شبرا ← التجمع الخامس</small><span>منذ ٤ دقائق · ٣ ركاب</span></div><button aria-label="عرض الطلب">←</button></article><article className="approval"><span className="approval-icon gold"><BusFront size={17}/></span><div className="approval-copy"><b>تعيين مركبة</b><small>رحلة TR-2061 · ١١:٣٠</small><span>منذ ١٢ دقيقة</span></div><button aria-label="عرض الطلب">←</button></article><article className="approval"><span className="approval-icon blue"><ShieldCheck size={17}/></span><div className="approval-copy"><b>طلب انضمام سائق</b><small>كريم مصطفى</small><span>منذ ٣٥ دقيقة</span></div><button aria-label="عرض الطلب">←</button></article></div><button className="text-link" onClick={()=>setActive('الحجوزات')}>عرض كل الطلبات <span>←</span></button></section>
        </div>
        <section className="panel trips-panel"><div className="panel-head trips-head"><div><h2>الرحلات القادمة</h2><p>حالة الرحلات المجدولة لهذا اليوم</p></div><button className="button secondary small" onClick={()=>setActive('الرحلات')}>كل الرحلات <span>←</span></button></div><div className="table-tools"><label className="searchbox"><Search size={16}/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="ابحث برقم الرحلة أو المسار أو السائق" aria-label="بحث الرحلات"/><kbd>⌘ K</kbd></label><button className="filter-button"><Settings2 size={15}/> تصفية</button><button className="filter-button"><CalendarDays size={15}/> اليوم <ChevronDown size={14}/></button></div><div className="table-wrap"><table><thead><tr><th>رقم الرحلة</th><th>المسار</th><th>السائق والمركبة</th><th>المقاعد</th><th>الحالة</th><th>الموعد</th><th></th></tr></thead><tbody>{visibleTrips.map(t=><tr key={t.id}><td><b className="trip-id">{t.id}</b></td><td><span className="route-name">{t.route}</span></td><td><span className="driver-name">{t.driver}</span><small className="vehicle-name">{t.vehicle}</small></td><td><span className="seats"><UsersRound size={14}/>{t.seats}</span></td><td><span className={`status ${t.tone}`}><i/>{t.state}</span></td><td className="time-cell"><Clock3 size={14}/>{t.time}</td><td><button className="row-menu" aria-label={`خيارات ${t.id}`}>···</button></td></tr>)}</tbody></table>{visibleTrips.length===0&&<div className="empty-search">لا توجد رحلات تطابق بحثك.</div>}</div><div className="table-footer"><span>عرض {visibleTrips.length} من ٢٤ رحلة</span><button onClick={()=>setActive('الرحلات')}>عرض جدول الرحلات <span>←</span></button></div></section>
        <footer><span>© ٢٠٢٦ High Speed Transportation</span><span><ShieldCheck size={14}/> مساحة تشغيل خاصة بالشركة</span></footer>
      </div>
    </section>
  </main>;
}
