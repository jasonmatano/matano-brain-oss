// The board page. One HTML page and one script, served by the Worker at /,
// and at /cards/<id> so every card has its own address.
// The page holds no data: it reads /api/me and /api/cards after loading.
//
// Every value from the API reaches the page through textContent or a form
// field's value, never innerHTML, so a card titled with markup shows the
// markup as text. tests/board.test.mjs holds that, and the CSP below refuses
// inline script outright.
//
// Nothing here names a customer. The workspace's own name comes from /api/me.

import { ICON_V } from "./icon.js";
import { CREDIT } from "./credit.js";
import { TYPES, ZIP_MAX } from "./files.js";
import { PROBLEM_RE, IDEA_RE } from "./guess.js";

export const CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'";

export const BOARD_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Board</title><link rel="icon" href="/icon.svg?v=${ICON_V}" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png?v=${ICON_V}"><meta name="theme-color" content="#0B2545">
<style>
/* The navy and blue gradient look (the owner, 3 Dec, from the board mockup), the same palette as the CRM: navy #0B2545 with
   blues #2E7CF6 and #5B9BFF. Light and dark both carry it; the header switch swaps them across the whole board. */
:root{--navy:#0B2545;--blue:#2E7CF6;--blue2:#5B9BFF;--deck-grad:linear-gradient(120deg,#0B2545 0%,#12366E 55%,#2E7CF6 130%);--page-grad:linear-gradient(180deg,#E6F0FF 0,#F4F7FC 360px);--slate:#5B6B82;--paper:#F3F5F9;--mist:#DFE5EE;--card:#fff;--ink:#0B1F3A;--warn:#b42318;--ok:#067647;--ask:#FFF6E0;--askline:#E9B949;
--deck:#0B2545;--deck-ink:#fff;--deck-soft:#B4C3DA;--urgent:#D13A26;--high:#B56A00;--low:#7A8799;--amber:#C77A0A;--lift:0 10px 30px #0b254522}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--blue:#6BA4FF;--paper:#08101D;--mist:#1D2C45;--card:#111D30;--ink:#E8EDF5;--slate:#93A4BD;--ask:#33290f;--askline:#a8842c;--ok:#3ccf8e;--warn:#ff8a78;
--deck:#0A1A33;--urgent:#FF7B68;--high:#F2B04A;--low:#8494AB;--amber:#F2B04A;--lift:0 10px 30px #0008;color-scheme:dark;
--blue:#5B9BFF;--paper:#06101F;--card:#0E1F3B;--mist:#1C3459;--deck-grad:linear-gradient(120deg,#071833 0%,#0B2545 45%,#1E5BC4 140%);--page-grad:linear-gradient(180deg,#0B2545 0,#06101F 420px)}}
:root[data-theme="dark"]{--blue:#6BA4FF;--paper:#08101D;--mist:#1D2C45;--card:#111D30;--ink:#E8EDF5;--slate:#93A4BD;--ask:#33290f;--askline:#a8842c;--ok:#3ccf8e;--warn:#ff8a78;
--deck:#0A1A33;--urgent:#FF7B68;--high:#F2B04A;--low:#8494AB;--amber:#F2B04A;--lift:0 10px 30px #0008;color-scheme:dark;
--blue:#5B9BFF;--paper:#06101F;--card:#0E1F3B;--mist:#1C3459;--deck-grad:linear-gradient(120deg,#071833 0%,#0B2545 45%,#1E5BC4 140%);--page-grad:linear-gradient(180deg,#0B2545 0,#06101F 420px)}
:root[data-theme="light"]{color-scheme:light}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,sans-serif;background:var(--page-grad) no-repeat,var(--paper);color:var(--ink);min-height:100vh}
button{font:inherit;padding:6px 10px;border-radius:6px;border:1px solid var(--blue);background:var(--blue);color:#fff;cursor:pointer}
button.ghost{background:transparent;color:inherit;border-color:currentColor}button:disabled{opacity:.45;cursor:default}
a{color:var(--blue)}kbd{font:12px ui-monospace,monospace;border:1px solid var(--slate);border-radius:4px;padding:0 4px}
#panel{position:fixed;inset:0 0 0 auto;width:min(480px,100%);background:var(--card);box-shadow:-4px 0 16px #0004;padding:16px;overflow:auto;z-index:2}
#panel label{display:block;font-size:12px;color:var(--slate);margin-top:8px}#panel input,#panel select{width:100%;padding:6px;font:inherit;border:1px solid var(--mist);border-radius:6px;background:var(--paper);color:var(--ink)}
#page{max-width:1200px;margin:0 auto;padding:16px}
.credit{text-align:center;padding:16px 16px 88px;font-size:13px}
.credit a{color:inherit}
.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:12px}.bar .where{color:var(--slate);margin-right:auto}
#status{font-size:12px;color:var(--slate);min-width:60px}#status.ok{color:var(--ok)}#status.bad{color:var(--warn)}
.cols{display:grid;grid-template-columns:minmax(0,3fr) minmax(280px,2fr);gap:20px}
.pane{background:var(--card);border-radius:12px;padding:16px}
.f{display:block;margin:0 0 12px}.f>span{display:block;font-size:12px;color:var(--slate);margin-bottom:2px}
.f input,.f textarea,.f select,h1.title textarea{width:100%;font:inherit;color:inherit;background:transparent;border:1px solid transparent;border-radius:6px;padding:4px 6px}
.f input:hover,.f textarea:hover,h1.title textarea:hover{border-color:var(--mist)}.f input:focus,.f textarea:focus,.f select:focus,h1.title textarea:focus{border-color:var(--blue);outline:none;background:var(--paper)}
.f textarea{min-height:90px;resize:vertical}.f.wrapf textarea{min-height:0;resize:none;overflow:hidden;white-space:pre-wrap;word-break:break-word}.f.wrapf{position:relative}.nodate{justify-self:start;align-self:start;margin-top:2px}.f form input{border-color:var(--mist);background:var(--paper)}
.f input::placeholder,.f textarea::placeholder{color:var(--slate);opacity:.7}
h1.title{margin:0 0 8px;font-size:22px}h1.title textarea{font-weight:700;resize:none;overflow:hidden;display:block;line-height:1.3}
.yourstep .rv,.detail .rv,.log div{overflow-wrap:anywhere}
.row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.top{margin-bottom:20px}.rich{margin:0 0 20px}.rh{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:30px}
.rh h2,.pane>h2,.box h2{margin:0;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--slate)}
.yourstep{margin:4px 0 0;border-left:4px solid var(--blue);background:var(--paper);border-radius:0 10px 10px 0;padding:12px 16px}
.yourstep .rv{font-size:17px;line-height:1.55;max-width:80ch}.yourstep ol{margin:8px 0 0;padding-left:28px}.yourstep li{margin:0 0 12px;padding-left:4px}
.yourstep li:last-child{margin-bottom:0}.yourstep li::marker{font-weight:700;color:var(--blue)}.yourstep .one{margin:8px 0 0}.yourstep h3{font-size:13px;letter-spacing:.04em;margin:18px 0 0;color:var(--ink)}
.rich textarea{width:100%;min-height:140px;font:inherit;line-height:1.5;padding:8px;border-radius:6px;border:1px solid var(--blue);background:var(--paper);color:var(--ink);resize:vertical;margin-top:6px}
.detail .rv{max-width:72ch;line-height:1.6}.para{margin:8px 0 14px}.para p{margin:0 0 8px}.none{color:var(--slate);font-style:italic;margin:6px 0 0}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:6px}.chip{display:inline-flex;align-items:center;border:1px solid var(--blue);border-radius:999px;overflow:hidden;max-width:100%}
.chip a{padding:6px 14px;text-decoration:none;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.chip a:hover{background:var(--blue);color:#fff}
.chip button.x{border:0;border-left:1px solid var(--blue);border-radius:0;background:transparent;color:var(--blue);padding:6px 10px}
button.small{font-size:12px;padding:3px 8px}.open p{margin:8px 0 0}.addlink{margin-top:8px}.addlink input{padding:6px;border:1px solid var(--mist);border-radius:6px;background:var(--paper);color:var(--ink);font:inherit}
.pane>h2{margin-bottom:4px}.box{border-top:1px solid var(--mist);padding-top:12px}.box h2{margin-bottom:6px}.box p.hint{display:block}
.log{list-style:none;padding:0;margin:0 0 12px}
.log li.instruction{border-left-color:var(--askline);background:var(--ask);border-radius:0 6px 6px 0}
.log small{color:var(--slate);display:block}.tag{font-size:11px;border:1px solid var(--slate);border-radius:10px;padding:0 6px;margin-left:4px;color:var(--slate)}
.box textarea{width:100%;min-height:70px;font:inherit;padding:6px;border-radius:6px;border:1px solid var(--mist);background:var(--paper);color:var(--ink)}
.box p{margin:4px 0 0;display:flex;gap:8px;align-items:center}.box .hint{color:var(--slate);font-size:12px}
.ro{color:var(--slate);font-size:12px;margin-top:8px}
#signin{max-width:360px;margin:12vh auto;padding:24px;background:var(--card);border-radius:12px}#signin input{width:100%;padding:8px;margin:6px 0 12px}
#toast{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);background:var(--navy);color:#fff;padding:8px 14px;border-radius:8px;z-index:5}
#help{position:fixed;inset:0;background:#0007;display:grid;place-items:center;z-index:4}#help>div{background:var(--card);border-radius:12px;padding:20px;max-width:420px;width:calc(100% - 32px)}
#talk{position:fixed;right:18px;bottom:18px;z-index:3;font:inherit;font-size:16px;font-weight:650;padding:14px 22px;border-radius:999px;border:0;background:var(--blue);color:#fff;box-shadow:0 6px 24px #0006;cursor:pointer}#talk[aria-pressed=true]{background:#C8643C}#talk:focus-visible{outline:3px solid var(--ink)}.listen{margin-left:8px}
#ask-btn{position:fixed;right:18px;bottom:18px;z-index:3;min-width:58px;height:58px;padding:0 18px;border-radius:999px;border:0;background:var(--blue);color:#fff;font-size:16px;font-weight:650;box-shadow:0 6px 24px #0006}#ask-btn:focus-visible{outline:3px solid var(--ink)}#talk{bottom:88px}
#ask{position:fixed;right:16px;bottom:16px;width:min(420px,calc(100% - 32px));max-height:min(72vh,640px);z-index:6;background:var(--card);color:var(--ink);border-radius:16px;box-shadow:0 12px 40px #0007;display:flex;flex-direction:column;overflow:hidden}#ask[hidden]{display:none}
#ask .askhead{display:flex;align-items:center;gap:8px;padding:12px 14px;background:var(--deck-grad);color:#fff}#ask .askhead h2{margin:0 auto 0 0;font-size:17px}#ask .askhead button{color:#fff;border-color:#fff8}
#ask-log{flex:1 1 auto;overflow:auto;padding:12px 14px;display:flex;flex-direction:column;gap:10px}#ask-log .ask-hint{color:var(--slate);margin:0}
#ask-log .ask-q{align-self:flex-end;max-width:85%;margin:0;padding:8px 12px;border-radius:14px 14px 4px 14px;background:var(--blue);color:#fff;overflow-wrap:anywhere}
#ask-log .ask-a{align-self:flex-start;max-width:92%;margin:0;padding:8px 12px;border-radius:14px 14px 14px 4px;background:var(--paper);border:1px solid var(--mist);overflow-wrap:anywhere;line-height:1.5}
#ask-log .ask-crm{margin:0;font-size:12px;color:var(--slate)}#ask-log .ask-src{margin:0;padding:0 0 0 4px;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:13px}#ask-log .ask-src span{color:var(--slate);margin-left:6px}
#ask-form{display:flex;gap:8px;padding:10px 12px;border-top:1px solid var(--mist)}#ask-form textarea{flex:1;min-height:44px;max-height:120px;resize:none;font:inherit;font-size:16px;padding:8px 10px;border:1px solid var(--mist);border-radius:10px;background:var(--paper);color:var(--ink)}#ask-form button{align-self:flex-end;min-height:44px;padding:0 16px;border-radius:10px}
#issue{position:fixed;inset:0;background:#0007;display:grid;place-items:center;z-index:4}#issue>div{background:var(--card);color:var(--ink);border-radius:14px;padding:20px;max-width:560px;width:calc(100% - 32px);display:flex;flex-direction:column;gap:10px}#issue h2{margin:0;font-size:20px}#issue p{margin:0;color:var(--slate);font-size:14px}
#issue textarea{width:100%;min-height:120px;font:inherit;font-size:15px;padding:10px;border-radius:10px;border:1px solid var(--blue);background:var(--paper);color:var(--ink);resize:vertical}
#help dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px}
@media (max-width:760px){.cols{grid-template-columns:1fr;gap:8px}.top{margin-bottom:8px}.yourstep .rv{font-size:16px}.row.meta{grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}.row.meta .f{margin-bottom:6px}.yourstep{padding:10px 12px}.row{grid-template-columns:1fr}#page{padding:0}#page>:not(.pane):not(.cols):not(.bar):not(.qitem){padding-left:14px;padding-right:14px}.pane{border-radius:0}
.bar{padding:8px 16px 0;margin-bottom:8px}.bar .where{order:9;flex-basis:100%}#status{order:10}}
.deck{background:radial-gradient(900px 380px at 12% -20%,#5B9BFF40,transparent 65%),var(--deck-grad);color:var(--deck-ink);padding:0 max(16px,calc((100% - 1240px)/2))}
.topbar{display:flex;gap:10px;align-items:center;padding:12px 0;flex-wrap:wrap}
.mark{display:inline-flex;margin-right:2px}.mark img{display:block;border-radius:7px}
.topbar h1{font-size:15px;margin:0 8px 0 0;letter-spacing:.02em;font-weight:650}
.topbar input{padding:7px 12px;border-radius:999px;border:1px solid #ffffff2e;background:#ffffff14;color:#fff;min-width:0;width:200px;font:inherit}.topbar input::placeholder{color:var(--deck-soft)}
.topbar .ghost{border-color:#ffffff2e;color:#fff;border-radius:999px}.topbar .ghost:hover{background:#ffffff1f}#who{color:var(--deck-soft);font-size:13px}
#deckbody{padding:26px 0 0}
#counts{margin:4px 0 16px;font-size:15px;color:var(--deck-soft)}#counts b{color:#fff;font-weight:700}#counts .idle{color:#FFC46B}
#headline{margin:0 0 18px;font-size:clamp(26px,4.2vw,40px);line-height:1.12;font-weight:700;letter-spacing:-.025em;text-wrap:balance;max-width:34ch;min-height:1.12em}
#compose{background:#ffffff12;border:1px solid #ffffff2b;border-radius:18px;padding:6px;transition:box-shadow .2s,border-color .2s;max-width:860px}
#compose:focus-within{border-color:#8DB5FF;box-shadow:0 0 0 4px #2E7CF655,0 18px 50px #0006}
.composebar{display:flex;gap:12px;align-items:center;flex-wrap:wrap;padding:6px 8px 6px 14px;color:var(--deck-soft);font-size:12px}
.composebar .hint{margin-right:auto}.composebar select{font:inherit;background:#ffffff1a;color:#fff;border:1px solid #ffffff2e;border-radius:8px;padding:4px 6px}.composebar select option{color:#0B1F3A}
.composebar button{border-radius:12px;padding:8px 18px;font-weight:650;background:#fff;color:#0B2545;border-color:#fff}
#tiles{display:flex;flex-wrap:wrap;gap:6px;margin-top:18px;padding-bottom:10px}
.tile{all:unset;box-sizing:border-box;cursor:pointer;padding:6px 12px;border-radius:999px;display:inline-flex;align-items:baseline;gap:6px;border:1px solid #ffffff2e;min-width:0}
.tile:hover,.tile.over{background:#ffffff14}.tile:focus-visible{outline:2px solid #8DB5FF}.tile.over{border-color:#8DB5FF}
.tile b{font-size:15px;line-height:1;font-weight:700;font-variant-numeric:tabular-nums}.tile span{font-size:13px;color:var(--deck-soft);white-space:nowrap}.tile.hot{border-color:#FFC46B}
.tile.hot b{color:#FFC46B}.tile small{font-size:11px;color:#FFC46B;white-space:nowrap}.tile.zero b{color:#ffffff66}
#areas{display:flex;gap:6px;flex-wrap:wrap;padding:14px max(16px,calc((100% - 1240px)/2)) 0}

#lanes{padding:6px max(16px,calc((100% - 1240px)/2)) 80px}
.lane{margin-top:26px;border-radius:16px}.lane.over{outline:2px dashed var(--blue);outline-offset:6px}
.lanehead{all:unset;box-sizing:border-box;cursor:pointer;display:flex;align-items:baseline;gap:10px;width:100%;padding:4px 2px 12px;flex-wrap:wrap}.lanehead:focus-visible{outline:2px solid var(--blue);border-radius:8px}
.lanehead h2{margin:0;font-size:20px;letter-spacing:-.01em}.lanehead .n{font-size:13px;font-weight:650;color:var(--slate);background:var(--mist);border-radius:999px;padding:1px 9px;font-variant-numeric:tabular-nums}
.lanehead .hint{color:var(--slate);font-size:13px}.lanehead .caret{margin-left:auto;color:var(--slate);font-size:13px}
.lane.folded{border-top:1px solid var(--mist);border-radius:0;margin-top:14px;padding-top:10px}.lane.folded .lanehead{padding-bottom:0}.lane.folded h2{font-size:16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:14px}
.card{background:var(--card);border:1px solid var(--mist);border-radius:16px;padding:14px 16px 12px;display:flex;flex-direction:column;gap:8px;color:inherit;text-decoration:none;min-width:0;min-height:132px;transition:transform .15s,box-shadow .15s,border-color .15s}
.card:hover{transform:translateY(-2px);box-shadow:var(--lift);border-color:var(--blue)}.card:focus-visible{outline:2px solid var(--blue);outline-offset:2px}
.card.stalled{border-style:dashed;border-color:var(--amber)}
.ctop{display:flex;gap:6px;align-items:center;min-height:22px;flex-wrap:wrap}.ctop .sp{margin-left:auto}
.pri{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;padding:3px 8px;border-radius:6px;color:#fff}.pri.urgent{background:var(--urgent)}.pri.high{background:var(--high)}.pri.low{background:transparent;color:var(--low);border:1px solid var(--low)}
:root[data-theme="dark"] .pri.urgent,:root[data-theme="dark"] .pri.high{color:#08101D}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .pri.urgent,:root:not([data-theme="light"]) .pri.high{color:#08101D}}
.tagc{font-size:11px;color:var(--slate);border:1px solid var(--mist);border-radius:6px;padding:2px 7px;max-width:100%;overflow-wrap:anywhere}
.ctop .pill{white-space:normal;overflow-wrap:anywhere;max-width:100%}
.flag{font-size:11px;font-weight:650;color:var(--slate);white-space:nowrap}.flag.stall,.flag.late{color:var(--amber)}
.ctitle{font-size:16px;font-weight:650;line-height:1.3;letter-spacing:-.005em;overflow-wrap:anywhere}
.cnext{font-size:13px;color:var(--slate);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}.cnext.none{color:var(--amber);font-style:italic}
.cfoot{margin-top:auto;display:flex;align-items:center;gap:8px;font-size:12px;color:var(--slate);padding-top:4px;min-width:0}.cfoot .name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.cfoot .ago{margin-left:auto;white-space:nowrap;flex:none}
.av{flex:none;width:22px;height:22px;border-radius:50%;display:inline-grid;place-items:center;font-size:10px;font-weight:700;color:#fff;background:var(--navy);box-shadow:0 0 0 1px #ffffff33}.av.none{background:transparent;border:1px dashed var(--slate);color:var(--slate)}
.more{margin-top:12px;color:var(--blue)}
.empty{color:var(--slate);font-size:13px;padding:6px 2px}
.loadfail{background:var(--card);border:1px solid var(--mist);border-radius:12px;padding:12px 16px;margin-top:18px;color:var(--slate)}
.welcome{background:var(--card);border-radius:16px;padding:24px;margin-top:26px;border:1px solid var(--mist)}.welcome ol{padding-left:20px}.welcome li{margin:10px 0}
.row.meta{grid-template-columns:repeat(auto-fit,minmax(150px,1fr))}
.log li{display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 10px;border-left:0;padding:8px 0;margin:0;border-top:1px solid var(--mist)}.log li:first-child{border-top:0}
.log li.instruction{padding:8px 10px;border-radius:10px;border-top:0;margin:4px 0}.log li .av{grid-row:span 2;margin-top:2px}.log .txt{white-space:pre-wrap;overflow-wrap:anywhere}
.log details{grid-column:1/-1;border-top:1px solid var(--mist);padding:6px 0}.log summary{cursor:pointer;color:var(--slate);font-size:12px}.log details ul{list-style:none;padding:0 0 0 12px;margin:6px 0 0;border-left:2px solid var(--mist)}
@media (max-width:760px){#headline{font-size:28px}.grid{grid-template-columns:1fr}.topbar input{order:9;flex:1 0 100%}#who{display:none}}
@media (prefers-reduced-motion:reduce){.card,#compose{transition:none}.card:hover{transform:none}}
#nav{display:flex;gap:2px;margin-right:auto;flex-wrap:wrap}#nav a{color:var(--deck-soft);text-decoration:none;padding:6px 12px;border-radius:999px;font-size:14px}#nav a:hover{background:#ffffff14;color:#fff}
#nav a[aria-current="true"]{background:#ffffff26;color:#fff;font-weight:650}#nav b{font-weight:700;color:#FFC46B;margin-left:4px}
.vhead{margin:10px 0 18px;display:flex;flex-direction:column;gap:8px}.vhead h1{margin:0;font-size:30px;line-height:1.15;letter-spacing:-.02em}.vhead p{margin:0;color:var(--slate);max-width:75ch}
.qitem{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px;background:var(--card);color:var(--ink);border:1px solid var(--mist);border-radius:16px;padding:16px 18px;margin-bottom:12px}
.qn{width:32px;height:32px;border-radius:50%;background:var(--navy);color:#fff;display:inline-grid;place-items:center;font-weight:700}
.qbody{display:flex;flex-direction:column;gap:8px;min-width:0}.qtitle{font-size:18px;font-weight:650;line-height:1.3;color:inherit;text-decoration:none}.qtitle:hover{color:var(--blue)}
.qsteps{margin:0;padding-left:22px;font-size:15px;line-height:1.5;display:flex;flex-direction:column;gap:4px;max-width:80ch}.qsteps li::marker{font-weight:700;color:var(--blue)}
.qact{display:flex;gap:8px;flex-wrap:wrap;align-items:flex-start}.qact textarea{flex:1 1 260px;min-height:36px;font:inherit;padding:8px 10px;border-radius:10px;border:1px solid var(--mist);background:var(--paper);color:var(--ink);resize:vertical}
button.dark{color:var(--ink);border-color:var(--slate)}
.pill{font-size:11px;font-weight:700;letter-spacing:.04em;padding:3px 9px;border-radius:999px;border:1px solid var(--mist);color:var(--slate);white-space:nowrap}.pill.hot{background:var(--amber);border-color:var(--amber);color:#fff}.pill.ok{border-color:var(--ok);color:var(--ok)}.pill.role,.pill.client{letter-spacing:0;font-weight:600}
.pbar{height:6px;border-radius:999px;background:var(--mist);overflow:hidden}.pbar i{display:block;height:100%;background:var(--ok)}
.dotst{width:9px;height:9px;border-radius:50%;background:var(--slate);flex:none}.dotst.active{background:var(--ok)}.dotst.idle{background:var(--amber)}
.agent{min-height:0}.awork{display:flex;flex-direction:column;gap:4px;font-size:13px}.awork a{text-decoration:none}.awork a.stall{color:var(--amber)}
.vform{margin-top:22px}.vform h2{margin:0 0 10px;font-size:16px}.vform .f input,.vform .f textarea,.vform .f select{border-color:var(--mist);background:var(--paper)}
.checks{display:flex;flex-wrap:wrap;gap:6px 16px}.checks label{font-size:14px;display:inline-flex;align-items:center;gap:6px}.vform .checks input{width:auto;margin:0}.row.two{grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}
.note{margin-bottom:16px}.note.hot{border:1px solid var(--amber)}.note p{margin:0 0 8px}.note p:last-child{margin:0}.team{margin:0 0 6px}
.needed{margin:6px 0 14px}.needed>h2{margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--slate)}.needed .qitem{background:var(--paper)}
.vhead.sub{margin-top:30px}.vhead.sub h2{margin:0;font-size:18px}.qitem.vague{align-items:start}.qtitle.small{font-size:15px}.qcard{font-size:12px;color:var(--slate);text-decoration:none;margin-left:auto}.qcard:hover{color:var(--blue)}
.pill.kind{background:var(--navy);border-color:var(--navy);color:#fff}.qwhy{margin:0;font-size:13px;color:var(--slate);max-width:80ch}.qhow{margin:0;font-size:15px;max-width:80ch;white-space:pre-wrap}
.opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:8px}.opt{text-align:left;background:var(--card);color:var(--ink);border:1px solid var(--slate);border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:2px}
.opt:hover{border-color:var(--blue);background:var(--paper)}.opt.rec{border-color:var(--blue);border-width:2px}.opt b{font-size:15px}.opt em{font-style:normal;font-size:11px;font-weight:700;color:var(--blue);letter-spacing:.04em;text-transform:uppercase}.opt span{font-size:13px;color:var(--slate)}
.picker{display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap}.attach{font-size:12px;padding:5px 10px;border-radius:8px;background:transparent;color:inherit;border:1px solid currentColor}.composebar .attach{background:#ffffff1a;border-color:#ffffff2e;color:#fff;font-weight:400;padding:5px 10px;border-radius:8px}
.pick{display:inline-flex;align-items:center;gap:4px;font-size:12px;border:1px solid currentColor;border-radius:8px;padding:2px 4px 2px 8px;max-width:22ch;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.pick button{all:unset;cursor:pointer;padding:0 4px;font-size:14px}
.files{display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;grid-column:2}.thumb{display:block;max-width:220px;max-height:160px;border-radius:10px;border:1px solid var(--mist);background:var(--paper)}video.thumb{max-width:280px}.filechip{display:inline-flex;gap:6px;align-items:center;border:1px solid var(--mist);border-radius:8px;padding:6px 10px;text-decoration:none;font-size:13px}
.fileitem{position:relative}.fileitem .x{position:absolute;top:4px;right:4px;border:0;border-radius:50%;width:22px;height:22px;padding:0;background:#000a;color:#fff;font-size:14px;line-height:1}
.know{display:flex;gap:12px;align-items:flex-start;background:var(--card);border:1px solid var(--mist);border-radius:12px;padding:12px 14px;margin-bottom:8px}.kbody{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}.kbody small{color:var(--slate)}.ksrc{font-size:12px}.linkish{background:none;border:0;padding:0;color:var(--blue);font:inherit;font-weight:700;text-align:left;cursor:pointer}
.vhead input{max-width:420px;font:inherit;padding:9px 12px;border-radius:10px;border:1px solid var(--mist);background:var(--card);color:var(--ink)}
.pickup{margin:6px 0 0;padding:10px 12px;border-radius:10px;border:1px solid var(--mist);background:var(--paper);font-size:14px}.pickup.late{border-color:var(--amber)}
.reply{margin:14px 0 0;padding:14px 16px;border:1px solid var(--blue);border-radius:12px;background:var(--card);display:flex;flex-direction:column;gap:10px}.reply h2{margin:0;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--slate)}
.reply textarea{width:100%;font:inherit;font-size:16px;line-height:1.5;padding:10px 12px;border-radius:10px;border:1px solid var(--mist);background:var(--paper);color:var(--ink);resize:vertical}.reply textarea:focus{outline:2px solid var(--blue);outline-offset:1px}.reply .hint{margin:0;font-size:12px;color:var(--slate)}
.pendbox{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:8px 0}.pendbox .rec{border-color:var(--blue);border-width:2px}
.youline{margin:6px 0 10px;padding:8px 12px;border-radius:8px;background:var(--paper);border:1px solid var(--mist)}.youline.need{border-color:var(--blue)}.code{display:inline-flex;align-items:flex-start;gap:6px;max-width:100%;box-sizing:border-box;background:var(--paper);border:1px solid var(--mist);border-radius:6px;padding:3px 4px 3px 8px;margin:3px 0;vertical-align:middle;text-decoration:none}.code code{font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ink);padding-top:1px}.code .copy{flex:none;font-size:12px;padding:2px 8px;border-radius:5px;border:1px solid var(--mist);background:var(--card);color:var(--blue);cursor:pointer}.code.cmd{display:flex;width:100%;justify-content:space-between;margin:4px 0}a.ext{color:var(--blue);text-decoration:underline;overflow-wrap:anywhere}
.updatebar{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:60;display:flex;gap:10px;align-items:center;flex-wrap:wrap;max-width:calc(100% - 32px);padding:10px 14px;border-radius:10px;background:var(--navy);color:#fff;font-size:14px;box-shadow:0 6px 24px #0004}.updatebar .ghost{color:#fff;border-color:#fff8}
.watchbar{margin:6px 0 0;padding:8px 12px;border-radius:8px;font-size:13px;line-height:1.45}.watchbar p{margin:2px 0}.watchbar.bad{background:#b4231822;border:1px solid var(--warn);color:var(--deck-ink)}.watchbar.warn{background:#c77a0a22;border:1px solid var(--amber);color:var(--deck-ink)}
.mysteps{margin:8px 0 0;padding-left:28px}.mysteps li{margin:0 0 14px;padding-left:4px}.mysteps li::marker{font-weight:700;color:var(--blue)}.stepdone .steptext{text-decoration:line-through;color:var(--slate)}.stepdone::marker{color:var(--ok)}
.oldasks{margin:10px 0 0;font-size:14px;color:var(--slate)}.oldasks summary{cursor:pointer}.oldasks p{margin:6px 0 0 4px}.oldasks .gone .otext{text-decoration:line-through}.oldasks small{color:var(--slate)}
.substeps{list-style:none;margin:4px 0 0;padding:0 0 0 2px;display:flex;flex-direction:column;gap:3px;font-size:15px;line-height:1.45}.stepres{margin-top:6px;padding:6px 10px;border-left:3px solid var(--ok);background:color-mix(in srgb,var(--ok) 10%,transparent);border-radius:0 8px 8px 0;font-size:14px;white-space:pre-wrap;overflow-wrap:anywhere;max-width:80ch}
.stepacts{display:flex;gap:6px;margin-top:4px}.stepreply{margin-top:8px;display:flex;flex-direction:column;gap:8px;max-width:80ch}.stepreply button{font-size:14px}.stepreply textarea{width:100%;min-height:64px;margin:0;font:inherit;font-size:15px;padding:8px 10px;border-radius:10px;border:1px solid var(--blue);background:var(--card);color:var(--ink);resize:vertical}
.sendto{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--slate);margin:0 0 8px}.sendto select,.sendto input{font:inherit;font-size:16px;color:var(--ink);background:var(--card);border:1px solid var(--mist);border-radius:8px;padding:6px 10px;min-width:240px;max-width:100%}.sendto input:focus{outline:2px solid var(--blue);outline-offset:1px}.combo{position:relative;display:inline-block;max-width:100%}.f .combo{display:block}.f .combo input{width:100%}.combolist{position:absolute;z-index:40;left:0;top:100%;min-width:100%;width:max-content;max-width:min(420px,92vw);max-height:300px;overflow:auto;margin:4px 0 0;padding:4px;list-style:none;background:var(--card);color:var(--ink);border:1px solid var(--mist);border-radius:10px;box-shadow:var(--lift)}.combolist li{display:flex;flex-direction:column;gap:1px;padding:7px 10px;border-radius:7px;cursor:pointer;font-size:14px;line-height:1.3}.combolist li span{font-size:12px;color:var(--slate)}.combolist li.on,.combolist li:hover{background:var(--paper)}
.grow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 16px;padding:14px 16px;border:1px solid var(--mist);border-radius:14px;background:var(--card);margin:0 0 10px}.grow .gt{font-size:17px;font-weight:650;color:var(--ink);text-decoration:none}.grow .gt:hover{text-decoration:underline}
.grow .gres{grid-column:1/-1;font-size:15px;line-height:1.45;max-width:90ch}.grow .gnext{grid-column:1/-1;font-size:14px;color:var(--slate);max-width:90ch}.grow .gwho{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--slate);white-space:nowrap;min-width:0}.grow .gwho .name{overflow:hidden;text-overflow:ellipsis;min-width:0}.grow .gwho .ago{flex:none}.gsec{margin:22px 0 10px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--slate)}
.av.bot{border-radius:7px;width:26px;height:26px;font-size:12px}.log li.frombot{background:color-mix(in srgb,#C8643C 9%,transparent);border-radius:10px;border-top:0;padding:8px 10px;margin:4px 0}.botname{font-size:13px;color:var(--ink)}.youname{color:var(--ink)}
.btnlink{padding:6px 12px;border:1px solid var(--slate);border-radius:6px;color:inherit;text-decoration:none}
[hidden]{display:none!important}
/* The hub (P100): the queue in a thin window kept open beside the work, so only the queue and its count show. */
.hub #q,.hub #deckbody,.hub #areas{display:none!important}.hub #page{max-width:none;padding:8px}.hub .topbar{padding:6px 0}
.hub .vhead{margin:4px 0 10px}.hub .vhead h1{font-size:20px}.hub .vhead p{font-size:13px}.hubbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.hubbar small{color:var(--slate)}
.pill.talk{border-color:var(--blue);color:var(--blue);letter-spacing:0;font-weight:600}.talkpane{margin-bottom:18px}.talkpane .talkline{margin:8px 0;line-height:1.4}.talkpane .talkline span{color:var(--slate)}
.listbar{display:flex;gap:10px;align-items:center;margin:0 0 14px}.listq{flex:1;max-width:420px;padding:9px 12px;border-radius:10px;border:1px solid var(--mist);background:var(--card);color:var(--ink);font:inherit}.listn{color:var(--slate)}
.notecompose textarea{width:100%;font:inherit;padding:10px;border-radius:10px;border:1px solid var(--mist);background:var(--paper);color:var(--ink)}.notecompose .row{display:flex;gap:8px;align-items:center;margin-top:8px}
.note{padding:10px 0;border-bottom:1px solid var(--mist)}.note p{margin:6px 0 0}.pill.personal{border-color:var(--blue2,#5B9BFF);color:var(--blue2,#5B9BFF)}.pill.business{border-color:var(--blue);color:var(--blue)}.pill.log{border-color:var(--ok,#2E9E6B);color:var(--ok,#2E9E6B)}.note.log p{white-space:pre-wrap}
.idea .feedback{margin-top:10px;padding:10px 12px;border-left:3px solid var(--blue);background:var(--paper);border-radius:8px}
#today{margin:10px 0 14px;padding:12px 14px;border-radius:14px;background:#ffffff14;border:1px solid #ffffff26;color:var(--deck-ink)}#today .todayhead{display:flex;gap:8px;align-items:center;flex-wrap:wrap}#today .todayhead button{margin-left:auto;color:var(--deck-ink)}
.todaylist{list-style:none;margin:8px 0 0;padding:0;display:grid;gap:4px}.todaylist li{line-height:1.4;min-width:0;overflow-wrap:anywhere}.todaylist .tt{font-variant-numeric:tabular-nums;opacity:.75;display:inline-block;min-width:64px}.todaylist a{color:#BFD7FF}
/* A quiet header on a phone (P114, the Dec 3 review): the views in one row that scrolls sideways, and the six tools
   (theme, members, voice, report, help, sign out) behind one More button. Wider screens show everything as before. */
/* P165 (card 7fd9284b, the owner approved 4 Dec): one top bar. My queue, Hub and Board up top; every other view and
   every tool behind More, at every width. */
#more-btn{display:inline-block}.tools{display:none}.tools.open{display:flex;flex-wrap:wrap;gap:8px;width:100%;align-items:center;padding:8px 0 4px;border-top:1px solid #ffffff1f}
#morenav{display:flex;flex-wrap:wrap;gap:2px;width:100%}#morenav a{color:var(--deck-soft);text-decoration:none;padding:6px 12px;border-radius:999px;font-size:14px}#morenav a:hover{background:#ffffff14;color:#fff}
#morenav a[aria-current="true"]{background:#ffffff26;color:#fff;font-weight:650}#morenav b{font-weight:700;color:#FFC46B;margin-left:4px}#more-btn.on{background:#ffffff26}
@media (max-width:760px){#more-btn{display:inline-block;margin-left:auto}.tools{display:none;width:100%;flex-wrap:wrap;gap:8px}.tools.open{display:flex}
#nav{flex-wrap:nowrap;overflow-x:auto;width:100%;-webkit-overflow-scrolling:touch;scrollbar-width:none}#nav::-webkit-scrollbar{display:none}#nav a{white-space:nowrap;flex:none}}
/* P115: a bold one-line summary on every card that has one; copy boxes bigger and clearer (the Dec 3 review). */
.csum{font-weight:700;font-size:13px;line-height:1.35;margin:4px 0 2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.code{padding:8px 8px 8px 12px;border-radius:10px;border-width:1.5px;gap:10px;align-items:center}.code code{font-size:14px;line-height:1.5}
.code .copy{font-size:13px;font-weight:700;padding:6px 14px;border-radius:8px;border-color:var(--blue);background:var(--blue);color:#fff;min-height:32px}
.code .copy.done{background:var(--ok);border-color:var(--ok)}
.fileitem{display:inline-flex;flex-direction:column;gap:2px;vertical-align:top}.fileby{font-size:11px;color:var(--slate)}audio.voice{max-width:280px;height:36px}
.mmwrap{padding:8px;overflow:hidden}.mindmap{width:100%;height:auto;display:block}.mm-edge{stroke:var(--mist);stroke-width:2}.mm-edge.thin{stroke-width:1}.mm-edge.rel{stroke:var(--blue);stroke-dasharray:6 5;stroke-width:1.5}
.mm-node{fill:var(--card);stroke:var(--blue);stroke-width:2}.mm-center{fill:var(--navy);stroke:var(--blue2,#5B9BFF);stroke-width:3}.mm-center-t{fill:#fff;font:700 18px system-ui}
.mm-branch{fill:var(--ink);font:700 12px system-ui}.mm-more{fill:var(--slate);font:11px system-ui}.mm-leaf{fill:var(--ink);font:12px system-ui}.mm-leaf.hot{fill:var(--amber);font-weight:700}
.mm-dot{fill:var(--blue)}.mm-dot.hot{fill:var(--amber)}.mmlist summary{font-weight:700;cursor:pointer}.mmlist ul{margin:8px 0 0;padding-left:18px}
@media (max-width:760px){.mm-leaf{display:none}.mm-branch{font-size:15px}.mm-more{font-size:14px}}
.capture{padding:10px;margin:8px 0}.kinds{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}.kinds .kind{border:1px solid var(--mist);background:var(--card);color:var(--ink);border-radius:999px;padding:5px 12px;font-size:13px;cursor:pointer}.kinds .kind.on{background:var(--blue);border-color:var(--blue);color:#fff;font-weight:650}.qnav{margin:-6px 0 12px;font-size:14px}#headline a{color:inherit;font-weight:600;margin-left:6px}.capture textarea{width:100%;box-sizing:border-box;font:inherit;padding:8px;border:1px solid var(--mist);border-radius:8px;background:var(--card);color:var(--ink)}.capture .row{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}
@media (max-width:760px){/* tap targets */button,select,input,summary,#nav a,.tools a,.lanehead,.mark{min-height:44px!important;box-sizing:border-box}}
#nav a,.tools a{display:inline-flex;align-items:center}
#nav a.wide{display:none}
@media (min-width:1180px){#nav a.wide1{display:inline-flex}#morenav a.wide1{display:none}}
.needmore{list-style:none;border:1px solid var(--mist);border-radius:12px;background:var(--card);color:var(--ink);padding:4px 14px 12px;margin-top:-4px}.needfull{white-space:pre-wrap}.denybox{padding-top:12px}.denybox textarea{width:100%;box-sizing:border-box;font:inherit;font-size:16px;padding:8px 10px;border:1px solid var(--mist);border-radius:8px;background:var(--card);color:var(--ink)}
.needs{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px}
.needrow{display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--mist);border-radius:12px;background:var(--card);color:var(--ink)}
.needtext{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.needtext b{font-weight:600}.needcard{font-size:13px;color:var(--slate)}
.needact{display:flex;gap:8px;flex-shrink:0}.needact button,.needact a.needopen{min-height:44px;min-width:96px;font-size:15px;font-weight:600;border-radius:10px;display:inline-flex;align-items:center;justify-content:center;padding:0 16px}
.needyes{background:#1F7A4D;color:#fff;border:0}.needno{background:transparent;color:var(--ink);border:1px solid var(--slate)}
@media (max-width:760px){.needrow{flex-direction:column;align-items:stretch}.needact button,.needact a.needopen{flex:1}}
.rel{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px}.rel li{line-height:1.45}
.sure{position:fixed;inset:0;z-index:50;background:#0b1a3399;display:flex;align-items:center;justify-content:center;padding:16px}.surebox{background:var(--card);color:var(--ink);border-radius:14px;padding:20px 22px;max-width:440px;width:100%;box-shadow:0 12px 40px #0006}.surebox p{margin:0 0 16px;font-size:16px;line-height:1.45}.surebox textarea{width:100%;box-sizing:border-box;margin:0 0 14px;font:inherit}
#needsdeck .lane{margin:16px 0 0}#needsdeck .lanehead h2,#needsdeck .lanehead .hint,#needsdeck .lanehead .caret{color:var(--deck-ink,#fff)}#needsdeck .lanehead .hint{opacity:.75}
.standhead{font-size:13px;color:var(--slate);padding-left:9px}.standnote{margin:-4px 0 10px 9px;font-size:13px}.standnote.old{color:var(--ink);font-weight:600}.pagesum{display:block;width:100%;box-sizing:border-box;font:inherit;font-weight:700;font-size:16px;line-height:1.4;color:var(--ink);background:transparent;border:1px solid transparent;border-radius:8px;padding:4px 8px;margin:2px 0 8px;resize:none;overflow:hidden}.pagesum:hover:not([readonly]),.pagesum:focus{border-color:var(--mist);outline:none}.pagesum::placeholder{font-weight:400;color:var(--slate)}
.copyf{font-size:12px;padding:3px 10px;margin-left:6px;align-self:flex-start}.f .copyf{margin:4px 0 0}.chip .copyf{margin-left:4px;padding:1px 8px}
.recapnav{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin:4px 0 12px}.recapnav input{font:inherit;font-size:14px;padding:4px 8px;border:1px solid var(--mist);border-radius:8px;background:var(--card);color:var(--ink)}.recapsum{padding:12px 14px;margin:0 0 14px}.recapsum p{margin:0;line-height:1.55;max-width:80ch}.wklist{list-style:none;margin:0 0 18px;padding:0;display:flex;flex-direction:column;gap:6px}.wklist li{line-height:1.45}
html{-webkit-text-size-adjust:100%;text-size-adjust:100%}
@media (max-width:760px){/* P160 phone */#page *,header *{min-width:0}#page p,#page li,#page h1,#page h2,#page h3,#page span,#page div,#page label,.qbody,.needrow{overflow-wrap:anywhere;word-break:break-word}#page a{overflow-wrap:anywhere;word-break:break-all}.stepacts,.sendto,.needact,.kinds,.bar,.tools.open{flex-wrap:wrap}.needact{flex-shrink:1}.needact button,.needact a.needopen{min-width:0}#page button{white-space:normal;max-width:100%;height:auto}.sendto select,.sendto input{min-width:0;width:100%;flex:1 1 100%}#page input,#page select,#page textarea{max-width:100%;box-sizing:border-box}textarea::placeholder{white-space:pre-wrap}#nav{flex-wrap:wrap;overflow-x:visible}}
/* P169 the shared capture box in the Board header */
#boardcap{max-width:860px}#boardcap .capture{margin:8px 0;color:var(--ink);border-radius:14px}
/* P168 Board: two pickers instead of the pill rows, a plain headline, Today below the lanes. */
#tiles.pickers{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;padding-bottom:10px}#tiles.pickers select{border-radius:999px;border:1px solid #ffffff2e;background:#ffffff14;color:#fff;padding:6px 12px;font:inherit;font-size:14px;max-width:100%}#tiles.pickers option{color:#0B1F3A}
#headline{font-size:20px;line-height:1.3;font-weight:650;margin:6px 0 4px;max-width:none}#headline a{text-decoration:none;color:#BFD7FF}
body>#app>#today,#app>#today{margin:0 max(16px,calc((100% - 1240px)/2)) 40px;background:var(--card);border-color:var(--mist);color:var(--ink)}#app>#today .todaylist a{color:var(--blue)}#app>#today .todayhead button{color:var(--ink)}
/* P167 card page: one column, facts folded, log folded. */
.cols.one{grid-template-columns:minmax(0,1fr);max-width:820px}
.facts{margin:12px 0 4px;border-top:1px solid var(--mist);padding-top:8px}.facts>summary{display:flex;gap:10px;align-items:center;cursor:pointer;list-style:none;font-size:13px;color:var(--slate)}.facts>summary::-webkit-details-marker{display:none}
.facts .factline{flex:1;min-width:0}.facts .editf{color:var(--blue);font-weight:600}.facts[open] .meta{margin-top:10px}
.logfold>summary{display:flex;gap:8px;align-items:center;cursor:pointer;list-style:none}.logfold>summary::-webkit-details-marker{display:none}.logfold>summary h2{margin:0}
.logfold .lcount{font-size:12px;color:var(--slate);border:1px solid var(--mist);border-radius:999px;padding:1px 8px}.logfold>summary::after{content:"Show";margin-left:auto;font-size:13px;color:var(--blue);font-weight:600}.logfold[open]>summary::after{content:"Hide"}
/* P166 My queue: capture box first with its chips on one line, status pills, standard cards. */
.kindsel{display:none}
.sendbox{display:flex;flex-direction:column;gap:8px;padding:10px;border:1px solid var(--mist);border-radius:12px;background:var(--paper);max-width:80ch}.sendbox textarea{width:100%;box-sizing:border-box;min-height:44px;font:inherit;padding:8px 10px;border-radius:10px;border:1px solid var(--mist);background:var(--card);color:var(--ink);resize:vertical}
.sendbox[hidden]{display:none}.talk:not(.pill){border-left:3px solid var(--blue);padding:2px 0 2px 12px;margin:4px 0;max-width:80ch}.talk p{margin:4px 0;font-size:14px}.talk .me{color:var(--slate)}.talk small{color:var(--slate)}.whys{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.whys button[aria-pressed=true]{background:var(--blue);border-color:var(--blue);color:#fff}.keeprule{font-size:14px;display:flex;gap:6px;align-items:center;margin:0}.keeprule input{width:auto;margin:0}.sendbox textarea.need{border-color:var(--blue);box-shadow:0 0 0 2px var(--blue)}.sbrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.sbto{display:flex;align-items:center;gap:8px;flex:1 1 220px;min-width:0;margin:0}.sbto>span{font-size:13px;color:var(--slate)}.sbto .combo{flex:1;min-width:0}
.sbto .combo input{width:100%;box-sizing:border-box;font:inherit;font-size:15px;color:var(--ink);background-color:var(--card);border:1px solid var(--slate);border-radius:8px;padding:6px 30px 6px 10px;cursor:pointer;background-repeat:no-repeat;background-position:right 10px center;background-size:12px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 8'%3E%3Cpath d='M1 1l5 5 5-5' fill='none' stroke='%235A6B82' stroke-width='2'/%3E%3C/svg%3E")}
.attach.rec.on{background:#C0392B;border-color:#C0392B;color:#fff}.caprow .attach.rec{width:auto;padding:0 12px;font-size:14px}
/* P173 one button scale */.qbody button.small,.stepacts button,.sendbox .attach,.sendbox .qact button{min-height:34px;font-size:13px;padding:4px 10px}.qbody .qwhy{font-size:14px}
@media (max-width:760px){/* P170 words lead, buttons follow; one kind dropdown */.caprow .kinds{display:none}.caprow .kindsel{display:block;flex:1 1 auto;min-width:0;font:inherit;font-size:16px;color:var(--ink);background:var(--card);border:1px solid var(--slate);border-radius:10px;padding:6px 10px}.qtitle{font-size:20px}.qsteps,.qhow,.mysteps .steptext,.qbody .qwhy{font-size:16px;line-height:1.5}.qcard{font-size:14px;color:var(--ink);margin-left:0}.qbody button.small,.stepacts button,.sendbox .attach{min-height:34px!important;font-size:13px;padding:4px 10px}.opt{padding:10px 12px}}
.caprow{display:flex;gap:8px;align-items:center;margin-top:6px;position:relative}.caprow.tight .kinds{position:absolute;visibility:hidden;pointer-events:none}.caprow.tight .kindsel{display:block;flex:1 1 auto;min-width:0;font:inherit;font-size:16px;color:var(--ink);background:var(--card);border:1px solid var(--slate);border-radius:10px;padding:6px 10px}.caprow .kinds{flex:1 1 auto;min-width:0;flex-wrap:nowrap!important;overflow-x:auto;scrollbar-width:none;margin:0;-webkit-mask-image:linear-gradient(90deg,#000 88%,transparent);mask-image:linear-gradient(90deg,#000 88%,transparent)}.caprow .kinds::-webkit-scrollbar{display:none}
.caprow.quiet .kinds,.caprow.quiet .kindsel{display:none!important}.caprow .capmore{margin-right:auto}.caprow .kind{flex:none}.caprow .attach,.caprow>button:last-child{flex:none}.caprow .attach{width:36px;height:36px;padding:0;border-radius:999px;font-size:20px;line-height:1}.caprow>button:last-child{background:var(--blue);color:#fff;border-color:var(--blue);font-weight:650}
.spills{display:flex;gap:6px;margin:10px 0 6px;overflow-x:auto;scrollbar-width:none}.spills::-webkit-scrollbar{display:none}
.spill{flex:none;border:1px solid var(--mist);background:var(--card);color:var(--slate);border-radius:999px;padding:5px 12px;font-size:13px;cursor:pointer}.spill b{color:var(--ink);margin-right:2px}.spill.hot b{color:var(--warn)}
.spill[aria-selected="true"]{background:var(--blue);color:#fff;border-color:var(--blue)}.spill[aria-selected="true"] b{color:#fff}
.qgroup{display:flex;gap:10px;align-items:center;width:100%;text-align:left;background:var(--card);border:1px solid var(--mist);border-radius:12px;padding:12px 14px;margin:10px 0 6px;font:inherit;color:var(--ink);cursor:pointer}.qgroup .gtitle{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}.qgroup .gn{flex:none;color:var(--blue)}.qgroup .caret{flex:none;font-size:13px;color:var(--slate)}
.scard{display:flex;gap:10px;align-items:center;background:var(--card);border:1px solid var(--mist);border-radius:12px;padding:10px 12px;margin:6px 0}.scard.urg{border-left:3px solid var(--warn)}
.scard .stext{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.scard .stitle{color:var(--ink);font-weight:600;text-decoration:none;font-size:15px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
/* P233: two lines before the cut, the whole summary on hover. */.scard .ssum{font-size:13px;color:var(--slate);display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-clamp:2;overflow:hidden;overflow-wrap:anywhere}.scard .sact{flex:none;font-size:13px;font-weight:600;color:var(--blue);text-decoration:none;padding:6px 10px;border:1px solid var(--mist);border-radius:8px}
@media (max-width:760px){/* P162 no focus zoom */input,select,textarea{font-size:16px!important}}
@media (max-width:760px){/* P167 facts stack on a phone */.facts .meta{grid-template-columns:minmax(0,1fr)}}
@media (max-width:760px){/* P166 titles break between words */#page .scard .stitle,#page a.qcard{word-break:normal;overflow-wrap:anywhere}.spill{padding:5px 10px}}
@media (max-width:760px){/* P165 one top bar on a phone */.topbar{flex-wrap:wrap;gap:6px}#title{display:none}#nav{width:auto;flex:1 1 auto;flex-wrap:nowrap;margin-right:0}#nav a{padding:6px 10px}#more-btn{margin-left:auto}}
/* P220 Ask the Brain is a bottom sheet on a phone */@media (max-width:760px){#ask{right:0;left:0;bottom:0;width:100%;max-height:85vh;border-radius:16px 16px 0 0}#ask-btn{right:14px;bottom:14px}}
</style></head><body>
<section id="signin" hidden><h1>Sign in</h1>
<form id="signin-form"><label>Workspace<input name="tenant" required autocomplete="organization"></label>
<label>Email<input name="email" type="email" required autocomplete="email"></label><button>Email me a link</button></form>
<p id="signin-sent" hidden>If that address is in the workspace, a link is on its way. It works once, for 15 minutes.</p></section>
<p id="boot" class="empty loading" role="status">Loading…</p><div id="app" hidden><header class="deck"><div class="topbar"><a href="/" class="mark" aria-label="Board" data-v="board"><img src="/icon.svg?v=${ICON_V}" alt="" width="28" height="28"></a><h1 id="title">Board</h1><nav id="nav" aria-label="Views"><a href="/queue" data-v="queue">My queue<b id="queue-n"></b></a><a href="/hub" data-v="hub">Hub</a><a href="/" data-v="board">Board</a><a class="wide wide1" href="/pending" data-v="pending">Snoozed<b class="pendn"></b></a><a class="wide wide1" href="/projects" data-v="projects">Projects</a><a class="wide wide1" href="/agents" data-v="agents">Agents</a><a class="wide wide1" href="/week" data-v="week">Recap</a></nav><input id="q" type="search" placeholder="Search cards  /" title="Search card titles, summaries and notes. Press / to jump here" aria-label="Search card titles, summaries and notes">
<button class="ghost" id="more-btn" aria-expanded="false" aria-controls="tools">More</button><div class="tools" id="tools"><nav id="morenav" aria-label="More views"><a class="wide1" href="/pending" data-v="pending">Snoozed<b id="pend-n" class="pendn"></b></a><a href="/clients" data-v="clients">Get clients</a><a href="/roles/lead-discovery" data-v="roles">Roles</a><a class="wide1" href="/projects" data-v="projects">Projects</a><a class="wide1" href="/agents" data-v="agents">Agents</a><a href="/library" data-v="library">Library</a><a href="/map" data-v="map">Map</a><a class="wide1" href="/week" data-v="week">Recap</a><a href="/knowledge" data-v="knowledge">Knowledge</a><a id="source" target="_blank" rel="noopener noreferrer" hidden>Source code</a></nav><button class="ghost" id="theme-btn" title="Switch the whole board between light and dark">Dark</button><button class="ghost" id="members-btn" title="Who can sign in, and what each person may do" hidden>Members</button><span id="who"></span>
<button class="ghost" id="voice-btn" aria-pressed="false" title="Speak your replies and hear the assistants' replies read out">Voice off</button><button class="ghost" id="issue-btn" title="An idea, or something on this page that is wrong or missing">Idea or problem</button><button class="ghost" id="help-btn" title="Keyboard shortcuts" aria-label="Keyboard shortcuts">Shortcuts</button><button class="ghost" id="signout" title="Sign out of the Brain on this browser">Sign out</button></div></div>
<p id="readonly" class="watchbar warn" role="status" hidden></p><div id="deckbody"><p id="headline" aria-live="polite"></p><p id="counts"></p><div id="watchbar" hidden></div>
<div id="boardcap"></div>
<div id="tiles" class="pickers" role="group" aria-label="Show"><select id="lanepick" aria-label="Lane"></select><select id="areapick" aria-label="Area"></select></div><div id="needsdeck"></div></div></header>
<div id="areas" hidden></div>
<main id="lanes"><p class="empty loading" role="status">Loading the board…</p></main><div id="today" hidden></div><main id="page" hidden></main>${CREDIT}
<button id="ask-btn" type="button" aria-controls="ask" aria-expanded="false" title="Ask Matano Brain about any work">Ask</button>
<div id="ask" hidden role="dialog" aria-label="Ask Matano Brain"><div class="askhead"><h2>Ask Matano Brain</h2><button type="button" class="ghost small" id="ask-close">Close</button></div>
<div id="ask-log" aria-live="polite"><p class="ask-hint">Ask how any work stands, for example: is the new website live yet? Claude answers from the board and links the cards it read.</p></div>
<form id="ask-form"><textarea name="q" rows="1" maxlength="500" placeholder="Ask about any work" aria-label="Your question" enterkeyhint="send"></textarea><button type="submit">Ask</button></form></div></div>
<aside id="panel" hidden></aside>
<button id="talk" type="button" hidden aria-pressed="false">Speak</button>
<div id="issue" hidden role="dialog" aria-modal="true" aria-label="Idea or problem"><div></div></div>
<div id="help" hidden role="dialog" aria-modal="true" aria-label="Keyboard shortcuts"><div><h2>Keyboard shortcuts</h2><dl>
<dt><kbd>/</kbd></dt><dd>Search the board</dd><dt><kbd>n</kbd></dt><dd>File something new</dd>
<dt><kbd>j</kbd> <kbd>k</kbd></dt><dd>Next and previous card in the lane</dd><dt><kbd>Esc</kbd></dt><dd>Close the card, or stop editing</dd>
<dt><kbd>Ctrl</kbd>+<kbd>Enter</kbd></dt><dd>Send the message you are typing to Main</dd><dt><kbd>?</kbd></dt><dd>This list</dd></dl>
<p><button id="help-close">Close</button></p></div></div>
<div id="toast" hidden role="status"></div>
<script src="/board.js"></script></body></html>`;

export const BOARD_JS = `"use strict";
// A lane's id, what a person reads for it, and what it means. The order is the order on the page: what waits on a person first.
const LANES = [["needs","Needs you","Stopped until you act"],["progress","Working","Somebody is on it now"],["staging","Ready for release","Built. Its owner files the release, or names what it waits on"],["inbox","Inbox","Filed. A coordinator sorts these"],["queued","Ready","Sorted, waiting to be picked up"],["pending","Snoozed","You put these aside until a time you picked. Each comes back by itself then"],["parked","Parked","Waits on someone or something outside (a reply, a delivery). Its owner looks again on its review day"],["backlog","Backlog","Ideas for later. Nobody is on these, and they do not count as parked"],["done","Done","Finished, newest first"]];
// What an empty lane means, said in that lane (audit item 12).
const LANE_EMPTY = { needs: "Nothing needs you right now.", progress: "Nobody is working on a card right now.", staging: "Nothing is waiting to be released.", inbox: "Nothing new to sort.", queued: "Nothing is waiting to be picked up.", pending: "Nothing is snoozed.", parked: "Nothing is waiting on someone outside.", backlog: "No ideas saved for later.", done: "Nothing finished yet." };
const LANE_NAME = Object.fromEntries(LANES.map((l) => [l[0], l[1]]));
const PRIORITIES = [["urgent","Urgent"],["high","High"],["normal","Normal"],["low","Low"]];
const store = { get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v === null ? d : v; } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (v === undefined || v === null || v === false) continue; if (k === "text") e.textContent = String(v); else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? "" : v); } for (const c of kids) if (c !== null && c !== undefined && c !== false) e.append(c); return e; };
// Text from cards and asks, drawn with its links and commands usable on a phone.
// An http or https address becomes a link that opens in a new tab; nothing else
// does. A command shows in a box with a Copy button: text in backticks, or a line
// (or the part after "Label: ") that opens with a known command word. A note
// after the command in brackets, set off by two spaces, stays plain text.
const BT = String.fromCharCode(96);
const CMD_START = /^(?:npx|npm|pnpm|yarn|bun|node|git|gh|cd|ls|cat|rm|rmdir|mkdir|cp|mv|chmod|curl|wget|ssh|scp|sudo|brew|apt|apt-get|openssl|wrangler|python3?|pip3?|docker|echo|export|source|powershell|pwsh|winget|choco|(?:Get|Set|New|Remove|Invoke|Start|Stop|Test)-[A-Z][A-Za-z]*)\\s/;
// A bare address links too (card ab5ec76c): www. or a name ending in a common web suffix, like example.com/check,
// never part of an email, a path or a longer word. It opens over https.
const URL_RE = /(?:https?:\\/\\/|(?<![\\w@.\\/-])(?:www\\.|(?:[a-z0-9-]+\\.)+(?:com|net|org|io|ai|dev|app|co|us|biz|info|me|tech|digital|site)\\b))[^\\s<>"'\\x60]*/gi;
// One tap copies (P139): a small Copy beside a value worth pasting elsewhere. get is the value, or a function
// that reads it at the moment of the tap.
function copyBtn(get, what, text = "Copy") {
  const b = el("button", { type: "button", class: "ghost small copyf", text, title: "Copy " + what, "aria-label": "Copy " + what, onclick: async (e) => {
    e.preventDefault(); e.stopPropagation();
    const v = typeof get === "function" ? get() : get; if (!v) return toast("Nothing to copy yet");
    try { await navigator.clipboard.writeText(v); b.textContent = "Copied"; toast("Copied"); setTimeout(() => (b.textContent = text), 1500); } catch { toast(v); }
  } });
  return b;
}
function copyCode(code, block) {
  const b = el("button", { type: "button", class: "copy", text: "Copy", "aria-label": "Copy: " + code, onclick: async (e) => {
    e.preventDefault(); e.stopPropagation();
    try { await navigator.clipboard.writeText(code); b.textContent = "Copied"; b.classList.add("done"); toast("Copied"); setTimeout(() => { b.textContent = "Copy"; b.classList.remove("done"); }, 1800); } catch { toast(code); }
  } });
  return el("span", { class: block ? "code cmd" : "code" }, el("code", { text: code }), b);
}
// A full card or ask id, or "card 1a2b3c4d" / "ask 1a2b3c4d" as sessions quote them, is a link (P105).
const ID_RE = /\\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\b|\\b([Cc]ard|[Aa]sk)\\s+([0-9a-f]{8})\\b/g;
function idLinked(text) {
  const out = []; let at = 0;
  for (const m of text.matchAll(ID_RE)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    const ask = m[2] && /^a/i.test(m[2]), id = m[1] || m[3], href = (ask ? "/asks/" : "/cards/") + id;
    if (m[1]) out.push(link(href, id, "idlink"));
    else out.push(m[2] + " ", link(href, id, "idlink"));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
function linked(text) {
  const out = []; let at = 0;
  for (const m of text.matchAll(URL_RE)) {
    let u = m[0].replace(/[.,;:!?]+$/, "");
    while (u.endsWith(")") && (u.match(/\\(/g) || []).length < (u.match(/\\)/g) || []).length) u = u.slice(0, -1);
    if (m.index > at) out.push(...idLinked(text.slice(at, m.index)));
    out.push(el("a", { href: /^https?:/i.test(u) ? u : "https://" + u, target: "_blank", rel: "noopener noreferrer", class: "ext", text: u }));
    at = m.index + u.length;
  }
  if (at < text.length) out.push(...idLinked(text.slice(at)));
  return out;
}
const PASTE_LABEL = /\\b(?:paste|type|enter)\\b[^:]{0,40}$/i, PASTE_QUOTE = /\\b(?:[Tt]ype|[Pp]aste|[Ee]nter)\\s+"([^"]{2,})"/;
function richLine(line) {
  const parts = line.split(BT);
  if (parts.length >= 3) return parts.flatMap((p, i) => {
    if (i % 2 === 0) return linked(p);
    const closed = i < parts.length - 1;
    return closed && p.trim() ? [copyCode(p.trim())] : linked(BT + p + (closed ? BT : ""));
  });
  const colon = line.indexOf(": ");
  // Words to paste or type, after "Paste this: " or "Type: ", or in quotes after Type, are a box too (P209).
  if (colon > 0 && colon < 80 && PASTE_LABEL.test(line.slice(0, colon)) && line.slice(colon + 2).trim()) return [...linked(line.slice(0, colon + 2)), copyCode(line.slice(colon + 2).trim(), true)];
  const q = line.match(PASTE_QUOTE);
  if (q) { const at = q.index + q[0].indexOf(q[1]) - 1; return [...linked(line.slice(0, at)), copyCode(q[1], true), ...linked(line.slice(at + q[1].length + 2))]; }
  for (const lead of colon > 0 && colon < 80 ? [0, colon + 2] : [0]) {
    const rest = line.slice(lead);
    if (!CMD_START.test(rest)) continue;
    const cut = rest.search(/\\s{2,}\\(/), cmd = (cut < 0 ? rest : rest.slice(0, cut)).trim();
    return [...linked(line.slice(0, lead)), copyCode(cmd, true), ...(cut < 0 ? [] : linked(rest.slice(cut)))];
  }
  return linked(line);
}
function rich(text) {
  const s = String(text == null ? "" : text);
  if (s.startsWith("\\u0001")) return [copyCode(s.slice(1), true)];
  const out = [];
  String(text == null ? "" : text).split("\\n").forEach((line, i) => { if (i) out.push("\\n"); out.push(...richLine(line)); });
  return out;
}
const clear = (e) => { while (e.firstChild) e.removeChild(e.firstChild); };
const typing = () => { const a = document.activeElement; return a && (a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT"); };
let me = null, cards = [], current = null;

function toast(t) { const b = $("#toast"); b.textContent = t; b.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (b.hidden = true), 3500); }
async function api(path, { method = "GET", body } = {}) {
  const r = await fetch(path, { method, credentials: "same-origin", headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined });
  const data = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (r.status === 401) { showSignIn(); throw new Error("signed out"); }
  // A tab opened before a release keeps running the old page (P193): say so, once, with a way to reload.
  const b = r.headers && r.headers.get("x-brain-build");
  if (b && typeof BUILD === "string" && b !== BUILD) newBuild();
  return { ok: r.ok, status: r.status, data };
}
let buildTold = false;
function newBuild() {
  if (buildTold) return; buildTold = true;
  document.body.append(el("div", { class: "updatebar", role: "status" }, el("span", { text: "The Brain was updated. Reload to get the latest." }),
    el("button", { type: "button", text: "Reload", onclick: () => location.reload() }), el("button", { type: "button", class: "ghost small", text: "Later", onclick: (e) => e.target.parentNode.remove() })));
}
const who = (actor, kind) => (actor || "somebody") + (kind === "assistant" ? " (assistant)" : "");

// ---- sign-in
// Signed out (or the session ended): the server answers "/" with its own sign-in page.
function showSignIn() { location.assign("/"); }
$("#signin-form").addEventListener("submit", async (ev) => {
  ev.preventDefault(); const f = ev.target;
  try { localStorage.setItem("brain.tenant", f.tenant.value.trim()); } catch {}
  const r = await fetch("/auth/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tenant: f.tenant.value.trim(), email: f.email.value.trim() }) });
  if (r.status === 202) { f.hidden = true; $("#signin-sent").hidden = false; } else toast((await r.json().catch(() => ({}))).error || "Could not send the link");
});
// Signed in through Cloudflare Access, signing out is Access's own page; otherwise the board's session ends here.
$("#signout").addEventListener("click", async () => { if (me && me.logout) return location.assign(me.logout); await api("/auth/signout", { method: "POST", body: {} }).catch(() => {}); showSignIn(); });

// ---- routing: / is the board, /cards/<id> is one card on its own page
const cardPath = () => { const m = /^\\/cards\\/([^/]+)$/.exec(location.pathname); return m ? decodeURIComponent(m[1]) : null; };
function go(path) { if (location.pathname !== path) history.pushState(null, "", path); route(); }
window.addEventListener("popstate", () => route());
// Which view an address is: the board, one card, my queue, agents, the projects, or one project.
function view() {
  const p = location.pathname.length > 1 && location.pathname.endsWith("/") ? location.pathname.slice(0, -1) : location.pathname;
  if (cardPath()) return "card";
  if (p === "/hub") return "hub";
  if (p.startsWith("/asks/")) return "ask";
  // A lane's own address is the board, opened at that lane (P104).
  if (p === "/inbox" || /^\\/lanes\\/[a-z]+$/.test(p)) return "board";
  if (p === "/queue" || p === "/pending" || p === "/agents" || p === "/projects" || p === "/knowledge" || p === "/library" || p === "/clients" || p === "/ideas" || p === "/notes" || p === "/map" || p === "/week") return p.slice(1);
  if (/^\\/roles\\/[a-z-]+$/.test(p)) return "roles";
  if (p.startsWith("/projects/") && p.split("/").length === 3) return "project";
  return "board";
}
$(".mark").addEventListener("click", (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go("/"); });
// Only links to our own pages: the source link goes to another site.
for (const a of document.querySelectorAll("#nav a[data-v], #morenav a[data-v]")) a.addEventListener("click", (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); closeMore(); navTo(a.getAttribute("href")); });
// Moving between the views (P153, the owner, log 17048: "you cannot get in and out of the Hub"). The Hub is the
// side window, opened from the nav on any page. Inside it the nav shows too, and a link opens in the main Brain
// window when there is one, so the Hub stays beside the work. With no main window the Hub itself moves.
const noSideWindow = () => window.matchMedia("(hover: none)").matches;
function openHub() { if (noSideWindow()) return go("/hub"); const w = window.open("/hub", "brain-hub", "popup=yes,width=460,height=1300"); if (w) w.focus(); else go("/hub"); }
function navTo(path) {
  if (path === "/hub") { if (view() !== "hub") openHub(); return; }
  if (view() === "hub" && !noSideWindow() && window.opener && !window.opener.closed) { try { window.opener.location.href = path; window.opener.focus(); return; } catch (e) { /* opened by another site: move here instead */ } }
  go(path);
}
async function route() {
  const v = view(), board = v === "board";
  $("#lanes").hidden = !board; $("#page").hidden = board; $("#q").hidden = !board; $("#deckbody").hidden = !board; if (!board) $("#areas").hidden = true;
  if (!board) $("#today").hidden = true;
  const tab = v === "project" ? "projects" : v === "card" ? "board" : v === "notes" || v === "ideas" ? "library" : v;
  for (const a of document.querySelectorAll("#nav a, #morenav a")) a.setAttribute("aria-current", String(a.dataset.v === tab));
  $("#more-btn").classList.toggle("on", !!document.querySelector('#morenav a[data-v="' + tab + '"]'));
  // Another card says it is loading at once (P154, log 17101: the address changed and the old card stayed on screen).
  if (v === "card") { if (!current || current.id !== cardPath()) { const pg = $("#page"); clear(pg); pg.append(el("p", { class: "empty loading", role: "status", text: "Loading the card\\u2026" })); } if (!cards.length) await load(false); return openPage(cardPath()); }
  if (v === "ask") return openAsk(decodeURIComponent(location.pathname.split("/")[2] || ""));
  // Every page is titled for what it shows (audit item 11), not only the workspace name.
  const TITLES = { board: "Board", queue: "My queue", hub: "My queue", notes: "Notes", ideas: "Ideas", map: "Map", week: "Recap", pending: "Snoozed", agents: "Agents", projects: "Projects", project: "Project", knowledge: "Knowledge", library: "Library", clients: "Get clients", roles: "Roles", ask: "Ask" };
  current = null; document.title = (TITLES[v] || "Board") + " | " + $("#title").textContent;
  // Until the view is drawn, it says it is loading instead of showing the last page or nothing (audit item 12).
  if (!board) { const pg = $("#page"); clear(pg); pg.append(el("p", { class: "empty loading", role: "status", text: "Loading " + (TITLES[v] || "the page").toLowerCase() + "\u2026" })); }
  if (board) { await load(); drawToday(); const lane = laneOfPath(); if (lane) focusLane(lane); return; }
  document.body.classList.toggle("hub", v === "hub");
  if (v === "queue" || v === "hub") return drawQueue();
  if (v === "notes") return drawNotes();
  if (v === "library") return drawLibrary("");
  if (v === "ideas") return drawIdeas();
  if (v === "map") return drawMap();
  if (v === "week") return drawWeek();
  if (v === "pending") return drawPending();
  if (!cards.length) load(false);
  if (v === "agents") return drawAgents();
  if (v === "knowledge") return drawKnowledge("");
  if (v === "clients") return drawClients();
  if (v === "roles") return drawRole(location.pathname.split("/")[2]);
  if (v === "projects") return drawProjects();
  return drawProject(decodeURIComponent(location.pathname.split("/")[2]));
}

// ---- files: photos, video and PDFs on a card
// The server's own size limits (src/files.js), so a file too large is refused when it is picked (P152).
const FILE_MAX = ${JSON.stringify(TYPES)};
// A zip is unpacked by the server onto the card (card e485b324).
const ZIP = "application/zip", ZIP_MAX = ${ZIP_MAX};
const FILE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "video/mp4", "video/quicktime", "video/webm", "application/pdf", "audio/mp4", "audio/x-m4a", "audio/mpeg", "audio/wav", "audio/webm", "audio/aac", "audio/ogg", "message/rfc822", "application/vnd.ms-outlook", "text/markdown"];
// A browser often gives a .msg or .md file no type, or application/octet-stream: the name says what it is (P192).
const BY_EXT = { eml: "message/rfc822", msg: "application/vnd.ms-outlook", md: "text/markdown", markdown: "text/markdown", zip: "application/zip" };
function typeOf(f) {
  if (f.type === "application/x-zip-compressed") return "application/zip";
  if (f.type && f.type !== "application/octet-stream") return f.type;
  return BY_EXT[String(f.name || "").split(".").pop().toLowerCase()] || "";
}
// end typeOf
// Send one file to a card. The body is the file itself, its type the content type.
async function upload(cardId, file) {
  const r = await fetch("/api/cards/" + encodeURIComponent(cardId) + "/files?name=" + encodeURIComponent(file.name || "pasted"), { method: "POST", credentials: "same-origin", headers: { "content-type": typeOf(file) }, body: file });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, data };
}
// Null when any file did not go up: the caller sends nothing, so a line never says "see the attached file" with no
// file (P152, card 0fb3f3b6). The failed files go back in the box to try again or remove.
async function uploadAll(cardId, files, pick) {
  const ids = [], failed = [], why = [];
  for (const f of files) { const r = await upload(cardId, f).catch(() => ({ ok: false, data: {} })); if (r.ok && r.data.file) ids.push(r.data.file.id); else if (r.ok) { const n = r.data.files.length, s = r.data.skipped.length; toast("Unpacked " + n + (n === 1 ? " file" : " files") + " from " + f.name + (s ? ". Skipped " + s + ": the card's log says why" : "")); } else { failed.push(f); why.push((f.name || "A file") + ": " + (r.data.error || "not uploaded")); } }
  if (failed.length) { if (pick) pick.add(failed); toast(why.join(". ") + ". Nothing was sent; the file is still in the box."); return null; }
  return ids;
}
// A voice note, recorded in the browser (P170, log 17715: no voice control anywhere). Tap to record, tap
// again to stop; the recording joins the files picked, as audio the Brain already takes. Hidden where the browser cannot record.
function recorder(add) {
  const can = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  let mr = null, chunks = [];
  const b = el("button", { type: "button", class: "attach rec", text: "Voice", title: "Record a voice note", "aria-label": "Record a voice note", "aria-pressed": "false" });
  b.hidden = !can;
  b.addEventListener("click", async () => {
    if (mr) { mr.stop(); return; }
    let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast("The microphone is not available. Allow it for this site, or attach a recording."); }
    chunks = []; mr = new MediaRecorder(stream);
    mr.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const type = (mr.mimeType || "audio/webm").split(";")[0], ext = type === "audio/mp4" ? "m4a" : type.split("/")[1];
      mr = null; b.textContent = "Voice"; b.classList.remove("on"); b.setAttribute("aria-pressed", "false");
      if (chunks.length) add([new File(chunks, "voice-note-" + Date.now() + "." + ext, { type })]);
    };
    mr.start(); b.textContent = "Stop"; b.classList.add("on"); b.setAttribute("aria-pressed", "true");
  });
  return b;
}
// A button that picks files, the list of what is picked, and paste. take() hands the files over and empties the list.
function picker(label) {
  let files = [];
  const input = el("input", { type: "file", multiple: true, accept: FILE_TYPES.join(",") + ",.eml,.msg,.md,.zip," + ZIP, hidden: true, "aria-label": label });
  const list = el("span", { class: "picker" });
  const draw = () => { clear(list); files.forEach((f, i) => list.append(el("span", { class: "pick" }, f.name || "pasted image", el("button", { type: "button", "aria-label": "Remove " + (f.name || "pasted image"), text: "×", onclick: () => { files.splice(i, 1); draw(); } })))); };
  const mb = (n) => Math.round(n / 1048576);
  const add = (more) => { for (const f of more) {
    const t = typeOf(f);
    if (t === ZIP) { if (f.size > ZIP_MAX) toast(f.name + " is " + mb(f.size) + " MB. The Brain takes a zip up to " + mb(ZIP_MAX) + " MB: split it in two."); else files.push(f); }
    else if (!FILE_TYPES.includes(t)) toast((f.name || "That file") + " is not a photo, a video, a voice note, a PDF, an email (.eml or .msg), a Markdown file or a zip of them");
    else if (f.size > FILE_MAX[t]) toast((f.name || "That file") + " is " + mb(f.size) + " MB. The Brain takes " + (t.startsWith("video/") ? "videos" : "files like it") + " up to " + mb(FILE_MAX[t]) + " MB: trim it, or send a shorter clip.");
    else files.push(f);
  } draw(); };
  input.addEventListener("change", () => { add([...input.files]); input.value = ""; });
  return { input, list, add, rec: recorder(add), btn: el("button", { type: "button", class: "attach", text: label, onclick: () => input.click() }),
    take: () => { const t = files; files = []; draw(); return t; }, count: () => files.length,
    paste: (e) => { const got = [...((e.clipboardData && e.clipboardData.files) || [])]; if (got.length) { e.preventDefault(); add(got); } } };
}
// An assistant writes as "<account> via <client>". Which assistant it was, and
// the account it ran under, so a reply from one is told from a person's at a glance.
const BOTS = [["claude", "Claude", "✳", "#C8643C"], ["codex", "Codex", "Cx", "#0E8A6B"], ["chatgpt", "ChatGPT", "G", "#0E8A6B"], ["openai", "ChatGPT", "G", "#0E8A6B"], ["grok", "Grok", "Gk", "#3A3F4B"], ["cursor", "Cursor", "Cu", "#5B5BD6"]];
function botOf(actor) {
  const at = String(actor || "").lastIndexOf(" via ");
  const account = at > 0 ? actor.slice(0, at) : String(actor || ""), client = at > 0 ? actor.slice(at + 5) : "";
  const hit = BOTS.find((b) => client.toLowerCase().includes(b[0])) || BOTS.find((b) => account.toLowerCase().includes(b[0]));
  return { account, name: hit ? hit[1] : client || "Assistant", mark: hit ? hit[2] : "AI", color: hit ? hit[3] : "#5A6B82" };
}
// A square badge for an assistant, where a person gets a round one.
function botBadge(bot) {
  const b = el("span", { class: "av bot", title: bot.name + ", running as " + bot.account, "aria-hidden": "true", text: bot.mark });
  b.style.background = bot.color;
  return b;
}
// How a file looks on the page: a picture, a player, or a link.
// Who attached a file and with which AI (P117, the Dec 3 review): "Brain-Build · Claude", or the person's name.
const PROVIDER = { claude: "Claude", codex: "Codex", grok: "Grok", cursor: "Cursor", gemini: "Gemini", openai: "ChatGPT" };
function fileBy(f) {
  if (f.uploaded_by_kind === "person") return f.uploaded_by;
  const agent = f.agent || null, a = agent ? roster.find((r) => r.name === agent) : null;
  const app = (a && PROVIDER[a.provider]) || (/ via (.+)$/.exec(f.uploaded_by || "") || [])[1] || null;
  return [agent, app].filter(Boolean).join(" \u00b7 ") || f.uploaded_by || "";
}
function fileNode(f, onRemove) {
  const node = f.type.startsWith("image/") && f.type !== "image/heic" ? el("a", { href: f.url, target: "_blank", rel: "noopener noreferrer", title: f.name }, el("img", { class: "thumb", src: f.url, alt: f.name, loading: "lazy" }))
    : f.type.startsWith("video/") ? el("video", { class: "thumb", src: f.url, controls: true, preload: "metadata", title: f.name })
    // A voice note plays where it is (the Dec 3 review).
    : f.type.startsWith("audio/") ? el("audio", { class: "voice", src: f.url, controls: true, preload: "metadata", title: f.name })
    : el("a", { class: "filechip", href: f.url, target: "_blank", rel: "noopener noreferrer", text: f.name });
  return el("span", { class: "fileitem" }, node, el("small", { class: "fileby", text: fileBy(f) }), onRemove ? el("button", { type: "button", class: "x", text: "×", title: "Remove " + f.name, "aria-label": "Remove " + f.name, onclick: onRemove }) : null);
}

// ---- the board
// What it shows, top to bottom: a sentence saying what needs a person, a box to
// file something new, a count per status, then the cards status by status with
// the ones waiting on a person first. Parked, Backlog and Done start folded.
const SHOW = 12;
// The board leads with what matters (P116, the Dec 3 review): Needs you and Working open, every other lane folded
// to its heading, opened by tapping its count at the top. The choice is remembered under a new key, so this default
// reaches browsers that kept the old one.
const FOLD_KEY = "brain.fold.v2";
// The lane the Board shows (P168): "" is every lane. A phone starts on Needs you, one lane at a time.
let laneView = store.get("brain.laneView", null);
if (laneView === null) laneView = window.matchMedia("(max-width:760px)").matches ? "needs" : "";
let folded = store.get(FOLD_KEY, { inbox: true, staging: true, queued: true, pending: true, parked: true, backlog: true, done: true }), showAll = {}, areaFilter = "";
const when = (t) => Date.parse(String(t || "").replace(" ", "T") + "Z");
function ago(t) {
  const s = (Date.now() - when(t)) / 1000;
  if (!Number.isFinite(s)) return "";
  if (s < 90) return "just now";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  if (s < 86400) return Math.round(s / 3600) + " hr ago";
  const d = Math.round(s / 86400); return d + (d === 1 ? " day ago" : " days ago");
}
// One time format everywhere (audit item 5): the workspace's time zone, labeled. "Dec 3, 2:15 AM ET". The zone comes
// with /api/me, before anything is drawn.
let ZONE = "UTC", zoneFmt, zoneTime;
function setZone(z) {
  ZONE = z || "UTC";
  zoneFmt = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  zoneTime = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hour: "numeric", minute: "2-digit" });
}
// The zone's short name at a moment: ET all year where there is one, else what the clocks say then (GMT+1).
function zoneName(ms = Date.now()) {
  const say = (style) => { try { return new Intl.DateTimeFormat("en-US", { timeZone: ZONE, timeZoneName: style }).formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName").value; } catch { return ""; } };
  const all = say("shortGeneric"); return /^[A-Z]{2,4}$/.test(all) ? all : say("short") || ZONE;
}
setZone("UTC");
function stamped(t) { const ms = when(t); return Number.isFinite(ms) ? zoneFmt.format(new Date(ms)) + " " + zoneName(ms) : ""; }
const quiet = (c) => { const h = Math.floor((Date.now() - when(c.last_activity_at)) / 3600000); return h >= 48 ? Math.floor(h / 24) + " days" : h + " hr"; };
const day = (d) => new Date(d + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
const today = () => { const n = new Date(); return n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-" + String(n.getDate()).padStart(2, "0"); };
// A round badge with a name's initials, colored by the name so the same owner always looks the same.
function avatar(name) {
  if (!name) return el("span", { class: "av none", text: "?", title: "No owner" });
  const n = String(name).trim();
  const parts = n.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const a = el("span", { class: "av", title: n, text: ((parts[0] || "?")[0] + (parts[1] ? parts[1][0] : "")).toUpperCase() });
  // Dark navy with white initials for everyone (the Dec 3 correction): no color per agent or per model.
  return a;
}
function theme(next) {
  const root = document.documentElement;
  if (next) { root.setAttribute("data-theme", next); store.set("brain.theme", next); }
  const set = root.getAttribute("data-theme");
  const dark = set ? set === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  // Says what pressing it does (audit item 12): switch the whole board to the other theme.
  $("#theme-btn").textContent = dark ? "Light mode" : "Dark mode";
  $("#theme-btn").setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
  return dark;
}
$("#lanepick").addEventListener("change", () => { laneView = $("#lanepick").value; store.set("brain.laneView", laneView); render(); });
$("#areapick").addEventListener("change", () => { areaFilter = $("#areapick").value; render(); });
function closeMore() { $("#tools").classList.remove("open"); $("#more-btn").setAttribute("aria-expanded", "false"); $("#more-btn").textContent = "More"; }
$("#more-btn").addEventListener("click", () => { const t = $("#tools"), open = !t.classList.contains("open"); t.classList.toggle("open", open); $("#more-btn").setAttribute("aria-expanded", String(open)); $("#more-btn").textContent = open ? "Less" : "More"; });
$("#theme-btn").addEventListener("click", () => theme(theme() ? "light" : "dark"));

$("#q").addEventListener("input", () => { clearTimeout(load.t); load.t = setTimeout(load, 250); });
// Today so far (P113, the Dec 3 review: the board felt dead): one line per card filed, started, finished or moved
// today, newest first, who did it and when, in the workspace's time zone. It reads again with the board every 30 seconds.
let todayOpen = false;
async function drawToday() {
  const box = $("#today"); if (!box) return;
  const r = await api("/api/today"); if (!r.ok) return;
  const items = r.data.today || []; clear(box); box.hidden = !items.length; if (!items.length) return;
  const shown = todayOpen ? items : items.slice(0, 5);
  const list = el("ul", { class: "todaylist" }, ...shown.map((t) => el("li", {},
    el("span", { class: "tt", text: zoneTime.format(new Date(when(t.at))) }), " ", el("b", { text: t.who }), " " + t.what + " ",
    t.card_title ? link("/cards/" + encodeURIComponent(t.card_id), t.card_title) : null)));
  const more = items.length > 5 ? el("button", { type: "button", class: "ghost small", text: todayOpen ? "Show less" : "Show all " + items.length, onclick: () => { todayOpen = !todayOpen; drawToday(); } }) : null;
  box.append(el("div", { class: "todayhead" }, el("b", { text: "Today so far" }), el("small", { text: " " + items.length + (items.length === 1 ? " move" : " moves") + ", " + zoneName() + " time" }), more), list);
}
// Open a lane: unfold it and scroll to it. A lane's address (/inbox, /lanes/parked) opens the board this way (P104).
function focusLane(lane) {
  folded[lane] = false; store.set(FOLD_KEY, folded); if (laneView) laneView = lane; render();
  const s = document.getElementById("lane-" + lane); if (s) s.scrollIntoView({ behavior: "smooth", block: "start" });
}
const laneOfPath = () => { const p = location.pathname.replace(/\\/$/, ""); return p === "/inbox" ? "inbox" : (/^\\/lanes\\/([a-z]+)$/.exec(p) || [])[1] || null; };
// The board reads itself again every BOARD_CHECK_MS while it is open (P104, audit item 3), so its lanes and counts
// never disagree with a card page. It redraws only when something changed, never while the person types or drags a
// card, and keeps their place on the page.
const BOARD_CHECK_MS = 30000;
const boardStamp = () => cards.map((c) => c.id + ":" + c.version + ":" + c.lane).join("|");
// Nor while a box in Needs you is open or holds words (P193): a redraw shut it and lost what was typed.
const needsBusy = () => !!document.querySelector("#needsdeck .stepreply:not([hidden])") || [...document.querySelectorAll("#needsdeck textarea")].some((t) => t.value.trim());
async function refreshBoard() {
  if (view() !== "board" || document.hidden || typing() || needsBusy() || document.querySelector(".dragging")) return;
  const before = boardStamp();
  await load(false); drawToday();
  if (view() !== "board" || boardStamp() === before || typing() || needsBusy() || document.querySelector(".dragging")) return;
  const y = window.scrollY; render(); window.scrollTo(0, y);
}
setInterval(refreshBoard, BOARD_CHECK_MS);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshBoard(); });
// Snoozed is in the desktop header and under More (P189): both carry its count.
function setPend(n) { for (const b of document.querySelectorAll(".pendn")) b.textContent = n ? String(n) : ""; }
let early = null;
let boardAsks = [];
// P214: the cards waiting on the person, once each: those in Needs you and those with an open ask in any lane. The
// headline, the lane picker, the Needs you lane, My queue and the tab badge all count this, so they never disagree.
// In a search, only shown is passed, and an ask counts only when its card is among them.
// P234 (the owner, 14 Dec): the count is the open requests, not the cards. One card with 54 requests showed as 1, so My
// queue said 10 while 65 were open. Each open ask counts once, and each card in Needs you with no ask counts once.
const needCount = (list, asks, shown) => { const open = asks.filter((x) => !shown || shown.has(x.card_id)), asked = new Set(open.map((x) => x.card_id)); return open.length + list.filter((c) => c.lane === "needs" && !asked.has(c.id)).length; };
// P188 (card 7fd9284b, an overnight watch, 7 Dec): the board showed 0 in every lane and the "this board is empty"
// welcome while the cards were all there, because a card list the Worker did not give back was read as an empty one.
// A failed read now keeps the cards already shown, says the board did not load, and tries again on its own.
let boardFailed = false, loadRetry = 0;
const LOAD_RETRY_MS = [2000, 5000, 15000];
async function load(draw = true) {
  const q = $("#q").value.trim();
  // The open asks come with the cards, so Needs you can show each one on its own line (P131).
  const asksP = !q && view() === "board" ? api("/api/asks").catch(() => null) : null;
  const r = await (!q && early ? early : api("/api/cards?limit=1000&slim=1" + (q ? "&q=" + encodeURIComponent(q) : ""))).catch(() => ({ ok: false, data: {} }));
  early = null;
  if (!r.ok || !r.data || !Array.isArray(r.data.cards)) {
    boardFailed = true;
    if (loadRetry < LOAD_RETRY_MS.length) setTimeout(() => load(view() === "board"), LOAD_RETRY_MS[loadRetry++]);
    if (draw && view() === "board") render();
    return;
  }
  boardFailed = false; loadRetry = 0;
  cards = r.data.cards;
  if (asksP) { const a = await asksP; if (a && a.ok) boardAsks = a.data.asks || []; }
  if (!q) { const n = needCount(cards, boardAsks), pn = cards.filter((c) => c.lane === "pending").length; $("#queue-n").textContent = n ? String(n) : ""; setPend(pn); }
  if (draw && view() === "board") render();
}
// Whether nudges are reaching the assistants (watch.js). Read once a minute at most, and shown under the headline
// only when something is wrong: no watcher, a watcher gone quiet, an agent it cannot reach, or one not answering.
let watchAt = 0;
async function checkWatch() {
  if (me && me.read_only) return; // the watcher is told nothing then, so it would look stopped
  if (Date.now() - watchAt < 60000) return; watchAt = Date.now();
  const r = await api("/api/watch").catch(() => null); const bar = $("#watchbar"); if (!r || !r.ok || !bar) return;
  const w = r.data, lines = [];
  if (w.state === "never") lines.push("No watcher has ever polled, so assistants hear about new work only when they check in on their own.");
  if (w.state === "silent") lines.push("Nudges have stopped: the watcher last polled " + ago(w.last_poll_at) + ". Assistants are not being told about new work.");
  if (w.state === "ok" && !w.knows_reach) lines.push("The watcher is running an old version, so the board cannot tell which assistants it reaches. Start it with scripts/brain-watch.sh on the machine where it runs, and it keeps itself current from then on.");
  if (w.old_copies && w.old_copies.length) lines.push("An old copy of the watcher is still running beside the current one (" + w.old_copies.length + "). Stop the old copy; the current one keeps itself up to date.");
  for (const n of w.not_responding) lines.push(n.agent + " was nudged and has not answered: " + n.waiting + " waiting, " + (n.last_seen_at ? "last checked in " + ago(n.last_seen_at) : "never checked in") + ".");
  if (w.misowned) lines.push(w.misowned + (w.misowned === 1 ? " open card is" : " open cards are") + " owned by a name that is not an agent, so nothing can nudge " + (w.misowned === 1 ? "it" : "them") + ". The coordinators are told to give each a real owner.");
  if (w.chat_waiting.length) lines.push("Waiting on chat sessions you message yourself: " + w.chat_waiting.map((n) => n.agent + " (" + n.waiting + ")").join(", ") + ".");
  clear(bar); bar.hidden = !lines.length; bar.className = w.state === "ok" ? "watchbar warn" : "watchbar bad";
  for (const l of lines) bar.append(el("p", { text: l }));
}
setInterval(() => { if (!document.hidden) checkWatch(); }, 60000);
function headline() {
  checkWatch();
  const q = $("#q").value.trim(), need = needCount(cards, boardAsks, q ? new Set(cards.map((c) => c.id)) : null), stalled = cards.filter((c) => c.stalled).length, working = cards.filter((c) => c.lane === "progress").length;
  const parts = [];
  if (need) parts.push(need + (need === 1 ? " request needs you." : " requests need you."));
  if (stalled) parts.push(stalled + (stalled === 1 ? " is stalled." : " are stalled."));
  if (!parts.length) parts.push(working ? "Nothing needs you. " + working + " in motion." : cards.length ? "Nothing needs you." : boardFailed ? "The board did not load." : "Nothing here yet.");
  $("#headline").textContent = ($("#q").value.trim() ? "In this search: " : "") + parts.join(" ");
  if (need) $("#headline").append(link("/queue", "Answer them in My queue"));
  counts();
}
// What is really moving: Working counts only cards whose owner wrote within IDLE_HOURS; the rest of Working, Ready
// for release and Ready that sit silent are Idle (the server marks them, src/idle.js). Then what is set aside.
function counts() {
  const n = (f) => cards.filter(f).length;
  const row = [["Working", n((c) => c.lane === "progress" && !c.idle_hours), "In Working and not marked idle. A card held by a person or an app, or waiting on another card, is never marked idle"], ["Idle", n((c) => c.idle_hours), "Owner silent over 2 hours", "idle"],
    ["Ready for release", n((c) => c.lane === "staging"), ""], ["Snoozed", n((c) => c.lane === "pending"), "Put aside until a time, by you or because what they ask is for later"], ["Parked", n((c) => c.lane === "parked"), "Waiting on something outside"], ["Backlog", n((c) => c.lane === "backlog"), "Ideas for later"]];
  const box = $("#counts"); clear(box);
  row.forEach(([label, count, title, cls], i) => { if (i) box.append(" · "); box.append(el("span", { class: cls || "", title: title || null }, el("b", { text: String(count) }), " " + label)); });
}
function dropTarget(node, lane) {
  node.addEventListener("dragover", (e) => { e.preventDefault(); node.classList.add("over"); });
  node.addEventListener("dragleave", () => node.classList.remove("over"));
  node.addEventListener("drop", (e) => { e.preventDefault(); node.classList.remove("over"); move(e.dataTransfer.getData("text/plain"), lane); });
}
function tiles() {
  // P168: one lane picker instead of a row of tiles. Picking a lane shows only it; All lanes shows every lane.
  const pick = $("#lanepick"); clear(pick);
  pick.append(el("option", { value: "", text: "All lanes" }));
  for (const [lane, label] of LANES) {
    const n = lane === "needs" ? needCount(cards, boardAsks, $("#q").value.trim() ? new Set(cards.map((c) => c.id)) : null) : cards.filter((c) => c.lane === lane).length;
    pick.append(el("option", { value: lane, text: label + " (" + n + ")" }));
  }
  pick.value = laneView;
}
const areaKey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
function areas() {
  // P168: one area picker instead of a row of chips. Spellings of one area ("FrontDesk", "Front Desk") count as
  // one, named by the spelling most cards use.
  const pick = $("#areapick"); clear(pick); $("#areas").hidden = true;
  const count = {}, spell = {};
  for (const c of cards) if (c.lane !== "done" && c.area) { const k = areaKey(c.area); count[k] = (count[k] || 0) + 1; (spell[k] = spell[k] || {})[c.area] = (spell[k][c.area] || 0) + 1; }
  const label = (k) => Object.entries(spell[k]).sort((a, b) => b[1] - a[1])[0][0];
  const keys = Object.keys(count).sort((a, b) => count[b] - count[a]);
  if (areaFilter && !count[areaFilter]) areaFilter = "";
  pick.hidden = keys.length < 2;
  pick.append(el("option", { value: "", text: "All areas" }));
  for (const k of keys) pick.append(el("option", { value: k, text: label(k) + " (" + count[k] + ")" }));
  pick.value = areaFilter;
}
// A card in Ready for release that nobody has written on for this long has its owner told to move it (work.js RELEASE_STALE_HOURS).
const RELEASE_QUIET_HOURS = 4;
const releaseQuiet = (c) => c.lane === "staging" && Date.now() - Date.parse(String(c.last_activity_at || c.updated_at || "").replace(" ", "T") + "Z") > RELEASE_QUIET_HOURS * 3600000;
// Who put a card in Done: "by you" when it was the person reading, else the assistant or person's name.
const doneBy = (c) => !c.done_by ? "" : c.done_by === me.email ? ", by you" : ", by " + (c.done_by.includes(" via ") ? c.done_by.split(" via ").pop() : c.done_by);
// The one line a card shows on the Board, and on its own page when it has no summary (P170, log 17716).
function nextLine(c) {
  const waits = c.lane === "parked" || (c.lane === "staging" && c.waiting);
  const next = waits ? c.waiting : (c.action || c.waiting || c.summary || "");
  const first = c.lane === "pending" ? "Snoozed by " + (c.pend_by || "a person") + ", back to " + (LANE_NAME[c.pend_from] || "its lane") + " " + fmtWhen(c.pend_until)
    : String(next || "").split("\\n").map((s) => s.trim()).filter(Boolean)[0] || "";
  return first ? (c.lane === "needs" ? "You: " : c.lane === "parked" ? "Why: " : waits ? "Waiting on: " : "") + first : "";
}
function cardNode(c) {
  const waits = c.lane === "parked" || (c.lane === "staging" && c.waiting);
  const quietRelease = releaseQuiet(c);
  const line = nextLine(c);
  const flag = c.lane === "pending" ? el("span", { class: "flag", text: "Back " + until(c.pend_until), title: "Comes back " + fmtWhen(c.pend_until) })
    : c.idle_hours ? el("span", { class: "flag stall", text: "Idle " + c.idle_hours + " hr", title: c.owner + " has written nothing here for " + c.idle_hours + " hours. It is nudged at 2 hours and goes to the lead 2 hours later." })
    : c.pickup ? el("span", { class: "flag " + (c.pickup.seen_since_assigned ? "" : "late"), text: c.pickup.seen_since_assigned ? "Seen, not started" : "Not picked up yet" })
    : c.stalled || quietRelease ? el("span", { class: "flag stall", text: "Quiet " + quiet(c), title: quietRelease ? "Nothing written for over " + RELEASE_QUIET_HOURS + " hours. Its owner is told to file the release or name what it waits on." : null })
    : c.lane === "parked" && c.review_on ? el("span", { class: "flag" + (c.review_on <= today() ? " late" : ""), text: "Look again " + day(c.review_on) })
    : c.due && c.lane !== "done" ? el("span", { class: "flag" + (c.due < today() ? " late" : ""), text: "Due " + day(c.due) }) : null;
  const node = el("a", { class: "card" + (c.stalled || quietRelease ? " stalled" : ""), href: "/cards/" + encodeURIComponent(c.id), draggable: "true" },
    el("div", { class: "ctop" }, c.priority && c.priority !== "normal" ? el("span", { class: "pri " + c.priority, text: c.priority }) : null, c.area ? el("span", { class: "tagc", text: c.area, title: c.area }) : null, // The role pill is left out when it only repeats the area (audit item 8: "Marketing" twice).
      c.role && String(c.role).toLowerCase() !== String(c.area || "").toLowerCase() ? el("span", { class: "pill role", text: c.role, title: "The role that should take it" }) : null,
      // Agents talking on this card (P108): one asked another something it has not answered yet.
      c.talk ? el("span", { class: "pill talk", text: c.talk.from + " → " + c.talk.to, title: c.talk.from + " asked " + c.talk.to + " something on this card " + ago(c.talk.at) + "; it is open until " + c.talk.to + " writes here." }) : null, c.client ? el("span", { class: "pill client", text: c.client, title: "The client this work is for" }) : null, el("span", { class: "sp" }), flag),
    el("div", { class: "ctitle", text: c.title }),
    // What was done, in one bold line (the Dec 3 review): the card's summary when it has one, cut to one line.
    c.summary ? el("div", { class: "csum", text: String(c.summary).split("\\n")[0], title: c.summary }) : null,
    line ? el("div", { class: "cnext", text: line, title: line }) : c.lane === "progress" ? el("div", { class: "cnext none", text: "No next step written" }) : null,
    el("div", { class: "cfoot" }, avatar(c.owner), el("span", { class: "name", text: c.owner || "No owner" }),
      c.lane === "done" ? el("span", { class: "ago", text: "Done " + ago(c.done_at) + doneBy(c), title: "Moved to Done " + stamped(c.done_at) + (c.done_by ? " by " + c.done_by : "") })
        : el("span", { class: "ago", text: ago(c.last_activity_at || c.updated_at) })));
  node.addEventListener("click", (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go("/cards/" + encodeURIComponent(c.id)); });
  node.addEventListener("dragstart", (e) => { e.dataTransfer.setData("text/plain", c.id); node.classList.add("dragging"); });
  node.addEventListener("dragend", () => node.classList.remove("dragging"));
  return node;
}
function render() {
  const root = $("#lanes"); clear(root);
  const q = $("#q").value.trim();
  headline(); tiles(); areas();
  if (!$("#boardcap").firstChild) $("#boardcap").append(captureBox({ onDone: () => load() }));
  // Needs you is the first thing seen (P137): its list sits in the header under the headline.
  const deck = $("#needsdeck"); clear(deck);
  if (boardFailed) root.append(el("p", { class: "loadfail", role: "status", text: cards.length ? "The board did not load just now, so these cards may be out of date. Trying again." : "The board did not load just now. Trying again." }));
  if (!cards.length && !q) { if (!boardFailed) root.append(welcome()); return; }
  const shown = areaFilter ? cards.filter((c) => areaKey(c.area) === areaFilter) : cards;
  const shownIds = q || areaFilter ? new Set(shown.map((c) => c.id)) : null;
  for (const [lane, label, hint] of LANES) {
    let mine = shown.filter((c) => c.lane === lane);
    // Stalled cards lead Working, so the ones nobody is really on are seen first.
    if (lane === "progress") mine = [...mine.filter((c) => c.stalled), ...mine.filter((c) => !c.stalled)];
    if (laneView && lane !== laneView) continue;
    const rows = lane === "needs" ? needRows(mine, shownIds) : null, count = rows ? Number(rows.dataset.count) : mine.length;
    if (!count && (q || areaFilter)) continue;
    const shut = !laneView && !!folded[lane] && !q;
    const sec = el("section", { class: "lane" + (shut ? " folded" : ""), id: "lane-" + lane, "aria-label": label });
    sec.append(el("button", { class: "lanehead", type: "button", "aria-expanded": String(!shut), onclick: () => { folded[lane] = !shut; store.set(FOLD_KEY, folded); render(); } },
      el("h2", { text: label }), el("span", { class: "n", text: String(count) }), el("span", { class: "hint", text: hint }), el("span", { class: "caret", text: shut ? "Show" : "Hide" })));
    dropTarget(sec, lane);
    if (!shut) {
      if (!count) sec.append(el("div", { class: "empty", text: LANE_EMPTY[lane] || "Nothing here." }));
      else if (rows) sec.append(rows);
      const lim = showAll[lane] ? mine.length : SHOW, grid = el("div", { class: "grid" });
      if (!rows) for (const c of mine.slice(0, lim)) grid.append(cardNode(c));
      if (!rows && mine.length) sec.append(grid);
      if (!rows && mine.length > lim) sec.append(el("button", { class: "ghost more", type: "button", text: "Show all " + mine.length, onclick: () => { showAll[lane] = true; render(); } }));
    }
    if (lane === "needs") { if (count) deck.append(sec); continue; }
    root.append(sec);
  }
}
// P189 (card 43c9d820, the owner 7 Dec): a line in Needs you unfolds in place, so nobody has to open another page to read
// an ask or answer it. An ask shows whole, with its buttons, as My queue shows it; a card with no ask shows its whole
// next step. What is unfolded stays unfolded when the board reads itself again.
const openNeeds = new Set();
function unfold(key, word) {
  const open = openNeeds.has(key);
  return el("button", { type: "button", class: "needopen", "aria-expanded": String(open), text: open ? "Hide" : word, onclick: () => { if (open) openNeeds.delete(key); else openNeeds.add(key); render(); } });
}
// P232 (card 7fd9284b): what a list of steps needs of its card, so each step can be marked done in place: the card's
// id, lane and owner, and the steps already done, which come with the ask. No card is read, so a queue of many
// action asks draws as fast as one.
function stepCard(x) {
  const c = cards.find((y) => y.id === x.card_id) || x.card || {};
  return { id: x.card_id, lane: c.lane, owner: c.owner, doneMap: new Map(x.done_steps || []) };
}
function askHere(x) {
  const box = el("li", { class: "needmore" });
  const after = () => { openNeeds.delete("ask-" + x.id); load(); };
  // A list of steps can be marked done here, as in My queue.
  if (x.kind === "action") x.full = stepCard(x);
  box.append(askNode(x, 1, after));
  return box;
}
// Needs you as one line per thing waiting on the person (P131, mockup v6): what is asked, its card, and for an
// approval big Approve and Deny right on the line. A decision or a list of steps opens on the ask's own page. A card
// in Needs you with no ask follows, opening on its card.
function needRows(mine, shownIds) {
  const list = el("ul", { class: "needs" }), asked = new Set();
  let open = 0;
  for (const x of boardAsks) {
    if (shownIds && !shownIds.has(x.card_id)) continue;
    asked.add(x.card_id); open++;
    const act = el("div", { class: "needact" });
    if (x.kind === "approval") {
      const yes = el("button", { type: "button", class: "needyes", text: x.merge ? "Approve and merge" : "Approve", onclick: () => answerRow(x, { approve: true }, yes) });
      const no = el("button", { type: "button", class: "needno", text: "Deny", "aria-expanded": String(openNeeds.has("deny-" + x.id)), onclick: () => {
        const k = "deny-" + x.id;
        if (openNeeds.has(k)) openNeeds.delete(k); else openNeeds.add(k);
        render();
        const t = document.getElementById(k); if (t) t.focus();
      } });
      act.append(yes, no);
    } else act.append(unfold("ask-" + x.id, x.kind === "decision" ? "Decide" : "Open"));
    list.append(el("li", { class: "needrow" }, el("div", { class: "needtext" }, el("b", { text: String(x.text || "").split("\\n")[0] }),
      x.card ? link("/cards/" + encodeURIComponent(x.card_id), x.card.title, "needcard") : null), act));
    if (x.kind !== "approval" && openNeeds.has("ask-" + x.id)) list.append(askHere(x));
    if (x.kind === "approval" && openNeeds.has("deny-" + x.id)) list.append(denyHere(x));
  }
  for (const c of mine) if (!asked.has(c.id)) {
    list.append(el("li", { class: "needrow" },
      el("div", { class: "needtext" }, el("b", { text: (c.action || "Open the card to see what it needs").split("\\n")[0] }), link("/cards/" + encodeURIComponent(c.id), c.title, "needcard")),
      el("div", { class: "needact" }, unfold("card-" + c.id, "Open"))));
    if (openNeeds.has("card-" + c.id)) list.append(el("li", { class: "needmore" },
      el("p", { class: "needfull", text: c.action || c.waiting || "Nothing written on what it needs." }), c.summary ? el("p", { class: "ro", text: c.summary }) : null,
      el("p", {}, link("/cards/" + encodeURIComponent(c.id), "Go to the card", "needcard"))));
  }
  // One count everywhere (P234): the open requests, as My queue counts them, and each card here with no request.
  list.dataset.count = String(open + mine.filter((c) => !asked.has(c.id)).length);
  return list;
}
// A no needs its reason (card 40cee079): the asker fixes that and asks again. Deny on the line opens this box under it.
function denyHere(x) {
  const why = el("textarea", { id: "deny-" + x.id, rows: 2, "aria-label": "Why not", placeholder: "Why not? Say what has to change before you would approve it" });
  why.addEventListener("input", () => why.classList.remove("need"));
  const send = el("button", { type: "button", text: "Deny with this reason", onclick: () => {
    if (!why.value.trim()) { toast("Write why first, so it can be fixed."); why.classList.add("need"); return why.focus(); }
    answerRow(x, { approve: false, note: why.value.trim() }, send);
  } });
  const cancel = el("button", { type: "button", class: "ghost", text: "Cancel", onclick: () => { openNeeds.delete("deny-" + x.id); render(); } });
  return el("li", { class: "needmore denybox" }, why, el("div", { class: "qact" }, send, cancel));
}
async function answerRow(x, body, btn) {
  btn.disabled = true;
  const r = await api("/api/asks/" + encodeURIComponent(x.id) + "/answer", { method: "POST", body: { ...body, seen: x.edited_at || undefined } });
  if (!r.ok) { btn.disabled = false; toast(r.data.error || "Not saved"); if (r.status === 409) load(); return; }
  toast((body.approve ? "Approved" : "Denied") + ". Handed back to " + ((r.data.card && r.data.card.owner) || "the assistants"));
  openNeeds.delete("deny-" + x.id);
  boardAsks = boardAsks.filter((a) => a.id !== x.id);
  load();
}
function welcome() {
  const owner = me.role === "owner";
  const steps = el("ol", {},
    el("li", {}, el("strong", { text: "File your first card. " }), "A card is one piece of work: what it is, the next step, and a log of what happened. ", el("button", { text: "Write it", onclick: focusCapture })),
    owner ? el("li", {}, el("strong", { text: "Invite your team. " }), "Add people as members, and each assistant as a member with the assistant role. ", el("button", { class: "ghost", text: "Members", onclick: openMembers })) : null,
    el("li", {}, el("strong", { text: "Connect an assistant. " }), "In Claude, ChatGPT or another assistant, add a remote MCP server at ", el("code", { text: location.origin + "/mcp" }), ". It signs in as you, reads the board, updates cards and picks up your instructions."));
  return el("section", { class: "welcome" }, el("h2", { text: "Welcome to " + (me.tenant_name || me.tenant) }), el("p", { text: "This board is empty. Three steps to get going:" }), steps);
}
async function change(id, version, patch) {
  const r = await api("/api/cards/" + encodeURIComponent(id), { method: "PATCH", body: { if_version: version, patch } });
  if (r.status === 409) return { conflict: r.data.current };
  if (!r.ok) return { error: r.data.error || "Not saved" };
  return { card: r.data.card };
}
async function move(id, lane) {
  const c = cards.find((x) => x.id === id); if (!c || c.lane === lane) return;
  if (lane === "pending") return toast("Open the card and press Snooze to say when it comes back.");
  const r = await change(id, c.version, { lane });
  if (r.conflict) toast("Somebody changed it first. Showing the latest.");
  else if (r.error) toast(r.error.charAt(0).toUpperCase() + r.error.slice(1) + ". Open the card to add it, then move it.");
  else if (r.card.notice) toast(r.card.notice);
  if (r.card && lane === "done" && fixable(r.card)) await askWhatFixed(r.card);
  await load();
}
// The capture box on the Board (P169) is the same one as on My queue and the Hub, drawn by render(). n and the
// welcome's Write it put the cursor in whichever capture box the page shows.
function focusCapture() { const t = document.querySelector("#boardcap textarea, #page .capture textarea"); if (t) t.focus(); }

// ---- one card, on its own page
function status(text, cls) { const s = $("#status"); if (!s) return; s.textContent = text; s.className = cls || ""; }
// The next card waiting on the person after this one, in board order, wrapping to the first.
function nextMine(id) {
  const mine = cards.filter((x) => x.lane === "needs"), i = mine.findIndex((x) => x.id === id), rest = mine.filter((x) => x.id !== id);
  return rest.length ? (i >= 0 && i < mine.length - 1 ? mine[i + 1] : rest[0]) : null;
}
function neighbours(c) {
  const lane = cards.filter((x) => x.lane === c.lane);
  const i = lane.findIndex((x) => x.id === c.id);
  return { i, n: lane.length, prev: i > 0 ? lane[i - 1] : null, next: i >= 0 && i < lane.length - 1 ? lane[i + 1] : null };
}
// Who a card can be given to: the agents on this board, then any other name
// already holding a card, then a name typed in. Picking one saves it at once.
let roster = [];
const rosterStamp = () => roster.map((a) => a.name + ":" + a.state).join("|");
async function loadRoster() { const r = await api("/api/agents"); if (r.ok) roster = r.data.agents || []; }
// Hand to a backup (P72): the card goes at once to a live session with its role (or its owner's), on either account,
// waiting in Ready for that session to claim it. For a session that went quiet; the Brain also does this by itself
// after 30 minutes of silence.
// A yes or no asked on the page itself (P135). A browser can dismiss its native confirm dialog without showing it (an automated
// check, a blocked dialog), which left Mark the project done and Hand to a backup looking dead.
function sure(text, yes = "Yes", no = "Cancel") {
  return new Promise((done) => {
    const prev = document.activeElement;
    const close = (v) => { box.remove(); window.removeEventListener("keydown", key, true); if (prev && prev.focus) prev.focus(); done(v); };
    const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(false); } };
    const ok = el("button", { type: "button", text: yes, onclick: () => close(true) });
    const box = el("div", { class: "sure", role: "alertdialog", "aria-modal": "true", "aria-label": text },
      el("div", { class: "surebox" }, el("p", { text }), el("div", { class: "qact" }, ok, el("button", { type: "button", class: "ghost dark", text: no, onclick: () => close(false) }))));
    box.addEventListener("click", (e) => { if (e.target === box) close(false); });
    window.addEventListener("keydown", key, true); document.body.append(box); ok.focus();
  });
}
// A question with two ways forward and a way back (P154, log 17092: both buttons of the wrong-pick prompt filed,
// and Escape filed too). It answers the label picked, or null for Escape, a click outside or the way back: then nothing
// happens and the words stay where they were.
function choose(text, a, b, back = "Not yet, let me edit") {
  return new Promise((done) => {
    const prev = document.activeElement;
    const close = (v) => { box.remove(); window.removeEventListener("keydown", key, true); if (prev && prev.focus) prev.focus(); done(v); };
    const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(null); } };
    const first = el("button", { type: "button", text: a, onclick: () => close(a) });
    const box = el("div", { class: "sure", role: "alertdialog", "aria-modal": "true", "aria-label": text },
      el("div", { class: "surebox" }, el("p", { text }), el("div", { class: "qact" }, first, el("button", { type: "button", class: "ghost dark", text: b, onclick: () => close(b) }),
        el("button", { type: "button", class: "ghost dark", text: back, onclick: () => close(null) }))));
    box.addEventListener("click", (e) => { if (e.target === box) close(null); });
    window.addEventListener("keydown", key, true); document.body.append(box); first.focus();
  });
}
function backupButton(c, canEdit) {
  if (!canEdit || !c.owner || c.lane === "done" || c.lane === "inbox") return null;
  const b = el("button", { type: "button", class: "ghost dark small", text: "Hand to a backup", title: "Give this card to a live session with the same role, on either account", onclick: async () => {
    if (!(await sure("Take this card off " + c.owner + " and give it to a live session with the same role?"))) return;
    b.disabled = true;
    const r = await api("/api/cards/" + encodeURIComponent(c.id) + "/backup", { method: "POST", body: {} });
    if (!r.ok) { b.disabled = false; return toast(r.data.error || "Not handed over"); }
    toast("Handed to " + r.data.to + ". It waits in Ready until " + r.data.to + " claims it."); openPage(c.id);
  } });
  return el("div", { class: "f" }, el("span", { text: " " }), b);
}
// A type-to-search list the Brain draws itself (P151). The browser's own datalist listed only names matching what was
// already in the box, so a box that starts on the card's owner offered the owner alone, and Safari drew no list at all
// (the owner, 3 Dec: "I'm not able to send messages to different agents"). Here every name shows as soon as the box is
// clicked; the list narrows only once the person types. items() gives [{ value, label }].
function combo(input, items, ensure) {
  const list = el("ul", { class: "combolist", role: "listbox" }); list.hidden = true;
  input.setAttribute("role", "combobox"); input.setAttribute("aria-autocomplete", "list"); input.setAttribute("aria-expanded", "false"); input.setAttribute("autocomplete", "off");
  let typed = false, on = -1, rows = [];
  const shut = () => { list.hidden = true; on = -1; input.setAttribute("aria-expanded", "false"); };
  const draw = () => {
    const q = typed ? input.value.trim().toLowerCase() : "";
    rows = items().filter((o) => !q || (o.value + " " + (o.label || "")).toLowerCase().includes(q));
    if (on >= rows.length) on = rows.length - 1;
    list.replaceChildren(...rows.map((o, i) => {
      const li = el("li", { role: "option", class: i === on ? "on" : "" }, el("b", { text: o.value }), o.label ? el("span", { text: o.label }) : null);
      li.addEventListener("mousedown", (e) => { e.preventDefault(); choose(o.value); });
      return li;
    }));
    list.hidden = !rows.length; input.setAttribute("aria-expanded", String(!list.hidden));
  };
  const choose = (v) => { input.value = v; typed = false; shut(); input.dispatchEvent(new Event("input")); input.dispatchEvent(new Event("change")); };
  // The names may not be loaded yet on this page: load them once, then show them if the box still has focus.
  const open = async () => { typed = false; on = -1; draw(); if (!rows.length && ensure) { await ensure(); if (document.activeElement === input) draw(); } };
  input.addEventListener("focus", open);
  input.addEventListener("click", () => { if (list.hidden) open(); });
  input.addEventListener("input", (e) => { if (!e.isTrusted) return; typed = true; on = -1; draw(); });
  input.addEventListener("blur", shut);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (list.hidden) draw(); on = Math.max(0, Math.min(rows.length - 1, on + (e.key === "ArrowDown" ? 1 : -1))); draw(); const li = list.children[on]; if (li) li.scrollIntoView({ block: "nearest" }); return; }
    if (list.hidden) return;
    if (e.key === "Enter" && on >= 0 && rows[on]) { e.preventDefault(); e.stopImmediatePropagation(); choose(rows[on].value); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); shut(); }
  }, true);
  return el("span", { class: "combo" }, input, list);
}
// What a picker shows beside an agent's name: all its roles and whether it is here now.
const agentLabel = (a) => ((a.roles || []).join(", ") || "No roles") + (a.state === "active" ? " \u00b7 here now" : a.state === "idle" ? " \u00b7 idle" : "");
function ownerField(c, canEdit) {
  const wrap = el("label", { class: "f" }, el("span", { text: "Owner" }));
  // Giving a card in Working to somebody else does not start their work: it waits in Ready, assigned, until they claim it.
  const assign = async (input) => {
    const name = input.value.trim() || null;
    if (name === (c.owner || null)) return;
    await applyPatch(c.lane === "progress" ? { owner: name, lane: "queued" } : { owner: name }, () => drawPage());
    if (current.owner === name && c.lane === "progress" && current.lane === "queued" && !current.notice) toast(name ? "Given to " + name + ". It waits in Ready until " + name + " picks it up." : "Nobody holds it now. It waits in Ready.");
  };
  const typed = () => {
    const input = el("input", { name: "owner", "aria-label": "Owner", placeholder: "A name" }); input.value = c.owner || "";
    input.addEventListener("change", () => assign(input));
    input.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); drawPage(); } if (e.key === "Enter") input.blur(); });
    return input;
  };
  if (!canEdit) { const ro = typed(); ro.readOnly = true; wrap.append(ro); return wrap; }
  // A type-to-search picker (P110, audit item 10): every agent with all its roles and whether it is here, then other
  // names already on cards. Typing matches a name or a role ("CRM" finds the CRM agents); any name can be typed.
  const input = typed();
  input.placeholder = "Nobody yet: type a name or a role";
  const agents = roster.map((a) => a.name), others = [...new Set(cards.map((x) => x.owner).concat(c.owner).filter((n) => n && !agents.includes(n)))].sort();
  const opts = roster.map((a) => ({ value: a.name, label: (a.name === c.owner ? "Holds this card \u00b7 " : "") + agentLabel(a) })).concat(others.map((nm) => ({ value: nm, label: "A name on other cards" })));
  input.addEventListener("focus", () => input.select());
  wrap.append(combo(input, () => opts));
  return wrap;
}
// One line at the top of every card: is anything needed from the person, and if not, what the card waits on.
// A next step that says "ships on the owner's approval" reads like a request; this says plainly that the approval
// will come to the queue as an ask when it is due, and links the card it waits on.
const CARD_REF_RE = /\\b[0-9a-f]{8}(?:-[0-9a-f]{4}){0,3}(?:-[0-9a-f]{12})?\\b/i;
function youLine(c) {
  if (c.lane === "done" || c.lane === "pending") return null;
  if ((c.asks || []).some((x) => x.state === "open")) return null;
  if (c.lane === "needs") return el("p", { class: "youline need" }, el("b", { text: "Needed from you: " }), "the step below.");
  if (c.lane === "progress" && c.owner && c.updated_by_kind === "person") return el("p", { class: "ro", text: "Handed back by a person " + ago(c.updated_at) + ". The owner has not written on it since." });
  const later = " When it needs a decision or an approval from you, it comes to your queue as an ask.";
  if (c.lane === "parked") return el("p", { class: "youline" }, el("b", { text: "Nothing needed from you now. " }), "Parked" + (c.review_on ? " until " + day(c.review_on) : "") + "." + later);
  const ref = CARD_REF_RE.exec(String(c.waiting || "")), other = ref && cards.find((x) => x.id !== c.id && x.id.toLowerCase().startsWith(ref[0].toLowerCase()));
  const who = c.owner || "The coordinators";
  const what = other ? ["Waiting on ", link("/cards/" + encodeURIComponent(other.id), other.title), " (" + (other.owner || "no owner") + ", " + (LANE_NAME[other.lane] || other.lane) + ")."]
    : [ref ? "Waiting on card " + ref[0].slice(0, 8) + "." : who + (c.owner ? " has" : " have") + " the next step" + (c.owner ? ", last update " + ago(c.last_activity_at) : "") + "."];
  return el("p", { class: "youline" }, el("b", { text: "Nothing needed from you now. " }), ...what, later);
}
// An ask's own address (P105): /asks/<id> opens its card at that ask, and the address bar shows the card.
async function openAsk(id) {
  const r = await api("/api/asks/" + encodeURIComponent(id));
  if (!r.ok) { const page = $("#page"); clear(page); return page.append(el("div", { class: "pane" }, el("h1", { text: "No such ask" }), el("p", {}, link("/queue", "Go to My queue")))); }
  history.replaceState(null, "", "/cards/" + encodeURIComponent(r.data.ask.card_id) + "#ask-" + r.data.ask.id);
  await openPage(r.data.ask.card_id);
  const at = document.getElementById("ask-" + r.data.ask.id); if (at) at.scrollIntoView({ block: "start" });
}
async function openPage(id) {
  const [{ ok, data }] = await Promise.all([api("/api/cards/" + encodeURIComponent(id)), loadRoster()]);
  // A full id in text links to /cards/ whether it names a card or an ask: an ask's id opens its card.
  if (!ok) { const a = await api("/api/asks/" + encodeURIComponent(id)); if (a.ok) return openAsk(a.data.ask.id); }
  const page = $("#page"); clear(page);
  if (!ok) { page.append(el("div", { class: "pane" }, el("h1", { text: "No such card" }), el("p", {}, el("a", { href: "/", text: "Back to the board", onclick: (e) => { e.preventDefault(); go("/"); } })))); return; }
  current = data.card; drawPage();
}
// An open card is read again every 20 seconds and when the tab comes back, and
// redrawn when an assistant has written on it. Never while the person is
// typing: then it says so and waits.
const stamp = (c) => [c.version, (c.log || []).length, (c.asks || []).map((a) => a.state).join(""), (c.files || []).length].join("|");
const writing = () => typing() || [...document.querySelectorAll("#page textarea:not([name])")].some((t) => t.value.trim() && !t.closest("[hidden]"));
let told = "";
async function freshen() {
  if (document.hidden || !current || !location.pathname.startsWith("/cards/")) return;
  // Who is here changes too: an agent that checked in since the page opened must not still read as never seen.
  const id = current.id, was = rosterStamp(), [{ ok, data }] = await Promise.all([api("/api/cards/" + encodeURIComponent(id)), loadRoster()]);
  if (!ok || !current || current.id !== id || (stamp(data.card) === stamp(current) && rosterStamp() === was)) return;
  if (writing()) { if (told !== stamp(data.card)) { told = stamp(data.card); toast("This card has a new reply. It shows when you send or leave the box."); } return; }
  // With voice on, a reply that arrived while the card was open is read out.
  const seen = new Set((current.log || []).map((l) => l.id));
  for (const l of data.card.log || []) if (!seen.has(l.id) && l.actor_kind === "assistant") { const who = botOf(l.actor); speak((who ? who.name : "An assistant") + " replied. " + l.text); }
  const y = window.scrollY; current = data.card; drawPage(); window.scrollTo(0, y);
}
setInterval(freshen, 20000);
document.addEventListener("visibilitychange", freshen);
document.addEventListener("focusout", () => setTimeout(freshen, 300));
// One line of facts for the card page (P167): lane, owner, priority when it is not normal, and the due day.
function factLine(c) {
  return [LANE_NAME[c.lane] || c.lane, c.owner || "Nobody yet", c.priority && c.priority !== "normal" ? c.priority[0].toUpperCase() + c.priority.slice(1) : "", c.due ? "due " + day(c.due) : ""].filter(Boolean).join(" \u00b7 ");
}
function drawPage() {
  const c = current, page = $("#page"); clear(page);
  document.title = c.title + " | " + (me.tenant_name || me.tenant);
  const canEdit = me.role === "owner" || me.role === "member";
  const nb = neighbours(c);
  const nav = (x, label, key) => el("button", { class: "ghost", text: label, title: label + " (" + key + ")", disabled: !x, onclick: () => x && go("/cards/" + encodeURIComponent(x.id)) });
  page.append(el("div", { class: "bar" },
    el("button", { class: "ghost", text: "← Board", title: "Back to the board (Esc)", onclick: () => go("/") }),
    el("span", { class: "where", text: (LANE_NAME[c.lane] || c.lane) + (nb.i >= 0 ? ", " + (nb.i + 1) + " of " + nb.n : "") }),
    copyBtn(() => location.origin + "/cards/" + encodeURIComponent(c.id), "this card's link", "Copy link"),
    el("span", { id: "status", "aria-live": "polite" }), nav(nb.prev, "Previous", "k"), nav(nb.next, "Next", "j")));

  // Left: what it is and what to do next. Right: what happened, and the boxes that add to it.
  const left = el("section", { class: "pane" });
  const HINT = { role: "Any role", owner: "Nobody yet", waiting: "Nothing", action: "What happens next, and who does it", detail: "Background, decisions, anything worth knowing", ref: "A PR, a ticket, an invoice", area: "Which part of the business", client: "Not client work" };
  const field = (key, label, kind = "input", cls = "") => {
    const ph = canEdit ? HINT[key] : undefined;
    const input = kind === "textarea" ? el("textarea", { name: key, "aria-label": label, placeholder: ph, rows: cls === "wrapf" ? 1 : undefined }) : el("input", { name: key, "aria-label": label, placeholder: ph });
    input.value = c[key] || ""; input.readOnly = !canEdit;
    input.addEventListener("change", () => save(key, input));
    // A one-line field that wraps (P154, log 17101: Waiting on was cut off mid word): it grows to show all of it, and Enter still ends it.
    if (cls === "wrapf") { const fitW = () => { input.style.height = "auto"; input.style.height = input.scrollHeight + "px"; }; input.addEventListener("input", fitW); requestAnimationFrame(fitW); }
    input.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); input.value = current[key] || ""; input.blur(); } if (e.key === "Enter" && (kind === "input" || cls === "wrapf")) { e.preventDefault(); input.blur(); } });
    if (key === "waiting") {
      // Copy only when there is something to copy (P156): an empty Waiting on stays clean.
      const wcopy = copyBtn(() => input.value.trim(), "what it waits on"); wcopy.hidden = !input.value.trim();
      input.addEventListener("input", () => { wcopy.hidden = !input.value.trim(); });
      return el("label", { class: "f " + cls }, el("span", { text: label }), input, wcopy);
    }
    return el("label", { class: "f " + cls }, el("span", { text: label }), input, key === "ref" ? copyBtn(() => input.value.trim(), "the reference") : null);
  };
  // A textarea so a long title wraps instead of being cut off on a phone.
  const title = el("textarea", { name: "title", "aria-label": "Title", rows: 1 }); title.value = c.title; title.readOnly = !canEdit;
  const fit = () => { title.style.height = "auto"; title.style.height = title.scrollHeight + "px"; };
  title.addEventListener("input", fit); requestAnimationFrame(fit);
  title.addEventListener("change", () => save("title", title));
  title.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); title.blur(); } if (e.key === "Escape") { e.stopPropagation(); title.value = current.title; title.blur(); } });
  // The summary in bold under the title (P138): where the card stands in one line, written in place.
  const sum = el("textarea", { name: "summary", class: "pagesum", "aria-label": "Summary", rows: 1, placeholder: nextLine(c) || "One line: where this stands" }); sum.value = c.summary || ""; sum.readOnly = !canEdit;
  const fitSum = () => { sum.style.height = "auto"; sum.style.height = sum.scrollHeight + "px"; };
  sum.addEventListener("input", fitSum); requestAnimationFrame(fitSum);
  sum.addEventListener("change", () => save("summary", sum));
  sum.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sum.blur(); } if (e.key === "Escape") { e.stopPropagation(); sum.value = current.summary || ""; sum.blur(); } });
  const lane = el("select", { name: "lane", "aria-label": "Lane" }); for (const [v, l] of LANES.filter((x) => x[0] !== "pending" || c.lane === "pending")) { const o = el("option", { value: v, text: l }); if (v === c.lane) o.selected = true; lane.append(o); }
  lane.disabled = !canEdit; lane.addEventListener("change", () => save("lane", lane));
  const pri = el("select", { name: "priority", "aria-label": "Priority" }); for (const [v, l] of PRIORITIES) { const o = el("option", { value: v, text: l }); if (v === (c.priority || "normal")) o.selected = true; pri.append(o); }
  pri.disabled = !canEdit; pri.addEventListener("change", () => save("priority", pri));
  // An empty date says so in words, not the browser's mm/dd/yyyy (P154, log 17101); clicking it opens the date box.
  const dayField = (key, label) => {
    const i = el("input", { name: key, type: "date", "aria-label": label }); i.value = c[key] || ""; i.readOnly = !canEdit; i.addEventListener("change", () => save(key, i));
    if (c[key]) return el("label", { class: "f" }, el("span", { text: label }), i);
    const words = key === "due" ? "No due date" : "No day set";
    const none = canEdit ? el("button", { type: "button", class: "ghost dark small nodate", text: words, title: "Set a day", onclick: (e) => { e.preventDefault(); none.replaceWith(i); i.focus(); try { i.showPicker(); } catch { /* older browsers open it on focus */ } } })
      : el("span", { class: "ro nodate", text: words });
    // Closed without a day: the words come back, not mm/dd/yyyy (P155, log 17138). The wait lets a native picker take focus first.
    i.addEventListener("blur", () => setTimeout(() => { if (!i.value && document.activeElement !== i && i.isConnected) i.replaceWith(none); }, 250));
    i.addEventListener("keydown", (e) => { if (e.key === "Escape" && !i.value && i.isConnected) { e.stopPropagation(); i.replaceWith(none); if (none.focus) none.focus(); } });
    return el("div", { class: "f" }, el("span", { text: label }), none);
  };
  // Due and Client are set on 1 card in 20 (the usage review, item 9): shown when they hold something, else one button away.
  const moreFields = () => {
    const rest = [c.lane !== "parked" && !c.due ? () => dayField("due", "Due") : null, c.client ? null : () => field("client", "Client")].filter(Boolean);
    if (!canEdit || !rest.length) return null;
    const b = el("button", { type: "button", class: "ghost dark small morefields", text: rest.length === 2 ? "Add a due date or client" : c.client ? "Add a due date" : "Add a client", onclick: () => b.replaceWith(...rest.map((f) => f())) });
    return el("div", { class: "f" }, b);
  };
  // Top, full width: the card, then Your step, the first thing to read and act on.
  const st = c.summary_state;
  page.append(el("section", { class: "pane top" }, el("h1", { class: "title" }, title), st && (canEdit || c.summary) ? el("h2", { class: "standhead", text: "Where it stands" }) : null, canEdit || c.summary ? sum : null,
    // A long card says how old its summary is, so nobody trusts an old one (the usage review, item 6).
    st && c.summary ? el("p", { class: "ro standnote" + (st.due ? " old" : ""), text: (st.due ? "Out of date. " : "") + (st.written_at ? "Written " + ago(st.written_at) + ". " : "") + (st.updates_since === 0 ? "Nothing new since." : st.updates_since === 1 ? "1 update since, in the Work log below." : st.updates_since + " updates since, in the Work log below.") })
      : st ? el("p", { class: "ro standnote old", text: "No summary yet. " + (c.owner ? c.owner + " is asked for one at its next check in." : "The assistant that takes this card is asked for one.") }) : null,
    c.stalled ? el("p", { class: "ro", text: "Stalled: marked Working, and nothing has been written here since " + stamped(c.last_activity_at) + "." }) : null,
    c.pickup ? el("p", { class: "pickup" + (c.pickup.seen_since_assigned ? "" : " late") }, el("b", { text: c.pickup.seen_since_assigned ? c.pickup.assigned_to + " has seen this and not started it. " : "Not picked up yet. " }),
      c.pickup.seen_since_assigned ? "It checked in " + ago(c.pickup.agent_last_seen_at) + ". It moves to Working when it claims the card."
        : c.pickup.agent_last_seen_at ? c.pickup.assigned_to + " last checked in " + ago(c.pickup.agent_last_seen_at) + ", before this was assigned. It will see this the next time it checks in."
        : c.pickup.assigned_to + " has never checked in. Nothing starts until a session for it opens and checks in.",
      // The board cannot reach into a chat window. This puts the one line to paste there on the clipboard.
      // Seen and still in Ready: one click tells the owner to start, and to come back only when it needs the person.
      c.pickup.seen_since_assigned && canEdit ? el("button", { type: "button", class: "ghost dark small listen", text: "Tell " + c.pickup.assigned_to + " to start", onclick: async (e) => {
        e.target.disabled = true;
        const r = await api("/api/cards/" + encodeURIComponent(c.id) + "/log", { method: "POST", body: { kind: "instruction", to: c.pickup.assigned_to, text: "Start this now and move it to Working. Do the parts that do not wait on anything. When you need something from me, ask for it with exact steps and keep going on the rest." } });
        if (!r.ok) { e.target.disabled = false; return toast(r.data.error || "Not sent"); }
        toast("Told " + c.pickup.assigned_to + " to start."); openPage(c.id);
      } }) : null,
      c.pickup.seen_since_assigned ? null : el("button", { type: "button", class: "ghost dark small listen", text: "Copy the line to wake it", onclick: async () => {
        const line = "Check in to the Brain as " + c.pickup.assigned_to + " now. A card is assigned to you: " + c.title + " (" + location.origin + "/cards/" + encodeURIComponent(c.id) + "). Claim it and continue.";
        try { await navigator.clipboard.writeText(line); toast("Copied. Paste it into " + c.pickup.assigned_to + "'s chat."); } catch { toast(line); }
      } })) : null,
    youLine(c), canEdit ? pendControl(c) : null,
    (c.asks || []).some((x) => x.state === "open") ? el("div", { class: "needed" }, el("h2", { text: "Needed from you" }), ...(c.asks || []).filter((x) => x.state === "open").map((x, i) => askNode(x, i + 1, () => openPage(c.id))), earlierAsks(c)) : earlierAsks(c),
    // Open asks are the next step, shown once: the short copy of them is left out.
    (c.asks || []).some((x) => x.state === "open") ? null : richField("action", c.lane === "needs" ? "Needed from you" : c.owner ? "Next step, for " + c.owner : "Next step", canEdit ? drawMySteps : drawSteps, "yourstep", canEdit, HINT.action),
    // Every card is answered in the box under its next step: a reply when it waits on the person, a message to an assistant otherwise.
    canEdit ? (c.lane === "needs" ? replyBox() : messageBox()) : null,
    // P167: the details form folded behind one facts line, after what is needed from you.
    el("details", { class: "facts" }, el("summary", {}, el("span", { class: "factline", text: factLine(c) }), el("span", { class: "editf", text: canEdit ? "Edit details" : "Details" })), el("div", { class: "row meta" }, el("label", { class: "f" }, el("span", { text: "Status" }), lane), el("label", { class: "f" }, el("span", { text: "Priority" }), pri), ownerField(c, canEdit), backupButton(c, canEdit), field("waiting", c.lane === "parked" ? "Parked because" : "Waiting on", "textarea", "wrapf"), c.client ? field("client", "Client") : null, c.lane === "parked" ? dayField("review_on", "Look again on") : c.due ? dayField("due", "Due") : null, moreFields()), richField("detail", "Detail", drawDetail, "detail", canEdit, HINT.detail))));
  // P170 (log 17716): Detail sits behind Edit details with the other facts, not open below it.
  for (const part of [linksBlock(canEdit), filesBlock(canEdit), relatedBlock(c),
    el("div", { class: "row" }, field("ref", "Reference"), field("area", "Area"), field("role", "Role that should take it")),
    c.project_id ? el("p", {}, link("/projects/" + encodeURIComponent(c.project_id), "Part of a project: open it")) : null,
    el("p", { class: "ro", text: "Version " + c.version + ". Last changed " + c.updated_at + " by " + who(c.updated_by, c.updated_by_kind) + "." })]) if (part) left.append(part);

  // P167: the work log folded behind a control, with its count.
  const right = el("section", { class: "pane" }), fold = el("details", { class: "logfold" }, el("summary", {}, el("h2", { text: "Work log" }), el("span", { class: "lcount", text: String((c.log || []).length) })));
  right.append(fold);
  const log = el("ul", { class: "log" });
  if (!(c.log || []).length) log.append(el("li", { class: "empty", text: "Nothing logged yet." }));
  // One line: who, when, what. A run of more than three notes in a row from the
  // same assistant folds into one line that opens, with the newest left showing.
  // The newest line is at the top, and the box to write in sits above it.
  const line = (l) => { const bot = l.actor_kind === "assistant" ? botOf(l.actor) : null; return el("li", { class: (l.kind === "instruction" ? "instruction" : "") + (bot ? " frombot" : "") }, bot ? botBadge(bot) : avatar(l.actor),
    bot ? el("small", { title: stamped(l.at) }, el("b", { class: "botname", text: bot.name }), " replied as " + bot.account + " · " + ago(l.at), voiceOn ? el("button", { type: "button", class: "ghost dark small listen", text: "Listen", onclick: () => { window.speechSynthesis && window.speechSynthesis.cancel(); speak(l.text); } }) : null)
      : el("small", { title: stamped(l.at) }, el("b", { class: "youname", text: l.actor }), " · " + ago(l.at), l.kind === "instruction" ? el("span", { class: "tag", text: "to " + (l.to || "the assistants") }) : null),
    el("div", { class: "txt" }, ...rich(l.text)),
    (c.files || []).some((f) => f.log_id === l.id) ? el("div", { class: "files" }, ...(c.files || []).filter((f) => f.log_id === l.id).map((f) => fileNode(f))) : null); };
  const lines = (c.log || []).slice().reverse();
  for (let i = 0; i < lines.length;) {
    let j = i + 1;
    if (lines[i].actor_kind === "assistant" && lines[i].kind !== "instruction") while (j < lines.length && lines[j].actor === lines[i].actor && lines[j].actor_kind === "assistant" && lines[j].kind !== "instruction") j++;
    if (j - i > 3) {
      const inner = el("ul"); for (const l of lines.slice(i + 1, j)) inner.append(line(l));
      log.append(line(lines[i]), el("li", {}, el("details", {}, el("summary", { text: (j - i - 1) + " earlier updates from " + lines[i].actor }), inner)));
    } else for (const l of lines.slice(i, j)) log.append(line(l));
    i = j;
  }
  if (!canEdit) right.append(el("p", { class: "ro", text: "You can read this card. Only owners and members change it." }));
  fold.append(log);
  page.append(el("div", { class: "cols one" }, left, right));
}
// A long text field shown formatted, with an Edit button that swaps in the
// plain text. Saving redraws the page, which puts the formatted view back.
function richField(key, label, draw, cls, canEdit, hint) {
  const view = el("div", { class: "rv" }); draw(view, current[key] || "");
  const head = el("div", { class: "rh" }, el("h2", { text: label }));
  const box = el("section", { class: "rich " + cls }, head, view);
  if (!canEdit) return box;
  const ta = el("textarea", { name: key, "aria-label": label, placeholder: hint, hidden: true });
  const btn = el("button", { class: "ghost", text: current[key] ? "Edit" : "Add", "aria-label": (current[key] ? "Edit " : "Add ") + label });
  const shut = () => { view.hidden = false; ta.hidden = true; btn.hidden = false; };
  btn.addEventListener("click", () => { ta.value = current[key] || ""; view.hidden = true; ta.hidden = false; btn.hidden = true; ta.focus(); });
  ta.addEventListener("blur", async () => { if ((ta.value.trim() || null) === (current[key] || null)) return shut(); await save(key, ta); if (ta.isConnected) shut(); });
  ta.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); ta.value = current[key] || ""; ta.blur(); } if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); ta.blur(); } });
  head.append(btn); box.append(ta);
  return box;
}
// One step per line, as a numbered list. Numbers or bullets typed at the start
// of a line are the list's job now, so they are dropped. A short line opening
// with a capitalised word ("TEST 2, renamed button", "IF ALL PASS") is a
// heading over the steps that follow, and their numbering starts again.
const STEP_HEAD = /^[A-Z]{2,}\\b(?![a-z])/;
function drawSteps(box, text) {
  const lines = stepLines(text);
  if (!lines.length) return box.append(el("p", { class: "none", text: "No step yet." }));
  const groups = [{ head: null, steps: [] }];
  for (const l of lines) { if (STEP_HEAD.test(l) && l.length <= 60) groups.push({ head: l, steps: [] }); else groups[groups.length - 1].steps.push(l); }
  for (const g of groups) {
    if (g.head) box.append(el("h3", { text: g.head }));
    if (g.steps.length === 1) box.append(el("p", { class: "one" }, ...rich(g.steps[0])));
    else if (g.steps.length) { const ol = el("ol"); for (const s of g.steps) ol.append(el("li", {}, ...rich(s))); box.append(ol); }
  }
}
// The same list on a card that is waiting on the person, with a Done and a
// Reply on every step, so an answer is given next to the step it is about and
// not at the bottom of a long card. Nothing new is stored: each is a line in
// the card's log. Done is a note and says which step of how many, with the
// whole step, so nobody reads one step as the whole card. A reply is an
// instruction, so it reaches the owner. A step shows as done when the log
// holds its Done line with the same words, so a rewritten list starts clean.
const DONE_STEP = "Done: step ";
const RESULT = "\\nResult: ";
// P238 (card c692cc17): a Done line on an ask names that ask, so it counts for that ask alone. One card held 52 site
// reviews ending in the same words, and a result typed on one showed on all of them and went out with the next answer.
const doneLine = (num, of, step, result, askId) => DONE_STEP + num + " of " + of + (askId ? " (ask " + askId.slice(0, 8) + ")" : "") + ": " + step + (result ? RESULT + result : "");
const DONE_TAG = /^Done: step \\d+ of \\d+ \\(ask ([0-9a-f]{8})\\): /;
// A line naming an ask counts for that ask only; one from before P238 names none, and counts only when the card has a
// single open action ask, so it can belong to no other. The card's own steps (no ask) read only lines naming none.
function doneFor(text, askId, openActions) {
  const m = DONE_TAG.exec(text);
  if (m) return !!askId && askId.slice(0, 8) === m[1];
  return !askId || openActions <= 1;
}
// The steps a person has marked done, each with the result they wrote for it, if any. The newest line for a step wins.
// Only Done lines from after "since" count: a new ask that repeats an earlier step's words starts that step fresh,
// without the old result (26 Nov, card 85e9370e).
function doneSteps(c, since = "", askId = null) {
  const out = new Map(), actions = (c.asks || []).filter((a) => a.state === "open" && a.kind === "action").length;
  for (const l of c.log || []) {
    if (l.actor_kind !== "person" || !l.text.startsWith(DONE_STEP)) continue;
    if (since && (l.at || "") < since) continue;
    if (!doneFor(l.text, askId, actions)) continue;
    const at = l.text.indexOf(": ", DONE_STEP.length); if (at < 0) continue;
    const rest = l.text.slice(at + 2), cut = rest.indexOf(RESULT);
    out.set(cut < 0 ? rest : rest.slice(0, cut), cut < 0 ? "" : rest.slice(cut + RESULT.length));
  }
  return out;
}
// A message between lines of three backticks stays one block: one line marked with \\u0001, kept with its own line
// breaks, drawn as a box with a Copy button under the step above it (27 Nov, card 08e197d5).
// A step that ends "Paste this:" (or type, enter) is followed by the words to paste: the lines up to the next numbered
// step, or the one line after it when the steps are not numbered, are one block to copy (P209, ask fd862de5).
const PASTE_INTRO = /\\b(?:paste|type|enter)\\b[^:]{0,40}:$/i, STEP_MARK = /^\\s*(?:\\d+[.)]|[-*•])\\s+/;
// An ask written before P235 with its steps as one paragraph shows one step per sentence (ask b179395c).
// A title or an initial ("Dr. Lee", "J. P.") does not end a sentence. src/asks.js refuses new ones.
const NOT_END = /(?:\\b(?:Dr|Mr|Mrs|Ms|St|No|Inc|Co|Jr|Sr|vs|Esq|etc|e\\.g|i\\.e)|(?:^|\\s)[A-Z])\\.$/;
function sentenceSteps(line) {
  const out = []; let from = 0; const re = /[.!?]["')]?\\s+(?=["'(]?[A-Z0-9])/g; let m;
  while ((m = re.exec(line))) {
    const end = m.index + m[0].trimEnd().length;
    if (NOT_END.test(line.slice(from, end))) continue;
    out.push(line.slice(from, end).trim()); from = m.index + m[0].length;
  }
  const rest = line.slice(from).trim(); if (rest) out.push(rest);
  return out;
}
function stepLines(text) {
  const one = String(text || "").trim();
  if (one && !one.includes("\\n") && !STEP_MARK.test(one)) { const s = sentenceSteps(one); if (s.length >= 3) return s; }
  const out = [], fence = BT + BT + BT; let block = null, paste = null, cmdUnder = false;
  const endPaste = () => { if (!paste) return; const l = paste.lines; while (l.length && !l[l.length - 1]) l.pop(); if (l.length) out.push("\\u0001" + l.join("\\n")); paste = null; };
  for (const raw of String(text || "").split("\\n")) {
    if (raw.trim().startsWith(fence)) { if (block) { out.push("\\u0001" + block.join("\\n")); block = null; } else { endPaste(); block = []; } continue; }
    if (block) { block.push(raw.replace(/\\s+$/, "")); continue; }
    const marked = STEP_MARK.test(raw);
    if (paste && !marked) {
      const t = raw.replace(/\\s+$/, "");
      if (t.trim() || paste.lines.length) paste.lines.push(paste.lines.length ? t : t.trim());
      if (!paste.multi && paste.lines.length) endPaste();
      continue;
    }
    endPaste();
    const line = raw.replace(STEP_MARK, "").trim();
    // A command on its own line under a numbered step ("run the command below") is that step's copy box (P216, ask 069bd4d9).
    if (!marked && cmdUnder && CMD_START.test(line + " ")) {
      const cut = line.search(/\\s{2,}\\(/);
      out.push("\\u0001" + (cut < 0 ? line : line.slice(0, cut)).trim());
      if (cut >= 0) { out.push(line.slice(cut).trim()); cmdUnder = false; }
      continue;
    }
    cmdUnder = marked && /^\\s*\\d+[.)]/.test(raw);
    if (line) out.push(line);
    if (PASTE_INTRO.test(line)) paste = { lines: [], multi: marked };
  }
  endPaste();
  if (block && block.length) out.push("\\u0001" + block.join("\\n"));
  return out;
}
// Lines that open with a small letter and a dot or bracket ("a. ", "b) ") belong
// to the step above them: one step, done once, with its parts listed under it.
const SUB = /^[a-z][.)]\\s+/;
function groupSteps(lines) {
  const out = [];
  for (const l of lines) { if ((SUB.test(l) || l.startsWith("\\u0001")) && out.length && !out[out.length - 1].head) out[out.length - 1].subs.push(l); else out.push({ text: l, subs: [], head: STEP_HEAD.test(l) && l.length <= 60 }); }
  return out;
}
function stepRow(c, item, num, of, done, onChange, askId) {
  const step = item.text, was = done.has(step), result = done.get(step) || "";
  const say = async (words, kind, files) => {
    const r = await api("/api/cards/" + encodeURIComponent(c.id) + "/log", { method: "POST", body: { text: words, kind, files: files || [] } });
    if (!r.ok) { toast(r.data.error || "Not sent"); return false; }
    return true;
  };
  // In a list (Needs you on the board, My queue) a step done, a result or a comment changes this step's row in place:
  // the ask stays open where it is, and only an answer, a hand back or a send back moves on (P191, card 40bb4637).
  // On the card's own page the card is read again, keeping the place on the page.
  let row = null;
  const stay = async (said) => {
    if (onChange) { if (said !== undefined) done.set(step, said); row.replaceWith(stepRow(c, item, num, of, done, onChange, askId)); return; }
    const y = window.scrollY; await openPage(c.id); window.scrollTo(0, y);
  };
  const box = (label, placeholder, sendLabel) => {
    const text = el("textarea", { rows: 2, "aria-label": label + " " + num, placeholder });
    const pick = picker("Add photo or video"); text.addEventListener("paste", pick.paste);
    const send = el("button", { type: "button", text: sendLabel });
    const form = el("div", { class: "stepreply", hidden: true }, text, el("div", { class: "qact" }, send, pick.btn, pick.input, pick.rec), pick.list);
    text.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send.click(); } if (e.key === "Escape") { e.stopPropagation(); form.hidden = true; } });
    return { text, pick, send, form };
  };
  // A result: what the step produced, kept with the step. The person carries on; nobody is told until the card goes back.
  const res = box("Result of step", "Paste what it printed, or say what you saw. It is kept with this step.", "Save result, step done");
  res.send.addEventListener("click", async () => {
    if (!res.text.value.trim() && !res.pick.count()) return res.text.focus();
    res.send.disabled = true;
    const files = res.pick.count() ? await uploadAll(c.id, res.pick.take(), res.pick) : []; if (files === null) { res.send.disabled = false; return; }
    const said = res.text.value.trim() || "See the attached file.";
    if (await say(doneLine(num, of, step, said, askId), "note", files)) { toast("Step " + num + " of " + of + " done, result saved"); await stay(said); } else res.send.disabled = false;
  });
  // A question stops the person, so on a card waiting on them it goes to the owner and takes the card with it,
  // and comes back with the answer. On a card the owner already holds it is a comment on that step: sent, and the card stays put.
  const mine = c.lane === "needs";
  const ask = box("Question about step", mine ? "Your question, or what went wrong. This sends it and hands the card back until it is answered." : "Your comment or question about this step. It goes to " + (c.owner || "the assistants") + ".", mine ? "Ask and hand back" : "Send to " + (c.owner || "the assistants"));
  ask.send.addEventListener("click", async () => {
    if (!ask.text.value.trim() && !ask.pick.count()) return ask.text.focus();
    ask.send.disabled = true;
    const words = ask.text.value.trim() || "See the attached file.";
    const files = ask.pick.count() ? await uploadAll(c.id, ask.pick.take(), ask.pick) : []; if (files === null) { ask.send.disabled = false; return; }
    if (!await say((mine ? "Question on step " : "About step ") + num + " of " + of + ": " + step + "\\n" + words, "instruction", files)) { ask.send.disabled = false; return; }
    if (!mine) { toast("Sent to " + (c.owner || "the assistants") + ". The answer comes on this card."); return stay(); }
    const now = (await api("/api/cards/" + encodeURIComponent(c.id))).data.card, next = nextMine(c.id);
    const x = await change(now.id, now.version, handedBack(now, "step " + num + " of " + of + ". " + words, true));
    if (x.conflict || x.error) { toast(x.error || "Your question was sent. Somebody changed the card first, so it stays here."); return stay(); }
    toast("Asked " + (c.owner || "the assistants") + ". It comes back with the answer" + (next && !onChange ? ". Next: " + next.title : "."));
    if (onChange) return onChange();
    go(next ? "/cards/" + encodeURIComponent(next.id) : "/queue");
  });
  const open = (b) => () => { const other = b === res ? ask : res; other.form.hidden = true; b.form.hidden = !b.form.hidden; if (!b.form.hidden) b.text.focus(); };
  const doneBtn = el("button", { type: "button", class: "ghost dark small", text: was ? "Done" : "Mark done", title: "Mark this step done, with nothing to add", disabled: was, onclick: async () => { doneBtn.disabled = true; if (await say(doneLine(num, of, step, "", askId), "note")) { toast("Step " + num + " of " + of + " marked done"); await stay(""); } else doneBtn.disabled = false; } });
  const resBtn = el("button", { type: "button", class: "ghost dark small", text: result ? "Change result" : "Done, with a note", title: "Mark this step done and write what you found", onclick: open(res) });
  const askBtn = el("button", { type: "button", class: "ghost dark small", text: mine ? "Question" : "Comment or question", onclick: open(ask) });
  return row = el("li", { class: was ? "stepdone" : "" }, el("div", { class: "steptext" }, ...rich(step)),
    item.subs.length ? el("ul", { class: "substeps" }, ...item.subs.map((x) => el("li", {}, ...rich(x)))) : null,
    result ? el("div", { class: "stepres" }, el("b", { text: "Your result: " }), ...rich(result)) : null,
    el("div", { class: "stepacts" }, doneBtn, resBtn, askBtn), res.form, ask.form);
}
// When the card's next step last changed: its steps are new from then on.
function actionSince(c) {
  return (c.events || []).filter((e) => e.changes && "action" in e.changes).reduce((m, e) => (e.at > m ? e.at : m), "");
}
function drawMySteps(box, text) {
  const c = current;
  const lines = stepLines(text);
  if (!lines.length) return box.append(el("p", { class: "none", text: "No step yet." }));
  const items = groupSteps(lines), of = items.filter((x) => !x.head).length, done = doneSteps(c, actionSince(c));
  let ol = null, n = 0;
  for (const item of items) {
    if (item.head) { box.append(el("h3", { text: item.text })); ol = null; continue; }
    if (!ol) { ol = el("ol", { class: "mysteps" }); box.append(ol); }
    n++;
    ol.append(stepRow(c, item, n, of, done));
  }
}
// Blank lines make paragraphs and single line breaks are kept. A sentence that
// opens with a short "Label:" starts its own line with the label in bold, and a
// long run of sentences is broken up so it reads as paragraphs, not a wall.
const LABEL = /^([A-Z][A-Za-z0-9' ]{1,24}):\\s+(.+)$/;
function drawDetail(box, text) {
  if (!text.trim()) return box.append(el("p", { class: "none", text: "Nothing yet." }));
  for (const para of text.split(/\\n\\s*\\n/)) {
    const div = el("div", { class: "para" });
    for (const line of para.split("\\n")) {
      if (!line.trim()) continue;
      const parts = []; let cur = "";
      for (const s of line.trim().split(/(?<=[.!?])\\s+(?=[A-Z0-9#("'])/)) {
        if (cur && (LABEL.test(s) || cur.length > 280)) { parts.push(cur); cur = s; } else cur = cur ? cur + " " + s : s;
      }
      if (cur) parts.push(cur);
      for (const p of parts) { const m = p.match(LABEL); div.append(m ? el("p", { class: "lab" }, el("b", { text: m[1] + ":" }), " ", ...rich(m[2])) : el("p", {}, ...rich(p))); }
    }
    box.append(div);
  }
}
// The card's own photos and files: the ones not sent with a log line.
function filesBlock(canEdit) {
  const c = current, own = (c.files || []).filter((f) => !f.log_id);
  if (!own.length && !canEdit) return null;
  const box = el("section", { class: "rich" }, el("div", { class: "rh" }, el("h2", { text: "Photos and files" })));
  const row = el("div", { class: "files" });
  for (const f of own) row.append(fileNode(f, canEdit ? async () => { if (!(await sure("Remove " + f.name + "?"))) return; const r = await api(f.url + "/remove", { method: "POST", body: {} }); if (!r.ok) return toast(r.data.error || "Not removed"); openPage(c.id); } : null));
  if (own.length) box.append(row);
  if (canEdit) {
    const p = picker("Add a photo, video or PDF");
    p.input.addEventListener("change", async () => { const fs = p.take(); if (!fs.length) return; status("Uploading…"); await uploadAll(c.id, fs); openPage(c.id); });
    box.append(el("p", {}, p.btn, p.input));
  }
  return box;
}
// Links as buttons under "Open". No links means no heading at all; an editor
// gets an "Add a link" button that opens the form.
// Related notes and ideas (P132, second brain): the notes and ideas that share this card's words, filled in when they
// arrive. Nothing shows when there are none.
function relatedBlock(c) {
  const box = el("section", { class: "rich open related" }); box.hidden = true;
  api("/api/cards/" + encodeURIComponent(c.id) + "/related").then((r) => {
    if (!r.ok || (!r.data.notes.length && !r.data.ideas.length)) return;
    const ul = el("ul", { class: "rel" });
    for (const n of r.data.notes) ul.append(el("li", {}, el("span", { class: "pill " + (n.kind === "personal" ? "personal" : "business"), text: "Note" }), " ",
      el("small", { class: "ro", text: n.day }), " ", String(n.text).split("\\n")[0].slice(0, 240)));
    for (const i of r.data.ideas) ul.append(el("li", {}, el("span", { class: "pill", text: "Idea" }), " ", link("/cards/" + encodeURIComponent(i.card_id), i.title)));
    box.append(el("div", { class: "rh" }, el("h2", { text: "Related notes and ideas" })), ul); box.hidden = false;
  }).catch(() => {});
  return box;
}
function linksBlock(canEdit) {
  const c = current, good = (c.links || []).map((l, i) => [l, i]).filter(([l]) => /^https?:/i.test(l.url));
  if (!good.length && !canEdit) return null;
  const box = el("section", { class: "rich open" });
  if (good.length) {
    const chips = el("div", { class: "chips" });
    for (const [l, i] of good) {
      const name = l.label || l.url.replace(/^https?:\\/\\//i, "").replace(/\\/$/, "");
      chips.append(el("span", { class: "chip" }, el("a", { href: l.url, target: "_blank", rel: "noopener noreferrer", text: name, title: l.url }), copyBtn(l.url, "link " + name),
        canEdit ? el("button", { class: "x", text: "×", title: "Remove", "aria-label": "Remove link " + name, onclick: () => applyPatch({ links: (current.links || []).filter((_, j) => j !== i) }, () => {}) }) : null));
    }
    box.append(el("div", { class: "rh" }, el("h2", { text: "Open" })), chips);
  }
  if (canEdit) {
    const url = el("input", { placeholder: "https://...", "aria-label": "Link address", type: "url" }), label = el("input", { placeholder: "Label, such as PR 12", "aria-label": "Link label" });
    const add = el("form", { class: "row addlink", hidden: true }, url, label, el("button", { text: "Add link" }));
    add.addEventListener("submit", (e) => { e.preventDefault(); if (!/^https?:\\/\\//i.test(url.value.trim())) return toast("A link starts with http:// or https://"); applyPatch({ links: [...(current.links || []), { url: url.value.trim(), label: label.value.trim() }] }, () => {}); });
    const open = el("button", { class: "ghost small", text: "Add a link", onclick: () => { open.hidden = true; add.hidden = false; url.focus(); } });
    box.append(el("p", {}, open), add);
  }
  return box;
}
async function save(key, input) {
  const before = current[key] ?? null;
  let value = input.value; if (key !== "title" && key !== "lane" && key !== "priority") value = value.trim() ? value : null;
  if (key === "title" && !value.trim()) { input.value = current.title; return toast("A card needs a title"); }
  if ((value || null) === (before || null)) return;
  await applyPatch({ [key]: value }, () => { input.value = before || ""; });
}
// Optimistic: the field already shows the change. This saves it and says so,
// or puts back what was there and says why.
async function applyPatch(patch, undo) {
  status("Saving…");
  const before = current && current.lane;
  const keep = document.activeElement && document.activeElement.name;
  const r = await change(current.id, current.version, patch);
  if (r.card) {
    current = r.card; const i = cards.findIndex((x) => x.id === r.card.id); if (i >= 0) cards[i] = r.card;
    drawPage(); status("Saved", "ok"); setTimeout(() => status("", ""), 2500);
    if (r.card.notice) toast(r.card.notice);
    if (patch.lane === "done" && before !== "done" && fixable(r.card)) askWhatFixed(r.card).then((e) => { if (e && current && current.id === r.card.id) openPage(r.card.id); });
    if (keep && document.querySelector('#page [name="' + keep + '"]')) document.querySelector('#page [name="' + keep + '"]').focus();
    return;
  }
  undo();
  if (r.conflict) { current = r.conflict; drawPage(); status("Not saved", "bad"); toast("Changed by " + who(r.conflict.updated_by, r.conflict.updated_by_kind) + " since you opened it. This is theirs; make your change again."); }
  else { status("Not saved", "bad"); toast(r.error); }
}
// Right under what the card needs from the person: one box to answer in. Send
// keeps the card with the person and tells its owner; Done hands it back, to
// its owner in Working, or to Ready when nobody holds it.
// What a card says once the person has done their part: it leaves Needs you,
// stops saying it waits on them, and its next step carries what they said.
// The asks on a card that are in front of the person now: not one kept for later, or one the browser session has first.
const frontAsks = (c) => (c.asks || []).filter((x) => x.state === "open" && !(x.not_before && when(x.not_before) > Date.now()) && !(x.browser_until && when(x.browser_until) > Date.now()));
// A reply that hands the card back is about every ask in front of the person, and has to say so: the board knows an ask
// went back only by a "Sent back" line that quotes it. Without that the ask stayed in the queue and pulled the card
// back within a minute (the owner, 26 Dec 2026, card 8a6c01ac).
const replyLine = (c, said) => { const open = frontAsks(c);
  return !open.length ? said : open.length === 1 ? "Sent back: About '" + open[0].text + "': " + said : "Sent back: " + said + open.map((x) => "\\nAbout '" + x.text + "'").join(""); };
const CLOSE_ASKS = "Do what it says now. Their queue no longer shows the open asks on this card: withdraw each one this answers (withdraw_ask), or correct it with ask_person (replaces).";
const handedBack = (c, said, asked) => c.owner
  ? { lane: "progress", waiting: null, action: asked ? "The person asked: " + said.slice(0, 400) + "\\nAnswer on this card, then give it back to them." : (said ? "The person answered: " + said.slice(0, 400) + (said.length > 400 ? " (more in the log)" : "") + "\\n" : "The person finished their part.\\n") + (frontAsks(c).length ? CLOSE_ASKS : "Continue from the newest line in the log.") }
  : { lane: "queued", waiting: null };
function replyBox() {
  const c = current, to = c.owner || "the assistants";
  const text = el("textarea", { rows: 3, "aria-label": "Your reply to " + to, placeholder: "Type your answer here, paste what was asked for, or ask a question" });
  const pick = picker("Add photo or video"); text.addEventListener("paste", pick.paste);
  const sendBtn = el("button", { type: "button", class: "ghost dark", text: "Send, keep it with me" }), doneBtn = el("button", { type: "submit", text: "Done, hand it back" });
  const form = el("form", { class: "reply" }, el("h2", { text: "Your reply to " + to }), text, el("div", { class: "qact" }, doneBtn, sendBtn, pick.btn, pick.input, pick.rec), pick.list,
    el("p", { class: "hint", text: "Done sends your reply and gives the card back to " + to + ". Send keeps it in your queue, for a question or a partial answer." }));
  // Not named go: inside this box that name hid the page's go(path), so opening
  // the next card called this again with the path as handBack and re-sent the
  // reply about once a second, for as long as the tab stayed open.
  const submit = async (handBack) => {
    if (!handBack && !text.value.trim() && !pick.count()) return text.focus();
    sendBtn.disabled = doneBtn.disabled = true;
    // Photos go up first, then the line that carries them.
    const files = pick.count() ? await uploadAll(c.id, pick.take(), pick) : []; if (files === null) { sendBtn.disabled = doneBtn.disabled = false; return; }
    const r = await api("/api/cards/" + encodeURIComponent(c.id) + "/log", { method: "POST", body: { text: handBack ? replyLine(c, text.value.trim() || (files.length ? "See the attached file." : "Done with my part.")) : text.value.trim() || (files.length ? "" : "Sent a zip file."), kind: "instruction", files, ...(handBack && c.owner ? { to: c.owner } : {}) } });
    if (!r.ok) { sendBtn.disabled = doneBtn.disabled = false; return toast(r.data.error || "Not sent"); }
    if (handBack) {
      const now = (await api("/api/cards/" + encodeURIComponent(c.id))).data.card;
      // The next card waiting on the person, read before this one leaves the lane.
      const next = nextMine(c.id);
      const x = await change(now.id, now.version, handedBack(now, text.value.trim()));
      if (x.conflict || x.error) { toast(x.error || "Somebody changed it first. Your reply was sent; move the card yourself."); return openPage(c.id); }
      toast((x.card.notice || "Handed back to " + to) + (next ? ". Next: " + next.title : ". Nothing else is waiting on you."));
      return go(next ? "/cards/" + encodeURIComponent(next.id) : "/queue");
    }
    toast("Sent to " + to + ". It stays in your queue.");
    openPage(c.id);
  };
  form.addEventListener("submit", (e) => { e.preventDefault(); submit(true); });
  sendBtn.addEventListener("click", () => submit(false));
  text.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(true); } if (e.key === "Escape") { e.stopPropagation(); text.blur(); } });
  return form;
}
// One way to talk back, under the next step on every card that is not waiting
// on the person. The message goes to one agent: the card's owner unless the
// person picks another, coordinators first. It is logged as an instruction
// addressed to that agent, which is what its inbox and the watcher go by.
// "Log only" writes a note nobody is told about.
function sendTo(c) {
  const lead = (a) => (a.roles || []).includes("Coordinator");
  const names = [c.owner].concat(roster.filter(lead).map((a) => a.name), roster.filter((a) => !lead(a)).map((a) => a.name)).filter(Boolean);
  return [...new Set(names)];
}
function messageBox() {
  const c = current, names = sendTo(c);
  // Type to search by name or role, like Owner (P110, P130). It starts on the card's owner.
  const to = el("input", { "aria-label": "Send to", autocomplete: "off", placeholder: "Type a name or a role" });
  to.value = names[0] || "";
  const opts = names.map((n) => { const a = roster.find((x) => x.name === n); return { value: n, label: (n === c.owner ? "Holds this card \u00b7 " : "") + (a ? agentLabel(a) : "A name on this card") }; });
  to.addEventListener("focus", () => to.select());
  const who = () => to.value.trim() || "the assistants";
  const text = el("textarea", { "aria-label": "Message", rows: 3, placeholder: "Ask, answer or instruct. The reply comes on this card." });
  const sendBtn = el("button", { text: "Send to " + who() }), logBtn = el("button", { type: "button", class: "ghost dark", text: "Log only" });
  to.addEventListener("input", () => { sendBtn.textContent = "Send to " + who(); });
  const pick = picker("Add photo or video");
  text.addEventListener("paste", pick.paste);
  const form = el("form", { class: "reply" }, el("h2", { text: "Message an assistant" }), el("label", { class: "sendto" }, el("span", { text: "Send to" }), combo(to, () => opts)), text, el("div", { class: "qact" }, sendBtn, logBtn, pick.btn, pick.input, pick.rec), pick.list,
    el("p", { class: "hint", text: "Send: saved in the work log and waits in that assistant's inbox until it answers here. Log only: saved in the work log, nobody is told." }));
  const send = async (kind) => {
    if (!text.value.trim() && !pick.count()) return text.focus();
    // Only a name on the list is told: a typo would leave the line waiting on nobody.
    if (kind === "instruction" && to.value.trim() && !names.includes(to.value.trim())) { toast("Pick an agent from the list, or clear the box to send it to the assistants."); return to.focus(); }
    sendBtn.disabled = logBtn.disabled = true;
    // The photos go up first, then the line that carries them, so a line never points at a file that is not there.
    const files = pick.count() ? await uploadAll(current.id, pick.take(), pick) : []; if (files === null) { sendBtn.disabled = logBtn.disabled = false; return; }
    const body = { text: text.value, kind, files }; if (!body.text.trim() && !files.length) body.text = "Sent a zip file."; if (kind === "instruction" && to.value.trim()) body.to = to.value.trim();
    const r = await api("/api/cards/" + encodeURIComponent(current.id) + "/log", { method: "POST", body });
    sendBtn.disabled = logBtn.disabled = false;
    if (!r.ok) return toast(r.data.error || "Not sent");
    const sentTo = who();
    const fresh = await api("/api/cards/" + encodeURIComponent(current.id));
    if (fresh.ok) { current = fresh.data.card; drawPage(); }
    toast(kind === "instruction" ? "Sent to " + sentTo : "Logged. Nobody was told.");
  };
  form.addEventListener("submit", (e) => { e.preventDefault(); send("instruction"); });
  logBtn.addEventListener("click", () => send("note"));
  text.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send("instruction"); } if (e.key === "Escape") { e.stopPropagation(); text.blur(); } });
  return form;
}

// ---- pending: a card or an ask put aside until a time (src/pend.js). Only a person pends.
// The quick picks are in the workspace's time zone; the date and time box is the browser's own time.
function zoneParts(t) { const o = {}; for (const p of new Intl.DateTimeFormat("en-US", { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short" }).formatToParts(new Date(t))) o[p.type] = p.value; return o; }
// The moment the zone's clocks read y-m-d at h:00. A day past the end of the month carries over, as Date.UTC does.
function zoneAt(y, m, d, h) { const want = Date.UTC(y, m - 1, d, h); let t = want; for (let i = 0; i < 3; i++) { const p = zoneParts(t); t += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); } return t; }
function pendPicks(now = Date.now()) {
  const tz = " " + zoneName(now), p = zoneParts(now), y = +p.year, m = +p.month, d = +p.day, wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(p.weekday);
  const toMonday = ((8 - wd) % 7) || 7;
  return [["2h", "In 2 hours", now + 7200000], ["evening", "This evening, 6 PM" + tz, zoneAt(y, m, d, 18)], ["tomorrow", "Tomorrow, 9 AM" + tz, zoneAt(y, m, d + 1, 9)], ["monday", "Monday, 9 AM" + tz, zoneAt(y, m, d + toMonday, 9)]].filter((x) => x[2] > now + 60000);
}
// What a comment like "pend until tomorrow" asks for: the quick pick it names, "" for none named, null when it does not say pend.
function pendSuggest(text) {
  const s = String(text || "").toLowerCase();
  if (!/(^|[^a-z])(pend|snooze)/.test(s)) return null;
  return s.includes("monday") ? "monday" : s.includes("tomorrow") ? "tomorrow" : s.includes("evening") || s.includes("tonight") ? "evening" : s.includes("hour") ? "2h" : "";
}
const fmtWhen = (t) => new Date(when(t)).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function until(t) {
  const s = (when(t) - Date.now()) / 1000;
  if (!Number.isFinite(s)) return "";
  if (s <= 60) return "any moment";
  if (s < 3600) return "in " + Math.ceil(s / 60) + " min";
  if (s < 86400) return "in " + Math.round(s / 3600) + " hr";
  const d = Math.round(s / 86400); return "in " + d + (d === 1 ? " day" : " days");
}
// The quick picks and a date and time box. The card is read fresh first, so the pend goes on its current version.
function pendPicker(cardId, after, pick = "") {
  const box = el("div", { class: "pendbox" });
  const pend = async (t, btn) => {
    btn.disabled = true;
    const got = await api("/api/cards/" + encodeURIComponent(cardId));
    const r = got.ok ? await api("/api/cards/" + encodeURIComponent(cardId) + "/pend", { method: "POST", body: { if_version: got.data.card.version, until: new Date(t).toISOString() } }) : got;
    if (!r.ok) { btn.disabled = false; return toast(r.data.error || "Not pended"); }
    after(r.data.card);
  };
  box.append(el("span", { text: "Snooze until " }));
  for (const [key, label, t] of pendPicks()) { const b = el("button", { type: "button", class: "ghost dark small" + (key === pick ? " rec" : ""), text: label, onclick: () => pend(t, b) }); box.append(b); }
  const at = el("input", { type: "datetime-local", "aria-label": "Snooze until a day and time, your time" });
  const set = el("button", { type: "button", class: "ghost dark small", text: "Snooze until then", onclick: () => { const t = Date.parse(at.value); if (!Number.isFinite(t)) { toast("Pick a day and a time first."); return at.focus(); } pend(t, set); } });
  box.append(at, set);
  return box;
}
async function bringBack(id, btn, after) {
  btn.disabled = true;
  const r = await api("/api/cards/" + encodeURIComponent(id) + "/unpend", { method: "POST", body: {} });
  if (!r.ok) { btn.disabled = false; return toast(r.data.error || "Not brought back"); }
  toast("Back in " + (LANE_NAME[r.data.card.lane] || r.data.card.lane) + "."); after();
}
// On a card's page: when it is pending, until when and Bring back now; otherwise a Snooze button that opens the picker.
function pendControl(c) {
  if (c.lane === "pending") return el("p", { class: "youline" }, el("b", { text: "Snoozed until " + fmtWhen(c.pend_until) + " (" + until(c.pend_until) + "). " }),
    "Snoozed by " + (c.pend_by || "a person") + ". It comes back to " + (LANE_NAME[c.pend_from] || "its lane") + " by itself then. ",
    el("button", { type: "button", class: "ghost dark small", text: "Bring back now", onclick: (e) => bringBack(c.id, e.target, () => openPage(c.id)) }));
  if (c.lane === "done") return null;
  const wrap = el("div", {});
  const btn = el("button", { type: "button", class: "ghost dark small", text: "Snooze", title: "Put this aside until a time you pick. It comes back by itself.", onclick: () => { btn.hidden = true; wrap.append(pendPicker(c.id, (p) => { toast("Snoozed until " + fmtWhen(p.pend_until) + ". It comes back by itself."); openPage(c.id); })); } });
  wrap.append(btn);
  return wrap;
}
// Every pending card, soonest back first, each with Bring back now.
async function drawPending() {
  const r = await api("/api/pending"), list = (r.data && r.data.cards) || [];
  const page = $("#page"); clear(page);
  setPend(list.length);
  page.append(vhead("Snoozed", list.length ? list.length + (list.length === 1 ? " card is" : " cards are") + " put aside, soonest back first. Each comes back by itself at its time." : "Nothing is snoozed. Snooze a card or an ask from its page or your queue, and it waits here until the time you pick."));
  for (const c of list) page.append(el("section", { class: "qitem vague" }, avatar(c.owner),
    el("div", { class: "qbody" }, link("/cards/" + encodeURIComponent(c.id), c.title, "qtitle small"),
      el("div", { class: "cnext", text: "Back " + until(c.pend_until) + ", " + fmtWhen(c.pend_until) + ", to " + (LANE_NAME[c.pend_from] || c.pend_from || "its lane") + ". Pended by " + (c.pend_by || "a person") + "." }),
      el("div", { class: "qact" }, el("button", { type: "button", class: "ghost dark small", text: "Bring back now", onclick: (e) => bringBack(c.id, e.target, drawPending) })),
      el("div", { class: "cfoot" }, el("span", { class: "name", text: c.owner || "No owner" })))));
}

// ---- my queue, agents, projects: the other views, drawn into #page
const strip = (s) => s.replace(/^\\s*(?:\\d+[.)]|[-*•])\\s+/, "").trim();
const vhead = (title, sub, ...more) => el("div", { class: "vhead" }, el("h1", { text: title }), sub ? el("p", { text: sub }) : null, ...more);
const pill = (text, cls) => el("span", { class: "pill " + (cls || ""), text });
const link = (href, text, cls) => el("a", { href, class: cls || "", text, onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); navTo(href); } });
let lists = null;
async function settings(fresh) { if (!lists || fresh) lists = (await api("/api/settings")).data.settings || { roles: [], businesses: [] }; return lists; }

// Everything waiting on the person. Asks first: each one stands on its own and
// is answered here with one click. Under them, older cards that sit in Needs
// you without saying what they need, with a button that sends them back to be
// spelled out.
// ---- the second brain (P112, card 2c75be9e): daily notes and ideas with agent feedback.
// Notes: one box to write, personal or business, filed under today; below, every note by day, searchable.
async function drawNotes() {
  const page = $("#page"); clear(page);
  page.append(vhead("Notes", "Your daily notes, personal and business, in one place. Each one files under today, and each night the Brain adds a Work log of what got done that day. Search finds any word in any of them."));
  const text = el("textarea", { rows: 3, "aria-label": "New note", placeholder: "Write a note. It files under today." });
  const kind = el("select", { "aria-label": "Kind" }, el("option", { value: "business", text: "Business" }), el("option", { value: "personal", text: "Personal" }));
  try { kind.value = store.get("brain.noteKind", "business"); } catch {}
  const save = el("button", { type: "button", text: "Save note" });
  save.addEventListener("click", async () => {
    if (!text.value.trim()) return text.focus();
    save.disabled = true; store.set("brain.noteKind", kind.value);
    const r = await api("/api/notes", { method: "POST", body: { text: text.value, kind: kind.value } });
    save.disabled = false; if (!r.ok) return toast(r.data.error || "Not saved");
    text.value = ""; toast("Saved under today."); drawNotes();
  });
  text.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save.click(); });
  page.append(el("section", { class: "pane notecompose" }, text, el("div", { class: "row" }, kind, save, el("small", { class: "ro", text: "Ctrl or Cmd + Enter saves" }))));
  const { data } = await api("/api/notes");
  // All, only the Work logs (P186), or only the notes people wrote.
  const show = store.get("brain.notesShow", "all");
  const tabs = el("div", { class: "kinds", role: "radiogroup", "aria-label": "Show" });
  for (const [v, l] of [["all", "All"], ["log", "Work logs"], ["mine", "My notes"]]) tabs.append(el("button", { type: "button", role: "radio", "aria-checked": String(v === show), class: "kind" + (v === show ? " on" : ""), text: l, onclick: () => { store.set("brain.notesShow", v); drawNotes(); } }));
  page.append(tabs);
  const notes = (data.notes || []).filter((n) => show === "all" || (show === "log" ? (n.kind === "log" || n.kind === "week") : (n.kind !== "log" && n.kind !== "week")));
  if (!notes.length && show === "log") { page.append(el("p", { class: "empty", text: "No Work log yet. The Brain writes one for each day once it is over." })); listSearch("article.note", "notes"); return; }
  if (!notes.length) { page.append(el("p", { class: "empty", text: "No notes yet. Your first one files under today, and this box finds any word in it." })); listSearch("article.note", "notes"); return; }
  let day = null, box = null;
  for (const n of notes) {
    if (n.day !== day) { day = n.day; box = el("div", { class: "noteday" }); page.append(el("h2", { class: "gsec", text: new Date(day + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }) }), box); }
    box.append(el("article", { class: "note" + (n.kind === "log" || n.kind === "week" ? " log" : "") }, el("span", { class: "pill " + n.kind, text: n.kind === "personal" ? "Personal" : n.kind === "log" ? "Work log" : n.kind === "week" ? "Weekly recap" : "Business" }), " ",
      el("small", { class: "ro", text: stamped(n.created_at) + (n.agent ? " \u00b7 filed by " + n.agent : "") }), el("p", {}, ...rich(n.text))));
  }
  listSearch("article.note", "notes");
}
function startBtn(i) {
  const b = el("button", { type: "button", class: "ghost dark small", text: "Start it", title: "File this idea as a card in the Inbox, for a coordinator to sort" });
  b.addEventListener("click", async () => {
    b.disabled = true;
    const r = await api("/api/ideas/" + encodeURIComponent(i.card_id) + "/start", { method: "POST", body: {} });
    if (!r.ok) { b.disabled = false; return toast(r.data.error || "Not started"); }
    toast("Filed in the Inbox."); drawIdeas();
  });
  return b;
}
// Ideas: send one, a live reviewer agent writes its feedback on it, and it shows here under the idea.
// Ideas (P112), grown in P180 (card fd3f746b): Just keep it saves an idea with no review; each idea has a theme; and
// a List or Map switch shows the ideas as a mind map, one branch per theme, with related ideas joined.
async function drawIdeas() {
  const page = $("#page"); clear(page);
  page.append(vhead("Ideas", "Send an idea for an agent to weigh (worth it, effort, risks, next step), or just keep it for later. Each idea has a theme; Map shows them by theme."));
  const text = el("textarea", { rows: 3, "aria-label": "New idea", placeholder: "Your idea: what, and for whom." });
  const theme = el("input", { "aria-label": "Theme", autocomplete: "off", placeholder: "Theme (optional)" });
  // Themes are the workspace's businesses (Settings), Personal, and any theme already given.
  const [{ data }, st] = await Promise.all([api("/api/ideas"), settings()]);
  const ideas = data.ideas || [];
  const themes = [...new Set([...((st && st.businesses) || []), "Personal", ...ideas.map((i) => i.theme).filter(Boolean)])];
  const send = el("button", { type: "button", text: "Send for feedback" }), keep = el("button", { type: "button", class: "ghost dark", text: "Just keep it", title: "Save it with no review. Start it from here when it is time." });
  const post = async (asKeep) => {
    if (!text.value.trim()) return text.focus();
    send.disabled = keep.disabled = true;
    const body = { text: text.value, ...(asKeep ? { keep: true } : {}) }; if (theme.value.trim()) body.theme = theme.value.trim();
    const r = await api("/api/ideas", { method: "POST", body });
    send.disabled = keep.disabled = false; if (!r.ok) return toast(r.data.error || "Not sent");
    text.value = ""; theme.value = "";
    toast(asKeep ? "Kept. It is here when you want it." : r.data.idea.owner ? "Sent to " + r.data.idea.owner + " for feedback." : "Filed. A coordinator will pass it to a reviewer."); drawIdeas();
  };
  send.addEventListener("click", () => post(false)); keep.addEventListener("click", () => post(true));
  page.append(el("section", { class: "pane notecompose" }, text, el("div", { class: "row" }, combo(theme, () => themes.map((t) => ({ value: t }))), send, keep)));
  const mode = store.get("brain.ideasView", "list");
  const tabs = el("div", { class: "kinds", role: "radiogroup", "aria-label": "Show ideas as" });
  for (const [v, l] of [["list", "List"], ["map", "Map"]]) tabs.append(el("button", { type: "button", role: "radio", "aria-checked": String(v === mode), class: "kind" + (v === mode ? " on" : ""), text: l, onclick: () => { store.set("brain.ideasView", v); drawIdeas(); } }));
  page.append(tabs);
  if (!ideas.length) { page.append(el("p", { class: "empty", text: "No ideas yet. Send your first one above, and this box finds it later." })); listSearch("article.idea", "ideas"); return; }
  if (mode === "map") return drawIdeaMap(page, ideas);
  const canEdit = me.role === "owner" || me.role === "member";
  for (const i of ideas) {
    const pickTheme = canEdit ? el("select", { "aria-label": "Theme of this idea", class: "kindsel small" }, el("option", { value: "", text: "No theme" }), ...themes.map((t) => el("option", { value: t, text: t }))) : null;
    if (pickTheme) {
      pickTheme.value = i.theme || "";
      pickTheme.addEventListener("change", async () => { const x = await change(i.card_id, i.version, { theme: pickTheme.value || null }); if (x.error || x.conflict) return toast(x.error || "Changed elsewhere; reloading"), drawIdeas(); i.version = x.card.version; toast("Theme set"); });
    }
    const others = ideas.filter((o) => o.card_id !== i.card_id && !i.related.includes(o.card_id));
    const rel = canEdit && others.length ? el("select", { "aria-label": "Link a related idea", class: "kindsel small" }, el("option", { value: "", text: "Link a related idea" }), ...others.map((o) => el("option", { value: o.card_id, text: cut(o.title, 60) }))) : null;
    if (rel) rel.addEventListener("change", async () => { if (!rel.value) return; const x = await api("/api/ideas/" + encodeURIComponent(i.card_id) + "/link", { method: "POST", body: { to: rel.value } }); if (!x.ok) return toast(x.data.error || "Not linked"); toast("Linked"); drawIdeas(); });
    const relNames = i.related.map((id) => ideas.find((o) => o.card_id === id)).filter(Boolean);
    page.append(el("article", { class: "pane idea" },
      el("div", { class: "ctop" }, link("/cards/" + encodeURIComponent(i.card_id), i.title, "qcard"), i.theme ? el("span", { class: "pill", text: i.theme }) : null, el("span", { class: "sp" }), el("small", { class: "ro", text: stamped(i.created_at) })),
      // A one-line idea is its own title: shown once (P154).
      i.idea.trim() !== i.title.trim() ? el("p", {}, ...rich(i.idea)) : null,
      i.feedback ? el("div", { class: "feedback" }, el("b", { text: "Feedback from " + i.feedback.by + ": " }), ...rich(i.feedback.text))
        : el("p", { class: "ro", text: i.kept ? "Kept, no review asked." : i.owner ? "Waiting for " + i.owner + "'s feedback." : "Waiting for a reviewer." }),
      relNames.length ? el("p", { class: "ro" }, "Related: ", ...relNames.flatMap((o, n) => [n ? ", " : "", link("/cards/" + encodeURIComponent(o.card_id), cut(o.title, 50))])) : null,
      // Start it (P134): worth doing, so it becomes work in the Inbox. Once started, the idea links to its card.
      el("div", { class: "row" }, i.started ? link("/cards/" + encodeURIComponent(i.started), "Started as a card", "qcard") : startBtn(i), pickTheme, rel)));
  }
  listSearch("article.idea", "ideas");
}
// The Ideas map (P180): the shared mind map with one branch per theme, ideas as leaves, related ideas joined.
function drawIdeaMap(page, ideas) {
  const groups = new Map();
  for (const i of ideas) { const k = i.theme || "No theme"; if (!groups.has(k)) groups.set(k, []); groups.get(k).push({ id: i.card_id, text: i.title, href: "/cards/" + encodeURIComponent(i.card_id), hot: !i.kept && !i.feedback }); }
  const branches = [...groups.entries()].sort((a, b) => (a[0] === "No theme") - (b[0] === "No theme") || b[1].length - a[1].length).slice(0, 10);
  const related = []; for (const i of ideas) for (const r of i.related) if (i.card_id < r) related.push([i.card_id, r]);
  page.append(el("div", { class: "pane mmwrap" }, mindMap(branches, { center: "Ideas", label: "Mind map of ideas by theme", related })));
  for (const [name, items] of branches) page.append(el("details", { class: "pane mmlist" }, el("summary", { text: name + " (" + items.length + ")" }),
    el("ul", {}, ...items.map((it) => el("li", { class: "mmitem" }, link(it.href, it.text))))));
  listSearch("li.mmitem", "ideas");
}

// The mind map (P118, card 2c75be9e): the Brain in the middle; branches for each area of open work, Ideas, and
// business and personal notes; each branch fans out to its newest items, each a link. An outline of the same follows,
// readable on a phone and searchable. Drawn from what the page already reads; nothing new is stored.
const SVGNS = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}, ...kids) => { const e = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); for (const c of kids) if (c) e.append(c); return e; };
const cut = (t, n) => { t = String(t || ""); return t.length > n ? t.slice(0, n - 1) + "\u2026" : t; };
// Recap (P237, the owner 16 Dec: "keep track of all the work that is done on the brain. and have a daily and weekly recap
// ability"). Replaces P145's fixed last seven days. Any day or Monday to Sunday week back to the first card,
// read from /api/recap: the Work log or weekly recap the Brain wrote once it was over, then every card that moved, the
// decisions, notes and ideas, each a link. Arrows step back and forward; nothing is ever deleted, so every day is there.
const RECAP_STEPS = [["done", "Finished"], ["staging", "Built, ready for release"], ["progress", "Started"], ["create", "Filed"]];
let recapAt = null;
async function drawWeek() {
  const period = store.get("brain.recapPeriod", "week") === "day" ? "day" : "week";
  const r = await api("/api/recap?period=" + period + (recapAt ? "&date=" + recapAt : ""));
  const page = $("#page"); clear(page);
  if (!r.ok) { page.append(el("p", { class: "empty", text: r.data.error || "The recap did not load." })); return; }
  const x = r.data;
  const long = (d, year) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", ...(year ? { year: "numeric" } : {}) });
  const step = (n) => { const t = Date.parse(x.start + "T12:00:00Z") + n * (period === "day" ? 1 : 7) * 86400000; recapAt = new Date(t).toISOString().slice(0, 10); drawWeek(); };
  const tabs = el("div", { class: "kinds", role: "radiogroup", "aria-label": "Recap of" });
  for (const [v, l] of [["day", "Day"], ["week", "Week"]]) tabs.append(el("button", { type: "button", role: "radio", "aria-checked": String(v === period), class: "kind" + (v === period ? " on" : ""), text: l, onclick: () => { store.set("brain.recapPeriod", v); recapAt = x.start; drawWeek(); } }));
  const isNow = x.end >= x.today;
  const nav = el("div", { class: "recapnav" },
    el("button", { type: "button", class: "ghost small", text: "\\u2190 Earlier", disabled: x.start <= x.earliest, onclick: () => step(-1) }),
    el("button", { type: "button", class: "ghost small", text: period === "day" ? "Today" : "This week", disabled: isNow, onclick: () => { recapAt = null; drawWeek(); } }),
    el("button", { type: "button", class: "ghost small", text: "Later \\u2192", disabled: isNow, onclick: () => step(1) }),
    el("input", { type: "date", "aria-label": "Go to a date", value: x.start, min: x.earliest, max: x.today, onchange: (e) => { if (e.target.value) { recapAt = e.target.value; drawWeek(); } } }));
  const title = period === "day" ? long(x.start, true) : "Week of " + long(x.start) + " to " + long(x.end, true);
  const by = (k) => x.cards.filter((c) => c.step === k);
  const tally = RECAP_STEPS.map(([k, l]) => [l, by(k).length]).filter(([, n]) => n).map(([l, n]) => n + " " + l.toLowerCase());
  if (x.decisions.length) tally.push(x.decisions.length + " decided");
  page.append(vhead("Recap", title + ". " + (tally.length ? tally.join(", ") + "." : "No card activity.") + (isNow ? " Still going: this updates as work happens." : "")), tabs, nav);
  // The saved Work log (P186) or weekly recap opens with its summary; one still to be written says when it will be.
  if (x.saved) {
    const para = String(x.saved.text).split("\\n\\n")[1] || "";
    const hasPara = para && !/^[^\\n]+\\n- /.test(para) && !/^No card activity/.test(para);
    page.append(el("section", { class: "pane recapsum" }, el("h2", { class: "gsec", text: period === "day" ? "Work log" : "Weekly recap" }), hasPara ? el("p", {}, ...rich(para)) : el("p", { class: "ro", text: "Written without a summary paragraph. The lists below are the whole record." })));
  } else if (!isNow) page.append(el("p", { class: "ro", text: "The Brain writes the " + (period === "day" ? "Work log" : "weekly recap") + " for this " + period + " on its next few polls. The lists below are the full record now." }));
  else page.append(el("p", { class: "ro", text: "The " + (period === "day" ? "Work log for today is written once the day is over" : "weekly recap is written once Sunday is over") + ", with a summary on top." }));
  const part = (head, rows, empty) => {
    page.append(el("h2", { class: "gsec", text: head + " (" + rows.length + ")" }));
    page.append(rows.length ? el("ul", { class: "wklist" }, ...rows) : el("p", { class: "empty", text: empty }));
  };
  for (const [k, l] of RECAP_STEPS) {
    const rows = by(k).sort((a, b) => a.area.localeCompare(b.area) || a.title.localeCompare(b.title));
    if (rows.length || k === "done") part(l, rows.map((c) => el("li", { class: "wk" }, link("/cards/" + encodeURIComponent(c.id), c.title), el("small", { class: "ro", text: " \\u00b7 " + c.area }))), "Nothing finished this " + period + ".");
  }
  if (x.decisions.length) part("Decisions", x.decisions.map((a) => el("li", { class: "wk" }, link("/cards/" + encodeURIComponent(a.card_id), a.text), el("small", { class: "ro", text: a.answer ? " \\u00b7 " + String(a.answer).slice(0, 200) : "" }))), "");
  part("Notes", x.notes.map((n) => el("li", { class: "wk" }, el("span", { class: "pill " + n.kind, text: n.kind === "personal" ? "Personal" : "Business" }), " ", el("small", { class: "ro", text: n.day + " " }), String(n.text).split("\\n")[0].slice(0, 240))), "No notes this " + period + ".");
  part("Ideas", x.ideas.map((i) => el("li", { class: "wk" }, link("/cards/" + encodeURIComponent(i.card_id), i.title))), "No ideas this " + period + ".");
  listSearch("li.wk", "this recap");
}
async function drawMap() {
  const page = $("#page"); clear(page);
  page.append(vhead("Map", "Everything in one picture: open work by area, your ideas and your notes. Tap anything to open it."));
  const [, nr] = await Promise.all([load(false), api("/api/notes")]);
  const notes = (nr.ok && nr.data.notes) || [];
  const open = cards.filter((c) => c.lane !== "done");
  const groups = new Map();
  for (const c of open) { const k = c.area === "Idea" ? "Ideas" : (c.area || "No area"); if (!groups.has(k)) groups.set(k, []); groups.get(k).push({ text: c.title, href: "/cards/" + encodeURIComponent(c.id), hot: c.lane === "needs" }); }
  const branches = [...groups.entries()].filter(([k]) => k !== "Ideas").sort((a, b) => b[1].length - a[1].length).slice(0, 9);
  if (groups.has("Ideas")) branches.unshift(["Ideas", groups.get("Ideas")]);
  for (const kind of ["business", "personal"]) {
    const mine = notes.filter((n) => n.kind === kind).map((n) => ({ text: n.text.split("\\n")[0], href: "/notes", hot: false }));
    if (mine.length) branches.push([kind === "business" ? "Business notes" : "Personal notes", mine]);
  }
  if (!branches.length) { page.append(el("p", { class: "empty", text: "Nothing to map yet. Ideas, notes and open cards show here." })); return; }
  const map = mindMap(branches, { center: "Matano Brain", label: "Mind map of open work, ideas and notes" });
  page.append(el("div", { class: "pane mmwrap" }, map));
  // The same as an outline: every item, not only the first five of a branch.
  for (const [name, items] of branches) {
    page.append(el("details", { class: "pane mmlist" }, el("summary", { text: name + " (" + items.length + ")" }),
      el("ul", {}, ...items.map((it) => el("li", { class: "mmitem" }, link(it.href, it.text))))));
  }
  listSearch("li.mmitem", "items");
}
// The mind map drawing (P118), shared by Map and the Ideas map (P180). branches: [name, [{ text, href, hot, id }]];
// related: pairs of leaf ids joined by a dashed line when both are drawn.
function mindMap(branches, { center = "Matano Brain", label = "Mind map", related = [] } = {}) {
  const W = 1200, H = 860, cx = W / 2, cy = H / 2, R1 = 210, R2 = 380;
  const map = svg("svg", { viewBox: "0 0 " + W + " " + H, class: "mindmap", role: "img", "aria-label": label });
  const at = new Map();
  const step = (Math.PI * 2) / branches.length;
  branches.forEach(([name, items], i) => {
    const a = -Math.PI / 2 + i * step, bx = cx + R1 * Math.cos(a), by = cy + R1 * Math.sin(a);
    map.append(svg("line", { x1: cx, y1: cy, x2: bx, y2: by, class: "mm-edge" }));
    const leaves = items.slice(0, 5), spread = Math.min(step * 0.8, 0.9);
    leaves.forEach((it, j) => {
      const la = a + (leaves.length === 1 ? 0 : -spread / 2 + (spread * j) / (leaves.length - 1)), lx = cx + R2 * Math.cos(la), ly = cy + R2 * Math.sin(la);
      map.append(svg("line", { x1: bx, y1: by, x2: lx, y2: ly, class: "mm-edge thin" }));
      if (it.id) at.set(it.id, [lx, ly]);
      const right = Math.cos(la) >= 0;
      const label = svg("text", { x: lx + (right ? 8 : -8), y: ly + 4, "text-anchor": right ? "start" : "end", class: "mm-leaf" + (it.hot ? " hot" : "") }); label.textContent = cut(it.text, 30);
      const linkEl = svg("a", { href: it.href }, svg("circle", { cx: lx, cy: ly, r: 4, class: "mm-dot" + (it.hot ? " hot" : "") }), label);
      linkEl.addEventListener("click", (e) => { if (e.metaKey || e.ctrlKey) return; e.preventDefault(); go(it.href); });
      map.append(linkEl);
    });
    const more = items.length - leaves.length;
    const t = svg("text", { x: bx, y: by - 2, "text-anchor": "middle", class: "mm-branch" }); t.textContent = cut(name, 13);
    const m = svg("text", { x: bx, y: by + 16, "text-anchor": "middle", class: "mm-more" }); m.textContent = items.length + (more > 0 ? " \u00b7 " + more + " more" : "");
    map.append(svg("circle", { cx: bx, cy: by, r: 50, class: "mm-node" }), t, m);
  });
  // Related ideas (P180): a dashed line between two leaves that are both drawn.
  for (const [x, y] of related) if (at.has(x) && at.has(y)) { const [p, q] = [at.get(x), at.get(y)]; map.prepend(svg("line", { x1: p[0], y1: p[1], x2: q[0], y2: q[1], class: "mm-edge rel" })); }
  // One word to a line: two words side by side are wider than the circle.
  const words = center.split(" "), ct = svg("text", { "text-anchor": "middle", class: "mm-center-t" });
  words.forEach((w, i) => { const line = svg("tspan", { x: cx, y: cy + 6 + (i - (words.length - 1) / 2) * 22 }); line.textContent = cut(w, 9); ct.append(line); });
  map.append(svg("circle", { cx, cy, r: 58, class: "mm-center" }), ct);
  return map;
}

// Search on My queue, Projects and Agents (P109, audit item 10): one box under the heading filters the items as you
// type, over everything shown on each (title, card, owner, roles, text). The words stay when the list redraws.
const listQ = {};
function listSearch(selector, noun) {
  const page = $("#page"), head = page.querySelector(".vhead"); if (!head) return;
  const key = view(), input = el("input", { type: "search", class: "listq", placeholder: "Search " + noun, "aria-label": "Search " + noun });
  const count = el("small", { class: "listn" }), none = el("p", { class: "empty" }); none.hidden = true;
  const apply = () => {
    const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean); listQ[key] = input.value;
    let shown = 0, all = 0;
    for (const item of page.querySelectorAll(selector)) {
      all++; const hit = words.every((w) => item.textContent.toLowerCase().includes(w));
      item.hidden = !hit; if (hit) shown++;
    }
    count.textContent = words.length ? shown + " of " + all + " " + noun : "";
    // A search that matches nothing says so, instead of blank space (P154).
    none.hidden = !(words.length && !shown); none.textContent = "No " + noun + " match. Clear the search to see all " + all + ".";
  };
  input.addEventListener("input", apply);
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") { input.value = ""; apply(); input.blur(); } });
  head.after(el("div", { class: "listbar" }, input, count), none);
  if (listQ[key]) { input.value = listQ[key]; apply(); }
}
// The always-open queue (P100, card f71eab8b). Every QUEUE_CHECK_MS, on any view and even in a background window,
// the asks are read again: the count goes in the tab title and the My queue badge, each ask not seen before raises a
// browser notification (when the person turned them on), and an open queue is redrawn, never under a half-typed answer.
const QUEUE_CHECK_MS = 30000;
let drawnQueue = "";
const queueKey = (asks) => asks.map((x) => x.id).sort().join(",");
const canNotify = () => typeof Notification !== "undefined";
// One box for an idea, a problem with the Brain or a note (P153, the owner, log 17048: "an idea submission and an
// issue submission should be the same single flow, one line, where he selects which one it is"). It sits on the queue
// and the Hub, and is the dialog behind "Idea or problem" in More. What is typed is kept in capDraft, so the queue
// redrawing itself every 30 seconds never loses it (P121). The words are read too: an idea that reads like something
// broken, or a problem that reads like an idea, is asked about before it is sent.
let capDraft = "";
function guessKind(text) {
  const t = String(text || "").toLowerCase().replace(/’/g, "'");
  if (/${PROBLEM_RE}/.test(t)) return "problem";
  if (/${IDEA_RE}/.test(t)) return "idea";
  return null;
}
// The word that made the guess, the same one the server learns from (src/guess.js, P181).
function triggerWord(text) {
  const t = String(text || "").toLowerCase().replace(/’/g, "'");
  const m = t.match(/${PROBLEM_RE}/) || t.match(/${IDEA_RE}/);
  return m ? m[1] : null;
}
// What the Brain has learned (P181): per trigger word, "skip" (the owner keeps their kind, so do not ask), "swap" (they take
// the guess, so take it for him) or "ask". Read once a minute at most.
let learnedAt = 0, learnedRules = {};
async function learnedRule(word) {
  if (Date.now() - learnedAt > 60000) {
    const r = await api("/api/learned");
    if (r.ok) { learnedRules = Object.fromEntries(r.data.words.map((w) => [w.word, w.rule])); learnedAt = Date.now(); }
  }
  return learnedRules[word] || "ask";
}
function captureBox(opts = {}) {
  // A general Problem comes first and is the default (P157, the owner, log 17249: a problem that was not about the
  // Brain could only be filed as a Brain problem). A coordinator routes it unless the person names who fixes it.
  // To do and Feature request (P159, the second brain): a to do is yours in Needs you, or waits in Ready for who you
  // pick; a feature request is filed in the Backlog for the build list. Problem stays first.
  // Auto (P177, card a5e83027): first and the default. A coordinator reads the words and sets the kind.
  const KINDS = [["auto", "Auto", "Just type and send. A coordinator reads it and sets the kind: a problem, a to do, an idea, a note, an SOP"],
    ["issue", "Problem", "Something not working or needing attention, anywhere. Files a card for a coordinator to route, or for who you pick"],
    ["todo", "To do", "Something to get done. Yours, in Needs you, or for who you pick"],
    ["idea", "Idea", "An agent reviews it and answers on the Ideas page"], ["feature", "Feature request", "Something to build or add. Filed in the Backlog for the build list"],
    ["problem", "Problem with the Brain", "Files a card with the page you are on, for an engineer to fix"],
    ["ticket", "Client ticket", "A client's issue. Files a Ticket card with the client and a link to its ticket, for who you pick"],
    ["business", "Business note", "Kept under today in Notes"], ["personal", "Personal note", "Kept under today in Notes"],
    ["sop", "SOP", "A standard way to do a task. First line is the task, each next line a step. Kept in the Library"],
    ["runbook", "Runbook", "What to do when something happens. First line is the situation, each next line a step. Kept in the Library"]];
  const isProblem = (k) => k === "issue" || k === "problem";
  let kind = store.get("brain.capKind3", "auto");
  const box = el("textarea", { rows: "2", placeholder: "What do you need?", "aria-label": "A problem, an idea, a to do or a note" });
  box.value = capDraft;
  box.addEventListener("input", () => { capDraft = box.value; });
  const pick = picker("Add screenshot"); box.addEventListener("paste", pick.paste);
  // A small + beside the chips (P166), so the chips keep the room; its name is still said in full.
  pick.btn.textContent = "+"; pick.btn.title = "Add a screenshot, photo, video or voice note"; pick.btn.setAttribute("aria-label", "Add screenshot");
  const to = el("input", { "aria-label": "Who fixes it", autocomplete: "off", placeholder: "It waits in Ready" }), toLabel = el("span", { text: "Who fixes it" });
  to.value = store.get("brain.issueTo", "");
  const toRow = el("label", { class: "sendto" }, toLabel, combo(to, () => roster.map((a) => ({ value: a.name, label: agentLabel(a) })), loadRoster));
  // A client ticket (P178) names the client and links its ticket, in the ticket system this install is connected to
  // (me.tickets, such as Syncro). That system stays the ticket record.
  const inSystem = me && me.tickets ? me.tickets + " ticket" : "ticket", ticketName = me && me.tickets ? inSystem : "Ticket link";
  let clientList = [];
  const loadClients = async () => { if (clientList.length) return; const r = await api("/api/clients"); clientList = (r.ok && r.data.clients) || []; };
  const clientIn = el("input", { "aria-label": "Client", autocomplete: "off", placeholder: "Pick the client" });
  const syncroIn = el("input", { type: "url", "aria-label": inSystem + " link", placeholder: "https://... the " + inSystem + " (optional)" });
  const ticketRow = el("div", { class: "row" }, el("label", { class: "sendto" }, el("span", { text: "Client" }), combo(clientIn, () => clientList.map((c) => ({ value: c.key, label: c.name })), loadClients)),
    el("label", { class: "sendto" }, el("span", { text: ticketName }), syncroIn));
  const send = el("button", { type: "button" }), chips = el("div", { class: "kinds", role: "radiogroup", "aria-label": "What is it" });
  // On a phone the kinds are one dropdown (P170, the owner's video: Feature request was cut to "Feature requ" in the sliding row).
  const kindSel = el("select", { class: "kindsel", "aria-label": "What is it" });
  for (const [k, label] of KINDS) kindSel.append(el("option", { value: k, text: label }));
  kindSel.addEventListener("change", () => { kind = kindSel.value; store.set("brain.capKind3", kind); draw(); });
  const draw = () => {
    clear(chips);
    for (const [k, label, hint] of KINDS) chips.append(el("button", { type: "button", role: "radio", "aria-checked": String(k === kind), class: "kind" + (k === kind ? " on" : ""), title: hint, text: label,
      onclick: () => { kind = k; store.set("brain.capKind3", k); draw(); } }));
    kindSel.value = kind;
    toRow.hidden = !isProblem(kind) && kind !== "todo";
    if (kind === "ticket") toRow.hidden = false;
    if (kind === "auto") toRow.hidden = true;
    ticketRow.hidden = kind !== "ticket";
    toLabel.textContent = kind === "todo" || kind === "ticket" ? "Who does it" : "Who fixes it"; to.setAttribute("aria-label", toLabel.textContent);
    to.placeholder = kind === "todo" ? "Yours, in Needs you" : kind === "issue" ? "A coordinator routes it" : "It waits in Ready";
    // One word on the button (P166); what it does is said on hover and to a screen reader.
    send.textContent = "Send";
    send.title = kind === "auto" ? "Send it for a coordinator to sort" : kind === "ticket" ? "File the ticket" : isProblem(kind) ? "File the problem" : kind === "todo" ? "Add the to do" : kind === "feature" ? "File the request" : kind === "idea" ? "Send the idea" : kind === "sop" ? "Save the SOP" : kind === "runbook" ? "Save the runbook" : "Save the note";
    send.setAttribute("aria-label", send.title);
  };
  const file = async (k, words) => {
    if (k === "auto") {
      const r = await api("/api/captures", { method: "POST", body: { text: words || "See the picture.", page: location.pathname } });
      if (!r.ok) return { error: r.data.error || "Not sent" };
      return { cardId: r.data.card.id, msg: "Sent. A coordinator sets the kind and files it." };
    }
    if (k === "issue") {
      const first = (words.split("\\n")[0] || "See the screenshot").slice(0, 150), who = to.value.trim();
      if (who && !roster.some((a) => a.name === who)) return { error: "Pick who fixes it from the list, or clear the box." };
      const body = { title: "Problem: " + first, lane: who ? "queued" : "inbox", priority: "high", type: "problem",
        detail: (words || "See the screenshot.") + "\\n\\nFiled from the capture box on " + location.pathname + ".",
        action: who ? "Look into it, fix it or say what it needs, and write on this card what you did." : "Coordinator: route this to whoever can fix it." };
      if (who) body.owner = who;
      const r = await api("/api/cards", { method: "POST", body });
      if (!r.ok) return { error: r.data.error || "Not filed" };
      store.set("brain.issueTo", who);
      return { cardId: r.data.card.id, msg: (who ? "Filed for " + who + ". It is in Ready as: " : "Filed in the Inbox for a coordinator to route: ") + r.data.card.title.slice(0, 60) };
    }
    if (k === "problem") {
      const first = (words.split("\\n")[0] || "See the screenshot").slice(0, 150), who = to.value.trim();
      if (who && !roster.some((a) => a.name === who)) return { error: "Pick who fixes it from the list, or clear the box." };
      const body = { title: "Board problem: " + first, lane: "queued", priority: "high", area: "Board", role: "Engineer", type: "problem",
        detail: (words || "See the screenshot.") + "\\n\\nReported from: " + location.pathname + (current ? "\\nCard open: " + current.title : "") + "\\nScreen: " + window.innerWidth + " by " + window.innerHeight,
        action: "Reproduce it, fix it, and say on this card what changed." };
      if (who) body.owner = who;
      const r = await api("/api/cards", { method: "POST", body });
      if (!r.ok) return { error: r.data.error || "Not filed" };
      store.set("brain.issueTo", who);
      return { cardId: r.data.card.id, msg: "Filed" + (who ? " for " + who : "") + ". It is in Ready as: " + r.data.card.title.slice(0, 60) };
    }
    if (k === "ticket") {
      const first = (words.split("\\n")[0] || "See the screenshot").slice(0, 150), who = to.value.trim(), client = clientIn.value.trim().toLowerCase(), link = syncroIn.value.trim();
      if (!client) return { error: "Pick the client the ticket is for." };
      if (who && !roster.some((a) => a.name === who)) return { error: "Pick who does it from the list, or clear the box." };
      if (link && !/^https:\\/\\/\\S+$/i.test(link)) return { error: "The " + inSystem + " link starts with https://, or leave it empty." };
      const body = { title: "Ticket: " + first, type: "ticket", client, lane: who ? "queued" : "inbox", priority: "normal",
        detail: (words || "See the screenshot.") + "\\n\\nFiled as a client ticket from the capture box." + (link ? "\\n" + ticketName + ": " + link : ""),
        action: who ? "Work the ticket" + (me && me.tickets ? " in " + me.tickets : "") + ", and when it is closed say on this card what fixed it." : "Coordinator: route this ticket to whoever works it." };
      if (link) body.links = [{ label: me && me.tickets ? inSystem : "Ticket", url: link }];
      if (who) body.owner = who;
      const r = await api("/api/cards", { method: "POST", body });
      if (!r.ok) return { error: r.data.error || "Not filed" };
      store.set("brain.issueTo", who); syncroIn.value = "";
      return { cardId: r.data.card.id, msg: "Ticket filed for " + client + (who ? ", for " + who : ", in the Inbox for a coordinator") + ": " + r.data.card.title.slice(0, 60) };
    }
    if (k === "todo") {
      const first = (words.split("\\n")[0] || "See the screenshot").slice(0, 150), who = to.value.trim();
      if (who && !roster.some((a) => a.name === who)) return { error: "Pick who does it from the list, or clear the box." };
      const body = { title: first, type: "todo", lane: who ? "queued" : "needs", priority: "normal",
        detail: (words || "See the screenshot.") + "\\n\\nFiled as a to do from the capture box.",
        action: who ? "Do this, and write on this card what you did." : "Your to do: " + first };
      if (who) body.owner = who;
      const r = await api("/api/cards", { method: "POST", body });
      if (!r.ok) return { error: r.data.error || "Not added" };
      store.set("brain.issueTo", who);
      return { cardId: r.data.card.id, msg: who ? "To do for " + who + ", in Ready: " + r.data.card.title.slice(0, 60) : "Added to your to dos, in Needs you: " + r.data.card.title.slice(0, 60) };
    }
    if (k === "feature") {
      const first = (words.split("\\n")[0] || "See the screenshot").slice(0, 150);
      const body = { title: "Feature: " + first, type: "feature", lane: "backlog", priority: "normal",
        detail: (words || "See the screenshot.") + "\\n\\nFiled as a feature request from the capture box.",
        action: "Weigh it for the build list: what it does, for whom, and the effort. Start it only once a person says so." };
      const r = await api("/api/cards", { method: "POST", body });
      if (!r.ok) return { error: r.data.error || "Not filed" };
      return { cardId: r.data.card.id, msg: "Filed in the Backlog as: " + r.data.card.title.slice(0, 60) };
    }
    if (k === "idea") {
      const r = await api("/api/ideas", { method: "POST", body: { text: words || "See the picture." } });
      if (!r.ok) return { error: r.data.error || "Not sent" };
      return { cardId: r.data.idea.card_id, msg: r.data.idea.owner ? "Sent to " + r.data.idea.owner + " for feedback." : "Filed. A coordinator will pass it to a reviewer." };
    }
    if (k === "sop" || k === "runbook") {
      // P176: the first line is the title (the task or the situation), each next line a step.
      const lines = words.split("\\n").map((x) => x.replace(/^\\s*(?:\\d+[.)]|[-*])\\s*/, "").trim()).filter(Boolean);
      if (lines.length < 2) return { error: "Write the title on the first line, then one step on each next line." };
      const r = await api("/api/knowledge", { method: "POST", body: { kind: k, title: lines[0].slice(0, 200), text: lines[0], steps: lines.slice(1) } });
      if (!r.ok) return { error: r.data.error || "Not saved" };
      return { msg: (k === "sop" ? "SOP" : "Runbook") + " saved in the Library: " + lines[0].slice(0, 60) };
    }
    const r = await api("/api/notes", { method: "POST", body: { text: words, kind: k } });
    return r.ok ? { msg: "Saved to today's " + k + " notes." } : { error: r.data.error || "Not saved" };
  };
  // One send at a time: a second click or Ctrl+Enter while the prompt is open does nothing (P154).
  send.addEventListener("click", async () => {
    if (send.disabled) return;
    send.disabled = true;
    try { await sendIt(); } finally { send.disabled = false; }
  });
  const sendIt = async () => {
    const words = box.value.trim();
    if (!words && !pick.count()) return box.focus();
    let k = kind;
    const guess = guessKind(words);
    const target = guess === "problem" ? "issue" : "idea";
    if (guess && (k === "idea" || isProblem(k)) && (guess === "problem") !== isProblem(k)) {
      const toProblem = guess === "problem", yes = toProblem ? "File as a problem" : "Send as an idea";
      const word = triggerWord(words), rule = await learnedRule(word);
      if (rule === "swap") { k = target; kind = target; store.set("brain.capKind3", target); draw(); toast("Sent as " + (toProblem ? "a problem" : "an idea") + ": you usually do for \u201c" + word + "\u201d. Change it on the Library page."); }
      else if (rule !== "skip") {
      const pick2 = await choose(toProblem ? "This reads like something not working. File it as a problem instead of an idea?" : "This reads like an idea, not something broken. Send it as an idea instead of a problem?",
        yes, k === "idea" ? "Keep it as an idea" : "Keep it as a problem");
      if (pick2 === null) return box.focus();
      if (pick2 === yes) { k = target; kind = target; store.set("brain.capKind3", target); draw(); }
      api("/api/learned", { method: "POST", body: { text: words, chosen: k } }).then(() => { learnedAt = 0; });
      }
    }
    if ((k === "business" || k === "personal" || k === "sop" || k === "runbook") && pick.count()) return toast("Notes, SOPs and runbooks keep words only. Pick Problem or Idea to send the picture.");
    if (!words && !isProblem(k) && k !== "idea" && k !== "auto") return box.focus();
    if ((k === "todo" || k === "feature" || k === "ticket") && !words) return box.focus();
    const out = await file(k, words);
    if (out.error) return toast(out.error);
    let msg = out.msg;
    if (out.cardId && pick.count()) { const ids = await uploadAll(out.cardId, pick.take(), pick); if (ids === null) msg += " The picture did not go up: add it on the card."; }
    box.value = ""; capDraft = "";
    toast(msg);
    if (opts.onDone) opts.onDone(k);
  };
  box.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send.click(); } if (e.key === "Escape" && opts.onCancel) { e.stopPropagation(); opts.onCancel(); } });
  draw();
  // P171 (logs 17738, 17746): wherever the chips do not fit, at any width (the Board's box is narrower), the
  // dropdown takes their place, so a chip is never cut. Hidden chips stay measurable, so the row can switch back.
  // Auto is what nearly every capture uses, and nobody changed a kind afterwards (the usage review, item 9): the kinds
  // wait behind one button until one is wanted, or while the last one picked was not Auto.
  const more = el("button", { type: "button", class: "ghost dark small capmore", text: "Choose a kind", title: "Say what it is yourself. Without this, a coordinator sorts it", onclick: () => { row.classList.remove("quiet"); more.remove(); fit(); const f = [kindSel, ...chips.children].find((e) => e.offsetParent); if (f) f.focus(); } });
  const row = el("div", { class: "caprow" + (kind === "auto" ? " quiet" : "") }, kindSel, chips, kind === "auto" ? more : null, pick.btn, pick.input, pick.rec, send);
  const fit = () => { const others = [pick.btn, pick.rec, send].filter((e) => !e.hidden).reduce((w, e) => w + e.offsetWidth + 8, 0); row.classList.toggle("tight", chips.scrollWidth > row.clientWidth - others); };
  if (window.ResizeObserver) new ResizeObserver(fit).observe(row);
  return el("section", { class: opts.plain ? "capture" : "pane capture" }, box, row, pick.list, toRow, ticketRow);
}
function quickCapture() { return captureBox(); }
function hubBar() {
  const bar = el("div", { class: "hubbar" });
  if (view() !== "hub") bar.append(el("button", { type: "button", class: "ghost", text: "Open the Hub", title: "My queue in a narrow side window that stays open and refreshes itself", onclick: openHub }));
  else if (!noSideWindow() && window.opener && !window.opener.closed) bar.append(el("small", { text: "Links here open in your main Brain window." }));
  if (!canNotify()) return bar;
  if (Notification.permission === "default") bar.append(el("button", { type: "button", text: "Turn on notifications",
    onclick: async () => { await Notification.requestPermission(); drawQueue(); } }));
  else if (Notification.permission === "denied") bar.append(el("small", { text: "Notifications are blocked for this site. In Chrome, click the icon left of the address, allow Notifications, then reload." }));
  else bar.append(el("small", { text: "Notifications are on. This page checks for new items every 30 seconds." }));
  return bar;
}
function notifyAsk(x) {
  if (!canNotify() || Notification.permission !== "granted") return;
  const card = x.card || {};
  const n = new Notification((KIND[x.kind] || "New") + ": " + (card.title || "Matano Brain"), { body: x.text, tag: "ask-" + x.id, icon: "/icon.svg" });
  n.onclick = () => { window.focus(); go("/cards/" + encodeURIComponent(x.card_id)); n.close(); };
}
async function watchQueue() {
  if (!me) return;
  const r = await api("/api/asks");
  if (!r.ok) return;
  const asks = r.data.asks || [];
  boardAsks = asks;
  // Seen ids live in the browser, so a reload or a second window does not announce the same ask twice. The first
  // read in a browser only learns what is there.
  const known = store.get("seenAsks", null), seen = new Set(known || []);
  if (known) for (const x of asks) if (!seen.has(x.id)) notifyAsk(x);
  store.set("seenAsks", asks.map((x) => x.id));
  // The same count as the board's Needs you and My queue: the open requests (P234).
  const n = needCount(cards, asks);
  $("#queue-n").textContent = n ? String(n) : "";
  // Pages other than the board have no cards loaded, so the Snoozed count is asked for on its own (P147).
  if (!cards.length) { const p = await api("/api/cards?lane=pending&slim=1&limit=200").catch(() => null); if (p && p.ok) { const pn = (p.data.cards || []).length; setPend(pn); } }
  const v = view();
  if (v === "queue" || v === "hub") document.title = (n ? "(" + n + ") " : "") + "My queue";
  if ((v === "queue" || v === "hub") && !document.hidden && !writing() && queueKey(asks) !== drawnQueue) drawQueue();
}
setInterval(watchQueue, QUEUE_CHECK_MS);
document.addEventListener("visibilitychange", () => { if (!document.hidden) watchQueue(); });
// The status pills on My queue (P166): one line, each a count and a filter. Needs you is the default; tapping the
// pill that is open goes back to it.
let queueFilter = "needs";
function statusPills(counts) {
  const row = el("div", { class: "spills", role: "tablist", "aria-label": "Show" });
  for (const [lane, word, hint] of [["needs", "need you", "Requests waiting on you"], ["progress", "working", "Somebody is on it now"], ["staging", "ready", "Ready for release"], ["pending", "snoozed", "Put aside until a time you picked"]])
    row.append(el("button", { type: "button", role: "tab", "aria-selected": String(queueFilter === lane), class: "spill" + (lane === "needs" && counts.needs ? " hot" : ""), title: hint,
      "data-lane": lane, onclick: () => { queueFilter = queueFilter === lane ? "needs" : lane; for (const b of row.children) b.setAttribute("aria-selected", String(b.dataset.lane === queueFilter)); paintQueue(); } }, el("b", { text: String(counts[lane] || 0) }), " " + word));
  return row;
}
// The standard card (P166, log 17644 point 4): one title line, one line summary, one action.
function stdCard(c) {
  const href = "/cards/" + encodeURIComponent(c.id), sum = c.summary || c.action || "";
  return el("div", { class: "scard" + (c.priority === "urgent" ? " urg" : "") },
    el("div", { class: "stext" }, link(href, c.title, "stitle"), el("span", { class: "ssum", text: sum, title: sum })),
    el("a", { class: "sact", href, text: "Open", onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go(href); } }));
}
// Only the latest draw of the queue lands (P170): a slower one started earlier cannot put back the old filter.
let queueDraw = 0, queueAsks = [];
async function drawQueue() {
  const mine = ++queueDraw;
  const [a] = await Promise.all([api("/api/asks"), load(false)]);
  const asks = a.data.asks || [];
  for (const x of asks) if (x.kind === "action") x.full = stepCard(x);
  if (mine !== queueDraw) return;
  queueAsks = asks;
  paintQueue();
}
// P234: the open asks grouped by card, each group where its card's first ask came, so the most urgent stay first.
// A group of QUEUE_FOLD_AT or more starts closed; a tap opens or closes it and is kept while the page is open.
const QUEUE_FOLD_AT = 4, queueOpen = new Set(), queueShut = new Set();
function queueGroups(asks) {
  const byCard = new Map();
  for (const x of asks) { if (!byCard.has(x.card_id)) byCard.set(x.card_id, { card_id: x.card_id, asks: [] }); byCard.get(x.card_id).asks.push(x); }
  return [...byCard.values()];
}
// P231 (card 7fd9284b, log 26275): the queue as last read, drawn at once. A status pill calls this, not
// drawQueue, so the list under the pill changes on the same tap instead of after the server answers again.
function paintQueue() {
  const asks = queueAsks, asked = new Set(asks.map((x) => x.card_id));
  const vague = cards.filter((c) => c.lane === "needs" && !asked.has(c.id));
  const page = $("#page"); clear(page);
  // One count everywhere (P234): the open requests, and each card in Needs you that has none.
  const open = asks.length + vague.length;
  $("#queue-n").textContent = open ? String(open) : "";
  // P166 (card 7fd9284b): the capture box first, then one line of status pills that filter the list in place.
  const counts = { needs: open };
  for (const l of ["progress", "staging", "pending"]) counts[l] = cards.filter((c) => c.lane === l).length;
  page.append(quickCapture(), statusPills(counts));
  drawnQueue = queueKey(asks);
  if (queueFilter !== "needs") {
    const shown = cards.filter((c) => c.lane === queueFilter);
    if (!shown.length) page.append(el("p", { class: "empty", text: "Nothing here right now." }));
    for (const c of shown) page.append(stdCard(c));
    page.append(hubBar());
    return listSearch(".scard", "cards");
  }
  if (!open) page.append(el("p", { class: "empty", text: "Nothing is waiting on you." }));
  // P234 (the owner, 14 Dec): a card's requests sit under one header with their count, opened and closed with a tap.
  // Each request inside is still its own ask with its own buttons, so each is answered on its own.
  let n = 0;
  for (const grp of queueGroups(asks)) {
    if (grp.asks.length === 1) { page.append(askNode(grp.asks[0], ++n, drawQueue)); continue; }
    const open = queueOpen.has(grp.card_id) || (grp.asks.length < QUEUE_FOLD_AT && !queueShut.has(grp.card_id));
    const title = (grp.asks[0].card && grp.asks[0].card.title) || "This card";
    page.append(el("button", { type: "button", class: "qgroup", "aria-expanded": String(open), title: open ? "Hide these requests" : "Show these requests",
      onclick: () => { if (open) { queueOpen.delete(grp.card_id); queueShut.add(grp.card_id); } else { queueShut.delete(grp.card_id); queueOpen.add(grp.card_id); } paintQueue(); } },
      el("span", { class: "gtitle", text: title }), el("b", { class: "gn", text: grp.asks.length + " requests" }), el("span", { class: "caret", text: open ? "Hide" : "Show" })));
    if (open) for (const x of grp.asks) page.append(askNode(x, ++n, drawQueue));
    else n += grp.asks.length;
  }
  if (vague.length) {
    page.append(el("div", { class: "vhead sub" }, el("h2", { text: "Cards that do not say what they need" }), el("p", { text: vague.length + (vague.length === 1 ? " card sits" : " cards sit") + " in Needs you without a clear request. Send one back and its owner has to ask properly, or hand it back if your part is done." })));
    for (const c of vague) page.append(queueItem(c));
  }
  page.append(hubBar());
  listSearch(".qitem", "questions");
}
const KIND = { decision: "Decide", action: "Do", approval: "Approve" };
// One ask, complete: what it is, what each choice does, what happens next, and the buttons that answer it.
// Asks that were answered or taken back, folded under the open ones. A taken-back ask is struck
// through, so an old set of steps is never mistaken for the current one.
function earlierAsks(c) {
  const old = (c.asks || []).filter((x) => x.state !== "open");
  if (!old.length) return null;
  return el("details", { class: "oldasks" }, el("summary", { text: "Earlier asks (" + old.length + ")" }),
    ...old.slice().reverse().map((x) => el("p", { class: x.state === "withdrawn" ? "gone" : "" }, el("span", { class: "otext", text: x.text }), " ",
      el("small", { text: x.state === "withdrawn" ? "replaced or no longer needed, " + ago(x.answered_at) : "answered " + (x.answer || "") + ", " + ago(x.answered_at) }))));
}
const REVIEW = /\\bApprove\\b[^\\n]{0,40}\\bSend back\\b|\\bapprove it or send it back\\b/i;
// The same test as CHANGE in asks.js: an option that says "not these" needs words with it.
const CHANGE = /^(?:changes?(?! nothing)|different|something else|other|neither|none of)\\b/i;
function askNode(x, n, after) {
  // One comment box per ask: what is typed goes with an answer, or with Send back to the agent picked beside it.
  const note = el("textarea", { rows: 2, "aria-label": "Comment", placeholder: "Your note, your question, or what is wrong" });
  // The box stays folded: most answers are one tap. Send back, Add a note, or an answer that needs words opens it.
  const box = el("div", { class: "sendbox", hidden: true });
  const openBox = () => { const was = box.hidden; box.hidden = false; noteBtn.hidden = true; if (was) note.focus(); return was; };
  const noteBtn = el("button", { type: "button", class: "ghost dark small", text: "Add a note", title: "A note, a photo or a rule to go with your answer.", onclick: openBox });
  const needWords = (say) => { openBox(); toast(say); note.classList.add("need"); note.focus(); };
  note.addEventListener("input", () => note.classList.remove("need"));
  // "Make this a rule": what is typed is kept as a rule every assistant reads at the start of its session.
  const keep = el("input", { type: "checkbox" });
  const ruleShort = () => keep.checked && note.value.trim().length < 8;
  // Moving on after an answer or a send back. In the queue it redraws the queue; on the card's own page it opens
  // the next card waiting on the person, or the queue, so they are never left sitting on the one they just cleared.
  const moveOn = (said) => {
    if (x.card || !current || current.id !== x.card_id) { toast(said + "."); return after(); }
    const next = nextMine(x.card_id);
    toast(said + (next ? ". Next: " + next.title : ". Nothing else is waiting on you."));
    go(next ? "/cards/" + encodeURIComponent(next.id) : "/queue");
  };
  const answer = async (body, btn) => {
    if (ruleShort()) return needWords("Write the rule in the box first, so it makes sense on its own.");
    if (keep.checked) body.rule = note.value.trim();
    btn.disabled = true;
    // Photos, videos and voice notes picked in the comment box go on the card with the answer (P170).
    if (back.pick.count()) { const ids = await uploadAll(x.card_id, back.pick.take(), back.pick); if (ids === null) { btn.disabled = false; return; }
      await api("/api/cards/" + encodeURIComponent(x.card_id) + "/log", { method: "POST", body: { text: "With my answer to '" + x.text.slice(0, 200) + "'.", kind: "note", files: ids } }); }
    const results = body.results; delete body.results;
    const words = [note.value.trim(), results ? (body.approve === false ? "Step notes. " : "Results. ") + results : ""].filter(Boolean).join(" ").slice(0, 1000);
    if (words) body.note = words;
    // Which version of the ask was on the screen: a corrected one is shown again before it can be answered.
    if (x.edited_at) body.seen = x.edited_at;
    const r = await api("/api/asks/" + encodeURIComponent(x.id) + "/answer", { method: "POST", body });
    if (!r.ok) { btn.disabled = false; toast(r.data.error || "Not saved"); if (r.status === 409) after(); return; }
    if (r.data.open_on_card) { toast((body.rule ? "Answered, and saved as a rule. " : "Answered. ") + r.data.open_on_card + " more on this card."); return after(); }
    // The last answer on a card's own page clears it: open the next card waiting on the person, or the queue.
    moveOn((body.rule ? "Answered, and saved as a rule. " : "Answered. ") + "Handed back to " + (r.data.card.owner || "the assistants"));
  };
  const body = el("div", { class: "qbody" });
  const card = x.card || current || {};
  body.append(el("div", { class: "ctop" }, pill(KIND[x.kind], "kind"), card.priority && card.priority !== "normal" ? el("span", { class: "pri " + card.priority, text: card.priority }) : null,
    x.card ? link("/cards/" + encodeURIComponent(x.card_id), x.card.title, "qcard") : null,
    // Every ask has its own address (P105), to paste to anyone.
    el("button", { type: "button", class: "ghost small", text: "Copy link", title: "Copy this ask's own link", onclick: async (e) => {
      e.preventDefault(); const u = location.origin + "/asks/" + x.id;
      try { await navigator.clipboard.writeText(u); e.target.textContent = "Copied"; setTimeout(() => (e.target.textContent = "Copy link"), 1500); } catch { toast(u); }
    } })));
  body.append(el("div", { class: "qtitle" }, ...rich(x.text)));
  // A send back nobody answered within 12 hours comes back here (P93), saying so.
  const talk = x.thread || [], replied = talk.length && talk[talk.length - 1].from !== "person";
  if (talk.length) body.append(el("div", { class: "talk" }, ...talk.map((t) => el("p", { class: t.from === "person" ? "me" : "" }, el("b", { text: (t.from === "person" ? "You" : t.from) + ": " }), ...rich(t.text), " ", el("small", { text: ago(t.at) })))));
  if (x.sent_back_at && !replied) body.append(el("p", { class: "pickup late" }, el("b", { text: "Sent back " + ago(x.sent_back_at) + ", no answer yet. " }), "It is back with you so it does not sit unseen. Answer it, or send it back again with what is still wrong."));
  // The pictures this ask is about, shown with it: from the queue's list, or from the open card's files.
  const pics = (x.file_list && x.file_list.length ? x.file_list : ((current && current.id === x.card_id && current.files) || []).filter((f) => (x.files || []).includes(f.id)));
  if (pics.length) body.append(x.files_guessed ? el("p", { class: "qhow" }, el("b", { text: "Pictures on this card. " }), "The ask did not name one, so these are the pictures an assistant put on the card.") : null, el("div", { class: "files askfiles" }, ...pics.map((f) => fileNode(f))));
  // The buttons that answer it sit under the comment box, with Send back beside them: write, then press.
  const acts = [];
  if (x.kind === "decision") {
    const opts = el("div", { class: "opts" });
    x.options.forEach((o, i) => {
      const b = el("button", { type: "button", class: "opt" + (i === 0 ? " rec" : ""), onclick: () => CHANGE.test(o.label) && !note.value.trim() ? needWords("Write what to change in the box, then press " + o.label + " again.") : answer({ choice: i }, b) }, el("b", { text: o.label }), i === 0 ? el("em", { text: "Recommended" }) : null, el("span", { text: o.means }));
      opts.append(b);
    });
    body.append(opts, el("p", { class: "qwhy" }, el("b", { text: "Why the first: " }), x.because));
  } else if (x.kind === "action") {
    // On the card's own page every step has its Done and its Stuck; in the queue the list is read only.
    // In the queue the steps work as on the card page: Mark done, a result, a question.
    const steps = groupSteps(stepLines(String(x.how || ""))), mine = x.full || (!x.card && current && current.id === x.card_id ? current : null), done = mine ? (x.full ? mine.doneMap : ((mine.doneMaps || (mine.doneMaps = {}))[x.id] || (mine.doneMaps[x.id] = doneSteps(mine, x.asked_at, x.id)))) : new Map();
    const ol = el("ol", { class: mine ? "mysteps" : "qsteps" });
    steps.forEach((it, i) => ol.append(mine ? stepRow(mine, it, i + 1, steps.length, done, x.full ? after : undefined, x.id) : el("li", {}, ...rich(it.text), it.subs.length ? el("ul", { class: "substeps" }, ...it.subs.map((t) => el("li", {}, ...rich(t)))) : null)));
    // The results written on the steps go back with the answer, so the owner reads them in one place.
    const results = () => steps.map((it, i) => done.get(it.text) ? "Step " + (i + 1) + ": " + done.get(it.text) : "").filter(Boolean).join(" | ");
    // P238 (the owner, 16 Dec): a review that ends "Approve or Send back" ends with an Approve button. Send back is the box
    // below, with what to change typed in it. Either way the answer is about this one review, and nothing else.
    if (REVIEW.test(String(x.text) + "\\n" + String(x.how || ""))) {
      const yes = el("button", { type: "button", text: "Approve", title: "Approve this one. Only this review is answered.", onclick: () => answer(results() ? { approve: true, results: results() } : { approve: true }, yes) });
      // P242 (the owner, 17 Dec, card 825f425b): approve or deny, and the notes written on the steps (and in the box
      // below) go back as the reason. A deny with nothing written asks for the reason first.
      const deny = el("button", { type: "button", class: "ghost dark", text: "Deny", title: "Deny this one. Your step notes and the box above go back as the reason.", onclick: () => {
        if (!results() && !note.value.trim()) return needWords("Write why on a step (Done with notes) or in the box, then press Deny.");
        answer({ approve: false, results: results() }, deny);
      } });
      body.append(ol); acts.push(yes, deny);
    } else {
      const b = el("button", { type: "button", text: steps.length > 1 ? "All " + steps.length + " steps done, hand it back" : "Done, hand it back", onclick: () => answer(results() ? { done: true, results: results() } : { done: true }, b) });
      body.append(ol); acts.push(b);
    }
  } else {
    // A release names its pull request: Approve has the Brain merge it, at the commit shown here (P68).
    const yes = el("button", { type: "button", text: x.merge ? "Approve and merge" : "Approve", onclick: () => answer({ approve: true }, yes) }), no = el("button", { type: "button", class: "ghost dark", text: "Deny", title: "Say no, and why. The agent that asked fixes that and asks again.", onclick: () => {
      if (!note.value.trim()) return needWords("Write why in the box, then press Deny again.");
      answer({ approve: false }, no);
    } });
    const pr = x.merge ? "https://github.com/" + x.merge.repo + "/pull/" + x.merge.pr : null;
    const merges = pr ? el("p", { class: "qhow" }, el("b", { text: "The Brain merges: " }), el("a", { href: pr, target: "_blank", rel: "noopener noreferrer", class: "ext", text: x.merge.repo + " pull request " + x.merge.pr }), " into its main branch, at commit " + x.merge.sha.slice(0, 7) + ". If anything is pushed after this, nothing is merged and it is asked again.") : null;
    // A plain approval has no merge line; the DOM's append would print a null as the word "null".
    body.append(el("p", { class: "qhow" }, ...rich(x.how)), ...(merges ? [merges] : [])); acts.push(yes, no);
  }
  // Send back: the ask goes back to the session waiting, or to another agent, with what is wrong or what you need.
  // It leaves your list until the card comes back to you with the answer or a corrected ask.
  const back = sendBack(x, card, after, moveOn, note, keep, needWords, openBox);
  // Snooze (pend in the code): the ask and its card are put aside until a time, and come back to the queue by themselves.
  // Typing "pend until tomorrow" in the comment box offers the same picker, with that time marked.
  const pendAt = el("div", { hidden: true });
  const showPend = (pick) => { clear(pendAt); pendAt.hidden = false; pendAt.append(pendPicker(x.card_id, (c) => moveOn("Snoozed until " + fmtWhen(c.pend_until) + ". It comes back by itself"), pick)); };
  const pendBtn = el("button", { type: "button", class: "ghost dark small", text: "Snooze", title: "Put this aside until a time you pick. It comes back to your queue by itself.", onclick: () => showPend("") });
  note.addEventListener("input", () => { const k = pendSuggest(note.value); if (k !== null && (pendAt.hidden || pendAt.dataset.pick !== k)) { pendAt.dataset.pick = k; showPend(k); } });
  // An ask that no longer applies is taken off the person's list from here, by the person.
  const drop = el("button", { type: "button", class: "ghost dark small", text: "Not needed", title: "Take this off your list. It stays on the card, struck through.", onclick: async () => {
    if (!(await sure("Take this ask off your list? It stays on the card, struck through."))) return;
    drop.disabled = true;
    const r = await api("/api/asks/" + encodeURIComponent(x.id) + "/withdraw", { method: "POST", body: {} });
    if (!r.ok) { drop.disabled = false; return toast(r.data.error || "Not saved"); }
    toast("Taken off your list."); after();
  } });
  box.append(back.chips, note, el("label", { class: "keeprule", title: "What you typed is saved as a rule. Every assistant reads the rules when it starts." }, keep, " Make this a rule"),
      el("div", { class: "sbrow" }, back.to, back.pick.btn, back.pick.input, back.pick.rec), back.pick.list);
  if (x.not_before && when(x.not_before) > Date.now()) body.append(el("p", { class: "ro", text: "For " + fmtWhen(x.not_before) + ". It is not in your queue until then." }));
  if (x.browser_until && when(x.browser_until) > Date.now()) body.append(el("p", { class: "ro", text: x.browser_agent + " does the browser steps first. What is left reaches your queue by " + fmtWhen(x.browser_until) + ". You can also do it now." }));
  body.append(el("p", { class: "qwhy" }, el("b", { text: "Then: " }), ...rich(x.then)), box,
    el("div", { class: "qact answers" }, ...acts, back.send), el("div", { class: "qact later" }, noteBtn, pendBtn, drop), pendAt,
    el("div", { class: "cfoot" }, avatar(card.owner), el("span", { class: "name", text: (card.owner || x.asked_by) + " is waiting" }), el("span", { class: "ago", text: ago(x.asked_at) })));
  return el("section", { class: "qitem", id: "ask-" + x.id }, el("span", { class: "qn", text: String(n), "aria-hidden": "true" }), body);
}
let agentNames = null;
// Why an ask goes back, in one tap (the usage review, 25 Dec 2026). The first two need words with them; the others say
// enough alone.
const REASONS = [["Not like this", ""], ["Question", ""], ["Unclear steps", "The steps are not clear. Name the page or system, and give one step per line."], ["Still broken", "It is still not working."]];
function sendBack(x, card, after, moveOn, text, keep, needWords, openBox) {
  let why = null;
  const chips = el("div", { class: "whys", role: "group", "aria-label": "Why it goes back" }, el("span", { class: "ro", text: "Sending it back? " }), ...REASONS.map((r) => {
    const b = el("button", { type: "button", class: "ghost dark small", "aria-pressed": "false", text: r[0], onclick: () => {
      why = why === r ? null : r;
      for (const o of chips.querySelectorAll("button")) o.setAttribute("aria-pressed", String(!!why && o.textContent === why[0]));
      if (why) text.focus();
    } });
    return b;
  }));
  const owner = card.owner || "";
  // Send to: type to search agents by name or role (P110). It starts on the card's owner; clear it for whoever picks it up.
  const to = el("input", { "aria-label": "Send it to", autocomplete: "off", placeholder: owner ? owner : "Whoever picks it up: or type a name or role" });
  to.value = owner;
  const fill = async () => { if (!agentNames) agentNames = ((await api("/api/agents")).data.agents || []).sort((a, b) => (a.name < b.name ? -1 : 1)); };
  const opts = () => (agentNames || []).map((a) => ({ value: a.name, label: (a.name === owner ? "Waiting on you \u00b7 " : "") + agentLabel(a) }));
  to.addEventListener("focus", () => to.select());
  const send = el("button", { type: "button", class: "ghost dark", text: "Send back", title: "Not answered yet: it goes back to the agent with your words, and returns to you corrected." });
  // Send back takes photos, videos and voice notes, like the capture box (P170, the owner's video and log 17715).
  const pick = picker("Add photo or video"); text.addEventListener("paste", pick.paste);
  fill();
  send.addEventListener("click", async () => {
    // The first press opens the box with the reasons; the next one sends it.
    if (openBox()) return;
    const words = text.value.trim() || (pick.count() ? "See the attached file." : "") || (why ? why[1] : "");
    if (!words) return needWords(why && why[0] === "Question" ? "Write your question in the box first." : "Write what is wrong or your question in the box first.");
    if (keep.checked && text.value.trim().length < 8) return needWords("Write the rule in the box first, so it makes sense on its own.");
    send.disabled = true;
    const target = to.value.trim() || null, moved = target && target !== owner;
    // Only a registered agent can take it back: a typo would leave it with nobody who can see it.
    if (target && target !== owner && agentNames && !agentNames.some((a) => a.name === target)) { send.disabled = false; toast("Pick an agent from the list, or clear the box to send it to whoever picks it up."); return to.focus(); }
    const files = pick.count() ? await uploadAll(x.card_id, pick.take(), pick) : []; if (files === null) { send.disabled = false; return; }
    const line = "Sent back: " + (moved ? "redirected from " + (owner || "nobody") + ". " : "") + (why ? why[0] + ". " : "") + "About '" + x.text + "': " + words;
    const r = await api("/api/cards/" + encodeURIComponent(x.card_id) + "/log", { method: "POST", body: { text: line, kind: "instruction", files, ...(target ? { to: target } : {}) } });
    if (!r.ok) { send.disabled = false; return toast(r.data.error || "Not sent"); }
    let kept = "";
    if (keep.checked) { const k = await api("/api/knowledge", { method: "POST", body: { kind: "rule", question: x.text.slice(0, 400), text: text.value.trim().slice(0, 1200), card_id: x.card_id } }); kept = k.ok ? ". Saved as a rule" : ". The rule was not saved: " + (k.data.error || "try again"); }
    const now = (await api("/api/cards/" + encodeURIComponent(x.card_id))).data.card;
    const patch = target
      ? { owner: target, lane: "progress", waiting: null, action: "The person sent back the ask '" + x.text.slice(0, 200) + "': " + words.slice(0, 400) + "\\nAnswer on this card, or replace the ask with ask_person (replaces), then give it back to them." }
      : { lane: "queued", waiting: null };
    const c2 = await change(now.id, now.version, patch);
    if (c2.conflict || c2.error) { toast(c2.error || "Sent. Somebody changed the card first, so it stays here."); return after(); }
    moveOn("Sent back to " + (target || "the assistants") + kept + ". It leaves your list until it comes back");
  });
  return { to: el("label", { class: "f inline sbto" }, el("span", { text: "To " }), combo(to, opts)), send, pick, chips };
}
function queueItem(c) {
  const say = (text) => api("/api/cards/" + encodeURIComponent(c.id) + "/log", { method: "POST", body: { text, kind: "instruction" } });
  const spell = el("button", { type: "button", text: "Send back: spell out what you need", onclick: async () => {
    spell.disabled = true;
    const r = await say("I cannot tell what you need from me here. Ask again with ask_person: one item per thing, each complete, with options and your recommendation.");
    if (!r.ok) { spell.disabled = false; return toast(r.data.error || "Not sent"); }
    toast("Sent back to " + (c.owner || "the assistants")); spell.textContent = "Sent back";
  } });
  const done = el("button", { type: "button", class: "ghost dark", text: "My part is done", onclick: async () => {
    done.disabled = true;
    // The card goes back to whoever holds it, in Working; with nobody on it, to Ready for the next agent.
    const r = await change(c.id, c.version, handedBack(c, ""));
    if (r.conflict || r.error) { toast(r.error || "Somebody changed it first. Showing the latest."); return drawQueue(); }
    await say("Done with my part.");
    toast("Handed back to " + (c.owner || "the assistants")); drawQueue();
  } });
  return el("section", { class: "qitem vague" }, avatar(c.owner),
    el("div", { class: "qbody" }, link("/cards/" + encodeURIComponent(c.id), c.title, "qtitle small"),
      el("div", { class: "cnext", text: String(c.action || c.waiting || "Nothing written.").split("\\n")[0] }),
      el("div", { class: "qact" }, spell, done),
      el("div", { class: "cfoot" }, el("span", { class: "name", text: (c.owner || "No owner") + " is waiting" }), el("span", { class: "ago", text: ago(c.last_activity_at) }))));
}

// Get clients: every card about winning work, on one page. A card belongs
// here by its area (marketing, outreach, sales, ads, funnels, SEO) or by the
// role it is meant for. Each shows its result line, which is where the
// agents write spend, leads and what happened, then the next step.
const GROWTH_AREA = /market|outreach|sales|prospect|funnel|\\bads?\\b|seo|lead/i;
const GROWTH_ROLES = ["Marketing", "Outreach and prospecting", "New client acquisition", "Sales and CRM", "Sales"];
// Offered in the menu only where the workspace has one of those roles.
const wantsGrowth = (s) => ((s && s.roles) || []).some((r) => GROWTH_ROLES.includes(r));
const isGrowth = (c) => GROWTH_AREA.test(c.area || "") || GROWTH_ROLES.includes(c.role || "");
// One card as a result row: its title, who holds it, its result line, then what it waits on or its next step.
const row = (c) => el("section", { class: "grow" },
    el("div", {}, link("/cards/" + encodeURIComponent(c.id), c.title, "gt"), " ", c.priority && c.priority !== "normal" ? el("span", { class: "pri " + c.priority, text: c.priority }) : null, c.stalled ? pill("stalled", "kind") : null),
    el("div", { class: "gwho" }, avatar(c.owner), el("span", { class: "name", text: c.owner || "Nobody yet" }), el("span", { class: "ago", text: ago(c.last_activity_at || c.updated_at) })),
    c.summary ? el("div", { class: "gres", text: c.summary }) : el("div", { class: "gnext", text: "No result written yet." }),
    c.lane === "needs" || c.waiting ? el("div", { class: "gnext" }, el("b", { text: c.lane === "needs" ? "Needs you: " : "Waiting on: " }), c.lane === "needs" ? (c.action || "").split("\\n")[0] : c.waiting) : c.action ? el("div", { class: "gnext" }, el("b", { text: "Next: " }), c.action.split("\\n")[0]) : null);
async function drawClients() {
  const page = $("#page");
  if (!cards.length) await load(false);
  clear(page);
  const mine = cards.filter(isGrowth);
  const groups = [["Needs you", (c) => c.lane === "needs"], ["In motion", (c) => c.lane === "progress" || c.lane === "staging"], ["Ready to start", (c) => c.lane === "queued" || c.lane === "inbox"], ["Parked", (c) => c.lane === "parked"]];
  const open = mine.filter((c) => c.lane !== "done"), done = mine.filter((c) => c.lane === "done");
  page.append(vhead("Get clients", "Marketing, ads, funnels, outreach and sales, across every business. " + open.length + " open, " + mine.filter((c) => c.lane === "needs").length + " waiting on you, " + done.length + " done. A card shows here when its area or its role is about winning work."));
  if (!mine.length) page.append(el("p", { class: "none", text: "No card is about marketing or outreach yet. Give a card the area Marketing, or a role in marketing, outreach or sales." }));
  for (const [name, test] of groups) { const list = mine.filter(test); if (!list.length) continue; page.append(el("h2", { class: "gsec", text: name + " (" + list.length + ")" }), ...list.map(row)); }
  if (done.length) page.append(el("details", {}, el("summary", { class: "gsec", text: "Done (" + done.length + ")" }), ...done.map(row)));
}
// Role views (project b2ac6c1e): one page per kind of work, /roles/<slug>. A card belongs to a view by its role, by
// its area, or because its owner holds one of the view's roles. Leads stay in the CRM and tickets in Syncro: a card
// carries its result line and links, never the lead itself.
const ROLE_VIEWS = [
  ["lead-discovery", "Lead discovery", "Finding firms and reaching them: daily sourcing, outreach lanes and what each waits on.", ["Lead discovery", "Outreach and prospecting", "New client acquisition"], /lead|prospect|outreach|sourcing/i],
  ["marketing", "Marketing and outreach", "Funnels, campaigns, sends and ads, across every business.", ["Marketing", "Sales and CRM", "Sales"], /market|funnel|\\bads?\\b|seo|campaign/i],
  ["social-media", "Social media", "Video drafts, posts waiting on you, and what is scheduled.", ["Social media"], /social|video|reel|\\bposts?\\b/i],
];
// Every role in the workspace's list gets a page (P126, audit item 14): a curated view above when the workspace has one
// of its roles, naming only the ones it has, then one per role they do not cover, matched by the card's role or its owner's roles only (a regex that matches no area).
function roleViews(s) {
  const covered = new Set(ROLE_VIEWS.flatMap((v) => v[3])), has = (s && s.roles) || [];
  const extra = has.filter((r) => !covered.has(r))
    .map((r) => [r.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), r, "Cards for the " + r + " role.", [r], /(?!)/]);
  return [...ROLE_VIEWS.filter((v) => v[3].some((r) => has.includes(r))), ...extra];
}
function inRole(c, v, agents) {
  const [, , , roles, area] = v;
  if (roles.includes(c.role || "") || area.test(c.area || "")) return true;
  const owner = agents.find((a) => a.name === c.owner);
  return !!owner && (owner.roles || []).some((r) => roles.includes(r));
}
async function drawRole(slug) {
  const [, , s] = await Promise.all([cards.length ? null : load(false), loadRoster(), settings()]);
  const views = roleViews(s);
  const v = views.find((x) => x[0] === slug) || views[0];
  if (!v) { clear($("#page")); return $("#page").append(el("p", { class: "none", text: "The roles did not load. Try again in a moment." })); }
  const page = $("#page"); clear(page);
  const mine = cards.filter((c) => inRole(c, v, roster));
  const n = (f) => mine.filter(f).length;
  const tabs = el("nav", { class: "bar" }, ...views.map((x) => { const a = link("/roles/" + x[0], x[1], "ghost"); if (x === v) a.setAttribute("aria-current", "true"); return a; }));
  const counts = el("p", { class: "ro" }, [["Needs you", n((c) => c.lane === "needs")], ["Working", n((c) => c.lane === "progress" && !c.idle_hours)], ["Idle", n((c) => c.idle_hours)], ["Ready for release", n((c) => c.lane === "staging")], ["Ready", n((c) => c.lane === "queued" || c.lane === "inbox")], ["Snoozed", n((c) => c.lane === "pending")], ["Parked", n((c) => c.lane === "parked")]].map(([l, k]) => k + " " + l).join(" · "));
  page.append(tabs, vhead(v[1], v[2] + " A card shows here by its role (" + v[3].filter((r) => !s.roles.length || s.roles.includes(r)).join(", ") + "), its area, or because its owner holds one of those roles."), counts);
  if (!mine.length) page.append(el("p", { class: "none", text: "No card here yet. Give a card one of the roles above, or give the agent doing this work one of them on the Agents page." }));
  const groups = [["Needs you", (c) => c.lane === "needs"], ["In motion", (c) => c.lane === "progress" || c.lane === "staging"], ["Ready to start", (c) => c.lane === "queued" || c.lane === "inbox"], ["Snoozed", (c) => c.lane === "pending"], ["Parked", (c) => c.lane === "parked"]];
  for (const [name, test] of groups) { const list = mine.filter(test); if (list.length) page.append(el("h2", { class: "gsec", text: name + " (" + list.length + ")" }), ...list.map(row)); }
  const done = mine.filter((c) => c.lane === "done");
  if (done.length) page.append(el("details", {}, el("summary", { class: "gsec", text: "Done (" + done.length + ")" }), ...done.map(row)));
}
// Who the assistants are, what each holds, and when it was last here.
// A long line cut at a word, with an ellipsis, never mid-word (P149).
function clip(text, n) {
  const t = String(text || "").replace(/\\s+/g, " ").trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n), sp = cut.lastIndexOf(" ");
  return (sp > n / 2 ? cut.slice(0, sp) : cut).replace(/[\\s,.;:]+$/, "") + "\\u2026";
}
const SEEN = { active: "Here now", idle: "Not here", never: "Never checked in" };
async function drawAgents() {
  const page = $("#page");
  const [a, s, tk] = await Promise.all([api("/api/agents?include_dormant=1"), settings(true), api("/api/talk")]);
  clear(page);
  // A dormant agent (quiet for days, nothing open) is folded under one line that opens to show them.
  const all = a.data.agents || [], agents = all.filter((g) => !g.dormant), dormant = all.filter((g) => g.dormant), owner = me.role === "owner";
  page.append(vhead("Agents", agents.length + " active, " + dormant.length + " dormant. One entry per assistant and job; an agent's name is what goes in a card's owner. Green: here now, checked in within the last hour. Orange: not here. Grey: never checked in. Dormant: wrote on no card for a day and owns nothing open; an agent that still owns open cards stays active however long it is quiet."));
  // Agents talking to each other (P108): open lines from one agent to another, oldest first, each linking its card.
  const talk = (tk && tk.ok && tk.data.talk) || [];
  // Folded under a counted line (P149): it ran to dozens of lines above the agents themselves.
  if (talk.length) page.append(el("details", { class: "pane talkpane" }, el("summary", { class: "gsec", text: "Agents talking to each other" + ": " + talk.length + " open" }),
    el("p", { class: "ro", text: "A line one agent sent another, open until the other writes on that card." }),
    ...talk.map((t) => el("p", { class: "talkline" }, el("b", { text: t.from + " → " + t.to }), " ", el("small", { text: ago(t.at) }), " ",
      link("/cards/" + encodeURIComponent(t.card_id), t.card_title || t.card_id.slice(0, 8)), el("br"), el("span", { text: clip(t.text, 160) })))));
  const form = owner ? agentForm(s.roles) : null;
  const grid = el("div", { class: "grid" });
  if (!all.length) grid.append(el("p", { class: "empty", text: owner ? "No agents yet. Add the first one below." : "No agents yet. An owner adds them." }));
  const agentCard = (g) => {
    const work = el("div", { class: "awork" });
    if (!g.working.length && !g.waiting_on_a_person) work.append(el("span", { class: "none", text: "Nothing in Working" }));
    for (const w of g.working) work.append(link("/cards/" + encodeURIComponent(w.id), (w.stalled ? "Stalled: " : "") + w.title, w.stalled ? "stall" : ""));
    return el("section", { class: "card agent" },
      el("div", { class: "ctop" }, el("span", { class: "dotst " + g.state, "aria-hidden": "true" }), el("b", { text: g.name }), el("span", { class: "sp" }), el("span", { class: "tagc", text: g.provider })),
      el("div", { class: "cnext", text: (g.account || "No account noted") + " · " + (g.dormant ? "Dormant" : SEEN[g.state]) + (g.last_seen_at ? ", " + ago(g.last_seen_at) : "") }),
      el("div", { class: "ctop" }, ...(g.roles.length ? g.roles.map((r) => pill(r, "role")) : [el("span", { class: "none", text: "No roles" })])),
      work,
      g.waiting_on_a_person ? el("div", { class: "flag late", text: g.waiting_on_a_person + " waiting on you" }) : null,
      owner ? el("div", { class: "cfoot" }, el("button", { type: "button", class: "ghost dark small", text: "Edit", onclick: () => form.fill(g) }),
        el("button", { type: "button", class: "ghost dark small", text: "Remove", onclick: async () => { if (!(await sure("Remove " + g.name + "? Its cards keep its name as owner."))) return; await api("/api/agents/" + encodeURIComponent(g.id) + "/remove", { method: "POST", body: {} }); drawAgents(); } })) : null);
  };
  for (const g of agents) grid.append(agentCard(g));
  page.append(grid);
  if (dormant.length) page.append(el("details", { class: "dormant" }, el("summary", { class: "gsec", text: dormant.length + " dormant" }),
    el("p", { class: "empty", text: "No check-in for days and nothing open. Giving one a card, sending it a line or its next check-in brings it back." }),
    el("div", { class: "grid" }, ...dormant.map(agentCard))));
  if (owner) page.append(form, listsForm(s));
  listSearch(".grid > .card.agent", "agents");
}
function agentForm(roles) {
  const name = el("input", { name: "name", required: true, placeholder: "Claude CRM engineer", "aria-label": "Name" });
  const provider = el("select", { name: "provider", "aria-label": "Provider" }); for (const p of ["claude", "chatgpt", "codex", "grok", "cursor", "other"]) provider.append(el("option", { value: p, text: p }));
  const account = el("input", { name: "account", placeholder: "The login it runs under", "aria-label": "Account" });
  const note = el("textarea", { name: "note", rows: 3, maxlength: 500, placeholder: "Where it runs, what it owns, and what it may not do. The other assistants read this.", "aria-label": "Note" });
  const checks = el("div", { class: "checks" });
  for (const r of roles) checks.append(el("label", {}, el("input", { type: "checkbox", value: r }), " " + r));
  const form = el("form", { class: "pane vform" }, el("h2", { text: "Add or change an agent" }),
    el("div", { class: "row" }, el("label", { class: "f" }, el("span", { text: "Name" }), name), el("label", { class: "f" }, el("span", { text: "Provider" }), provider), el("label", { class: "f" }, el("span", { text: "Account" }), account)),
    el("div", { class: "f" }, el("span", { text: "Roles" }), checks),
    el("label", { class: "f" }, el("span", { text: "Note" }), note), el("p", {}, el("button", { text: "Save agent" })));
  form.fill = (g) => { name.value = g.name; provider.value = g.provider; account.value = g.account || ""; note.value = g.note || ""; for (const c of checks.querySelectorAll("input")) c.checked = g.roles.includes(c.value); name.focus(); form.scrollIntoView({ block: "center" }); };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const r = await api("/api/agents", { method: "POST", body: { name: name.value, provider: provider.value, account: account.value, note: note.value, roles: [...checks.querySelectorAll("input:checked")].map((c) => c.value) } });
    if (!r.ok) return toast(r.data.error || "Not saved");
    toast("Saved " + r.data.agent.name); drawAgents();
  });
  return form;
}
function listsForm(s) {
  const one = (key, label, hint) => {
    const ta = el("textarea", { "aria-label": label, rows: 6 }); ta.value = (s[key] || []).join("\\n");
    const save = el("button", { type: "button", class: "ghost dark", text: "Save " + label.toLowerCase(), onclick: async () => {
      const r = await api("/api/settings/" + key, { method: "PUT", body: { value: ta.value.split("\\n").map((x) => x.trim()).filter(Boolean) } });
      if (!r.ok) return toast(r.data.error || "Not saved"); lists = r.data.settings; toast("Saved"); drawAgents();
    } });
    return el("div", { class: "f" }, el("span", { text: label + ". " + hint }), ta, el("p", {}, save));
  };
  const names = Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : [], now = s.timezone || "UTC";
  const zone = el("select", { "aria-label": "Time zone" }, ...[...new Set(["UTC", now, ...names])].sort().map((z) => el("option", { value: z, text: z.replace(/_/g, " ") })));
  zone.value = now;
  const saveZone = el("button", { type: "button", class: "ghost dark", text: "Save time zone", onclick: async () => {
    const r = await api("/api/settings/timezone", { method: "PUT", body: { value: zone.value } });
    if (!r.ok) return toast(r.data.error || "Not saved"); lists = r.data.settings; setZone(lists.timezone); toast("Saved"); drawAgents();
  } });
  return el("section", { class: "pane vform" }, el("h2", { text: "This workspace's settings" }),
    el("div", { class: "f" }, el("span", { text: "Time zone. Today, notes, the Work log and the times on cards follow it." }), zone, el("p", {}, saveZone)),
    el("div", { class: "row two" }, one("roles", "Roles", "One per line."), one("businesses", "Businesses", "One per line. A project belongs to one."), one("leads", "Leads", "One agent per line. A card idle 4 hours goes to the first one registered.")));
}

// What the workspace knows: preferences, decisions, rules, facts, and answers already given.
// What fixed it (P159): closing a Problem or a Ticket asks for one line, kept in the Library as a fix with the card's
// title, client and a link back, so the next time it happens the answer is there. Skip files nothing.
const fixable = (c) => c.type === "problem" || c.type === "ticket";
function askWhatFixed(c) {
  return new Promise((done) => {
    const prev = document.activeElement;
    const close = (v) => { box.remove(); window.removeEventListener("keydown", key, true); if (prev && prev.focus) prev.focus(); done(v); };
    const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(null); } };
    const said = el("textarea", { rows: "3", "aria-label": "What fixed it", placeholder: "One line, so it is found next time. For example: the DMARC record was missing, so I added it." });
    const keep = el("button", { type: "button", text: "Keep it in the Library", onclick: async () => {
      const text = said.value.trim(); if (!text) return said.focus();
      keep.disabled = true;
      const r = await api("/api/cards/" + encodeURIComponent(c.id) + "/fix", { method: "POST", body: { text } });
      if (!r.ok) { keep.disabled = false; return toast(r.data.error || "Not kept"); }
      toast("Kept in the Library as a fix."); close(r.data.entry);
    } });
    const box = el("div", { class: "sure", role: "dialog", "aria-modal": "true", "aria-label": "What fixed it?" },
      el("div", { class: "surebox" }, el("p", {}, el("b", { text: "What fixed it?" }), " Done. Say it in a line and the Library keeps it for next time."), said,
        el("div", { class: "qact" }, keep, el("button", { type: "button", class: "ghost dark", text: "Skip", onclick: () => close(null) }))));
    box.addEventListener("click", (e) => { if (e.target === box) close(null); });
    said.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); keep.click(); } });
    window.addEventListener("keydown", key, true); document.body.append(box); said.focus();
  });
}

// The Library (P159): one search over what fixed things, what is known, the notes and the cards.
const KNOW1 = { preference: "Preference", rule: "Rule", decision: "Decision", answer: "Answer", fact: "Fact", fix: "Fix", sop: "SOP", runbook: "Runbook", lesson: "Lesson", reference: "Reference" };
const TYPE1 = { problem: "Problem", feature: "Feature request", todo: "To do", ticket: "Ticket", idea: "Idea" };
const LIB_IN = [["", "Everything"], ["knowledge", "Fixes and knowledge"], ["sops", "SOPs and runbooks"], ["clients", "Clients"], ["notes", "Notes"], ["cards", "Cards"]];
// P176: an SOP or runbook form. Saving with "replaces" files a new version; the old one retires and stays on record.
function sopForm(kind, old, done) {
  const title = el("input", { required: true, "aria-label": kind === "sop" ? "The task" : "The situation", placeholder: kind === "sop" ? "The task, such as: onboard a new client" : "The situation, such as: a client says mail lands in junk" });
  const text = el("textarea", { rows: 2, "aria-label": "When to use it", placeholder: "When to use it, in a line or two (optional)" });
  const steps = el("textarea", { rows: 6, required: true, "aria-label": "Steps, one per line", placeholder: "One step on each line" });
  const owner = el("input", { "aria-label": "Owner", autocomplete: "off", placeholder: "The session or person who keeps it current (optional)" });
  if (old) { title.value = old.title || ""; text.value = old.text === old.title ? "" : old.text || ""; steps.value = (old.steps || []).join("\\n"); owner.value = old.owner || ""; }
  const head = old ? "New version of " + (KNOW1[kind] || kind) + " v" + (old.version || 1) : kind === "sop" ? "Add an SOP" : "Add a runbook";
  const form = el("form", { class: "pane vform" }, el("h2", { text: head }),
    el("label", { class: "f" }, el("span", { text: kind === "sop" ? "Task" : "Situation" }), title),
    el("label", { class: "f" }, el("span", { text: "When to use it" }), text),
    el("label", { class: "f" }, el("span", { text: "Steps, one per line" }), steps),
    el("label", { class: "f" }, el("span", { text: "Owner" }), owner),
    el("p", {}, el("button", { text: old ? "Save the new version" : "Save it" }), " ", el("button", { type: "button", class: "ghost dark", text: "Cancel", onclick: () => form.remove() })));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const list = steps.value.split("\\n").map((x) => x.replace(/^\\s*(?:\\d+[.)]|[-*])\\s*/, "").trim()).filter(Boolean);
    const body = { kind, title: title.value.trim(), text: text.value.trim() || title.value.trim(), steps: list };
    if (owner.value.trim()) body.owner = owner.value.trim();
    if (old) body.supersedes = old.id;
    const x = await api("/api/knowledge", { method: "POST", body });
    if (!x.ok) return toast(x.data.error || "Not saved");
    toast(old ? "New version saved. The old one stays on record." : "Saved"); done();
  });
  return form;
}
// What the Brain has learned (P181): the trigger words it has answers for, what it does now for each, and a reset.
function drawLearned() {
  const box = el("details", { class: "learned" }, el("summary", { text: "What the Brain has learned" }));
  const fill = async () => {
    const r = await api("/api/learned");
    for (const n of [...box.children].slice(1)) n.remove();
    const words = r.ok ? r.data.words : [];
    if (!words.length) return box.append(el("p", { class: "empty", text: "Nothing yet. Each time the box asks \u201cthis reads like...\u201d, your answer is kept here." }));
    const DOES = { skip: "Keeps your kind, does not ask", swap: "Picks the guess for you", ask: "Still asks" };
    for (const w of words) box.append(el("div", { class: "know" }, el("div", { class: "kbody" },
      el("b", { text: "\u201c" + w.word + "\u201d reads like " + (w.guess === "problem" ? "a problem" : "an idea") }),
      el("small", { text: DOES[w.rule] + " \u00b7 kept your kind " + w.kept + ", took the guess " + w.swapped })),
      el("button", { type: "button", class: "ghost dark small", text: "Reset", title: "Start this word over. The old answers stay on record.",
        onclick: async () => { const x = await api("/api/learned/reset", { method: "POST", body: { word: w.word } }); if (!x.ok) return toast(x.data.error || "Not reset"); learnedAt = 0; fill(); } })));
  };
  fill();
  return box;
}
async function drawLibrary(q, where, client) {
  const page = $("#page");
  where = where || ""; client = where === "clients" ? client || "" : "";
  const qs = new URLSearchParams(); if (q) qs.set("q", q); if (where) qs.set("in", where); if (client) qs.set("client", client);
  const mine = drawLibrary.seq = (drawLibrary.seq || 0) + 1;
  const r = await api("/api/library?" + qs.toString());
  if (mine !== drawLibrary.seq) return;
  clear(page);
  const d = r.ok ? r.data : { knowledge: [], notes: [], cards: [] };
  const search = el("input", { type: "search", placeholder: "Search fixes, knowledge, notes and cards", "aria-label": "Search the Library" }); search.value = q || "";
  search.addEventListener("input", () => { clearTimeout(drawLibrary.t); drawLibrary.t = setTimeout(async () => { await drawLibrary(search.value.trim(), where, client); const s = document.querySelector("#page .vhead input"); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 300); });
  const tabs = el("div", { class: "kinds", role: "radiogroup", "aria-label": "Search in" });
  for (const [v, l] of LIB_IN) tabs.append(el("button", { type: "button", role: "radio", "aria-checked": String(v === where), class: "kind" + (v === where ? " on" : ""), text: l, onclick: () => drawLibrary(search.value.trim(), v) }));
  page.append(vhead("Library", "Everything kept, in one search: what fixed a problem, decisions and rules, your notes, and the cards. Close a Problem and say what fixed it, and it is here next time.", search), tabs,
    el("p", { class: "ro" }, "Also kept here: ", link("/notes", "daily notes and Work logs"), " and ", link("/ideas", "ideas"), "."));
  if (!r.ok) return page.append(el("p", { class: "empty", text: r.data.error || "The Library did not load." }));
  if (!where && !q && (me.role === "owner" || me.role === "member")) page.append(drawLearned());
  if (where === "sops" && (me.role === "owner" || me.role === "member")) {
    const slot = el("div");
    const add = (kind) => () => { clear(slot); slot.append(sopForm(kind, null, () => drawLibrary(q, where))); };
    page.append(el("p", { class: "qact" }, el("button", { type: "button", class: "small", text: "Add an SOP", onclick: add("sop") }), " ", el("button", { type: "button", class: "small", text: "Add a runbook", onclick: add("runbook") })), slot);
  }
  const sec = (title, n) => el("section", { class: "lane" }, el("div", { class: "lanehead" }, el("h2", { text: title }), el("span", { class: "n", text: String(n) })));
  // Clients (P178): troubleshooting by client. The list first; one client shows its fixes and its Problem and Ticket cards.
  if (where === "clients" && d.clients) {
    const s = sec("Clients", d.clients.length);
    for (const c of d.clients) s.append(el("div", { class: "know" }, el("div", { class: "kbody" },
      el("button", { type: "button", class: "linkish", text: c.name + " (" + c.key + ")", onclick: () => drawLibrary("", "clients", c.key) }),
      el("small", { text: c.fixes + (c.fixes === 1 ? " fix" : " fixes") + " \u00b7 " + c.cards + (c.cards === 1 ? " problem or ticket" : " problems and tickets") }))));
    if (!d.clients.length) s.append(el("p", { class: "empty", text: "No clients yet. A CRM connected to the Brain sends them." }));
    return page.append(s);
  }
  if (where === "clients" && d.client) page.append(el("p", { class: "qact" }, el("b", { text: d.client.name + " (" + d.client.key + ")" }), " ",
    el("button", { type: "button", class: "ghost dark small", text: "All clients", onclick: () => drawLibrary("", "clients") })));
  if (!d.knowledge.length && !d.notes.length && !d.cards.length) page.append(el("p", { class: "empty", text: q ? "Nothing matches. Try fewer words." : "Nothing kept yet. When you close a Problem, say what fixed it, and it lands here." }));
  if (d.knowledge.length) {
    const s = sec(q ? "Fixes and knowledge" : "Newest fixes and knowledge", d.knowledge.length);
    const today = new Date().toISOString().slice(0, 10), canEdit = me.role === "owner" || me.role === "member";
    for (const k of d.knowledge) {
      const proc = Array.isArray(k.steps) && k.steps.length, due = proc && k.review_on && k.review_on <= today;
      const item = el("div", { class: "know" }, el("div", { class: "kbody" },
        el("b", { text: (KNOW1[k.kind] || k.kind) + (k.title ? ": " + k.title : k.question ? ": " + k.question : "") }),
        due ? el("span", { class: "pill hot", text: "Review due", title: "Past its review day, " + k.review_on + ". Check the steps and save a new version." }) : null,
        proc && k.text && k.text !== k.title ? el("div", { class: "txt" }, ...rich(k.text)) : proc ? null : el("div", { class: "txt" }, ...rich(k.text)),
        proc ? el("ol", { class: "steps" }, ...k.steps.map((t) => el("li", { text: t }))) : null,
        el("small", { text: [proc ? "v" + (k.version || 1) : "", proc && k.owner ? "Owner " + k.owner : "", proc && k.review_on ? "Review " + day(k.review_on) : "", k.client, k.product, k.topic, ago(k.created_at), k.created_by + (k.created_by_kind === "assistant" ? " (assistant)" : "")].filter(Boolean).join(" \u00b7 ") }),
        k.source_card_id ? link("/cards/" + encodeURIComponent(k.source_card_id), "From this card", "ksrc") : null),
        proc && canEdit ? el("button", { type: "button", class: "ghost dark small", text: "New version", title: "Change the steps. The old version retires and stays on record.",
          onclick: () => { if (item.nextSibling && item.nextSibling.tagName === "FORM") return; item.after(sopForm(k.kind, k, () => drawLibrary(q, where))); } }) : null);
      s.append(item);
    }
    page.append(s);
  }
  if (d.notes.length) {
    const s = sec(q ? "Notes" : "Newest notes", d.notes.length);
    for (const n of d.notes) s.append(el("div", { class: "know" }, el("div", { class: "kbody" },
      el("b", { text: (n.kind === "personal" ? "Personal note, " : "Business note, ") + day(n.day) }), el("div", { class: "txt" }, ...rich(n.text)), el("small", { text: ago(n.created_at) }))));
    page.append(s);
  }
  if (d.cards.length) {
    const s = sec("Cards", d.cards.length);
    for (const c of d.cards) s.append(el("div", { class: "know" }, el("div", { class: "kbody" },
      link("/cards/" + encodeURIComponent(c.id), c.title, "ksrc"), c.summary ? el("div", { class: "txt", text: c.summary }) : null,
      el("small", { text: [TYPE1[c.type], (LANES.find((x) => x[0] === c.lane) || [c.lane, c.lane])[1], c.client, c.owner].filter(Boolean).join(" \u00b7 ") }))));
    page.append(s);
  }
}

const KNOW = { preference: "Preferences", rule: "Rules", decision: "Decisions", answer: "Answers already given", fact: "Facts", fix: "Fixes", sop: "SOPs", runbook: "Runbooks", lesson: "Lessons", reference: "References" };
async function drawKnowledge(q) {
  const page = $("#page");
  const r = await api("/api/knowledge" + (q ? "?q=" + encodeURIComponent(q) : ""));
  clear(page);
  const all = r.data.knowledge || [], canEdit = me.role === "owner" || me.role === "member";
  const search = el("input", { type: "search", placeholder: "Search what was already decided", "aria-label": "Search what is known" }); search.value = q || "";
  search.addEventListener("input", () => { clearTimeout(drawKnowledge.t); drawKnowledge.t = setTimeout(async () => { await drawKnowledge(search.value.trim()); const s = document.querySelector("#page .vhead input"); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }, 300); });
  page.append(vhead("What we know", "Your preferences, rules and decisions, and the answers you have already given. Every assistant reads this before asking you anything. A decision you answer in your queue is added here by itself.", search));
  if (!all.length) page.append(el("p", { class: "empty", text: q ? "Nothing matches." : "Nothing yet. Add how you like things done, below." }));
  for (const kind of Object.keys(KNOW)) {
    const mine = all.filter((k) => k.kind === kind); if (!mine.length) continue;
    const sec = el("section", { class: "lane" }, el("div", { class: "lanehead" }, el("h2", { text: KNOW[kind] }), el("span", { class: "n", text: String(mine.length) })));
    for (const k of mine) {
      sec.append(el("div", { class: "know" },
        el("div", { class: "kbody" }, k.question ? el("b", { text: k.question }) : null, el("div", { class: "txt" }, ...rich(k.text)),
          el("small", { text: [k.topic, ago(k.created_at), k.created_by + (k.created_by_kind === "assistant" ? " (assistant)" : "")].filter(Boolean).join(" · ") }),
          k.source_card_id ? link("/cards/" + encodeURIComponent(k.source_card_id), "From this card", "ksrc") : null),
        canEdit ? el("button", { type: "button", class: "ghost dark small", text: "No longer true", title: "Retire it. It stays on record but assistants stop using it.", onclick: async () => { const x = await api("/api/knowledge/" + encodeURIComponent(k.id) + "/retire", { method: "POST", body: {} }); if (!x.ok) return toast(x.data.error || "Not retired"); toast("Retired"); drawKnowledge(q); } }) : null));
    }
    page.append(sec);
  }
  const kind = el("select", { "aria-label": "Kind" }); for (const [v, l] of [["preference", "A preference"], ["rule", "A rule"], ["decision", "A decision"], ["fact", "A fact"]]) kind.append(el("option", { value: v, text: l }));
  const text = el("textarea", { rows: 2, required: true, "aria-label": "What to remember", placeholder: "One thing, written so it makes sense alone. For example: client email always goes out from me, never from the ticket system." });
  const topic = el("input", { "aria-label": "What it is about", placeholder: "A business, product or client (optional)" });
  const form = el("form", { class: "pane vform" }, el("h2", { text: "Add something to remember" }),
    el("div", { class: "row" }, el("label", { class: "f" }, el("span", { text: "Kind" }), kind), el("label", { class: "f" }, el("span", { text: "About" }), topic)),
    el("label", { class: "f" }, el("span", { text: "What to remember" }), text), el("p", {}, el("button", { text: "Remember it" })));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = { kind: kind.value, text: text.value }; if (topic.value.trim()) body.topic = topic.value;
    const x = await api("/api/knowledge", { method: "POST", body });
    if (!x.ok) return toast(x.data.error || "Not saved");
    toast("Remembered"); drawKnowledge("");
  });
  page.append(form);
}

// Projects: an outcome several agents share. A coordinator proposes the plan; a person approves it.
const PSTATUS = { draft: ["Waiting for a plan", ""], proposed: ["Plan ready for you", "hot"], active: ["Active", "ok"], done: ["Completed", "ok"], parked: ["Parked", ""] };
const progressBar = (p) => { const bar = el("div", { class: "pbar", role: "img", "aria-label": p.done + " of " + p.total + " cards done" }, el("i")); bar.firstChild.style.width = (p.total ? Math.round(100 * p.done / p.total) : 0) + "%"; return bar; };
async function drawProjects() {
  // The loading line stays until the answer is in (P136): clearing first left Projects blank for seconds.
  const page = $("#page");
  const [r, s, ag] = await Promise.all([api("/api/projects"), settings(), api("/api/agents")]);
  clear(page);
  const list = r.data.projects || [];
  page.append(vhead("Projects", "A project is an outcome several agents share. Write the outcome; a coordinator proposes the plan; nothing starts until you approve it."));
  const title = el("input", { required: true, placeholder: "The outcome, such as: launch the dental offer by December", "aria-label": "Outcome" });
  const brief = el("textarea", { rows: 3, placeholder: "What done looks like, limits, links. The coordinator plans from this.", "aria-label": "Brief" });
  const biz = el("select", { "aria-label": "Business" }, el("option", { value: "", text: "No business" })); for (const b of s.businesses) biz.append(el("option", { value: b, text: b }));
  const pri = el("select", { "aria-label": "Priority" }); for (const [v, l] of PRIORITIES) { const o = el("option", { value: v, text: l }); if (v === "normal") o.selected = true; pri.append(o); }
  const due = el("input", { type: "date", "aria-label": "Due" });
  // Who plans it (P125): any coordinator by default, or one named.
  const coord = el("select", { "aria-label": "Coordinator" }, el("option", { value: "", text: "Any coordinator" }));
  for (const a of ((ag.ok && ag.data.agents) || []).filter((a) => (a.roles || []).some((x) => /coordinat/i.test(x)))) coord.append(el("option", { value: a.name, text: a.name }));
  const form = el("form", { class: "pane vform" }, el("h2", { text: "Start a project" }), el("label", { class: "f" }, el("span", { text: "Outcome" }), title), el("label", { class: "f" }, el("span", { text: "Brief" }), brief),
    el("div", { class: "row" }, s.businesses.length ? el("label", { class: "f" }, el("span", { text: "Business" }), biz) : null, el("label", { class: "f" }, el("span", { text: "Coordinator" }), coord), el("label", { class: "f" }, el("span", { text: "Priority" }), pri), el("label", { class: "f" }, el("span", { text: "Due" }), due)),
    el("p", {}, el("button", { text: "Create project" })));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = { title: title.value, priority: pri.value }; if (brief.value.trim()) body.brief = brief.value; if (biz.value) body.business = biz.value; if (due.value) body.due = due.value; if (coord.value) body.coordinator = coord.value;
    const made = await api("/api/projects", { method: "POST", body });
    if (!made.ok) return toast(made.data.error || "Not created");
    go("/projects/" + encodeURIComponent(made.data.project.id));
  });
  const grid = el("div", { class: "grid" }), doneGrid = el("div", { class: "grid" });
  for (const p of list) {
    const [label, cls] = PSTATUS[p.status] || [p.status, ""];
    (p.status === "done" ? doneGrid : grid).append(el("a", { class: "card", href: "/projects/" + encodeURIComponent(p.id), onclick: (e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); go("/projects/" + encodeURIComponent(p.id)); } },
      el("div", { class: "ctop" }, pill(label, cls), p.status !== "done" && p.priority !== "normal" ? el("span", { class: "pri " + p.priority, text: p.priority }) : null, p.business ? el("span", { class: "tagc", text: p.business }) : null, el("span", { class: "sp" }), p.due ? el("span", { class: "flag", text: "Due " + day(p.due) }) : null),
      el("div", { class: "ctitle", text: p.title }), progressBar(p.progress),
      el("div", { class: "cfoot" }, el("span", { text: p.progress.done + " of " + p.progress.total + " cards done" }), p.status === "done" && p.progress.done < p.progress.total ? el("span", { class: "flag stall", text: (p.progress.total - p.progress.done) + " still open" }) : null, el("span", { class: "ago", text: ago(p.updated_at) }))));
  }
  if (grid.childNodes.length) page.append(grid);
  // Finished projects move out of the way, newest first as listed, under a folded Completed section.
  const finished = list.filter((p) => p.status === "done").length;
  if (finished) page.append(el("details", { class: "completed" }, el("summary", { class: "gsec", text: "Completed (" + finished + ")" }), doneGrid));
  page.append(form);
  listSearch(".grid > *", "projects");
}
async function drawProject(id) {
  const page = $("#page");
  const r = await api("/api/projects/" + encodeURIComponent(id));
  clear(page);
  if (!r.ok) { page.append(vhead("No such project"), link("/projects", "Back to projects")); return; }
  const p = r.data.project, [label, cls] = PSTATUS[p.status] || [p.status, ""], canEdit = me.role === "owner" || me.role === "member";
  document.title = p.title + " | " + (me.tenant_name || me.tenant);
  const set = async (path, body) => { const x = await api("/api/projects/" + encodeURIComponent(p.id) + path, { method: path ? "POST" : "PATCH", body }); if (!x.ok) toast(x.status === 409 ? "It changed since you opened it. Showing the latest." : x.data.error || "Not saved"); drawProject(p.id); };
  page.append(el("div", { class: "bar" }, link("/projects", "← Projects", "btnlink")),
    vhead(p.title, null, el("div", { class: "ctop" }, pill(label, cls), p.priority !== "normal" ? el("span", { class: "pri " + p.priority, text: p.priority }) : null, p.business ? el("span", { class: "tagc", text: p.business }) : null, p.due ? el("span", { class: "flag", text: "Due " + day(p.due) }) : null),
      progressBar(p.progress), el("p", { text: p.progress.done + " of " + p.progress.total + " cards done" + (p.progress.needs_a_person ? ", " + p.progress.needs_a_person + " waiting on you" : "") + (p.progress.stalled ? ", " + p.progress.stalled + " stalled" : "") + "." })));
  // What the person asked to change when they sent the plan back (P243), on show until the plan is approved.
  const asked = p.plan_feedback ? el("div", { class: "rv" }, el("p", {}, el("b", { text: "You asked for changes" + (p.plan_feedback_at ? " " + ago(p.plan_feedback_at) : "") + ": " })), el("blockquote", { text: p.plan_feedback })) : null;
  if (p.status === "draft") page.append(el("section", { class: "pane note" }, el("p", { text: p.plan_feedback ? "You sent the plan back. " + (p.coordinator ? p.coordinator + " is changing it and proposes it again" : "A coordinator changes it and proposes it again") + ", then it comes back to you to approve." : "Waiting for a coordinator to propose the plan. An agent with the Coordinator role is handed this project the next time it checks in." }), asked));
  if (p.status === "proposed") {
    // Approve as it is, or send it back with what to change (P243): the plan goes back to whoever proposed it.
    const change = el("textarea", { rows: 3, "aria-label": "What to change in the plan", placeholder: "What to change, such as: remove Codex and use a Claude marketing session for the ads" });
    const sendBack = el("button", { type: "button", class: "ghost dark", text: "Send back with changes", onclick: () => { if (!change.value.trim()) { toast("Say what to change first"); change.focus(); return; } set("/feedback", { if_version: p.version, text: change.value }); } });
    page.append(el("section", { class: "pane note hot" }, el("p", {}, el("b", { text: (p.plan_feedback ? "The changed plan is ready: " : "The plan is ready: ") + p.cards.length + " cards. " }), "Nothing starts until you approve. Approve it as it is, or say what to change and send it back."), asked,
      canEdit ? el("p", {}, el("button", { type: "button", text: "Approve the plan and start", onclick: () => set("/approve", { if_version: p.version }) })) : null,
      canEdit ? el("label", { class: "f" }, el("span", { text: "Or send it back with changes" }), change) : null,
      canEdit ? el("p", {}, sendBack) : null));
  }
  if (p.status === "active" && canEdit) page.append(el("p", { class: "bar" }, el("button", { type: "button", class: "ghost dark", text: "Mark the project done", onclick: async () => { const open = p.progress.total - p.progress.done; if (open && !(await sure(open + (open === 1 ? " card in this project is" : " cards in this project are") + " still open. They stay open on the board. Mark the project done anyway?"))) return; set("", { if_version: p.version, patch: { status: "done", ...(open ? { with_open_cards: true } : {}) } }); } }), el("button", { type: "button", class: "ghost dark", text: "Park it", onclick: () => set("", { if_version: p.version, patch: { status: "parked" } }) })));
  if (p.brief) { const b = el("section", { class: "pane detail" }, el("h2", { text: "Brief" })); const v = el("div", { class: "rv" }); drawDetail(v, p.brief); b.append(v); page.append(b); }
  if (p.agents.length) page.append(el("div", { class: "ctop team" }, el("span", { class: "ro", text: "On it:" }), ...p.agents.map((a) => el("span", { class: "cfoot" }, avatar(a.name), el("span", { text: a.name + (a.role ? ", " + a.role : "") })))));
  for (const [lane, name] of LANES) {
    const mine = p.cards.filter((c) => c.lane === lane); if (!mine.length) continue;
    const grid = el("div", { class: "grid" }); for (const c of mine) grid.append(cardNode(c));
    page.append(el("section", { class: "lane" }, el("div", { class: "lanehead" }, el("h2", { text: p.status === "proposed" && lane === "inbox" ? "Proposed cards" : name }), el("span", { class: "n", text: String(mine.length) })), grid));
  }
}

// ---- keyboard
// Report a problem with the board itself, from any page. It files a card
// with what the person wrote, the page they were on and any screenshot, and
// gives it to the agent they pick, remembered for next time. The card is the
// whole report: nothing is sent anywhere else.
async function reportIssue() {
  const box = $("#issue"), inner = box.firstElementChild; clear(inner);
  await loadRoster();
  const close = () => { box.hidden = true; clear(inner); };
  const cap = captureBox({ plain: true, onCancel: close, onDone: (k) => { close(); if (k === "auto" || k === "issue" || k === "problem" || k === "ticket" || k === "idea" || k === "todo" || k === "feature") load(view() === "board"); } });
  inner.append(el("h2", { text: "Idea or problem" }), el("p", { text: "An idea, or something on this page that is wrong, confusing or missing. Pick which, then send. A problem with the Brain also records the page you are on, so you can keep working." }),
    cap, el("div", { class: "qact" }, el("button", { type: "button", class: "ghost dark", text: "Cancel", onclick: close })));
  box.hidden = false; cap.querySelector("textarea").focus();
}
$("#issue-btn").addEventListener("click", reportIssue);

// ---- Ask the Brain (P220, card ae1dff3e): a status question from the corner of any page, answered by Claude from the
// board (src/askbrain.js). The answer is drawn as text; each [card abcd1234] it names becomes a link to that card.
const askBox = $("#ask"), askLog = $("#ask-log"), askForm = $("#ask-form");
function openAsk(show) {
  askBox.hidden = !show; $("#ask-btn").hidden = show; $("#ask-btn").setAttribute("aria-expanded", String(show));
  if (show) askForm.q.focus(); else $("#ask-btn").focus();
}
const askToCard = (id) => (e) => { e.preventDefault(); if (matchMedia("(max-width:760px)").matches) openAsk(false); go("/cards/" + encodeURIComponent(id)); };
function drawAnswer(r) {
  const byId = new Map((r.sources || []).map((s) => [s.id.slice(0, 8).toLowerCase(), s]));
  const p = el("p", { class: "ask-a" });
  String(r.answer || "").split(/\\[card ([0-9a-f]{8})\\]/i).forEach((t, i) => {
    if (i % 2 === 0) { if (t) p.append(document.createTextNode(t)); return; }
    const s = byId.get(t.toLowerCase());
    if (s) p.append(el("a", { href: "/cards/" + encodeURIComponent(s.id), title: s.title, text: "(card)", onclick: askToCard(s.id) }));
  });
  const out = [p];
  // P224: whether it read the CRM, so a missing or refused key shows here instead of a quiet card-only answer.
  const crm = r.crm;
  if (crm) {
    const said = !crm.on ? "Not connected to the CRM: its keys are not set on the Brain."
      : crm.refused.length ? "The CRM refused: " + crm.refused.join(", ") + "."
      : crm.read.length ? "Read from the CRM." : "";
    if (said) out.push(el("p", { class: "ask-crm", text: said }));
  }
  // P230: the same for Syncro.
  const sy = r.syncro;
  if (sy) {
    const said = !sy.on ? "Not connected to Syncro: its key is not set on the Brain."
      : sy.refused.length ? "Syncro refused: " + sy.refused.join(", ") + "."
      : sy.read.length ? "Read from Syncro." : "";
    if (said) out.push(el("p", { class: "ask-crm", text: said }));
  }
  if ((r.sources || []).length) {
    out.push(el("ul", { class: "ask-src", "aria-label": "Cards it read" }, ...r.sources.map((s) =>
      el("li", {}, el("a", { href: "/cards/" + encodeURIComponent(s.id), text: s.title, onclick: askToCard(s.id) }), el("span", { text: s.lane_name + (s.owner ? ", " + s.owner : "") })))));
  }
  return out;
}
async function askTheBrain(q) {
  askLog.append(el("p", { class: "ask-q", text: q }));
  const wait = el("p", { class: "ask-a loading", role: "status", text: "Reading the board…" });
  askLog.append(wait); askLog.scrollTop = askLog.scrollHeight;
  const btn = askForm.querySelector("button"); btn.disabled = true;
  try {
    const r = await api("/api/ask", { method: "POST", body: { q } });
    wait.replaceWith(...(r.ok ? drawAnswer(r.data) : [el("p", { class: "ask-a", text: "That did not go through: " + (r.data.error || "error " + r.status) + ". Try again." })]));
  } catch (e) {
    wait.replaceWith(el("p", { class: "ask-a", text: "That did not go through. Check the connection and try again." }));
  } finally { btn.disabled = false; askLog.scrollTop = askLog.scrollHeight; askForm.q.focus(); }
}
$("#ask-btn").addEventListener("click", () => openAsk(true));
$("#ask-close").addEventListener("click", () => openAsk(false));
askForm.addEventListener("submit", (e) => { e.preventDefault(); const q = askForm.q.value.trim(); if (!q || askForm.querySelector("button").disabled) return; askForm.q.value = ""; askTheBrain(q); });
askForm.q.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); askForm.requestSubmit(); } });

// ---- voice: speak a reply, hear a reply. Both are the browser's own:
// speech recognition types what is said into the box the person last used,
// and speech synthesis reads an assistant's line out. Nothing is recorded or
// stored by the board, and the words still go nowhere until Send is pressed.
const Hear = window.SpeechRecognition || window.webkitSpeechRecognition || null;
let voiceOn = store.get("brain.voice", false), lastBox = null, hearing = null;
document.addEventListener("focusin", (e) => { if (e.target && e.target.tagName === "TEXTAREA" && !e.target.readOnly) lastBox = e.target; });
function speak(text) {
  if (!voiceOn || !window.speechSynthesis || !text) return;
  const u = new SpeechSynthesisUtterance(String(text).slice(0, 900)); u.rate = 1.05;
  window.speechSynthesis.speak(u);
}
function stopHearing() { const r = hearing; hearing = null; if (r) { try { r.stop(); } catch { /* already stopped */ } } $("#talk").setAttribute("aria-pressed", "false"); $("#talk").textContent = "Speak"; }
function startHearing() {
  if (!Hear) return toast("This browser cannot turn speech into text. Chrome, Edge and Safari can.");
  const visible = (t) => t && t.isConnected && !t.closest("[hidden]");
  const box = visible(lastBox) ? lastBox : [...document.querySelectorAll("#issue textarea, #page textarea:not([name]), #boardcap textarea")].find(visible);
  if (!box) return toast("Click the box you want to speak into first.");
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  const before = box.value ? box.value.replace(/ +$/, "") + " " : "";
  const r = new Hear(); r.continuous = true; r.interimResults = true; r.lang = navigator.language || "en-US";
  r.onresult = (e) => { let words = ""; for (const res of e.results) words += res[0].transcript; box.value = before + words.trim(); box.dispatchEvent(new Event("input", { bubbles: true })); };
  r.onerror = (e) => { toast(e.error === "not-allowed" ? "The browser blocked the microphone. Allow it for this site and press Speak again." : "Could not hear: " + e.error); stopHearing(); };
  r.onend = () => { if (hearing === r) stopHearing(); box.focus(); };
  hearing = r; r.start(); box.focus();
  $("#talk").setAttribute("aria-pressed", "true"); $("#talk").textContent = "Listening. Press to stop";
}
function voice(on) {
  voiceOn = on; store.set("brain.voice", on);
  $("#voice-btn").setAttribute("aria-pressed", String(on)); $("#voice-btn").textContent = on ? "Voice on" : "Voice off";
  $("#talk").hidden = !on;
  if (!on) { stopHearing(); if (window.speechSynthesis) window.speechSynthesis.cancel(); }
}
$("#voice-btn").addEventListener("click", () => { voice(!voiceOn); if (voiceOn) { toast(Hear ? "Voice is on. Press Speak to talk into a box. New replies on an open card are read out." : "Voice is on for reading replies out. This browser cannot take dictation."); if (current) drawPage(); } else if (current) drawPage(); });
$("#talk").addEventListener("click", () => (hearing ? stopHearing() : startHearing()));
voice(voiceOn);
function help(show) { $("#help").hidden = !show; if (show) $("#help-close").focus(); }
$("#help-btn").addEventListener("click", () => help(true));
$("#help-close").addEventListener("click", () => help(false));
document.addEventListener("keydown", (e) => {
  if ($("#app").hidden) return;
  if (e.key === "Escape") {
    if (!$("#help").hidden) return help(false);
    if (!askBox.hidden) return openAsk(false);
    if (!$("#issue").hidden) { $("#issue").hidden = true; return; }
    if (typing()) return document.activeElement.blur();
    if (!$("#panel").hidden) { $("#panel").hidden = true; return; }
    if (view() !== "board") go(view() === "project" ? "/projects" : "/");
    return;
  }
  if (typing() || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === "?") { e.preventDefault(); help(true); return; }
  if (cardPath() && current) {
    const nb = neighbours(current);
    if ((e.key === "j" || e.key === "ArrowRight") && nb.next) { e.preventDefault(); go("/cards/" + encodeURIComponent(nb.next.id)); }
    if ((e.key === "k" || e.key === "ArrowLeft") && nb.prev) { e.preventDefault(); go("/cards/" + encodeURIComponent(nb.prev.id)); }
    return;
  }
  if (e.key === "/") { e.preventDefault(); $("#q").focus(); }
  if (e.key === "n") { e.preventDefault(); focusCapture(); }
});

// ---- members and tokens (owner only)
$("#members-btn").addEventListener("click", openMembers);
function openPanel() { const p = $("#panel"); clear(p); p.hidden = false; return p; }
async function openMembers() {
  const { data } = await api("/api/members"); const p = openPanel();
  const list = el("ul"); for (const m of data.members || []) list.append(el("li", { text: m.email + " (" + m.role + ")" + (m.name ? ", " + m.name : "") }));
  const role = el("select", { name: "role" }); for (const r of ["member", "owner", "assistant"]) role.append(el("option", { value: r, text: r }));
  const form = el("form", {}, el("label", { text: "Email" }, el("input", { name: "email", type: "email", required: true })), el("label", { text: "Name" }, el("input", { name: "name" })), el("label", { text: "Role" }, role), el("p", {}, el("button", { text: "Add or change" }), " ", el("button", { type: "button", class: "ghost", text: "Close", onclick: () => (p.hidden = true) })));
  form.addEventListener("submit", async (ev) => { ev.preventDefault(); const r = await api("/api/members", { method: "POST", body: { email: form.email.value, name: form.name.value, role: form.role.value } }); if (!r.ok) return toast(r.data.error || "Not saved"); openMembers(); });
  p.append(el("h2", { text: "Members" }), list, form);
  const toks = (await api("/api/tokens")).data.tokens || [];
  const tlist = el("ul");
  for (const t of toks) {
    const line = el("li", { text: t.email + ", " + t.scope + (t.label ? ", " + t.label : "") + (t.revoked_at ? " (revoked)" : t.last_used_at ? " (used " + t.last_used_at + ")" : " (never used)") });
    if (!t.revoked_at) line.append(" ", el("button", { type: "button", class: "ghost", text: "Revoke", onclick: async () => { if (!(await sure("Revoke this token? Anything using it stops at once."))) return; await api("/api/tokens/" + encodeURIComponent(t.id) + "/revoke", { method: "POST", body: {} }); openMembers(); } }));
    tlist.append(line);
  }
  const whom = el("select", { name: "email" }); for (const m of (data.members || []).filter((x) => x.role === "assistant")) whom.append(el("option", { value: m.email, text: m.email }));
  const scope = el("select", { name: "scope" }); for (const v of ["cards", "export"]) scope.append(el("option", { value: v, text: v }));
  const tform = el("form", {}, el("label", { text: "Assistant" }, whom), el("label", { text: "Label" }, el("input", { name: "label" })), el("label", { text: "Scope" }, scope), el("p", {}, el("button", { text: "Make a token" })));
  const shown = el("p");
  tform.addEventListener("submit", async (ev) => {
    ev.preventDefault(); if (!tform.email.value) return toast("Add a member with the assistant role first");
    const r = await api("/api/tokens", { method: "POST", body: { email: tform.email.value, label: tform.label.value, scope: tform.scope.value } });
    if (!r.ok) return toast(r.data.error || "Not made");
    clear(shown); const box = el("input", { readonly: true, "aria-label": "New token" }); box.value = r.data.token.token;
    shown.append(el("strong", { text: "Copy it now. It is not shown again." }), box);
  });
  p.append(el("h2", { text: "Assistant tokens" }), el("p", { class: "ro", text: "For an assistant that cannot use MCP. One that can should connect at " + location.origin + "/mcp instead." }), tlist, tform, shown);
  p.append(importBox());
}

// ---- import (owner only): a dry run first, always; the real import only from its answer
function importBox() {
  const file = el("input", { type: "file", accept: "application/json,.json", "aria-label": "Board export file" });
  const out = el("pre", { class: "ro" });
  const importBtn = el("button", { type: "button", text: "Import these cards", hidden: true });
  let body = null;
  const show = (r) => { out.textContent = JSON.stringify(r.data, null, 2); };
  file.addEventListener("change", async () => {
    importBtn.hidden = true; body = null; out.textContent = "";
    try { body = JSON.parse(await file.files[0].text()); } catch { return toast("That file is not JSON"); }
    const r = await api("/api/import", { method: "POST", body: { ...body, dry_run: true } });
    show(r);
    if (r.ok && r.data.would_create > 0) { importBtn.textContent = "Import " + r.data.would_create + " cards"; importBtn.hidden = false; }
  });
  importBtn.addEventListener("click", async () => {
    if (!body || !(await sure(importBtn.textContent + "? Cards already on the board are skipped."))) return;
    importBtn.hidden = true;
    const r = await api("/api/import", { method: "POST", body: { ...body, dry_run: false } });
    show(r);
    if (r.ok) { toast("Imported " + r.data.created + " cards"); await load(); }
  });
  return el("section", {}, el("h2", { text: "Import cards" }),
    el("p", { class: "ro", text: "Choose an export file. A dry run shows what would be created; nothing is written until you press Import." }),
    file, importBtn, out);
}

(async () => {
  // The board's cards are asked for while /api/me answers, not after it (P130). load() uses this answer once.
  if (view() === "board") early = api("/api/cards?limit=1000&slim=1").catch(() => ({ ok: false, data: {} }));
  try { me = (await api("/api/me")).data; } catch { return; }
  const saved = store.get("brain.theme", null); if (saved === "dark" || saved === "light") document.documentElement.setAttribute("data-theme", saved); theme();
  setZone(me.timezone);
  $("#boot").remove();
  $("#signin").hidden = true; $("#app").hidden = false; $("#who").textContent = me.email;
  $("#title").textContent = me.tenant_name || me.tenant;
  $("#readonly").textContent = me.read_only || ""; $("#readonly").hidden = !me.read_only;
  if (me.source) { $("#source").href = me.source; $("#source").hidden = false; }
  $("#members-btn").hidden = me.role !== "owner";
  settings().then((s) => { $("#morenav a[data-v=clients]").hidden = !!s.roles.length && !wantsGrowth(s); }).catch(() => {});
  await route();
  // The first queue check runs at once, not 30 seconds later: the count shows in the tab title straight away, and what
  // is already waiting is learned now, so an ask that arrives in the next half minute is announced (P101).
  watchQueue();
})();
`;

// P193: a short name for this page's code, so a tab opened before a release can be told there is a newer one.
export function buildOf(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}
export const BUILD = buildOf(BOARD_HTML + BOARD_JS);
/** The page's code as served: it knows its own build. */
export const boardScript = () => BOARD_JS.replace('"use strict";', '"use strict";\nconst BUILD = "' + BUILD + '";');
