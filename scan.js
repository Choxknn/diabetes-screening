import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cfg=window.SCREENCARE_CONFIG||{};
const db=createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:false,autoRefreshToken:false}});
const token=decodeURIComponent((location.hash.match(/token=([^&]+)/)||[])[1]||"");
const statusEl=document.querySelector("#scan-status");
const workspace=document.querySelector("#scan-workspace");
const video=document.querySelector("#scan-video");
let stream=null;
let ocrText="";
const thaiDigits={"๐":"0","๑":"1","๒":"2","๓":"3","๔":"4","๕":"5","๖":"6","๗":"7","๘":"8","๙":"9"};
function toWestern(text){return String(text||"").replace(/[๐-๙]/g,d=>thaiDigits[d]||d);}
function validId(id){
 if(!/^\\d{13}$/.test(id))return false;
 const sum=id.slice(0,12).split("").reduce((total,digit,index)=>total+Number(digit)*(13-index),0);
 return (11-(sum%11))%10===Number(id[12]);
}
function showStatus(message,kind="info"){
 statusEl.className="notice "+(kind==="error"?"warn":kind==="success"?"good":"info");
 statusEl.textContent=message;
}
async function stopCamera(){
 if(stream){stream.getTracks().forEach(track=>track.stop());stream=null;}
 video.srcObject=null;
}
async function startCamera(){
 try{
  if(!navigator.mediaDevices?.getUserMedia)throw new Error("อุปกรณ์นี้ไม่รองรับกล้อง กรุณาใช้ HTTPS");
  stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"environment"}},audio:false});
  video.srcObject=stream;
 }catch(error){showStatus("เปิดกล้องไม่ได้: "+error.message,"error");}
}
async function scanCard(){
 const button=document.querySelector("#scan-capture");
 if(!video.videoWidth){showStatus("กล้องยังไม่พร้อม","error");return;}
 button.disabled=true;
 try{
  const canvas=document.createElement("canvas");
  canvas.width=video.videoWidth;canvas.height=video.videoHeight;
  canvas.getContext("2d").drawImage(video,0,0);
  const image=canvas.toDataURL("image/jpeg",.9);
  showStatus("กำลังอ่านข้อความภาษาไทยภายในอุปกรณ์...");
  const Tesseract=await import("https://esm.sh/tesseract.js@5.1.1");
  const worker=await Tesseract.createWorker("tha+eng",1,{logger:(info)=>{
   if(info.status==="recognizing text")showStatus("กำลังอ่านข้อความ "+Math.round((info.progress||0)*100)+"%");
  }});
  const result=await worker.recognize(image);
  await worker.terminate();
  ocrText=toWestern(result.data.text||"");
  document.querySelector("#scan-ocr-text").value=ocrText;
  const candidates=ocrText.replace(/\\D/g,"").match(/\\d{13}/g)||[];
  const found=candidates.find(validId);
  if(found){
   document.querySelector("#scan-id").value=found;
   showStatus("อ่านเลขบัตรได้แล้ว กรุณาตรวจสอบความถูกต้องก่อนส่ง","success");
  }else{
   showStatus("อ่านข้อความแล้วแต่ไม่พบเลขบัตรที่ถูกต้อง กรุณากรอกเลข 13 หลักด้วยตนเอง","error");
  }
 }catch(error){showStatus("OCR ไม่สำเร็จ: "+error.message,"error");}
 finally{button.disabled=false;}
}
async function submit(){
 const id=document.querySelector("#scan-id").value.replace(/\\D/g,"");
 ocrText=document.querySelector("#scan-ocr-text").value;
 if(!validId(id)){showStatus("เลขบัตรไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง","error");return;}
 const button=document.querySelector("#scan-submit");
 button.disabled=true;button.textContent="กำลังส่งข้อมูล...";
 try{
  const {data,error}=await db.functions.invoke("scan-bridge",{body:{action:"submit",token,nationalId:id,ocrText}});
  if(error||data?.error)throw new Error(data?.error||error.message);
  await stopCamera();
  workspace.classList.add("hide");
  document.querySelector("#scan-complete").classList.remove("hide");
  showStatus("ส่งข้อมูลกลับเครื่องหลักเรียบร้อยแล้ว","success");
 }catch(error){showStatus(error.message||"ส่งข้อมูลไม่สำเร็จ","error");button.disabled=false;button.textContent="ส่งข้อมูลกลับเครื่องหลัก";}
}
if(!token){
 showStatus("ไม่พบรหัสคำขอสแกน กรุณาสแกน QR Code ใหม่จากเครื่องหลัก","error");
}else{
 showStatus("คำขอสแกนพร้อมใช้งาน กล้องจะเปิดเมื่อกดเริ่มสแกน","success");
 workspace.classList.remove("hide");
}
document.querySelector("#scan-capture").addEventListener("click",scanCard);
document.querySelector("#scan-camera-off").addEventListener("click",stopCamera);
document.querySelector("#scan-submit").addEventListener("click",submit);
document.querySelector("#scan-video").addEventListener("click",()=>{if(!stream)startCamera();});
document.querySelector("#scan-capture").addEventListener("focus",()=>{if(!stream)startCamera();});
window.addEventListener("pagehide",stopCamera);