# 財寶遠征隊｜RPG 記帳冒險

**版本：3.0.0** · 繁體中文 · 純前端 PWA · GitHub Pages 部署

一款以奇幻 RPG 闖關冒險為主題的個人記帳工具。沒有登入系統、後端資料庫或付費 API；每位使用者的帳本留在自己的瀏覽器裝置中。

## 功能

- 收入／支出紀錄：日期、項目、類別、金額。
- 新增、編輯、刪除每筆紀錄。
- 本月收入、支出、結餘即時統計。
- 累積存款：以「截至今天的所有收入－支出」計算，依紀錄日期自動納入；修改或刪除紀錄後會自動重算。
- 存款目標：可隨時修改目標金額，顯示完成百分比與進度條。
- 帳本搜尋：關鍵字、類別、日期區間篩選。
- 匯入／匯出：JSON 備份（含目標設定）與 CSV 帳本；匯入時可選擇取代或合併。
- 分析圖表：近 6 個月收入／支出長條圖與每月結餘、所選月份收入與支出分類圓餅圖、近 6 個月累積存款趨勢。
- PWA：可安裝到支援的手機或桌面瀏覽器，首次載入後可離線開啟。
- 六個主要分頁：首頁總覽、帳本紀錄、收支分析、存款目標、資料管理、類別與設定。
- 漢堡側邊選單：依冒險基地、財務管理、財務情報、系統管理分組導覽。
- 全站快速記帳：桌面使用頂部按鈕，手機使用固定浮動按鈕；以彈出表單新增或編輯紀錄。
- 自訂類別及 25%、50%、75%、100% 存款任務里程碑。
- 響應式版面：桌面、平板、手機皆可操作。

## 技術

- 原生 HTML、CSS、JavaScript，無建置工具及第三方執行階段依賴。
- IndexedDB 儲存帳本，localStorage 作為相容性備援。
- Web App Manifest 與 Service Worker 提供 PWA 安裝及離線快取。
- GitHub Actions 自動部署至 GitHub Pages。

## 公開網站部署（GitHub Pages）

1. 建立一個 **Public** GitHub repository，建議命名為 `treasure-ledger-pwa`。
2. 將本專案所有檔案與 `.github/workflows/deploy-pages.yml` 放在儲存庫根目錄（`index.html` 必須位於根目錄）。
3. 開啟 repository 的 **Settings → Pages**，在 **Build and deployment → Source** 選擇 **GitHub Actions**。
4. 將程式推送到 `main` 分支，或在 **Actions** 頁面手動執行 `Deploy to GitHub Pages`。
5. 工作流程成功後，網站網址通常為 `https://<GitHub帳號>.github.io/<repository名稱>/`。

之後每次推送到 `main` 分支，都會自動部署最新版本。GitHub Pages 部署需要 HTTPS，才能完整啟用 PWA 安裝及 Service Worker。

## 本機預覽

在專案根目錄執行：

```bash
python -m http.server 8000
```

再開啟 `http://localhost:8000`。不要直接以 `file://` 開啟 `index.html` 測試 Service Worker。

## 版本管理

版本號記錄在 `VERSION`，變更歷史記錄在 `CHANGELOG.md`。版本號採語意化版本：

- `MAJOR`：不相容或重大架構變更。
- `MINOR`：新增功能且維持相容。
- `PATCH`：修正錯誤或小幅改善。

建議每次正式更新都修改 `VERSION` 與 `CHANGELOG.md`，再提交一筆具體的 Git commit。發布正式版本時，可在 GitHub 建立對應的 Release／Tag（例如 `v3.0.0`）。

## 資料與隱私

- 帳本資料只存在目前瀏覽器的 IndexedDB／localStorage，不會傳送到 GitHub、Pages 或任何後端伺服器。
- 不同裝置、瀏覽器及瀏覽器設定檔的資料彼此分開；沒有跨裝置同步功能。
- 清除瀏覽器網站資料可能會刪除帳本，請定期從「資料管理」匯出 JSON 備份。
- **請勿將個人 JSON／CSV 帳本、下載備份、密碼或任何私人資料提交到公開 repository。** `.gitignore` 已排除常見備份資料夾與備份副檔名，但仍請確認提交內容。
- GitHub repository 與網站原始碼是公開的；網站可由任何人瀏覽及使用，但不同訪客的帳本資料不會互通。

## CSV 格式

CSV 匯入需包含以下英文欄位名稱：

```csv
date,type,item,category,amount
2026-12-03,expense,午餐,飲食,120
2026-12-03,income,兼職收入,兼職,2500
```

`type` 使用 `income` 或 `expense`。JSON 備份請使用本工具匯出的格式。
