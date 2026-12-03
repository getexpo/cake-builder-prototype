import { Fragment, useCallback, useEffect, useState } from 'react'
import { CATEGORIES } from './catalog.js'
import { documentUrl, friendlyError, supabase } from './supabaseClient.js'
import { Badge, IMMIGRATION_STATUSES, Loading, Notice, Shell, SignInScreen, money, useAccountGate, useSession, when } from './partnerShared.jsx'
import { ChatThread, ConversationList, useConversations } from './widgets.jsx'
import { businessFrom, invoiceNumber, invoicesCsv, openInvoice } from './invoice.js'

const TITLE = 'Admin'

export default function AdminApp() {
  const { loading, session } = useSession()
  const [allowed, setAllowed] = useState(undefined)
  // Admins are never created by signing in: anyone who isn't on the admin list is signed straight out.
  const gate = useAccountGate(session, async () => {
    const { data } = await supabase.rpc('is_admin')
    return Boolean(data)
  }, (email) => `${email} is not an admin account.`)

  useEffect(() => {
    if (!session) return
    supabase.rpc('is_admin').then(({ data }) => setAllowed(Boolean(data)))
  }, [session])

  if (loading || gate.checking) return <Loading title={TITLE} />
  if (!session) return <SignInScreen title={TITLE} path="/admin" heading="Admin sign-in" notice={gate.notice} signup={false} points={['Only approved admin accounts can open this page.']} />
  if (allowed === undefined) return <Loading title={TITLE} />
  if (!allowed) return <Shell title={TITLE} user={session.user}><Notice kind="error">{session.user.email} is not an admin account.</Notice></Shell>
  return <AdminHome user={session.user} />
}

function AdminHome({ user }) {
  const [tab, setTab] = useState('drivers')
  const [drivers, setDrivers] = useState([])
  const [bakeries, setBakeries] = useState([])
  const [shops, setShops] = useState([])
  const [orders, setOrders] = useState([])
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const [d, b, s, o] = await Promise.all([
      supabase.from('driver_applications').select('*').order('created_at', { ascending: false }),
      supabase.from('bakery_applications').select('*').order('created_at', { ascending: false }),
      supabase.from('bakeries').select('*').order('created_at', { ascending: false }),
      supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(300),
    ])
    const err = d.error || b.error || s.error || o.error
    if (err) setError(friendlyError(err))
    setDrivers(d.data || []); setBakeries(b.data || []); setShops(s.data || []); setOrders(o.data || [])
  }, [])

  useEffect(() => {
    load()
    const timer = setInterval(load, 20000)
    return () => clearInterval(timer)
  }, [load])

  const pendingDrivers = drivers.filter((item) => item.status === 'pending').length
  const pendingBakeries = bakeries.filter((item) => item.status === 'pending').length
  const [allChats, reloadChats] = useConversations({})
  const adminUnread = allChats.filter((chat) => !chat.bakery_id.startsWith('bk-')).reduce((sum, chat) => sum + (chat.bakery_unread || 0), 0)
  const openOrders = orders.filter((item) => !['delivered', 'picked_up', 'cancelled'].includes(item.status)).length
  const tabs = [
    { id: 'drivers', label: 'Drivers', count: pendingDrivers },
    { id: 'bakeries', label: 'Bakeries', count: pendingBakeries },
    { id: 'orders', label: 'Orders', count: openOrders },
    { id: 'messages', label: 'Messages', count: adminUnread },
    { id: 'invoices', label: 'Invoices' },
    { id: 'settings', label: 'Settings' },
  ]

  return (
    <Shell title={TITLE} user={user} tabs={tabs} tab={tab} onTab={setTab} wide subtitle={`Signed in as ${user.email}`}>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {tab === 'drivers' ? <Applications kind="driver" rows={drivers} onChanged={load} /> : null}
      {tab === 'bakeries' ? <Applications kind="bakery" rows={bakeries} shops={shops} onChanged={load} /> : null}
      {tab === 'orders' ? <Orders orders={orders} onChanged={load} /> : null}
      {tab === 'messages' ? <AdminMessages conversations={allChats} reload={reloadChats} /> : null}
      {tab === 'invoices' ? <Invoices /> : null}
      {tab === 'settings' ? <AdminSettings liveCount={shops.filter((shop) => shop.active).length} /> : null}
    </Shell>
  )
}

function Applications({ kind, rows, shops = [], onChanged }) {
  const [filter, setFilter] = useState('pending')
  const [openId, setOpenId] = useState('')
  const shown = filter === 'all' ? rows : rows.filter((row) => row.status === filter)
  const counts = ['pending', 'approved', 'rejected', 'suspended'].map((status) => [status, rows.filter((row) => row.status === status).length])
  return (
    <div className="pt-stack">
      <div className="pt-filters" role="group" aria-label="Filter by status">
        {[...counts, ['all', rows.length]].map(([status, count]) => (
          <button key={status} type="button" className={filter === status ? 'is-active' : ''} onClick={() => setFilter(status)}>{status === 'all' ? 'All' : status[0].toUpperCase() + status.slice(1)} · {count}</button>
        ))}
      </div>
      {!shown.length ? <div className="pt-empty"><strong>Nothing here</strong><span className="pt-muted">{filter === 'pending' ? `No ${kind} applications waiting for review.` : 'No applications with this status.'}</span></div> : null}
      {shown.map((row) => (
        <article key={row.id} className="pt-card pt-stack">
          <button type="button" className="pt-row pt-reset" aria-expanded={openId === row.id} onClick={() => setOpenId(openId === row.id ? '' : row.id)}>
            <span><strong>{kind === 'driver' ? row.full_name : row.business_name}</strong><br /><span className="pt-muted pt-small">{row.city} · applied {when(row.created_at)}</span>{kind === 'driver' ? <LicenceFlag row={row} /> : null}</span>
            <Badge status={row.status} />
          </button>
          {openId === row.id ? <Review kind={kind} row={row} shop={shops.find((shop) => shop.application_id === row.id) || shops.find((shop) => !shop.application_id && shop.owner_id === row.user_id)} onChanged={onChanged} /> : null}
        </article>
      ))}
    </div>
  )
}

function Review({ kind, row, shop, onChanged }) {
  const [note, setNote] = useState(row.review_note || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function decide(decision) {
    if (decision === 'rejected' && !note.trim()) { setError('Add a note telling them what to fix.'); return }
    setBusy(true); setError('')
    const fn = kind === 'driver' ? 'admin_review_driver' : 'admin_review_bakery'
    const { error: err } = await supabase.rpc(fn, { p_id: row.id, p_decision: decision, p_note: note.trim() || null })
    setBusy(false)
    if (err) setError(friendlyError(err))
    else onChanged()
  }

  async function openDoc(path) {
    try { window.open(await documentUrl(path), '_blank', 'noopener') } catch (err) { setError(friendlyError(err)) }
  }

  const details = kind === 'driver'
    ? [
        ['Email', row.email], ['Phone', row.phone], ['Area', row.city], ['19+ and can work in Canada', row.over_19 ? 'Yes' : 'No'],
        ['Licence', `${row.licence_class || ''} · ${row.licence_number || ''} · expires ${row.licence_expiry || '?'}`],
        ['Licence last renewed', row.licence_renewed_at ? when(row.licence_renewed_at) : 'Not since applying'],
        ['Vehicle', [row.vehicle_year, row.vehicle_make_model, row.vehicle_type].filter(Boolean).join(' ')],
        ['Fits large cakes', row.fits_large_cakes ? 'Yes' : 'No'], ['Air conditioning', row.has_ac ? 'Yes' : 'No'],
        ['Insurance covers delivery', row.insurance_confirmed ? 'Confirmed by driver' : 'Not confirmed'],
        ['Background check consent', row.background_check_consent ? 'Yes' : 'No'],
      ]
    : [
        ['Contact', row.contact_name], ['Email', row.email], ['Phone', row.phone], ['Address', `${row.address}, ${row.city}`],
        ['Shop type', CATEGORIES.find((item) => item.id === row.category)?.label || row.category], ['About', row.description || '—'],
        ['Food permit #', row.food_permit_number || '—'],
        ['Live shop', shop ? `${shop.id} · ${shop.active ? 'visible to customers' : 'hidden until they publish'}` : 'Created when approved'],
      ]
  const status = IMMIGRATION_STATUSES.find((item) => item.id === row.immigration_status)?.label
  details.push(['Status in Canada', status ? `${status}${row.permit_expiry ? ` · permit expires ${row.permit_expiry}` : ''}` : 'Not given (older application)'])
  if (row.reviewed_at) details.push([row.status === 'approved' ? 'Approved' : row.status === 'rejected' ? 'Rejected' : 'Last reviewed', when(row.reviewed_at)])
  const docs = Object.entries(row.documents || {})

  return (
    <div className="pt-stack">
      <dl className="pt-dl">{details.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}</dl>
      <div className="pt-stack">
        <strong>Documents</strong>
        {!docs.length ? <span className="pt-muted">No documents uploaded.</span> : null}
        <div className="pt-actions">
          {docs.map(([id, doc]) => <button key={id} type="button" className="pt-btn is-ghost" onClick={() => openDoc(doc.path)}>Open {id.replace(/_/g, ' ')}</button>)}
        </div>
      </div>
      {row.status === 'approved' ? <PayoutAdmin userId={row.user_id} /> : null}
      <label className="pt-field"><span className="pt-label">Note to applicant</span><textarea className="pt-input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Required when rejecting, e.g. “Insurance document is expired.”" /></label>
      {error ? <Notice kind="error">{error}</Notice> : null}
      <div className="pt-actions">
        {row.status !== 'approved' ? <button type="button" className="pt-btn" disabled={busy} onClick={() => decide('approved')}>Approve</button> : null}
        {row.status !== 'rejected' ? <button type="button" className="pt-btn is-ghost" disabled={busy} onClick={() => decide('rejected')}>Reject</button> : null}
        {row.status === 'approved' ? <button type="button" className="pt-btn is-ghost" disabled={busy} onClick={() => decide('suspended')}>Suspend</button> : null}
      </div>
    </div>
  )
}

// Bank and tax numbers are masked; showing them in full needs a reason and is logged.
function PayoutAdmin({ userId }) {
  const [summary, setSummary] = useState(undefined)
  const [full, setFull] = useState(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    supabase.rpc('admin_payout_summary', { p_user: userId }).then(({ data, error: err }) => { if (err) setError(friendlyError(err)); setSummary(data || null) })
  }, [userId])
  async function reveal() {
    setError('')
    const { data, error: err } = await supabase.rpc('admin_reveal_payout', { p_user: userId, p_reason: reason })
    if (err) setError(friendlyError(err)); else setFull(data)
  }
  if (summary === undefined) return null
  return (
    <div className="pt-stack">
      <strong>Payout details</strong>
      {!summary ? <span className="pt-muted">Not added yet. They’re asked for these in their portal after approval.</span> : (
        <>
          <span>{summary.holder} · institution {summary.institution} · account ending {summary.bank_last4} · {summary.tax_kind === 'bn' ? 'BN' : 'SIN'} ending {summary.tax_last3}</span>
          {full ? (
            <dl className="pt-dl">
              <dt>Institution / transit</dt><dd>{full.institution} / {full.transit}</dd>
              <dt>Account</dt><dd>{full.account}</dd>
              <dt>{full.tax_kind === 'bn' ? 'Business number' : 'SIN'}</dt><dd>{full.tax_id}</dd>
            </dl>
          ) : (
            <div className="pt-row pt-row-start pt-wrap">
              <input className="pt-input pt-search" placeholder="Reason, e.g. weekly payout" value={reason} onChange={(e) => setReason(e.target.value)} />
              <button type="button" className="pt-btn is-ghost is-small" disabled={!reason.trim()} onClick={reveal}>Show full numbers</button>
            </div>
          )}
        </>
      )}
      {error ? <Notice kind="error">{error}</Notice> : null}
    </div>
  )
}

function Orders({ orders, onChanged }) {
  const [filter, setFilter] = useState('open')
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const done = ['delivered', 'picked_up', 'cancelled']
  const shown = filter === 'open' ? orders.filter((order) => !done.includes(order.status)) : orders

  async function setStatus(order, status) {
    setBusyId(order.id); setError('')
    const { error: err } = await supabase.rpc('bakery_set_order_status', { p_order: order.id, p_status: status })
    setBusyId('')
    if (err) setError(friendlyError(err))
    else onChanged()
  }

  const next = { new: 'confirmed', confirmed: 'baking', baking: 'ready' }
  return (
    <div className="pt-stack">
      <div className="pt-filters" role="group" aria-label="Filter orders">
        <button type="button" className={filter === 'open' ? 'is-active' : ''} onClick={() => setFilter('open')}>Open · {orders.filter((order) => !done.includes(order.status)).length}</button>
        <button type="button" className={filter === 'all' ? 'is-active' : ''} onClick={() => setFilter('all')}>All · {orders.length}</button>
      </div>
      <p className="pt-muted pt-small">Orders for the 20 demo shops have no bakery owner. You can move them forward here to test the driver flow.</p>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {!shown.length ? <div className="pt-empty"><strong>No orders</strong></div> : null}
      <div className="pt-table" role="table" aria-label="Orders">
        {shown.map((order) => (
          <div key={order.id} className="pt-tr" role="row">
            <span role="cell"><strong>#{order.id.slice(0, 6).toUpperCase()}</strong><br /><span className="pt-muted pt-small">{when(order.created_at)}</span></span>
            <span role="cell">{order.bakery_name}<br /><span className="pt-muted pt-small">{order.customer_name || order.customer_email}</span></span>
            <span role="cell">{order.fulfillment === 'delivery' ? `Delivery${order.driver_name ? ` · ${order.driver_name}` : ''}` : 'Pickup'}<br /><span className="pt-muted pt-small">{order.ready_window}</span></span>
            <span role="cell"><strong>{money(order.total)}</strong></span>
            <span role="cell"><Badge status={order.status} /></span>
            <span role="cell" className="pt-actions">
              {next[order.status] ? <button type="button" className="pt-btn is-small" disabled={busyId === order.id} onClick={() => setStatus(order, next[order.status])}>Mark {next[order.status]}</button> : null}
              {order.status === 'ready' && order.fulfillment === 'pickup' ? <button type="button" className="pt-btn is-small" disabled={busyId === order.id} onClick={() => setStatus(order, 'picked_up')}>Picked up</button> : null}
              {!done.includes(order.status) ? <button type="button" className="pt-btn is-small is-ghost" disabled={busyId === order.id} onClick={() => setStatus(order, 'cancelled')}>Cancel</button> : null}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}

function AdminMessages({ conversations, reload }) {
  const [open, setOpen] = useState(null)
  if (open) {
    return <ChatThread conversationId={open.id} side="bakery" title={`${open.customer_name || 'Customer'} → ${open.bakery_name}`} subtitle="You're replying as the shop" onBack={() => { setOpen(null); reload() }} placeholder={`Reply as ${open.bakery_name}`} />
  }
  return (
    <div className="pt-stack">
      <p className="pt-muted">Every customer chat. Demo shops have no owner, so answer their customers here. Your replies show as the shop.</p>
      <ConversationList conversations={conversations} side="admin" onOpen={setOpen} empty="No messages yet." />
    </div>
  )
}

function licenceDays(date) {
  if (!date) return null
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Vancouver' })
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000)
}

// Shows on each driver row: a recent licence renewal (to double-check the new photos), or an expiry coming up.
function LicenceFlag({ row }) {
  const days = licenceDays(row.licence_expiry)
  const renewed = row.licence_renewed_at && Date.now() - new Date(row.licence_renewed_at).getTime() < 14 * 86400000
  const flags = []
  if (renewed) flags.push(<span key="r" className="pt-flag is-info">Licence renewed {when(row.licence_renewed_at)}: check the new photos</span>)
  if (days != null && days < 0) flags.push(<span key="e" className="pt-flag is-bad">Licence expired</span>)
  else if (days != null && days <= 30) flags.push(<span key="s" className="pt-flag is-warn">Licence expires in {days} day{days === 1 ? '' : 's'}</span>)
  return flags.length ? <><br />{flags}</> : null
}

function AdminSettings({ liveCount }) {
  const [settings, setSettings] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const { data, error: err } = await supabase.from('app_settings').select('key, value')
    if (err) setError(friendlyError(err))
    setSettings(Object.fromEntries((data || []).map((row) => [row.key, row.value])))
  }, [])
  useEffect(() => { load() }, [load])
  const on = (key, fallback) => {
    const value = settings?.[key]
    return value == null ? fallback : value === true || value === 'true'
  }
  async function setSetting(key, value) {
    setBusy(true); setError('')
    const { error: err } = await supabase.rpc('admin_set_setting', { p_key: key, p_value: value })
    if (err) setError(friendlyError(err))
    await load()
    setBusy(false)
  }
  if (!settings) return <p className="pt-muted" role="status">Loading…</p>
  const samples = on('show_sample_shops', true)
  return (
    <div className="pt-stack">
      <section className="pt-card pt-stack">
        <div className="pt-row"><h2 className="pt-h2">Sample bakeries</h2><span className={`pt-flag ${samples ? 'is-warn' : 'is-good'}`}>{samples ? 'Showing to customers' : 'Hidden'}</span></div>
        <p className="pt-muted">The 20 sample bakeries show customers how the app works. They are labelled “Preview” and can’t take orders. Hide them once enough real bakeries are live. You have {liveCount} live {liveCount === 1 ? 'bakery' : 'bakeries'} now.</p>
        <button type="button" className={`pt-btn ${samples ? '' : 'is-ghost'}`} disabled={busy} onClick={() => setSetting('show_sample_shops', !samples)}>{samples ? 'Hide sample bakeries' : 'Show sample bakeries again'}</button>
      </section>
      <PromoCodes />
      <BusinessDetails value={settings.invoice_business} busy={busy} onSave={(form) => setSetting('invoice_business', form)} />
      <section className="pt-card pt-stack">
        <div className="pt-row"><h2 className="pt-h2">Text messages</h2><span className={`pt-flag ${on('sms_enabled', false) ? 'is-good' : 'is-warn'}`}>{on('sms_enabled', false) ? 'On' : 'Off'}</span></div>
        <p className="pt-muted">{on('sms_enabled', false) ? 'Phone codes, order updates and licence reminders are being texted.' : 'Off until Twilio is set up. Phone numbers are accepted without a code, and no texts go out.'}</p>
      </section>
      {error ? <Notice kind="error">{error}</Notice> : null}
    </div>
  )
}

function monthKey(date) {
  return new Date(date).toLocaleDateString('en-CA', { timeZone: 'America/Vancouver', year: 'numeric', month: '2-digit' }).slice(0, 7)
}

function Invoices() {
  const [month, setMonth] = useState(() => monthKey(new Date()))
  const [rows, setRows] = useState(null)
  const [business, setBusiness] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    supabase.from('app_settings').select('value').eq('key', 'invoice_business').maybeSingle().then(({ data }) => setBusiness(businessFrom(data?.value)))
  }, [])
  useEffect(() => {
    let live = true
    setRows(null); setError('')
    const [y, m] = month.split('-').map(Number)
    // Vancouver month boundaries, padded a day each side, then filtered exactly below.
    const from = new Date(Date.UTC(y, m - 1, 1) - 86400000).toISOString()
    const to = new Date(Date.UTC(y, m, 1) + 86400000).toISOString()
    supabase.from('orders').select('*').gte('created_at', from).lt('created_at', to).order('created_at', { ascending: true }).limit(5000).then(({ data, error: err }) => {
      if (!live) return
      if (err) setError(friendlyError(err))
      setRows((data || []).filter((o) => monthKey(o.created_at) === month))
    })
    return () => { live = false }
  }, [month])

  const paid = (rows || []).filter((o) => o.status !== 'cancelled')
  const sum = (key) => paid.reduce((acc, o) => acc + Number(o[key] || 0), 0)
  const label = new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' })

  function download() {
    const blob = new Blob([invoicesCsv(rows || [], business)], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `cake-on-the-go-invoices-${month}.csv`
    document.body.appendChild(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="pt-stack">
      <section className="pt-card pt-stack">
        <div className="pt-row">
          <h2 className="pt-h2">Invoices · {label}</h2>
          <input type="month" className="pt-input" style={{ maxWidth: 180 }} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} aria-label="Month" />
        </div>
        {rows ? (
          <div className="pt-stats">
            <div><strong>{paid.length}</strong><span className="pt-muted pt-small">paid orders</span></div>
            <div><strong>{money(sum('total'))}</strong><span className="pt-muted pt-small">collected</span></div>
            <div><strong>{money(sum('tax'))}</strong><span className="pt-muted pt-small">{business?.gst ? 'GST' : 'tax'}</span></div>
            <div><strong>{money(sum('subtotal'))}</strong><span className="pt-muted pt-small">cakes (bakery sales)</span></div>
            <div><strong>{money(sum('driver_pay') + sum('tip'))}</strong><span className="pt-muted pt-small">drivers (pay + tips)</span></div>
          </div>
        ) : null}
        <div className="pt-row">
          <button type="button" className="pt-btn" disabled={!rows || !rows.length} onClick={download}>Download {label} (CSV)</button>
          <span className="pt-muted pt-small">Opens in Excel or Google Sheets. Send it to your accountant each month.</span>
        </div>
      </section>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {!rows ? <p className="pt-muted" role="status">Loading…</p> : !rows.length ? <div className="pt-empty"><strong>No orders in {label}</strong></div> : (
        <div className="pt-table" role="table" aria-label="Invoices">
          {rows.slice().reverse().map((o) => (
            <div key={o.id} className="pt-tr" role="row">
              <span role="cell"><strong>{invoiceNumber(o)}</strong><br /><span className="pt-muted pt-small">{when(o.created_at)}</span></span>
              <span role="cell">{o.customer_name || o.customer_email}<br /><span className="pt-muted pt-small">{o.bakery_name}</span></span>
              <span role="cell">{money(o.total)}<br /><span className="pt-muted pt-small">{o.status === 'cancelled' ? 'Cancelled' : 'Paid'}</span></span>
              <span role="cell"><button type="button" className="pt-btn is-ghost is-small" onClick={() => openInvoice(o, business)}>View / PDF</button></span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function BusinessDetails({ value, onSave, busy }) {
  const [form, setForm] = useState(() => businessFrom(value))
  const [saved, setSaved] = useState(false)
  useEffect(() => { setForm(businessFrom(value)) }, [value])
  const field = (key, label, hint, placeholder) => (
    <label className="pt-field">
      <span className="pt-label">{label}</span>
      <input className="pt-input" value={form[key] || ''} placeholder={placeholder} onChange={(e) => { setSaved(false); setForm({ ...form, [key]: e.target.value }) }} />
      {hint ? <span className="pt-muted pt-small">{hint}</span> : null}
    </label>
  )
  return (
    <section className="pt-card pt-stack">
      <h2 className="pt-h2">Invoice details</h2>
      <p className="pt-muted">Printed at the top of every customer invoice and receipt.</p>
      {field('name', 'Brand name', '', 'Cake on the Go')}
      {field('legal_name', 'Legal business name (optional)', 'Your corporation or registered name, if you have one.', '')}
      {field('address', 'Business address', '', 'Metro Vancouver, BC')}
      {field('email', 'Support email', 'Shown so customers can ask about an order.', 'hello@cakeonthego.com')}
      {field('gst', 'GST number (optional)', 'Only add this once you’re registered for GST. Invoices then label tax as GST and show your number.', '123456789 RT0001')}
      <div className="pt-row">
        <button type="button" className="pt-btn" disabled={busy} onClick={async () => { await onSave(form); setSaved(true) }}>Save invoice details</button>
        {saved ? <span className="pt-muted pt-small">Saved</span> : null}
      </div>
    </section>
  )
}

const PROMO_KINDS = { percent: '% off cakes', amount: '$ off cakes', free_test: 'Test: everything $0 (admins only)' }

function PromoCodes() {
  const [list, setList] = useState(null)
  const [form, setForm] = useState({ code: '', kind: 'percent', value: '10', label: '', once: true, max: '' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(async () => {
    const { data, error: err } = await supabase.rpc('admin_list_promos')
    if (err) setError(friendlyError(err))
    setList(data || [])
  }, [])
  useEffect(() => { load() }, [load])
  async function save(row) {
    setBusy(true); setError('')
    const { error: err } = await supabase.rpc('admin_save_promo', {
      p_code: row.code, p_kind: row.kind, p_value: Number(row.value) || 0, p_label: row.label || '',
      p_active: row.active ?? true, p_once: row.once_per_customer ?? row.once ?? true, p_max: row.max_uses ?? (row.max ? Number(row.max) : null),
    })
    setBusy(false)
    if (err) { setError(friendlyError(err)); return false }
    await load()
    return true
  }
  const describe = (p) => (p.kind === 'percent' ? `${Number(p.value)}% off cakes` : p.kind === 'amount' ? `${money(p.value)} off cakes` : 'Everything $0 · admins only')
  const valid = /^[A-Z0-9_-]{3,24}$/.test(form.code) && (form.kind === 'free_test' || Number(form.value) > 0)
  return (
    <section className="pt-card pt-stack">
      <h2 className="pt-h2">Promo codes</h2>
      <p className="pt-muted">Customers type these at checkout. Use <strong>TESTFREE</strong> while signed in as an admin to place a $0 test order. The bakery sees it marked “Test order, no need to bake”.</p>
      {!list ? <p className="pt-muted">Loading…</p> : list.length ? (
        <div className="pt-table" role="table" aria-label="Promo codes">
          {list.map((p) => (
            <div key={p.code} className="pt-tr" role="row">
              <span role="cell"><strong>{p.code}</strong><br /><span className="pt-muted pt-small">{p.label || describe(p)}</span></span>
              <span role="cell">{describe(p)}<br /><span className="pt-muted pt-small">{p.once_per_customer ? 'Once per customer' : 'Unlimited per customer'}{p.max_uses ? ` · max ${p.max_uses}` : ''}</span></span>
              <span role="cell">Used {p.uses}×<br /><span className={`pt-flag ${p.active ? 'is-good' : 'is-warn'}`}>{p.active ? 'On' : 'Off'}</span></span>
              <span role="cell"><button type="button" className="pt-btn is-ghost is-small" disabled={busy} onClick={() => save({ ...p, active: !p.active })}>{p.active ? 'Turn off' : 'Turn on'}</button></span>
            </div>
          ))}
        </div>
      ) : <div className="pt-empty"><strong>No codes yet</strong></div>}
      <h3 className="pt-label">New code</h3>
      <div className="pt-grid-2">
        <label className="pt-field"><span className="pt-label">Code</span><input className="pt-input" value={form.code} placeholder="WELCOME10" onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24) })} /></label>
        <label className="pt-field"><span className="pt-label">Type</span>
          <select className="pt-input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            {Object.entries(PROMO_KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        {form.kind !== 'free_test' ? <label className="pt-field"><span className="pt-label">{form.kind === 'percent' ? 'Percent off' : 'Dollars off'}</span><input className="pt-input" inputMode="decimal" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value.replace(/[^\d.]/g, '') })} /></label> : null}
        <label className="pt-field"><span className="pt-label">Shown to customer (optional)</span><input className="pt-input" value={form.label} placeholder="10% off your first cake" onChange={(e) => setForm({ ...form, label: e.target.value })} /></label>
        <label className="pt-field"><span className="pt-label">Total uses allowed (optional)</span><input className="pt-input" inputMode="numeric" value={form.max} placeholder="No limit" onChange={(e) => setForm({ ...form, max: e.target.value.replace(/\D/g, '') })} /></label>
        <label className="pt-check"><input type="checkbox" checked={form.once} onChange={(e) => setForm({ ...form, once: e.target.checked })} /> Each customer can use it once</label>
      </div>
      <div className="pt-row"><button type="button" className="pt-btn" disabled={busy || !valid} onClick={async () => { if (await save(form)) setForm({ code: '', kind: 'percent', value: '10', label: '', once: true, max: '' }) }}>Add code</button></div>
      {error ? <Notice kind="error">{error}</Notice> : null}
    </section>
  )
}
