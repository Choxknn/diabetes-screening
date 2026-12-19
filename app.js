import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cfg = window.SCREENCARE_CONFIG || {};
if (!cfg.supabaseUrl || !cfg.supabasePublishableKey) {
  document.querySelector("#app").innerHTML = "<div class='auth-wrap'><div class='auth-card'>ไม่พบการตั้งค่า Supabase ใน config.js</div></div>";
  throw new Error("ScreenCare configuration is missing");
}
const db = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
const app = document.querySelector("#app");
const toastRegion = document.querySelector("#toast-region");
const $ = (selector, root=document) => root.querySelector(selector);
const $$ = (selector, root=document) => Array.from(root.querySelectorAll(selector));
const state = {
  user: null, profile: null, view: "dashboard", events: [], patients: [],
  printPrefs: {
    personal_fields: ["first_name","last_name","national_id","date_of_birth","age","sex","phone","address"],
    include_latest_screening: false, leave_current_values_blank: true, auto_print_after_registration: true, copies: 1, paper_size: "A4", include_background: true
  },
  currentPrint: null, currentTemplate: null, selectedPrintTemplate: "", selectedElementId: null, patientSearchQuery: "",
  templateElements: [], templateBackgroundUrl: null, templateBackgroundType: null,
  templateBackgroundPath: null, templateCanvasData: null,
  templateSelectedIds: [], templateSnapEnabled: true, templateGridStep: 2,
  templatePreviewMode: false
};
const personalFields = [
  ["first_name","ชื่อ"],["last_name","นามสกุล"],["national_id","เลขประจำตัวประชาชน"],
  ["date_of_birth","วันเกิด"],["age","อายุ"],["sex","เพศ"],["phone","เบอร์โทรศัพท์"],["address","ที่อยู่"]
];
const screeningLabels = {
  weight_kg:"น้ำหนัก (kg)", height_cm:"ส่วนสูง (cm)", bmi:"BMI",
  waist_cm:"รอบเอว (cm)", systolic_mmhg:"ความดันตัวบน (mmHg)",
  diastolic_mmhg:"ความดันตัวล่าง (mmHg)", glucose_mg_dl:"น้ำตาลในเลือด (mg/dL)",
  fasting_status:"การงดอาหาร"
};
const fieldOptions = [
  ["full_name","ชื่อ-นามสกุล"],["first_name","ชื่อ"],["last_name","นามสกุล"],
  ["national_id","เลขประจำตัวประชาชน 13 หลัก"],["national_id_last4","เลขบัตร 4 หลักท้าย"],["date_of_birth","วันเกิด"],["age","อายุ"],
  ["phone","เบอร์โทรศัพท์"],["address","ที่อยู่"],["last_weight","น้ำหนักครั้งล่าสุด"],
  ["last_glucose","น้ำตาลครั้งล่าสุด"],["last_bp","ความดันครั้งล่าสุด"],["current_blank","ช่องเขียนผลปีนี้"],
  ["event_title","ชื่อรอบออกหน่วย"],["event_date","วันที่ออกหน่วย"],["registration_date","วันที่ลงทะเบียน"],["sex","เพศ"],
  ["custom_text","ข้อความอิสระ"],["screening_table","ตารางตรวจคัดกรอง"]
];
const paperSizes = { A4:[210,297], A5:[148,210], A6:[105,148] };
function getPaperDimensions(size="A4", orientation="portrait") {
  const [baseW,baseH]=paperSizes[size]||paperSizes.A4;
  return orientation==="landscape" ? {width:baseH,height:baseW} : {width:baseW,height:baseH};
}
function templateDimensions(template=state.currentTemplate) {
  const fallback=getPaperDimensions(template?.paper_size||"A4",template?.orientation||"portrait");
  return {width:Number(template?.page_width_mm)||fallback.width,height:Number(template?.page_height_mm)||fallback.height};
}
function hasScreeningResults(screening) {
  return !!screening && Object.keys(screeningLabels).some((key)=>{
    const value=screening[key];
    if(value===null||value===undefined||String(value).trim()===""||String(value).trim()==="—")return false;
    if(key==="fasting_status" && ["unknown","ไม่ทราบ"].includes(String(value).trim().toLowerCase()))return false;
    return true;
  });
}
function thaiYear(value) {
  if(!value)return "";
  const date=new Date(value);
  return Number.isNaN(date.getTime())?"":String(date.getFullYear()+543);
}
function buildScreeningTableMarkup(latest,includeLatest,leaveCurrentBlank,extraClass="") {
  const showLatest=!!includeLatest && hasScreeningResults(latest);
  const showCurrent=!!leaveCurrentBlank;
  if(!showLatest && !showCurrent)return "";
  const rows=Object.entries(screeningLabels).map(([key,label])=>{
    let value=latest?.[key];
    if(key==="fasting_status")value=({fasting:"งดอาหาร",not_fasting:"ไม่งดอาหาร",unknown:"ไม่ทราบ"})[value]||value;
    return "<tr><td>"+label+"</td>"+(showLatest?"<td>"+esc(value===null||value===undefined||value===""?"—":value)+"</td>":"")+(showCurrent?"<td class='blank-line'></td>":"")+"</tr>";
  }).join("");
  return "<table class='print-table "+extraClass+"'><thead><tr><th>รายการตรวจ</th>"+
    (showLatest?"<th>ผลตรวจล่าสุด (พ.ศ. "+thaiYear(latest.checked_at||latest.created_at)+")</th>":"")+
    (showCurrent?"<th>ผลตรวจปี "+(new Date().getFullYear()+543)+"</th>":"")+"</tr></thead><tbody>"+rows+"</tbody></table>";
}
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
}[char]));
const fmtDate = (value) => value ? new Date(value + (String(value).length===10 ? "T00:00:00" : "")).toLocaleDateString("th-TH",{year:"numeric",month:"short",day:"numeric"}) : "—";
const isStaff = () => state.profile && state.profile.is_active && ["owner","admin","registrar","screener"].includes(state.profile.role);
const canAdmin = () => state.profile && state.profile.is_active && ["owner","admin"].includes(state.profile.role);

function toast(message, type="info") {
  const item = document.createElement("div");
  item.className = "toast";
  item.textContent = message;
  if (type === "error") item.style.background = "#8e3030";
  if (type === "success") item.style.background = "#17674f";
  toastRegion.appendChild(item);
  setTimeout(() => item.remove(), 3600);
}
function updateConnection() {
  const pill = $("#connection-pill");
  if (!pill) return;
  pill.classList.toggle("offline", !navigator.onLine);
  pill.innerHTML = "<span class='connection-dot'></span>" + (navigator.onLine ? "ออนไลน์" : "ออฟไลน์");
  const pending = $("#pending-count");
  if (pending) pending.textContent = String(window.__scPending || 0);
}
function showAuth(message="") {
  app.innerHTML = `
    <section class="auth-wrap">
      <div class="auth-card">
        <div class="brand-row"><div class="brand-mark">S</div><div><h1>ScreenCare</h1><p>Diabetes Screening Registration</p></div></div>
        <h2>เข้าสู่ระบบเจ้าหน้าที่</h2>
        <p>ระบบลงทะเบียนและจัดการข้อมูลออกหน่วยตรวจคัดกรองเบาหวาน</p>
        ${message ? "<div class='notice warn' style='margin-bottom:15px'>" + esc(message) + "</div>" : ""}
        <form id="login-form" class="stack">
          <div class="field"><label for="login-email">อีเมล</label><input id="login-email" type="email" autocomplete="username" required placeholder="name@example.com"></div>
          <div class="field"><label for="login-password">รหัสผ่าน</label><input id="login-password" type="password" autocomplete="current-password" required placeholder="รหัสผ่าน"></div>
          <button class="btn primary full" type="submit">เข้าสู่ระบบ</button>
        </form>
        <div class="divider"></div>
        <div class="small-text">บัญชีผู้ใช้ต้องได้รับการสร้างและอนุมัติโดยผู้ดูแลระบบก่อนใช้งาน ไม่มีการเปิดสมัครสมาชิกสาธารณะ</div>
      </div>
    </section>`;
  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = $("button[type=submit]", event.currentTarget);
    button.disabled = true; button.textContent = "กำลังเข้าสู่ระบบ...";
    const email = $("#login-email").value.trim();
    const password = $("#login-password").value;
    const { data, error } = await db.auth.signInWithPassword({ email, password });
    if (error) {
      button.disabled = false; button.textContent = "เข้าสู่ระบบ";
      toast("เข้าสู่ระบบไม่สำเร็จ: " + error.message, "error");
      return;
    }
    await loadProfile(data.user);
  });
}
function renderShell() {
  const menu = [
    ["dashboard","▦","ภาพรวม"],
    ["events","▣","รอบออกหน่วย"],
    ["register","＋","ลงทะเบียน"],
    ["patients","♙","ผู้รับบริการ"],
    ["screening","✚","บันทึกผลตรวจ"],
    ["templates","▤","ออกแบบเอกสาร"],
    ["reports","▥","รายงาน"],
    ["settings","⚙","ตั้งค่าระบบ"]
  ];
  app.innerHTML = `
    <div class="app-shell">
      <aside class="sidebar">
        <div class="sidebar-brand"><div class="brand-mark">S</div><div><strong>ScreenCare</strong><small>Diabetes Screening</small></div></div>
        <div class="nav-caption">WORKSPACE</div>
        <nav class="nav-list" id="nav-list">
          ${menu.map(([id,icon,label]) => "<button class='nav-btn' data-view='"+id+"'><span class='nav-icon'>"+icon+"</span><span>"+label+"</span></button>").join("")}
        </nav>
        <div class="sidebar-bottom"><div class="staff-row"><div class="avatar" id="staff-avatar">S</div><div><strong id="staff-name">เจ้าหน้าที่</strong><small id="staff-role">—</small></div></div></div>
      </aside>
      <main class="main-area">
        <header class="topbar">
          <div><h2 id="page-title">ภาพรวม</h2><p>ระบบลงทะเบียนออกหน่วยตรวจคัดกรองเบาหวาน</p></div>
          <div class="top-actions"><span id="connection-pill" class="connection-pill"><span class="connection-dot"></span>ออนไลน์</span><button class="btn secondary small" id="sync-now">↻ <span>ซิงก์</span> <span id="pending-count">0</span></button></div>
        </header>
        <section class="page" id="view-container"></section>
      </main>
    </div>`;
  $("#nav-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-view]");
    if (button) setView(button.dataset.view);
  });
  $("#sync-now").addEventListener("click", syncQueue);
  $("#staff-name").textContent = state.profile.display_name || state.user.email || "เจ้าหน้าที่";
  $("#staff-role").textContent = ({owner:"เจ้าของระบบ",admin:"ผู้ดูแลระบบ",registrar:"เจ้าหน้าที่ลงทะเบียน",screener:"เจ้าหน้าที่ตรวจ",viewer:"ผู้ใช้งาน"})[state.profile.role] || state.profile.role;
  $("#staff-avatar").textContent = (state.profile.display_name || state.user.email || "S").slice(0,1).toUpperCase();
  updateConnection();
}
async function loadProfile(user) {
  state.user = user;
  if(!navigator.onLine){
    const cached=JSON.parse(localStorage.getItem("screencare-profile-cache")||"null");
    if(cached && cached.id===user.id && cached.is_active){
      state.profile=cached;
      state.events=JSON.parse(localStorage.getItem("screencare-events-cache")||"[]");
      renderShell();
      await loadPrintPrefs();
      await setView("dashboard");
      await updatePendingCount();
      return;
    }
    showAuth("อุปกรณ์นี้ยังไม่มีข้อมูลบัญชีที่บันทึกไว้สำหรับใช้งานออฟไลน์ กรุณาเชื่อมต่ออินเทอร์เน็ตก่อน");
    return;
  }
  const { data, error } = await db.from("profiles").select("id,display_name,role,is_active").eq("id",user.id).single();
  if (error || !data) {
    await db.auth.signOut();
    showAuth("ไม่พบบัญชีเจ้าหน้าที่ในระบบ กรุณาติดต่อผู้ดูแล");
    return;
  }
  state.profile = data;
  localStorage.setItem("screencare-profile-cache",JSON.stringify(data));
  if (!data.is_active) {
    await db.auth.signOut();
    state.user = null; state.profile = null;
    showAuth("บัญชีนี้ยังไม่ได้รับอนุมัติให้เข้าใช้งาน กรุณาติดต่อผู้ดูแลระบบ");
    return;
  }
  renderShell();
  await loadPrintPrefs();
  await refreshEvents();
  await setView("dashboard");
  syncQueue();
}
async function setView(view) {
  state.view = view;
  $$(".nav-btn").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
  const titles = {dashboard:"ภาพรวม",events:"รอบออกหน่วย",register:"ลงทะเบียนผู้รับบริการ",patients:"ผู้รับบริการ",screening:"บันทึกผลตรวจ",templates:"ออกแบบเอกสาร",reports:"รายงาน",settings:"ตั้งค่าระบบ"};
  $("#page-title").textContent = titles[view] || "ScreenCare";
  const container = $("#view-container");
  container.innerHTML = "<div class='card empty-state'>กำลังโหลดข้อมูล...</div>";
  try {
    if (view === "dashboard") await renderDashboard();
    if (view === "events") await renderEvents();
    if (view === "register") await renderRegister();
    if (view === "patients") await renderPatients();
    if (view === "screening") await renderScreening();
    if (view === "templates") await renderTemplates();
    if (view === "reports") await renderReports();
    if (view === "settings") await renderSettings();
  } catch (error) {
    container.innerHTML = "<div class='notice warn'>โหลดข้อมูลไม่สำเร็จ: " + esc(error.message || error) + "</div>";
  }
}
async function refreshEvents() {
  if (!navigator.onLine) {
    state.events = JSON.parse(localStorage.getItem("screencare-events-cache") || "[]");
    return state.events;
  }
  const { data, error } = await db.from("outreach_events")
    .select("id,title,event_date,location,organization_name,status,notes")
    .order("event_date",{ascending:false}).limit(100);
  if (error) throw error;
  state.events = data || [];
  localStorage.setItem("screencare-events-cache", JSON.stringify(state.events));
  return state.events;
}
async function renderDashboard() {
  const container = $("#view-container");
  let eventCount=0, patientCount=0, registrationCount=0, screenedCount=0;
  if (navigator.onLine) {
    const counts = await Promise.all([
      db.from("outreach_events").select("id",{count:"exact",head:true}),
      db.from("patients").select("id",{count:"exact",head:true}),
      db.from("registrations").select("id",{count:"exact",head:true}),
      db.from("registrations").select("id",{count:"exact",head:true}).eq("status","screened")
    ]);
    eventCount=counts[0].count||0; patientCount=counts[1].count||0; registrationCount=counts[2].count||0; screenedCount=counts[3].count||0;
  }
  const recent = state.events.slice(0,5);
  container.innerHTML = `
    <div class="page-head"><div><h1>ภาพรวมการออกหน่วย</h1><p>ติดตามรอบตรวจ ผู้ลงทะเบียน และสถานะการตรวจในระบบ</p></div><div class="button-row"><button class="btn secondary" data-go="events">จัดการรอบตรวจ</button><button class="btn primary" data-go="register">＋ ลงทะเบียนใหม่</button></div></div>
    <div class="grid stats-grid">
      <div class="stat-card"><div><div class="label">รอบออกหน่วยทั้งหมด</div><div class="value">${eventCount}</div></div><div class="stat-icon">▣</div></div>
      <div class="stat-card"><div><div class="label">ผู้รับบริการทั้งหมด</div><div class="value">${patientCount}</div></div><div class="stat-icon blue">♙</div></div>
      <div class="stat-card"><div><div class="label">การลงทะเบียน</div><div class="value">${registrationCount}</div></div><div class="stat-icon amber">＋</div></div>
      <div class="stat-card"><div><div class="label">ตรวจแล้ว</div><div class="value">${screenedCount}</div></div><div class="stat-icon purple">✓</div></div>
    </div>
    <div class="grid two-col">
      <div class="card"><div class="row space-between"><h3 class="section-title">รอบออกหน่วยล่าสุด</h3><button class="btn ghost small" data-go="events">ดูทั้งหมด →</button></div>
        ${recent.length ? "<div class='stack'>" + recent.map((event) => "<div class='row space-between' style='padding:10px 0;border-bottom:1px solid var(--line)'><div><strong style='font-size:12px'>"+esc(event.title)+"</strong><div class='small-text'>"+fmtDate(event.event_date)+" · "+esc(event.location||"ไม่ระบุสถานที่")+"</div></div><span class='badge "+(event.status==="open"?"success":event.status==="closed"?"":"warning")+"'>"+({planned:"วางแผน",open:"เปิดรับ",closed:"ปิดแล้ว",cancelled:"ยกเลิก"}[event.status]||event.status)+"</span></div>").join("") + "</div>" : "<div class='empty-state'>ยังไม่มีรอบออกหน่วย <br><button class='btn primary small' data-go='events'>＋ สร้างรอบแรก</button></div>"}
      </div>
      <div class="card"><h3 class="section-title">สถานะระบบ</h3>
        <div class="stack">
          <div class="row space-between"><span class="small-text">การเชื่อมต่อ</span><span class="badge ${navigator.onLine?"success":"warning"}">${navigator.onLine?"ออนไลน์":"ออฟไลน์"}</span></div>
          <div class="row space-between"><span class="small-text">รายการรอซิงก์</span><strong id="dashboard-pending">กำลังตรวจสอบ</strong></div>
          <div class="row space-between"><span class="small-text">สิทธิ์บัญชี</span><strong>${esc(state.profile.role)}</strong></div>
          <div class="notice">เมื่ออินเทอร์เน็ตขาด ระบบจะเก็บรายการลงทะเบียนที่เข้ารหัสไว้ในอุปกรณ์ และส่งขึ้นฐานข้อมูลเมื่อกลับมาออนไลน์</div>
        </div>
      </div>
    </div>`;
  container.addEventListener("click", (event) => {
    const button = event.target.closest("[data-go]");
    if (button) setView(button.dataset.go);
  },{once:true});
  updatePendingCount();
}
async function renderEvents() {
  await refreshEvents();
  const container=$("#view-container");
  const canCreate=canAdmin();
  container.innerHTML = `
    <div class="page-head"><div><h1>รอบออกหน่วย</h1><p>สร้างกิจกรรมและกำหนดวันที่ สถานที่ และสถานะการรับลงทะเบียน</p></div>${canCreate?"<button class='btn primary' id='new-event-toggle'>＋ สร้างรอบออกหน่วย</button>":""}</div>
    ${canCreate ? `<div class="card hide" id="new-event-card" style="margin-bottom:16px"><h3 class="section-title">สร้างรอบออกหน่วยใหม่</h3><form id="event-form">
      <div class="form-grid"><div class="field"><label>ชื่อกิจกรรม *</label><input name="title" required maxlength="200" placeholder="เช่น ออกหน่วยตรวจคัดกรองเบาหวาน"></div>
      <div class="field"><label>วันที่ออกหน่วย *</label><input name="event_date" type="date" required></div>
      <div class="field"><label>สถานที่</label><input name="location" placeholder="สถานที่ออกหน่วย"></div>
      <div class="field"><label>หน่วยงาน</label><input name="organization_name" placeholder="หน่วยงานผู้จัด"></div>
      <div class="field"><label>สถานะ</label><select name="status"><option value="planned">วางแผน</option><option value="open">เปิดรับลงทะเบียน</option><option value="closed">ปิดรับลงทะเบียน</option></select></div></div>
      <div class="form-actions"><button type="button" class="btn secondary" id="cancel-event">ยกเลิก</button><button class="btn primary" type="submit">บันทึกรอบออกหน่วย</button></div>
    </form></div>` : ""}
    <div class="card"><div class="row space-between" style="margin-bottom:14px"><h3 class="section-title" style="margin:0">รายการรอบออกหน่วย</h3><span class="small-text">${state.events.length} รายการ</span></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>กิจกรรม</th><th>วันที่</th><th>สถานที่</th><th>สถานะ</th><th></th></tr></thead><tbody>
      ${state.events.length ? state.events.map((item)=>"<tr><td><strong>"+esc(item.title)+"</strong><div class='small-text'>"+esc(item.organization_name||"")+"</div></td><td>"+fmtDate(item.event_date)+"</td><td>"+esc(item.location||"—")+"</td><td><span class='badge "+(item.status==="open"?"success":item.status==="closed"?"":"warning")+"'>"+({planned:"วางแผน",open:"เปิดรับ",closed:"ปิดแล้ว",cancelled:"ยกเลิก"}[item.status]||item.status)+"</span></td><td><div class='button-row' style='gap:5px'><button class='btn secondary small' data-register-event='"+item.id+"'>ลงทะเบียน</button>"+"<button class='btn danger small' data-delete-event='"+item.id+"'>ลบรอบ</button>"+"</div></td></tr>").join("") : "<tr><td colspan='5' class='empty-state'>ยังไม่มีรอบออกหน่วย</td></tr>"}
      </tbody></table></div>
    </div>`;
  if (canCreate) {
    $("#new-event-toggle").onclick=()=>$("#new-event-card").classList.toggle("hide");
    $("#cancel-event").onclick=()=>$("#new-event-card").classList.add("hide");
    $("#event-form").onsubmit=async(event)=>{
      event.preventDefault();
      const form=new FormData(event.currentTarget);
      const values=Object.fromEntries(form.entries());
      const {error}=await db.from("outreach_events").insert({...values,created_by:state.user.id});
      if(error){toast("บันทึกไม่สำเร็จ: "+error.message,"error");return;}
      toast("สร้างรอบออกหน่วยแล้ว","success"); await refreshEvents(); await renderEvents();
    };
  }
  Array.from(container.querySelectorAll("[data-register-event]")).forEach(button=>button.onclick=()=>{state.preselectedEvent=button.dataset.registerEvent;setView("register");});
  Array.from(container.querySelectorAll("[data-delete-event]")).forEach(button=>button.onclick=async()=>{
    if(!canAdmin()){toast("เฉพาะเจ้าของระบบหรือผู้ดูแลที่ลบรอบออกหน่วยได้","error");return;}
    const eventId=button.dataset.deleteEvent;
    const eventRecord=state.events.find((item)=>item.id===eventId);
    if(!eventRecord)return;
    button.disabled=true;
    try{
      const registrationsResult=await db.from("registrations").select("id").eq("event_id",eventId);
      if(registrationsResult.error)throw registrationsResult.error;
      const registrationIds=(registrationsResult.data||[]).map((item)=>item.id);
      let screeningCount=0;
      if(registrationIds.length){
        const screeningResult=await db.from("screenings").select("id",{count:"exact",head:true}).in("registration_id",registrationIds);
        if(screeningResult.error)throw screeningResult.error;
        screeningCount=screeningResult.count||0;
      }
      const message="ยืนยันลบรอบออกหน่วย \""+eventRecord.title+"\" ใช่หรือไม่?\\n\\nรายการลงทะเบียนที่จะถูกลบ: "+registrationIds.length+"\\nผลตรวจที่จะถูกลบ: "+screeningCount+"\\n\\nการลบนี้ไม่สามารถย้อนกลับได้";
      if(!window.confirm(message)){button.disabled=false;return;}
      const result=await db.rpc("admin_delete_outreach_event",{p_event_id:eventId});
      if(result.error)throw result.error;
      toast("ลบรอบออกหน่วยและข้อมูลที่เกี่ยวข้องแล้ว","success");
      await refreshEvents();await renderEvents();
    }catch(error){
      button.disabled=false;
      toast("ลบรอบออกหน่วยไม่สำเร็จ: "+(error.message||error),"error");
    }
  });
}
function normalizeThaiNationalId(value) {
  const digitMap = {
    "๐":"0","๑":"1","๒":"2","๓":"3","๔":"4","๕":"5","๖":"6","๗":"7","๘":"8","๙":"9",
    "٠":"0","١":"1","٢":"2","٣":"3","٤":"4","٥":"5","٦":"6","٧":"7","٨":"8","٩":"9",
    "۰":"0","۱":"1","۲":"2","۳":"3","۴":"4","۵":"5","۶":"6","۷":"7","۸":"8","۹":"9",
    "０":"0","１":"1","２":"2","３":"3","４":"4","５":"5","６":"6","７":"7","８":"8","９":"9"
  };
  return String(value ?? "").replace(/[๐-๙٠-٩۰-۹０-９]/g,(digit)=>digitMap[digit]||digit).replace(/[^0-9]/g,"");
}
function validateThaiId(value) {
  const id=normalizeThaiNationalId(value);
  if (!/^\d{13}$/.test(id)) return false;
  const sum=id.slice(0,12).split("").reduce((total,digit,index)=>total+Number(digit)*(13-index),0);
  return (11-(sum%11))%10===Number(id[12]);
}
function thDigits(text) {
  const map={"๐":"0","๑":"1","๒":"2","๓":"3","๔":"4","๕":"5","๖":"6","๗":"7","๘":"8","๙":"9"};
  return String(text||"").replace(/[๐-๙]/g,(d)=>map[d]||d);
}
function parseRegistrationBirthDate(dayValue,monthValue,yearValue) {
  const clean=(value)=>thDigits(value).replace(/[０-９]/g,(digit)=>String.fromCharCode(digit.charCodeAt(0)-0xFEE0)).replace(/[^0-9]/g,"");
  const dayText=clean(dayValue),monthText=clean(monthValue),yearText=clean(yearValue);
  if(!dayText&&!monthText&&!yearText)return {value:null,error:null};
  if(!/^\d{1,2}$/.test(dayText)||!/^\d{1,2}$/.test(monthText)||!/^\d{4}$/.test(yearText)){
    return {value:null,error:"กรุณากรอกวัน เดือน และปีเกิดให้ครบ (วัน 2 หลัก เดือน 2 หลัก ปี 4 หลัก)"};
  }
  const day=Number(dayText),month=Number(monthText);
  let year=Number(yearText);
  if(year>=2400)year-=543;
  if(year<1||year>9999)return {value:null,error:"ปีเกิดไม่ถูกต้อง"};
  if(month<1||month>12)return {value:null,error:"เดือนเกิดต้องอยู่ระหว่าง 1 ถึง 12"};
  const leap=year%4===0&&(year%100!==0||year%400===0);
  const monthDays=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  if(day<1||day>monthDays[month-1])return {value:null,error:"วันที่ไม่ถูกต้องตามเดือนและปีที่เลือก"};
  return {value:String(year).padStart(4,"0")+"-"+String(month).padStart(2,"0")+"-"+String(day).padStart(2,"0"),error:null};
}
let xlsxLibraryPromise=null;
async function loadXlsxLibrary(){
  if(window.XLSX?.read)return window.XLSX;
  if(!xlsxLibraryPromise){
    xlsxLibraryPromise=new Promise((resolve,reject)=>{
      const existing=document.querySelector("script[data-screencare-xlsx]");
      if(existing){
        existing.addEventListener("load",()=>resolve(window.XLSX),{once:true});
        existing.addEventListener("error",()=>reject(new Error("โหลดเครื่องมืออ่าน Excel ไม่สำเร็จ")),{once:true});
        return;
      }
      const script=document.createElement("script");
      script.src="https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
      script.async=true;
      script.dataset.screencareXlsx="true";
      script.onload=()=>window.XLSX?.read?resolve(window.XLSX):reject(new Error("ไม่พบเครื่องมืออ่าน Excel"));
      script.onerror=()=>reject(new Error("โหลดเครื่องมืออ่าน Excel ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ต"));
      document.head.appendChild(script);
    }).catch((error)=>{xlsxLibraryPromise=null;throw error;});
  }
  return xlsxLibraryPromise;
}
function normalizeImportedBirthDate(value,XLSX){
  if(value===null||value===undefined||String(value).trim()==="")return {value:null,error:null};
  if(value instanceof Date&&!Number.isNaN(value.getTime())){
    return parseRegistrationBirthDate(value.getDate(),value.getMonth()+1,value.getFullYear());
  }
  if(typeof value==="number"&&Number.isFinite(value)){
    if(Number.isInteger(value)&&/^\d{8}$/.test(String(value))){
      const digits=String(value);
      if(Number(digits.slice(0,4))>=1000)return parseRegistrationBirthDate(digits.slice(6,8),digits.slice(4,6),digits.slice(0,4));
      return parseRegistrationBirthDate(digits.slice(0,2),digits.slice(2,4),digits.slice(4,8));
    }
    const dateParts=XLSX.SSF.parse_date_code(value);
    if(!dateParts)return {value:null,error:"รูปแบบวันที่ใน Excel ไม่ถูกต้อง"};
    return parseRegistrationBirthDate(dateParts.d,dateParts.m,dateParts.y);
  }
  const text=thDigits(String(value).trim()).replace(/[０-９]/g,(digit)=>String.fromCharCode(digit.charCodeAt(0)-0xFEE0));
  let match=text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if(match)return parseRegistrationBirthDate(match[3],match[2],match[1]);
  match=text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if(match)return parseRegistrationBirthDate(match[1],match[2],match[3]);
  match=text.match(/^(\d{1,2})(\d{2})(\d{4})$/);
  if(match)return parseRegistrationBirthDate(match[1],match[2],match[3]);
  return {value:null,error:"วันที่ต้องเป็น วว/ดด/ปปปป หรือ ปปปป-ดด-วว"};
}
function normalizeImportedSex(value,prefix){
  const text=String(value??"").trim().toLowerCase();
  if(["หญิง","ญ","f","female","woman","เพศหญิง"].includes(text))return "female";
  if(["ชาย","ช","m","male","man","เพศชาย"].includes(text))return "male";
  if(["อื่น","อื่นๆ","อื่น ๆ","other","lgbtq"].includes(text))return "other";
  if(["ไม่ระบุ","ไม่ทราบ","unspecified","unknown",""].includes(text)){
    if(["นาง","นางสาว","เด็กหญิง"].includes(prefix))return "female";
    if(["นาย","เด็กชาย"].includes(prefix))return "male";
    return "unspecified";
  }
  return "unspecified";
}
function guessImportColumn(headers,field){
  const patterns={
    national_id:["เลขประจำตัวประชาชน","เลขบัตรประชาชน","เลขบัตร","national id","citizen id","id card"],
    prefix:["คำนำหน้า","คำนำ","prefix","title"],
    full_name:["ชื่อ-นามสกุล","ชื่อสกุล","full name","fullname"],
    first_name:["ชื่อจริง","first name","firstname","ชื่อ"],
    last_name:["นามสกุล","สกุล","last name","lastname","surname"],
    date_of_birth:["วันเดือนปีเกิด","วันเกิด","วันที่เกิด","date of birth","birthdate","dob"],
    sex:["เพศ","gender","sex"],
    phone:["เบอร์โทรศัพท์","เบอร์โทร","โทรศัพท์","มือถือ","phone","mobile","telephone"],
    address:["ที่อยู่","address"],
    postal_code:["รหัสไปรษณีย์","ไปรษณีย์","postal code","postcode","zip"]
  };
  const normalized=(value)=>String(value??"").toLowerCase().replace(/[\s_-]/g,"");
  const fullNameHeaders=["ชื่อ-นามสกุล","ชื่อสกุล","full name","fullname"].map(normalized);
  const needles=(patterns[field]||[]).map(normalized);
  const index=headers.findIndex((header)=>{
    const value=normalized(header);
    if(field==="first_name"&&fullNameHeaders.includes(value))return false;
    return needles.some((needle)=>value.includes(needle));
  });
  return index<0?"":String(index);
}
function excelColumnLetter(index){
  let value=index+1,result="";
  while(value){const remainder=(value-1)%26;result=String.fromCharCode(65+remainder)+result;value=Math.floor((value-1)/26);}
  return result;
}
async function renderRegister() {
  await refreshEvents();
  const openEvents=state.events.filter((event)=>event.status==="open" || event.status==="planned");
  const chosen=state.preselectedEvent || openEvents.find((event)=>event.status==="open")?.id || "";
  state.preselectedEvent=null;
  $("#view-container").innerHTML = `
    <div class="page-head"><div><h1>ลงทะเบียนผู้รับบริการ</h1><p>กรอกข้อมูลรายบุคคล หรือนำเข้ารายชื่อจากไฟล์ Excel โดยเลือกคอลัมน์และตรวจสอบก่อนยืนยัน</p></div><button class="btn primary" type="button" id="import-excel-open">⇧ นำเข้าจาก Excel</button></div>
    <div class="grid two-col">
      <div class="card"><form id="registration-form" class="stack">
        <div class="field"><label>เลือกรอบออกหน่วย *</label><select name="event_id" id="reg-event" required>${openEvents.map((event)=>"<option value='"+event.id+"' "+(chosen===event.id?"selected":"")+">"+esc(event.title)+" · "+fmtDate(event.event_date)+"</option>").join("")}</select></div>
        <div class="divider"></div>
        <div class="row space-between"><h3 class="section-title" style="margin:0">ข้อมูลผู้รับบริการ</h3><span class="badge info">กรอกข้อมูลด้วยตนเอง</span></div>
        <div class="field"><label>เลขประจำตัวประชาชน 13 หลัก *</label><input id="reg-national-id" inputmode="numeric" maxlength="32" autocomplete="off" required placeholder="กรอกเลข 13 หลัก"><span class="hint">ระบบตรวจสอบเลขบัตร 13 หลักก่อนบันทึก</span></div>
        <div class="form-grid">
        <div class="field"><label>คำนำหน้า</label><select name="prefix" id="reg-prefix"><option value="">เลือกคำนำหน้า</option><option value="นาย">นาย</option><option value="นาง">นาง</option><option value="นางสาว">นางสาว</option><option value="เด็กชาย">เด็กชาย</option><option value="เด็กหญิง">เด็กหญิง</option></select></div>
        <div class="field"><label>ชื่อ *</label><input name="first_name" required maxlength="120" placeholder="ไม่ต้องใส่คำนำหน้า"></div>
        <div class="field"><label>นามสกุล *</label><input name="last_name" required maxlength="120"></div>
        <div class="field"><label>วันเกิด</label><div class="dob-entry" aria-label="วัน เดือน ปีเกิด">
          <input id="reg-dob-day" type="text" inputmode="numeric" maxlength="2" placeholder="วัน" autocomplete="off" aria-label="วันเกิด">
          <span>/</span>
          <input id="reg-dob-month" type="text" inputmode="numeric" maxlength="2" placeholder="เดือน" autocomplete="off" aria-label="เดือนเกิด">
          <span>/</span>
          <input id="reg-dob-year" type="text" inputmode="numeric" maxlength="4" placeholder="ปี" autocomplete="off" aria-label="ปีเกิด">
        </div><input type="hidden" name="date_of_birth" id="reg-date-of-birth"><span class="hint">พิมพ์วัน → เดือน → ปี ได้ต่อเนื่อง รองรับทั้ง พ.ศ. และ ค.ศ.</span></div>
        <div class="field"><label>เพศ</label><select name="sex" id="reg-sex"><option value="unspecified">ไม่ระบุ</option><option value="female">หญิง</option><option value="male">ชาย</option><option value="other">อื่น ๆ</option></select></div>
        <div class="field"><label>เบอร์โทรศัพท์</label><input name="phone" inputmode="tel" maxlength="30"></div>
        <div class="field"><label>รหัสไปรษณีย์</label><input name="postal_code" maxlength="10"></div></div>
        <div class="field"><label>ที่อยู่</label><textarea name="address_text" placeholder="บ้านเลขที่ หมู่ ถนน ตำบล อำเภอ จังหวัด"></textarea></div>
        <label class="checkbox-row"><input type="checkbox" name="consent" required> ผู้รับบริการได้รับแจ้งวัตถุประสงค์และยินยอมให้เก็บข้อมูลเพื่อการคัดกรองสุขภาพ *</label>
        <div class="notice warn">กรุณาตรวจสอบชื่อ เลขบัตร และวันเกิดให้ถูกต้องก่อนยืนยัน เลขประจำตัวประชาชนเป็นข้อมูลอ่อนไหว</div>
        <div class="form-actions"><button type="reset" class="btn secondary">ล้างข้อมูล</button><button type="submit" class="btn primary">บันทึกและไปหน้าพิมพ์ →</button></div>
      </form></div>
      <div class="stack">
        <div class="card"><h3 class="section-title">พิมพ์บัตร / เอกสารผู้รับบริการ</h3>
          <div class="scan-box"><div class="scan-icon">▤</div><strong>บันทึกแล้วไปหน้าพิมพ์</strong><p class="small-text">เมื่อลงทะเบียนรายบุคคล ระบบจะเปิดหน้าเลือกแบบฟอร์มเพื่อพิมพ์ทันที ส่วนรายชื่อที่นำเข้าจาก Excel สามารถเปิดพิมพ์แยกรายคนได้จากหน้าผู้รับบริการ</p><button class="btn secondary full" type="button" id="go-patients-print">เปิดรายการผู้รับบริการ</button></div>
        </div>
        <div class="card"><h3 class="section-title">นำเข้ารายชื่อหลายคน</h3><p class="small-text">รองรับไฟล์ .xlsx, .xls และ .csv อ่านไฟล์ในอุปกรณ์นี้ ไม่ส่งไฟล์ Excel ขึ้นเซิร์ฟเวอร์ สามารถเลือกคอลัมน์ ตรวจข้อมูล และยืนยันก่อนนำเข้า</p><button class="btn primary full" type="button" id="import-excel-side">เลือกไฟล์ Excel</button></div>
        <div class="card"><h3 class="section-title">การทำงานออฟไลน์</h3><p class="small-text">ข้อมูลที่นำเข้าในช่วงออฟไลน์จะถูกเข้ารหัสเก็บไว้ในอุปกรณ์ และรอส่งเมื่อกลับมาออนไลน์</p><span class="badge ${navigator.onLine?"success":"warning"}">${navigator.onLine?"เชื่อมต่อฐานข้อมูลได้":"กำลังทำงานออฟไลน์"}</span></div>
      </div>
    </div>`;
  const nationalIdInput=$("#reg-national-id");
  nationalIdInput.addEventListener("input",()=>{
    const cursor=nationalIdInput.selectionStart??nationalIdInput.value.length;
    const normalizedBefore=normalizeThaiNationalId(nationalIdInput.value.slice(0,cursor));
    const normalized=normalizeThaiNationalId(nationalIdInput.value);
    if(nationalIdInput.value!==normalized){
      nationalIdInput.value=normalized;
      const nextCursor=Math.min(normalized.length,normalizedBefore.length);
      nationalIdInput.setSelectionRange(nextCursor,nextCursor);
    }
  });
  const dobInputs=[$("#reg-dob-day"),$("#reg-dob-month"),$("#reg-dob-year")];
  const hiddenDob=$("#reg-date-of-birth");
  const refreshDobValue=()=>{
    const parsed=parseRegistrationBirthDate(dobInputs[0].value,dobInputs[1].value,dobInputs[2].value);
    hiddenDob.value=parsed.value||"";
  };
  dobInputs.forEach((input,index)=>{
    input.addEventListener("input",()=>{
      const cursor=input.selectionStart??input.value.length;
      const clean=thDigits(input.value).replace(/[０-９]/g,(digit)=>String.fromCharCode(digit.charCodeAt(0)-0xFEE0)).replace(/[^0-9]/g,"").slice(0,Number(input.maxLength));
      if(input.value!==clean){
        input.value=clean;
        input.setSelectionRange(Math.min(clean.length,cursor),Math.min(clean.length,cursor));
      }
      refreshDobValue();
      if(input.value.length===Number(input.maxLength)&&index<2)dobInputs[index+1].focus();
    });
    input.addEventListener("keydown",(event)=>{
      if(event.key==="Backspace"&&!input.value&&index>0)dobInputs[index-1].focus();
    });
  });
  $("#reg-prefix").addEventListener("change",()=>{
    const prefixSex={"นาย":"male","เด็กชาย":"male","นาง":"female","นางสาว":"female","เด็กหญิง":"female"};
    const selectedPrefix=$("#reg-prefix").value;
    if(prefixSex[selectedPrefix])$("#reg-sex").value=prefixSex[selectedPrefix];
  });
  $("#registration-form").onsubmit=submitRegistration;
  $("#go-patients-print").onclick=()=>setView("patients");
  $("#import-excel-open").onclick=openExcelImport;
  $("#import-excel-side").onclick=openExcelImport;
}

async function openExcelImport(){
  const openEvents=state.events.filter((event)=>event.status==="open"||event.status==="planned");
  const selectedEvent=$("#reg-event")?.value||openEvents.find((event)=>event.status==="open")?.id||"";
  const backdrop=document.createElement("div");
  backdrop.className="modal-backdrop";
  backdrop.innerHTML=`<div class="modal excel-import-modal">
    <div class="modal-head"><div><h3>นำเข้ารายชื่อจาก Excel</h3><p class="small-text">เลือกไฟล์ → จับคู่คอลัมน์ → ตรวจสอบ → ยืนยันนำเข้า</p></div><button class="icon-btn" id="excel-import-close" type="button">✕</button></div>
    <div class="stack">
      <div class="field"><label>รอบออกหน่วยที่จะนำเข้า *</label><select id="excel-import-event">${openEvents.map((event)=>"<option value='"+event.id+"' "+(selectedEvent===event.id?"selected":"")+">"+esc(event.title)+" · "+fmtDate(event.event_date)+"</option>").join("")}</select></div>
      <div class="notice info">ไฟล์จะถูกอ่านภายในเบราว์เซอร์เท่านั้น ไม่ได้อัปโหลดไฟล์ต้นฉบับขึ้นเซิร์ฟเวอร์ ระบบจะส่งเฉพาะข้อมูลแต่ละแถวที่ตรวจสอบแล้วเข้าสู่ฐานข้อมูล</div>
      <div class="field"><label>เลือกไฟล์ Excel (.xlsx, .xls) หรือ CSV</label><input id="excel-import-file" type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"><span class="hint">แนะนำให้แถวแรกเป็นชื่อคอลัมน์ เช่น เลขบัตร, ชื่อ, นามสกุล, วันเกิด, เพศ</span></div>
      <div id="excel-import-config" class="stack hide">
        <div class="form-grid">
          <div class="field"><label>แผ่นงาน (Sheet)</label><select id="excel-import-sheet"></select></div>
          <div class="field"><label>แถวหัวตาราง</label><select id="excel-import-header-row">${Array.from({length:10},(_,i)=>"<option value='"+i+"'>แถวที่ "+(i+1)+"</option>").join("")}</select></div>
        </div>
        <div class="row space-between"><h4 class="section-title" style="margin:0">จับคู่คอลัมน์</h4><button class="btn secondary small" type="button" id="excel-import-map">อ่านหัวตารางใหม่</button></div>
        <p class="small-text">เลือกว่าคอลัมน์ใดใน Excel คือข้อมูลอะไร โดยเลขบัตร, ชื่อ และนามสกุลเป็นข้อมูลจำเป็น</p>
        <div id="excel-import-mapping" class="excel-map-grid"></div>
        <div class="button-row"><button class="btn secondary" type="button" id="excel-import-preview">ตรวจสอบข้อมูลตัวอย่าง</button></div>
        <div id="excel-import-preview-area" class="stack"></div>
      </div>
      <div id="excel-import-status" class="small-text" aria-live="polite"></div>
      <div class="form-actions"><button class="btn secondary" type="button" id="excel-import-cancel">ปิด</button><button class="btn primary" type="button" id="excel-import-confirm" disabled>ยืนยันนำเข้าข้อมูล</button></div>
    </div>
  </div>`;
  document.body.appendChild(backdrop);
  const close=()=>backdrop.remove();
  $("#excel-import-close",backdrop).onclick=close;
  $("#excel-import-cancel",backdrop).onclick=close;
  const fileInput=$("#excel-import-file",backdrop);
  const config=$("#excel-import-config",backdrop);
  const sheetSelect=$("#excel-import-sheet",backdrop);
  const headerSelect=$("#excel-import-header-row",backdrop);
  const mappingBox=$("#excel-import-mapping",backdrop);
  const previewArea=$("#excel-import-preview-area",backdrop);
  const status=$("#excel-import-status",backdrop);
  const confirmButton=$("#excel-import-confirm",backdrop);
  let XLSX=null,workbook=null,grid=[],header=[],mappedRows=[],validRows=[];
  let previewReady=false,importing=false;

  const fields=[
    ["national_id","เลขประจำตัวประชาชน *",true],
    ["prefix","คำนำหน้า",false],
    ["full_name","ชื่อ-นามสกุลรวม",false],
    ["first_name","ชื่อ",false],
    ["last_name","นามสกุล",false],
    ["date_of_birth","วันเกิด",false],
    ["sex","เพศ",false],
    ["phone","เบอร์โทรศัพท์",false],
    ["address","ที่อยู่",false],
    ["postal_code","รหัสไปรษณีย์",false]
  ];
  const getCurrentSheet=()=>workbook?.Sheets?.[sheetSelect.value];
  const getHeader=()=>{
    const rows=XLSX.utils.sheet_to_json(getCurrentSheet(),{header:1,defval:"",raw:true});
    const rowIndex=Number(headerSelect.value)||0;
    return {rows,headerRow:rowIndex,headers:(rows[rowIndex]||[]).map((value,index)=>String(value??"").trim()||("คอลัมน์ "+excelColumnLetter(index)))};
  };
  const readMapping=()=>Object.fromEntries(fields.map(([key])=>{
    const select=$("[data-excel-field='"+key+"']",mappingBox);
    return [key,select?.value??""];
  }));
  const resetPreview=()=>{
    previewReady=false;mappedRows=[];validRows=[];
    previewArea.innerHTML="";
    confirmButton.disabled=true;
  };
  const renderMapping=()=>{
    if(!workbook)return;
    const data=getHeader();grid=data.rows;header=data.headers;
    const columns=header.map((value,index)=>({index,label:excelColumnLetter(index)+" · "+value}));
    mappingBox.innerHTML=fields.map(([key,label])=>{
      const guess=guessImportColumn(header,key);
      return "<div class='field'><label>"+label+"</label><select data-excel-field='"+key+"'><option value=''>— ไม่ใช้คอลัมน์นี้ —</option>"+
        columns.map((column)=>"<option value='"+column.index+"' "+(guess===String(column.index)?"selected":"")+">"+esc(column.label)+"</option>").join("")+"</select></div>";
    }).join("");
    $$("[data-excel-field]",mappingBox).forEach((select)=>select.addEventListener("change",resetPreview));
    resetPreview();
  };
  const getCell=(row,mapping,key)=>{
    const index=mapping[key];
    return index===""||index===undefined?"":row[Number(index)]??"";
  };
  const makePreview=()=>{
    const mapping=readMapping();
    if(mapping.national_id===""){
      toast("กรุณาเลือกคอลัมน์เลขประจำตัวประชาชน","error");
      return;
    }
    const hasSeparateName=mapping.first_name!==""&&mapping.last_name!=="";
    const hasFullName=mapping.full_name!=="";
    if(!hasSeparateName&&!hasFullName){
      toast("กรุณาเลือกคอลัมน์ชื่อ-นามสกุลรวม หรือเลือกชื่อและนามสกุลแยกกัน","error");
      return;
    }
    const sourceRows=grid.slice((Number(headerSelect.value)||0)+1);
    const seenIds=new Set();
    const results=[];
    sourceRows.forEach((row,index)=>{
      if(!row||row.every((cell)=>String(cell??"").trim()===""))return;
      const nationalId=normalizeThaiNationalId(getCell(row,mapping,"national_id"));
      const prefix=String(getCell(row,mapping,"prefix")??"").trim();
      let rawFirst=String(getCell(row,mapping,"first_name")??"").trim();
      let rawLast=String(getCell(row,mapping,"last_name")??"").trim();
      if(mapping.full_name!==""&&(!rawFirst||!rawLast)){
        const parts=String(getCell(row,mapping,"full_name")??"").trim().split(/\s+/).filter(Boolean);
        if(parts.length>=2){
          rawLast=parts.pop()||"";
          rawFirst=parts.join(" ");
        }
      }
      const firstName=(prefix&&!rawFirst.startsWith(prefix)?prefix+" ":"")+rawFirst;
      const lastName=rawLast;
      const rawDate=getCell(row,mapping,"date_of_birth");
      const date=normalizeImportedBirthDate(rawDate,XLSX);
      const sex=normalizeImportedSex(getCell(row,mapping,"sex"),prefix);
      const errors=[];
      if(!nationalId)errors.push("ไม่มีเลขบัตรประชาชน");
      else if(!validateThaiId(nationalId))errors.push("เลขบัตรประชาชนไม่ผ่านการตรวจสอบ");
      else if(seenIds.has(nationalId))errors.push("เลขบัตรซ้ำในไฟล์");
      else seenIds.add(nationalId);
      if(!rawFirst)errors.push("ไม่มีชื่อ");
      if(!lastName)errors.push("ไม่มีนามสกุล");
      if(date.error)errors.push(date.error);
      const address=String(getCell(row,mapping,"address")??"").trim();
      const postalCode=String(getCell(row,mapping,"postal_code")??"").trim();
      results.push({
        rowNumber:(Number(headerSelect.value)||0)+index+2,
        nationalId,firstName,lastName,dateOfBirth:date.value,sex,
        phone:String(getCell(row,mapping,"phone")??"").trim(),
        address:{raw:address,postal_code:postalCode},
        errors
      });
    });
    mappedRows=results;
    validRows=results.filter((item)=>!item.errors.length);
    previewReady=true;
    const invalid=results.length-validRows.length;
    const maskId=(value)=>value?("•••••••••"+value.slice(-4)):"—";
    previewArea.innerHTML="<div class='grid stats-grid excel-import-stats'>"+
      "<div class='stat-card'><div><div class='label'>ทั้งหมด</div><div class='value'>"+results.length+"</div></div></div>"+
      "<div class='stat-card'><div><div class='label'>พร้อมนำเข้า</div><div class='value'>"+validRows.length+"</div></div></div>"+
      "<div class='stat-card'><div><div class='label'>ต้องแก้ไข / ข้าม</div><div class='value'>"+invalid+"</div></div></div></div>"+
      "<div class='notice "+(invalid?"warn":"good")+"'>"+(invalid?"ระบบจะนำเข้าเฉพาะแถวที่ถูกต้อง แถวที่มีปัญหาจะถูกข้าม":"ข้อมูลทุกแถวผ่านการตรวจสอบเบื้องต้นแล้ว")+". เลขบัตรที่มีอยู่ในระบบจะอัปเดตข้อมูลบุคคลเดิม และไม่สร้างการลงทะเบียนซ้ำในรอบเดียวกัน</div>"+
      "<div class='table-wrap excel-preview-table'><table class='data-table'><thead><tr><th>แถว</th><th>เลขบัตร</th><th>ชื่อ-นามสกุล</th><th>วันเกิด</th><th>ผลตรวจ</th></tr></thead><tbody>"+
      results.slice(0,30).map((item)=>"<tr><td>"+item.rowNumber+"</td><td>"+maskId(item.nationalId)+"</td><td>"+esc(item.firstName+" "+item.lastName)+"</td><td>"+esc(item.dateOfBirth||"—")+"</td><td>"+(item.errors.length?"<span class='badge danger'>"+esc(item.errors.join(", "))+"</span>":"<span class='badge success'>พร้อมนำเข้า</span>")+"</td></tr>").join("")+
      "</tbody></table></div>"+(results.length>30?"<div class='small-text'>แสดงตัวอย่าง 30 แถวแรก จากทั้งหมด "+results.length+" แถว</div>":"")+
      "<label class='checkbox-row excel-consent'><input type='checkbox' id='excel-import-consent'> ยืนยันว่าผู้รับบริการในไฟล์ได้รับแจ้งและยินยอมให้เก็บข้อมูล หรือมีอำนาจ/ฐานทางกฎหมายในการนำเข้าข้อมูลเพื่อการคัดกรองสุขภาพ</label>";
    confirmButton.disabled=true;
    $("#excel-import-consent",previewArea).addEventListener("change",(event)=>{
      confirmButton.disabled=!event.target.checked||validRows.length===0;
    });
    status.textContent="ตรวจสอบเสร็จแล้ว";
  };

  fileInput.addEventListener("change",async()=>{
    resetPreview();
    const file=fileInput.files?.[0];
    if(!file)return;
    if(file.size>15*1024*1024){status.textContent="ไฟล์ต้องมีขนาดไม่เกิน 15 MB";fileInput.value="";return;}
    if(!/\.(xlsx|xls|csv)$/i.test(file.name)){status.textContent="รองรับเฉพาะไฟล์ .xlsx, .xls และ .csv";fileInput.value="";return;}
    status.textContent="กำลังอ่านไฟล์ในอุปกรณ์...";
    try{
      XLSX=await loadXlsxLibrary();
      const bytes=await file.arrayBuffer();
      workbook=XLSX.read(bytes,{type:"array",cellDates:true});
      if(!workbook.SheetNames?.length)throw new Error("ไม่พบแผ่นงานในไฟล์");
      sheetSelect.innerHTML=workbook.SheetNames.map((name)=>"<option value='"+esc(name)+"'>"+esc(name)+"</option>").join("");
      config.classList.remove("hide");
      renderMapping();
      status.textContent="อ่านไฟล์แล้ว กรุณาตรวจสอบหัวตารางและจับคู่คอลัมน์";
    }catch(error){
      status.textContent="อ่านไฟล์ไม่สำเร็จ: "+(error.message||error);
      config.classList.add("hide");
    }
  });
  sheetSelect.addEventListener("change",renderMapping);
  headerSelect.addEventListener("change",renderMapping);
  $("#excel-import-map",backdrop).onclick=renderMapping;
  $("#excel-import-preview",backdrop).onclick=makePreview;

  confirmButton.onclick=async()=>{
    if(importing||!previewReady||!validRows.length)return;
    if(!$("#excel-import-consent",previewArea)?.checked){toast("กรุณายืนยันสิทธิ์และความยินยอมก่อนนำเข้า","error");return;}
    const eventId=$("#excel-import-event",backdrop).value;
    if(!eventId){toast("กรุณาเลือกรอบออกหน่วย","error");return;}
    if(validRows.length>500){toast("นำเข้าได้ไม่เกิน 500 รายการต่อครั้ง กรุณาแบ่งไฟล์","error");return;}
    if(!window.confirm("ยืนยันนำเข้าข้อมูล "+validRows.length+" รายการใช่หรือไม่? แถวที่ไม่ผ่านการตรวจสอบจะถูกข้าม"))return;
    importing=true;confirmButton.disabled=true;
    $("#excel-import-cancel",backdrop).disabled=true;
    let succeeded=0,queued=0,failed=0;
    const errors=[];
    for(let i=0;i<validRows.length;i++){
      const item=validRows[i];
      const payload={
        action:"register",mutationId:crypto.randomUUID(),eventId,nationalId:item.nationalId,
        firstName:item.firstName,lastName:item.lastName,dateOfBirth:item.dateOfBirth,
        sex:item.sex,phone:item.phone||null,address:item.address,consentAt:new Date().toISOString()
      };
      try{
        if(!navigator.onLine){
          await queueOffline(payload);queued++;
        }else{
          const result=await db.functions.invoke("patient-identity",{body:payload});
          if(result.error||result.data?.error)throw result.error||new Error(result.data.error);
          succeeded++;
        }
      }catch(error){
        failed++;
        errors.push("แถว "+item.rowNumber+": "+(error.message||"นำเข้าไม่สำเร็จ"));
      }
      status.textContent="กำลังนำเข้า "+(i+1)+" / "+validRows.length+" รายการ";
      if(i%5===4||i===validRows.length-1){
        status.textContent+=" · สำเร็จ "+succeeded+" · รอซิงก์ "+queued+" · ไม่สำเร็จ "+failed;
        await new Promise((resolve)=>requestAnimationFrame(resolve));
      }
    }
    importing=false;
    $("#excel-import-cancel",backdrop).disabled=false;
    const skipped=mappedRows.length-validRows.length;
    const resultMessage="เสร็จสิ้น: บันทึกสำเร็จ "+succeeded+" รายการ, รอซิงก์ "+queued+" รายการ, ข้ามข้อมูลไม่ถูกต้อง "+skipped+" รายการ, บันทึกไม่สำเร็จ "+failed+" รายการ";
    status.textContent=resultMessage;
    previewArea.insertAdjacentHTML("beforeend","<div class='notice "+(failed||skipped?"warn":"good")+"'>"+esc(resultMessage)+"</div>"+
      (errors.length?"<div class='notice warn'>"+errors.slice(0,10).map(esc).join("<br>")+(errors.length>10?"<br>และอีก "+(errors.length-10)+" รายการ":"")+"</div>":""));
    if(queued)await updatePendingCount();
    confirmButton.textContent="นำเข้าเสร็จแล้ว";
    toast("นำเข้ารายชื่อเสร็จสิ้น","success");
  };
}

async function submitRegistration(event) {
  event.preventDefault();
  const form=event.currentTarget;
  const values=Object.fromEntries(new FormData(form).entries());
  const birthDate=parseRegistrationBirthDate($("#reg-dob-day").value,$("#reg-dob-month").value,$("#reg-dob-year").value);
  if(birthDate.error){
    toast(birthDate.error,"error");
    const firstIncomplete=$("#reg-dob-day").value.length!==2?$("#reg-dob-day"):$("#reg-dob-month").value.length!==2?$("#reg-dob-month"):$("#reg-dob-year");
    firstIncomplete.focus();
    return;
  }
  const dateOfBirth=birthDate.value;
  const registeredFirstName=(values.prefix?values.prefix+" ":"")+String(values.first_name||"").trim();
  const nationalId=normalizeThaiNationalId($("#reg-national-id").value);
  $("#reg-national-id").value=nationalId;
  if(nationalId.length!==13){toast("กรุณากรอกเลขบัตรประชาชนให้ครบ 13 หลัก","error");$("#reg-national-id").focus();return;}
  if(!validateThaiId(nationalId)){toast("เลขบัตรประชาชนไม่ผ่านการตรวจสอบหลักที่ 13 กรุณาตรวจเลขจากบัตรอีกครั้ง","error");$("#reg-national-id").focus();return;}
  if(!values.event_id){toast("กรุณาสร้างหรือเลือกรอบออกหน่วยก่อน","error");return;}
  const submit=$("button[type=submit]",form); submit.disabled=true; submit.textContent="กำลังบันทึก...";
  const address={raw:values.address_text||"",postal_code:values.postal_code||""};
  const payload={
    action:"register",mutationId:crypto.randomUUID(),eventId:values.event_id,nationalId,
    firstName:registeredFirstName,lastName:values.last_name,dateOfBirth,
    sex:values.sex,phone:values.phone||null,address,consentAt:new Date().toISOString()
  };
  try {
    let registration=null, patientId=null, queued=false;
    if(!navigator.onLine){
      await queueOffline(payload); queued=true; patientId=crypto.randomUUID();
      registration={id:crypto.randomUUID(),event_id:values.event_id,patient_id:patientId,status:"queued_offline",registered_at:new Date().toISOString()};
    } else {
      const {data,error}=await db.functions.invoke("patient-identity",{body:payload});
      if(error)throw error;
      if(data?.error)throw new Error(data.error);
      registration=data.registration; patientId=data.patientId;
    }
    const patient={
      id:patientId, nationalId:nationalId, national_id_last4:nationalId.slice(-4),
      first_name:registeredFirstName,last_name:values.last_name,date_of_birth:dateOfBirth,
      sex:values.sex,phone:values.phone||null,address
    };
    state.currentPrint={patient,registration,event:state.events.find((item)=>item.id===values.event_id),queued};
    await renderPrintPage();
    toast(queued?"บันทึกในเครื่องแล้ว รอซิงก์เมื่อออนไลน์":"ลงทะเบียนสำเร็จ","success");
    if(state.printPrefs.auto_print_after_registration)setTimeout(()=>window.print(),450);
  } catch(error) {
    toast("ลงทะเบียนไม่สำเร็จ: "+(error.message||"กรุณาลองใหม่"),"error");
    submit.disabled=false;submit.textContent="บันทึกและไปหน้าพิมพ์ →";
  }
}
async function loadPrintPrefs() {
  if(!navigator.onLine) {
    const saved=localStorage.getItem("screencare-print-prefs");
    if(saved)state.printPrefs={...state.printPrefs,...JSON.parse(saved)};
    return;
  }
  const {data}=await db.from("print_preferences").select("settings").eq("user_id",state.user.id).maybeSingle();
  if(data?.settings)state.printPrefs={...state.printPrefs,...data.settings};
  localStorage.setItem("screencare-print-prefs",JSON.stringify(state.printPrefs));
}
async function savePrintPrefs() {
  localStorage.setItem("screencare-print-prefs",JSON.stringify(state.printPrefs));
  if(navigator.onLine) {
    const {error}=await db.from("print_preferences").upsert({user_id:state.user.id,settings:state.printPrefs,updated_at:new Date().toISOString()});
    if(error)throw error;
  }
}
async function getLatestScreening(patientId) {
  const {data:registrations,error}=await db.from("registrations").select("id,registered_at").eq("patient_id",patientId).order("registered_at",{ascending:false}).limit(30);
  if(error||!registrations?.length)return null;
  const {data}=await db.from("screenings").select("*").in("registration_id",registrations.map((row)=>row.id)).order("checked_at",{ascending:false}).limit(30);
  return data?.find(hasScreeningResults)||null;
}
function formatThaiNationalId(value) {
  const raw=String(value??"");
  const digits=raw.replace(/\D/g,"");
  if(digits.length!==13)return raw;
  return digits.replace(/^(\d)(\d{4})(\d{5})(\d{2})(\d)$/,"$1-$2-$3-$4-$5");
}
function templateValue(key,p,latest,age,record,element) {
  const bp = latest && (latest.systolic_mmhg || latest.diastolic_mmhg)
    ? String(latest.systolic_mmhg || "—") + "/" + String(latest.diastolic_mmhg || "—") : "—";
  const values = {
    full_name: (p.first_name || "") + " " + (p.last_name || ""),
    first_name: p.first_name || "",
    last_name: p.last_name || "",
    national_id: formatThaiNationalId(p.nationalId || ("•••••••••" + (p.national_id_last4 || ""))),
    national_id_last4: p.national_id_last4 || (p.nationalId ? p.nationalId.slice(-4) : "—"),
    date_of_birth: fmtDate(p.date_of_birth),
    age: age === null ? "—" : String(age),
    phone: p.phone || "—",
    address: p.address?.raw || "",
    last_weight: latest?.weight_kg ?? "—",
    last_glucose: latest?.glucose_mg_dl ?? "—",
    last_bp: bp,
    current_blank: "________________",
    event_title: record?.event?.title||"",
    event_date: fmtDate(record?.event?.event_date),
    registration_date: fmtDate(record?.registration?.registered_at||record?.registration?.created_at),
    sex: ({female:"หญิง",male:"ชาย",other:"อื่น ๆ",unspecified:"ไม่ระบุ"})[p.sex]||"—",
    custom_text: element?.label||""
  };
  return values[key] === undefined || values[key] === null ? "" : String(values[key]);
}
function buildTemplatePaper(template,p,latest,age,background,record) {
  const dimensions=templateDimensions(template);
  const backgroundMarkup = background
    ? "<img alt='' src='" + esc(background) + "' style='position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none'>"
    : "";
  const elements = (template.elements || []).map((element) => {
    const textAlign=["left","center","right"].includes(element.text_align||element.align)?(element.text_align||element.align):"left";
    const fontSize=Number(element.fontSize)|| (element.key==="screening_table"?8:11);
    const fontWeight=element.bold?"700":"400";
    if(element.key==="screening_table") {
      const table=buildScreeningTableMarkup(latest,state.printPrefs.include_latest_screening,state.printPrefs.leave_current_values_blank,"template-screening-table");
      if(!table)return "";
      const tableStyle=[
        "position:absolute","left:"+Number(element.x||0)+"mm","top:"+Number(element.y||0)+"mm",
        "width:"+Number(element.w||dimensions.width-20)+"mm","height:"+Number(element.h||90)+"mm",
        "box-sizing:border-box","overflow:hidden","font-size:"+fontSize+"pt","line-height:1.2",
        "text-align:"+textAlign,"font-weight:"+fontWeight
      ].join(";");
      const tableHeading=element.show_label?"<div style='font-weight:700;margin-bottom:1.5mm'>"+esc(element.label)+"</div>":"";
      return "<div style=\""+tableStyle+"\">"+tableHeading+table+"</div>";
    }
    const style = [
      "position:absolute","display:block",
      "left:"+Number(element.x||0)+"mm","top:"+Number(element.y||0)+"mm",
      "width:"+Number(element.w||45)+"mm","height:"+Number(element.h||8)+"mm",
      "box-sizing:border-box","font-size:"+fontSize+"pt","font-weight:"+fontWeight,
      "text-align:"+textAlign,"line-height:1.25","white-space:pre-wrap",
      "overflow:hidden","overflow-wrap:anywhere","padding:0.5mm","margin:0"
    ].join(";");
    const value=templateValue(element.key,p,latest,age,record,element);
    const label=element.show_label && element.key!=="custom_text" ? "<strong>"+esc(element.label)+": </strong>" : "";
    return "<div style='" + style + "'>" + label + esc(value) + "</div>";
  }).join("");
  return "<article class='print-paper template-print-paper' id='print-paper' data-paper-size='"+esc(template.paper_size||"A4")+"' style='position:relative;box-sizing:border-box;padding:0;overflow:hidden;width:"+dimensions.width+"mm;height:"+dimensions.height+"mm;min-height:"+dimensions.height+"mm'>"+
    backgroundMarkup+elements+"</article>";
}
async function renderPrintPage() {
  if(!state.currentPrint)return;
  const container=$("#view-container");
  const record=state.currentPrint;
  let latest=null;
  if(!record.queued && navigator.onLine)latest=await getLatestScreening(record.patient.id);
  const p=record.patient;
  const age=p.date_of_birth?Math.floor((Date.now()-new Date(p.date_of_birth).getTime())/31557600000):null;
  const valueMap={
    first_name:p.first_name,last_name:p.last_name,
    national_id:formatThaiNationalId(p.nationalId||("•••••••••"+(p.national_id_last4||""))),
    date_of_birth:fmtDate(p.date_of_birth),age:age===null?"—":String(age),
    sex:({female:"หญิง",male:"ชาย",other:"อื่น ๆ",unspecified:"ไม่ระบุ"})[p.sex]||"—",
    phone:p.phone,address:p.address?.raw||""
  };
  let templates=[];
  if(navigator.onLine){
    const result=await db.from("print_templates").select("id,name,elements,background_storage_path,is_default,paper_size,page_width_mm,page_height_mm,orientation").order("updated_at",{ascending:false});
    if(!result.error)templates=result.data||[];
  }
  const chosenTemplate=templates.find((item)=>item.id===state.selectedPrintTemplate) ||
    templates.find((item)=>item.is_default) || null;
  state.selectedPrintTemplate=chosenTemplate?.id || "";
  const includeBackground=state.printPrefs.include_background!==false;
  let backgroundUrl=null;
  if(includeBackground && chosenTemplate?.background_storage_path && navigator.onLine){
    const signed=await db.storage.from("clinical-documents").createSignedUrl(chosenTemplate.background_storage_path,900);
    backgroundUrl=signed.data?.signedUrl || null;
    if(backgroundUrl && chosenTemplate.background_storage_path.toLowerCase().endsWith(".pdf")){
      try{
        const pdfjs=await import("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";
        const pdf=await pdfjs.getDocument(backgroundUrl).promise;
        const page=await pdf.getPage(1);
        const viewport=page.getViewport({scale:3});
        const canvas=document.createElement("canvas");
        canvas.width=viewport.width;canvas.height=viewport.height;
        await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
        backgroundUrl=canvas.toDataURL("image/png");
      }catch(error){toast("เปิดพื้นหลัง PDF ไม่สำเร็จ: "+error.message,"error");backgroundUrl=null;}
    }
  }
  let paperMarkup="";
  if(chosenTemplate){
    paperMarkup=buildTemplatePaper(chosenTemplate,p,latest,age,backgroundUrl,record);
  } else {
    const personalMarkup=personalFields.filter(([key])=>state.printPrefs.personal_fields.includes(key)).map(([key,label])=>{
      return "<div class='print-field'><span>"+label+"</span><strong>"+esc(valueMap[key]||"—")+"</strong></div>";
    }).join("");
    const tableMarkup=buildScreeningTableMarkup(latest,state.printPrefs.include_latest_screening,state.printPrefs.leave_current_values_blank);
    const historyMarkup=tableMarkup?"<h3 style='font-size:12pt;margin:9mm 0 2mm'>ตารางตรวจคัดกรองและเปรียบเทียบผล</h3>"+tableMarkup+(hasScreeningResults(latest)?"<p style='font-size:9pt;margin-top:3mm'>วันที่ตรวจล่าสุด: "+fmtDate(latest.checked_at||latest.created_at)+"</p>":""):"";
    const standardDimensions=getPaperDimensions(state.printPrefs.paper_size||"A4");
    paperMarkup="<article class='print-paper' id='print-paper' data-paper-size='"+esc(state.printPrefs.paper_size||"A4")+"' style='width:"+standardDimensions.width+"mm;min-height:"+standardDimensions.height+"mm'><h2>ใบบันทึกข้อมูลผู้รับบริการ</h2><p class='sub'>ออกหน่วยตรวจคัดกรองเบาหวาน · "+esc(record.event?.title||"")+"</p><div class='print-grid'>"+
      personalMarkup+"</div>"+historyMarkup+
      "<div style='display:flex;justify-content:space-between;margin-top:18mm;font-size:10pt'><div style='text-align:center;width:42%'>ลงชื่อผู้รับบริการ<br><br>........................................</div><div style='text-align:center;width:42%'>ลงชื่อเจ้าหน้าที่<br><br>........................................</div></div></article>";
  }
  const templateOptions="<option value=''>ใบบันทึกมาตรฐาน</option>"+templates.map((item)=>"<option value='"+item.id+"' "+(chosenTemplate?.id===item.id?"selected":"")+">"+esc(item.name)+" ("+(item.paper_size||"A4")+")</option>").join("");
  const paperSize=chosenTemplate?.paper_size||state.printPrefs.paper_size||"A4";
  const activePaperDimensions=chosenTemplate?templateDimensions(chosenTemplate):getPaperDimensions(paperSize);
  let dynamicPageStyle=$("#dynamic-print-page-size");
  if(!dynamicPageStyle){dynamicPageStyle=document.createElement("style");dynamicPageStyle.id="dynamic-print-page-size";document.head.appendChild(dynamicPageStyle);}
  dynamicPageStyle.textContent="@media print{@page{size:"+activePaperDimensions.width+"mm "+activePaperDimensions.height+"mm;margin:0}.print-paper{width:"+activePaperDimensions.width+"mm!important;min-height:"+activePaperDimensions.height+"mm!important}.template-print-paper{height:"+activePaperDimensions.height+"mm!important;min-height:"+activePaperDimensions.height+"mm!important;max-height:"+activePaperDimensions.height+"mm!important;box-sizing:border-box!important}}";
  const queuedNotice=record.queued?"<div class='notice warn no-print' style='margin-bottom:15px'>ข้อมูลนี้บันทึกไว้ในอุปกรณ์และยังไม่ถูกส่งเข้าฐานข้อมูลส่วนกลาง จะแสดงสถานะรอซิงก์จนกว่าจะออนไลน์</div>":"";
  const fieldChecks=personalFields.map(([key,label])=>"<label class='checkbox-row'><input type='checkbox' data-print-field='"+key+"' "+(state.printPrefs.personal_fields.includes(key)?"checked":"")+"> "+label+"</label>").join("");
  container.innerHTML=
    "<div class='page-head no-print'><div><h1>ใบบันทึกข้อมูลส่วนบุคคล</h1><p>ลงทะเบียนแล้ว · ตรวจสอบรายละเอียดก่อนพิมพ์เอกสาร</p></div><div class='button-row'><button class='btn secondary' id='back-register'>"+(record.fromPatient?"กลับรายการผู้รับบริการ":"ลงทะเบียนคนถัดไป")+"</button><button class='btn primary' id='print-now'>▤ พิมพ์เอกสาร</button></div></div>"+
    queuedNotice+
    "<div class='grid two-col no-print' style='align-items:start;margin-bottom:16px'>"+
      "<div class='card'><h3 class='section-title'>ตั้งค่าข้อมูลที่จะพิมพ์</h3><div class='stack'>"+
        "<div class='field'><label>เลือกแบบฟอร์ม</label><select id='print-template'>"+templateOptions+"</select></div>"+
        "<div class='field'><label>ขนาดกระดาษ</label><select id='print-paper-size' "+(chosenTemplate?"disabled":"")+"><option value='A4' "+(paperSize==="A4"?"selected":"")+">A4</option><option value='A5' "+(paperSize==="A5"?"selected":"")+">A5</option><option value='A6' "+(paperSize==="A6"?"selected":"")+">A6</option></select>"+(chosenTemplate?"<div class='hint'>ขนาดกระดาษของแบบฟอร์มนี้แก้ได้ในเมนูออกแบบเอกสาร</div>":"")+"</div>"+
        (chosenTemplate?"<div class='notice'>กำลังใช้แบบฟอร์ม: "+esc(chosenTemplate.name)+" · จัดตำแหน่งตามแม่แบบที่บันทึกไว้</div><label class='checkbox-row'><input id='include-background' type='checkbox' "+(includeBackground?"checked":"")+"> พิมพ์พื้นหลังแบบฟอร์ม</label>":"")+
        fieldChecks+
        "<div class='divider'></div>"+
        "<label class='checkbox-row'><input id='auto-print' type='checkbox' "+(state.printPrefs.auto_print_after_registration?"checked":"")+"> เปิดหน้าต่างพิมพ์อัตโนมัติหลังลงทะเบียน</label>"+
        "<label class='checkbox-row'><input id='include-history' type='checkbox' "+(state.printPrefs.include_latest_screening?"checked":"")+"> แสดงผลตรวจครั้งล่าสุดเพื่อเปรียบเทียบ</label>"+
        "<label class='checkbox-row'><input id='blank-current' type='checkbox' "+(state.printPrefs.leave_current_values_blank?"checked":"")+"> เว้นช่องผลตรวจปีปัจจุบันว่างไว้สำหรับเขียน</label>"+
        "<div class='field'><label>จำนวนชุด</label><input id='print-copies' type='number' min='1' max='5' value='"+(state.printPrefs.copies||1)+"'></div>"+
        "<button class='btn secondary full' id='save-print-prefs'>บันทึกค่าตั้งต้น</button></div></div>"+
      "<div class='card'><h3 class='section-title'>ข้อมูลการลงทะเบียน</h3><div class='stack'>"+
        "<div><div class='small-text'>ผู้รับบริการ</div><strong>"+esc(p.first_name)+" "+esc(p.last_name)+"</strong></div>"+
        "<div><div class='small-text'>รอบออกหน่วย</div><strong>"+esc(record.event?.title||"—")+"</strong><div class='small-text'>"+fmtDate(record.event?.event_date)+"</div></div>"+
        "<div><div class='small-text'>อายุโดยประมาณ</div><strong>"+(age===null?"—":String(age))+"</strong></div>"+
        "<span class='badge success'>เตรียมเอกสารแล้ว</span></div></div></div>"+
    "<div class='print-preview'>"+paperMarkup+"</div>";
  $$("[data-print-field]").forEach((input)=>input.onchange=()=>{
    const key=input.dataset.printField;
    state.printPrefs.personal_fields=input.checked?[...state.printPrefs.personal_fields,key]:state.printPrefs.personal_fields.filter((item)=>item!==key);
    renderPrintPage();
  });
  $("#auto-print").onchange=()=>{state.printPrefs.auto_print_after_registration=$("#auto-print").checked;};
  $("#include-history").onchange=()=>{state.printPrefs.include_latest_screening=$("#include-history").checked;renderPrintPage();};
  $("#blank-current").onchange=()=>{state.printPrefs.leave_current_values_blank=$("#blank-current").checked;renderPrintPage();};
  $("#print-template").onchange=()=>{state.selectedPrintTemplate=$("#print-template").value;renderPrintPage();};
  const includeBackgroundInput=$("#include-background");
  if(includeBackgroundInput)includeBackgroundInput.onchange=()=>{state.printPrefs.include_background=includeBackgroundInput.checked;renderPrintPage();};
  $("#print-paper-size").onchange=()=>{state.printPrefs.paper_size=$("#print-paper-size").value;renderPrintPage();};
  $("#save-print-prefs").onclick=async()=>{
    state.printPrefs.copies=Math.min(5,Math.max(1,Number($("#print-copies").value)||1));
    try{await savePrintPrefs();toast("บันทึกค่าการพิมพ์แล้ว","success");}catch(error){toast(error.message,"error");}
  };
  $("#print-now").onclick=()=>{
    const paper=$("#print-paper");
    const printSize=paper?.dataset.paperSize||"A4";
    const dims=chosenTemplate?templateDimensions(chosenTemplate):getPaperDimensions(printSize);
    let printStyle=$("#dynamic-print-page-size");
    if(!printStyle){printStyle=document.createElement("style");printStyle.id="dynamic-print-page-size";document.head.appendChild(printStyle);}
    printStyle.textContent="@media print{@page{size:"+dims.width+"mm "+dims.height+"mm;margin:0}.print-paper{width:"+dims.width+"mm!important;min-height:"+dims.height+"mm!important}.template-print-paper{height:"+dims.height+"mm!important;min-height:"+dims.height+"mm!important;max-height:"+dims.height+"mm!important;box-sizing:border-box!important}}";
    const copies=Math.min(5,Math.max(1,Number($("#print-copies")?.value)||state.printPrefs.copies||1));
    const current=$("#print-paper");
    const extraPages=[];
    if(current && copies>1){
      const page=current.outerHTML;
      for(let index=1;index<copies;index++){
        const wrapper=document.createElement("div");
        wrapper.innerHTML=page;
        const extra=wrapper.firstElementChild;
        if(extra){current.insertAdjacentElement("afterend",extra);extraPages.push(extra);}
      }
    }
    const cleanup=()=>{extraPages.forEach(page=>page.remove());window.removeEventListener("afterprint",cleanup);};
    window.addEventListener("afterprint",cleanup,{once:true});
    window.print();
    setTimeout(cleanup,30000);
  };
  $("#back-register").onclick=()=>setView(record.fromPatient?"patients":"register");
}
function closePatientModal(backdrop) {
  if(!backdrop)return;
  const keyHandler=backdrop._escapeHandler;
  if(keyHandler)document.removeEventListener("keydown",keyHandler);
  backdrop.remove();
}
function attachPatientModal(backdrop) {
  backdrop.addEventListener("click",(event)=>{if(event.target===backdrop)closePatientModal(backdrop);});
  const handler=(event)=>{if(event.key==="Escape")closePatientModal(backdrop);};
  backdrop._escapeHandler=handler;
  document.addEventListener("keydown",handler);
}
async function fetchPatientNationalId(patientId) {
  const localPatient=state.patients.find((item)=>item.id===patientId);
  if(localPatient?.nationalId && /^\d{13}$/.test(localPatient.nationalId)) return localPatient.nationalId;
  const {data,error}=await db.functions.invoke("patient-identity",{body:{action:"reveal",patientId}});
  if(error)throw error;
  if(data?.error)throw new Error(data.error);
  if(!data?.found||!data.patient)throw new Error("ไม่พบข้อมูลเลขบัตรประชาชน");
  const nationalId=String(data.patient.nationalId||"");
  if(!validateThaiId(nationalId))throw new Error("ไม่สามารถอ่านเลขบัตรประชาชนเต็มได้");
  if(localPatient)localPatient.nationalId=nationalId;
  return nationalId;
}
async function openPatientDetails(patientId) {
  const patient=state.patients.find((item)=>item.id===patientId);
  if(!patient)return;
  const backdrop=document.createElement("div");
  backdrop.className="modal-backdrop";
  backdrop.innerHTML="<div class='modal' style='width:min(100%,850px)'><div class='modal-head'><h3>ข้อมูลผู้รับบริการ</h3><button class='icon-btn' id='patient-detail-close'>✕</button></div><div id='patient-detail-content' class='stack'><div class='empty-state'>กำลังโหลดประวัติ...</div></div></div>";
  document.body.appendChild(backdrop);attachPatientModal(backdrop);
  $("#patient-detail-close",backdrop).onclick=()=>closePatientModal(backdrop);
  try {
    const [registrationsResult]=await Promise.all([
      db.from("registrations").select("id,registered_at,status,notes,outreach_events(title,event_date,location)").eq("patient_id",patientId).order("registered_at",{ascending:false}).limit(30)
    ]);
    if(registrationsResult.error)throw registrationsResult.error;
    const registrations=registrationsResult.data||[];
    let screenings=[];
    if(registrations.length){
      const result=await db.from("screenings").select("id,registration_id,checked_at,weight_kg,height_cm,bmi,waist_cm,systolic_mmhg,diastolic_mmhg,glucose_mg_dl,fasting_status,notes").in("registration_id",registrations.map((item)=>item.id)).order("checked_at",{ascending:false}).limit(60);
      if(result.error)throw result.error;
      screenings=result.data||[];
    }
    let fullNationalId=patient.nationalId||null;
    if(!fullNationalId){
      try{fullNationalId=await fetchPatientNationalId(patientId);}catch(_error){/* Keep the masked value when this role cannot reveal it. */}
    }
    const address=patient.address&&typeof patient.address==="object"?patient.address:{raw:String(patient.address||""),postal_code:""};
    const age=patient.date_of_birth?Math.floor((Date.now()-new Date(patient.date_of_birth).getTime())/31557600000):null;
    const statusLabel={registered:"ลงทะเบียนแล้ว",waiting:"รอตรวจ",screened:"ตรวจแล้ว",referred:"ส่งต่อ",cancelled:"ยกเลิก"};
    const regMarkup=registrations.length?registrations.map((reg)=>{
      const event=reg.outreach_events||{};
      const resultRows=screenings.filter((item)=>item.registration_id===reg.id);
      const resultMarkup=resultRows.length?resultRows.map((item)=>{
        const values=[
          ["น้ำหนัก",item.weight_kg===null?"":item.weight_kg+" kg"],
          ["ส่วนสูง",item.height_cm===null?"":item.height_cm+" cm"],
          ["BMI",item.bmi],
          ["รอบเอว",item.waist_cm===null?"":item.waist_cm+" cm"],
          ["ความดัน",item.systolic_mmhg||item.diastolic_mmhg?String(item.systolic_mmhg??"—")+"/"+String(item.diastolic_mmhg??"—")+" mmHg":""],
          ["น้ำตาล",item.glucose_mg_dl===null?"":item.glucose_mg_dl+" mg/dL"],
          ["งดอาหาร",({fasting:"งดอาหาร",not_fasting:"ไม่งดอาหาร",unknown:"ไม่ทราบ"})[item.fasting_status]||""]
        ].filter((pair)=>pair[1]!==null&&pair[1]!==undefined&&pair[1]!=="");
        return "<div class='notice' style='margin-top:8px'><div class='row space-between'><strong>ผลตรวจ "+fmtDate(item.checked_at)+"</strong>"+(canAdmin()?"<button class='btn danger small' data-delete-screening='"+item.id+"' data-registration-id='"+reg.id+"'>ลบผลตรวจ</button>":"")+"</div><div class='small-text' style='margin-top:4px'>"+values.map((pair)=>esc(pair[0])+": "+esc(pair[1])).join(" · ")+"</div>"+(item.notes?"<div class='small-text'>หมายเหตุ: "+esc(item.notes)+"</div>":"")+"</div>";
      }).join(""):"<div class='small-text' style='margin-top:8px'>ยังไม่มีผลตรวจที่บันทึก</div>";
      return "<div class='card' style='box-shadow:none'><div class='row space-between'><div><strong>"+esc(event.title||"รอบออกหน่วย")+"</strong><div class='small-text'>"+fmtDate(event.event_date)+" · "+esc(event.location||"ไม่ระบุสถานที่")+"</div></div><span class='badge'>"+esc(statusLabel[reg.status]||reg.status||"—")+"</span></div>"+resultMarkup+"</div>";
    }).join(""):"<div class='empty-state'>ยังไม่มีประวัติการลงทะเบียน</div>";
    $("#patient-detail-content",backdrop).innerHTML=
      "<div class='grid two-col'><div class='card' style='box-shadow:none'><div class='small-text'>ชื่อ-นามสกุล</div><strong>"+esc(patient.first_name+" "+patient.last_name)+"</strong>"+
      "<div class='divider'></div><div class='small-text'>เลขประจำตัวประชาชน</div><strong>"+esc(fullNationalId||("•••••••••"+(patient.national_id_last4||"----")))+"</strong>"+
      "<div class='divider'></div><div class='small-text'>วันเกิด / อายุ</div><strong>"+fmtDate(patient.date_of_birth)+" · "+(age===null?"—":String(age))+"</strong>"+
      "<div class='divider'></div><div class='small-text'>เพศ / เบอร์โทรศัพท์</div><strong>"+esc(({female:"หญิง",male:"ชาย",other:"อื่น ๆ",unspecified:"ไม่ระบุ"})[patient.sex]||"ไม่ระบุ")+" · "+esc(patient.phone||"—")+"</strong></div>"+
      "<div class='card' style='box-shadow:none'><div class='small-text'>ที่อยู่</div><strong>"+esc(address.raw||"—")+"</strong><div class='small-text'>รหัสไปรษณีย์: "+esc(address.postal_code||"—")+"</div><div class='divider'></div><div class='small-text'>วันที่เพิ่มข้อมูล</div><strong>"+fmtDate(patient.created_at)+"</strong></div></div>"+
      "<div><h4 class='section-title'>ประวัติการลงทะเบียนและผลตรวจ</h4><div class='stack'>"+regMarkup+"</div></div>"+
      "<div class='button-row' style='justify-content:flex-end'><button class='btn secondary' id='patient-detail-edit'>แก้ไขข้อมูล</button><button class='btn primary' id='patient-detail-print'>พิมพ์ข้อมูล</button></div>";
    $("#patient-detail-content",backdrop).onclick=async(event)=>{
      const deleteButton=event.target.closest("[data-delete-screening]");
      if(!deleteButton)return;
      if(!canAdmin()){toast("เฉพาะเจ้าของระบบหรือผู้ดูแลที่ลบผลตรวจได้","error");return;}
      if(!window.confirm("ยืนยันลบผลตรวจรายการนี้ใช่หรือไม่? การลบไม่สามารถย้อนกลับได้"))return;
      deleteButton.disabled=true;
      try{
        const result=await db.from("screenings").delete().eq("id",deleteButton.dataset.deleteScreening);
        if(result.error)throw result.error;
        const remaining=await db.from("screenings").select("id").eq("registration_id",deleteButton.dataset.registrationId).limit(1);
        if(remaining.error)throw remaining.error;
        if(!remaining.data?.length){
          const statusResult=await db.from("registrations").update({status:"registered"}).eq("id",deleteButton.dataset.registrationId);
          if(statusResult.error)toast("ลบผลตรวจแล้ว แต่ปรับสถานะลงทะเบียนไม่สำเร็จ: "+statusResult.error.message,"error");
        }
        toast("ลบผลตรวจแล้ว","success");
        closePatientModal(backdrop);
        await openPatientDetails(patientId);
      }catch(error){
        deleteButton.disabled=false;
        toast("ลบผลตรวจไม่สำเร็จ: "+(error.message||error),"error");
      }
    };
    $("#patient-detail-edit",backdrop).onclick=()=>{closePatientModal(backdrop);openPatientEditor(patientId);};
    $("#patient-detail-print",backdrop).onclick=async()=>{closePatientModal(backdrop);await printPatientRecord(patientId);};
  }catch(error){
    $("#patient-detail-content",backdrop).innerHTML="<div class='notice warn'>โหลดข้อมูลไม่สำเร็จ: "+esc(error.message||error)+"</div>";
  }
}
async function openPatientEditor(patientId) {
  const patient=state.patients.find((item)=>item.id===patientId);
  if(!patient)return;
  let fullNationalId=patient.nationalId||null;
  if(!fullNationalId){
    try{fullNationalId=await fetchPatientNationalId(patientId);}catch(_error){/* Keep the masked value when this role cannot reveal it. */}
  }
  const address=patient.address&&typeof patient.address==="object"?patient.address:{raw:String(patient.address||""),postal_code:""};
  const backdrop=document.createElement("div");
  backdrop.className="modal-backdrop";
  backdrop.innerHTML="<div class='modal'><div class='modal-head'><h3>แก้ไขข้อมูลผู้รับบริการ</h3><button class='icon-btn' id='patient-edit-close'>✕</button></div>"+
    "<form id='patient-edit-form' class='stack'><div class='notice'>แก้ไขข้อมูลทั่วไปได้ เลขประจำตัวประชาชนถูกเข้ารหัสและไม่สามารถแก้ไขจากแบบฟอร์มนี้ได้</div>"+
    "<div class='form-grid'><div class='field'><label>ชื่อ *</label><input name='first_name' required maxlength='120' value='"+esc(patient.first_name)+"'></div><div class='field'><label>นามสกุล *</label><input name='last_name' required maxlength='120' value='"+esc(patient.last_name)+"'></div>"+
    "<div class='field'><label>วันเกิด</label><input name='date_of_birth' type='date' value='"+esc(patient.date_of_birth||"")+"'></div><div class='field'><label>เพศ</label><select name='sex'><option value='unspecified'>ไม่ระบุ</option><option value='female'>หญิง</option><option value='male'>ชาย</option><option value='other'>อื่น ๆ</option></select></div>"+
    "<div class='field'><label>เบอร์โทรศัพท์</label><input name='phone' maxlength='30' value='"+esc(patient.phone||"")+"' placeholder='เบอร์โทรศัพท์'></div><div class='field'><label>เลขประจำตัวประชาชน</label><input value='"+esc(fullNationalId||("•••••••••"+(patient.national_id_last4||"----")))+"' disabled></div></div>"+
    "<div class='field'><label>ที่อยู่</label><textarea name='address_raw'>"+esc(address.raw||"")+"</textarea></div><div class='field'><label>รหัสไปรษณีย์</label><input name='postal_code' maxlength='10' value='"+esc(address.postal_code||"")+"' /></div>"+
    "<div class='form-actions'><button type='button' class='btn secondary' id='patient-edit-cancel'>ยกเลิก</button><button type='submit' class='btn primary'>บันทึกการแก้ไข</button></div></form></div>";
  document.body.appendChild(backdrop);attachPatientModal(backdrop);
  $("#patient-edit-close",backdrop).onclick=()=>closePatientModal(backdrop);
  $("#patient-edit-cancel",backdrop).onclick=()=>closePatientModal(backdrop);
  $("#patient-edit-form",backdrop).elements.sex.value=patient.sex||"unspecified";
  $("#patient-edit-form",backdrop).onsubmit=async(event)=>{
    event.preventDefault();
    const form=event.currentTarget,button=form.querySelector("button[type=submit]");
    const values=Object.fromEntries(new FormData(form).entries());
    const payload={
      first_name:values.first_name.trim(),last_name:values.last_name.trim(),
      date_of_birth:values.date_of_birth||null,sex:values.sex||"unspecified",phone:values.phone.trim()||null,
      address:{raw:values.address_raw.trim(),postal_code:values.postal_code.trim()}
    };
    if(!payload.first_name||!payload.last_name){toast("กรุณากรอกชื่อและนามสกุล","error");return;}
    button.disabled=true;button.textContent="กำลังบันทึก...";
    try{
      const result=await db.from("patients").update(payload).eq("id",patientId).select("id,first_name,last_name,national_id_last4,date_of_birth,sex,phone,address,created_at").single();
      if(result.error)throw result.error;
      const index=state.patients.findIndex((item)=>item.id===patientId);
      if(index>=0)state.patients[index]={...state.patients[index],...result.data};
      closePatientModal(backdrop);toast("แก้ไขข้อมูลผู้รับบริการแล้ว","success");
      await renderPatients();
    }catch(error){button.disabled=false;button.textContent="บันทึกการแก้ไข";toast("บันทึกไม่สำเร็จ: "+(error.message||error),"error");}
  };
}
async function printPatientRecord(patientId) {
  const patient=state.patients.find((item)=>item.id===patientId);
  if(!patient)return;
  try{
    const result=await db.from("registrations").select("id,registered_at,status,outreach_events(title,event_date,location)").eq("patient_id",patientId).order("registered_at",{ascending:false}).limit(1);
    if(result.error)throw result.error;
    const registration=result.data?.[0]||null;
    let fullNationalId=patient.nationalId||null;
    if(!fullNationalId){
      try{fullNationalId=await fetchPatientNationalId(patientId);}catch(_error){/* Print may continue with the masked ID if reveal is not permitted. */}
    }
    state.currentPrint={
      patient:{...patient,nationalId:fullNationalId,national_id_last4:patient.national_id_last4},
      registration,event:registration?.outreach_events||null,queued:false,fromPatient:true
    };
    await renderPrintPage();
  }catch(error){toast("เปิดเอกสารพิมพ์ไม่สำเร็จ: "+(error.message||error),"error");}
}
async function renderPatients() {
  const container=$("#view-container");
  if(!navigator.onLine){container.innerHTML="<div class='notice warn'>รายการผู้รับบริการต้องเชื่อมต่อฐานข้อมูลเพื่อค้นหา ข้อมูลที่รอซิงก์จะยังอยู่ในอุปกรณ์นี้</div>";return;}
  const {data,error}=await db.from("patients").select("id,first_name,last_name,national_id_last4,date_of_birth,sex,phone,address,created_at").order("created_at",{ascending:false}).limit(250);
  if(error)throw error;
  state.patients=data||[];
  container.innerHTML=
    "<div class='page-head'><div><h1>ผู้รับบริการ</h1><p>ทะเบียนบุคคลกลาง ผู้รับบริการหนึ่งคนสามารถลงทะเบียนได้หลายรอบ</p></div><button class='btn primary' id='add-patient'>＋ ลงทะเบียนใหม่</button></div>"+
    "<div class='card'><div class='row space-between' style='margin-bottom:8px;gap:12px;flex-wrap:wrap'><input class='search-input' id='patient-search' placeholder='ค้นหาชื่อ นามสกุล หรือเลขบัตร 13 หลัก' style='max-width:480px' value='"+esc(state.patientSearchQuery)+"'><span class='small-text'>"+state.patients.length+" รายการล่าสุด</span></div><div id='patient-search-feedback' class='small-text' style='min-height:18px;margin-bottom:8px'>ค้นหาเลขบัตรได้ครบ 13 หลัก</div>"+
    "<div class='table-wrap'><table class='data-table'><thead><tr><th>ชื่อ-นามสกุล</th><th>เลขบัตร</th><th>วันเกิด</th><th>เพศ</th><th>เบอร์โทร</th><th>จัดการ</th></tr></thead><tbody id='patients-body'></tbody></table></div></div>";
  const feedback=$("#patient-search-feedback");
  let searchMatch=null,searchTimer=null,searchRequest=0;
  const draw=(query=state.patientSearchQuery||"")=>{
    state.patientSearchQuery=query;
    const q=query.trim().toLowerCase();
    const digits=query.replace(/\D/g,"");
    let rows=state.patients.filter((p)=>(p.first_name+" "+p.last_name+" "+(p.national_id_last4||"")).toLowerCase().includes(q));
    if(searchMatch&&searchMatch.nationalId&&digits===searchMatch.nationalId&&!rows.some((p)=>p.id===searchMatch.id))rows=[searchMatch,...rows];
    $("#patients-body").innerHTML=rows.length?rows.map((p)=>{
      const nationalIdCell=p.nationalId&&!p.hideNationalId
        ? "<span>"+esc(p.nationalId)+"</span> <button class='btn secondary small' data-patient-action='hide-id' data-patient-id='"+p.id+"'>ซ่อน</button>"
        : "<span>•••••••••"+esc(p.national_id_last4||"----")+"</span> <button class='btn secondary small' data-patient-action='reveal-id' data-patient-id='"+p.id+"'>แสดงเต็ม</button>";
      return "<tr><td><strong>"+esc(p.first_name+" "+p.last_name)+"</strong></td><td>"+nationalIdCell+"</td><td>"+fmtDate(p.date_of_birth)+"</td><td>"+esc(({female:"หญิง",male:"ชาย",other:"อื่น ๆ",unspecified:"ไม่ระบุ"})[p.sex]||"ไม่ระบุ")+"</td><td>"+esc(p.phone||"—")+"</td>"+
      "<td><div class='button-row' style='gap:5px'><button class='btn secondary small' data-patient-action='view' data-patient-id='"+p.id+"'>ดูข้อมูล</button><button class='btn secondary small' data-patient-action='edit' data-patient-id='"+p.id+"'>แก้ไข</button><button class='btn primary small' data-patient-action='print' data-patient-id='"+p.id+"'>พิมพ์</button>"+"<button class='btn danger small' data-patient-action='delete' data-patient-id='"+p.id+"'>ลบผู้รับบริการ</button>"+"</div></td></tr>";
    }).join(""):"<tr><td colspan='6' class='empty-state'>ไม่พบข้อมูล</td></tr>";
  };
  draw();
  $("#patient-search").oninput=(event)=>{
    const query=event.target.value;
    const requestId=++searchRequest;
    draw(query);
    if(searchTimer)clearTimeout(searchTimer);
    searchMatch=null;
    const digits=query.replace(/\D/g,"");
    const exactId=/^[\d\s-]+$/.test(query.trim())&&digits.length===13;
    if(!exactId){feedback.textContent="ค้นหาจากชื่อ นามสกุล หรือพิมพ์เลขบัตรให้ครบ 13 หลัก";return;}
    feedback.textContent="กำลังค้นหาจากเลขบัตรประชาชน 13 หลัก...";
    searchTimer=setTimeout(async()=>{
      try{
        const {data,error}=await db.functions.invoke("patient-identity",{body:{action:"lookup",nationalId:digits}});
        if(requestId!==searchRequest)return;
        if(error)throw error;
        if(data?.error)throw new Error(data.error);
        if(!data?.found||!data.patient){feedback.textContent="ไม่พบผู้รับบริการที่ตรงกับเลขบัตรนี้";draw(query);return;}
        const found={
          id:data.patient.id,nationalId:data.patient.nationalId||digits,national_id_last4:data.patient.nationalIdLast4,
          first_name:data.patient.firstName,last_name:data.patient.lastName,date_of_birth:data.patient.dateOfBirth,
          sex:data.patient.sex,phone:data.patient.phone,address:data.patient.address||{},created_at:null
        };
        searchMatch=found;
        const index=state.patients.findIndex((item)=>item.id===found.id);
        if(index>=0)state.patients[index]={...state.patients[index],...found};else state.patients.unshift(found);
        feedback.textContent="พบข้อมูลตรงกับเลขบัตร 13 หลักแล้ว";
        draw(query);
      }catch(error){
        if(requestId!==searchRequest)return;
        feedback.textContent=error.message||"ค้นหาเลขบัตรไม่สำเร็จ";
      }
    },250);
  };
  $("#patients-body").onclick=async(event)=>{
    const button=event.target.closest("[data-patient-action]");
    if(!button)return;
    const patientId=button.dataset.patientId;
    const action=button.dataset.patientAction;
    if(action==="reveal-id"){
      button.disabled=true;button.textContent="กำลังโหลด...";
      try{
        await fetchPatientNationalId(patientId);
        const patient=state.patients.find((item)=>item.id===patientId);
        if(patient)patient.hideNationalId=false;
        draw(state.patientSearchQuery);
      }catch(error){
        button.disabled=false;button.textContent="แสดงเต็ม";
        toast("แสดงเลขบัตรไม่สำเร็จ: "+(error.message||error),"error");
      }
      return;
    }
    if(action==="hide-id"){
      const patient=state.patients.find((item)=>item.id===patientId);
      if(patient)patient.hideNationalId=true;
      draw(state.patientSearchQuery);
      return;
    }
    if(action==="delete"){
      if(!canAdmin()){toast("เฉพาะเจ้าของระบบหรือผู้ดูแลที่ลบข้อมูลผู้รับบริการได้","error");return;}
      const patient=state.patients.find((item)=>item.id===patientId);
      if(!patient)return;
      button.disabled=true;
      try{
        const registrationsResult=await db.from("registrations").select("id").eq("patient_id",patientId);
        if(registrationsResult.error)throw registrationsResult.error;
        const registrationIds=(registrationsResult.data||[]).map((item)=>item.id);
        let screeningCount=0;
        if(registrationIds.length){
          const screeningResult=await db.from("screenings").select("id",{count:"exact",head:true}).in("registration_id",registrationIds);
          if(screeningResult.error)throw screeningResult.error;
          screeningCount=screeningResult.count||0;
        }
        const name=patient.first_name+" "+patient.last_name;
        const message="ยืนยันลบผู้รับบริการ \""+name+"\" ใช่หรือไม่?\\n\\nประวัติลงทะเบียนที่จะถูกลบ: "+registrationIds.length+"\\nผลตรวจที่จะถูกลบ: "+screeningCount+"\\n\\nระบบจะลบข้อมูลบุคคลและประวัติทั้งหมดอย่างถาวร";
        if(!window.confirm(message)){button.disabled=false;return;}
        const result=await db.rpc("admin_delete_patient_record",{p_patient_id:patientId});
        if(result.error)throw result.error;
        state.patients=state.patients.filter((item)=>item.id!==patientId);
        searchMatch=null;state.patientSearchQuery="";
        $("#patient-search").value="";
        toast("ลบข้อมูลผู้รับบริการและประวัติที่เกี่ยวข้องแล้ว","success");
        draw("");
      }catch(error){
        button.disabled=false;
        toast("ลบข้อมูลไม่สำเร็จ: "+(error.message||error),"error");
      }
      return;
    }
    if(action==="view")await openPatientDetails(patientId);
    if(action==="edit")await openPatientEditor(patientId);
    if(action==="print")await printPatientRecord(patientId);
  };
  $("#add-patient").onclick=()=>setView("register");
}
async function renderScreening() {
  const container=$("#view-container");
  if(!navigator.onLine){container.innerHTML="<div class='notice warn'>การบันทึกผลตรวจต้องออนไลน์ในรุ่นนี้ โปรดเชื่อมต่ออินเทอร์เน็ตก่อน</div>";return;}
  const {data,error}=await db.from("registrations")
    .select("id,registered_at,status,patients(first_name,last_name,national_id_last4),outreach_events(title,event_date)")
    .neq("status","cancelled").order("registered_at",{ascending:false}).limit(120);
  if(error)throw error;
  const registrations=data||[];
  container.innerHTML=`
    <div class="page-head"><div><h1>บันทึกผลตรวจ</h1><p>บันทึกผลตรวจเป็นรายครั้ง แยกจากข้อมูลส่วนบุคคลและเก็บประวัติเดิม</p></div></div>
    <div class="grid two-col">
      <div class="card"><form id="screening-form" class="stack">
        <div class="field"><label>เลือกรายการลงทะเบียน *</label><select name="registration_id" required><option value="">เลือกรายชื่อ</option>
        ${registrations.map((row)=>"<option value='"+row.id+"'>"+esc(row.patients?.first_name||"")+" "+esc(row.patients?.last_name||"")+" · "+esc(row.outreach_events?.title||"")+" · "+fmtDate(row.outreach_events?.event_date)+"</option>").join("")}</select></div>
        <div class="form-grid"><div class="field"><label>น้ำหนัก (kg)</label><input name="weight_kg" type="number" min="0" max="500" step=".1"></div><div class="field"><label>ส่วนสูง (cm)</label><input name="height_cm" type="number" min="0" max="260" step=".1"></div>
        <div class="field"><label>รอบเอว (cm)</label><input name="waist_cm" type="number" min="0" max="300" step=".1"></div><div class="field"><label>ความดันตัวบน (mmHg)</label><input name="systolic_mmhg" type="number" min="0" max="350"></div>
        <div class="field"><label>ความดันตัวล่าง (mmHg)</label><input name="diastolic_mmhg" type="number" min="0" max="250"></div><div class="field"><label>น้ำตาลในเลือด (mg/dL)</label><input name="glucose_mg_dl" type="number" min="0" max="2000" step=".1"></div>
        <div class="field"><label>สถานะการงดอาหาร</label><select name="fasting_status"><option value="unknown">ไม่ทราบ</option><option value="fasting">งดอาหาร</option><option value="not_fasting">ไม่งดอาหาร</option></select></div></div>
        <div class="field"><label>หมายเหตุ</label><textarea name="notes"></textarea></div>
        <div class="notice">BMI คำนวณอัตโนมัติจากน้ำหนักและส่วนสูงในฐานข้อมูล</div>
        <div class="form-actions"><button class="btn primary" type="submit">บันทึกผลตรวจ</button></div>
      </form></div>
      <div class="card"><h3 class="section-title">รายชื่อที่รอตรวจ</h3><div class="stack">${registrations.filter((row)=>row.status!=="screened").slice(0,10).map((row)=>"<div class='row space-between'><div><strong style='font-size:12px'>"+esc(row.patients?.first_name||"")+" "+esc(row.patients?.last_name||"")+"</strong><div class='small-text'>"+esc(row.outreach_events?.title||"")+"</div></div><span class='badge warning'>รอตรวจ</span></div>").join("")||"<div class='empty-state'>ไม่มีรายการรอตรวจ</div>"}</div></div>
    </div>`;
  $("#screening-form").onsubmit=async(event)=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget), values=Object.fromEntries(form.entries());
    const number=(key)=>values[key]===""?null:Number(values[key]);
    const {error}=await db.from("screenings").insert({
      registration_id:values.registration_id,measured_by:state.user.id,
      weight_kg:number("weight_kg"),height_cm:number("height_cm"),waist_cm:number("waist_cm"),
      systolic_mmhg:number("systolic_mmhg"),diastolic_mmhg:number("diastolic_mmhg"),
      glucose_mg_dl:number("glucose_mg_dl"),fasting_status:values.fasting_status,notes:values.notes||null
    });
    if(error){toast("บันทึกผลตรวจไม่สำเร็จ: "+error.message,"error");return;}
    await db.from("registrations").update({status:"screened"}).eq("id",values.registration_id);
    toast("บันทึกผลตรวจแล้ว","success"); await renderScreening();
  };
}
async function renderReports() {
  const container=$("#view-container");
  if(!navigator.onLine){container.innerHTML="<div class='notice warn'>รายงานต้องเชื่อมต่อฐานข้อมูล</div>";return;}
  const [events,patients,regs,screens]=await Promise.all([
    db.from("outreach_events").select("id,title,event_date,status").order("event_date",{ascending:false}).limit(100),
    db.from("patients").select("id",{count:"exact",head:true}),
    db.from("registrations").select("id",{count:"exact",head:true}),
    db.from("registrations").select("id",{count:"exact",head:true}).eq("status","screened")
  ]);
  container.innerHTML=`
    <div class="page-head"><div><h1>รายงานสรุป</h1><p>สรุปข้อมูลการออกหน่วยจากฐานข้อมูลส่วนกลาง</p></div><button class="btn secondary" onclick="window.print()">พิมพ์รายงาน</button></div>
    <div class="grid stats-grid">
      <div class="stat-card"><div><div class="label">ผู้รับบริการ</div><div class="value">${patients.count||0}</div></div><div class="stat-icon">♙</div></div>
      <div class="stat-card"><div><div class="label">ลงทะเบียน</div><div class="value">${regs.count||0}</div></div><div class="stat-icon blue">＋</div></div>
      <div class="stat-card"><div><div class="label">ตรวจแล้ว</div><div class="value">${screens.count||0}</div></div><div class="stat-icon">✓</div></div>
      <div class="stat-card"><div><div class="label">รอบออกหน่วย</div><div class="value">${events.data?.length||0}</div></div><div class="stat-icon amber">▣</div></div>
    </div>
    <div class="card"><h3 class="section-title">รายการรอบออกหน่วย</h3><div class="table-wrap"><table class="data-table"><thead><tr><th>ชื่อกิจกรรม</th><th>วันที่</th><th>สถานะ</th></tr></thead><tbody>${(events.data||[]).map((row)=>"<tr><td>"+esc(row.title)+"</td><td>"+fmtDate(row.event_date)+"</td><td>"+esc(row.status)+"</td></tr>").join("")||"<tr><td colspan='3' class='empty-state'>ยังไม่มีข้อมูล</td></tr>"}</tbody></table></div></div>`;
}
async function renderSettings() {
  const container=$("#view-container");
  const pending=await pendingQueueCount();
  container.innerHTML=`
    <div class="page-head"><div><h1>ตั้งค่าระบบ</h1><p>บัญชีเจ้าหน้าที่ สถานะการซิงก์ และข้อมูลที่เก็บไว้ในอุปกรณ์</p></div></div>
    <div class="grid two-col">
      <div class="card"><h3 class="section-title">บัญชีที่เข้าสู่ระบบ</h3><div class="stack">
        <div><div class="small-text">ชื่อ</div><strong>${esc(state.profile.display_name||"—")}</strong></div>
        <div><div class="small-text">อีเมล</div><strong>${esc(state.user.email||"—")}</strong></div>
        <div><div class="small-text">บทบาท</div><strong>${esc(state.profile.role)}</strong></div>
        <div><div class="small-text">สถานะ</div><span class="badge success">อนุมัติแล้ว</span></div>
        <button class="btn secondary" id="signout">ออกจากระบบ</button>
      </div></div>
      <div class="card"><h3 class="section-title">Offline & Sync</h3><div class="stack">
        <div class="row space-between"><span class="small-text">การเชื่อมต่อ</span><strong>${navigator.onLine?"ออนไลน์":"ออฟไลน์"}</strong></div>
        <div class="row space-between"><span class="small-text">รายการรอซิงก์</span><strong id="settings-pending">${pending}</strong></div>
        <button class="btn primary" id="settings-sync">ซิงก์ตอนนี้</button>
        <button class="btn danger" id="clear-offline">ล้างข้อมูลออฟไลน์ในอุปกรณ์นี้</button>
        <div class="notice warn">ล้างข้อมูลออฟไลน์จะลบรายการที่ยังไม่ได้ส่งขึ้นฐานข้อมูลอย่างถาวร ควรตรวจสอบคิวก่อนเสมอ</div>
      </div></div>
      <div class="card"><h3 class="section-title">ความปลอดภัยข้อมูล</h3><p class="small-text">เลขบัตรประชาชนเต็มจะถูกเข้ารหัสบนเซิร์ฟเวอร์ ส่วนตารางผู้ป่วยส่งให้เว็บเฉพาะเลขท้าย 4 หลัก ควรล็อกอุปกรณ์เมื่อไม่ใช้งานและล้างข้อมูลในเครื่องที่เลิกใช้</p></div>
      <div class="card"><h3 class="section-title">การใช้งานระบบ</h3><p class="small-text">รุ่นแรกของ ScreenCare · PWA · Supabase · Offline encrypted queue</p><span class="badge info">Version 0.1.0</span></div>
    </div>`;
  $("#signout").onclick=async()=>{await db.auth.signOut();state.user=null;state.profile=null;showAuth();};
  $("#settings-sync").onclick=syncQueue;
  $("#clear-offline").onclick=async()=>{
    if(!confirm("ยืนยันลบคิวที่ยังไม่ซิงก์ทั้งหมดจากอุปกรณ์นี้หรือไม่?"))return;
    await clearQueue(); await updatePendingCount(); toast("ล้างข้อมูลออฟไลน์แล้ว","success"); await renderSettings();
  };
}
async function renderTemplates() {
  const container=$("#view-container");
  let templates=[];
  if(navigator.onLine){
    const {data,error}=await db.from("print_templates").select("*").order("updated_at",{ascending:false});
    if(error)throw error; templates=data||[];
  }
  const active=state.currentTemplate || templates[0] || null;
  if(active && !state.currentTemplate) selectTemplate(active);
  if(!state.currentTemplate) {
    state.currentTemplate={id:null,name:"แบบฟอร์มใหม่",paper_size:"A4",orientation:"portrait",page_width_mm:210,page_height_mm:297,elements:[],background_storage_path:null,print_preferences:{}};
    state.templateElements=[];
  }
  if(state.currentTemplate.background_storage_path && !state.templateBackgroundUrl && navigator.onLine){
    const signed=await db.storage.from("clinical-documents").createSignedUrl(state.currentTemplate.background_storage_path,3600);
    state.templateBackgroundUrl=signed.data?.signedUrl||null;
    state.templateBackgroundType=state.currentTemplate.background_storage_path.toLowerCase().endsWith(".pdf")?"application/pdf":"image/png";
    if(state.templateBackgroundUrl && state.templateBackgroundType==="application/pdf"){
      try{
        const pdfjs=await import("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";
        const pdf=await pdfjs.getDocument(state.templateBackgroundUrl).promise;
        const page=await pdf.getPage(1);const viewport=page.getViewport({scale:2});
        const canvas=document.createElement("canvas");canvas.width=viewport.width;canvas.height=viewport.height;
        await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
        state.templateCanvasData=canvas.toDataURL("image/png");
      }catch(error){toast("เปิดตัวอย่าง PDF ไม่สำเร็จ: "+error.message,"error");}
    }
  }
  container.innerHTML=`
    <div class="page-head"><div><h1>ออกแบบเอกสาร</h1><p>อัปโหลดแบบฟอร์มและลากกรอบข้อมูลไปยังตำแหน่งที่ต้องการสำหรับการพิมพ์</p></div><div class="button-row"><button class="btn secondary" id="sample-template">แบบฟอร์มตัวอย่าง</button><button class="btn secondary" id="new-template">＋ แบบฟอร์มใหม่</button><button class="btn primary" id="save-template">บันทึกแบบฟอร์ม</button></div></div>
    <div class="template-layout">
      <div class="card"><h3 class="section-title">เครื่องมือ</h3><div class="tool-list">
        ${fieldOptions.map(([key,label])=>"<button class='tool-item' data-add-field='"+key+"'>＋ "+label+"</button>").join("")}
      </div><div class="divider"></div><div class="field"><label>ชื่อแบบฟอร์ม</label><input id="template-name" value="${esc(state.currentTemplate.name)}"></div>
        <div class="field" style="margin-top:9px"><label>พื้นหลังกระดาษ PDF / รูปภาพ</label><input type="file" id="template-file" accept="application/pdf,image/png,image/jpeg"></div>
        <div class="small-text">รองรับ PDF, PNG และ JPG · เก็บไฟล์ใน Private Storage</div>
        <div class="divider"></div><div class="field"><label>ขนาดกระดาษ</label><select id="template-size"><option value="A4">A4 · 210 × 297 mm</option><option value="A5">A5 · 148 × 210 mm</option><option value="A6">A6 · 105 × 148 mm</option></select></div>
      </div>
      <div class="card"><div class="row space-between" style="margin-bottom:10px"><strong style="font-size:12px">พื้นที่จัดวางแบบฟอร์ม</strong><span class="small-text">ลากกรอบเพื่อย้ายตำแหน่ง</span></div>
        <div class="template-toolbar">
          <button class="btn secondary small" id="template-preview-toggle">ดูตัวอย่างเอกสาร</button>
          <label class="checkbox-row"><input type="checkbox" id="template-snap" checked> ล็อกแนวกริด</label>
          <div class="field template-grid-step"><label for="template-grid-step">ระยะกริด</label><select id="template-grid-step"><option value="1">1 mm</option><option value="2" selected>2 mm</option><option value="5">5 mm</option><option value="10">10 mm</option></select></div>
          <span class="small-text" id="template-selection-count">เลือก 0 กรอบ · Shift+คลิก เพื่อเลือกหลายกรอบ</span>
        </div>
        <div class="template-align-toolbar">
          <button class="btn secondary small" data-template-align="equal-h">ระยะ X เท่ากัน</button>
          <button class="btn secondary small" data-template-align="equal-v">ระยะ Y เท่ากัน</button>
          <button class="btn secondary small" data-template-align="same-w">กว้างเท่ากัน</button>
          <button class="btn secondary small" data-template-align="same-h">สูงเท่ากัน</button>
          <button class="btn secondary small" data-template-align="left">ชิดซ้าย</button>
          <button class="btn secondary small" data-template-align="top">ชิดบน</button>
        </div>
        <div class="paper-stage"><div class="paper" id="template-paper"><div class="empty-state">เพิ่มกรอบจากเครื่องมือด้านซ้าย</div></div></div>
        <div class="small-text template-preview-hint" id="template-preview-hint">ตัวอย่างใช้ข้อมูลจำลอง · Shift+คลิกเลือกหลายกรอบ แล้วใช้ปุ่มจัดแนว/ปรับขนาดให้เท่ากัน</div>
      </div>
      <div class="card"><h3 class="section-title">คุณสมบัติกรอบ</h3><div id="element-properties" class="template-props"><div class="small-text">เลือกกรอบบนกระดาษเพื่อแก้ไขตำแหน่ง</div></div><div class="divider"></div>
        <h3 class="section-title">แบบฟอร์มที่บันทึก</h3><div class="stack">${templates.map((t)=>"<button class='tool-item' data-template-id='"+t.id+"'>▤ "+esc(t.name)+"</button>").join("")||"<div class='small-text'>ยังไม่มีแบบฟอร์มที่บันทึก</div>"}</div>
      </div>
    </div>`;
  drawTemplate();
  $("#template-size").value=state.currentTemplate.paper_size||"A4";
  $("#template-preview-toggle").onclick=()=>{
    state.templatePreviewMode=!state.templatePreviewMode;
    drawTemplate();
  };
  $("#template-snap").checked=state.templateSnapEnabled;
  $("#template-snap").onchange=()=>{
    state.templateSnapEnabled=$("#template-snap").checked;
    drawTemplate();
  };
  $("#template-grid-step").value=String(state.templateGridStep);
  $("#template-grid-step").onchange=()=>{
    state.templateGridStep=Number($("#template-grid-step").value)||2;
    drawTemplate();
  };
  $$("[data-template-align]").forEach((button)=>button.onclick=()=>performTemplateAlignment(button.dataset.templateAlign));
  document.querySelectorAll("[data-add-field]").forEach((button)=>button.onclick=()=>addTemplateField(button.dataset.addField));
  $("#new-template").onclick=()=>{state.currentTemplate={id:null,name:"แบบฟอร์มใหม่",paper_size:"A4",orientation:"portrait",page_width_mm:210,page_height_mm:297,elements:[],background_storage_path:null,print_preferences:{}};state.templateElements=[];state.templateSelectedIds=[];state.selectedElementId=null;state.templatePreviewMode=false;state.templateBackgroundUrl=null;state.templateBackgroundPath=null;state.templateBackgroundType=null;state.templateCanvasData=null;renderTemplates();};
  $("#sample-template").onclick=loadSampleTemplate;
  $("#template-size").onchange=()=>{
    const dimensions=getPaperDimensions($("#template-size").value,state.currentTemplate.orientation||"portrait");
    state.currentTemplate.paper_size=$("#template-size").value;
    state.currentTemplate.page_width_mm=dimensions.width;
    state.currentTemplate.page_height_mm=dimensions.height;
    state.templateElements=state.templateElements.map((item)=>({...item,x:Math.min(item.x,Math.max(0,dimensions.width-item.w)),y:Math.min(item.y,Math.max(0,dimensions.height-item.h)),w:Math.min(item.w,dimensions.width),h:Math.min(item.h,dimensions.height)}));
    drawTemplate();renderElementProperties();
  };
  $("#save-template").onclick=saveTemplate;
  $("#template-name").onchange=()=>state.currentTemplate.name=$("#template-name").value.trim()||"แบบฟอร์มไม่มีชื่อ";
  $("#template-file").onchange=uploadTemplateBackground;
  $$("[data-template-id]").forEach((button)=>button.onclick=()=>{const item=templates.find((t)=>t.id===button.dataset.templateId);if(item){selectTemplate(item);renderTemplates();}});
  renderElementProperties();
}
function loadSampleTemplate() {
  const make=(key,label,x,y,w,h,fontSize=10,show_label=false)=>({id:crypto.randomUUID(),key,label,x,y,w,h,fontSize,show_label});
  state.currentTemplate={id:null,name:"ตัวอย่างแบบฟอร์มตรวจคัดกรองเบาหวาน",paper_size:"A4",orientation:"portrait",page_width_mm:210,page_height_mm:297,elements:[],background_storage_path:null,print_preferences:{}};
  state.templateElements=[
    make("custom_text","ใบบันทึกข้อมูลผู้รับบริการ",10,8,190,12,18),
    make("custom_text","แบบบันทึกข้อมูลผู้รับบริการ · ตรวจคัดกรองเบาหวาน",10,22,190,7,10),
    make("full_name","ชื่อ-นามสกุล",10,36,108,9,10,true),
    make("national_id","เลขประจำตัวประชาชน",124,36,76,9,10,true),
    make("date_of_birth","วันเกิด",10,48,58,9,10,true),
    make("age","อายุ",72,48,42,9,10,true),
    make("sex","เพศ",118,48,32,9,10,true),
    make("phone","เบอร์โทรศัพท์",154,48,46,9,10,true),
    make("address","ที่อยู่",10,60,190,12,10,true),
    make("event_title","รอบออกหน่วย",10,74,120,9,10,true),
    make("event_date","วันที่ออกหน่วย",136,74,64,9,10,true),
    make("screening_table","ตารางตรวจคัดกรอง",10,90,190,95,8,false),
    make("custom_text","ลงชื่อผู้รับบริการ ........................................................",10,218,92,10,10),
    make("custom_text","ลงชื่อเจ้าหน้าที่ ........................................................",110,218,90,10,10)
  ];
  state.selectedElementId=null;state.templateSelectedIds=[];state.templatePreviewMode=false;state.templateBackgroundUrl=null;state.templateBackgroundPath=null;state.templateBackgroundType=null;state.templateCanvasData=null;
  renderTemplates();toast("โหลดแบบฟอร์มตัวอย่างแล้ว สามารถลากและแก้ไขได้ ก่อนกดบันทึกแบบฟอร์ม","success");
}
function selectTemplate(template) {
  state.currentTemplate=structuredClone(template);
  state.templateSelectedIds=[];
  state.templatePreviewMode=false;
  const dimensions=getPaperDimensions(state.currentTemplate.paper_size||"A4",state.currentTemplate.orientation||"portrait");
  state.currentTemplate.page_width_mm=Number(state.currentTemplate.page_width_mm)||dimensions.width;
  state.currentTemplate.page_height_mm=Number(state.currentTemplate.page_height_mm)||dimensions.height;
  state.templateElements=structuredClone(template.elements||[]);
  state.selectedElementId=null;
  state.templateBackgroundUrl=null;
  state.templateBackgroundType=null;
  state.templateBackgroundPath=template.background_storage_path||null;
}
function addTemplateField(key) {
  const option=fieldOptions.find((item)=>item[0]===key);
  const dimensions=templateDimensions();
  const element={id:crypto.randomUUID(),key,label:option?.[1]||key,x:10,y:10+state.templateElements.length*9,w:key==="screening_table"?Math.max(40,dimensions.width-20):key==="full_name"?70:48,h:key==="screening_table"?90:8,fontSize:key==="screening_table"?8:11,show_label:false,text_align:"left",bold:false};
  state.templateElements.push(element);state.selectedElementId=element.id;state.templateSelectedIds=[element.id];state.templatePreviewMode=false;drawTemplate();renderElementProperties();
}
function templatePreviewValue(element) {
  const sample = {
    full_name:"นาย ตัวอย่าง ทดสอบ",first_name:"ตัวอย่าง",last_name:"ทดสอบ",
    national_id:"1-2345-67890-12-3",national_id_last4:"12-3",
    date_of_birth:"01 ม.ค. 2535",age:"34",phone:"08X-XXX-XXXX",
    address:"99/9 ตำบลตัวอย่าง อำเภอตัวอย่าง จังหวัดตัวอย่าง",
    last_weight:"60.0 kg",last_glucose:"98 mg/dL",last_bp:"120/80",
    current_blank:"________________",event_title:"กิจกรรมตรวจคัดกรองเบาหวาน",
    event_date:"17 ธ.ค. 2569",registration_date:"17 ธ.ค. 2569",
    sex:"ไม่ระบุ"
  };
  if(element.key==="custom_text")return esc(element.label||"ข้อความตัวอย่าง");
  return esc(sample[element.key]||"ตัวอย่างข้อมูล");
}
function templateScreeningPreviewTable() {
  const rows=[
    ["น้ำหนัก (kg)","60.0",""],
    ["ส่วนสูง (cm)","165",""],
    ["BMI","22.0",""],
    ["รอบเอว (cm)","80",""],
    ["ความดันตัวบน (mmHg)","120",""],
    ["ความดันตัวล่าง (mmHg)","80",""],
    ["น้ำตาลในเลือด (mg/dL)","98",""],
    ["การงดอาหาร","งดอาหาร",""]
  ];
  return "<table class='template-preview-table'><thead><tr><th>รายการตรวจ</th><th>ผลตรวจล่าสุด (พ.ศ. 2569)</th><th>ผลตรวจปีปัจจุบัน</th></tr></thead><tbody>"+
    rows.map((row)=>"<tr><td>"+row[0]+"</td><td>"+row[1]+"</td><td>"+row[2]+"</td></tr>").join("")+"</tbody></table>";
}
function drawTemplate() {
  const paper=$("#template-paper");if(!paper)return;
  const dimensions=templateDimensions();
  const selectedIds=state.templateSelectedIds?.length?state.templateSelectedIds:[state.selectedElementId].filter(Boolean);
  const preview=!!state.templatePreviewMode;
  paper.style.aspectRatio=dimensions.width+" / "+dimensions.height;
  paper.classList.toggle("template-preview-mode",preview);
  paper.style.backgroundImage=state.templateBackgroundUrl&&state.templateBackgroundType!=="application/pdf"?"url('"+state.templateBackgroundUrl+"')":"none";
  paper.style.backgroundSize="100% 100%";
  const gridOverlay=!preview&&state.templateSnapEnabled
    ? "<div class='template-grid-overlay' style='background-size:"+((state.templateGridStep/dimensions.width)*100)+"% "+((state.templateGridStep/dimensions.height)*100)+"%'></div>"
    : "";
  const elements=state.templateElements.map((el)=>{
    const selected=selectedIds.includes(el.id);
    const pageWidthPx=paper.clientWidth||paper.getBoundingClientRect().width||620;
    const previewFontSize=(Number(el.fontSize)||11)*(pageWidthPx/dimensions.width)*25.4/72;
    const textAlign=["left","center","right"].includes(el.text_align||el.align)?(el.text_align||el.align):"left";
    const style="left:"+(el.x/dimensions.width*100)+"%;top:"+(el.y/dimensions.height*100)+"%;width:"+(el.w/dimensions.width*100)+"%;height:"+(el.h/dimensions.height*100)+"%;box-sizing:border-box;padding:"+(el.key==="screening_table"?"0":".24%")+";font-size:"+previewFontSize.toFixed(2)+"px;line-height:1.25;text-align:"+textAlign+";font-weight:"+(el.bold?"700":"400")+";white-space:pre-wrap;overflow:hidden;overflow-wrap:anywhere";
    const label=el.show_label&&el.key!=="custom_text"&&el.key!=="screening_table"
      ? "<strong class='template-preview-label'>"+esc(el.label)+": </strong>" : "";
    const content=el.key==="screening_table"
      ? (el.show_label?"<div class='template-preview-label'>"+esc(el.label)+"</div>":"")+templateScreeningPreviewTable()
      : label+templatePreviewValue(el);
    const classes="paper-element "+(selected&&!preview?"selected ":"")+(el.key==="screening_table"?"template-table-element ":"")+(el.locked_size?"locked-size":"");
    return "<div class='"+classes+"' data-element-id='"+el.id+"' style='"+style+"'>"+content+(!preview?"<span class='handle' title='ลากเพื่อปรับขนาด'></span>":"")+"</div>";
  }).join("");
  paper.innerHTML=gridOverlay+"<div class='template-alignment-guides' id='template-alignment-guides'></div>"+elements;
  if(state.templateBackgroundType==="application/pdf"&&state.templateCanvasData){
    const canvas=document.createElement("img");canvas.src=state.templateCanvasData;
    canvas.style.cssText="position:absolute;inset:0;width:100%;height:100%;object-fit:fill;pointer-events:none;z-index:0";
    paper.prepend(canvas);
  }
  const previewButton=$("#template-preview-toggle");
  if(previewButton)previewButton.textContent=preview?"กลับไปแก้ไข":"ดูตัวอย่างเอกสาร";
  const hint=$("#template-preview-hint");
  if(hint)hint.textContent=preview?"โหมดตัวอย่างเหมือนเอกสารพิมพ์ · กดกลับไปแก้ไขเพื่อปรับตำแหน่งและข้อมูล":"ตัวอย่างใช้ข้อมูลจำลอง · Shift+คลิกเลือกหลายกรอบ แล้วใช้ปุ่มจัดแนว/ปรับขนาดให้เท่ากัน";
  const count=$("#template-selection-count");
  if(count)count.textContent="เลือก "+selectedIds.length+" กรอบ · Shift+คลิก เพื่อเลือกหลายกรอบ";
  $$("[data-template-align]").forEach((button)=>{button.disabled=preview||selectedIds.length<(button.dataset.templateAlign.startsWith("equal")?3:2);});
  if(preview)return;
  $$(".paper-element",paper).forEach((node)=>{
    node.addEventListener("pointerdown",(event)=>{
      event.preventDefault();
      const id=node.dataset.elementId;
      const resize=event.target.classList.contains("handle");
      const multi=event.shiftKey||event.ctrlKey||event.metaKey;
      let selected=state.templateSelectedIds?.slice()||[];
      if(multi){
        selected=selected.includes(id)?selected.filter((value)=>value!==id):[...selected,id];
        if(!selected.length)selected=[id];
      }else if(!selected.includes(id)){
        selected=[id];
      }
      state.templateSelectedIds=selected;
      state.selectedElementId=id;
      renderElementProperties();
      drawTemplate();
      const el=state.templateElements.find((item)=>item.id===id);
      if(!el)return;
      const group=selected.map((selectedId)=>state.templateElements.find((item)=>item.id===selectedId)).filter(Boolean);
      if(resize&&el.locked_size){toast("กรอบนี้ล็อกขนาดอยู่ ให้ปลดล็อกในคุณสมบัติกรอบก่อนปรับขนาด","info");return;}
      const target=$("[data-element-id='"+id+"']",paper);
      const rect=paper.getBoundingClientRect();
      const startX=event.clientX,startY=event.clientY;
      const startLeft=el.x,startTop=el.y,startWidth=el.w,startHeight=el.h;
      const initial=group.map((item)=>({id:item.id,x:item.x,y:item.y,w:item.w,h:item.h}));
      const guides=$("#template-alignment-guides",paper);
      const clearGuides=()=>{if(guides)guides.innerHTML="";};
      const snapAxis=(position,size,axis,excluded)=>{
        let next=position,guide=null,best=2.1;
        const other=state.templateElements.filter((item)=>!excluded.includes(item.id));
        const offsets=[0,size/2,size];
        for(const item of other){
          const origin=axis==="x"?item.x:item.y;
          const extent=axis==="x"?item.w:item.h;
          const candidates=[origin,origin+extent/2,origin+extent];
          for(let i=0;i<offsets.length;i++)for(const candidate of candidates){
            const delta=candidate-(position+offsets[i]);
            if(Math.abs(delta)<best){best=Math.abs(delta);next=position+delta;guide=candidate;}
          }
        }
        return {position:next,guide};
      };
      const addGuide=(axis,value)=>{
        if(!guides||value===null)return;
        const line=document.createElement("div");
        line.className="template-alignment-guide "+(axis==="x"?"vertical":"horizontal");
        if(axis==="x")line.style.left=(value/dimensions.width*100)+"%";
        else line.style.top=(value/dimensions.height*100)+"%";
        guides.appendChild(line);
      };
      const move=(moveEvent)=>{
        let dx=(moveEvent.clientX-startX)/rect.width*dimensions.width;
        let dy=(moveEvent.clientY-startY)/rect.height*dimensions.height;
        if(resize){
          let nextW=Math.max(5,Math.min(dimensions.width-startLeft,startWidth+dx));
          let nextH=Math.max(4,Math.min(dimensions.height-startTop,startHeight+dy));
          if(state.templateSnapEnabled){
            const step=state.templateGridStep||2;
            nextW=Math.max(5,Math.round(nextW/step)*step);
            nextH=Math.max(4,Math.round(nextH/step)*step);
          }
          el.w=nextW;el.h=nextH;
          const w=$("#prop-w"),h=$("#prop-h");
          if(w)w.value=el.w.toFixed(1);if(h)h.value=el.h.toFixed(1);
        }else{
          let nextX=startLeft+dx,nextY=startTop+dy;
          clearGuides();
          let guideX=null,guideY=null;
          if(state.templateSnapEnabled){
            const step=state.templateGridStep||2;
            nextX=Math.round(nextX/step)*step;
            nextY=Math.round(nextY/step)*step;
          }
          const snapX=snapAxis(nextX,el.w,"x",selected);
          const snapY=snapAxis(nextY,el.h,"y",selected);
          if(snapX.guide!==null){nextX=snapX.position;guideX=snapX.guide;}
          if(snapY.guide!==null){nextY=snapY.position;guideY=snapY.guide;}
          const minDx=Math.max(...initial.map((item)=>-item.x));
          const maxDx=Math.min(...initial.map((item)=>dimensions.width-item.x-item.w));
          const minDy=Math.max(...initial.map((item)=>-item.y));
          const maxDy=Math.min(...initial.map((item)=>dimensions.height-item.y-item.h));
          dx=Math.max(minDx,Math.min(maxDx,nextX-startLeft));
          dy=Math.max(minDy,Math.min(maxDy,nextY-startTop));
          initial.forEach((item)=>{
            const current=state.templateElements.find((value)=>value.id===item.id);
            if(!current)return;
            current.x=item.x+dx;current.y=item.y+dy;
            const elementNode=$("[data-element-id='"+item.id+"']",paper);
            if(elementNode){elementNode.style.left=(current.x/dimensions.width*100)+"%";elementNode.style.top=(current.y/dimensions.height*100)+"%";}
          });
          if(guideX!==null)addGuide("x",guideX);
          if(guideY!==null)addGuide("y",guideY);
          const x=$("#prop-x"),y=$("#prop-y");
          if(x)x.value=el.x.toFixed(1);if(y)y.value=el.y.toFixed(1);
        }
        const w=$("#prop-w"),h=$("#prop-h");
        if(resize){if(w)w.value=el.w.toFixed(1);if(h)h.value=el.h.toFixed(1);}
      };
      const up=()=>{
        window.removeEventListener("pointermove",move);
        window.removeEventListener("pointerup",up);
        window.removeEventListener("pointercancel",up);
        clearGuides();
        renderElementProperties();
      };
      window.addEventListener("pointermove",move);
      window.addEventListener("pointerup",up);
      window.addEventListener("pointercancel",up);
    });
  });
}
function performTemplateAlignment(action) {
  const ids=state.templateSelectedIds?.length?state.templateSelectedIds:[state.selectedElementId].filter(Boolean);
  const selected=ids.map((id)=>state.templateElements.find((item)=>item.id===id)).filter(Boolean);
  if(selected.length<(action.startsWith("equal")?3:2)){toast("เลือกกรอบอย่างน้อย "+(action.startsWith("equal")?3:2)+" กรอบก่อน","info");return;}
  const dimensions=templateDimensions();
  if(action==="same-w"||action==="same-h"){
    const reference=selected[0];
    const sharedSize=Math.min(reference[action==="same-w"?"w":"h"],...selected.map((item)=>action==="same-w"?dimensions.width-item.x:dimensions.height-item.y));
    selected.forEach((item)=>{if(action==="same-w")item.w=sharedSize;else item.h=sharedSize;});
  }else if(action==="left"){
    const x=Math.min(...selected.map((item)=>item.x));selected.forEach((item)=>item.x=x);
  }else if(action==="top"){
    const y=Math.min(...selected.map((item)=>item.y));selected.forEach((item)=>item.y=y);
  }else{
    const horizontal=action==="equal-h";
    const axis=horizontal?"x":"y",size=horizontal?"w":"h";
    const ordered=selected.slice().sort((a,b)=>a[axis]-b[axis]);
    const first=ordered[0],last=ordered[ordered.length-1];
    const totalMiddle=ordered.slice(1,-1).reduce((sum,item)=>sum+item[size],0);
    const available=(last[axis]-(first[axis]+first[size]))-totalMiddle;
    const gap=available/(ordered.length-1);
    if(gap<0){toast("พื้นที่ระหว่างกรอบไม่พอสำหรับกระจายระยะโดยไม่ซ้อนกัน","error");return;}
    let cursor=first[axis]+first[size];
    ordered.slice(1,-1).forEach((item)=>{item[axis]=cursor+gap;cursor=item[axis]+item[size];});
  }
  drawTemplate();renderElementProperties();
  toast("จัดแนวกรอบเรียบร้อย","success");
}
function renderElementProperties() {
  const box=$("#element-properties");if(!box)return;
  const el=state.templateElements.find((item)=>item.id===state.selectedElementId);
  if(!el){box.innerHTML="<div class='small-text'>เลือกกรอบบนกระดาษเพื่อแก้ไขตำแหน่งและขนาด</div>";return;}
  const dimensions=templateDimensions();
  const textAlign=["left","center","right"].includes(el.text_align||el.align)?(el.text_align||el.align):"left";
  box.innerHTML=`
    <div class="field"><label>ชื่อกรอบ / ข้อความอิสระ</label><input id="prop-label" value="${esc(el.label)}"></div>
    <div class="field"><label>เชื่อมกับข้อมูล</label><select id="prop-key">${fieldOptions.map(([key,label])=>"<option value='"+key+"' "+(el.key===key?"selected":"")+">"+label+"</option>").join("")}</select></div>
    ${el.key!=="custom_text"?"<label class='checkbox-row'><input id='prop-show-label' type='checkbox' "+(el.show_label?"checked":"")+"> แสดง/ซ่อนชื่อกรอบบนเอกสาร</label>":""}
    <div class="field"><label>จัดแนวข้อความในกรอบ</label><select id="prop-text-align"><option value="left" ${textAlign==="left"?"selected":""}>ชิดซ้าย</option><option value="center" ${textAlign==="center"?"selected":""}>กึ่งกลาง</option><option value="right" ${textAlign==="right"?"selected":""}>ชิดขวา</option></select></div>
    <label class="checkbox-row"><input id="prop-bold" type="checkbox" ${el.bold?"checked":""}> ตัวหนา</label>
    <label class="checkbox-row"><input id="prop-locked-size" type="checkbox" ${el.locked_size?"checked":""}> ล็อกขนาดกรอบ ไม่ให้ยืด/หด</label>
    <div class="form-grid"><div class="field"><label>X (mm)</label><input id="prop-x" type="number" min="0" max="${dimensions.width}" step=".5" value="${el.x.toFixed(1)}"></div><div class="field"><label>Y (mm)</label><input id="prop-y" type="number" min="0" max="${dimensions.height}" step=".5" value="${el.y.toFixed(1)}"></div>
    <div class="field"><label>กว้าง (mm)</label><input id="prop-w" type="number" min="5" max="${dimensions.width}" step=".5" value="${el.w}"></div><div class="field"><label>สูง (mm)</label><input id="prop-h" type="number" min="4" max="${dimensions.height}" step=".5" value="${el.h}"></div></div>
    <div class="field"><label>ขนาดตัวอักษร (pt)</label><input id="prop-font" type="number" min="6" max="32" value="${el.fontSize||11}"></div>
    <button class="btn danger small" id="delete-element">ลบกรอบนี้</button>`;
  const bind=(id,key,convert=(value)=>value)=>$("#"+id).addEventListener("change",(event)=>{el[key]=convert(event.target.value);drawTemplate();});
  bind("prop-label","label");bind("prop-key","key");bind("prop-x","x",Number);bind("prop-y","y",Number);bind("prop-w","w",Number);bind("prop-h","h",Number);bind("prop-font","fontSize",Number);
  $("#prop-text-align").onchange=()=>{el.text_align=$("#prop-text-align").value;drawTemplate();};
  $("#prop-bold").onchange=()=>{el.bold=$("#prop-bold").checked;drawTemplate();};
  const showLabel=$("#prop-show-label");
  if(showLabel)showLabel.onchange=()=>{el.show_label=showLabel.checked;drawTemplate();renderElementProperties();};
  $("#prop-locked-size").onchange=()=>{el.locked_size=$("#prop-locked-size").checked;drawTemplate();renderElementProperties();};
  $("#delete-element").onclick=()=>{state.templateElements=state.templateElements.filter((item)=>item.id!==el.id);state.templateSelectedIds=(state.templateSelectedIds||[]).filter((id)=>id!==el.id);state.selectedElementId=null;drawTemplate();renderElementProperties();};
}
async function uploadTemplateBackground(event) {
  const file=event.target.files?.[0];if(!file)return;
  if(!["application/pdf","image/png","image/jpeg"].includes(file.type)){toast("รองรับเฉพาะ PDF, PNG และ JPG","error");return;}
  if(file.size>15*1024*1024){toast("ไฟล์ต้องมีขนาดไม่เกิน 15 MB","error");return;}
  if(!navigator.onLine){toast("การอัปโหลดแบบฟอร์มต้องเชื่อมต่ออินเทอร์เน็ต","error");return;}
  const path=state.user.id+"/"+crypto.randomUUID()+"-"+file.name.replace(/[^\w.-]/g,"_");
  const {error}=await db.storage.from("clinical-documents").upload(path,file,{contentType:file.type,upsert:false});
  if(error){toast("อัปโหลดไม่สำเร็จ: "+error.message,"error");return;}
  state.templateBackgroundPath=path;state.templateBackgroundType=file.type;
  const {data}=await db.storage.from("clinical-documents").createSignedUrl(path,3600);
  state.templateBackgroundUrl=data?.signedUrl||URL.createObjectURL(file);
  state.currentTemplate.background_storage_path=path;
  if(file.type==="application/pdf"){
    try{
      const pdfjs=await import("https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.min.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc="https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";
      const pdf=await pdfjs.getDocument(state.templateBackgroundUrl).promise;
      const page=await pdf.getPage(1);const viewport=page.getViewport({scale:2});
      const canvas=document.createElement("canvas");canvas.width=viewport.width;canvas.height=viewport.height;
      await page.render({canvasContext:canvas.getContext("2d"),viewport}).promise;
      state.templateCanvasData=canvas.toDataURL("image/png");
    }catch(error){toast("อัปโหลด PDF แล้ว แต่สร้างภาพตัวอย่างไม่ได้: "+error.message,"error");}
  }else state.templateCanvasData=null;
  drawTemplate();toast("อัปโหลดพื้นหลังแล้ว กดบันทึกแบบฟอร์มเพื่อบันทึกตำแหน่งกรอบ","success");
}
async function saveTemplate() {
  if(!canAdmin()){toast("ต้องเป็นผู้ดูแลระบบจึงบันทึกแม่แบบได้","error");return;}
  if(!navigator.onLine){toast("บันทึกแม่แบบต้องเชื่อมต่ออินเทอร์เน็ต","error");return;}
  const record={
    name:$("#template-name")?.value.trim()||state.currentTemplate.name||"แบบฟอร์ม",
    paper_size:state.currentTemplate.paper_size||"A4",orientation:state.currentTemplate.orientation||"portrait",page_width_mm:templateDimensions().width,page_height_mm:templateDimensions().height,
    background_storage_path:state.templateBackgroundPath||state.currentTemplate.background_storage_path||null,
    elements:state.templateElements,print_preferences:state.currentTemplate.print_preferences||{},
    created_by:state.user.id,updated_at:new Date().toISOString()
  };
  let result;
  if(state.currentTemplate.id) result=await db.from("print_templates").update(record).eq("id",state.currentTemplate.id).select("*").single();
  else result=await db.from("print_templates").insert(record).select("*").single();
  if(result.error){toast("บันทึกแบบฟอร์มไม่สำเร็จ: "+result.error.message,"error");return;}
  selectTemplate(result.data);toast("บันทึกแบบฟอร์มแล้ว","success");await renderTemplates();
}

function openIdb() {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open("screencare-offline-v1",1);
    request.onupgradeneeded=()=>{
      const idb=request.result;
      if(!idb.objectStoreNames.contains("meta"))idb.createObjectStore("meta",{keyPath:"key"});
      if(!idb.objectStoreNames.contains("queue"))idb.createObjectStore("queue",{keyPath:"id"});
    };
    request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
  });
}
async function idbAction(storeName,mode,callback) {
  const idb=await openIdb();
  return new Promise((resolve,reject)=>{
    const transaction=idb.transaction(storeName,mode);const store=transaction.objectStore(storeName);
    let result;try{result=callback(store);}catch(error){reject(error);return;}
    transaction.oncomplete=()=>{idb.close();resolve(result?.result??result);};
    transaction.onerror=()=>{idb.close();reject(transaction.error);};
  });
}
async function getDeviceKey() {
  const existing=await idbAction("meta","readonly",(store)=>store.get("device-aes-key"));
  if(existing?.value)return existing.value;
  const key=await crypto.subtle.generateKey({name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  await idbAction("meta","readwrite",(store)=>store.put({key:"device-aes-key",value:key,created_at:new Date().toISOString()}));
  return key;
}
async function queueOffline(payload) {
  const key=await getDeviceKey();const iv=crypto.getRandomValues(new Uint8Array(12));
  const clear=new TextEncoder().encode(JSON.stringify(payload));
  const cipher=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,clear);
  const item={id:payload.mutationId,iv:Array.from(iv),cipher:Array.from(new Uint8Array(cipher)),created_at:new Date().toISOString()};
  await idbAction("queue","readwrite",(store)=>store.put(item));
  await updatePendingCount();
}
async function pendingQueue() {
  return await idbAction("queue","readonly",(store)=>store.getAll())||[];
}
async function pendingQueueCount() {return (await pendingQueue()).length;}
async function updatePendingCount() {
  const count=await pendingQueueCount().catch(()=>0);window.__scPending=count;
  const header=$("#pending-count");if(header)header.textContent=String(count);
  const dashboard=$("#dashboard-pending");if(dashboard)dashboard.textContent=String(count)+" รายการ";
  const settings=$("#settings-pending");if(settings)settings.textContent=String(count)+" รายการ";
  return count;
}
async function clearQueue() {
  await idbAction("queue","readwrite",(store)=>store.clear());
  await updatePendingCount();
}
async function syncQueue() {
  if(!navigator.onLine||!state.user){updateConnection();return;}
  const items=await pendingQueue().catch(()=>[]);
  if(!items.length){await updatePendingCount();return;}
  const key=await getDeviceKey();let synced=0;
  for(const item of items){
    try{
      const clear=await crypto.subtle.decrypt({name:"AES-GCM",iv:new Uint8Array(item.iv)},key,new Uint8Array(item.cipher));
      const payload=JSON.parse(new TextDecoder().decode(clear));
      const {data,error}=await db.functions.invoke("patient-identity",{body:payload});
      if(error||data?.error)throw error||new Error(data.error);
      await idbAction("queue","readwrite",(store)=>store.delete(item.id));synced++;
    }catch(error){
      console.warn("Offline sync item remains queued",error);
      if(error.message?.includes("Invalid")||error.message?.includes("expired"))break;
    }
  }
  await updatePendingCount();
  if(synced)toast("ซิงก์ข้อมูลสำเร็จ "+synced+" รายการ","success");
}
window.addEventListener("online",()=>{updateConnection();toast("กลับมาออนไลน์แล้ว กำลังซิงก์ข้อมูล","success");syncQueue();});
window.addEventListener("offline",()=>{updateConnection();toast("ออฟไลน์: ระบบจะเก็บรายการใหม่ไว้ในอุปกรณ์","error");});
window.addEventListener("storage",updateConnection);

async function boot() {
  updateConnection();
  const {data:{session}}=await db.auth.getSession();
  if(session)await loadProfile(session.user);else showAuth();
  db.auth.onAuthStateChange((event,session)=>{
    if(event==="SIGNED_OUT"){state.user=null;state.profile=null;showAuth();}
    else if(session && (!state.profile || state.user?.id!==session.user.id))loadProfile(session.user);
  });
}
boot().catch((error)=>{console.error(error);showAuth("เริ่มระบบไม่สำเร็จ กรุณารีเฟรชหน้าเว็บ");});
