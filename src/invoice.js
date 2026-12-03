// Printable invoice / receipt for an order. Opens in a new tab; the customer saves it as a PDF
// with the browser's Print > Save as PDF (works on phones and computers).
import { BRAND } from './brand.js'

export const DEFAULT_BUSINESS = { name: BRAND.name, legal_name: '', address: 'Metro Vancouver, BC', email: '', gst: '' }

export function businessFrom(value) {
  const raw = typeof value === 'string' ? (() => { try { return JSON.parse(value) } catch { return {} } })() : value || {}
  return { ...DEFAULT_BUSINESS, ...raw }
}

export const invoiceNumber = (order) => order.invoice_no || `#${String(order.id || '').slice(0, 6).toUpperCase()}`

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const cad = (n) => `$${Number(n || 0).toFixed(2)}`
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Vancouver', year: 'numeric', month: 'long', day: 'numeric' }) : '')

export function invoiceHtml(order, businessValue) {
  const biz = businessFrom(businessValue)
  const items = order.items || []
  const cancelled = order.status === 'cancelled'
  // Card payments aren't live yet: test-mode orders are never charged, so don't call them paid.
  const testMode = order.payment?.mode === 'test'
  const card = order.payment?.last4 ? `Card ending ${esc(order.payment.last4)}` : 'Card'
  const drop = order.dropoff || null
  const dropText = drop ? [drop.line1, drop.line2, drop.city, drop.postal].filter(Boolean).map(esc).join(', ') : ''
  const rows = items.map((item) => `
      <tr>
        <td><strong>${esc(item.title)}</strong>${item.summary ? `<div class="sub">${esc(item.summary)}</div>` : ''}</td>
        <td class="num">${Number(item.quantity || 1)}</td>
        <td class="num">${cad(item.unitPrice ?? item.totalPrice)}</td>
        <td class="num">${cad(item.totalPrice ?? (item.unitPrice || 0) * (item.quantity || 1))}</td>
      </tr>`).join('')
  const line = (label, value, cls = '') => `<tr class="${cls}"><td>${label}</td><td class="num">${value}</td></tr>`
  const taxLabel = biz.gst ? 'GST (5%)' : 'Tax'
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoice ${esc(invoiceNumber(order))} · ${esc(biz.name)}</title>
<style>
  *{box-sizing:border-box} body{margin:0;font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#1f1a1c;background:#f4f1f2}
  .page{max-width:760px;margin:24px auto;background:#fff;padding:40px;border-radius:12px;box-shadow:0 1px 4px rgba(0,0,0,.08)}
  .bar{max-width:760px;margin:16px auto 0;display:flex;gap:8px;justify-content:flex-end;padding:0 8px}
  .bar button{font:600 14px inherit;font-family:inherit;border:0;border-radius:999px;padding:10px 18px;background:#BE185D;color:#fff;cursor:pointer}
  .bar button.ghost{background:#fff;color:#1f1a1c;border:1px solid #ddd}
  header{display:flex;justify-content:space-between;gap:24px;align-items:flex-start;border-bottom:2px solid #BE185D;padding-bottom:18px}
  .brand{font-size:24px;font-weight:800;color:#BE185D;letter-spacing:-.01em} .muted{color:#6b6266} .sub{color:#6b6266;font-size:12px;margin-top:2px}
  h1{font-size:20px;margin:0 0 4px;text-align:right} .meta{text-align:right}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:24px;margin:22px 0} .label{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b6266;margin-bottom:4px;font-weight:700}
  table{width:100%;border-collapse:collapse} th{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#6b6266;text-align:left;border-bottom:1px solid #e6e1e3;padding:8px 6px}
  td{padding:10px 6px;border-bottom:1px solid #f0ecee;vertical-align:top} .num{text-align:right;white-space:nowrap}
  .totals{width:300px;margin:16px 0 0 auto} .totals td{border:0;padding:5px 6px} .totals .grand td{border-top:2px solid #1f1a1c;font-weight:800;font-size:16px;padding-top:10px}
  .stamp{display:inline-block;margin-top:8px;padding:4px 10px;border-radius:999px;font-weight:800;font-size:12px;letter-spacing:.05em}
  .paid{background:#dcfce7;color:#166534} .void{background:#fee2e2;color:#991b1b}
  footer{margin-top:32px;padding-top:16px;border-top:1px solid #e6e1e3;color:#6b6266;font-size:12px}
  @media (max-width:560px){.page{padding:22px;margin:0;border-radius:0}.cols{grid-template-columns:1fr}header{flex-direction:column}h1,.meta{text-align:left}.totals{width:100%}}
  @media print{body{background:#fff}.bar{display:none}.page{box-shadow:none;margin:0;max-width:none;padding:0}}
</style></head>
<body>
<div class="bar"><button class="ghost" onclick="window.close()">Close</button><button onclick="window.print()">Save as PDF / Print</button></div>
<div class="page">
  <header>
    <div>
      <div class="brand">${esc(biz.name)}</div>
      ${biz.legal_name ? `<div>${esc(biz.legal_name)}</div>` : ''}
      ${biz.address ? `<div class="muted">${esc(biz.address)}</div>` : ''}
      ${biz.email ? `<div class="muted">${esc(biz.email)}</div>` : ''}
      ${biz.gst ? `<div class="muted">GST/HST no. ${esc(biz.gst)}</div>` : ''}
    </div>
    <div class="meta">
      <h1>${cancelled ? 'Cancelled order' : 'Invoice / Receipt'}</h1>
      <div><strong>${esc(invoiceNumber(order))}</strong></div>
      <div class="muted">Date: ${esc(day(order.created_at))}</div>
      <div class="stamp ${cancelled || testMode ? 'void' : 'paid'}">${cancelled ? 'CANCELLED · NOT CHARGED' : testMode ? 'TEST ORDER · NOT CHARGED' : 'PAID'}</div>
    </div>
  </header>
  <div class="cols">
    <div>
      <div class="label">Billed to</div>
      <div><strong>${esc(order.customer_name || order.customer_email || 'Customer')}</strong></div>
      ${order.customer_email ? `<div class="muted">${esc(order.customer_email)}</div>` : ''}
      ${order.customer_phone ? `<div class="muted">${esc(order.customer_phone)}</div>` : ''}
    </div>
    <div>
      <div class="label">${order.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'}</div>
      <div><strong>${esc(order.bakery_name)}</strong>${order.bakery_address ? `<div class="muted">${esc(order.bakery_address)}</div>` : ''}</div>
      ${order.ready_window ? `<div>${order.fulfillment === 'delivery' ? 'Delivered' : 'Ready'}: ${esc(order.ready_window)}</div>` : ''}
      ${dropText ? `<div class="muted">To: ${dropText}</div>` : ''}
    </div>
  </div>
  <table>
    <thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <table class="totals">
    ${line('Subtotal', cad(order.subtotal))}
    ${Number(order.delivery_fee) ? line('Delivery', cad(order.delivery_fee)) : ''}
    ${Number(order.service_fee) ? line('Service fee', cad(order.service_fee)) : ''}
    ${Number(order.tax) ? line(taxLabel, cad(order.tax)) : ''}
    ${Number(order.tip) ? line('Driver tip', cad(order.tip)) : ''}
    ${Number(order.discount) ? line(`Promo ${esc(order.promo_code || '')}`, `−${cad(order.discount)}`) : ''}
    ${line(`Total (CAD)`, cad(order.total), 'grand')}
    ${cancelled || testMode ? '' : line(`Paid · ${card}`, cad(order.total))}
  </table>
  <footer>
    Thank you for ordering with ${esc(biz.name)}. Your cake was made by ${esc(order.bakery_name)}.
    ${biz.email ? `Questions? ${esc(biz.email)}` : ''}
  </footer>
</div>
</body></html>`
}

// Must be called straight from a tap/click so the browser allows the new tab.
export function openInvoice(order, business) {
  const win = window.open('', '_blank')
  if (!win) return false
  win.document.open()
  win.document.write(invoiceHtml(order, business))
  win.document.close()
  return true
}

export function invoicesCsv(orders, businessValue) {
  const biz = businessFrom(businessValue)
  const head = ['Invoice', 'Date', 'Status', 'Customer', 'Email', 'Bakery', 'Fulfillment', 'Subtotal', 'Delivery', 'Service fee', biz.gst ? 'GST' : 'Tax', 'Tip', 'Discount', 'Promo code', 'Total', 'Driver pay']
  const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }
  const n = (v) => Number(v || 0).toFixed(2)
  const lines = orders.map((o) => [invoiceNumber(o), new Date(o.created_at).toLocaleDateString('en-CA', { timeZone: 'America/Vancouver' }), o.status, o.customer_name, o.customer_email, o.bakery_name, o.fulfillment, n(o.subtotal), n(o.delivery_fee), n(o.service_fee), n(o.tax), n(o.tip), n(o.discount), o.promo_code || '', n(o.total), n(o.driver_pay)].map(cell).join(','))
  return [head.join(','), ...lines].join('\n')
}
