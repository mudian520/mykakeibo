/**
 * My Kakeibo backend for GitHub Pages.
 * Deploy as Web app: Execute as Me; Who has access: Anyone.
 * Authentication is performed by validating the Google ID token on every request.
 */
const CONFIG = {
  GOOGLE_CLIENT_ID: "YOUR_GOOGLE_OAUTH_CLIENT_ID.apps.googleusercontent.com",
  APP_NAME: "My Kakeibo"
};
const SHEETS = {
  transactions: ["id","date","type","category","amount","title","method","memo","createdAt","updatedAt","recurringKey"],
  categories: ["id","name","type","active","createdAt"],
  recurring: ["id","type","category","amount","day","title","active","createdAt"],
  settings: ["key","value"]
};

function doGet() {
  return ContentService.createTextOutput("My Kakeibo API is running.");
}

function doPost(e) {
  let payload = {}, nonce = "";
  try {
    payload = JSON.parse((e && e.parameter && e.parameter.payload) || "{}");
    nonce = String(payload.nonce || "");
    if (!nonce || !payload.idToken) throw new Error("ログイン情報がありません。再ログインしてください。");
    const user = verifyGoogleIdToken_(payload.idToken);
    const result = route_(String(payload.action || ""), payload.data || {}, user);
    return htmlResponse_(nonce, {result: result});
  } catch (err) {
    return htmlResponse_(nonce, {error: safeError_(err)});
  }
}

function htmlResponse_(nonce, body) {
  const message = JSON.stringify(Object.assign({nonce: nonce}, body))
    .replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
  return HtmlService.createHtmlOutput(
    '<!doctype html><html><head><meta charset="utf-8"></head><body><script>' +
    'window.parent.postMessage(' + message + ',"*");' +
    '</script></body></html>'
  ).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function verifyGoogleIdToken_(token) {
  const url = "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(token);
  const response = UrlFetchApp.fetch(url, {muteHttpExceptions: true});
  if (response.getResponseCode() !== 200) throw new Error("Googleログインの有効期限が切れています。再ログインしてください。");
  const info = JSON.parse(response.getContentText());
  if (info.aud !== CONFIG.GOOGLE_CLIENT_ID) throw new Error("認証先が一致しません。管理者に設定を確認してください。");
  if (info.iss !== "https://accounts.google.com" && info.iss !== "accounts.google.com") throw new Error("Google認証情報が正しくありません。");
  if (Number(info.exp) * 1000 <= Date.now()) throw new Error("ログインの有効期限が切れています。");
  if (info.email_verified !== "true" && info.email_verified !== true) throw new Error("メールアドレスが確認されていません。");
  if (!info.sub) throw new Error("GoogleユーザーIDを取得できません。");
  return {sub: String(info.sub), email: String(info.email || "")};
}

function route_(action, data, user) {
  const ss = getUserSpreadsheet_(user);
  ensureSheets_(ss);
  if (action === "bootstrap") {
    generateRecurringForCurrentMonth_(ss);
    return {
      email: user.email,
      transactions: readObjects_(ss.getSheetByName("Transactions"), SHEETS.transactions),
      categories: readObjects_(ss.getSheetByName("Categories"), SHEETS.categories).map(c => Object.assign(c, {active: String(c.active) !== "false"})),
      recurring: readObjects_(ss.getSheetByName("Recurring"), SHEETS.recurring).map(r => Object.assign(r, {active: String(r.active) !== "false"}))
    };
  }
  const result = dispatchMutation_(ss, action, data);
  return result || {ok: true};
}

function getUserSpreadsheet_(user) {
  const props = PropertiesService.getScriptProperties();
  const key = "USER_SHEET_" + user.sub;
  let id = props.getProperty(key);
  if (id) {
    try { return SpreadsheetApp.openById(id); } catch (e) { props.deleteProperty(key); }
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    id = props.getProperty(key);
    if (id) return SpreadsheetApp.openById(id);
    const ss = SpreadsheetApp.create(CONFIG.APP_NAME + " - " + (user.email || user.sub));
    ss.setSpreadsheetTimeZone("Asia/Tokyo");
    props.setProperty(key, ss.getId());
    ensureSheets_(ss);
    return ss;
  } finally { lock.releaseLock(); }
}

function ensureSheets_(ss) {
  Object.keys(SHEETS).forEach(name => {
    const sheetName = name === "transactions" ? "Transactions" : name === "categories" ? "Categories" : name === "recurring" ? "Recurring" : "Settings";
    let sh = ss.getSheetByName(sheetName);
    if (!sh) sh = ss.insertSheet(sheetName);
    if (sh.getLastRow() === 0) sh.appendRow(SHEETS[name]);
  });
  const cats = ss.getSheetByName("Categories");
  if (cats.getLastRow() === 1) {
    const now = new Date().toISOString();
    [["食費","expense"],["日用品","expense"],["交通費","expense"],["住居費","expense"],["水道光熱費","expense"],["通信費","expense"],["医療費","expense"],["娯楽","expense"],["給与","income"],["賞与","income"],["その他","income"]]
      .forEach(c => cats.appendRow([Utilities.getUuid(),c[0],c[1],true,now]));
  }
}

function readObjects_(sheet, headers) {
  if (sheet.getLastRow() < 2) return [];
  const values = sheet.getRange(2,1,sheet.getLastRow()-1,headers.length).getValues();
  return values.map(row => {
    const o = {};
    headers.forEach((h,i) => {
      let v = row[i];
      if (v instanceof Date) v = Utilities.formatDate(v, "Asia/Tokyo", "yyyy-MM-dd");
      o[h] = v;
    });
    return o;
  });
}
function dispatchMutation_(ss, action, d) {
  if (action === "saveTransaction") {
    const sh=ss.getSheetByName("Transactions"), all=readObjects_(sh,SHEETS.transactions);
    const id=String(d.id||Utilities.getUuid()), old=all.find(x=>String(x.id)===id), now=new Date().toISOString();
    const amount=Number(d.amount);
    if (!d.date || !["income","expense"].includes(d.type) || !d.category || !Number.isFinite(amount) || amount<=0) throw new Error("入力内容を確認してください。");
    const row=[id,String(d.date),d.type,String(d.category),amount,String(d.title||""),String(d.method||""),String(d.memo||""),old?old.createdAt:now,now,old?old.recurringKey:""];
    if (old) sh.getRange(all.findIndex(x=>String(x.id)===id)+2,1,1,row.length).setValues([row]); else sh.appendRow(row);
    return {ok:true,id:id};
  }
  if (action === "deleteTransaction") {
    const sh=ss.getSheetByName("Transactions"), all=readObjects_(sh,SHEETS.transactions), i=all.findIndex(x=>String(x.id)===String(d.id));
    if(i>=0) sh.deleteRow(i+2); return {ok:true};
  }
  if (action === "addCategory") {
    const name=String(d.name||"").trim(); if(!name || name.length>40 || !["income","expense"].includes(d.type)) throw new Error("カテゴリ名または区分が正しくありません。");
    const sh=ss.getSheetByName("Categories"), all=readObjects_(sh,SHEETS.categories);
    if(all.some(c=>c.name===name&&c.type===d.type)) throw new Error("同じカテゴリが既にあります。");
    sh.appendRow([Utilities.getUuid(),name,d.type,true,new Date().toISOString()]); return {ok:true};
  }
  if (action === "toggleCategory") {
    const sh=ss.getSheetByName("Categories"), all=readObjects_(sh,SHEETS.categories), i=all.findIndex(c=>String(c.id)===String(d.id));
    if(i<0) throw new Error("カテゴリが見つかりません。");
    sh.getRange(i+2,4).setValue(String(all[i].active)!=="false"?false:true); return {ok:true};
  }
  if (action === "addRecurring") {
    const amount=Number(d.amount), day=Number(d.day);
    if(!d.title || !d.category || !Number.isFinite(amount)||amount<=0||day<1||day>31||!["income","expense"].includes(d.type)) throw new Error("定期登録の入力内容を確認してください。");
    ss.getSheetByName("Recurring").appendRow([Utilities.getUuid(),d.type,d.category,amount,day,String(d.title),true,new Date().toISOString()]);return {ok:true};
  }
  if (action === "deleteRecurring") {
    const sh=ss.getSheetByName("Recurring"), all=readObjects_(sh,SHEETS.recurring), i=all.findIndex(r=>String(r.id)===String(d.id));
    if(i>=0) sh.deleteRow(i+2);return {ok:true};
  }
  throw new Error("未対応の操作です。");
}

function generateRecurringForCurrentMonth_(ss) {
  const recs=readObjects_(ss.getSheetByName("Recurring"),SHEETS.recurring).filter(r=>String(r.active)!=="false");
  if(!recs.length)return;
  const sh=ss.getSheetByName("Transactions"), all=readObjects_(sh,SHEETS.transactions);
  const now=new Date(), y=Number(Utilities.formatDate(now,"Asia/Tokyo","yyyy")), m=Number(Utilities.formatDate(now,"Asia/Tokyo","M"));
  const month=y+"-"+String(m).padStart(2,"0");
  const existing=new Set(all.map(t=>String(t.recurringKey||"")));
  recs.forEach(r=>{
    const key=String(r.id)+"_"+month;if(existing.has(key))return;
    const lastDay=new Date(y,m,0).getDate(), day=Math.min(Number(r.day),lastDay);
    const date=month+"-"+String(day).padStart(2,"0"), stamp=new Date().toISOString();
    sh.appendRow([Utilities.getUuid(),date,r.type,r.category,Number(r.amount),r.title,"","",stamp,stamp,key]);
  });
}

function safeError_(err) {
  const msg=String(err && err.message || err || "処理に失敗しました。");
  return msg.slice(0,300);
}
