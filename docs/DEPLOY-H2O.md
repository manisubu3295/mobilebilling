# Deploying the H2O server (manual steps)

Server folder: `/var/www/website/h2o/mobilebilling` · branch: `h2o-billing`

This server is shared with many other apps (other Aadhirai sites, the
multi-business billing on billing.aadhiraiinnovations.com, …). H2O runs three
PM2 processes; each keeps its own start command and port. Always use
`pm2 restart <name>`. Never use a PM2 ecosystem file or `startOrReload` here:
PM2 names and ports are shared by every app on the server, and that once broke
the shop.

| What          | Domain                              | Port (nginx) |
|---------------|-------------------------------------|--------------|
| backend API   | billing.h2owaterpurifier.com (/api) | 4001         |
| billing app   | billing.h2owaterpurifier.com        | 6002         |
| shop website  | h2owaterpurifier.com                | 6001         |

Ports 3000, 3001 and 4000 belong to other sites (demo., billing. and
api-billing.aadhiraiinnovations.com) — never start H2O on them.
Check the ports any time with:
`nginx -T 2>/dev/null | grep -E "server_name|proxy_pass"`
Check which PM2 process is which with `pm2 list` and
`pm2 describe <name> | grep -E "script path|script args|exec cwd"`.
Below, the shop is `h2o-website`; use the names `pm2 list` shows for the API
and billing app if they differ from `billing-api` / `billing-web`.

## One-time: lock this server to H2O only

The master database is shared with the multi-business server
(billing.aadhiraiinnovations.com). Pin this server to H2O so its logins,
sign-ups and migrations never touch the other businesses.

1. Find H2O's account id:
   ```bash
   cd /var/www/website/h2o/mobilebilling/backend
   psql "$(grep ^MASTER_DATABASE_URL .env | cut -d= -f2- | tr -d '"' | cut -d'?' -f1)" \
     -c "select id, business_name, site_key from platform_accounts where site_key = 'h2o-water-care';"
   ```
2. Add it to `backend/.env`:
   ```
   ONLY_ACCOUNT_ID="<id from step 1>"
   ```
3. `pm2 restart billing-api --update-env`

With it set: sign-up is closed, only H2O staff can log in, the public website
and bill links serve only H2O, and `npm run prisma:migrate:tenants` migrates
only H2O's database. Nothing is deleted; remove the line to undo.

## Every deploy

```bash
cd /var/www/website/h2o/mobilebilling
git pull origin h2o-billing
git log -1 --oneline
```

Then only the parts that changed (all three if unsure).

**Backend** (`backend/` changed):
```bash
cd /var/www/website/h2o/mobilebilling/backend
npm ci
npm run build
npm run prisma:migrate:tenants      # H2O's database only, once ONLY_ACCOUNT_ID is set
pm2 restart billing-api --update-env
```
Check the migrate output names only H2O (`— single-business server`). If it
lists many businesses, ONLY_ACCOUNT_ID is not set: stop and set it first.
Do not run `prisma:migrate:master:deploy` here; the master database is shared
and is migrated from the multi-business server.

**Billing app** (`frontend/` changed):
```bash
cd /var/www/website/h2o/mobilebilling/frontend
npm ci
npm run build
pm2 restart billing-web
```

**Shop website** (`h2o-website/` changed):
```bash
cd /var/www/website/h2o/mobilebilling/h2o-website
npm ci
npm run build
pm2 restart h2o-website
```

**Check:**
```bash
pm2 status            # all three online, restart counts not climbing
pm2 logs h2o-website --lines 10 --nostream
curl -s -o /dev/null -w "%{http_code}\n" https://h2owaterpurifier.com/products          # 200
curl -s -o /dev/null -w "%{http_code}\n" https://billing.h2owaterpurifier.com/          # 200
```

## If a process was deleted and must be recreated

Ports as nginx expects them (see the table above):
```bash
cd /var/www/website/h2o/mobilebilling/h2o-website && pm2 start npm --name h2o-website -- start -- -p 6001
cd /var/www/website/h2o/mobilebilling/frontend    && pm2 start npm --name billing-web -- start -- -p 6002
cd /var/www/website/h2o/mobilebilling/backend     && PORT=4001 pm2 start dist/main.js --name billing-api
pm2 save
```
