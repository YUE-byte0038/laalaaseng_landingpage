const CHECKOUT_CONFIG = {
  apiBaseUrl: 'https://api.laalaaseng.com',
  storageKey: 'laalaaseng_funnel_ctx',
  utmKeys: ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'],
  vipCommunityUrl: 'https://www.facebook.com/groups/spinworkvip',
  vipCommunityLabel: 'Join VIP Community →',
};

const PURCHASE_TRACKED_PREFIX = 'laalaaseng_ga4_purchase_';
const els = {
  sandboxBanner: document.getElementById('sandbox-banner'),
  checkoutView: document.getElementById('checkout-view'),
  successView: document.getElementById('success-view'),
  successEmail: document.getElementById('success-email'),
  vipCommunityBtn: document.getElementById('vip-community-btn'),
  vipCommunitySoon: document.getElementById('vip-community-soon'),
  form: document.getElementById('payment-form'),
  emailInput: document.getElementById('checkout-email'),
  paypalSection: document.getElementById('paypal-section'),
  paypalContainer: document.getElementById('paypal-button-container'),
  loadingEl: document.getElementById('payment-element-loading'),
  submitBtn: document.getElementById('submit-button'),
  submitLabel: document.getElementById('submit-label'),
  messageEl: document.getElementById('payment-message'),
};

let stripeInstance = null;
let stripeElements = null;
let currentPaymentIntentId = '';

function getContext() {
  const params = new URLSearchParams(location.search);
  let stored = {};
  try { stored = JSON.parse(sessionStorage.getItem(CHECKOUT_CONFIG.storageKey) || '{}') || {}; } catch (_) {}
  const email = (params.get('email') || stored.email || '').trim().toLowerCase();
  const utm = {};
  for (const key of CHECKOUT_CONFIG.utmKeys) utm[key] = (params.get(key) || stored.utm?.[key] || '').trim();
  return {
    email, utm,
    redirectStatus: (params.get('redirect_status') || '').trim(),
    paymentIntent: (params.get('payment_intent') || '').trim(),
  };
}

function saveContext(ctx) {
  try { sessionStorage.setItem(CHECKOUT_CONFIG.storageKey, JSON.stringify({ email: ctx.email, utm: ctx.utm })); } catch (_) {}
}

function showMessage(text) {
  if (!els.messageEl) return;
  els.messageEl.textContent = text;
  els.messageEl.hidden = !text;
}

function setLoading(isLoading, label = 'Reserve for US$5') {
  if (els.submitBtn) els.submitBtn.disabled = isLoading;
  if (els.submitLabel) els.submitLabel.textContent = isLoading ? 'Processing...' : label;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function trackPurchase(email, transactionId) {
  if (typeof gtag !== 'function') return;
  const key = `${PURCHASE_TRACKED_PREFIX}${transactionId || email || 'confirmed'}`;
  try { if (localStorage.getItem(key) === '1' || sessionStorage.getItem(key) === '1') return; } catch (_) {}
  const params = {
    currency: 'USD',
    value: 5.0,
    items: [{ item_id: 'spinwork_vip_deposit', item_name: 'SPINWORK $5 VIP Reservation Deposit', price: 5.0, quantity: 1 }],
  };
  if (transactionId) params.transaction_id = transactionId;
  try {
    gtag('event', 'purchase', params);
    localStorage.setItem(key, '1');
    sessionStorage.setItem(key, '1');
  } catch (_) {}
}

async function notifyPaidFallback(ctx, email, transactionId, provider) {
  if (!email) return;
  try {
    await fetch(`${CHECKOUT_CONFIG.apiBaseUrl}/api/paid`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email,
        source: ctx.utm.utm_source || provider || 'checkout',
        campaign: ctx.utm.utm_campaign || '',
        utm: ctx.utm,
        session_id: transactionId || '',
        page_url: location.href,
        paid_at: new Date().toISOString(),
      }),
      keepalive: true,
    });
  } catch (_) {}
}

function renderSuccess(ctx, email, transactionId, provider = 'stripe') {
  trackPurchase(email, transactionId);
  void notifyPaidFallback(ctx, email, transactionId, provider);
  if (els.checkoutView) els.checkoutView.hidden = true;
  if (els.successView) els.successView.hidden = false;
  if (els.successEmail) els.successEmail.textContent = email || 'your email';
  if (CHECKOUT_CONFIG.vipCommunityUrl && els.vipCommunityBtn) {
    els.vipCommunityBtn.href = CHECKOUT_CONFIG.vipCommunityUrl;
    els.vipCommunityBtn.textContent = CHECKOUT_CONFIG.vipCommunityLabel;
    els.vipCommunityBtn.hidden = false;
    if (els.vipCommunitySoon) els.vipCommunitySoon.hidden = true;
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true; s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
}

async function mountPayPal(clientId, ctx) {
  if (!clientId || !els.paypalSection || !els.paypalContainer) return;
  try {
    await loadScript(`https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(clientId)}&currency=USD&intent=capture&disable-funding=card,credit`);
    if (!window.paypal) return;
    els.paypalSection.hidden = false;
    window.paypal.Buttons({
      style: { layout: 'horizontal', color: 'gold', shape: 'pill', label: 'paypal', height: 46, tagline: false },
      createOrder: async () => {
        showMessage('');
        const email = (els.emailInput?.value || ctx.email || '').trim().toLowerCase();
        if (!isValidEmail(email)) {
          showMessage('Please enter a valid email address before paying with PayPal.');
          els.emailInput?.focus();
          throw new Error('Invalid email');
        }
        ctx.email = email; saveContext(ctx);
        const res = await fetch(`${CHECKOUT_CONFIG.apiBaseUrl}/api/paypal/create-order`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, utm: ctx.utm }),
        });
        const data = await res.json();
        if (!res.ok || !data.id) throw new Error(data.error || 'Unable to start PayPal checkout.');
        return data.id;
      },
      onApprove: async (data) => {
        const email = (els.emailInput?.value || ctx.email || '').trim().toLowerCase();
        const res = await fetch(`${CHECKOUT_CONFIG.apiBaseUrl}/api/paypal/capture-order`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ order_id: data.orderID, email, utm: ctx.utm }),
        });
        const result = await res.json();
        if (!res.ok || result.status !== 'COMPLETED') {
          showMessage(result.error || 'PayPal payment could not be completed.');
          return;
        }
        renderSuccess(ctx, email, result.capture_id || data.orderID, 'paypal');
      },
      onError: (err) => {
        if (err && err.message === 'Invalid email') return;
        showMessage('PayPal checkout encountered an error. You can try again or pay by card below.');
      },
    }).render('#paypal-button-container');
  } catch (_) { els.paypalSection.hidden = true; }
}

async function initCheckout() {
  const ctx = getContext();
  if (ctx.email) { saveContext(ctx); if (els.emailInput) els.emailInput.value = ctx.email; }
  if (ctx.redirectStatus === 'succeeded' && ctx.paymentIntent) {
    renderSuccess(ctx, ctx.email, ctx.paymentIntent, 'stripe');
    return;
  }

  try {
    const res = await fetch(`${CHECKOUT_CONFIG.apiBaseUrl}/api/create-payment-intent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ctx.email, utm: ctx.utm }),
    });
    const data = await res.json();
    if (!res.ok || !data.client_secret || !data.publishable_key) throw new Error(data.error || 'Payment service unavailable.');
    if (data.mode === 'sandbox' || data.mode === 'test') { if (els.sandboxBanner) els.sandboxBanner.hidden = false; }
    currentPaymentIntentId = data.payment_intent_id || '';

    stripeInstance = window.Stripe(data.publishable_key);
    stripeElements = stripeInstance.elements({
      clientSecret: data.client_secret,
      appearance: {
        theme: 'stripe',
        variables: {
          colorPrimary: '#e74600', colorBackground: '#ffffff', colorText: '#1d1d1b',
          fontFamily: '"Rethink Sans", -apple-system, BlinkMacSystemFont, sans-serif',
          borderRadius: '10px', spacingUnit: '4px',
        },
      },
    });
    const paymentElement = stripeElements.create('payment', {
      layout: 'tabs',
      defaultValues: { billingDetails: { email: ctx.email || undefined } },
    });
    paymentElement.on('ready', () => { if (els.loadingEl) els.loadingEl.hidden = true; setLoading(false); });
    paymentElement.mount('#payment-element');

    if (data.paypal_client_id) void mountPayPal(data.paypal_client_id, ctx);
  } catch (err) {
    if (els.loadingEl) els.loadingEl.textContent = err.message || 'Unable to load payment form.';
    showMessage(err.message || 'Unable to initialize payment.');
  }

  els.form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    showMessage('');
    const email = (els.emailInput?.value || '').trim().toLowerCase();
    if (!isValidEmail(email)) {
      showMessage('Please enter a valid email address so we can send your private launch link.');
      els.emailInput?.focus();
      return;
    }
    ctx.email = email; saveContext(ctx);
    if (!stripeInstance || !stripeElements) return;
    setLoading(true);

    if (currentPaymentIntentId) {
      try {
        await fetch(`${CHECKOUT_CONFIG.apiBaseUrl}/api/update-payment-intent-email`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ payment_intent_id: currentPaymentIntentId, email, utm: ctx.utm }),
        });
      } catch (_) {}
    }

    const returnUrl = new URL(location.href);
    returnUrl.searchParams.set('email', email);
    const { error, paymentIntent } = await stripeInstance.confirmPayment({
      elements: stripeElements,
      confirmParams: { return_url: returnUrl.toString(), receipt_email: email, payment_method_data: { billing_details: { email } } },
      redirect: 'if_required',
    });

    if (error) { showMessage(error.message || 'Payment failed.'); setLoading(false); return; }
    if (paymentIntent && paymentIntent.status === 'succeeded') {
      renderSuccess(ctx, email, paymentIntent.id, 'stripe');
    } else {
      showMessage('Payment is processing. Please check your email shortly.');
      setLoading(false);
    }
  });
}

void initCheckout();
