import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isValidThaiId, recognizeThaiIdCard, detectAndRectifyThaiIdCard } from "./ocr-utils.js";

const cfg=window.SCREENCARE_CONFIG||{};
const db=createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:false,autoRefreshToken:false}});
const storageKey="screencare-paired-scanner-token";
const hash=location.hash.replace(/^#/,"");
const pairToken=(hash.match(/(?:^|&)pair=([^&]+)/)||[])[1]||"";
const legacyToken=(hash.match(/(?:^|&)token=([^&]+)/)||[])[1]||"";
const statusEl=document.querySelector("#scan-status");
const pairStatus=document.querySelector("#scan-pair-status");
const workspace=document.querySelector("#scan-workspace");
const video=document.querySelector("#scan-video");
const idField=document.querySelector("#scan-id");
const textField=document.querySelector("#scan-ocr-text");
const captureButton=document.querySelector("#scan-capture");
const sendButton=document.querySelector("#scan-submit");
let stream=null;
let deviceToken=localStorage.getItem(storageKey)||"";
let ocrText="";
let heartbeatTimer=null;
let clearResultTimer=null;
let autoScanTimer=null;
let autoScanning=false;
let stableCardFrames=0;
let previousCardBox=null;
let lastAutoScan=0;

function showStatus(message,kind="info"){
 statusEl.className="notice "+(kind==="error"?"warn":kind==="success"?"good":"info");
 statusEl.textContent=message;
}
function showPairStatus(message,kind="info"){
 pairStatus.className="notice "+(kind==="error"?"warn":kind==="success"?"good":"info");
 pairStatus.textContent=message;
}
function markId(kind){
 idField.classList.remove("ocr-valid","ocr-review");
 if(kind==="valid")idField.classList.add("ocr-valid");
 if(kind==="review")idField.classList.add("ocr-review");
}
async function stopCamera(){
 if(stream){stream.getTracks().forEach(track=>track.stop());stream=null;}
 video.srcObject=null;
 if(autoScanTimer){clearInterval(autoScanTimer);autoScanTimer=null;}
 autoScanning=false;stableCardFrames=0;previousCardBox=null;
}
async function startCamera(){
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw new Error("อุปกรณ์นี้ไม่รองรับกล้อง กรุณาเปิดผ่าน HTTPS");
  if(stream&&stream.getTracks().some(track=>track.readyState==="live"))return;
  stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
  video.srcObject=stream;
  await video.play();
  showStatus("กำลังค้นหาบัตรอัตโนมัติ วางบัตรให้เห็นทั้งใบในภาพ กล้องจะจับกรอบและอ่านให้เอง","success");
  startAutoScan();
 }catch(error){showStatus("เปิดกล้องไม่ได้: "+error.message,"error");}
}
function enableScanner(){
 workspace.classList.remove("hide");
 showPairStatus("✓ มือถือเครื่องนี้จับคู่กับเครื่องหลักแล้ว ใช้งานได้ต่อเนื่องจนกว่าเครื่องหลักจะกดรีเซ็ตเปลี่ยนมือถือ","success");
 showStatus("พร้อมใช้งาน เปิดกล้องครั้งแรก แล้วใช้มือถือเครื่องนี้สแกนบัตรใบต่อไปได้เรื่อย ๆ","success");
 startHeartbeat();
}
async function pairScanner(){
 try{
  showPairStatus("กำลังจับคู่มือถือกับเครื่องหลัก...");
  const {data,error}=await db.functions.invoke("scan-bridge",{body:{action:"pair",token:decodeURIComponent(pairToken),deviceName:"ScreenCare Mobile"}});
  if(error||data?.error)throw new Error(data?.error||error.message);
  deviceToken=data.deviceToken;
  localStorage.setItem(storageKey,deviceToken);
  history.replaceState(null,"",location.pathname+location.search);
  enableScanner();
 }catch(error){
  showPairStatus(error.message||"จับคู่มือถือไม่สำเร็จ กรุณาสร้าง QR ใหม่จากเครื่องหลัก","error");
 }
}
function clearLocalPairing(message){
 localStorage.removeItem(storageKey);
 deviceToken="";
 stopCamera();
 workspace.classList.add("hide");
 if(heartbeatTimer){clearInterval(heartbeatTimer);heartbeatTimer=null;}
 showPairStatus(message||"มือถือถูกรีเซ็ตจากเครื่องหลักแล้ว กรุณาสแกน QR ใหม่เพื่อจับคู่","error");
}
function startHeartbeat(){
 if(heartbeatTimer)clearInterval(heartbeatTimer);
 heartbeatTimer=setInterval(async()=>{
  if(!deviceToken)return;
  try{
   const {data,error}=await db.functions.invoke("scan-bridge",{body:{action:"heartbeat",deviceToken}});
   if(data?.active===true)return;
   const statusCode=error?.context?.status;
   const message=data?.error||error?.message||"";
   if(statusCode===401||/ถูกรีเซ็ต|ยกเลิกการเชื่อมต่อ|จับคู่ใหม่/.test(message)){
    clearLocalPairing(message||"มือถือถูกรีเซ็ตจากเครื่องหลักแล้ว กรุณาจับคู่ใหม่");
   }else{
    showStatus("ขาดการเชื่อมต่อชั่วคราว การจับคู่ยังถูกเก็บไว้ ลองเชื่อมต่ออินเทอร์เน็ตอีกครั้ง","error");
   }
  }catch(error){
   showStatus("ขาดการเชื่อมต่อชั่วคราว การจับคู่ยังถูกเก็บไว้","error");
  }
 },30000);
}
function startAutoScan(){
 if(autoScanTimer)clearInterval(autoScanTimer);
 autoScanTimer=setInterval(async()=>{
  if(autoScanning||!video.videoWidth||Date.now()-lastAutoScan<3500)return;
  autoScanning=true;
  try{
   const located=await detectAndRectifyThaiIdCard(video);
   if(!located.found){stableCardFrames=0;previousCardBox=null;showStatus("กำลังค้นหาขอบบัตร... วางบัตรให้เห็นครบทั้งใบและหลีกเลี่ยงแสงสะท้อน","info");return;}
   const xs=located.points.map(p=>p.x),ys=located.points.map(p=>p.y);
   const box={x:Math.min(...xs),y:Math.min(...ys),w:Math.max(...xs)-Math.min(...xs),h:Math.max(...ys)-Math.min(...ys)};
   const stable=previousCardBox&&Math.abs(box.x-previousCardBox.x)<18&&Math.abs(box.y-previousCardBox.y)<18&&Math.abs(box.w-previousCardBox.w)<24&&Math.abs(box.h-previousCardBox.h)<24;
   stableCardFrames=stable?stableCardFrames+1:1;previousCardBox=box;
   showStatus("พบขอบบัตรแล้ว กำลังจัดภาพให้อยู่ตรง... "+stableCardFrames+"/3","info");
   if(stableCardFrames>=3){
    lastAutoScan=Date.now();stableCardFrames=0;
    await scanCard();
   }
  }catch(error){showStatus("กำลังปรับภาพเพื่อค้นหาบัตร: "+(error.message||error),"info");}
  finally{autoScanning=false;}
 },700);
}

async function scanCard(){
 if(!video.videoWidth){showStatus("กล้องยังไม่พร้อม","error");return;}
 captureButton.disabled=true;
 captureButton.textContent="กำลังอ่านข้อความ...";
 markId("");
 try{
  const result=await recognizeThaiIdCard(video,(message)=>showStatus(message));
  ocrText=result.ocrText||"";
  textField.value=ocrText;
  if(result.nationalId&&isValidThaiId(result.nationalId)){
   idField.value=result.nationalId;
   markId("valid");
   showStatus("✓ อ่านเลขบัตรได้และผ่านเลขตรวจสอบ 13 หลัก กำลังส่งกลับเครื่องหลัก...","success");
   if(clearResultTimer)clearTimeout(clearResultTimer);
   await submit();
   clearResultTimer=setTimeout(()=>markId(""),3000);
  }else if(result.suggestion&&isValidThaiId(result.suggestion)){
   idField.value=result.suggestion;
   markId("review");
   showStatus("พบเลขที่อาจเป็นเลขบัตร แต่ยังไม่ชัดพอ กรุณาตรวจทุกหลักก่อนส่ง","error");
   if(clearResultTimer)clearTimeout(clearResultTimer);
   clearResultTimer=setTimeout(()=>markId(""),4000);
  }else{
   showStatus("ยังอ่านเลขบัตรได้ไม่ชัดหรือเลขตรวจสอบไม่ผ่าน จึงไม่กรอกอัตโนมัติ กรุณาจัดบัตรในกรอบ ถ่ายใหม่ หรือกรอกเอง","error");
  }
 }catch(error){
  showStatus("OCR ไม่สำเร็จ: "+error.message,"error");
 }finally{
  captureButton.disabled=false;
  captureButton.textContent="สแกนอัตโนมัติเมื่อพบบัตร";
 }
}
async function submit(){
 const id=idField.value.replace(/\D/g,"");
 ocrText=textField.value;
 if(!deviceToken){clearLocalPairing("ไม่พบการจับคู่มือถือ กรุณาสแกน QR จากเครื่องหลักอีกครั้ง");return;}
 if(!isValidThaiId(id)){markId("review");showStatus("เลขบัตรไม่ผ่านการตรวจสอบ กรุณาตรวจตัวเลข 13 หลักก่อนส่ง","error");return;}
 sendButton.disabled=true;
 sendButton.textContent="กำลังส่งข้อมูล...";
 try{
  const {data,error}=await db.functions.invoke("scan-bridge",{body:{action:"submit_persistent",deviceToken,nationalId:id,ocrText}});
  if(error||data?.error)throw new Error(data?.error||error.message);
  markId("valid");
  showStatus("✓ ส่งข้อมูลกลับเครื่องหลักสำเร็จแล้ว มือถือยังเชื่อมต่ออยู่และพร้อมสแกนใบถัดไป","success");
  if(clearResultTimer)clearTimeout(clearResultTimer);
  clearResultTimer=setTimeout(()=>{
   idField.value="";
   textField.value="";
   ocrText="";
   markId("");
   showStatus("พร้อมสแกนบัตรใบถัดไป กล้องยังเปิดอยู่","success");
  },2800);
 }catch(error){
  if(/รีเซ็ต|ยกเลิกการเชื่อมต่อ|จับคู่ใหม่/.test(error.message||"")){
   clearLocalPairing(error.message);
  }else{
   showStatus(error.message||"ส่งข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง","error");
  }
 }finally{
  sendButton.disabled=false;
  sendButton.textContent="ส่งข้อมูลกลับเครื่องหลัก";
 }
}
document.querySelector("#scan-camera-on").addEventListener("click",startCamera);
captureButton.addEventListener("click",scanCard);
document.querySelector("#scan-camera-off").addEventListener("click",async()=>{await stopCamera();showStatus("ปิดกล้องชั่วคราวแล้ว การจับคู่มือถือยังอยู่ สามารถเปิดกล้องใหม่ได้ทุกเมื่อ","info");});
sendButton.addEventListener("click",submit);
window.addEventListener("pagehide",()=>{stopCamera();if(heartbeatTimer)clearInterval(heartbeatTimer);if(clearResultTimer)clearTimeout(clearResultTimer);});

if(pairToken){
 pairScanner();
}else if(deviceToken){
 enableScanner();
}else if(legacyToken){
 showPairStatus("QR รูปแบบเก่าหมดอายุแล้ว กรุณากดเชื่อมต่อมือถืออีกครั้งจากเครื่องหลัก","error");
}else{
 showPairStatus("ยังไม่ได้จับคู่มือถือ เปิดหน้าลงทะเบียนบนเครื่องหลักแล้วเลือกสแกนด้วยมือถืออีกเครื่องเพื่อสร้าง QR","info");
}
