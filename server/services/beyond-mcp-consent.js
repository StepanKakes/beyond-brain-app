/**
 * The page a person sees when an app asks to be let into the brain. It runs on
 * the app's own address, so a login already in the browser is used as is;
 * without one it asks for the same name and password as the app does.
 *
 * Who is asking is only what the app claims about itself, so the page also
 * says where the answer is going to be sent.
 */
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const forScript = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

const STYLE = `
  :root { color-scheme: light dark; --bg: #f6f5f2; --ink: #1d1c1a; --dim: #6b6861; --line: #dedbd4; --card: #fff; --err: #b3261e; }
  @media (prefers-color-scheme: dark) { :root { --bg: #151412; --ink: #ece9e3; --dim: #a09c93; --line: #35322d; --card: #1e1c19; --err: #f2867e; } }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 24px; font: 15px/1.5 system-ui, sans-serif; background: var(--bg); color: var(--ink); }
  main { width: 100%; max-width: 400px; background: var(--card); border: 1px solid var(--line); border-radius: 20px; padding: 28px; }
  img { display: block; width: 40px; height: 40px; margin-bottom: 18px; }
  h1 { font-size: 20px; line-height: 1.3; margin: 0 0 8px; font-weight: 600; overflow-wrap: anywhere; }
  .pick { display: flex; gap: 10px; align-items: flex-start; margin: 0 0 16px; font-size: 15px; color: var(--ink); cursor: pointer; }
  .pick input { flex: none; width: 20px; height: 20px; margin: 1px 0 0; padding: 0; }
  p { margin: 0 0 16px; color: var(--dim); overflow-wrap: anywhere; }
  strong { color: var(--ink); font-weight: 600; }
  label { display: block; margin-bottom: 12px; font-size: 13px; color: var(--dim); }
  input { display: block; width: 100%; margin-top: 4px; padding: 10px 12px; font: inherit; font-size: 16px; color: var(--ink); background: transparent; border: 1px solid var(--line); border-radius: 10px; }
  .row { display: flex; gap: 8px; margin-top: 20px; }
  button { flex: 1; min-height: 44px; font: inherit; font-weight: 600; border-radius: 12px; border: 1px solid var(--line); background: transparent; color: var(--ink); cursor: pointer; }
  button.main { background: var(--ink); border-color: var(--ink); color: var(--card); }
  button.link { flex: none; min-height: 0; border: 0; padding: 0; font-weight: 500; text-decoration: underline; color: var(--dim); }
  button:disabled { opacity: .5; cursor: default; }
  :focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
  .err { color: var(--err); margin: 12px 0 0; }
`;

// Runs in the browser. `C` is the data the server put in.
const SCRIPT = `
(function () {
  var KEY = 'auth-token';
  var $ = function (id) { return document.getElementById(id); };
  var token = localStorage.getItem(KEY);
  function show(id) { ['wait', 'login', 'ask'].forEach(function (x) { $(x).hidden = x !== id; }); }
  function fail(text) { $('err').textContent = text || ''; $('err').hidden = !text; }
  function call(path, options) {
    options = options || {};
    var headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(path, { method: options.method || 'GET', headers: headers, body: options.body ? JSON.stringify(options.body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); });
  }
  function check() {
    if (!token) { show('login'); return Promise.resolve(); }
    return call('/api/auth/user').then(function (r) {
      if (r.status === 401) { token = null; show('login'); return; }
      if (!r.ok) throw new Error();
      show('ask');
      $('yes').disabled = !r.data.person;
      $('who').textContent = r.data.person ? r.data.person.displayName : r.data.user.username;
      fail(r.data.person ? '' : 'Tenhle účet není přiřazený k nikomu z týmu, takže nemá úkoly');
    }).catch(function () { show('ask'); $('yes').disabled = true; fail('Brain neodpovídá, načti stránku znovu'); });
  }
  $('login').addEventListener('submit', function (e) {
    e.preventDefault(); fail(''); $('enter').disabled = true; token = null;
    call('/api/auth/login', { method: 'POST', body: { username: $('user').value.trim(), password: $('pass').value } }).then(function (r) {
      if (!r.ok || !r.data.token) { fail(r.status === 401 ? 'Jméno nebo heslo nesedí' : r.status === 429 ? 'Moc pokusů, zkus to za chvíli znovu' : 'Přihlášení se nepovedlo, zkus to znovu'); return; }
      token = r.data.token; localStorage.setItem(KEY, token); $('pass').value = '';
      return check();
    }).catch(function () { fail('Brain neodpovídá, zkus to znovu'); }).then(function () { $('enter').disabled = false; });
  });
  $('other').addEventListener('click', function () { fail(''); show('login'); $('user').focus(); });
  $('no').addEventListener('click', function () { location.href = C.deny; });
  $('yes').addEventListener('click', function () {
    fail(''); $('yes').disabled = true;
    call('/oauth/approve', { method: 'POST', body: Object.assign({}, C.request, { cteni: $('cteni').checked, klientum: $('klientum').checked }) }).then(function (r) {
      if (r.ok && r.data.redirect) { location.href = r.data.redirect; return; }
      if (r.status === 401) { token = null; show('login'); return; }
      fail(r.data.error_description || 'Připojení se nepovedlo'); $('yes').disabled = false;
    }).catch(function () { fail('Brain neodpovídá, zkus to znovu'); $('yes').disabled = false; });
  });
  check();
})();
`;

export function consentPage({ clientName, redirectHost, request, deny, nonce, read }) {
  return `<!doctype html>
<html lang="cs">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>Připojit aplikaci | Beyond Brain</title>
<link rel="icon" href="/favicon.png" />
<style>${STYLE}</style>
</head>
<body>
<main>
  <img src="/logo-128.png" alt="" />
  <h1>${escapeHtml(clientName)} chce do Beyond Brainu</h1>
  <p id="wait">Ověřuju přihlášení</p>
  <form id="login" hidden>
    <p>Přihlas se svým účtem do brainu</p>
    <label>Jméno<input id="user" autocomplete="username" autocapitalize="none" required /></label>
    <label>Heslo<input id="pass" type="password" autocomplete="current-password" required /></label>
    <div class="row"><button class="main" id="enter" type="submit">Přihlásit se</button></div>
  </form>
  <section id="ask" hidden>
    <p>Bude číst, zakládat, upravovat a mazat úkoly týmu jménem <strong id="who"></strong></p>
    <label class="pick"><input id="cteni" type="checkbox"${read ? ' checked' : ''} /><span>Číst i klienty, hovory a dokumenty v brainu, bez možnosti je měnit</span></label>
    <label class="pick"><input id="klientum" type="checkbox" /><span>Zadávat klientům úkoly do jejich appky, klient je hned uvidí</span></label>
    <p>Odpověď půjde na <strong>${escapeHtml(redirectHost)}</strong>, povol to jen když připojení právě zakládáš</p>
    <button class="link" id="other" type="button">Použít jiný účet</button>
    <div class="row"><button id="no" type="button">Zrušit</button><button class="main" id="yes" type="button">Povolit</button></div>
  </section>
  <p class="err" id="err" role="alert" hidden></p>
</main>
<script nonce="${nonce}">var C = ${forScript({ request, deny })};${SCRIPT}</script>
</body>
</html>`;
}
