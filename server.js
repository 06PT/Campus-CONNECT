const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const SECRET = process.env.INVOICE_LINK_SECRET || 'gurukul-connect-protected-link-secret';
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}`;

const DB_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DB_DIR, 'invoices.json');

function ensureDb() {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify([]));
  }
}

function readInvoices() {
  ensureDb();
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function writeInvoices(invoices) {
  ensureDb();
  fs.writeFileSync(DB_FILE, JSON.stringify(invoices, null, 2));
}

function sanitizeForHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function createSignedToken(payload) {
  const payloadText = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', SECRET).update(payloadText).digest('base64url');
  return `${payloadText}.${signature}`;
}

function verifySignedToken(token) {
  if (!token || !token.includes('.')) {
    return { valid: false, reason: 'Malformed token' };
  }

  const [payloadText, signature] = token.split('.');
  const expectedSignature = crypto.createHmac('sha256', SECRET).update(payloadText).digest('base64url');

  if (signature !== expectedSignature) {
    return { valid: false, reason: 'Signature mismatch' };
  }

  try {
    const payload = JSON.parse(Buffer.from(payloadText, 'base64url').toString('utf8'));
    if (Date.now() > payload.expiresAt) {
      return { valid: false, reason: 'Link expired' };
    }
    return { valid: true, payload };
  } catch (error) {
    return { valid: false, reason: 'Unreadable token' };
  }
}

async function parseJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';

    req.on('data', (chunk) => {
      body += chunk.toString();
      if (body.length > 1e6) {
        reject(new Error('Payload too large'));
      }
    });

    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(new Error('Invalid JSON body'));
      }
    });
  });
}

async function sendSmsNotification({ parentMobile, message }) {
  const simulation = {
    mode: 'simulated',
    success: true,
    provider: 'console',
    info: 'SMS provider not configured. Set SMS_PROVIDER_ENDPOINT for real delivery.'
  };

  if (!process.env.SMS_PROVIDER_ENDPOINT) {
    console.log(`[SMS][SIMULATED] To: ${parentMobile} | Message: ${message}`);
    return simulation;
  }

  try {
    const response = await fetch(process.env.SMS_PROVIDER_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.SMS_PROVIDER_API_KEY ? { Authorization: `Bearer ${process.env.SMS_PROVIDER_API_KEY}` } : {})
      },
      body: JSON.stringify({ to: parentMobile, message })
    });

    if (!response.ok) {
      throw new Error(`SMS gateway responded with ${response.status}`);
    }

    return {
      mode: 'gateway',
      success: true,
      provider: process.env.SMS_PROVIDER_ENDPOINT,
      info: 'SMS sent to provider endpoint'
    };
  } catch (error) {
    return {
      mode: 'gateway',
      success: false,
      provider: process.env.SMS_PROVIDER_ENDPOINT,
      info: error.message
    };
  }
}

function json(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function serveStaticFile(filePath, res) {
  const ext = path.extname(filePath).toLowerCase();
  const contentTypeMap = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.svg': 'image/svg+xml',
    '.scss': 'text/plain; charset=utf-8'
  };

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    res.writeHead(200, { 'Content-Type': contentTypeMap[ext] || 'application/octet-stream' });
    res.end(data);
  });
}

function renderInvoiceHtml(invoice) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${sanitizeForHtml(invoice.invoiceNumber)} - Gurukul Educations</title>
<style>
  body { font-family: Arial, sans-serif; margin: 32px; color: #2a2a2a; }
  .header { display: flex; justify-content: space-between; margin-bottom: 24px; }
  .panel { border: 1px solid #ddd; border-radius: 8px; padding: 16px; margin-bottom: 16px; }
  .amount { font-size: 28px; font-weight: bold; color: #0a5b9d; }
  .meta { color: #666; margin-top: 4px; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <h1>Gurukul Educations</h1>
      <div class="meta">Invoice Number: ${sanitizeForHtml(invoice.invoiceNumber)}</div>
      <div class="meta">Created At: ${sanitizeForHtml(new Date(invoice.createdAt).toLocaleString())}</div>
    </div>
    <div style="text-align:right;">
      <h2>INVOICE</h2>
      <div class="meta">Due Date: ${sanitizeForHtml(invoice.dueDate)}</div>
      <div class="meta">Status: ${sanitizeForHtml(invoice.status)}</div>
    </div>
  </div>

  <div class="panel">
    <h3>Student Details</h3>
    <p><strong>Name:</strong> ${sanitizeForHtml(invoice.studentName)}</p>
    <p><strong>Grade / Course:</strong> ${sanitizeForHtml(invoice.grade)}</p>
    <p><strong>Parent Mobile:</strong> ${sanitizeForHtml(invoice.parentMobile)}</p>
  </div>

  <div class="panel">
    <h3>Billing Breakdown</h3>
    <p><strong>Fee Type:</strong> ${sanitizeForHtml(invoice.feeType)}</p>
    <p><strong>Description:</strong> ${sanitizeForHtml(invoice.description || 'N/A')}</p>
    <p class="amount">₹${sanitizeForHtml(Number(invoice.amount).toFixed(2))}</p>
  </div>

  <div class="panel">
    <p>This invoice download link is protected with a signed token and expiry.</p>
  </div>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, BASE_URL);

  if (req.method === 'POST' && requestUrl.pathname === '/api/invoices') {
    try {
      const body = await parseJsonBody(req);
      const requiredFields = ['studentName', 'parentMobile', 'grade', 'feeType', 'amount', 'dueDate'];
      const missingField = requiredFields.find((field) => !body[field]);

      if (missingField) {
        return json(res, 400, { error: `${missingField} is required.` });
      }

      const invoices = readInvoices();
      const invoiceId = crypto.randomUUID();
      const invoiceNumber = `GUR-${new Date().getFullYear()}-${String(invoices.length + 1).padStart(4, '0')}`;
      const createdAt = new Date().toISOString();
      const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;

      const invoice = {
        id: invoiceId,
        invoiceNumber,
        createdAt,
        expiresAt,
        status: 'Pending',
        studentName: body.studentName,
        parentMobile: body.parentMobile,
        grade: body.grade,
        feeType: body.feeType,
        description: body.description || '',
        amount: Number(body.amount),
        dueDate: body.dueDate
      };

      invoices.push(invoice);
      writeInvoices(invoices);

      const token = createSignedToken({ invoiceId, expiresAt });
      const downloadLink = `${BASE_URL}/invoice/${invoiceId}/download?token=${token}`;
      const smsMessage = `Gurukul Educations Invoice ${invoiceNumber} for ${invoice.studentName} is ready. Secure download: ${downloadLink}`;
      const smsResponse = await sendSmsNotification({ parentMobile: invoice.parentMobile, message: smsMessage });

      return json(res, 201, {
        message: 'Invoice generated and parent notification triggered.',
        invoice,
        downloadLink,
        smsResponse
      });
    } catch (error) {
      return json(res, 500, { error: error.message });
    }
  }

  const invoiceMatch = requestUrl.pathname.match(/^\/invoice\/([^/]+)\/download$/);
  if (req.method === 'GET' && invoiceMatch) {
    const invoiceId = invoiceMatch[1];
    const token = requestUrl.searchParams.get('token');
    const verification = verifySignedToken(token);

    if (!verification.valid || verification.payload.invoiceId !== invoiceId) {
      res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Unauthorized download link: ${verification.reason || 'Invalid invoice token'}`);
      return;
    }

    const invoice = readInvoices().find((record) => record.id === invoiceId);
    if (!invoice) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invoice not found');
      return;
    }

    const html = renderInvoiceHtml(invoice);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Disposition': `attachment; filename="${invoice.invoiceNumber}.html"`
    });
    res.end(html);
    return;
  }

  let filePath = path.join(__dirname, requestUrl.pathname === '/' ? 'billing-system.html' : requestUrl.pathname);
  if (!filePath.startsWith(__dirname)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      if (requestUrl.pathname !== '/billing-system.html') {
        filePath = path.join(__dirname, 'billing-system.html');
      }
    }
    serveStaticFile(filePath, res);
  });
});

server.listen(PORT, HOST, () => {
  ensureDb();
  console.log(`Gurukul billing system running at ${BASE_URL}`);
});
