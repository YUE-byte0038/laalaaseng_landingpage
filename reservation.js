const RESERVATION_CONFIG = {
  apiViewedUrl: 'https://api.laalaaseng.com/api/viewed',
  apiPaidUrl: 'https://api.laalaaseng.com/api/paid',
  stripeCheckoutUrl: 'https://buy.stripe.com/00w6oHgEZ0xQ6ru1ABdjO04',
  storageKey: 'laalaaseng_funnel_ctx',
  utmKeys: ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'],
  requestTimeoutMs: 3500,
};

const reserveButton = document.querySelector('.reserve-button');
const statusEl = document.querySelector('.reserve-status');

function setStatus(message) {
  if (!statusEl) return;
  statusEl.textContent = message;
  statusEl.hidden = !message;
}

function getContext() {
  const params = new URLSearchParams(location.search);
  let stored = {};
  try {
    stored = JSON.parse(sessionStorage.getItem(RESERVATION_CONFIG.storageKey) || '{}') || {};
  } catch (_) {}

  const email = (params.get('email') || stored.email || '').trim().toLowerCase();
  const utm = {};
  for (const key of RESERVATION_CONFIG.utmKeys) {
    utm[key] = (params.get(key) || stored.utm?.[key] || '').trim();
  }

  const sessionId = (params.get('session_id') || '').trim();
  const paidFlag =
    params.get('paid') === '1' ||
    params.get('checkout') === 'success' ||
    Boolean(sessionId);

  return { email, utm, paidFlag, sessionId };
}

function saveContext(ctx) {
  try {
    sessionStorage.setItem(
      RESERVATION_CONFIG.storageKey,
      JSON.stringify({ email: ctx.email, utm: ctx.utm })
    );
  } catch (_) {}
}

async function postJson(url, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), RESERVATION_CONFIG.requestTimeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
      keepalive: true,
    });
    return res.ok;
  } catch (_) {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const PURCHASE_TRACKED_PREFIX = 'laalaaseng_ga4_purchase_';

function hasTrackedPurchase(key) {
  try {
    if (localStorage.getItem(key) === '1') return true;
  } catch (_) {}
  try {
    if (sessionStorage.getItem(key) === '1') return true;
  } catch (_) {}
  return false;
}

function markPurchaseTracked(key) {
  try {
    localStorage.setItem(key, '1');
  } catch (_) {}
  try {
    sessionStorage.setItem(key, '1');
  } catch (_) {}
}

function trackPurchase(ctx) {
  if (typeof gtag !== 'function') return;
  const dedupId = ctx.sessionId || ctx.email || 'confirmed';
  const storageKey = `${PURCHASE_TRACKED_PREFIX}${dedupId}`;
  if (hasTrackedPurchase(storageKey)) return;

  const eventParams = {
    currency: 'USD',
    value: 5.00,
    items: [
      {
        item_id: 'spinwork_vip_deposit',
        item_name: 'SPINWORK $5 VIP Reservation Deposit',
        price: 5.00,
        quantity: 1,
      },
    ],
  };
  if (ctx.sessionId) {
    eventParams.transaction_id = ctx.sessionId;
  }

  try {
    gtag('event', 'purchase', eventParams);
    markPurchaseTracked(storageKey);
  } catch (_) {}
}

async function reportPaid(ctx) {
  trackPurchase(ctx);
  if (!ctx.email) {
    setStatus('Reservation confirmed. Thank you for locking in your spot.');
    return;
  }
  const ok = await postJson(RESERVATION_CONFIG.apiPaidUrl, {
    email: ctx.email,
    source: ctx.utm.utm_source || '',
    campaign: ctx.utm.utm_campaign || '',
    utm: ctx.utm,
    session_id: ctx.sessionId || '',
    page_url: location.href,
    paid_at: new Date().toISOString(),
  });
  if (ok) {
    setStatus(`Reservation confirmed for ${ctx.email}. Status updated to paid.`);
  } else {
    setStatus(`Reservation confirmed for ${ctx.email}.`);
  }
}

async function reportViewed(ctx) {
  if (!ctx.email) {
    setStatus('Viewing launch reservation details.');
    return;
  }
  const ok = await postJson(RESERVATION_CONFIG.apiViewedUrl, {
    email: ctx.email,
    source: ctx.utm.utm_source || '',
    campaign: ctx.utm.utm_campaign || '',
    utm: ctx.utm,
    page_url: location.href,
    viewed_at: new Date().toISOString(),
  });
  if (ok) {
    setStatus(`Launch alert active for ${ctx.email}. Ready to lock in $5 reservation.`);
  } else {
    setStatus(`Launch alert active for ${ctx.email}.`);
  }
}

const ctx = getContext();
if (ctx.email) {
  saveContext(ctx);
}

if (ctx.paidFlag) {
  void reportPaid(ctx);
} else {
  void reportViewed(ctx);
}

reserveButton?.addEventListener('click', () => {
  const checkoutBase = (RESERVATION_CONFIG.stripeCheckoutUrl || '').trim();
  if (!checkoutBase) {
    setStatus('Stripe checkout link is not configured yet. Please add stripeCheckoutUrl in reservation.js.');
    return;
  }
  const url = new URL(checkoutBase, location.href);
  if (ctx.email) url.searchParams.set('prefilled_email', ctx.email);
  for (const key of RESERVATION_CONFIG.utmKeys) {
    if (ctx.utm[key]) url.searchParams.set(key, ctx.utm[key]);
  }
  if (reserveButton instanceof HTMLButtonElement) {
    reserveButton.disabled = true;
  }
  setStatus('Redirecting to Stripe checkout...');
  window.location.assign(url.toString());
});
