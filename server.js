const express = require('express');
const QRCode = require('qrcode');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || 'admin123';

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

function getBaseUrl(req) {
  if (process.env.BASE_URL) return process.env.BASE_URL;
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  return `${proto}://${req.get('host')}`;
}

const DB_FILE = path.join(__dirname, 'db.json');
let db = { qrcodes: {} };
if (fs.existsSync(DB_FILE)) {
  try { db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch (e) {}
}
const saveDB = () => fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));

const esc = (s = '') => String(s).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

function parseItems(body) {
  const names = [].concat(body.item_name || []);
  const prices = [].concat(body.item_price || []);
  const items = [];
  for (let i = 0; i < names.length; i++) {
    if (String(names[i]).trim()) {
      items.push({ name: String(names[i]).trim(), price: String(prices[i] || '').trim() });
    }
  }
  return items;
}

function page(title, body) {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>
  * { box-sizing: border-box; font-family: 'Segoe UI', Tahoma, Arial, sans-serif; }
  body { margin: 0; background: #f0f2f5; color: #1c1e21; }
  .container { max-width: 550px; margin: 0 auto; padding: 16px; }
  .card { background: #fff; border-radius: 16px; padding: 24px; box-shadow: 0 4px 12px rgba(0,0,0,.06); margin-bottom: 16px; }
  input, button { width: 100%; padding: 14px; margin: 8px 0; border: 1px solid #ccd0d5; border-radius: 10px; font-size: 16px; }
  input:focus { border-color: #0066ff; outline: none; }
  button, .btn { background: #25d366; color: #fff; border: none; cursor: pointer; font-weight: bold; text-decoration: none; display: block; text-align: center; border-radius: 10px; }
  .btn-primary { background: #0066ff; }
  .row { display: flex; gap: 8px; }
  .row input { margin: 0; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 12px 8px; border-bottom: 1px solid #eee; text-align: right; }
  .price { font-weight: bold; color: #0066ff; white-space: nowrap; }
  .warn { background: #fff3cd; border: 1px solid #ffeeba; color: #856404; padding: 14px; border-radius: 10px; word-break: break-all; margin: 12px 0; }
  h1 { font-size: 22px; margin-top: 0; } h2 { font-size: 18px; }
  .muted { color: #65676b; font-size: 14px; }
</style>
</head>
<body><div class="container">${body}</div></body>
</html>`;
}

function itemRow(it = {}) {
  return `<div class="row" style="margin-bottom:8px">
    <input name="item_name" placeholder="اسم الصنف (مثال: بيتزا مارجريتا)" value="${esc(it.name || '')}" required>
    <input name="item_price" type="number" step="any" placeholder="السعر" style="max-width:100px" value="${esc(it.price || '')}">
    <button type="button" style="max-width:48px;background:#fa3e3e" onclick="this.parentElement.remove()">🗑️</button>
  </div>`;
}

app.get('/admin', (req, res) => {
  if (req.query.key !== ADMIN_KEY)
    return res.status(403).send(page('ممنوع', '<div class="card"><h1>🔒 كلمة سر الأدمن غير صحيحة</h1></div>'));

  const list = Object.values(db.qrcodes).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const claimed = list.filter(q => q.claimed).length;

  const rows = list.map(q => `
    <tr>
      <td style="font-family:monospace"><b>${q.id}</b></td>
      <td>${q.claimed ? '<span style="color:#25d366">✅ مفعّل</span>' : '<span style="color:#f39c12">⏳ فارغ للبيع</span>'}</td>
      <td>${q.claimed ? esc(q.data.name) : '<span class="muted">—</span>'}</td>
      <td>${q.scans || 0}</td>
      <td style="white-space:nowrap;font-size:18px">
        <a href="/qr/${q.id}/print" target="_blank" title="طباعة">🖨️</a>
        <a href="/qr/${q.id}" target="_blank" title="فتح">🔗</a>
        <a href="/admin/delete/${q.id}?key=${ADMIN_KEY}" title="حذف" onclick="return confirm('حذف الكود نهائياً؟')">🗑️</a>
      </td>
    </tr>`).join('');

  res.send(page('لوحة تحكم الأدمن', `
    <div class="card">
      <h1>👑 لوحة تحكم صاحب المشروع</h1>
      <p class="muted">إجمالي الأكواد: <b>${list.length}</b> | مفعّلة: <b>${claimed}</b> | متاحة للبيع: <b>${list.length - claimed}</b></p>
    </div>
    <div class="card">
      <h2>➕ توليد أكواد QR جديدة للطباعة</h2>
      <form method="POST" action="/admin/generate?key=${ADMIN_KEY}">
        <input type="number" name="count" value="5" min="1" max="50">
        <button type="submit" class="btn-primary">توليد الأكواد الآن ⚡</button>
      </form>
    </div>
    <div class="card">
      <h2>📋 الأكواد الحالية</h2>
      <table>
        <tr><th>الكود</th><th>الحالة</th><th>المحل</th><th>المسحات</th><th>تحكم</th></tr>
        ${rows || '<tr><td colspan="5" class="muted">لا توجد أكواد مولدة بعد.. اضغط توليد في الأعلى 👆</td></tr>'}
      </table>
    </div>`));
});

app.post('/admin/generate', (req, res) => {
  if (req.query.key !== ADMIN_KEY) return res.status(403).send('ممنوع');
  const count = Math.min(Math.max(parseInt(req.body.count) || 1, 1), 50);
  for (let i = 0; i < count; i++) {
    const id = crypto.randomBytes(3).toString('hex');
    db.qrcodes[id] = { id, claimed: false, data: null, token: null, scans: 0, createdAt: new Date().toISOString() };
  }
  saveDB();
  res.redirect(`/admin?key=${ADMIN_KEY}`);
});

app.get('/admin/delete/:id', (req, res) => {
  if (req.query.key !== ADMIN_KEY) return res.status(403).send('ممنوع');
  delete db.qrcodes[req.params.id];
  saveDB();
  res.redirect(`/admin?key=${ADMIN_KEY}`);
});

app.get('/qr/:id', (req, res) => {
  const qr = db.qrcodes[req.params.id];
  if (!qr) return res.status(404).send(page('غير موجود', '<div class="card"><h1>❌ هذا الكود غير مسجل في النظام</h1></div>'));

  qr.scans = (qr.scans || 0) + 1;
  saveDB();

  if (!qr.claimed) return res.send(setupPage(qr));
  return res.send(viewPage(qr));
});

function setupPage(qr, isEdit = false) {
  const d = qr.data || { name: '', whatsapp: '', items: [] };
  const action = isEdit ? `/qr/${qr.id}/update?token=${qr.token}` : `/qr/${qr.id}/claim`;
  const existing = (isEdit && d.items && d.items.length) ? d.items : [{}];

  return page(isEdit ? 'تعديل المنيو' : 'إعداد المنيو الخاص بك', `
    <div class="card">
      <h1>${isEdit ? '✏️ تعديل بيانات المنيو' : '🎉 مبروك! قم بتفعيل هذا الكود لمطعمك'}</h1>
      <p class="muted">${isEdit ? 'عدل الأسعار والأصناف ثم احفظ' : 'أدخل بيانات مطعمك وقائمتك، وسيصبح هذا الـ QR مخصصاً لك للأبد.'}</p>
    </div>
    <form method="POST" action="${action}">
      <div class="card">
        <h2>🏪 بيانات المطعم / المحل</h2>
        <input name="name" placeholder="اسم المطعم أو الكافيه" value="${esc(d.name || '')}" required>
        <input name="whatsapp" placeholder="رقم الواتساب لاستقبال الطلبات (مثال: 201012345678)" value="${esc(d.whatsapp || '')}">
      </div>
      <div class="card">
        <h2>🍔 قائمة الطعام والأسعار</h2>
        <div id="items">${existing.map(it => itemRow(it)).join('')}</div>
        <button type="button" onclick="addRow()" style="background:#6c757d">+ إضافة صنف آخر</button>
      </div>
      <button type="submit" class="btn-primary" style="font-size:18px">${isEdit ? '💾 حفظ التعديلات' : '🚀 تفعيل وحفظ المنيو'}</button>
    </form>
    <script>
      function addRow() {
        const div = document.createElement('div');
        div.className = 'row';
        div.style.marginBottom = '8px';
        div.innerHTML = \`<input name="item_name" placeholder="اسم الصنف">
          <input name="item_price" type="number" step="any" placeholder="السعر" style="max-width:100px">
          <button type="button" style="max-width:48px;background:#fa3e3e" onclick="this.parentElement.remove()">🗑️</button>\`;
        document.getElementById('items').appendChild(div);
      }
    </script>`);
}

app.post('/qr/:id/claim', (req, res) => {
  const qr = db.qrcodes[req.params.id];
  if (!qr) return res.status(404).send('غير موجود');
  if (qr.claimed) return res.redirect(`/qr/${qr.id}`);

  qr.token = crypto.randomBytes(12).toString('hex');
  qr.data = { name: req.body.name || '', whatsapp: req.body.whatsapp || '', items: parseItems(req.body) };
  qr.claimed = true;
  saveDB();

  const editUrl = `${getBaseUrl(req)}/qr/${qr.id}/edit?token=${qr.token}`;
  res.send(page('تم التفعيل بنجاح! 🎉', `
    <div class="card" style="text-align:center">
      <h1>🎉 تم تجهيز المنيو بنجاح!</h1>
      <p>الآن، أي شخص يمسح الـ QR سيفتح له المنيو مباشرة بدون إمكانية التعديل.</p>
      <div class="warn" style="text-align:right">
        <b>⚠️ هام جداً لصاحب المحل:</b><br>
        احتفظ بهذا الرابط السري لتعديل الأسعار والأصناف في أي وقت مستقبلاً:<br>
        <a href="${editUrl}">${editUrl}</a>
      </div>
      <a class="btn" style="margin-top:16px" href="/qr/${qr.id}">👀 عرض المنيو كما يراه الزبون</a>
    </div>`));
});

app.get('/qr/:id/edit', (req, res) => {
  const qr = db.qrcodes[req.params.id];
  if (!qr || !qr.claimed) return res.status(404).send('غير موجود');
  if (req.query.token !== qr.token) return res.status(403).send(page('خطأ', '<div class="card"><h1>🔒 الرابط السري غير صحيح</h1></div>'));
  res.send(setupPage(qr, true));
});

app.post('/qr/:id/update', (req, res) => {
  const qr = db.qrcodes[req.params.id];
  if (!qr || req.query.token !== qr.token) return res.status(403).send('ممنوع');
  qr.data = { name: req.body.name || '', whatsapp: req.body.whatsapp || '', items: parseItems(req.body) };
  saveDB();
  res.redirect(`/qr/${qr.id}`);
});

function viewPage(qr) {
  const d = qr.data;
  const items = d.items.map(it => `<tr><td>${esc(it.name)}</td><td class="price">${esc(it.price)} ج.م</td></tr>`).join('');
  const waNumber = (d.whatsapp || '').replace(/[^0-9]/g, '');
  const wa = waNumber ? `<a class="btn" style="padding:16px;font-size:18px;margin-top:16px" href="https://wa.me/${waNumber}" target="_blank">📲 للطلب عبر واتساب</a>` : '';

  return page(esc(d.name), `
    <div class="card" style="text-align:center">
      <h1>🍽️ ${esc(d.name)}</h1>
      <span class="muted">قائمة الطعام والأسعار</span>
    </div>
    <div class="card"><table>${items || '<tr><td>لا توجد أصناف مسجلة</td></tr>'}</table></div>
    ${wa}`);
}

app.get('/qr/:id/image.png', async (req, res) => {
  const qr = db.qrcodes[req.params.id];
  if (!qr) return res.status(404).send('غير موجود');
  const buf = await QRCode.toBuffer(`${getBaseUrl(req)}/qr/${qr.id}`, { width: 600, margin: 2 });
  res.type('png').send(buf);
});

app.get('/qr/:id/print', (req, res) => {
  const qr = db.qrcodes[req.params.id];
  if (!qr) return res.status(404).send('غير موجود');
  res.send(page('طباعة QR', `
    <div class="card" style="text-align:center">
      <h2>📱 امسح لعرض المنيو</h2>
      <img src="/qr/${qr.id}/image.png" style="width:100%;max-width:300px;border-radius:12px;margin:12px 0">
      <p class="muted">كود: <code>${qr.id}</code></p>
      <button onclick="window.print()" class="btn-primary">🖨️ طباعة الـ QR الآن</button>
    </div>`));
});

app.get('/', (req, res) => res.redirect(`/admin?key=${ADMIN_KEY}`));

app.listen(PORT, () => console.log(`App running on port ${PORT}`));
