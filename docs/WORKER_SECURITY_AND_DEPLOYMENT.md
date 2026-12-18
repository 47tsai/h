# Worker 設定與部署

## 檔案

- Worker 入口：`worker/src/index.js`
- Wrangler 設定：`worker/wrangler.toml`
- 自動部署：`.github/workflows/deploy-worker.yml`
- 前端同步程式：`src/lib/sync.ts`

## 部署設定

`worker/wrangler.toml` 目前設定：

- `GITHUB_OWNER`：`47tsai`
- `GITHUB_REPO`：`h`
- `GITHUB_BRANCH`：`main`
- `GITHUB_FILE_PATH`：`data/sync.json`
- `ALLOWED_ORIGIN`：`https://h.chi.qzz.io`
- `CHI_AUTH_CLIENT_ID`：Chi Auth 登記 h 的 OAuth client 後填入的公開 client_id；空值時 Worker fail closed 回 503，同步停用
- 每個限流識別值每 60 秒最多 10 次請求。

Worker Secret：

- `GITHUB_TOKEN`：可讀寫同步檔案的 GitHub Token。

GitHub Actions 部署 Secrets：

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `SYNC_GITHUB_TOKEN`

前端建置時需設定 `PUBLIC_SYNC_WORKER_URL`（Worker 的 HTTPS 基底網址，不含 `/api/sync`）。Chi Auth 的公開 client_id（非密鑰）已內建於前端 `src/lib/auth.ts` 預設值與 Worker `wrangler.toml`，建置不需帶變數；`PUBLIC_CHI_AUTH_CLIENT_ID` 僅供覆寫。

## API 行為

- 只接受 `POST /api/sync` 與 CORS 預檢 `OPTIONS`。
- 寫入需 Chi Auth bearer token：Worker 打 userinfo（帶 `?client_id=`）驗 `sub = chi-owner` 且 `aud` 對本 client；缺 token／無效 401、Chi Auth 連不上 502、client_id 未設定 503。
- 要求 `application/json`。
- 請求本體上限為 800 KiB。
- 驗證同步文件 schema、資料型別及項目數量。
- 透過 Cloudflare Rate Limiting binding 限制請求頻率。
- 對固定 GitHub 檔案執行讀取、合併與寫入。
- 使用 GitHub 檔案 SHA 處理並行更新，最多重試三次。

## 目前安全限制

同步寫入已接 Chi Auth 授權（前端 OAuth + PKCE，token 只存 sessionStorage；Worker 驗 token 的 sub 與 aud），Origin 比對及限流保留為縱深防禦。未登入時本機工具照常可用，只有同步寫入被擋。

h 的 OAuth client 已在 Chi Auth 登記完成（redirect URI `https://h.chi.qzz.io/`），公開 client_id 已內建於 `worker/wrangler.toml` 與前端預設值，無需手動設定 variable 或 workflow，合併前置只剩確認合併。合併即部署 Worker；client_id 若被清空，同步會被 fail-closed 擋下（503），本機功能不受影響。

同步資料目前存放於公開儲存庫 `47tsai/h`，所以 `data/sync.json` 是公開讀內容。請勿將密碼、Token 或其他敏感資料放進同步文件。GitHub Token 只應存在 Worker Secret，不可放進前端。

如果需要真正的私密同步（連讀取都私密），必須先將同步資料移至私人儲存庫；目前是「公開讀、限權寫」。

## 部署方式

將 `worker/**` 或本部署工作流程的變更推送至 `main`，GitHub Actions 會使用 Wrangler 部署 Worker 並設定 `GITHUB_TOKEN`。也可以在 Actions 手動執行部署工作流程。
