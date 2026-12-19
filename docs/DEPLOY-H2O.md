# Deploying the H2O server (manual steps)

Server folder: `/var/www/website/h2o/mobilebilling` · branch: `h2o-billing`

This server runs three PM2 processes. Each one keeps its own start command and
port; always use `pm2 restart <name>`, never `pm2 start ecosystem.config.js`
or `startOrReload` (those replace the saved command, which once broke the shop).

| PM2 name      | What                         | Domain                        |
|---------------|------------------------------|-------------------------------|
| `billing-api` | backend API                  | billing.h2owaterpurifier.com/api |
| `billing-web` | billing app                  | billing.h2owaterpurifier.com  |
| `h2o-website` | shop website                 | h2owaterpurifier.com          |

The ports are whatever nginx sends each domain to:
`nginx -T 2>/dev/null | grep -E "server_name|proxy_pass"`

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

Use the port nginx expects for that domain:
```bash
cd /var/www/website/h2o/mobilebilling/h2o-website && pm2 start npm --name h2o-website -- start -- -p <PORT>
cd /var/www/website/h2o/mobilebilling/frontend    && pm2 start npm --name billing-web -- start -- -p <PORT>
cd /var/www/website/h2o/mobilebilling/backend     && PORT=<PORT> pm2 start dist/main.js --name billing-api
pm2 save
```
