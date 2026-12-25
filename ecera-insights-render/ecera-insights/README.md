# Ecera Insights – Ecera System blog

A Blogger-style blog for Ecera System with:
- Home page, labels, blog archive, search, featured post, Newer/Older post links
- Admin login → **Write a blog** (cover image upload, key takeaways, FAQs, sources, drafts, featured post, email to subscribers)
- **Contact form** → saved in the **Inbox** and emailed to us.hr@ecerasystem.com
- **Reply from the Inbox** by email, **Follow by email** subscribers
- Comments are turned off (company rule)

Files: `server.js` (backend), `public/index.html` (website), `seed.json` (the 6 starting blogs), `render.yaml` (Render setup).

---

## Deploy on Render (step by step)

### 1. Put the code on GitHub
1. Go to github.com → **New repository** → name it `ecera-insights` → **Create repository**.
2. Click **uploading an existing file**, drag in everything from this folder (not `node_modules`), and click **Commit changes**.

### 2. Create the blog on Render
1. Go to dashboard.render.com and sign in with GitHub.
2. Click **New → Blueprint**.
3. Pick the `ecera-insights` repository. Render reads `render.yaml` and shows two things: the **ecera-insights** web service and the **ecera-insights-db** database.
4. Fill in the values it asks for:
   - **ADMIN_PASSWORD**: a strong password you'll use to log in and write blogs.
   - **MAIL_FROM**: the email address emails are sent from (for example us.hr@ecerasystem.com, after you verify it in Brevo – step 3).
   - **BREVO_API_KEY**: from step 3 (you can leave it empty for now and add it later).
5. Click **Apply**. Wait for the deploy to finish (a few minutes).
6. Open the link Render gives you, like `https://ecera-insights.onrender.com`.

### 3. Turn on email (so messages and replies are really emailed)
Render's free plan blocks normal email (SMTP) ports, so this blog sends email through **Brevo's email API**, which works on the free plan.
1. Create a free account at brevo.com.
2. In Brevo: **Senders, domains & dedicated IPs → Senders → Add a sender** → add `us.hr@ecerasystem.com` and confirm the email Brevo sends.
3. In Brevo: **SMTP & API → API keys → Generate a new API key**. Copy it.
4. In Render: open the **ecera-insights** service → **Environment** → set `BREVO_API_KEY` to the key and `MAIL_FROM` to `us.hr@ecerasystem.com` → **Save changes** (Render redeploys).

Never paste the API key or your admin password in chat, email or code. Keep them only in Render's Environment page.

### 4. Use the blog
- Scroll to the bottom → **Admin login** → enter your ADMIN_PASSWORD.
- **Write a blog** → fill in the title, label, snippet, cover image, takeaways, blog text, FAQs and sources → **Publish blog**.
- **Inbox** → read contact messages, **Send reply**, **Mark replied**, copy subscriber emails.

### Good to know about Render's free plan
- The site **sleeps after 15 minutes** with no visitors; the first visit after that takes about a minute to wake up. A paid web service (from $7/month) stays awake.
- The **free database stops working 30 days after you create it**. Before then, upgrade the database to a paid plan in Render, or your blogs and messages will be lost.
- Uploaded images are stored in the database, so they are kept when the site redeploys.

## Run it on your computer (optional)
```
npm install
ADMIN_PASSWORD=yourpassword npm start
```
Then open http://localhost:3000. Without DATABASE_URL it saves to a local `data` folder.
