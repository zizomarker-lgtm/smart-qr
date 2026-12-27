const express = require('express');
const QRCode = require('qrcode');
const crypto = require('crypto');

const app = express();
const ADMIN_KEY = process.env.ADMIN_KEY || 'admin123';

// ضع مفاتيح JSONBin هنا لو معاك (لو سبتهم زي ما هما الموقع هيشتغل عادي برضه)
const BIN_ID = process.env.BIN_ID || '6b3059e727a63f3294dbe29e';
const MASTER_KEY = process.env.MASTER_KEY || '$2a$10$LEjlF/lv5Iy9nt5d0AecYetIBimECK0PK9fZLXH0XR7QNkEKXBBl.';

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// ذاكرة احتياطية لضمان عدم حدوث أي خطأ 500
let memoryDB = { qrcodes: {} };

async function getDB() {
  if (!BIN_ID || !MASTER_KEY || BIN_ID.includes('حط') || MASTER_KEY.includes('حط')) {
    return memoryDB;
  }
  try {
    const res = await fetch(`https://api.jsonbin.io/v3/b/${BIN_ID}/latest`, {
      headers: { 'X-Master-Key': MASTER_KEY }
    });
    if (!res.ok) return memoryDB;
    const data = await res.json();
    return data.record || memoryDB;
  } catch (e) {
    return memoryDB;
  }
}

async function saveDB(data) {
  memoryDB = data;
  if (!BIN_ID || !MASTER_KEY || BIN_ID.includes('حط') || MASTER_KEY.includes('حط')) return;
  try {
    await fetch(`https://api.jsonbin.io/v3/b/${BIN_ID}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Master-Key': MASTER_KEY
      },
      body: JSON.stringify(data)
    });
  } catch (e) {}
}

function getBaseUrl(req) {
  const proto = req.headers['x-forwarded-proto'] || req.protocol;
  return `${proto}://${req.get('host')}`;
}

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
  * { box-sizing: border-box; font-family: 'Segoe UI', Tahoma, sans-serif; }
  body { margin: 0; background: #f0f2f5; color: #1c1e21; }
  .container { max-width: 550px; margin: 0 auto; padding: 16px; }
  .card { background: #fff; border-radius: 16px; padding: 24px; box-shadow: 0 4px 12px rgba(0,0,0,.06); margin-bottom: 16px; }
  input, button { width: 100%; padding: 14px; margin: 8px 0; border: 1px solid #ccd0d5; border-radius: 10px; font-size: 16px; }
  button, .btn { background: #25d366; color: #fff; border: none; cursor: pointer; font-weight: bold; text-decoration: none; display: block; text-align: center; border-radius: 10px; }
  .btn-primary { background: #0066ff; }
  .row { display: flex; gap: 8px; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 12px 8px; border-bottom: 1px solid #eee; text-align: right; }
  .price { font-weight: bold; color: #0066ff; white-space: nowrap; }
  .warn { background: #fff3cd; border: 1px solid #ffeeba; color: #856404; padding: 14px; border-radius: 10px; word-break: break-all; margin: 12px 0; }
  h1 { font-size: 22px; margin-top: 0; }
  .muted { color: #65676b; font-size: 14px; }
</style>
</head>
<body><div class="container">${body}</div></body>
</html>`;
}

// 👑 لوحة تحكم الأدمن
app.get('/admin', async (req, res) => {
  try {
    if (req.query.key !== ADMIN_KEY) return res.status(403).send('🔒 كلمة السر غير صحيحة');

    const db = await getDB();
    const list = Object.values(db.qrcodes || {});
    const claimed = list.filter(q => q.claimed).length;

    const rows = list.map(q => `
      <tr>
        <td><b>${q.id}</b></td>
        <td>${q.claimed ? '✅ مفعّل' : '⏳ فارغ'}</td>
        <td>${q.claimed ? esc(q.data.name) : '—'}</td>
        <td>${q.scans || 0}</td>
        <td style="white-space:nowrap;font-size:18px">
          <a href="/qr/${q.id}/print" target="_blank">🖨️</a>
          <a href="/qr/${q.id}" target="_blank">🔗</a>
          <a href="/admin/delete/${q.id}?key=${ADMIN_KEY}">🗑️</a>
        </td>
      </tr>`).join('');

    res.send(page('لوحة تحكم الأدمن', `
      <div class="card">
        <h1>👑 لوحة تحكم صاحب المشروع</h1>
        <p class="muted">إجمالي: <b>${list.length}</b> | مفعّلة: <b>${claimed}</b> | متاحة: <b>${list.length - claimed}</b></p>
      </div>
      <div class="card">
        <h2>➕ توليد أكواد QR للطباعة</h2>
        <form method="POST" action="/admin/generate?key=${ADMIN_KEY}">
          <input type="number" name="count" value="5" min="1" max="20">
          <button type="submit" class="btn-primary">توليد الأكواد الآن ⚡</button>
        </form>
      </div>
      <div class="card">
        <h2>📋 قائمة الأكواد</h2>
        <table>
          <tr><th>الكود</th><th>الحالة</th><th>المحل</th><th>المسحات</th><th>تحكم</th></tr>
          ${rows || '<tr><td colspan="5">اضغط على زر التوليد في الأعلى لإنشاء أكواد</td></tr>'}
        </table>
      </div>`));
  } catch (err) {
    res.send(page('خطأ', `<div class="card"><h1>حدث خطأ: ${err.message}</h1></div>`));
  }
});

app.post('/admin/generate', async (req, res) => {
  try {
    if (req.query.key !== ADMIN_KEY) return res.status(403).send('ممنوع');
    const db = await getDB();
    if (!db.qrcodes) db.qrcodes = {};
    const count = Math.min(Math.max(parseInt(req.body.count) || 1, 1), 20);
    for (let i = 0; i < count; i++) {
      const id = crypto.randomBytes(3).toString('hex');
      db.qrcodes[id] = { id, claimed: false, data: null, token: null, scans: 0, createdAt: new Date().toISOString() };
    }
    await saveDB(db);
    res.redirect(`/admin?key=${ADMIN_KEY}`);
  } catch (e) {
    res.redirect(`/admin?key=${ADMIN_KEY}`);
  }
});

app.get('/admin/delete/:id', async (req, res) => {
  if (req.query.key !== ADMIN_KEY) return res.status(403).send('ممنوع');
  const db = await getDB();
  if (db.qrcodes) delete db.qrcodes[req.params.id];
  await saveDB(db);
  res.redirect(`/admin?key=${ADMIN_KEY}`);
});

// 📱 مسح الـ QR
app.get('/qr/:id', async (req, res) => {
  try {
    const db = await getDB();
    const qr = db.qrcodes ? db.qrcodes[req.params.id] : null;
    if (!qr) return res.status(404).send(page('خطأ', '<div class="card"><h1>❌ الكود غير مسجل في النظام</h1></div>'));

    qr.scans = (qr.scans || 0) + 1;
    await saveDB(db);

    if (!qr.claimed) return res.send(setupPage(qr));
    return res.send(viewPage(qr));
  } catch (e) {
    res.send(page('خطأ', '<div class="card"><h1>حدث خطأ غير متوقع</h1></div>'));
  }
});

function setupPage(qr, isEdit = false) {
  const d = qr.data || { name: '', whatsapp: '', items: [] };
  const action = isEdit ? `/qr/${qr.id}/update?token=${qr.token}` : `/qr/${qr.id}/claim`;
  const existing = (isEdit && d.items && d.items.length) ? d.items : [{}];

  return page('إعداد المنيو', `
    <div class="card">
      <h1>${isEdit ? '✏️ تعديل بيانات المنيو' : '🎉 مرحباً بك! قم بتفعيل هذا الكود لمطعمك'}</h1>
    </div>
    <form method="POST" action="${action}">
      <div class="card">
        <h2>🏪 بيانات المطعم</h2>
        <input name="name" placeholder="اسم المطعم أو الكافيه" value="${esc(d.name || '')}" required>
        <input name="whatsapp" placeholder="رقم الواتساب لاستقبال الطلبات (مثال: 201012345678)" value="${esc(d.whatsapp || '')}">
      </div>
      <div class="card">
        <h2>🍔 الأصناف والأسعار</h2>
        <div id="items">
          ${existing.map(it => `
            <div class="row" style="margin-bottom:8px">
              <input name="item_name" placeholder="اسم الصنف" value="${esc(it.name || '')}" required>
              <input name="item_price" type="number" placeholder="السعر" style="max-width:100px" value="${esc(it.price || '')}">
            </div>`).join('')}
        </div>
        <button type="button" onclick="addRow()" style="background:#6c757d">+ إضافة صنف آخر</button>
      </div>
      <button type="submit" class="btn-primary">${isEdit ? '💾 حفظ التعديلات' : '🚀 تفعيل وحفظ المنيو'}</button>
    </form>
    <script>
      function addRow() {
        const div = document.createElement('div');
        div.className = 'row';
        div.style.marginBottom = '8px';
        div.innerHTML = '<input name="item_name" placeholder="اسم الصنف"><input name="item_price" type="number" placeholder="السعر" style="max-width:100px">';
        document.getElementById('items').appendChild(div);
      }
    </script>`);
}

app.post('/qr/:id/claim', async (req, res) => {
  const db = await getDB();
  const qr = db.qrcodes ? db.qrcodes[req.params.id] : null;
  if (!qr || qr.claimed) return res.redirect(`/qr/${req.params.id}`);

  qr.token = crypto.randomBytes(12).toString('hex');
  qr.data = { name: req.body.name || '', whatsapp: req.body.whatsapp || '', items: parseItems(req.body) };
  qr.claimed = true;
  await saveDB(db);

  const editUrl = `${getBaseUrl(req)}/qr/${qr.id}/edit?token=${qr.token}`;
  res.send(page('تم التفعيل بنجاح', `
    <div class="card" style="text-align:center">
      <h1>🎉 تم تجهيز المنيو بنجاح!</h1>
      <div class="warn" style="text-align:right">
        <b>⚠️ هام لصاحب المحل:</b> رابط التعديل السري بتاعك لتغيير الأسعار:<br>
        <a href="${editUrl}">${editUrl}</a>
      </div>
      <a class="btn" href="/qr/${qr.id}">👀 عرض المنيو الآن</a>
    </div>`));
});

app.get('/qr/:id/edit', async (req, res) => {
  const db = await getDB();
  const qr = db.qrcodes ? db.qrcodes[req.params.id] : null;
  if (!qr || !qr.claimed || req.query.token !== qr.token) return res.status(403).send('🔒 الرابط غير صحيح');
  res.send(setupPage(qr, true));
});

app.post('/qr/:id/update', async (req, res) => {
  const db = await getDB();
  const qr = db.qrcodes ? db.qrcodes[req.params.id] : null;
  if (!qr || req.query.token !== qr.token) return res.status(403).send('ممنوع');
  qr.data = { name: req.body.name || '', whatsapp: req.body.whatsapp || '', items: parseItems(req.body) };
  await saveDB(db);
  res.redirect(`/qr/${qr.id}`);
});

function viewPage(qr) {
  const d = qr.data || { items: [] };
  const items = (d.items || []).map(it => `<tr><td>${esc(it.name)}</td><td class="price">${esc(it.price)} ج.م</td></tr>`).join('');
  const wa = d.whatsapp ? `<a class="btn" style="padding:14px;margin-top:14px" href="https://wa.me/${d.whatsapp}" target="_blank">📲 اطلب عبر واتساب</a>` : '';

  return page(esc(d.name), `
    <div class="card" style="text-align:center"><h1>🍽️ ${esc(d.name)}</h1><span class="muted">قائمة الطعام</span></div>
    <div class="card"><table>${items || '<tr><td>لا توجد أصناف</td></tr>'}</table></div>
    ${wa}`);
}

app.get('/qr/:id/image.png', async (req, res) => {
  const buf = await QRCode.toBuffer(`${getBaseUrl(req)}/qr/${req.params.id}`, { width: 500, margin: 2 });
  res.type('png').send(buf);
});

app.get('/qr/:id/print', (req, res) => {
  res.send(page('طباعة QR', `
    <div class="card" style="text-align:center">
      <h2>📱 امسح لعرض المنيو</h2>
      <img src="/qr/${req.params.id}/image.png" style="width:100%;max-width:280px">
      <button onclick="window.print()" class="btn-primary">🖨️ طباعة الآن</button>
    </div>`));
});

app.get('/', (req, res) => res.redirect(`/admin?key=${ADMIN_KEY}`));

module.exports = app;
