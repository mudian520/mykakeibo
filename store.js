// 利用者本人のGoogle Driveにあるスプレッドシートを、ブラウザから直接読み書きする
window.KakeiboStore = (() => {
"use strict";
const SCOPE = "openid email https://www.googleapis.com/auth/drive.file";
const TOKEN_KEY = "kakeiboToken";
const SHEETS = {
  Transactions: ["id","date","type","category","amount","title","method","memo","createdAt","updatedAt","recurringKey"],
  Categories: ["id","name","type","active","createdAt"],
  Recurring: ["id","type","category","amount","day","title","active","createdAt"],
  Settings: ["key","value"]
};
const DEFAULT_CATEGORIES = [["食費","expense"],["日用品","expense"],["交通費","expense"],["住居費","expense"],["水道光熱費","expense"],["通信費","expense"],["医療費","expense"],["娯楽","expense"],["給与","income"],["賞与","income"],["その他","income"]];

let client, pending, session = null, spreadsheetId = "", sheetIds = {};
try { session = JSON.parse(localStorage.getItem(TOKEN_KEY)); } catch (e) {}

const valid = () => !!session && session.expires > Date.now() + 60000;
function forget(){ session = null; spreadsheetId = ""; try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} }

function init(clientId){
  client = google.accounts.oauth2.initTokenClient({
    client_id: clientId, scope: SCOPE,
    callback: r => {
      if (r.error || !google.accounts.oauth2.hasGrantedAllScopes(r, "https://www.googleapis.com/auth/drive.file"))
        return pending?.reject(new Error("Google Driveへのアクセスを許可してください。"));
      spreadsheetId = ""; // アカウントが変わる可能性があるので探し直す
      session = {token: r.access_token, expires: Date.now() + Number(r.expires_in) * 1000};
      try { localStorage.setItem(TOKEN_KEY, JSON.stringify(session)); } catch (e) {}
      pending?.resolve();
    },
    error_callback: () => pending?.reject(new Error("Googleに接続できませんでした。もう一度ボタンを押してください。"))
  });
}
// 期限内ならそのまま使う。切れていれば、ボタン操作の中でGoogleの画面を開いて取り直す
function connect(){
  if (valid()) return Promise.resolve();
  return requestToken("");
}
function requestToken(prompt){
  return new Promise((resolve, reject) => { pending = {resolve, reject}; client.requestAccessToken({prompt}); });
}
// Googleのアカウント選択画面を開く。閉じた場合は今の接続を残す
const switchAccount = () => requestToken("select_account");

async function request(url, method = "GET", body){
  await connect();
  const res = await fetch(url, {method, headers: {Authorization: "Bearer " + session.token, ...(body && {"Content-Type": "application/json"})}, body: body && JSON.stringify(body)});
  if (res.status === 401) { forget(); throw new Error("接続の期限が切れました。もう一度操作してください。"); }
  if (!res.ok) throw new Error(`Googleとの通信に失敗しました（${res.status}）。時間をおいて再度お試しください。`);
  return res.json();
}
const sheetsApi = (path, method, body) => request(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}${path}`, method, body);
const batch = requests => sheetsApi(":batchUpdate", "POST", {requests});
// RAWで書くので、入力した文字が数式として実行されることはない
const append = (name, rows) => sheetsApi(`/values/${name}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, "POST", {values: rows});
const update = (range, rows) => sheetsApi(`/values/${range}?valueInputOption=RAW`, "PUT", {values: rows});
const deleteRow = (name, index) => batch([{deleteDimension: {range: {sheetId: sheetIds[name], dimension: "ROWS", startIndex: index + 1, endIndex: index + 2}}}]);

// 行の位置を保つため、空行も含めて返す
async function read(name){
  const rows = (await sheetsApi(`/values/${name}?valueRenderOption=UNFORMATTED_VALUE`)).values || [];
  return rows.slice(1).map(row => {
    const o = {};
    SHEETS[name].forEach((h, i) => o[h] = row[i] ?? "");
    // シートを手で編集して日付型になった場合
    if (typeof o.date === "number") o.date = new Date((o.date - 25569) * 86400000).toISOString().slice(0, 10);
    return o;
  });
}

async function openSpreadsheet(){
  if (!spreadsheetId) {
    const q = encodeURIComponent("appProperties has { key='app' and value='mykakeibo' } and trashed=false");
    // 検索に失敗した場合はここでエラーになり、新しいシートは作らない
    const found = await request(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime&fields=files(id)`);
    const file = found.files[0] || await request("https://www.googleapis.com/drive/v3/files", "POST",
      {name: "My Kakeibo", mimeType: "application/vnd.google-apps.spreadsheet", appProperties: {app: "mykakeibo"}});
    spreadsheetId = file.id;
  }
  const load = async () => sheetIds = Object.fromEntries((await sheetsApi("?fields=sheets.properties")).sheets.map(s => [s.properties.title, s.properties.sheetId]));
  await load();
  const missing = Object.keys(SHEETS).filter(n => !(n in sheetIds));
  if (missing.length) { await batch(missing.map(title => ({addSheet: {properties: {title}}}))); await load(); }
  for (const [name, headers] of Object.entries(SHEETS)) {
    if ((await sheetsApi(`/values/${name}!A1`)).values) continue;
    await update(`${name}!A1`, [headers]);
    if (name === "Categories") {
      const now = new Date().toISOString();
      await append(name, DEFAULT_CATEGORIES.map(([n, type]) => [crypto.randomUUID(), n, type, true, now]));
    }
  }
}

async function generateRecurring(today){
  const recs = (await read("Recurring")).filter(r => r.id && String(r.active).toLowerCase() !== "false");
  if (!recs.length) return;
  const month = today.slice(0, 7), [y, m] = month.split("-").map(Number);
  const done = new Set((await read("Transactions")).map(t => String(t.recurringKey)));
  (await read("Settings")).filter(s => s.key === "skip_recurring").forEach(s => done.add(String(s.value)));
  const rows = recs.filter(r => !done.has(r.id + "_" + month)).map(r => {
    const day = Math.min(Number(r.day), new Date(y, m, 0).getDate()), stamp = new Date().toISOString();
    return [crypto.randomUUID(), month + "-" + String(day).padStart(2, "0"), r.type, r.category, Number(r.amount), r.title, "", "", stamp, stamp, r.id + "_" + month];
  });
  if (rows.length) await append("Transactions", rows);
}

async function bootstrap(today){
  await connect();
  const user = await request("https://www.googleapis.com/oauth2/v3/userinfo");
  await openSpreadsheet();
  await generateRecurring(today);
  const active = x => ({...x, active: String(x.active).toLowerCase() !== "false"});
  const list = async name => (await read(name)).filter(x => x.id);
  return {
    email: user.email,
    transactions: await list("Transactions"),
    categories: (await list("Categories")).map(active),
    recurring: (await list("Recurring")).map(active)
  };
}

async function api(action, d = {}){
  await connect();
  const now = new Date().toISOString();
  const find = async name => { const all = await read(name), i = all.findIndex(x => String(x.id) === String(d.id)); return {i, item: all[i]}; };
  const amount = Number(d.amount), validType = ["income","expense"].includes(d.type);
  if (action === "saveTransaction") {
    if (!d.date || !validType || !d.category || !(amount > 0)) throw new Error("入力内容を確認してください。");
    const {i, item} = d.id ? await find("Transactions") : {i: -1};
    if (d.id && !item) throw new Error("この明細は削除されています。");
    const row = [d.id || crypto.randomUUID(), d.date, d.type, d.category, amount, d.title || "", d.method || "", d.memo || "", item?.createdAt || now, now, item?.recurringKey || ""];
    return item ? update(`Transactions!A${i + 2}`, [row]) : append("Transactions", [row]);
  }
  if (action === "deleteTransaction") {
    const {i, item} = await find("Transactions");
    if (!item) return;
    // 定期登録の明細は、削除した月に再生成されないよう記録する
    if (item.recurringKey) await append("Settings", [["skip_recurring", item.recurringKey]]);
    return deleteRow("Transactions", i);
  }
  if (action === "addCategory") {
    const name = String(d.name || "").trim();
    if (!name || name.length > 40 || !validType) throw new Error("カテゴリ名または区分が正しくありません。");
    if ((await read("Categories")).some(c => String(c.name) === name && c.type === d.type)) throw new Error("同じカテゴリが既にあります。");
    return append("Categories", [[crypto.randomUUID(), name, d.type, true, now]]);
  }
  if (action === "toggleCategory") {
    const {i, item} = await find("Categories");
    if (!item) throw new Error("カテゴリが見つかりません。");
    return update(`Categories!D${i + 2}`, [[String(item.active).toLowerCase() === "false"]]);
  }
  if (action === "addRecurring") {
    const day = Number(d.day);
    if (!d.title || !d.category || !validType || !(amount > 0) || !(day >= 1 && day <= 31)) throw new Error("定期登録の入力内容を確認してください。");
    return append("Recurring", [[crypto.randomUUID(), d.type, d.category, amount, day, d.title, true, now]]);
  }
  if (action === "deleteRecurring") {
    const {i, item} = await find("Recurring");
    return item && deleteRow("Recurring", i);
  }
  throw new Error("未対応の操作です。");
}

return {init, connect, switchAccount, bootstrap, api, forget, connected: valid};
})();
