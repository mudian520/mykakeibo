// 利用者本人のGoogle Driveにあるスプレッドシートを、ブラウザから直接読み書きする
window.KakeiboStore = (() => {
  "use strict";
  const SCOPE = "openid email https://www.googleapis.com/auth/drive.file";
  const TOKEN_KEY = "kakeiboToken";
  const SHEETS = {
    Transactions: [
      "id",
      "date",
      "type",
      "category",
      "amount",
      "title",
      "method",
      "memo",
      "createdAt",
      "updatedAt",
      "recurringKey",
    ],
    Categories: ["id", "name", "type", "active", "createdAt", "color"],
    Recurring: ["id", "type", "category", "amount", "day", "title", "active", "createdAt"],
    Settings: ["key", "value"],
    Methods: ["id", "name", "active", "createdAt"],
  };
  // カテゴリの色（RGB）。色が未設定のカテゴリには、ここから使われていない色を割り当てる
  const PALETTE = [
    "#e57373",
    "#f2a65a",
    "#f4d35e",
    "#7bc47f",
    "#4db6ac",
    "#4f9ad8",
    "#9575cd",
    "#f48fb1",
    "#2e9d6f",
    "#5c6bc0",
    "#90a4ae",
    "#a1887f",
  ];
  const MAX_AMOUNT = 999999999;
  const DEFAULT_CATEGORIES = [
    ["食費", "expense"],
    ["日用品", "expense"],
    ["交通費", "expense"],
    ["住居費", "expense"],
    ["水道光熱費", "expense"],
    ["通信費", "expense"],
    ["医療費", "expense"],
    ["娯楽", "expense"],
    ["給与", "income"],
    ["賞与", "income"],
    ["その他", "income"],
  ];
  const DEFAULT_METHODS = ["現金", "クレジットカード", "電子マネー", "銀行振込", "その他"];

  let client,
    pending,
    session = null,
    email = "",
    spreadsheetId = "",
    sheetIds = {},
    opened = false;
  try {
    session = JSON.parse(localStorage.getItem(TOKEN_KEY));
  } catch (e) {}

  const valid = () => !!session && session.expires > Date.now() + 60000;
  function expire() {
    session = null;
    try {
      localStorage.removeItem(TOKEN_KEY);
    } catch (e) {}
  }
  function forget() {
    expire();
    email = "";
    spreadsheetId = "";
    opened = false;
  }

  function init(clientId) {
    client = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (r) => {
        if (
          r.error ||
          !google.accounts.oauth2.hasGrantedAllScopes(
            r,
            "https://www.googleapis.com/auth/drive.file",
          )
        )
          return pending?.reject(new Error("Google Driveへのアクセスを許可してください。"));
        session = { token: r.access_token, expires: Date.now() + Number(r.expires_in) * 1000 };
        try {
          localStorage.setItem(TOKEN_KEY, JSON.stringify(session));
        } catch (e) {}
        pending?.resolve();
      },
      error_callback: (e) =>
        pending?.reject(
          new Error(
            e?.type === "popup_failed_to_open"
              ? "Googleの画面を開けませんでした。ポップアップのブロックを解除して、もう一度お試しください。"
              : e?.type === "popup_closed"
                ? "Googleの画面が閉じられました。もう一度お試しください。"
                : "Googleに接続できませんでした。もう一度ボタンを押してください。",
          ),
        ),
    });
  }
  // 期限内ならそのまま使う。切れていれば、ボタン操作の中でGoogleの画面を開いて取り直す
  function connect() {
    if (valid()) return Promise.resolve();
    return requestToken("");
  }
  function requestToken(prompt) {
    return new Promise((resolve, reject) => {
      pending = { resolve, reject }; // 期限切れの再接続では、同じアカウントを指定する
      client.requestAccessToken({ prompt, ...(!prompt && email && { login_hint: email }) });
    });
  }
  // Googleのアカウント選択画面を開く。閉じた場合は今の接続を残す
  async function switchAccount() {
    await requestToken("select_account");
    email = "";
    spreadsheetId = "";
    opened = false;
  }

  async function request(url, method = "GET", body) {
    await connect();
    const res = await fetch(url, {
      method,
      headers: {
        Authorization: "Bearer " + session.token,
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
    });
    if (res.status === 401) {
      expire();
      throw new Error("接続の期限が切れました。もう一度操作すると、再接続できます。");
    }
    if (!res.ok) {
      const reason = (await res.json().catch(() => null))?.error?.message || "";
      throw new Error(`Googleとの通信に失敗しました（${res.status}）。${reason}`);
    }
    return res.json();
  }
  const sheetsApi = (path, method, body) =>
    request(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}${path}`, method, body);
  const batch = (requests) => sheetsApi(":batchUpdate", "POST", { requests });
  // RAWで書くので、入力した文字が数式として実行されることはない
  const append = (name, rows) =>
    sheetsApi(`/values/${name}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, "POST", {
      values: rows,
    });
  const update = (range, rows) =>
    sheetsApi(`/values/${range}?valueInputOption=RAW`, "PUT", { values: rows });
  const deleteRow = (name, index) =>
    batch([
      {
        deleteDimension: {
          range: {
            sheetId: sheetIds[name],
            dimension: "ROWS",
            startIndex: index + 1,
            endIndex: index + 2,
          },
        },
      },
    ]);

  const isActive = (value) => String(value).toLowerCase() !== "false";
  // シートの値を型をそろえたオブジェクトにする。行の位置を保つため、空行も残す
  function toObjects(name, values = []) {
    return values.slice(1).map((row) =>
      Object.fromEntries(
        SHEETS[name].map((h, i) => {
          let v = row[i] ?? "";
          if (h === "amount" || h === "day") v = Number(v);
          else if (h === "active") v = isActive(v);
          // シートを手で編集して日付型になった場合
          else if (h === "date" && typeof v === "number")
            v = new Date((v - 25569) * 86400000).toISOString().slice(0, 10);
          else v = String(v);
          return [h, v];
        }),
      ),
    );
  }
  // 複数の範囲を1回の通信でまとめて読む
  async function batchGet(ranges) {
    const query = ranges.map((r) => "ranges=" + encodeURIComponent(r)).join("&");
    return (await sheetsApi(`/values:batchGet?${query}&valueRenderOption=UNFORMATTED_VALUE`))
      .valueRanges;
  }
  const read = async (name) => toObjects(name, (await batchGet([name]))[0].values);
  const toRow = (name, object) => SHEETS[name].map((h) => object[h] ?? "");
  // 並べ替えや調べやすいように、登録した日時（yyyymmddhhmmss）をIDの先頭に付ける
  const idPrefix = () => {
    const d = new Date(),
      two = (n) => String(n).padStart(2, "0");
    return (
      d.getFullYear() +
      two(d.getMonth() + 1) +
      two(d.getDate()) +
      two(d.getHours()) +
      two(d.getMinutes()) +
      two(d.getSeconds())
    );
  };
  const newItem = (values) => ({
    id: `${idPrefix()}-${crypto.randomUUID()}`,
    ...values,
    createdAt: new Date().toISOString(),
  });

  async function findSpreadsheet() {
    const q = encodeURIComponent(
      "appProperties has { key='app' and value='mykakeibo' } and trashed=false",
    );
    // 検索に失敗した場合はここでエラーになり、新しいシートは作らない
    const found = await request(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime&fields=files(id)`,
    );
    const file =
      found.files[0] ||
      (await request("https://www.googleapis.com/drive/v3/files", "POST", {
        name: "My Kakeibo",
        mimeType: "application/vnd.google-apps.spreadsheet",
        appProperties: { app: "mykakeibo" },
      }));
    return file.id;
  }
  function initialRows(name) {
    if (name === "Categories")
      return DEFAULT_CATEGORIES.map(([n, type], i) =>
        toRow(name, newItem({ name: n, type, active: true, color: PALETTE[i % PALETTE.length] })),
      );
    if (name === "Methods")
      return DEFAULT_METHODS.map((n) => toRow(name, newItem({ name: n, active: true })));
    return [];
  }
  // スプレッドシートを用意する。成功するまで opened にしないので、途中で失敗してもやり直せる
  async function open() {
    if (opened) return;
    spreadsheetId ||= await findSpreadsheet();
    const load = async () =>
      (sheetIds = Object.fromEntries(
        (await sheetsApi("?fields=sheets.properties")).sheets.map((s) => [
          s.properties.title,
          s.properties.sheetId,
        ]),
      ));
    await load();
    const names = Object.keys(SHEETS),
      missing = names.filter((n) => !(n in sheetIds));
    if (missing.length) {
      await batch(missing.map((title) => ({ addSheet: { properties: { title } } })));
      await load();
    }
    const heads = await batchGet(names.map((n) => `${n}!1:1`));
    for (const [i, name] of names.entries()) {
      const head = heads[i].values?.[0];
      // 見出しと初期データは1回で書き込み、片方だけ残らないようにする
      if (!head) await update(`${name}!A1`, [SHEETS[name], ...initialRows(name)]);
      // 列が増えた場合は、見出しだけを書き足す
      else if (head.length < SHEETS[name].length) await update(`${name}!A1`, [SHEETS[name]]);
    }
    opened = true;
  }

  // 当月分の定期登録で、まだ明細がないものを作る
  function dueTransactions(data, today) {
    const month = today.slice(0, 7),
      [y, m] = month.split("-").map(Number);
    const done = new Set(data.Transactions.map((t) => t.recurringKey));
    data.Settings.filter((s) => s.key === "skip_recurring").forEach((s) => done.add(s.value));
    return data.Recurring.filter((r) => r.id && r.active && !done.has(`${r.id}_${month}`)).map(
      (r) => {
        const day = Math.min(r.day, new Date(y, m, 0).getDate());
        const item = newItem({
          date: `${month}-${String(day).padStart(2, "0")}`,
          type: r.type,
          category: r.category,
          amount: r.amount,
          title: r.title,
          recurringKey: `${r.id}_${month}`,
        });
        return { ...item, updatedAt: item.createdAt };
      },
    );
  }

  // 色が未設定のカテゴリに、重ならない色を割り当てて保存する
  async function assignColors(categories) {
    const cells = [];
    categories.forEach((c, i) => {
      if (!c.id || validColor(c.color)) return;
      c.color = pickColor(categories.filter((x) => validColor(x.color)));
      cells.push({
        range: `Categories!${columnOf("Categories", "color")}${i + 2}`,
        values: [[c.color]],
      });
    });
    if (cells.length) await writeCells(cells);
  }
  // 別の端末が同時に同じ明細を作った場合は、あとから作られた自分の分だけを削除する
  async function removeOwnDuplicates(created) {
    const rows = await read("Transactions"),
      first = new Map(),
      mine = new Set(created.map((t) => t.id));
    rows.forEach(
      (t, i) => t.recurringKey && !first.has(t.recurringKey) && first.set(t.recurringKey, i),
    );
    const duplicates = rows
      .map((t, i) => (mine.has(t.id) && first.get(t.recurringKey) !== i ? i : -1))
      .filter((i) => i >= 0)
      .sort((a, b) => b - a); // 下の行から消して、行番号がずれないようにする
    if (duplicates.length)
      await batch(
        duplicates.map((i) => ({
          deleteDimension: {
            range: {
              sheetId: sheetIds.Transactions,
              dimension: "ROWS",
              startIndex: i + 1,
              endIndex: i + 2,
            },
          },
        })),
      );
    return rows.filter((_, i) => !duplicates.includes(i));
  }

  async function load(today) {
    await open();
    const names = Object.keys(SHEETS),
      ranges = await batchGet(names);
    const data = Object.fromEntries(
      names.map((name, i) => [name, toObjects(name, ranges[i].values)]),
    );
    await assignColors(data.Categories);
    const due = dueTransactions(data, today);
    if (due.length) {
      await append(
        "Transactions",
        due.map((t) => toRow("Transactions", t)),
      );
      data.Transactions = await removeOwnDuplicates(due);
    }
    // 過去に重複して作られた定期登録の明細は、最初の1件だけを表示する
    const seen = new Set();
    data.Transactions = data.Transactions.filter(
      (t) => !t.recurringKey || (!seen.has(t.recurringKey) && seen.add(t.recurringKey)),
    );
    const list = (name) => data[name].filter((x) => x.id);
    return {
      email,
      transactions: list("Transactions"),
      categories: list("Categories"),
      recurring: list("Recurring"),
      methods: list("Methods"),
    };
  }
  async function bootstrap(today) {
    email = (await request("https://www.googleapis.com/oauth2/v3/userinfo")).email || "";
    return load(today);
  }

  const columnOf = (name, field) => String.fromCharCode(65 + SHEETS[name].indexOf(field));
  const validColor = (value) =>
    /^#[0-9a-f]{6}$/i.test(String(value)) ? String(value).toLowerCase() : "";
  // 使われていない色を優先して選ぶ
  const pickColor = (categories) =>
    PALETTE.find((c) => !categories.some((x) => x.color === c)) ??
    PALETTE[categories.length % PALETTE.length];
  const writeCells = (data) =>
    sheetsApi("/values:batchUpdate", "POST", { valueInputOption: "RAW", data });

  // idが一致する行を探す。index は見出しを除いた行番号
  async function find(name, id) {
    const all = await read(name),
      index = all.findIndex((x) => x.id === id);
    return { index, item: all[index] };
  }
  const addRow = (name, values) => append(name, [toRow(name, newItem(values))]);
  const replaceRow = (name, index, item) => update(`${name}!A${index + 2}`, [toRow(name, item)]);
  async function toggle(name, id) {
    const { index, item } = await find(name, id);
    if (!item) throw new Error("対象が見つかりません。");
    return replaceRow(name, index, { ...item, active: !item.active });
  }
  // 同じグループの1つ上（下）と行を入れ替える。2行は1回の通信でまとめて書き込む
  async function move(name, id, offset) {
    const all = await read(name),
      item = all.find((x) => x.id === id);
    if (!item) throw new Error("対象が見つかりません。");
    const group = all.filter((x) => x.id && x.type === item.type),
      other = group[group.indexOf(item) + offset];
    if (!other) return;
    const row = (target, value) => ({
      range: `${name}!A${all.indexOf(target) + 2}`,
      values: [toRow(name, value)],
    });
    return sheetsApi("/values:batchUpdate", "POST", {
      valueInputOption: "RAW",
      data: [row(item, other), row(other, item)],
    });
  }
  function cleanName(value, label) {
    const name = String(value || "").trim();
    if (!name || name.length > 40) throw new Error(`${label}は1〜40文字で入力してください。`);
    return name;
  }
  const checkAmount = (amount) => {
    if (!(amount > 0)) throw new Error("金額を入力してください。");
    if (amount > MAX_AMOUNT) throw new Error("金額は9桁以内で入力してください。");
  };
  const validType = (type) => type === "income" || type === "expense";

  const actions = {
    async saveTransaction(d) {
      if (!d.date || !validType(d.type) || !d.category)
        throw new Error("入力内容を確認してください。");
      checkAmount(d.amount);
      const values = {
        date: d.date,
        type: d.type,
        category: d.category,
        amount: d.amount,
        title: d.title,
        method: d.method,
        memo: d.memo,
        updatedAt: new Date().toISOString(),
      };
      if (!d.id) return addRow("Transactions", values);
      const { index, item } = await find("Transactions", d.id);
      if (!item) throw new Error("この明細は削除されています。");
      return replaceRow("Transactions", index, { ...item, ...values });
    },
    async deleteTransaction({ id }) {
      const { index, item } = await find("Transactions", id);
      if (!item) return;
      // 定期登録の明細は、削除した月に再生成されないよう記録する
      if (item.recurringKey) await append("Settings", [["skip_recurring", item.recurringKey]]);
      return deleteRow("Transactions", index);
    },
    async addCategory(d) {
      const name = cleanName(d.name, "カテゴリ名");
      if (!validType(d.type)) throw new Error("区分が正しくありません。");
      if ((await read("Categories")).some((c) => c.name === name && c.type === d.type))
        throw new Error("同じカテゴリが既にあります。");
      const color = validColor(d.color) || pickColor(await read("Categories"));
      return addRow("Categories", { name, type: d.type, active: true, color });
    },
    // 名前を変えたときは、過去の明細と定期登録のカテゴリ名も同時に書き換える
    async editCategory(d) {
      const name = cleanName(d.name, "カテゴリ名"),
        categories = await read("Categories"),
        index = categories.findIndex((c) => c.id === d.id),
        old = categories[index];
      if (!old) throw new Error("対象が見つかりません。");
      if (categories.some((c, i) => i !== index && c.name === name && c.type === old.type))
        throw new Error("同じカテゴリが既にあります。");
      const color = validColor(d.color) || validColor(old.color) || pickColor(categories);
      const data = [
        {
          range: `Categories!A${index + 2}`,
          values: [toRow("Categories", { ...old, name, color })],
        },
      ];
      if (name !== old.name) {
        const [tx, rec] = (await batchGet(["Transactions", "Recurring"])).map((r, i) =>
          toObjects(i ? "Recurring" : "Transactions", r.values),
        );
        const rename = (sheet, rows) =>
          rows.forEach((r, i) => {
            if (r.type === old.type && r.category === old.name)
              data.push({
                range: `${sheet}!${columnOf(sheet, "category")}${i + 2}`,
                values: [[name]],
              });
          });
        rename("Transactions", tx);
        rename("Recurring", rec);
      }
      return writeCells(data);
    },
    async editMethod(d) {
      const name = cleanName(d.name, "支払方法"),
        methods = await read("Methods"),
        index = methods.findIndex((m) => m.id === d.id),
        old = methods[index];
      if (!old) throw new Error("対象が見つかりません。");
      if (methods.some((m, i) => i !== index && m.name === name))
        throw new Error("同じ支払方法が既にあります。");
      const data = [
        { range: `Methods!A${index + 2}`, values: [toRow("Methods", { ...old, name })] },
      ];
      if (name !== old.name)
        (await read("Transactions")).forEach((t, i) => {
          if (t.method === old.name)
            data.push({
              range: `Transactions!${columnOf("Transactions", "method")}${i + 2}`,
              values: [[name]],
            });
        });
      return writeCells(data);
    },
    async addMethod(d) {
      const name = cleanName(d.name, "支払方法");
      if ((await read("Methods")).some((m) => m.name === name))
        throw new Error("同じ支払方法が既にあります。");
      return addRow("Methods", { name, active: true });
    },
    toggleCategory: ({ id }) => toggle("Categories", id),
    toggleMethod: ({ id }) => toggle("Methods", id),
    toggleRecurring: ({ id }) => toggle("Recurring", id),
    moveCategory: ({ id, offset }) => move("Categories", id, offset),
    moveMethod: ({ id, offset }) => move("Methods", id, offset),
    async saveRecurring(d) {
      if (
        !d.title ||
        !d.category ||
        !validType(d.type) ||
        !(Number.isInteger(d.day) && d.day >= 1 && d.day <= 31)
      )
        throw new Error("定期登録の入力内容を確認してください。");
      checkAmount(d.amount);
      const values = {
        type: d.type,
        category: d.category,
        amount: d.amount,
        day: d.day,
        title: d.title,
      };
      if (!d.id) return addRow("Recurring", { ...values, active: true });
      const { index, item } = await find("Recurring", d.id);
      if (!item) throw new Error("この定期登録は削除されています。");
      return replaceRow("Recurring", index, { ...item, ...values });
    },
    async deleteRecurring({ id }) {
      const { index, item } = await find("Recurring", id);
      if (item) return deleteRow("Recurring", index);
    },
  };
  async function api(action, data) {
    await open();
    return actions[action](data);
  }

  return {
    init,
    connect,
    nextColor: pickColor,
    switchAccount,
    bootstrap,
    load,
    api,
    forget,
    connected: valid,
  };
})();
