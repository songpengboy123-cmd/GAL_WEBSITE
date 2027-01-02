# Genius Aviation Labs 官网

中英文网站、下单和订单后台。网页在 Vercel，订单在 Supabase，收款用 Stripe，邮件用 Resend。推到 `main` 就会自动更新网站。

| 在哪里 | 是什么 |
| --- | --- |
| `public/` | 网页，中文在外层，英文在 `public/en/` |
| `public/admin.html` | 订单后台，地址是 https://geniusaviationlabs.spmanagement.top |
| `api/index.js` | 下单、付款通知、后台接口 |
| `lib/` | 数据库、Stripe、邮件、后台登录 |
| `db/schema.sql` | 数据库的表，可以重复运行 |
| `.env.example` | 要在 Vercel 里填的设置 |

## 第一次上线

1. **数据库**：Supabase 新建项目，现在在东京（ap-northeast-1），所以 `vercel.json` 里的地区是 `hnd1`。两边要在同一个地方，不然每次查询都很慢；打开 `/api/health` 可以核对。打开 SQL Editor，运行 `db/schema.sql`。
2. **设置**：Vercel → 项目 → Settings → Environment Variables，按 `.env.example` 填。密钥只填在这里，不要写进代码。先用 Stripe 的测试密钥。
3. **付款通知**：Stripe → Webhooks，地址填 `https://www.geniusaviationlabs.com/api/stripe`（一定要带 www，不带的会被跳转，通知进不来），接口版本 `2026-12-16.endive`，勾选：
   `checkout.session.completed`、`checkout.session.async_payment_succeeded`、`checkout.session.async_payment_failed`、`checkout.session.expired`、`charge.refunded`、`refund.failed`。
   把签名密钥填进 `STRIPE_WEBHOOK_SECRET`。
4. 改完设置要重新部署一次才生效。
5. 打开后台，用邮箱验证码登录。在“商品”里填价格、币种、运费、库存、送货国家，点“开始卖”。
6. 用 Stripe 的测试卡买一台，再发货、退款各走一遍。后台会标明“测试付款，不要发货”。

## 正式收款前

- 写完 `public/policy.html` 和 `public/en/policy.html`。没写完的段落带着 `data-todo`，写好后把它删掉；只要还有一处，正式密钥下就不能开卖。
- 换成正式的 Stripe 密钥，在正式模式里重新建一次付款通知，再核对库存。
- Vercel 的免费版不能商用，要换 Pro。
- 航空公司标志的授权如果不包括网站，把 `public/js/config.js` 里的 `logos` 改成 `orange`。产品画面里的标志要另外换图。

## 规则

- 点“去付款”时就占住库存，约 30 分钟没付款会自动取消并放回。
- 后台的退款是全额退。没发货的会加回库存，已发货的不加。部分退款到 Stripe 后台做，这里会记一笔。
- 访客留的邮箱存在数据库里，也会加进 Resend 的联系人。群发在 Resend 里做，退订链接它会处理。

## 测试

要有一个本机的空 Postgres 数据库，测试会清空它：

```
npm ci
TEST_DATABASE_URL=postgres://用户@localhost:5432/空库 npm test
```

© 2026 Genius Aviation Labs. All rights reserved.
