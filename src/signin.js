// The only page anybody who is not signed in can see. It carries no board code
// and no data: a workspace field, "Continue with Google", and the emailed link
// as a fallback. `next` is kept only when it is the OAuth authorize page or a watcher's
// (auth.js safeNext), so a connector's approval comes back here after sign-in.
import { safeNext } from "./auth.js";
import { ICON_V } from "./icon.js";
import { CREDIT } from "./credit.js";

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function signInPage({ google, access = null, next = null, message = null, workspace = null }) {
  const n = safeNext(next);
  const hiddenNext = n ? `<input type="hidden" name="next" value="${esc(n)}">` : "";
  const ws = workspace ? ` value="${esc(workspace)}"` : "";
  const lead = n ? "Sign in to finish connecting your assistant." : "Sign in to your workspace.";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Sign in</title><link rel="icon" href="/icon.svg?v=${ICON_V}" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=${ICON_V}">
<style>a.btn{display:inline-block;font:inherit;padding:10px 16px;border-radius:8px;background:#2563EB;color:#fff;text-decoration:none;font-weight:600}body{font:15px/1.5 system-ui,sans-serif;background:#F5F7FA;color:#0B2545;margin:0}main{max-width:400px;margin:12vh auto;background:#fff;padding:24px;border-radius:12px}input{width:100%;padding:8px;margin:6px 0 12px;box-sizing:border-box;font:inherit}button{font:inherit;padding:9px 14px;border-radius:6px;border:1px solid #2E7CF6;background:#2E7CF6;color:#fff;width:100%}button.alt{background:#fff;color:#0B2545;border-color:#C9D3E0}details{margin-top:18px}.credit{text-align:center;margin:-8vh 16px 24px;font-size:13px}.credit a{color:inherit}p.msg{background:#FFF4E5;padding:8px 10px;border-radius:6px}@media (prefers-color-scheme:dark){body{background:#0B1320;color:#E6EDF6}main{background:#131D2E}button.alt{background:#131D2E;color:#E6EDF6;border-color:#2A3A55}p.msg{background:#3A2A10}}</style></head>
<body><main><h1>Sign in</h1><p>${lead}</p>${message ? `<p class="msg" role="alert">${esc(message)}</p>` : ""}
${access ? `<p><a class="btn" href="${esc(access)}">Sign in with Google</a></p></main>${CREDIT}</body></html>` : ""}${access ? "" : `${google ? `<form method="get" action="/auth/google">${hiddenNext}<label>Workspace<input name="tenant"${ws} required autocomplete="organization" autocapitalize="none"></label><button>Continue with Google</button></form>` : ""}
<details${google ? "" : " open"}><summary>${google ? "Or get a sign-in link by email" : "Get a sign-in link by email"}</summary>
<form method="post" action="/auth/start-form">${hiddenNext}<label>Workspace<input name="tenant"${ws} required autocomplete="organization" autocapitalize="none"></label><label>Email<input name="email" type="email" required autocomplete="email"></label><button class="alt">Email me a link</button></form></details>
</main>${CREDIT}</body></html>`}`;
}
