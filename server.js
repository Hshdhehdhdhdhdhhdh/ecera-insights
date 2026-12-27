// Ecera Insights – blog server for Render (Node.js + Express)
// Storage: PostgreSQL when DATABASE_URL is set, otherwise a local JSON file (for testing only).
// Email: sent through SMTP when SMTP_HOST, SMTP_USER and SMTP_PASS are set.
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const NOTIFY_TO = process.env.NOTIFY_TO || 'us.hr@ecerasystem.com';
const MAIL_FROM = process.env.MAIL_FROM || process.env.SMTP_USER || '';
const IS_PROD = process.env.NODE_ENV === 'production';

// ---------------- storage ----------------
let store;
if (process.env.DATABASE_URL) {
  const { Pool } = require('pg');
  // Render's internal database address has no dots (e.g. dpg-xxxx-a) and doesn't need SSL; external addresses do.
  const host = (() => { try { return new URL(process.env.DATABASE_URL).hostname; } catch { return ''; } })();
  const useSSL = process.env.PGSSL ? process.env.PGSSL === 'on' : (host.includes('.') && host !== '127.0.0.1');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: useSSL ? { rejectUnauthorized: false } : false });
  const q = (text, params) => pool.query(text, params);
  store = {
    async init() {
      await q(`CREATE TABLE IF NOT EXISTS posts (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at BIGINT NOT NULL)`);
      await q(`CREATE TABLE IF NOT EXISTS messages (id SERIAL PRIMARY KEY, data JSONB NOT NULL, created_at BIGINT NOT NULL)`);
      await q(`CREATE TABLE IF NOT EXISTS subscribers (email TEXT PRIMARY KEY, created_at BIGINT NOT NULL)`);
      await q(`CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BYTEA NOT NULL)`);
      await q(`CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value JSONB NOT NULL)`);
      const { rows } = await q('SELECT COUNT(*)::int AS n FROM posts');
      if (rows[0].n === 0) for (const p of seed()) await this.savePost(p);
    },
    async posts() { return (await q('SELECT id, data FROM posts ORDER BY created_at DESC')).rows.map(r => ({ ...r.data, id: r.id })); },
    async savePost(p) { const { id, ...data } = p; await q('INSERT INTO posts (id, data, created_at) VALUES ($1,$2,$3) ON CONFLICT (id) DO UPDATE SET data=$2, created_at=$3', [id, data, data.createdAt || Date.now()]); },
    async deletePost(id) { await q('DELETE FROM posts WHERE id=$1', [id]); },
    async addMessage(m) { const { rows } = await q('INSERT INTO messages (data, created_at) VALUES ($1,$2) RETURNING id', [m, m.at]); return rows[0].id; },
    async messages() { return (await q('SELECT id, data FROM messages ORDER BY created_at DESC LIMIT 500')).rows.map(r => ({ ...r.data, id: r.id })); },
    async updateMessage(id, patch) { await q(`UPDATE messages SET data = data || $2::jsonb WHERE id=$1`, [id, JSON.stringify(patch)]); },
    async getMessage(id) { const { rows } = await q('SELECT id, data FROM messages WHERE id=$1', [id]); return rows[0] ? { ...rows[0].data, id: rows[0].id } : null; },
    async addSubscriber(email) { await q('INSERT INTO subscribers (email, created_at) VALUES ($1,$2) ON CONFLICT (email) DO NOTHING', [email, Date.now()]); },
    async subscribers() { return (await q('SELECT email, created_at AS at FROM subscribers ORDER BY created_at DESC')).rows.map(r => ({ email: r.email, at: Number(r.at) })); },
    async saveImage(id, type, buf) { await q('INSERT INTO images (id, type, data) VALUES ($1,$2,$3)', [id, type, buf]); },
    async image(id) { const { rows } = await q('SELECT type, data FROM images WHERE id=$1', [id]); return rows[0] || null; },
    async getSetting(k) { const { rows } = await q('SELECT value FROM settings WHERE key=$1', [k]); return rows[0] ? rows[0].value : null; },
    async setSetting(k, v) { if (v === null) await q('DELETE FROM settings WHERE key=$1', [k]); else await q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [k, JSON.stringify(v)]); },
  };
} else {
  // Local file storage – fine for testing on your computer. On Render the disk is wiped on every deploy, so use PostgreSQL there.
  const dir = path.join(__dirname, 'data'); fs.mkdirSync(path.join(dir, 'img'), { recursive: true });
  const file = path.join(dir, 'db.json');
  let db = { posts: [], messages: [], subscribers: [], nextMsg: 1 };
  const save = () => fs.writeFileSync(file, JSON.stringify(db, null, 1));
  store = {
    async init() { if (fs.existsSync(file)) db = JSON.parse(fs.readFileSync(file, 'utf8')); if (!db.posts.length) { db.posts = seed(); save(); } },
    async posts() { return [...db.posts].sort((a, b) => b.createdAt - a.createdAt); },
    async savePost(p) { const i = db.posts.findIndex(x => x.id === p.id); if (i >= 0) db.posts[i] = p; else db.posts.push(p); save(); },
    async deletePost(id) { db.posts = db.posts.filter(p => p.id !== id); save(); },
    async addMessage(m) { const id = db.nextMsg++; db.messages.push({ ...m, id }); save(); return id; },
    async messages() { return [...db.messages].sort((a, b) => b.at - a.at); },
    async updateMessage(id, patch) { const m = db.messages.find(x => x.id === Number(id)); if (m) Object.assign(m, patch); save(); },
    async getMessage(id) { return db.messages.find(x => x.id === Number(id)) || null; },
    async addSubscriber(email) { if (!db.subscribers.find(s => s.email === email)) { db.subscribers.push({ email, at: Date.now() }); save(); } },
    async subscribers() { return [...db.subscribers].sort((a, b) => b.at - a.at); },
    async saveImage(id, type, buf) { fs.writeFileSync(path.join(dir, 'img', id), buf); fs.writeFileSync(path.join(dir, 'img', id + '.type'), type); },
    async getSetting(k) { return (db.settings || {})[k] ?? null; },
    async setSetting(k, v) { db.settings = db.settings || {}; if (v === null) delete db.settings[k]; else db.settings[k] = v; save(); },
    async image(id) { const f = path.join(dir, 'img', id); return fs.existsSync(f) ? { type: fs.readFileSync(f + '.type', 'utf8'), data: fs.readFileSync(f) } : null; },
  };
}
function seed() { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'seed.json'), 'utf8')); } catch { return []; } }

// ---------------- email ----------------
// Option A (works on Render's free plan): Brevo email API over HTTPS – set BREVO_API_KEY and MAIL_FROM.
// Option B (paid Render plans only, because free plans block SMTP ports): SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS.
let smtp = null;
if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
  smtp = nodemailer.createTransport({
    host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: Number(process.env.SMTP_PORT) === 465,
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }, connectionTimeout: 15000,
  });
}
const BREVO = process.env.BREVO_API_KEY || '';
const mailer = !!((BREVO && MAIL_FROM) || smtp);
async function sendMail({ to, subject, text, html, replyTo }) {
  if (BREVO && MAIL_FROM) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': BREVO, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { name: 'Ecera Insights', email: MAIL_FROM }, to: [{ email: to }], subject, textContent: text, htmlContent: html || `<pre style="font-family:inherit;white-space:pre-wrap">${esc(text)}</pre>`, ...(replyTo ? { replyTo: { email: replyTo } } : {}) }) });
    if (!r.ok) throw new Error('Brevo error ' + r.status + ': ' + (await r.text()).slice(0, 200));
    return true;
  }
  if (smtp) { await smtp.sendMail({ from: `"Ecera Insights" <${MAIL_FROM}>`, to, subject, text, html, replyTo }); return true; }
  return false;
}

// ---------------- auth ----------------
const sign = v => crypto.createHmac('sha256', SESSION_SECRET).update(v).digest('hex');
function cookies(req) { return Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=').map(decodeURIComponent)).filter(p => p[0])); }
function isAdmin(req) {
  const t = cookies(req).es_admin; if (!t) return false;
  const [exp, sig] = t.split('.'); if (!exp || !sig || Date.now() > Number(exp)) return false;
  const good = sign('admin:' + exp); return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
const needAdmin = (req, res, next) => isAdmin(req) ? next() : res.status(401).json({ error: 'Please log in as admin.' });

// simple rate limit for public forms
const hits = new Map();
function limited(req, key, max = 5, windowMs = 10 * 60 * 1000) {
  const k = key + ':' + (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0];
  const now = Date.now(); const arr = (hits.get(k) || []).filter(t => now - t < windowMs); arr.push(now); hits.set(k, arr);
  return arr.length > max;
}
const emailOk = e => typeof e === 'string' && e.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
const str = (v, n) => (typeof v === 'string' ? v : '').trim().slice(0, n);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------- app ----------------
const app = express();
app.set('trust proxy', 1);
app.use((req, res, next) => { res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'X-Frame-Options': 'SAMEORIGIN' }); next(); });
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (req, res) => res.json({ ok: true }));
app.get('/api/me', (req, res) => res.json({ admin: isAdmin(req), email: !!mailer }));

// Password set through "Forgot password?" is stored hashed in the database. It is used until ADMIN_PASSWORD is changed in Render.
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || NOTIFY_TO;
const envFp = () => crypto.createHash('sha256').update('env:' + ADMIN_PASSWORD).digest('hex');
const hashPw = (pw, salt = crypto.randomBytes(16).toString('hex')) => ({ salt, hash: crypto.scryptSync(pw, salt, 32).toString('hex') });
async function checkPassword(pw) {
  const ov = await store.getSetting('admin_pw');
  if (ov && ov.envFp === envFp()) { const h = Buffer.from(hashPw(pw, ov.salt).hash, 'hex'), g = Buffer.from(ov.hash, 'hex'); return h.length === g.length && crypto.timingSafeEqual(h, g); }
  if (!ADMIN_PASSWORD) return null;
  const a = crypto.createHash('sha256').update(pw).digest(), b = crypto.createHash('sha256').update(ADMIN_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}
const siteUrl = req => (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

app.post('/api/forgot', async (req, res) => {
  if (limited(req, 'forgot', 3)) return res.status(429).json({ error: 'Too many requests. Wait 10 minutes.' });
  if (!mailer) return res.status(400).json({ error: 'Email is not set up on the server, so a reset link cannot be sent. Change ADMIN_PASSWORD in Render → Environment instead.' });
  const token = crypto.randomBytes(32).toString('hex');
  await store.setSetting('reset', { hash: crypto.createHash('sha256').update(token).digest('hex'), exp: Date.now() + 30 * 60 * 1000 });
  const link = `${siteUrl(req)}/#reset-${token}`;
  try {
    await sendMail({ to: ADMIN_EMAIL, subject: 'Reset your Ecera Insights admin password',
      text: `Someone asked to reset the admin password for Ecera Insights.\n\nSet a new password here (the link works once, for 30 minutes):\n${link}\n\nIf this wasn't you, ignore this email. Your password stays the same.\n\nEcera System · us.hr@ecerasystem.com`,
      html: `<p>Someone asked to reset the admin password for <b>Ecera Insights</b>.</p><p><a href="${esc(link)}" style="background:#f5b400;color:#0d2c2e;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Set a new password</a></p><p>The link works once, for 30 minutes. If this wasn't you, ignore this email. Your password stays the same.</p><p style="color:#666">Ecera System · us.hr@ecerasystem.com</p>` });
  } catch (e) { console.error('reset mail failed', e.message); return res.status(502).json({ error: 'Could not send the email. Try again later, or change ADMIN_PASSWORD in Render.' }); }
  const [u, d] = ADMIN_EMAIL.split('@');
  res.json({ ok: true, sentTo: u.slice(0, 2) + '***@' + d });
});

app.post('/api/reset', async (req, res) => {
  if (limited(req, 'reset', 10)) return res.status(429).json({ error: 'Too many tries. Wait 10 minutes.' });
  const token = str(req.body.token, 100), pw = str(req.body.password, 200);
  if (pw.length < 8) return res.status(400).json({ error: 'Use at least 8 characters.' });
  const r = await store.getSetting('reset');
  const h = crypto.createHash('sha256').update(token).digest('hex');
  if (!r || Date.now() > r.exp || h.length !== r.hash.length || !crypto.timingSafeEqual(Buffer.from(h), Buffer.from(r.hash)))
    return res.status(400).json({ error: 'This link has expired or was already used. Ask for a new one.' });
  await store.setSetting('admin_pw', { ...hashPw(pw), envFp: envFp(), at: Date.now() });
  await store.setSetting('reset', null);
  res.json({ ok: true });
});

app.post('/api/login', async (req, res) => {
  if (limited(req, 'login', 10)) return res.status(429).json({ error: 'Too many tries. Wait 10 minutes.' });
  const pw = str(req.body.password, 200);
  const ok = await checkPassword(pw);
  if (ok === null) return res.status(500).json({ error: 'ADMIN_PASSWORD is not set on the server.' });
  if (!ok) return res.status(401).json({ error: 'Wrong password.' });
  // "Remember me": stay signed in on this device for 30 days; otherwise until the browser is closed (max 1 day).
  const remember = req.body.remember === true || req.body.remember === 'true';
  const days = remember ? 30 : 1;
  const exp = Date.now() + days * 864e5;
  res.setHeader('Set-Cookie', `es_admin=${exp}.${sign('admin:' + exp)}; Path=/; HttpOnly; SameSite=Lax${remember ? `; Max-Age=${days * 86400}` : ''}${IS_PROD ? '; Secure' : ''}`);
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => { res.setHeader('Set-Cookie', 'es_admin=; Path=/; Max-Age=0'); res.json({ ok: true }); });

// posts
app.get('/api/posts', async (req, res) => {
  const all = await store.posts(); const admin = isAdmin(req);
  res.json(all.filter(p => admin || p.status !== 'draft'));
});
function cleanPost(b, old = {}) {
  const arr = (v, n) => Array.isArray(v) ? v.slice(0, n) : [];
  return {
    title: str(b.title, 160), cat: str(b.cat, 30) || 'company', byline: str(b.byline, 60) || 'Ecera System Team',
    excerpt: str(b.excerpt, 300), body: str(b.body, 60000), cover: /^[a-z0-9]{6,40}$/i.test(b.cover || '') ? b.cover : '',
    takeaways: arr(b.takeaways, 8).map(t => str(t, 300)).filter(Boolean),
    faqs: arr(b.faqs, 12).map(f => ({ q: str(f && f.q, 300), a: str(f && f.a, 1500) })).filter(f => f.q && f.a),
    sources: arr(b.sources, 15).map(s => ({ label: str(s && s.label, 200), url: str(s && s.url, 500) })).filter(s => /^(https:\/\/|mailto:)/i.test(s.url)),
    tags: arr(b.tags, 8).map(t => str(t, 40)).filter(Boolean),
    featured: !!b.featured, status: b.status === 'draft' ? 'draft' : 'published',
    createdAt: old.createdAt || Date.now(), updatedAt: Date.now(),
  };
}
app.post('/api/posts', needAdmin, async (req, res) => {
  const p = cleanPost(req.body); if (!p.title) return res.status(400).json({ error: 'Title is required.' });
  p.id = Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  if (p.featured) for (const o of await store.posts()) if (o.featured) await store.savePost({ ...o, featured: false });
  await store.savePost(p);
  if (p.status === 'published' && req.body.notify && mailer) notifySubscribers(p, req).catch(() => {});
  res.json(p);
});
app.put('/api/posts/:id', needAdmin, async (req, res) => {
  const old = (await store.posts()).find(p => p.id === req.params.id); if (!old) return res.status(404).json({ error: 'Not found' });
  const p = { ...cleanPost(req.body, old), id: old.id };
  if (p.featured) for (const o of await store.posts()) if (o.featured && o.id !== p.id) await store.savePost({ ...o, featured: false });
  await store.savePost(p); res.json(p);
});
app.delete('/api/posts/:id', needAdmin, async (req, res) => { await store.deletePost(req.params.id); res.json({ ok: true }); });

// images
app.post('/api/upload', needAdmin, express.raw({ type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'], limit: '6mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Upload a PNG, JPEG, WebP or GIF under 6 MB.' });
  const id = crypto.randomBytes(10).toString('hex'); await store.saveImage(id, req.headers['content-type'], req.body); res.json({ id });
});
app.get('/img/:id', async (req, res) => {
  if (!/^[a-f0-9]{20}$/.test(req.params.id)) return res.sendStatus(404);
  const img = await store.image(req.params.id); if (!img) return res.sendStatus(404);
  res.set({ 'Content-Type': img.type, 'Cache-Control': 'public, max-age=31536000, immutable' }).send(img.data);
});

// contact form
app.post('/api/contact', async (req, res) => {
  if (str(req.body.website, 100)) return res.json({ ok: true }); // honeypot: bots fill this hidden field
  if (limited(req, 'contact')) return res.status(429).json({ error: 'Too many messages. Please try again later.' });
  const m = { name: str(req.body.name, 80), email: str(req.body.email, 200), topic: str(req.body.topic, 60) || 'Message', body: str(req.body.body, 2000), at: Date.now(), done: false };
  if (!m.name || !emailOk(m.email) || m.body.length < 5) return res.status(400).json({ error: 'Please fill in your name, a valid email and your message.' });
  const id = await store.addMessage(m);
  let emailed = false;
  try {
    emailed = await sendMail({ to: NOTIFY_TO, replyTo: m.email, subject: `New message from ${m.name}: ${m.topic}`,
      text: `Name: ${m.name}\nEmail: ${m.email}\nTopic: ${m.topic}\n\n${m.body}\n\nReply to this email to answer, or open the Inbox on the blog.`,
      html: `<p><b>Name:</b> ${esc(m.name)}<br><b>Email:</b> ${esc(m.email)}<br><b>Topic:</b> ${esc(m.topic)}</p><p style="white-space:pre-wrap">${esc(m.body)}</p><p>Reply to this email to answer, or open the Inbox on the blog.</p>` });
    if (emailed && process.env.AUTO_REPLY === 'true') await sendMail({ to: m.email, subject: 'We received your message – Ecera System',
      text: `Hi ${m.name},\n\nThank you for contacting Ecera System. Our HR team has received your message and will reply soon.\n\nEcera System\nus.hr@ecerasystem.com\nFarmington Hills, Michigan, USA` });
  } catch (e) { console.error('Email failed:', e.message); }
  await store.updateMessage(id, { emailed });
  res.json({ ok: true });
});

// subscribers
app.post('/api/subscribe', async (req, res) => {
  if (limited(req, 'sub')) return res.status(429).json({ error: 'Too many tries. Please try again later.' });
  const email = str(req.body.email, 200).toLowerCase(); if (!emailOk(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });
  await store.addSubscriber(email); res.json({ ok: true });
});
async function notifySubscribers(p, req) {
  const url = `${req.protocol}://${req.get('host')}/#post-${p.id}`;
  for (const s of await store.subscribers()) {
    await sendMail({ to: s.email, subject: `New on Ecera Insights: ${p.title}`, text: `${p.title}\n\n${p.excerpt}\n\nRead it here: ${url}\n\nEcera System · us.hr@ecerasystem.com` }).catch(() => {});
  }
}

// inbox (admin)
app.get('/api/inbox', needAdmin, async (req, res) => res.json({ messages: await store.messages(), subscribers: await store.subscribers(), email: !!mailer }));
app.post('/api/inbox/:id/done', needAdmin, async (req, res) => { await store.updateMessage(req.params.id, { done: !!req.body.done }); res.json({ ok: true }); });
app.post('/api/inbox/:id/reply', needAdmin, async (req, res) => {
  const m = await store.getMessage(req.params.id); if (!m) return res.status(404).json({ error: 'Message not found.' });
  const text = str(req.body.text, 5000); if (text.length < 2) return res.status(400).json({ error: 'Write your reply first.' });
  if (!mailer) return res.status(400).json({ error: 'Email is not set up on the server (add BREVO_API_KEY and MAIL_FROM in Render).' });
  try {
    await sendMail({ to: m.email, replyTo: NOTIFY_TO, subject: `Re: ${m.topic} – Ecera System`, text: `${text}\n\n—\nEcera System HR Team\nus.hr@ecerasystem.com\nFarmington Hills, Michigan, USA\n\nYour message:\n> ${m.body.replace(/\n/g, '\n> ')}` });
    await store.updateMessage(m.id, { done: true, reply: text, repliedAt: Date.now() }); res.json({ ok: true });
  } catch (e) { console.error('Reply failed:', e.message); res.status(500).json({ error: 'The email could not be sent. Check the email settings in Render (see the Logs tab).' }); }
});

app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// One-time fix for posts already saved: correct the DOL portability fact sheet label (62W, not 62H).
async function fixSources() {
  for (const p of await store.posts()) {
    const txt = JSON.stringify(p);
    if (!/62H/i.test(txt) || !/portability/i.test(txt)) continue;
    const fixed = JSON.parse(txt
      .replace(/Fact Sheet #62H: H-1B portability/g, 'Fact Sheet #62W: H-1B portability')
      .replace(/fact-sheets\/62H-H1B-portability/gi, 'fact-sheets/62w-h1b-portability'));
    await store.savePost(fixed);
  }
}
store.init().then(fixSources).then(() => app.listen(PORT, () => console.log(`Ecera Insights running on port ${PORT}${mailer ? ' (email on)' : ' (email off)'}`)))
  .catch(e => { console.error('Startup failed:', e); process.exit(1); });
