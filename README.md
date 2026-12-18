# 關門時間 (Closing Time)

2 人合作恐怖密室逃脫遊戲原型。第 0 章（教學）、序章、第 1 章（停車場）、第 2 章（公仔圓陣）。劇情文字用標準書面繁體中文。

- **A「眼」**：用手機睇私人 CCTV（普通／夜視／舊錄影帶），控制閘門、燈同廣播。
- **B「行者」**：用 PC 同電筒喺商場行走、解謎。

兩人要合作：B 見到嘅同 A 見到嘅唔同。Server 只會將各自應該見到嘅資料傳畀各自嘅裝置。

## 行

需要 Node 22。

```bash
npm install
npm start
```

1. PC 開 `http://localhost:3000/`（以 terminal 顯示嘅 port 為準），會見到房間碼同 QR。
2. 手機同一個 WiFi，掃 QR。
3. 網址加 `?dev=1` 或者環境變數 `DEV=1` 會有開發面板。

## 測試

```bash
npm test                      # server 測試
node tests/story.test.js      # 劇情文字測試
node tests/e2e.js             # 真瀏覽器全流程（需要 Playwright + Chromium）
```

## 現況

- 已做：第 0 章（教學，可跳過）、序章、第 1 章、第 2 章。
- 未做：第 3 至 8 章、手繪美術（而家係程式畫嘅暫代品）、音效未經真人試聽。
- 技術：plain JS + canvas，冇 build step。`ws` WebSocket + `qrcode`。
- 設計文件同接口定義見 `SPEC.md`。
- 美術素材位：把圖放入 `public/assets/`，再在 `public/assets/manifest.json` 登記，有圖就用圖，沒有就用程式畫的暫代圖（素材 id 見 `SPEC.md` 最後一節）。

## 聲明

呢個係虛構作品。「碧海廣場」、「閉門會」、「司閘」及所有角色、事件、組織全部係虛構，同任何真實商場、業主、組織或人物冇關係。
