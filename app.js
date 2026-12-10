import { mountSections } from './body-data.js?v=complete';
import { playIntro } from './intro.js?v=scene-settle';
import { introData } from './intro-data.js?v=scene-settle';
import { defaultValues, fields } from './fields.js';
import { createMedia, openingImage } from './media.js';

// === 漏斗与主备双写配置 ===
const FUNNEL_CONFIG = {
  apiLeadUrl: 'https://api.laalaaseng.com/api/lead',
  linkBUrl: 'https://script.google.com/macros/s/AKfycbwKkoz0XrmxaVmQn2gTXTAbnwjA9zAu6k8VEltGAdFUMnbM6mLJw_iF4gUz_JtueAVf/exec',
  enableLinkB: true,
  reservationPage: './reservation.html',
  storageKey: 'laalaaseng_funnel_ctx',
  utmKeys: ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'],
  requestTimeoutMs: 3500,
};

const mobileLayout = matchMedia('(max-width: 767px)');
const embedded = window.parent !== window && new URLSearchParams(location.search).has('editor');
const sections = document.querySelector('#sections');
const heroPhoto = document.querySelector('[data-hero-photo]');
let values = { ...defaultValues };
let bodyKey;
let photoKey;
let measuring;
let draftReceived = false;

function extractUtmParams() {
  const params = new URLSearchParams(location.search);
  const utm = {};
  for (const key of FUNNEL_CONFIG.utmKeys) {
    const val = (params.get(key) || '').trim();
    utm[key] = val;
  }
  return utm;
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function setFormStatus(form, message, isError = false) {
  let statusEl = form.querySelector('.form-status');
  if (!statusEl) {
    statusEl = document.createElement('p');
    statusEl.className = 'form-status';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    form.append(statusEl);
  }
  statusEl.textContent = message;
  statusEl.dataset.state = isError ? 'error' : 'info';
}

function ensureHoneypot(form) {
  let hp = form.querySelector('input[name="website_hp"]');
  if (!hp) {
    hp = document.createElement('input');
    hp.type = 'text';
    hp.name = 'website_hp';
    hp.tabIndex = -1;
    hp.autocomplete = 'off';
    hp.setAttribute('aria-hidden', 'true');
    Object.assign(hp.style, {
      position: 'absolute',
      left: '-9999px',
      width: '1px',
      height: '1px',
      opacity: '0',
      pointerEvents: 'none',
    });
    form.append(hp);
  }
  return hp;
}

async function postJsonWithTimeout(
  url,
  payload,
  timeoutMs = FUNNEL_CONFIG.requestTimeoutMs,
  contentType = 'application/json'
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
      keepalive: true,
    });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, status: 0, error: err };
  } finally {
    clearTimeout(timer);
  }
}

function trackGenerateLead() {
  if (typeof gtag !== 'function') return Promise.resolve();
  return new Promise(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    try {
      gtag('event', 'generate_lead', {
        currency: 'USD',
        value: 0,
        lead_source: 'landing_page',
        transport_type: 'beacon',
        event_callback: done,
      });
    } catch (_) {
      done();
      return;
    }
    setTimeout(done, 250);
  });
}

function buildReservationUrl(email, utm) {
  const nextParams = new URLSearchParams();
  if (embedded) {
    const current = new URLSearchParams(location.search);
    for (const [k, v] of current.entries()) nextParams.set(k, v);
  }
  nextParams.set('email', email);
  for (const key of FUNNEL_CONFIG.utmKeys) {
    if (utm[key]) nextParams.set(key, utm[key]);
  }
  const qs = nextParams.toString();
  return `${FUNNEL_CONFIG.reservationPage}${qs ? `?${qs}` : ''}`;
}

function filePath(name) {
  return typeof name === 'string' && /^assets\/[A-Za-z0-9][\w.-]*$/.test(name);
}

function mergeValues(input) {
  const result = { ...defaultValues };
  for (const field of fields) {
    const value = input[field.id];
    if (field.type === 'text' && typeof value === 'string') result[field.id] = value;
    if (field.type === 'media' && field.id.startsWith('body-') && value?.kind === 'youtube'
        && typeof value.src === 'string' && /^[\w-]{11}$/.test(value.src)) {
      result[field.id] = { kind: 'youtube', src: value.src };
    }
    if (field.type === 'media' && filePath(value?.src)
      && (value.kind === 'image' || (!field.imageOnly && value.kind === 'video' && (!field.posterRequired || filePath(value.poster))))) {
      result[field.id] = { src: value.src, kind: value.kind, ...(filePath(value.poster) ? { poster: value.poster } : {}) };
    }
  }
  return result;
}

function reportOverflow() {
  if (!embedded) return;
  cancelAnimationFrame(measuring);
  measuring = requestAnimationFrame(() => {
    const ids = [];
    for (const el of document.querySelectorAll('[data-editable-id]')) {
      const id = el.dataset.editableId;
      if (typeof values[id] !== 'string' || values[id] === defaultValues[id]) continue;
      const box = el.getBoundingClientRect();
      let overflow = el.scrollHeight > el.clientHeight + 2 || el.scrollWidth > el.clientWidth + 2;
      const text = el.firstElementChild;
      if (el.dataset.nodeId && text) {
        overflow ||= text.getBoundingClientRect().top < box.top - 2 || text.getBoundingClientRect().bottom > box.bottom + 2;
      }
      if (id === 'hero-title') {
        const paragraph = document.querySelector('[data-editable-id="hero-description"]').getBoundingClientRect();
        overflow ||= box.bottom > paragraph.top + 2 || box.right > innerWidth - 12;
      } else if (id === 'hero-description') {
        overflow ||= box.bottom > document.querySelector('[data-hero-signup]').getBoundingClientRect().top + 2;
      } else if (id === 'hero-signup-top' || id === 'hero-signup-tail') {
        const caption = document.querySelector('.signup-caption').getBoundingClientRect();
        const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
        overflow ||= box.right > caption.right + 2 || box.height > lineHeight + 2;
      }
      if (overflow) ids.push(id);
    }
    parent.postMessage({ type: 'laalaaseng-overflow', ids }, location.origin);
  });
}

function updatePage() {
  const device = mobileLayout.matches ? 'mobile' : 'desktop';
  const logo = hero.querySelector('[data-hero-logo]');
  logo.dataset.editableId = 'hero-logo-' + device;
  const logoPicture = logo.querySelector('picture');
  updateAttribute(logoPicture.querySelector('img'), 'src', values['hero-logo-desktop'].src);
  updateAttribute(logoPicture.querySelector('source'), 'srcset', values['hero-logo-mobile'].src);
  updateAttribute(hero.querySelector('[data-editable-id="hero-kickstarter"]'), 'src', values['hero-kickstarter'].src);
  for (const el of hero.querySelectorAll('[data-editable-id]')) {
    const id = el.dataset.editableId;
    const value = values[id];
    if (typeof value !== 'string') continue;
    if (el.tagName === 'INPUT') el.placeholder = value;
    else if (id === 'hero-title') {
      const lines = value.split('\n');
      el.replaceChildren();
      for (const [index, line] of lines.entries()) {
        if (index) el.append(document.createElement('br'));
        el.append(document.createTextNode(line));
      }
    } else if (id === 'hero-signup-offer') {
      const [before, savings, after] = value.match(/^([\s\S]*?)(\$163\b)([\s\S]*)$/)?.slice(1) ?? [value];
      el.textContent = before;
      el.hidden = !value;
      if (savings) {
        const emphasis = document.createElement('strong');
        emphasis.textContent = savings;
        el.append(emphasis, after);
      }
    } else el.textContent = value;
  }
  const media = values['hero-media'];
  const nextPhoto = JSON.stringify(media);
  if (photoKey !== nextPhoto) {
    const replaced = media.kind !== 'image' || media.src !== defaultValues['hero-media'].src;
    heroPhoto.toggleAttribute('data-replaced', replaced);
    if (replaced || photoKey !== undefined) {
      heroPhoto.replaceChildren(createMedia(media, { alt: 'SPINWORK product showcase' }));
    }
    photoKey = nextPhoto;
  }
  const content = Object.entries(values).filter(([id]) => id.startsWith('body-' + device + '-'));
  const nextBody = device + JSON.stringify(content);
  if (bodyKey !== nextBody) {
    mountSections(sections, mobileLayout.matches, Object.fromEntries(content), embedded);
    bodyKey = nextBody;
  }
  for (const form of document.querySelectorAll('[data-preview-form]')) {
    ensureHoneypot(form);
  }
  reportOverflow();
}

function updateAttribute(node, attribute, value) {
  if (node.getAttribute(attribute) !== value) node.setAttribute(attribute, value);
}

document.addEventListener('submit', async event => {
  const form = event.target;
  if (!form.matches('[data-preview-form]')) return;
  event.preventDefault();

  const hp = ensureHoneypot(form);
  if (hp.value.trim() !== '') {
    window.location.assign(FUNNEL_CONFIG.reservationPage);
    return;
  }

  const emailInput = form.querySelector('input[type="email"], input[name="email"]');
  const email = (emailInput?.value || '').trim().toLowerCase();
  if (!isValidEmail(email)) {
    setFormStatus(form, 'Please enter a valid email address.', true);
    emailInput?.focus();
    return;
  }

  const submitBtn = form.querySelector('button[type="submit"]');
  if (submitBtn) submitBtn.disabled = true;
  setFormStatus(form, 'Saving your spot...');

  const utm = extractUtmParams();
  const formLocation = form.closest('footer') ? 'footer' : 'hero';
  const payload = {
    email,
    source: utm.utm_source || 'direct',
    campaign: utm.utm_campaign || '',
    utm,
    page_url: location.href,
    form_location: formLocation,
    submitted_at: new Date().toISOString(),
  };

  try {
    sessionStorage.setItem(FUNNEL_CONFIG.storageKey, JSON.stringify({ email, utm }));
  } catch (_) {}

  const targetUrl = buildReservationUrl(email, utm);

  // 1. 并发请求主链路（SQLite）
  const reqPrimary = postJsonWithTimeout(
    FUNNEL_CONFIG.apiLeadUrl,
    payload,
    FUNNEL_CONFIG.requestTimeoutMs,
    'application/json'
  );

  // 2. 并发双写一份全量记录到 Google Sheets（text/plain 绕过 CORS 预检）
  const hasBackup =
    FUNNEL_CONFIG.enableLinkB &&
    FUNNEL_CONFIG.linkBUrl &&
    !FUNNEL_CONFIG.linkBUrl.includes('PLACEHOLDER');

  const reqBackup = hasBackup
    ? postJsonWithTimeout(
        FUNNEL_CONFIG.linkBUrl,
        {
          ...payload,
          status: 'lead_mirror',
          mirror_mode: 'dual_write',
        },
        FUNNEL_CONFIG.requestTimeoutMs,
        'text/plain;charset=utf-8'
      )
    : Promise.resolve({ ok: false, status: 0 });

  const [resA, resB] = await Promise.all([reqPrimary, reqBackup]);

  // 400 校验错误：直接提示用户修改
  if (resA.status === 400) {
    if (submitBtn) submitBtn.disabled = false;
    setFormStatus(form, 'Please check your email address and try again.', true);
    emailInput?.focus();
    return;
  }

  // 主库或 Google Sheet 任意一边写入成功，立即跳转
  if (resA.ok || resB.ok) {
    if (resA.ok) {
      await trackGenerateLead();
    }
    window.location.assign(targetUrl);
    return;
  }

  // 主备均未成功时仍放行跳转至二级页，避免卡住用户
  if (submitBtn) submitBtn.disabled = false;
  setFormStatus(form, 'Could not save right now. Redirecting to reservation...', true);
  setTimeout(() => window.location.assign(targetUrl), 350);
});

const stage = document.querySelector('#intro');
const hero = document.querySelector('[data-hero]');
const reveal = () => document.documentElement.classList.remove('preview-loading');
let playing = false;
let playback;
let smoothScrollPreview = new URLSearchParams(location.search).get('scroll') === 'smooth';
const desktopScroll = matchMedia('(min-width: 768px) and (any-pointer: fine)');
const reducedScroll = matchMedia('(prefers-reduced-motion: reduce)');
let lenis;
let lenisModule;

function releaseSmoothScroll() {
  lenis?.destroy();
  lenis = undefined;
}

function canSmoothScroll() {
  return desktopScroll.matches && (smoothScrollPreview || !reducedScroll.matches);
}

async function syncSmoothScroll() {
  if (playing || !canSmoothScroll()) {
    releaseSmoothScroll();
    return;
  }
  lenisModule ??= import('./vendor/lenis-1.3.29/lenis.mjs').catch(() => null);
  const library = await lenisModule;
  if (!library || playing || !canSmoothScroll() || lenis) return;
  lenis = new library.default({
    autoRaf: true,
    lerp: 0.12,
    wheelMultiplier: 1,
    syncTouch: false,
    respectReducedMotion: !smoothScrollPreview,
    allowNestedScroll: true,
    stopInertiaOnNavigate: true,
  });
}

function cancelScrollInertia() {
  if (!lenis) return;
  lenis.stop();
  lenis.start();
}

desktopScroll.addEventListener('change', syncSmoothScroll);
reducedScroll.addEventListener('change', syncSmoothScroll);
hero.querySelector('[data-hero-logo]').addEventListener('click', cancelScrollInertia);

async function playScrollDemo() {
  if (!desktopScroll.matches) return;
  if (!smoothScrollPreview) {
    smoothScrollPreview = true;
    releaseSmoothScroll();
  }
  playback?.abort();
  await new Promise(requestAnimationFrame);
  await syncSmoothScroll();
  if (!lenis) return;
  cancelScrollInertia();
  const target = window.scrollY < hero.offsetHeight / 2 ? sections : hero;
  lenis.scrollTo(target, { duration: 1.3, lerp: 0, easing: t => t * t * (3 - 2 * t) });
}

function openingFor(device) {
  const series = introData[device];
  const desktop = device === 'desktop';
  const mediaId = desktop ? 'hero-media' : 'mobile-opening-media';
  const media = values[mediaId];
  const photo = openingImage(media);
  const copy = {
    headline: values['hero-title'],
    description: values['hero-description'],
    signup0: values['hero-signup-top'] + '\n                                 ' + values['hero-signup-tail'],
  };
  const isEdited = {
    headline: copy.headline !== defaultValues['hero-title'],
    description: copy.description !== defaultValues['hero-description'],
    signup0: values['hero-signup-top'] !== defaultValues['hero-signup-top'] || values['hero-signup-tail'] !== defaultValues['hero-signup-tail'],
  };
  const layers = series.layers.filter(layer => !desktop || (layer.id !== 'signup3' && layer.id !== 'signup5')).map(layer => {
    if (desktop && layer.id === 'signup4') return { id: layer.id, type: 'input', text: values['hero-email'] };
    if (desktop && layer.id === 'signup2') return { id: layer.id, type: 'button', text: values['hero-signup-button'] };
    if (layer.id === 'photo' && photo && photo !== layer.src) return { ...layer, src: photo, fit: 'cover' };
    if (layer.id === 'nav') return { ...layer, src: values['hero-logo-' + device].src, fit: 'contain' };
    if (layer.id === 'signup1') return { ...layer, src: values['hero-kickstarter'].src, fit: 'contain' };
    if (desktop && layer.id === 'description') {
      return { ...layer, text: copy.description, style: { ...layer.style, whiteSpace: 'normal' } };
    }
    if (!isEdited[layer.id]) return layer;
    const text = !desktop && layer.id === 'headline' ? copy.headline.replaceAll('\n', '\n\n') : copy[layer.id];
    return { ...layer, text };
  });
  if (!desktop) return { ...series, layers };

  const offer = hero.querySelector('.signup-offer');
  if (!offer.hidden) layers.push({
    id: 'signup-offer', type: 'text', content: offer,
    initial: { x: 106, y: 623, width: 297, height: 36, opacity: 0, fill: '#000', fontSize: 15, lineHeight: 18, letterSpacing: -0.15, fontWeight: 700 },
    style: { whiteSpace: 'pre-line' },
  });
  const frames = series.frames.map(frame => {
    const frameLayers = { ...frame.layers };
    const description = frameLayers.description;
    if (description?.fontSize) {
      const scale = description.fontSize / 18;
      frameLayers.description = { ...description, width: 334 * scale, letterSpacing: -.18 * scale };
    }
    const opacity = frameLayers.signup2?.opacity;
    if (opacity !== undefined && !offer.hidden) frameLayers['signup-offer'] = { opacity };
    return { ...frame, layers: frameLayers };
  });
  return { ...series, layers, frames, settleFrom: 2961 };
}

async function startIntro(requested = false) {
  if (playing) return;
  playing = true;
  releaseSmoothScroll();
  if (requested) window.scrollTo(0, 0);
  playback = new AbortController();
  try {
    const animation = openingFor(mobileLayout.matches ? 'mobile' : 'desktop');
    const complete = playIntro(stage, animation, { hero, requested, signal: playback.signal });
    reveal();
    await complete;
  } catch (error) {
    stage.hidden = true;
    console.error('Unable to play the opening animation.', error);
  } finally {
    reveal();
    playing = false;
    playback = undefined;
    void syncSmoothScroll();
  }
}

mobileLayout.addEventListener('change', updatePage);
if (embedded) {
  document.documentElement.classList.add('editing-preview');
  document.addEventListener('click', event => {
    if (event.target.closest('video[controls]')) return;
    if (event.target.closest('button[type="submit"]')) return;
    const target = event.target.closest('[data-editable-id]');
    if (!target) return;
    event.preventDefault();
    parent.postMessage({ type: 'laalaaseng-select-field', id: target.dataset.editableId }, location.origin);
  });
  window.addEventListener('resize', reportOverflow);
  document.fonts.ready.then(reportOverflow);
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== parent) return;
    if (event.data?.type === 'laalaaseng-replay') void startIntro(true);
    if (event.data?.type === 'laalaaseng-scroll-demo') void playScrollDemo();
    if (event.data?.type === 'laalaaseng-replay-benefits') {
      const rows = [...sections.querySelectorAll('.benefit-roll-line')].map(line => line.parentElement);
      if (rows.length === 0) return;
      playback?.abort();
      rows.forEach(row => { row.dataset.benefitReplay = ''; });
      cancelScrollInertia();
      rows[0].scrollIntoView({ block: 'center', behavior: 'instant' });
      requestAnimationFrame(() => {
        rows.forEach((row, index) => {
          row.dispatchEvent(new CustomEvent('benefit-preview', { detail: { delay: 160 + index * 90, requested: true } }));
        });
      });
    }
    if (event.data?.type === 'laalaaseng-preview' && event.data.values && typeof event.data.values === 'object') {
      playback?.abort();
      draftReceived = true;
      values = mergeValues(event.data.values);
      updatePage();
    }
  });
}
try {
  const response = await fetch('./project.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('Unable to load saved content.');
  const project = await response.json();
  if (!draftReceived) values = mergeValues(Object.fromEntries(project.fields.map(({ id, value }) => [id, value])));
} catch (error) {
  console.error(error);
}
updatePage();
if (embedded) parent.postMessage({ type: 'laalaaseng-ready' }, location.origin);

const atHomepage = !location.hash || location.hash === '#home';
if (!embedded && atHomepage && window.scrollY < 20) {
  void startIntro(true);
} else {
  reveal();
  void syncSmoothScroll();
}
for (const form of document.querySelectorAll('[data-preview-form]')) {
  ensureHoneypot(form);
}
