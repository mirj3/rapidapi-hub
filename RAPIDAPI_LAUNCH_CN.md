# RapidAPI 一鱼两吃部署与上架指南（5 合 1 零成本后端）

RapidAPI 和 Apify 的唯一区别：**RapidAPI 只做“API 商店 + 代理网关 + 全球收款”，不帮你托管代码**。
所以我已经把你之前的 **5 份核心引擎** 合并成了一个**零第三方依赖的极简 Node.js 后端**，你只需要**免费部署 1 次**，就能同时在 RapidAPI 上架 **5 个独立的美元收费 API**！

---

## 第一步：把本项目免费部署到云端（3 分钟，零费用）

推荐用 **Render.com**（免费套餐，原生支持本目录里的 `render.yaml`）：
1. 在 GitHub 建一个新仓库（公开或私有都行），把 `C:\Users\Administrator\.gemini\antigravity\scratch\rapidapi-hub` 目录里的代码推上去：
   ```powershell
   cd C:\Users\Administrator\.gemini\antigravity\scratch\rapidapi-hub
   git init
   git add .
   git commit -m "Initial 5-in-1 RapidAPI hub"
   git branch -M main
   git remote add origin https://github.com/你的用户名/rapidapi-hub.git
   git push -u origin main
   ```
2. 打开 [https://dashboard.render.com](https://dashboard.render.com)（GitHub 一键登录）→ 点 **New +** → **Web Service** → 选中刚推上去的 `rapidapi-hub` 仓库 → 选 **Free** 套餐 → Start Command 填 `node src/server.js` → 点 **Create Web Service**。
3. 等 1 分钟部署完成，你会拿到一个免费公网 HTTPS 域名，例如：
   `https://rapidapi-5in1-hub.onrender.com`
   浏览器打开 `https://rapidapi-5in1-hub.onrender.com/health`，看到 `"status": "ok"` 就部署成功了！

---

## 第二步：一键导入 5 个 API 到 RapidAPI Studio（5 分钟全搞定）

1. 打开 [https://rapidapi.com/studio](https://rapidapi.com/studio) 登录（GitHub/Google 登录）。
2. 点 **Add API Project** → 导入方式选 **OpenAPI** → 上传 `openapi/` 文件夹里对应的 JSON 文件：
   * `openapi/1-portfolio-lookthrough.json`（类别选 **Finance**）
   * `openapi/2-b2b-hiring-signals.json`（类别选 **Jobs / Business**）
   * `openapi/3-shopify-qualifier.json`（类别选 **eCommerce**）
   * `openapi/4-podcast-leads.json`（类别选 **Advertising / Data**）
   * `openapi/5-geo-auditor.json`（类别选 **SEO / Artificial Intelligence**）
3. 在每个 API 的 **Base URL** 里，把 `https://YOUR-RENDER-URL.onrender.com` 改成你第一步拿到的真实 Render 域名！
4. **防白嫖安全设置（推荐）**：在 RapidAPI 后台的 **Gateway → Firewall Settings** 里复制 **`X-RapidAPI-Proxy-Secret`**，填到 Render 后台的 Environment Variables（变量名 `RAPIDAPI_PROXY_SECRET`）里——这样别人就绕不过 RapidAPI 直接白嫖你的接口。

---

## 第三步：推荐 RapidAPI 订阅定价（每个 API 通用模板）

| 套餐 | 月费 | 每月额度 | 作用 |
|---|---:|---:|---|
| **Basic（免费试用）** | \$0 | 20 次/月 | 让开发者先跑通测试，转化率翻倍 |
| **Pro** | **\$19 / 月** | 500 次/月 | 主力个人/小团队套餐 |
| **Ultra** | **\$49 / 月** | 2,500 次/月 | 营销/电商代理商套餐 |
| **Mega** | **\$129 / 月** | 10,000 次/月 | 企业批量自动化套餐 |

## 第四步：收款方式
在 RapidAPI Studio → **Payouts** 绑定你的 **PayPal** 邮箱即可（RapidAPI 官方直接支持 PayPal 打款美元）。
