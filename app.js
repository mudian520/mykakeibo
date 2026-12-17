(() => {
"use strict";
const $ = id => document.getElementById(id);
let idToken = "";
let state = {transactions:[],categories:[],recurring:[]};
let activeMonth = new Date().toISOString().slice(0,7);
let toastTimer;

function showToast(msg){$("toast").textContent=msg;$("toast").classList.add("show");clearTimeout(toastTimer);toastTimer=setTimeout(()=>$("toast").classList.remove("show"),2600)}
function busy(v){$("busy").classList.toggle("hidden",!v)}
function yen(n){return "¥"+Number(n||0).toLocaleString("ja-JP")}
function today(){return new Date().toISOString().slice(0,10)}
function escapeHtml(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function jsonpSafe(x){return JSON.stringify(x).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026")}

function api(action,data={}){
  return new Promise((resolve,reject)=>{
    const url=window.APP_CONFIG.GAS_WEB_APP_URL;
    if(!url || url.includes("YOUR_DEPLOYMENT_ID")) return reject(new Error("config.jsにGASのURLを設定してください。"));
    const frame=$("apiResponseFrame"), nonce=crypto.randomUUID();
    let done=false;
    const finish=(err,result)=>{if(done)return;done=true;window.removeEventListener("message",listener);form.remove();if(err)reject(err);else resolve(result)};
    const listener=e=>{
      if(e.source!==frame.contentWindow || !e.data || e.data.nonce!==nonce)return;
      if(e.data.error)finish(new Error(e.data.error));else finish(null,e.data.result);
    };
    window.addEventListener("message",listener);
    const form=document.createElement("form");form.method="POST";form.action=url;form.target="apiResponseFrame";form.acceptCharset="UTF-8";form.style.display="none";
    const input=document.createElement("input");input.name="payload";input.value=JSON.stringify({action,idToken,nonce,data});form.appendChild(input);document.body.appendChild(form);
    form.submit();
    setTimeout(()=>finish(new Error("サーバー応答がありません。GASの公開設定とURLを確認してください。")),25000);
  });
}

function googleReady(){
  const cfg=window.APP_CONFIG;
  if(!cfg.GOOGLE_CLIENT_ID || cfg.GOOGLE_CLIENT_ID.startsWith("YOUR_")){
    $("loginError").textContent="config.jsにGoogle OAuthクライアントIDを設定してください。";return;
  }
  if(!window.google?.accounts?.id){setTimeout(googleReady,300);return}
  google.accounts.id.initialize({client_id:cfg.GOOGLE_CLIENT_ID,callback:handleCredentialResponse,auto_select:false});
  google.accounts.id.renderButton($("googleButton"),{theme:"outline",size:"large",shape:"pill",text:"signin_with",width:260});
}
async function handleCredentialResponse(response){
  idToken=response.credential;
  busy(true);
  try{
    const result=await api("bootstrap");
    state=result;
    $("loginView").classList.add("hidden");$("appView").classList.remove("hidden");$("logoutBtn").classList.remove("hidden");
    $("userEmail").textContent=result.email||"Googleアカウント";
    initializeControls();renderAll();showToast("ログインしました");
  }catch(e){idToken="";$("loginError").textContent=e.message;showToast(e.message)}
  finally{busy(false)}
}
function logout(){idToken="";state={transactions:[],categories:[],recurring:[]};$("appView").classList.add("hidden");$("logoutBtn").classList.add("hidden");$("loginView").classList.remove("hidden");if(window.google?.accounts?.id)google.accounts.id.disableAutoSelect()}
function initializeControls(){
  $("homeMonth").value=activeMonth;$("entryListMonth").value=activeMonth;$("entryDate").value=today();
  const y=new Date().getFullYear();$("statsYear").innerHTML=Array.from({length:7},(_,i)=>`<option>${y-i}</option>`).join("");
  $("statsYear").value=y;
}
function categoriesFor(type){return state.categories.filter(c=>c.type===type && c.active!==false)}
function fillCategorySelects(){
  const type=$("entryType").value;
  $("entryCategory").innerHTML=categoriesFor(type).map(c=>`<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
  const rt=$("recType").value;
  $("recCategory").innerHTML=categoriesFor(rt).map(c=>`<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
}
function renderAll(){fillCategorySelects();renderHome();renderEntryList();renderStats();renderCategoryList();renderRecurringList();$("monthLabel").textContent=activeMonth.replace("-","年")+"月"}
function monthTx(month){return state.transactions.filter(t=>String(t.date).slice(0,7)===month)}
function sum(arr,type){return arr.filter(t=>t.type===type).reduce((a,t)=>a+Number(t.amount||0),0)}
function renderHome(){
 const list=monthTx($("homeMonth").value||activeMonth),inc=sum(list,"income"),out=sum(list,"expense");
 $("homeIncome").textContent=yen(inc);$("homeExpense").textContent=yen(out);$("homeBalance").textContent=yen(inc-out);
 const sorted=[...list].sort((a,b)=>b.date.localeCompare(a.date)||String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,8);
 $("recentList").innerHTML=sorted.length?sorted.map(txHtml).join(""):'<p class="muted small">この月の明細はありません。</p>';
 const by={};list.filter(t=>t.type==="expense").forEach(t=>by[t.category]=(by[t.category]||0)+Number(t.amount));
 const max=Math.max(1,...Object.values(by));
 $("categorySummary").innerHTML=Object.entries(by).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<div class="cat-row"><div class="cat-row-head"><span>${escapeHtml(k)}</span><b>${yen(v)}</b></div><div class="track"><div class="fill" style="width:${v/max*100}%"></div></div></div>`).join("")||'<p class="muted small">支出データはありません。</p>';
}
function txHtml(t){
 return `<div class="tx"><div class="tx-icon">${t.type==="income"?"＋":"－"}</div><div class="tx-main"><div class="tx-title">${escapeHtml(t.title||t.category)}</div><div class="tx-meta">${escapeHtml(t.date)} ・ ${escapeHtml(t.category)} ・ ${escapeHtml(t.method||"")}</div></div><div class="tx-amount ${t.type}">${t.type==="income"?"+":"−"}${yen(t.amount)}</div><div class="tx-actions"><button class="mini" data-edit="${escapeHtml(t.id)}">編集</button><button class="mini" data-delete="${escapeHtml(t.id)}">削除</button></div></div>`;
}
function renderEntryList(){const m=$("entryListMonth").value||activeMonth;const a=monthTx(m).sort((x,y)=>y.date.localeCompare(x.date));$("entryList").innerHTML=a.length?a.map(txHtml).join(""):'<p class="muted small">明細はありません。</p>'}
function renderStats(){
 const year=String($("statsYear").value||new Date().getFullYear()),all=state.transactions.filter(t=>String(t.date).startsWith(year)),inc=sum(all,"income"),out=sum(all,"expense");
 $("yearIncome").textContent=yen(inc);$("yearExpense").textContent=yen(out);$("yearBalance").textContent=yen(inc-out);
 const monthly=Array.from({length:12},(_,i)=>{const m=year+"-"+String(i+1).padStart(2,"0"),a=monthTx(m);return{m,i:i+1,inc:sum(a,"income"),out:sum(a,"expense")}});
 const max=Math.max(1,...monthly.flatMap(x=>[x.inc,x.out]));
 $("monthlyChart").innerHTML=monthly.map(x=>`<div class="bar-month"><div class="bar-pair"><div class="bar in" title="収入 ${yen(x.inc)}" style="height:${x.inc/max*100}%"></div><div class="bar out" title="支出 ${yen(x.out)}" style="height:${x.out/max*100}%"></div></div><span class="bar-label">${x.i}月</span></div>`).join("");
 const by={};all.filter(t=>t.type==="expense").forEach(t=>by[t.category]=(by[t.category]||0)+Number(t.amount));const mx=Math.max(1,...Object.values(by));
 $("yearCategory").innerHTML=Object.entries(by).sort((a,b)=>b[1]-a[1]).map(([k,v])=>`<div class="cat-row"><div class="cat-row-head"><span>${escapeHtml(k)}</span><b>${yen(v)}</b></div><div class="track"><div class="fill" style="width:${v/mx*100}%"></div></div></div>`).join("")||'<p class="muted small">データはありません。</p>';
}
function renderCategoryList(){$("categoryList").innerHTML=state.categories.map(c=>`<div class="setting-row"><span>${escapeHtml(c.name)}（${c.type==="income"?"収入":"支出"}）</span><button class="mini" data-cat-toggle="${escapeHtml(c.id)}">${c.active===false?"再開":"停止"}</button></div>`).join("")}
function renderRecurringList(){$("recurringList").innerHTML=state.recurring.map(r=>`<div class="setting-row"><span>${escapeHtml(r.title)} ・ ${yen(r.amount)} / 毎月${r.day}日</span><button class="mini" data-rec-delete="${escapeHtml(r.id)}">削除</button></div>`).join("")||'<p class="muted small">定期登録はありません。</p>'}
function resetEntry(){$("entryForm").reset();$("entryId").value="";$("entryDate").value=today();$("entryMessage").textContent="";fillCategorySelects()}
function editTx(id){const t=state.transactions.find(x=>x.id===id);if(!t)return;switchPage("entry");$("entryId").value=t.id;$("entryDate").value=t.date;$("entryType").value=t.type;fillCategorySelects();$("entryCategory").value=t.category;$("entryAmount").value=t.amount;$("entryTitle").value=t.title||"";$("entryMethod").value=t.method||"現金";$("entryMemo").value=t.memo||window.scrollTo({top:0,behavior:"smooth"})}
async function reload(){const r=await api("bootstrap");state=r;renderAll()}
async function saveEntry(e){e.preventDefault();const data={id:$("entryId").value,date:$("entryDate").value,type:$("entryType").value,category:$("entryCategory").value,amount:Number($("entryAmount").value),title:$("entryTitle").value,method:$("entryMethod").value,memo:$("entryMemo").value};if(!data.category){showToast("カテゴリを選択してください");return}busy(true);try{await api("saveTransaction",data);await reload();resetEntry();$("entryMessage").textContent="保存しました。";showToast("保存しました")}catch(err){showToast(err.message)}finally{busy(false)}}
async function deleteTx(id){if(!confirm("この明細を削除しますか？"))return;busy(true);try{await api("deleteTransaction",{id});await reload();showToast("削除しました")}catch(e){showToast(e.message)}finally{busy(false)}}
function switchPage(p){document.querySelectorAll(".page").forEach(x=>x.classList.add("hidden"));$("page-"+p).classList.remove("hidden");document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.dataset.page===p));if(p==="stats")renderStats()}
function downloadCsv(rows,filename){
 const csv="\uFEFF"+rows.map(r=>r.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\r\n");
 const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download=filename;a.click();URL.revokeObjectURL(url);
}
function exportCsv(list){downloadCsv([["日付","区分","カテゴリ","金額","内容","支払方法","メモ"],...list.map(t=>[t.date,t.type==="income"?"収入":"支出",t.category,t.amount,t.title,t.method,t.memo])],"kakeibo.csv")}
function search(){const q=$("searchText").value.toLowerCase(),from=$("searchFrom").value,to=$("searchTo").value,type=$("searchType").value;
 const a=state.transactions.filter(t=>(!q||[t.title,t.memo,t.category,t.method].join(" ").toLowerCase().includes(q))&&(!from||t.date>=from)&&(!to||t.date<=to)&&(!type||t.type===type)).sort((x,y)=>y.date.localeCompare(x.date));
 $("searchResults").innerHTML=a.length?a.map(txHtml).join(""):'<p class="muted small">該当する明細はありません。</p>';
}
async function addCategory(){const name=$("newCategory").value.trim(),type=$("newCategoryType").value;if(!name)return showToast("カテゴリ名を入力してください");busy(true);try{await api("addCategory",{name,type});$("newCategory").value="";await reload();showToast("カテゴリを追加しました")}catch(e){showToast(e.message)}finally{busy(false)}}
async function toggleCategory(id){busy(true);try{await api("toggleCategory",{id});await reload()}catch(e){showToast(e.message)}finally{busy(false)}}
async function addRecurring(e){e.preventDefault();const d={type:$("recType").value,category:$("recCategory").value,amount:Number($("recAmount").value),day:Number($("recDay").value),title:$("recTitle").value.trim()};busy(true);try{await api("addRecurring",d);$("recurringForm").reset();await reload();showToast("定期登録を追加しました")}catch(e){showToast(e.message)}finally{busy(false)}}
async function deleteRecurring(id){if(!confirm("定期登録を削除しますか？"))return;busy(true);try{await api("deleteRecurring",{id});await reload()}catch(e){showToast(e.message)}finally{busy(false)}}

document.addEventListener("DOMContentLoaded",()=>{
 googleReady();
 $("logoutBtn").addEventListener("click",logout);
 document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>switchPage(b.dataset.page)));
 $("entryForm").addEventListener("submit",saveEntry);$("cancelEdit").addEventListener("click",resetEntry);
 $("entryType").addEventListener("change",fillCategorySelects);$("recType").addEventListener("change",fillCategorySelects);
 $("homeMonth").addEventListener("change",renderHome);$("entryListMonth").addEventListener("change",renderEntryList);$("statsYear").addEventListener("change",renderStats);
 $("searchBtn").addEventListener("click",search);$("addCategory").addEventListener("click",addCategory);$("recurringForm").addEventListener("submit",addRecurring);
 $("exportAll").addEventListener("click",()=>exportCsv(state.transactions));
 document.body.addEventListener("click",e=>{
  const edit=e.target.closest("[data-edit]"),del=e.target.closest("[data-delete]"),cat=e.target.closest("[data-cat-toggle]"),rec=e.target.closest("[data-rec-delete]");
  if(edit)editTx(edit.dataset.edit);if(del)deleteTx(del.dataset.delete);if(cat)toggleCategory(cat.dataset.catToggle);if(rec)deleteRecurring(rec.dataset.recDelete);
 });
});
})();