'use strict';

const DB_NAME = 'treasure-ledger-local';
const DB_VERSION = 1;
const DEFAULT_GOAL = 100000;
const INCOME_CATEGORIES = ['薪資', '獎金', '投資', '兼職', '退款', '其他'];
const EXPENSE_CATEGORIES = ['飲食', '交通', '居住', '購物', '娛樂', '醫療', '學習', '旅遊', '其他'];
const PALETTE = ['#6f9f7d', '#e5a174', '#d6b85f', '#7893ad', '#b28aaf', '#82aaa6', '#d18b80', '#9b9b72', '#a5a9b8', '#c29b70'];
const $ = (id) => document.getElementById(id);
const money = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });
const moneyText = (value) => `NT$${money.format(Math.round(Number(value) || 0))}`;
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const monthISO = (date = new Date()) => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;
const monthTitle = (month) => { const [y,m] = month.split('-').map(Number); return `${y} 年 ${m} 月`; };
const escapeHTML = (value) => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const uid = () => (crypto?.randomUUID ? crypto.randomUUID() : `tx-${Date.now()}-${Math.random().toString(16).slice(2)}`);

let db = null;
let useLocalFallback = false;
let transactions = [];
let settings = { goal: DEFAULT_GOAL, incomeCategories: [...INCOME_CATEGORIES], expenseCategories: [...EXPENSE_CATEGORIES] };
let currentType = 'income';
let editingId = null;
let toastTimer = null;
let activeRecognition = null;

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('IndexedDB unavailable'));
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('transactions')) database.createObjectStore('transactions', { keyPath: 'id' });
      if (!database.objectStoreNames.contains('settings')) database.createObjectStore('settings', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Database open failed'));
  });
}
function dbRequest(store, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || tx.error);
  });
}
function readFallback() {
  try {
    transactions = JSON.parse(localStorage.getItem('treasure-ledger-transactions') || '[]');
    settings = normalizeSettings(JSON.parse(localStorage.getItem('treasure-ledger-settings') || '{}'));
  } catch { transactions = []; settings = normalizeSettings({}); }
}
async function loadData() {
  try {
    db = await openDatabase();
    transactions = await dbRequest('transactions', 'readonly', store => store.getAll()) || [];
    const saved = await dbRequest('settings', 'readonly', store => store.get('app'));
    settings = normalizeSettings(saved?.value || {});
  } catch (error) {
    useLocalFallback = true;
    readFallback();
    console.warn('Using localStorage fallback:', error);
  }
  transactions = transactions.map(normalizeTransaction).filter(Boolean);
  settings = normalizeSettings(settings);
}
function normalizeTransaction(raw) {
  if (!raw || !['income','expense'].includes(raw.type)) return null;
  const date = String(raw.date || '');
  const amount = Number(raw.amount);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(amount) || amount <= 0) return null;
  return { id: String(raw.id || uid()), type: raw.type, date, item: String(raw.item || '未命名項目').slice(0,60), category: String(raw.category || '其他').slice(0,30), amount, createdAt: raw.createdAt || new Date().toISOString() };
}
function validPositiveNumber(value, fallback) { const n = Number(value); return Number.isFinite(n) && n > 0 ? n : fallback; }
function normalizeSettings(raw = {}) {
  const incomeCategories = Array.isArray(raw.incomeCategories) ? raw.incomeCategories.map(x => String(x).trim()).filter(Boolean) : [...INCOME_CATEGORIES];
  const expenseCategories = Array.isArray(raw.expenseCategories) ? raw.expenseCategories.map(x => String(x).trim()).filter(Boolean) : [...EXPENSE_CATEGORIES];
  return { goal: validPositiveNumber(raw.goal, DEFAULT_GOAL), incomeCategories: [...new Set(incomeCategories)], expenseCategories: [...new Set(expenseCategories)] };
}
async function persistTransaction(record) {
  if (useLocalFallback) {
    localStorage.setItem('treasure-ledger-transactions', JSON.stringify(transactions));
    return;
  }
  await dbRequest('transactions', 'readwrite', store => store.put(record));
}
async function deletePersistedTransaction(id) {
  if (useLocalFallback) localStorage.setItem('treasure-ledger-transactions', JSON.stringify(transactions));
  else await dbRequest('transactions', 'readwrite', store => store.delete(id));
}
async function persistSettings() {
  if (useLocalFallback) localStorage.setItem('treasure-ledger-settings', JSON.stringify(settings));
  else await dbRequest('settings', 'readwrite', store => store.put({ key: 'app', value: settings }));
}
async function replaceAllData(nextTransactions, nextSettings) {
  const clean = nextTransactions.map(normalizeTransaction).filter(Boolean);
  const next = normalizeSettings(nextSettings || settings);
  if (useLocalFallback) {
    transactions = clean; settings = next;
    localStorage.setItem('treasure-ledger-transactions', JSON.stringify(transactions));
    localStorage.setItem('treasure-ledger-settings', JSON.stringify(settings));
    return;
  }
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['transactions','settings'], 'readwrite');
    const store = tx.objectStore('transactions');
    store.clear(); clean.forEach(item => store.put(item));
    tx.objectStore('settings').put({ key: 'app', value: next });
    tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error || new Error('匯入失敗'));
  });
  transactions = clean; settings = next;
}
function showToast(message) {
  const el = $('toast'); el.textContent = message; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}
function inMonth(record, month) { return record.date.startsWith(month); }
function sum(items, type) { return items.filter(x => !type || x.type === type).reduce((total, x) => total + x.amount, 0); }
function count(items, type) { return items.filter(x => !type || x.type === type).length; }
function accumulatedSavings(until = todayISO()) { return transactions.filter(x => x.date <= until).reduce((total, x) => total + (x.type === 'income' ? x.amount : -x.amount), 0); }
function monthTransactions(month) { return transactions.filter(x => inMonth(x, month)); }
function renderAll() {
  renderHeader(); renderOverview(); renderFilterOptions(); renderLedger(); renderAnalysis(); renderGoalPage(); renderSettings(); renderDataSummary();
}
function renderHeader() {
  const now = new Date();
  $('today-label').textContent = `${now.getFullYear()}.${String(now.getMonth()+1).padStart(2,'0')}.${String(now.getDate()).padStart(2,'0')}`;
  $('month-label').textContent = monthTitle(monthISO(now));
}
function renderOverview() {
  const month = monthISO(); const items = monthTransactions(month);
  const income = sum(items, 'income'); const expense = sum(items, 'expense'); const balance = income - expense;
  $('month-income').textContent = moneyText(income); $('month-expense').textContent = moneyText(expense); $('month-balance').textContent = moneyText(balance);
  $('income-count').textContent = count(items, 'income'); $('expense-count').textContent = count(items, 'expense');
  $('balance-hint').textContent = balance >= 0 ? '本月有盈餘，繼續保持！' : '本月支出高於收入，留意預算。';
  const savings = accumulatedSavings(); const goal = settings.goal; const exactPercent = goal > 0 ? (savings / goal) * 100 : 0; const visualPercent = Math.max(0, Math.min(100, exactPercent));
  $('savings-total').textContent = moneyText(savings); $('goal-total').textContent = moneyText(goal); $('goal-percent').textContent = `${Math.max(0, exactPercent).toFixed(1).replace(/\.0$/,'')}%`;
  $('goal-progress-fill').style.width = `${visualPercent}%`; $('goal-progress').setAttribute('aria-valuenow', String(Math.round(visualPercent)));
  const left = Math.max(0, goal - savings);
  $('goal-left').textContent = savings >= goal ? '已超越目標，恭喜完成任務！' : `距離目標還有 ${moneyText(left)}`;
  $('goal-status').innerHTML = savings >= goal ? '任務已完成 <b>✦</b>' : '任務進行中 <b>✦</b>';
  const latest = [...transactions].sort((a,b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,5);
  $('recent-list').innerHTML = latest.length ? latest.map(recentItemHTML).join('') : '<div class="empty-state compact"><span>🗺️</span><strong>旅程準備好了</strong><p>新增第一筆紀錄，開始累積你的財寶。</p></div>';
}
function renderGoalPage() {
  const saved = accumulatedSavings(); const goal = settings.goal; const exactPercent = goal > 0 ? (saved / goal) * 100 : 0; const visualPercent = Math.max(0, Math.min(100, exactPercent));
  $('goal-page-percent').textContent = `${Math.max(0, exactPercent).toFixed(1).replace(/\.0$/,'')}%`;
  $('goal-page-progress-fill').style.width = `${visualPercent}%`; $('goal-page-progress').setAttribute('aria-valuenow', String(Math.round(visualPercent)));
  $('goal-page-saved').textContent = moneyText(saved); $('goal-page-target').textContent = moneyText(goal);
  $('goal-page-left').textContent = saved >= goal ? '已達成' : moneyText(Math.max(0, goal - saved));
  const milestones = [25, 50, 75, 100];
  $('milestone-grid').innerHTML = milestones.map((threshold, index) => {
    const unlocked = exactPercent >= threshold;
    const labels = ['踏出第一步', '穩定累積', '接近寶藏', '目標達成'];
    const icons = ['🌱', '🧭', '🏆', '💎'];
    return `<div class="milestone-card ${unlocked ? 'unlocked' : ''}"><span class="milestone-icon">${unlocked ? icons[index] : '🔒'}</span><div><strong>${threshold}% · ${labels[index]}</strong><small>${unlocked ? '已解鎖成就' : `達成 ${threshold}% 即可解鎖`}</small></div><b>${unlocked ? '✓' : `${threshold}%`}</b></div>`;
  }).join('');
}
function renderDataSummary() { $('data-record-count').textContent = `目前共有 ${transactions.length} 筆記帳紀錄。`; }
function renderSettings() {
  const renderList = (type, targetId) => {
    const key = type === 'income' ? 'incomeCategories' : 'expenseCategories';
    const list = settings[key] || [];
    $(targetId).innerHTML = list.map(name => {
      const count = transactions.filter(record => record.type === type && record.category === name).length;
      return `<span class="category-chip"><span class="category-chip-name">${escapeHTML(name)}</span>${count ? `<small>${count} 筆</small>` : ''}<button type="button" data-edit-category="${escapeHTML(name)}" data-category-type="${type}" aria-label="修改${escapeHTML(name)}類別">✎</button><button type="button" data-remove-category="${escapeHTML(name)}" data-category-type="${type}" aria-label="刪除${escapeHTML(name)}類別">×</button></span>`;
    }).join('') || '<span class="muted small-label">尚無類別</span>';
  };
  renderList('income', 'income-category-list'); renderList('expense', 'expense-category-list');
}
async function addCategory() {
  const type = $('category-kind').value; const name = $('category-new').value.trim();
  if (!name) { showToast('請先輸入類別名稱'); $('category-new').focus(); return; }
  const key = type === 'income' ? 'incomeCategories' : 'expenseCategories';
  if (settings[key].some(x => x.toLocaleLowerCase() === name.toLocaleLowerCase())) { showToast('這個類別已經存在'); return; }
  if (name.length > 20) { showToast('類別名稱最多 20 個字'); return; }
  settings[key].push(name);
  try { await persistSettings(); $('category-new').value = ''; renderSettings(); renderFilterOptions(); showToast('類別已新增'); }
  catch (error) { console.error(error); settings[key].pop(); showToast('儲存失敗，請再試一次'); }
}
async function renameCategory(type, oldName) {
  const key = type === 'income' ? 'incomeCategories' : 'expenseCategories';
  const newName = prompt(`請輸入「${oldName}」的新名稱：`, oldName);
  if (newName === null) return;
  const clean = newName.trim();
  if (!clean) { showToast('類別名稱不可空白'); return; }
  if (clean.length > 20) { showToast('類別名稱最多 20 個字'); return; }
  if (clean.toLocaleLowerCase() !== oldName.toLocaleLowerCase() && settings[key].some(x => x.toLocaleLowerCase() === clean.toLocaleLowerCase())) { showToast('這個類別名稱已經存在'); return; }
  if (clean === oldName) return;
  const previousSettings = settings;
  const nextSettings = { ...settings, [key]: settings[key].map(x => x === oldName ? clean : x) };
  const nextTransactions = transactions.map(record => record.type === type && record.category === oldName ? { ...record, category: clean } : record);
  try {
    if (nextTransactions.some((record, i) => record.category !== transactions[i]?.category)) await replaceAllData(nextTransactions, nextSettings);
    else { settings = nextSettings; await persistSettings(); }
    renderAll(); showToast('類別名稱與相關紀錄已更新');
  } catch (error) { console.error(error); settings = previousSettings; showToast('修改失敗，請再試一次'); }
}
async function removeCategory(type, name) {
  const key = type === 'income' ? 'incomeCategories' : 'expenseCategories';
  if (name === '其他') { showToast('「其他」是預設分類，無法刪除'); return; }
  const inUse = transactions.filter(record => record.type === type && record.category === name).length;
  const message = inUse ? `「${name}」目前有 ${inUse} 筆舊紀錄。刪除後，舊紀錄仍會保留原本分類名稱，但新增記帳時不再提供此類別。確定刪除嗎？` : `確定刪除「${name}」類別嗎？`;
  if (!confirm(message)) return;
  const previousSettings = settings;
  settings = { ...settings, [key]: settings[key].filter(x => x !== name) };
  try { await persistSettings(); renderAll(); showToast('類別已刪除；既有紀錄保留原分類'); }
  catch (error) { console.error(error); settings = previousSettings; renderSettings(); showToast('刪除失敗，請再試一次'); }
}
function recentItemHTML(record) {
  const sign = record.type === 'income' ? '+' : '−';
  return `<div class="recent-item"><span class="record-icon ${record.type}">${record.type === 'income' ? '↗' : '↘'}</span><div class="record-main"><strong>${escapeHTML(record.item)}</strong><small>${escapeHTML(record.category)} · ${escapeHTML(record.date)}</small></div><span class="record-amount ${record.type}">${sign}${moneyText(record.amount)}</span></div>`;
}
function renderFilterOptions() {
  const selected = $('category-filter').value;
  const categories = [...new Set(transactions.map(x => x.category))].sort((a,b) => a.localeCompare(b,'zh-Hant'));
  $('category-filter').innerHTML = '<option value="">所有類別</option>' + categories.map(c => `<option value="${escapeHTML(c)}">${escapeHTML(c)}</option>`).join('');
  if (categories.includes(selected)) $('category-filter').value = selected;
  const month = $('analysis-month'); if (!month.value) month.value = monthISO();
}
function filteredTransactions() {
  const keyword = $('search-input').value.trim().toLocaleLowerCase();
  const category = $('category-filter').value; const from = $('date-from').value; const to = $('date-to').value;
  return [...transactions].filter(record => {
    const matchesText = !keyword || `${record.item} ${record.category} ${record.date} ${record.type}`.toLocaleLowerCase().includes(keyword);
    return matchesText && (!category || record.category === category) && (!from || record.date >= from) && (!to || record.date <= to);
  }).sort((a,b) => b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt)));
}
function renderLedger() {
  const items = filteredTransactions(); $('record-count').textContent = `顯示 ${items.length} 筆／共 ${transactions.length} 筆紀錄`;
  if (!items.length) {
    $('ledger-list').innerHTML = transactions.length ? '<div class="empty-state"><span>🔎</span><strong>找不到符合條件的紀錄</strong><p>試試其他關鍵字或調整篩選日期。</p></div>' : '<div class="empty-state"><span>📜</span><strong>這本旅誌還是空白的</strong><p>新增第一筆收支，開始你的記帳旅程。</p><button class="button button-primary" id="empty-add" type="button">＋ 新增第一筆</button></div>';
    const emptyAdd = $('empty-add'); if (emptyAdd) emptyAdd.addEventListener('click', () => openTransactionDialog());
    return;
  }
  const groups = new Map(); items.forEach(item => { if (!groups.has(item.date)) groups.set(item.date, []); groups.get(item.date).push(item); });
  $('ledger-list').innerHTML = [...groups.entries()].map(([date, rows]) => `<section class="ledger-day"><div class="ledger-day-heading">${escapeHTML(formatLongDate(date))} · ${rows.length} 筆</div>${rows.map(ledgerRowHTML).join('')}</section>`).join('');
  $('ledger-list').querySelectorAll('[data-edit]').forEach(btn => btn.addEventListener('click', () => openTransactionDialog(btn.dataset.edit)));
  $('ledger-list').querySelectorAll('[data-delete]').forEach(btn => btn.addEventListener('click', () => removeTransaction(btn.dataset.delete)));
}
function formatLongDate(date) {
  const [y,m,d] = date.split('-').map(Number); const dt = new Date(y,m-1,d); const weekdays = ['日','一','二','三','四','五','六'];
  return `${y}/${String(m).padStart(2,'0')}/${String(d).padStart(2,'0')}（週${weekdays[dt.getDay()]}）`;
}
function ledgerRowHTML(record) {
  const sign = record.type === 'income' ? '+' : '−';
  return `<div class="ledger-row"><div class="record-main"><strong>${escapeHTML(record.item)}</strong><small>${record.type === 'income' ? '收入' : '支出'} · ${escapeHTML(record.category)}</small></div><span class="ledger-category">${escapeHTML(record.category)}</span><span class="ledger-date">${escapeHTML(record.date)}</span><span class="record-amount ${record.type}">${sign}${moneyText(record.amount)}</span><div class="ledger-row-actions"><button class="mini-action" type="button" data-edit="${escapeHTML(record.id)}">編輯</button><button class="mini-action delete" type="button" data-delete="${escapeHTML(record.id)}">刪除</button></div></div>`;
}
function renderAnalysis() {
  const months = lastSixMonths(); const selectedMonth = $('analysis-month').value || monthISO();
  renderSixMonthChart(months); renderMonthlyBalances(months); renderPie('income', selectedMonth); renderPie('expense', selectedMonth);
  const savings = accumulatedSavings(); $('trend-total').textContent = moneyText(savings); renderSavingsTrend(months);
}
function lastSixMonths() {
  const now = new Date(); const result = [];
  for (let i=5;i>=0;i--) { const d = new Date(now.getFullYear(), now.getMonth()-i, 1); result.push(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`); }
  return result;
}
function renderSixMonthChart(months) {
  const W=760,H=258,L=61,R=16,T=17,B=42,plotH=H-T-B,plotW=W-L-R;
  const values = months.map(month => { const set=monthTransactions(month); return {month,income:sum(set,'income'),expense:sum(set,'expense')}; });
  const max=Math.max(1,...values.flatMap(x=>[x.income,x.expense])); const rounded=Math.ceil(max/4/1000)*1000 || 1000;
  const top=Math.max(rounded*4,1); const barWidth=22; const group=plotW/6;
  let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="近六個月收入與支出長條圖">`;
  for(let i=0;i<=4;i++){const y=T+plotH*i/4;const val=top*(1-i/4);svg+=`<line class="chart-gridline" x1="${L}" y1="${y}" x2="${W-R}" y2="${y}"/><text class="chart-axis-label" x="${L-10}" y="${y+3}" text-anchor="end">${compactNumber(val)}</text>`;}
  values.forEach((v,i)=>{const cx=L+group*(i+.5);const ih=v.income/top*plotH;const eh=v.expense/top*plotH;svg+=`<rect class="bar-income" x="${cx-barWidth-3}" y="${T+plotH-ih}" width="${barWidth}" height="${Math.max(0,ih)}" rx="5"><title>${v.month} 收入 ${moneyText(v.income)}</title></rect><rect class="bar-expense" x="${cx+3}" y="${T+plotH-eh}" width="${barWidth}" height="${Math.max(0,eh)}" rx="5"><title>${v.month} 支出 ${moneyText(v.expense)}</title></rect><text class="chart-month-label" x="${cx}" y="${H-14}" text-anchor="middle">${Number(v.month.slice(5))}月</text>`;});
  svg+='</svg>'; $('six-month-chart').innerHTML=svg;
}
function compactNumber(value) { if(value>=1000000)return `${(value/1000000).toFixed(1)}M`;if(value>=10000)return `${Math.round(value/1000)}k`;if(value>=1000)return `${(value/1000).toFixed(1)}k`;return String(Math.round(value)); }

function renderMonthlyBalances(months) {
  const html=months.map(month=>{const items=monthTransactions(month);const balance=sum(items,'income')-sum(items,'expense');return `<div class="balance-chip"><span>${Number(month.slice(5))} 月結餘</span><strong class="${balance<0?'negative':''}">${balance<0?'−':''}${moneyText(Math.abs(balance))}</strong></div>`;}).join('');
  $('monthly-balance-strip').innerHTML=html;
}
function renderPie(type, month) {
  const records=monthTransactions(month).filter(x=>x.type===type); const totals=new Map(); records.forEach(x=>totals.set(x.category,(totals.get(x.category)||0)+x.amount));
  const entries=[...totals.entries()].sort((a,b)=>b[1]-a[1]); const total=entries.reduce((n,x)=>n+x[1],0); const target=$(type==='income'?'income-pie':'expense-pie');
  if(!total){target.innerHTML=`<div class="pie-empty">${monthTitle(month)}尚無${type==='income'?'收入':'支出'}紀錄</div>`;return;}
  const r=52,circ=2*Math.PI*r;let offset=0;let circles='';
  entries.forEach(([name,value],i)=>{const len=value/total*circ;circles+=`<circle cx="65" cy="65" r="${r}" fill="none" stroke="${PALETTE[i%PALETTE.length]}" stroke-width="19" stroke-dasharray="${Math.max(0,len-1.4)} ${circ}" stroke-dashoffset="${-offset}"/>`;offset+=len;});
  const legend=entries.map(([name,value],i)=>`<div class="pie-legend-row"><i class="pie-swatch" style="background:${PALETTE[i%PALETTE.length]}"></i><span class="pie-legend-name">${escapeHTML(name)}</span><span class="pie-legend-value">${Math.round(value/total*100)}%</span></div>`).join('');
  target.innerHTML=`<div class="donut-wrap"><svg viewBox="0 0 130 130" role="img" aria-label="${monthTitle(month)}${type==='income'?'收入':'支出'}分類圓餅圖"><circle cx="65" cy="65" r="${r}" fill="none" stroke="#edf0e9" stroke-width="19"/>${circles}</svg><div class="donut-center"><strong>${moneyText(total)}</strong><span>合計金額</span></div></div><div class="pie-legend">${legend}</div>`;
}
function renderSavingsTrend(months) {
  const values=months.map(month=>{const end=new Date(Number(month.slice(0,4)),Number(month.slice(5))-1+1,0);const monthEnd=`${end.getFullYear()}-${String(end.getMonth()+1).padStart(2,'0')}-${String(end.getDate()).padStart(2,'0')}`;const until=monthEnd>todayISO()?todayISO():monthEnd;return {month,value:accumulatedSavings(until)};});
  const W=760,H=205,L=62,R=16,T=15,B=35,plotH=H-T-B,plotW=W-L-R;let min=Math.min(0,...values.map(x=>x.value)),max=Math.max(0,...values.map(x=>x.value));if(min===max){max=min+1;}const pad=(max-min)*.12;min-=pad;max+=pad;
  const x=i=>L+plotW*i/(values.length-1||1);const y=v=>T+(max-v)/(max-min)*plotH;const points=values.map((v,i)=>`${x(i)},${y(v.value)}`).join(' ');let svg=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="近六個月累積存款趨勢折線圖">`;
  for(let i=0;i<=3;i++){const val=max-(max-min)*i/3;const yy=y(val);svg+=`<line class="chart-gridline" x1="${L}" y1="${yy}" x2="${W-R}" y2="${yy}"/><text class="chart-axis-label" x="${L-10}" y="${yy+3}" text-anchor="end">${compactNumber(Math.abs(val))}${val<0?'-':''}</text>`;}
  svg+=`<polyline points="${points}" fill="none" stroke="#629576" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
  values.forEach((v,i)=>{svg+=`<circle cx="${x(i)}" cy="${y(v.value)}" r="4.5" fill="#fffefa" stroke="#629576" stroke-width="2.5"><title>${v.month} 累積 ${moneyText(v.value)}</title></circle><text class="chart-month-label" x="${x(i)}" y="${H-10}" text-anchor="middle">${Number(v.month.slice(5))}月</text>`;});svg+='</svg>'; $('savings-trend-chart').innerHTML=svg;
}
function openDrawer() {
  document.body.classList.add('drawer-open'); $('side-drawer').inert = false; $('side-drawer').setAttribute('aria-hidden', 'false'); $('menu-toggle').setAttribute('aria-expanded', 'true');
  $('drawer-close').focus();
}
function closeDrawer() {
  document.body.classList.remove('drawer-open'); $('side-drawer').setAttribute('aria-hidden', 'true'); $('side-drawer').inert = true; $('menu-toggle').setAttribute('aria-expanded', 'false');
}
function switchPage(page) {
  const validPages = ['overview', 'ledger', 'analysis', 'goal', 'data', 'settings'];
  if (!validPages.includes(page)) return;
  document.querySelectorAll('.page').forEach(section=>section.classList.toggle('active',section.id===`page-${page}`));
  document.querySelectorAll('.nav-link').forEach(button=>button.classList.toggle('active',button.dataset.page===page));
  closeDrawer();
  if(page==='analysis')renderAnalysis(); if(page==='ledger')renderLedger(); if(page==='goal')renderGoalPage(); if(page==='settings')renderSettings(); if(page==='data')renderDataSummary();
  window.scrollTo({top:0,behavior:'smooth'});
}
function fillCategorySelect(selected='') {
  const options=currentType==='income'?settings.incomeCategories:settings.expenseCategories;
  $('tx-category').innerHTML=options.map(name=>`<option value="${escapeHTML(name)}">${escapeHTML(name)}</option>`).join('');
  if(selected && !options.includes(selected)) $('tx-category').insertAdjacentHTML('beforeend',`<option value="${escapeHTML(selected)}">${escapeHTML(selected)}</option>`);
  $('tx-category').value=selected&&[...options,selected].includes(selected)?selected:options[0];
}
function setType(type) {
  currentType=type;document.querySelectorAll('.type-option').forEach(btn=>btn.classList.toggle('selected',btn.dataset.type===type));fillCategorySelect();
}
function openTransactionDialog(id=null) {
  editingId=id;const record=id?transactions.find(x=>x.id===id):null;
  $('transaction-dialog-title').textContent=record?'編輯紀錄':'新增紀錄';$('transaction-error').textContent='';
  setType(record?.type||'income');$('tx-date').value=record?.date||todayISO();$('tx-item').value=record?.item||'';$('tx-amount').value=record?.amount??'';fillCategorySelect(record?.category||'');
  $('save-transaction').innerHTML=record?'儲存修改 <span>→</span>':'儲存紀錄 <span>→</span>';
  $('transaction-dialog').showModal();setTimeout(()=>$('tx-item').focus(),80);
}
async function saveTransaction(event) {
  event.preventDefault();const date=$('tx-date').value;const item=$('tx-item').value.trim();const category=$('tx-category').value;const amount=Number($('tx-amount').value);
  if(!date||!item||!category||!Number.isFinite(amount)||amount<=0){$('transaction-error').textContent='請確認日期、項目、類別與大於 0 的金額都已填寫。';return;}
  const existing=editingId?transactions.find(x=>x.id===editingId):null;
  const record={id:editingId||uid(),type:currentType,date,item,category,amount,createdAt:existing?.createdAt||new Date().toISOString()};
  try { if(existing){transactions=transactions.map(x=>x.id===editingId?record:x);}else{transactions.push(record);}await persistTransaction(record);$('transaction-dialog').close();renderAll();showToast(existing?'紀錄已更新':'已新增一筆紀錄'); }
  catch(error){console.error(error);$('transaction-error').textContent='儲存時發生問題，請確認瀏覽器儲存空間可用後再試一次。';}
}
async function removeTransaction(id) {
  const record=transactions.find(x=>x.id===id);if(!record)return;
  if(!confirm(`確定刪除「${record.item}」這筆紀錄嗎？此動作無法復原。`))return;
  try{transactions=transactions.filter(x=>x.id!==id);await deletePersistedTransaction(id);renderAll();showToast('紀錄已刪除');}catch(error){console.error(error);showToast('刪除失敗，請再試一次');}
}
function parseSpokenRecord(transcript) {
  const source=String(transcript||'').trim();
  const type=/(收入|薪資|薪水|獎金|投資|退款|收到|領到|入帳|賺了|賺到)/.test(source)?'income':'expense';
  const unit=source.match(/(\\d[\\d,]*(?:\\.\\d+)?)\\s*(?:新台幣|台幣|元|塊錢|塊)/);
  const nums=[...source.matchAll(/\\d[\\d,]*(?:\\.\\d+)?/g)];
  const amountText=unit?.[1]||nums.at(-1)?.[0]||'';
  const amount=amountText?Number(amountText.replace(/,/g,'')):null;
  const categories=type==='income'?settings.incomeCategories:settings.expenseCategories;
  let category=categories.find(name=>name!=='其他'&&source.includes(name));
  const rules=type==='income'?[[/薪水|薪資|月薪|工資/,'薪資'],[/獎金|年終|紅包/,'獎金'],[/投資|股息|利息|配息/,'投資'],[/兼職|接案|外快/,'兼職'],[/退款|退費/,'退款']]:[[/早餐|午餐|晚餐|宵夜|便當|餐|咖啡|飲料|食物|吃飯/,'飲食'],[/捷運|公車|計程車|高鐵|火車|加油|停車|交通/,'交通'],[/房租|房貸|水電|瓦斯|居住/,'居住'],[/購物|衣服|鞋|網購|百貨|日用品/,'購物'],[/電影|遊戲|娛樂|唱歌|展覽/,'娛樂'],[/看診|醫院|藥|醫療|掛號/,'醫療'],[/課程|書籍|學習|教材/,'學習'],[/旅遊|住宿|機票|旅行/,'旅遊']];
  if(!category){const match=rules.find(([pattern])=>pattern.test(source));if(match)category=categories.find(name=>name===match[1]);}
  if(!category)category=categories.includes('其他')?'其他':(categories[0]||'');
  let item=source;if(amountText){const i=item.lastIndexOf(amountText);if(i>=0)item=item.slice(0,i)+item.slice(i+amountText.length);}
  item=item.replace(/(新台幣|台幣|元|塊錢|塊)/g,'').replace(/今天|今日|昨天|昨日|前天/g,'').replace(/花了|花費|支出|買了|消費|支付|付了|收入|收到|領到|賺了|賺到|入帳|金額是|金額為/g,'').replace(/[，。,.、！!？?]/g,' ').trim().replace(/\\s+/g,' ');
  let date=todayISO();if(/前天/.test(source)){const d=new Date();d.setDate(d.getDate()-2);date=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}else if(/昨天|昨日/.test(source)){const d=new Date();d.setDate(d.getDate()-1);date=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;}
  return {type,date,item:item||source,amount:Number.isFinite(amount)&&amount>0?amount:null,category};
}
function startVoiceRecognition(){
  const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition,status=$('voice-status'),button=$('voice-start');
  if(!Recognition){status.textContent='目前瀏覽器不支援語音辨識，請使用最新版 Chrome 或 Edge，亦可直接手動輸入。';showToast('此瀏覽器暫不支援語音記帳');return;}
  if(activeRecognition){activeRecognition.stop();return;}
  const recognition=new Recognition();activeRecognition=recognition;recognition.lang='zh-TW';recognition.interimResults=false;recognition.maxAlternatives=1;
  button.textContent='■ 停止聆聽';button.classList.add('listening');status.textContent='正在聆聽，請說出項目與金額，例如：「今天午餐 120 元」。';
  recognition.onresult=event=>{const transcript=event.results?.[0]?.[0]?.transcript||'';if(!transcript.trim()){status.textContent='沒有辨識到內容，請再試一次。';return;}const p=parseSpokenRecord(transcript);setType(p.type);$('tx-date').value=p.date;$('tx-item').value=p.item;$('tx-amount').value=p.amount??'';fillCategorySelect(p.category);status.textContent=`辨識內容：「${transcript}」已填入表單。請檢查日期、收支類型、項目、金額及分類，確認後再按「儲存紀錄」。${p.amount?'':'未辨識到金額，請自行補上。'}`;$('tx-item').focus();};
  recognition.onerror=event=>{const m={'not-allowed':'麥克風權限未開啟，請在瀏覽器網址列允許麥克風。','no-speech':'沒有聽到語音，請靠近麥克風再試一次。','network':'語音辨識服務連線失敗，請檢查網路後重試。'};status.textContent=m[event.error]||`語音辨識遇到問題（${event.error}），請再試一次。`;};
  recognition.onend=()=>{activeRecognition=null;button.textContent='🎙 開始語音記帳';button.classList.remove('listening');};
  try{recognition.start();}catch(error){activeRecognition=null;button.textContent='🎙 開始語音記帳';button.classList.remove('listening');status.textContent='無法啟動麥克風，請稍後再試。';}
}
function openGoalDialog() {$('goal-input').value=settings.goal;$('goal-error').textContent='';$('goal-dialog').showModal();}
async function saveGoal(event){event.preventDefault();const goal=Number($('goal-input').value);if(!Number.isFinite(goal)||goal<=0){$('goal-error').textContent='請輸入大於 0 的目標金額。';return;}settings.goal=goal;try{await persistSettings();$('goal-dialog').close();renderOverview();renderAnalysis();renderGoalPage();showToast('存款目標已更新');}catch(error){console.error(error);$('goal-error').textContent='無法儲存目標，請再試一次。';}}
function csvEscape(value){const s=String(value??'');return /[",\n\r]/.test(s)?`"${s.replace(/"/g,'""')}"`:s;}
function downloadFile(name,content,type){const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function exportCSV(){const rows=[['date','type','item','category','amount'],...transactions.slice().sort((a,b)=>a.date.localeCompare(b.date)).map(x=>[x.date,x.type,x.item,x.category,x.amount])];const csv='\uFEFF'+rows.map(row=>row.map(csvEscape).join(',')).join('\r\n');downloadFile(`財寶遠征隊_帳本_${todayISO()}.csv`,csv,'text/csv;charset=utf-8');showToast('CSV 帳本已匯出');}
function exportJSON(){const data={app:'財寶遠征隊',version:1,exportedAt:new Date().toISOString(),settings,transactions};downloadFile(`財寶遠征隊_備份_${todayISO()}.json`,JSON.stringify(data,null,2),'application/json;charset=utf-8');showToast('JSON 備份已匯出');}
function parseCSV(text){const rows=[];let row=[],field='',quoted=false;for(let i=0;i<text.length;i++){const ch=text[i],next=text[i+1];if(quoted){if(ch==='"'&&next==='"'){field+='"';i++;}else if(ch==='"'){quoted=false;}else field+=ch;}else if(ch==='"'){quoted=true;}else if(ch===','){row.push(field);field='';}else if(ch==='\n'){row.push(field);if(row.some(x=>x!==''))rows.push(row);row=[];field='';}else if(ch!=='\r'){field+=ch;}}row.push(field);if(row.some(x=>x!==''))rows.push(row);if(rows.length<2)throw new Error('CSV 沒有可匯入的資料');const header=rows.shift().map(x=>x.trim().replace(/^\uFEFF/,''));const idx={date:header.indexOf('date'),type:header.indexOf('type'),item:header.indexOf('item'),category:header.indexOf('category'),amount:header.indexOf('amount')};if(Object.values(idx).some(i=>i<0))throw new Error('CSV 欄位需包含 date、type、item、category、amount');return rows.map(r=>({id:uid(),date:r[idx.date],type:r[idx.type],item:r[idx.item],category:r[idx.category],amount:Number(r[idx.amount]),createdAt:new Date().toISOString()}));}
async function importFile(file){if(!file)return;try{const text=await file.text();let incoming,nextSettings=settings;if(file.name.toLowerCase().endsWith('.csv'))incoming=parseCSV(text);else{const data=JSON.parse(text);incoming=Array.isArray(data)?data:data.transactions;if(!Array.isArray(incoming))throw new Error('JSON 檔案格式不正確');nextSettings=data.settings||settings;}
    const valid=incoming.map(normalizeTransaction).filter(Boolean);if(!valid.length)throw new Error('檔案中沒有可匯入的有效紀錄');
    const replace=confirm(`讀取到 ${valid.length} 筆有效紀錄。\n按「確定」以檔案內容取代目前帳本；按「取消」則將紀錄加入目前帳本。`);
    const combined=replace?valid:[...transactions,...valid];const deduped=new Map();combined.forEach(x=>deduped.set(x.id,x));
    await replaceAllData([...deduped.values()],replace?nextSettings:settings);renderAll();showToast(`成功匯入 ${valid.length} 筆紀錄`);
  }catch(error){console.error(error);alert(`匯入失敗：${error.message||'檔案讀取錯誤'}`);}finally{$('import-file').value='';}}
function bindEvents(){
  document.querySelectorAll('.nav-link').forEach(btn=>btn.addEventListener('click',()=>switchPage(btn.dataset.page)));
  document.querySelectorAll('[data-go="ledger"]').forEach(btn=>btn.addEventListener('click',()=>switchPage('ledger')));
  document.querySelectorAll('[data-home-link]').forEach(link=>link.addEventListener('click',event=>{event.preventDefault();switchPage('overview');}));
  ['top-add','quick-add','drawer-add','global-add','empty-add'].forEach(id=>{const el=$(id);if(el)el.addEventListener('click',()=>{closeDrawer();openTransactionDialog();});});
  $('menu-toggle').addEventListener('click',openDrawer); $('drawer-close').addEventListener('click',closeDrawer); $('drawer-scrim').addEventListener('click',closeDrawer);
  $('edit-goal').addEventListener('click',openGoalDialog); $('goal-page-edit').addEventListener('click',openGoalDialog);
  $('transaction-form').addEventListener('submit',saveTransaction); $('goal-form').addEventListener('submit',saveGoal);
  document.querySelectorAll('[data-close]').forEach(btn=>btn.addEventListener('click',()=>$(btn.dataset.close).close()));
  document.querySelectorAll('.type-option').forEach(btn=>btn.addEventListener('click',()=>setType(btn.dataset.type)));
  ['search-input','category-filter','date-from','date-to'].forEach(id=>$(id).addEventListener(id==='search-input'?'input':'change',renderLedger));
  $('clear-filters').addEventListener('click',()=>{$('search-input').value='';$('category-filter').value='';$('date-from').value='';$('date-to').value='';renderLedger();});
  $('analysis-month').addEventListener('change',renderAnalysis);
  ['export-csv','data-export-csv'].forEach(id=>$(id).addEventListener('click',exportCSV));
  ['export-json','data-export-json'].forEach(id=>$(id).addEventListener('click',exportJSON));
  ['import-button','data-import'].forEach(id=>$(id).addEventListener('click',()=>$('import-file').click()));
  $('import-file').addEventListener('change',e=>importFile(e.target.files?.[0]));
  $('category-add').addEventListener('click',addCategory);
  $('voice-start').addEventListener('click',startVoiceRecognition);
  $('category-new').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();addCategory();}});
  document.addEventListener('click',event=>{const edit=event.target.closest('[data-edit-category]');if(edit){renameCategory(edit.dataset.categoryType,edit.dataset.editCategory);return;}const remove=event.target.closest('[data-remove-category]');if(remove)removeCategory(remove.dataset.categoryType,remove.dataset.removeCategory);});
  $('clear-ledger').addEventListener('click',async()=>{
    if(!transactions.length){showToast('目前帳本已經是空的');return;}
    if(!confirm(`確定清空全部 ${transactions.length} 筆記帳紀錄嗎？此動作無法復原。建議先下載 JSON 備份。`))return;
    try{await replaceAllData([],settings);renderAll();showToast('帳本已清空，目標設定與類別保留');}catch(error){console.error(error);showToast('清空失敗，請再試一次');}
  });
  $('search-input').addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('search-input').focus();}});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDrawer();if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'&&$('page-ledger').classList.contains('active')){e.preventDefault();$('search-input').focus();}});
  $('transaction-dialog').addEventListener('click',e=>{if(e.target===$('transaction-dialog'))$('transaction-dialog').close();}); $('goal-dialog').addEventListener('click',e=>{if(e.target===$('goal-dialog'))$('goal-dialog').close();});
}

async function init(){bindEvents();await loadData();renderAll();if('serviceWorker' in navigator && location.protocol.startsWith('http'))navigator.serviceWorker.register('./sw.js').catch(err=>console.warn('Service worker registration failed:',err));}
init().catch(error=>{console.error(error);showToast('啟動失敗，請重新整理頁面');});
