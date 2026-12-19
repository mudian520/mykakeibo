// 画面の表示と操作
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const store = window.KakeiboStore;
  const emptyState = () => ({
    email: "",
    transactions: [],
    categories: [],
    recurring: [],
    methods: [],
  });
  let state = emptyState();
  let editReturnPage = "entry",
    toastTimer,
    working = false;

  // ---------- 共通 ----------
  function today() {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }
  const yen = (n) => "¥" + Number(n || 0).toLocaleString("ja-JP");
  const typeLabel = (type) => (type === "income" ? "収入" : "支出");
  const escapeHtml = (s) =>
    String(s ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  // カテゴリの色。色が未設定・不正な場合は灰色にする
  const colorOf = (name, type = "expense") => {
    const color = state.categories.find((c) => c.name === name && c.type === type)?.color;
    return /^#[0-9a-f]{6}$/i.test(color) ? color : "#9aa5a0";
  };
  const emptyText = (text) => `<p class="muted small">${text}</p>`;
  const listHtml = (items, render, empty) =>
    items.length ? items.map(render).join("") : emptyText(empty);
  const byDateDesc = (a, b) =>
    b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt);
  function showToast(message) {
    $("toast").textContent = message;
    $("toast").classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $("toast").classList.remove("show"), 2600);
  }

  // 処理中の二重実行を防ぎ、エラーを画面に表示する
  async function run(task) {
    if (working) return;
    working = true;
    $("busy").classList.remove("hidden");
    try {
      await task();
    } catch (e) {
      $("loginError").textContent = e.message;
      showToast(e.message);
    } finally {
      working = false;
      $("busy").classList.add("hidden");
    }
  }
  // 接続の有効期限が切れていたら、保存の前に知らせて、再接続してから続ける
  async function ensureConnected() {
    if (store.connected()) return true;
    // ブラウザは、ボタンを押した操作の中で開いたGoogleの画面しか許可しない。
    // ダイアログが閉じるのを待つと止められるので、ボタンを押した瞬間に開く
    let connecting = null;
    const connectNow = () => {
      connecting = store.connect();
      connecting.catch(() => {});
    };
    $("confirmOk").addEventListener("click", connectNow, { once: true });
    const ok = await confirmDialog(
      "Googleとの接続の有効期限が切れました。\n再接続してから保存します。",
      "再接続する",
      "primary",
    );
    $("confirmOk").removeEventListener("click", connectNow);
    if (!ok || !connecting) {
      showToast("保存していません。入力内容は残っています。");
      return false;
    }
    try {
      await connecting;
      return true;
    } catch (e) {
      showToast(e.message);
      return false;
    }
  }
  // 保存してから最新のデータを読み直す
  async function mutate(action, data, message, afterSave) {
    if (!(await ensureConnected())) return;
    return run(async () => {
      await store.api(action, data);
      afterSave?.();
      state = await store.load(today());
      renderAll();
      showToast(message);
    });
  }
  // 画面に合わせた確認ダイアログ
  function confirmDialog(message, okLabel = "削除する", okClass = "danger") {
    $("confirmOk").textContent = okLabel;
    $("confirmOk").className = okClass;
    const dialog = $("confirmDialog");
    $("confirmMessage").textContent = message;
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise((resolve) =>
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true }),
    );
  }

  // ---------- 金額の入力（3桁区切り） ----------
  // 小数点より後ろは無視する（円単位）
  const digitsOf = (text) => text.normalize("NFKC").split(".")[0].replace(/\D/g, "");
  const formatAmount = (value) => {
    const digits = digitsOf(String(value)).slice(0, 9);
    return digits ? Number(digits).toLocaleString("ja-JP") : "";
  };
  const amountOf = (id) => Number(digitsOf($(id).value));
  function formatAmountInput(e) {
    const input = e.target;
    if (e.isComposing) return;
    // カーソルより左にある数字の数を保つ
    const before = digitsOf(input.value.slice(0, input.selectionStart)).length;
    input.value = formatAmount(input.value);
    let position = 0;
    for (let count = 0; count < before && position < input.value.length; position++)
      if (/\d/.test(input.value[position])) count++;
    input.setSelectionRange(position, position);
  }

  // ---------- テーマ（ライト／ダーク） ----------
  const THEME_KEY = "kakeiboTheme";
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)");
  function savedTheme() {
    try {
      return localStorage.getItem(THEME_KEY);
    } catch (e) {
      return null;
    }
  }
  // 選んだことがなければ、端末の設定に従う
  function applyTheme() {
    const saved = savedTheme(),
      dark = saved ? saved === "dark" : prefersDark.matches;
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    document.querySelector('meta[name="theme-color"]').content = dark ? "#10231c" : "#176b55";
    $("themeBtn").textContent = dark ? "☀️" : "🌙";
    $("themeBtn").setAttribute(
      "aria-label",
      dark ? "ライトモードに切り替え" : "ダークモードに切り替え",
    );
  }
  function toggleTheme() {
    const dark = document.documentElement.dataset.theme === "dark";
    try {
      localStorage.setItem(THEME_KEY, dark ? "light" : "dark");
    } catch (e) {}
    applyTheme();
  }

  // ---------- ログイン ----------
  function googleReady() {
    const clientId = window.APP_CONFIG.GOOGLE_CLIENT_ID;
    if (!clientId || clientId.startsWith("YOUR_")) {
      $("loginError").textContent = "config.jsにGoogle OAuthクライアントIDを設定してください。";
      return;
    }
    if (!window.google?.accounts?.oauth2) return setTimeout(googleReady, 300);
    store.init(clientId);
    $("loginBtn").disabled = $("switchLoginBtn").disabled = false;
    // 接続の有効期限内なら、ボタンを押さずに開く
    if (store.connected()) login();
  }
  function setLoggedIn(loggedIn) {
    $("loginView").classList.toggle("hidden", loggedIn);
    for (const id of ["appView", "logoutBtn", "switchBtn", "scrollBtns"])
      $(id).classList.toggle("hidden", !loggedIn);
  }
  function login() {
    return run(async () => {
      $("loginError").textContent = "";
      await store.connect();
      state = await store.bootstrap(today());
      $("userEmail").textContent = state.email || "Googleアカウント";
      initializeControls();
      renderAll();
      // 入力中かどうかの比較の基準を、ログイン後の初期状態にそろえる
      resetEntry();
      resetRecurring();
      setLoggedIn(true);
      showToast("ログインしました");
    });
  }
  // 前のアカウントの表示や入力を残さない
  function showLogin() {
    state = emptyState();
    resetEntry();
    resetRecurring();
    resetSearch();
    $("loginError").textContent = "";
    renderAll();
    switchPage("home");
    setLoggedIn(false);
  }
  async function logout() {
    if (!(await confirmDialog("ログアウトしますか？", "ログアウト", "primary"))) return;
    store.forget();
    showLogin();
  }
  // ヘッダーの「切り替え」ボタン用。確認してから、Googleのアカウント選択画面を開く
  async function confirmSwitchAccount() {
    // ブラウザは、ボタンを押した操作の中で開いたGoogleの画面しか許可しないので、
    // 確認ダイアログのOKを押した瞬間に開く
    let switching = null;
    const switchNow = () => {
      switching = store.switchAccount();
      switching.catch(() => {});
    };
    $("confirmOk").addEventListener("click", switchNow, { once: true });
    const ok = await confirmDialog(
      "Googleアカウントを切り替えますか？\n選択画面で別のアカウントを選べます。",
      "切り替える",
      "primary",
    );
    $("confirmOk").removeEventListener("click", switchNow);
    if (!ok || !switching) return;
    await switchAccount(switching);
  }
  async function switchAccount(switching = store.switchAccount()) {
    try {
      await switching;
    } catch (e) {
      $("loginError").textContent = e.message;
      return showToast(e.message);
    }
    showLogin();
    await login();
  }

  // ---------- 入力欄の選択肢 ----------
  // 統計の年の選択肢。明細がある年も含め、選択中の年は保つ
  function fillYears() {
    const select = $("statsYear"),
      thisYear = Number(today().slice(0, 4)),
      years = new Set([
        ...Array.from({ length: 7 }, (_, i) => thisYear - i),
        ...state.transactions.map((t) => Number(t.date.slice(0, 4))),
      ]);
    const keep = select.value || String(thisYear);
    select.innerHTML = [...years]
      .filter(Boolean)
      .sort((a, b) => b - a)
      .map((y) => `<option>${y}</option>`)
      .join("");
    select.value = keep;
  }
  function initializeControls() {
    const month = today().slice(0, 7),
      year = Number(month.slice(0, 4));
    $("homeMonth").value = $("entryListMonth").value = $("statsMonth").value = month;
    shown.recentList = shown.entryList = FIRST_COUNT;
    $("entryDate").value = today();
  }
  // keep には、停止中でも残したい現在の値を指定する
  function fillSelect(id, items, keep = $(id).value) {
    const names = items.filter((x) => x.active).map((x) => x.name);
    if (keep && !names.includes(keep)) names.push(keep);
    $(id).innerHTML = names
      .map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`)
      .join("");
    if (keep) $(id).value = keep;
  }
  const categoriesOf = (type) => state.categories.filter((c) => c.type === type);
  const fillEntryCategories = (keep) =>
    fillSelect("entryCategory", categoriesOf($("entryType").value), keep);
  const fillRecurringCategories = (keep) =>
    fillSelect("recCategory", categoriesOf($("recType").value), keep);

  // ---------- 表示 ----------
  const monthTx = (month) => state.transactions.filter((t) => t.date.startsWith(month));
  const sum = (list, type) =>
    list.filter((t) => t.type === type).reduce((total, t) => total + t.amount, 0);
  function renderTotals(prefix, list) {
    const income = sum(list, "income"),
      expense = sum(list, "expense");
    $(prefix + "Income").textContent = yen(income);
    $(prefix + "Expense").textContent = yen(expense);
    $(prefix + "Balance").textContent = yen(income - expense);
  }
  // 円グラフ（中央をくり抜いたドーナツ型）
  function renderCategoryPie(id, list, empty) {
    const totals = {};
    list
      .filter((t) => t.type === "expense")
      .forEach((t) => (totals[t.category] = (totals[t.category] || 0) + t.amount));
    const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]),
      total = entries.reduce((s, [, v]) => s + v, 0);
    if (!total) return ($(id).innerHTML = emptyText(empty));
    let start = 0;
    const slices = entries.map(([name, value]) => {
      const end = start + (value / total) * 100,
        color = colorOf(name),
        part = `${color} ${start}% ${end}%`;
      start = end;
      return { name, value, color, part, percent: (value / total) * 100 };
    });
    $(id).innerHTML =
      `<div class="pie" style="background:conic-gradient(${slices.map((s) => s.part).join(",")})" role="img" aria-label="カテゴリ別支出の円グラフ"><div class="pie-hole"><span>支出合計</span><b>${yen(total)}</b></div></div>
      <ul class="pie-legend">${slices
        .map(
          (s) =>
            `<li><i style="background:${s.color}"></i><span>${escapeHtml(s.name)}</span><b>${yen(s.value)}</b><em>${s.percent.toFixed(1)}%</em></li>`,
        )
        .join("")}</ul>`;
  }
  function txHtml(t) {
    return `<div class="tx">
    <div class="tx-icon ${escapeHtml(t.type)}">${t.type === "income" ? "＋" : "－"}</div>
    <div class="tx-main"><div class="tx-title">${escapeHtml(t.title || t.category)}</div><div class="tx-meta">${escapeHtml([t.date, t.category, t.method].filter(Boolean).join(" ・ "))}</div></div>
    <div class="tx-amount ${escapeHtml(t.type)}">${t.type === "income" ? "+" : "−"}${yen(t.amount)}</div>
    <div class="tx-actions"><button class="mini" data-edit="${escapeHtml(t.id)}">編集</button><button class="mini" data-delete="${escapeHtml(t.id)}">削除</button></div>
  </div>`;
  }
  const renderTxList = (id, list, empty) => ($(id).innerHTML = listHtml(list, txHtml, empty));
  // ホームの最近の明細と入力画面の明細一覧は、最初は6件。「more」を押すごとに5件ずつ増やす（ボタンには残りの件数を表示）
  const FIRST_COUNT = 6,
    MORE_COUNT = 5,
    shown = { recentList: FIRST_COUNT, entryList: FIRST_COUNT };
  function renderPagedTxList(id, list, empty) {
    renderTxList(id, list.slice(0, shown[id]), empty);
    const rest = list.length - shown[id];
    if (rest > 0)
      $(id).insertAdjacentHTML(
        "beforeend",
        `<button class="secondary more-btn" type="button" data-more="${id}">more（残り${rest}件）</button>`,
      );
  }

  function renderHome() {
    const month = $("homeMonth").value || today().slice(0, 7),
      list = monthTx(month);
    $("monthLabel").textContent = month.replace("-", "年") + "月";
    renderTotals("home", list);
    renderPagedTxList("recentList", [...list].sort(byDateDesc), "この月の明細はありません。");
    renderCategoryPie("categorySummary", list, "支出データはありません。");
  }
  function renderEntryList() {
    renderPagedTxList(
      "entryList",
      monthTx($("entryListMonth").value || today().slice(0, 7)).sort(byDateDesc),
      "明細はありません。",
    );
  }
  // 目盛りは1000円単位。金額が大きいときは、線が5本以内になる間隔に広げる
  function chartStep(max) {
    for (let unit = 1000; ; unit *= 10)
      for (const n of [1, 2, 5]) if (max / (unit * n) <= 5) return unit * n;
  }
  // 収入と支出の棒グラフ。items は { label, title, income, expense } の配列
  function drawChart(id, items) {
    const max = Math.max(1, ...items.flatMap((m) => [m.income, m.expense]));
    const step = chartStep(max),
      top = Math.ceil(max / step) * step;
    const lines = Array.from(
      { length: top / step + 1 },
      (_, i) =>
        `<div class="grid-line" style="bottom:${((i * step) / top) * 100}%"><span>${yen(i * step)}</span></div>`,
    ).join("");
    const bar = (kind, name, label, value) =>
      `<div class="bar ${kind}" title="${name} ${label} ${yen(value)}" style="height:${(value / top) * 100}%"></div>`;
    $(id).innerHTML =
      `<div class="plot">${lines}<div class="bars">${items.map((m) => `<div class="bar-pair">${bar("in", m.title, "収入", m.income)}${bar("out", m.title, "支出", m.expense)}</div>`).join("")}</div></div>
    <div class="bar-labels">${items.map((m) => `<span>${m.label}</span>`).join("")}</div>`;
  }
  function renderChart(year) {
    drawChart(
      "monthlyChart",
      Array.from({ length: 12 }, (_, i) => {
        const list = monthTx(`${year}-${String(i + 1).padStart(2, "0")}`);
        return {
          label: `${i + 1}月`,
          title: `${i + 1}月`,
          income: sum(list, "income"),
          expense: sum(list, "expense"),
        };
      }),
    );
  }
  // 選んだ月の日別の収支（グラフ、概要、明細のある日の一覧）
  function renderDaily() {
    const month = $("statsMonth").value || today().slice(0, 7),
      [y, m] = month.split("-").map(Number),
      lastDay = new Date(y, m, 0).getDate(),
      byDate = new Map();
    monthTx(month).forEach((t) => byDate.set(t.date, [...(byDate.get(t.date) || []), t]));
    const days = Array.from({ length: lastDay }, (_, i) => {
      const day = i + 1,
        list = byDate.get(`${month}-${String(day).padStart(2, "0")}`) || [];
      return {
        day,
        count: list.length,
        // 目盛りの数字は、1日と5日おきだけ表示する
        label: day === 1 || day % 5 === 0 ? String(day) : "",
        title: `${m}月${day}日`,
        weekday: "日月火水木金土"[new Date(y, m - 1, day).getDay()],
        income: sum(list, "income"),
        expense: sum(list, "expense"),
      };
    });
    drawChart("dailyChart", days);
    const spent = days.filter((d) => d.expense > 0),
      total = spent.reduce((s, d) => s + d.expense, 0),
      // 今月は今日までの日数で割る
      elapsed = month === today().slice(0, 7) ? Number(today().slice(8)) : lastDay,
      top = spent.reduce((a, d) => (d.expense > (a?.expense ?? 0) ? d : a), null);
    $("dailySummary").textContent = spent.length
      ? `支出のあった日：${spent.length}日 ／ 1日平均：${yen(Math.round(total / elapsed))} ／ 最大：${m}/${top.day}（${yen(top.expense)}）`
      : "この月の支出はありません。";
    const rows = days.filter((d) => d.count).reverse();
    $("dailyList").innerHTML = rows.length
      ? `<div class="day-row day-head"><span>日付</span><span>収入</span><span>支出</span><span>収支</span></div>` +
        rows
          .map(
            (d) =>
              `<div class="day-row"><span class="day-date">${m}/${d.day}（${d.weekday}）</span><span class="day-in">${yen(d.income)}</span><span class="day-out">${yen(d.expense)}</span><b>${yen(d.income - d.expense)}</b></div>`,
          )
          .join("")
      : emptyText("この月の明細はありません。");
  }
  function renderStats() {
    const year = $("statsYear").value || today().slice(0, 4),
      list = monthTx(year);
    renderTotals("year", list);
    renderChart(year);
    renderDaily();
    renderCategoryPie("yearCategory", list, "データはありません。");
  }
  // 編集・並び替え・停止ボタンが付いた一覧。kind は data 属性の接頭辞
  function orderedRows(items, kind) {
    const arrow = (item, direction, label, disabled) =>
      `<button class="mini" data-${kind}-${direction}="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)}を${label}へ移動" ${disabled ? "disabled" : ""}>${label === "上" ? "↑" : "↓"}</button>`;
    return items
      .map((item, i) => {
        const id = escapeHtml(item.id),
          swatch =
            kind === "cat"
              ? `<i class="swatch" style="background:${colorOf(item.name, item.type)}"></i>`
              : "";
        return `<div class="setting-row"><span class="row-name">${swatch}${escapeHtml(item.name)}</span><div class="row-actions">${arrow(item, "up", "上", i === 0)}${arrow(item, "down", "下", i === items.length - 1)}<button class="mini" data-${kind}-edit="${id}">編集</button><button class="mini${item.active ? " stop" : ""}" data-${kind}-toggle="${id}">${item.active ? "停止" : "再開"}</button></div></div>`;
      })
      .join("");
  }
  function renderSettings() {
    $("categoryList").innerHTML = ["expense", "income"]
      .map(
        (type) =>
          `<h4 class="group-title">${typeLabel(type)}</h4>${orderedRows(categoriesOf(type), "cat")}`,
      )
      .join("");
    $("methodList").innerHTML = orderedRows(state.methods, "method");
    $("recurringList").innerHTML = listHtml(
      state.recurring,
      (r) =>
        `<div class="setting-row${r.active ? "" : " stopped"}"><span>${escapeHtml(r.title)} ・ ${yen(r.amount)} / 毎月${r.day}日${r.active ? "" : "（停止中）"}</span><div class="row-actions"><button class="mini" data-rec-edit="${escapeHtml(r.id)}">編集</button><button class="mini${r.active ? " stop" : ""}" data-rec-toggle="${escapeHtml(r.id)}">${r.active ? "停止" : "再開"}</button><button class="mini" data-rec-delete="${escapeHtml(r.id)}">削除</button></div></div>`,
      "定期登録はありません。",
    );
  }
  function search() {
    const keyword = $("searchText").value.toLowerCase(),
      from = $("searchFrom").value,
      to = $("searchTo").value,
      type = $("searchType").value,
      category = $("searchCategory").value,
      method = $("searchMethod").value;
    if (from && to && from > to) {
      $("searchResults").innerHTML = emptyText("開始日が終了日より後になっています。");
      return;
    }
    const list = state.transactions.filter(
      (t) =>
        (!keyword ||
          [t.title, t.memo, t.category, t.method].join(" ").toLowerCase().includes(keyword)) &&
        (!from || t.date >= from) &&
        (!to || t.date <= to) &&
        (!type || t.type === type) &&
        (!category || t.category === category) &&
        (!method || t.method === method),
    );
    renderTxList("searchResults", list.sort(byDateDesc), "該当する明細はありません。");
  }
  // 条件を初期状態に戻して、結果を消す
  function resetSearch() {
    for (const id of ["searchText", "searchFrom", "searchTo", "searchType"]) $(id).value = "";
    fillSearchOptions("", "");
    $("searchResults").innerHTML = "";
  }
  // 検索のカテゴリ・支払方法の選択肢。停止中のものも、過去の明細を探せるよう含める
  function fillSearchOptions(
    category = $("searchCategory").value,
    method = $("searchMethod").value,
  ) {
    const options = (names, keep) => {
      const list = [...new Set(names)];
      if (keep && !list.includes(keep)) list.push(keep);
      return (
        '<option value="">すべて</option>' +
        list.map((n) => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join("")
      );
    };
    $("searchCategory").innerHTML = options(
      state.categories.map((c) => c.name),
      category,
    );
    $("searchMethod").innerHTML = options(
      state.methods.map((m) => m.name),
      method,
    );
    $("searchCategory").value = category;
    $("searchMethod").value = method;
  }
  function renderAll() {
    fillSearchOptions();
    fillEntryCategories();
    fillRecurringCategories();
    fillSelect("entryMethod", state.methods);
    fillYears();
    renderHome();
    renderEntryList();
    renderStats();
    renderSettings();
    if ($("searchResults").innerHTML) search();
  }
  // ---------- 右下の上下ボタン ----------
  function updateScrollButtons() {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    // 画面がスクロールしないときは、ボタンを透明にして操作もできないようにする
    $("scrollBtns").classList.toggle("idle", max <= 8);
    $("scrollTop").disabled = window.scrollY <= 8;
    $("scrollBottom").disabled = window.scrollY >= max - 8;
  }
  // 2.5秒触っていない間は薄く（透明度70%）して、触る・スクロールすると元に戻す。
  // 薄い状態から最初に触ったときは、ボタンが先に反応しないよう、少しの間だけ操作を通さない
  // （ほかのボタンを押そうとした指が、フローティングボタンに当たらないようにする）
  const DIM_AFTER_MS = 2500,
    ARM_AFTER_MS = 400;
  let dimTimer, armTimer;
  function wakeScrollButtons(event) {
    const el = $("scrollBtns"),
      gesture = event && ["pointerdown", "touchstart", "scroll", "wheel"].includes(event.type);
    if (el.classList.contains("dim") && gesture) el.classList.add("shield");
    // 触っている間は、操作を通さない時間を延ばす
    if (el.classList.contains("shield")) {
      clearTimeout(armTimer);
      armTimer = setTimeout(() => el.classList.remove("shield"), ARM_AFTER_MS);
    }
    el.classList.remove("dim");
    clearTimeout(dimTimer);
    dimTimer = setTimeout(() => el.classList.add("dim"), DIM_AFTER_MS);
  }
  function scrollToEdge(toBottom) {
    window.scrollTo({
      top: toBottom ? document.documentElement.scrollHeight : 0,
      behavior: "smooth",
    });
  }
  // 画面を左右にスワイプして、隣のタブに切り替える（左へ→次のタブ、右へ→前のタブ）
  const SWIPE_MIN_X = 70,
    SWIPE_MAX_MS = 700;
  function setupSwipeTabs() {
    let start = null;
    // スライダー・横スクロールできる場所・ダイアログ内では切り替えない（入力欄の上では切り替える）
    const blocked = (el) => {
      if (!el.closest) return true;
      if (el.closest("input[type=range], dialog, .scroll-btns")) return true;
      for (let n = el; n && n !== document.body; n = n.parentElement)
        if (
          n.scrollWidth > n.clientWidth + 1 &&
          /(auto|scroll)/.test(getComputedStyle(n).overflowX)
        )
          return true;
      return false;
    };
    document.addEventListener(
      "touchstart",
      (e) => {
        const t = e.touches[0];
        start =
          e.touches.length === 1 && !blocked(e.target)
            ? { x: t.clientX, y: t.clientY, time: Date.now() }
            : null;
      },
      { passive: true },
    );
    document.addEventListener(
      "touchend",
      (e) => {
        if (!start) return;
        const t = e.changedTouches[0],
          dx = t.clientX - start.x,
          dy = t.clientY - start.y,
          fast = Date.now() - start.time <= SWIPE_MAX_MS;
        start = null;
        if (!fast || Math.abs(dx) < SWIPE_MIN_X || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        if (document.querySelector("dialog[open]")) return;
        const tabs = [...document.querySelectorAll(".tab")],
          i = tabs.findIndex((x) => x.classList.contains("active")),
          next = tabs[i + (dx < 0 ? 1 : -1)];
        if (next && next.offsetParent) {
          openTab(next.dataset.page).then(() => {
            if (!next.classList.contains("active")) return;
            window.scrollTo(0, 0);
          });
        }
      },
      { passive: true },
    );
  }

  function switchPage(page) {
    // ホームを開き直したときは、最近の明細を最初の件数に戻す
    // （ホームを表示中にホームのタブを押した場合も含む）
    if (page === "home") {
      shown.recentList = FIRST_COUNT;
      renderHome();
    }
    document
      .querySelectorAll(".page")
      .forEach((x) => x.classList.toggle("hidden", x.id !== "page-" + page));
    document
      .querySelectorAll(".tab")
      .forEach((x) => x.classList.toggle("active", x.dataset.page === page));
  }

  // タブで画面を切り替える。ほかのタブから入力画面に来たときは初期状態にする
  async function openTab(page) {
    const current = document.querySelector(".tab.active").dataset.page;
    const unsaved =
      (current === "entry" && entryChanged()) || (current === "settings" && recurringChanged());
    if (
      page !== current &&
      unsaved &&
      !(await confirmDialog(
        "入力中の内容があります。\n保存せずに画面を移動しますか？",
        "移動する",
        "primary",
      ))
    )
      return;
    // 設定画面から離れるときは、定期登録フォームの入力を消す
    if (current === "settings" && page !== current) resetRecurring();
    if (page === "entry" && $("page-entry").classList.contains("hidden")) {
      resetEntry();
      $("entryListMonth").value = today().slice(0, 7);
      shown.entryList = FIRST_COUNT;
      renderEntryList();
    }
    switchPage(page);
  }

  // ---------- 明細 ----------
  // 新規登録と編集で、見出しとボタンの表示を切り替える
  function setEntryMode(editing) {
    $("entryHeading").textContent = editing ? "明細を編集" : "収入・支出を登録";
    $("entrySubmit").textContent = editing ? "変更を保存" : "保存する";
    $("cancelEdit").textContent = editing ? "編集をキャンセル" : "入力をクリア";
  }
  // 編集をやめた場合は、編集を始めた画面に戻る
  function cancelEntry() {
    const editing = Boolean($("entryId").value);
    resetEntry();
    if (editing) switchPage(editReturnPage);
  }
  // 入力欄の内容。開いたときの内容と比べて、入力中かどうかを調べる
  const entryValues = () =>
    [
      "entryId",
      "entryDate",
      "entryType",
      "entryCategory",
      "entryAmount",
      "entryTitle",
      "entryMethod",
      "entryMemo",
    ]
      .map((id) => $(id).value)
      .join("\u0001");
  let entryBaseline = "";
  const entryChanged = () => entryValues() !== entryBaseline;
  function resetEntry() {
    setEntryMode(false);
    $("entryForm").reset();
    $("entryId").value = $("entryMessage").textContent = "";
    $("entryDate").value = today();
    fillEntryCategories("");
    fillSelect("entryMethod", state.methods, "");
    entryBaseline = entryValues();
  }
  function editTx(id) {
    const t = state.transactions.find((x) => x.id === id);
    if (!t) return;
    editReturnPage = document.querySelector(".tab.active").dataset.page;
    switchPage("entry");
    setEntryMode(true);
    $("entryMessage").textContent = "";
    $("entryId").value = t.id;
    $("entryDate").value = t.date;
    $("entryType").value = t.type;
    fillEntryCategories(t.category);
    // 定期登録の明細は支払方法が空なので、空の選択肢を用意する
    fillSelect("entryMethod", state.methods, t.method);
    if (!t.method) {
      $("entryMethod").add(new Option("未設定", ""), 0);
      $("entryMethod").value = "";
    }
    $("entryAmount").value = formatAmount(t.amount);
    $("entryTitle").value = t.title;
    $("entryMemo").value = t.memo;
    entryBaseline = entryValues();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function saveEntry(e) {
    e.preventDefault();
    const data = {
      id: $("entryId").value,
      date: $("entryDate").value,
      type: $("entryType").value,
      category: $("entryCategory").value,
      amount: amountOf("entryAmount"),
      title: $("entryTitle").value,
      method: $("entryMethod").value,
      memo: $("entryMemo").value,
    };
    if (!data.category) return showToast("カテゴリを選択してください");
    if (!data.amount) return showToast("金額を入力してください");
    const summary = [
      data.id ? "この内容で変更を保存しますか？" : "この内容で保存しますか？",
      "",
      `日付：${data.date}`,
      `区分：${typeLabel(data.type)}`,
      `カテゴリ：${data.category}`,
      `金額：${yen(data.amount)}`,
      `内容：${data.title || "（なし）"}`,
    ].join("\n");
    if (!(await confirmDialog(summary, "保存する", "primary"))) return;
    mutate("saveTransaction", data, "保存しました", () => {
      resetEntry();
      // 登録した明細が一覧に出るよう、その月を表示する
      $("entryListMonth").value = data.date.slice(0, 7);
      shown.entryList = FIRST_COUNT;
      if (data.id) switchPage(editReturnPage);
      else $("entryMessage").textContent = "保存しました。";
    });
  }

  // ---------- 定期登録 ----------
  function setRecurringMode(id) {
    $("recId").value = id;
    $("recSubmit").textContent = id ? "変更を保存" : "定期登録を追加";
    $("recCancel").textContent = id ? "編集をキャンセル" : "クリア";
  }
  // 定期登録フォームの内容。開いたときの内容と比べて、入力中かどうかを調べる
  const recurringValues = () =>
    ["recId", "recType", "recCategory", "recAmount", "recDay", "recTitle"]
      .map((id) => $(id).value)
      .join("\u0001");
  let recurringBaseline = "";
  const recurringChanged = () => recurringValues() !== recurringBaseline;
  function resetRecurring() {
    $("recurringForm").reset();
    setRecurringMode("");
    fillRecurringCategories("");
    recurringBaseline = recurringValues();
  }
  function editRecurring(id) {
    const r = state.recurring.find((x) => x.id === id);
    if (!r) return;
    setRecurringMode(r.id);
    $("recType").value = r.type;
    fillRecurringCategories(r.category);
    $("recAmount").value = formatAmount(r.amount);
    $("recDay").value = r.day;
    $("recTitle").value = r.title;
    recurringBaseline = recurringValues();
    $("recurringForm").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  async function saveRecurring(e) {
    e.preventDefault();
    const id = $("recId").value;
    const data = {
      id,
      type: $("recType").value,
      category: $("recCategory").value,
      amount: amountOf("recAmount"),
      day: Number($("recDay").value),
      title: $("recTitle").value.trim(),
    };
    if (!data.amount) return showToast("金額を入力してください");
    const summary = [
      id ? "この内容で定期登録を変更しますか？" : "この内容で定期登録を追加しますか？",
      "",
      `区分：${typeLabel(data.type)}`,
      `カテゴリ：${data.category}`,
      `金額：${yen(data.amount)}`,
      `毎月の日付：${data.day}日`,
      `内容：${data.title}`,
    ].join("\n");
    if (!(await confirmDialog(summary, "保存する", "primary"))) return;
    mutate(
      "saveRecurring",
      data,
      id ? "定期登録を変更しました" : "定期登録を追加しました",
      resetRecurring,
    );
  }

  // ---------- 設定・CSV ----------
  // 名前（と色）を入力するダイアログ。color を渡すと、RGBの色選択が出る
  const rgbIds = ["editR", "editG", "editB"];
  const hexOf = () =>
    "#" + rgbIds.map((id) => Number($(id).value).toString(16).padStart(2, "0")).join("");
  function showRgb() {
    rgbIds.forEach((id) => ($(id + "v").textContent = $(id).value));
    $("editPreview").style.background = hexOf();
    $("editHex").textContent = hexOf().toUpperCase();
  }
  function setRgb(color) {
    const n = parseInt(color.slice(1), 16);
    [(n >> 16) & 255, (n >> 8) & 255, n & 255].forEach((v, i) => ($(rgbIds[i]).value = v));
    showRgb();
  }
  function editDialog({ title, name = "", withType = false, color = null }) {
    const dialog = $("editDialog");
    $("editTitle").textContent = title;
    $("editName").value = name;
    $("editType").value = "expense";
    $("editTypeRow").classList.toggle("hidden", !withType);
    $("editColorRow").classList.toggle("hidden", color === null);
    if (color !== null) setRgb(color);
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise((resolve) =>
      dialog.addEventListener(
        "close",
        () =>
          resolve(
            dialog.returnValue === "ok"
              ? {
                  name: $("editName").value.trim(),
                  type: $("editType").value,
                  color: color === null ? "" : hexOf(),
                }
              : null,
          ),
        { once: true },
      ),
    );
  }
  async function addCategory() {
    const r = await editDialog({
      title: "カテゴリを追加",
      withType: true,
      color: store.nextColor(state.categories),
    });
    if (r) mutate("addCategory", r, "カテゴリを追加しました");
  }
  async function addMethod() {
    const r = await editDialog({ title: "支払方法を追加" });
    if (r) mutate("addMethod", { name: r.name }, "支払方法を追加しました");
  }
  // 名前を変えるときは、過去の明細などもまとめて変わることを確認する
  async function renameConfirmed(label, oldName, newName, transactions, recurring) {
    const message = [
      `${label}「${oldName}」を「${newName}」に変更します。`,
      `過去の明細${transactions}件${recurring === null ? "" : `、定期登録${recurring}件`}の名前も一緒に変わります。`,
    ].join("\n");
    return confirmDialog(message, "変更する", "primary");
  }
  async function editCategory(id) {
    const c = state.categories.find((x) => x.id === id);
    if (!c) return;
    const before = colorOf(c.name, c.type),
      r = await editDialog({ title: "カテゴリを編集", name: c.name, color: before });
    if (!r || (r.name === c.name && r.color === before)) return;
    if (r.name !== c.name) {
      const same = (x) => x.type === c.type && x.category === c.name;
      if (
        !(await renameConfirmed(
          "カテゴリ",
          c.name,
          r.name,
          state.transactions.filter(same).length,
          state.recurring.filter(same).length,
        ))
      )
        return;
    }
    mutate("editCategory", { id, name: r.name, color: r.color }, "変更しました");
  }
  async function editMethod(id) {
    const m = state.methods.find((x) => x.id === id);
    if (!m) return;
    const r = await editDialog({ title: "支払方法を編集", name: m.name });
    if (!r || r.name === m.name) return;
    const count = state.transactions.filter((t) => t.method === m.name).length;
    if (!(await renameConfirmed("支払方法", m.name, r.name, count, null))) return;
    mutate("editMethod", { id, name: r.name }, "変更しました");
  }
  async function confirmDelete(message, action, id) {
    if (!(await confirmDialog(message))) return;
    mutate(action, { id }, "削除しました", () => {
      if (action === "deleteRecurring" && $("recId").value === id) resetRecurring();
      if (action === "deleteTransaction" && $("entryId").value === id) resetEntry();
    });
  }
  // 停止するときだけ確認する（再開はそのまま実行）
  async function toggleItem(action, items, id, label) {
    const item = items.find((x) => x.id === id);
    if (!item) return;
    const message = `${label}「${item.name ?? item.title}」を停止しますか？`;
    if (item.active && !(await confirmDialog(message, "停止する", "warning"))) return;
    mutate(action, { id }, "変更しました");
  }
  function exportCsv() {
    // 表計算ソフトで数式として実行されないようにする
    const cell = (v) =>
      `"${String(v ?? "")
        .replace(/^[=+\-@\t\r]/, "'$&")
        .replace(/"/g, '""')}"`;
    const rows = [
      ["日付", "区分", "カテゴリ", "金額", "内容", "支払方法", "メモ"],
      ...state.transactions.map((t) => [
        t.date,
        typeLabel(t.type),
        t.category,
        t.amount,
        t.title,
        t.method,
        t.memo,
      ]),
    ];
    const url = URL.createObjectURL(
      new Blob(["\uFEFF" + rows.map((r) => r.map(cell).join(",")).join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
    );
    Object.assign(document.createElement("a"), { href: url, download: "kakeibo.csv" }).click();
    URL.revokeObjectURL(url);
  }

  // ---------- イベント ----------
  const listActions = {
    more: (id) => {
      shown[id] += MORE_COUNT;
      id === "recentList" ? renderHome() : renderEntryList();
    },
    edit: editTx,
    delete: (id) => confirmDelete("この明細を削除しますか？", "deleteTransaction", id),
    catEdit: editCategory,
    methodEdit: editMethod,
    catToggle: (id) => toggleItem("toggleCategory", state.categories, id, "カテゴリ"),
    catUp: (id) => mutate("moveCategory", { id, offset: -1 }, "並び順を変更しました"),
    catDown: (id) => mutate("moveCategory", { id, offset: 1 }, "並び順を変更しました"),
    methodUp: (id) => mutate("moveMethod", { id, offset: -1 }, "並び順を変更しました"),
    methodDown: (id) => mutate("moveMethod", { id, offset: 1 }, "並び順を変更しました"),
    methodToggle: (id) => toggleItem("toggleMethod", state.methods, id, "支払方法"),
    recEdit: editRecurring,
    recToggle: (id) => toggleItem("toggleRecurring", state.recurring, id, "定期登録"),
    recDelete: (id) => confirmDelete("定期登録を削除しますか？", "deleteRecurring", id),
  };
  document.addEventListener("DOMContentLoaded", () => {
    const on = (id, event, handler) => $(id).addEventListener(event, handler);
    on("loginBtn", "click", login);
    on("switchBtn", "click", confirmSwitchAccount);
    on("switchLoginBtn", "click", () => switchAccount());
    on("logoutBtn", "click", logout);
    on("entryForm", "submit", saveEntry);
    on("cancelEdit", "click", cancelEntry);
    on("entryType", "change", () => fillEntryCategories(""));
    on("recType", "change", () => fillRecurringCategories(""));
    on("recurringForm", "submit", saveRecurring);
    on("recCancel", "click", resetRecurring);
    on("homeMonth", "change", () => {
      shown.recentList = FIRST_COUNT;
      renderHome();
    });
    on("entryListMonth", "change", () => {
      shown.entryList = FIRST_COUNT;
      renderEntryList();
    });
    on("statsYear", "change", renderStats);
    on("statsMonth", "change", renderDaily);
    on("searchBtn", "click", search);
    on("searchClear", "click", resetSearch);
    on("addCategory", "click", addCategory);
    on("addMethod", "click", addMethod);
    on("exportAll", "click", exportCsv);
    // アプリに戻ってきたとき（別アプリから戻る、画面を開き直すなど）も最初の件数に戻す
    const resetShown = () => {
      if (document.visibilityState === "hidden") return;
      shown.recentList = shown.entryList = FIRST_COUNT;
      renderHome();
      renderEntryList();
    };
    document.addEventListener("visibilitychange", resetShown);
    window.addEventListener("pageshow", (e) => e.persisted && resetShown());
    on("scrollTop", "click", () => scrollToEdge(false));
    on("scrollBottom", "click", () => scrollToEdge(true));
    window.addEventListener("scroll", updateScrollButtons, { passive: true });
    window.addEventListener("resize", updateScrollButtons);
    for (const event of [
      "pointerdown",
      "pointerup",
      "touchstart",
      "touchend",
      "scroll",
      "wheel",
      "keydown",
      "mousemove",
    ])
      window.addEventListener(event, wakeScrollButtons, { passive: true });
    wakeScrollButtons();
    // 画面の切り替えや一覧の増減で高さが変わったときも、ボタンの状態を更新する
    new ResizeObserver(updateScrollButtons).observe(document.body);
    rgbIds.forEach((id) => on(id, "input", showRgb));
    on("themeBtn", "click", toggleTheme);
    prefersDark.addEventListener("change", applyTheme);
    applyTheme();
    for (const id of ["entryAmount", "recAmount"]) {
      on(id, "input", formatAmountInput);
      on(id, "compositionend", formatAmountInput);
    }
    document
      .querySelectorAll(".tab")
      .forEach((b) => b.addEventListener("click", () => openTab(b.dataset.page)));
    setupSwipeTabs();
    document.body.addEventListener("click", (e) => {
      const button = e.target.closest("button");
      if (!button) return;
      for (const [key, action] of Object.entries(listActions))
        if (key in button.dataset) action(button.dataset[key]);
    });
    googleReady();
  });
})();
