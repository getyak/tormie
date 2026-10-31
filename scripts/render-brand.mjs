/**
 * Rebuild the Tormie brand specimen from this readable HTML source and shared tokens.
 * Generated review artifacts stay outside Git. No dependencies or network requests.
 * Usage: node scripts/render-brand.mjs [--output /absolute/path/preview.html]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
if (args.length && !(args.length === 2 && args[0] === '--output')) {
  throw new Error('Usage: node scripts/render-brand.mjs [--output /absolute/path/preview.html]');
}
const destination = args.length
  ? resolve(args[1])
  : join(homedir(), '.gstack/projects/github-com-getyak-tormie/designs/2026-10-30-foundation/preview.html');
const tokenCss = await readFile(join(root, 'design/tokens.css'), 'utf8');
const tokens = Object.fromEntries([...tokenCss.matchAll(/(--tormie-[\w-]+)\s*:\s*([^;]+);/g)]
  .map(([, name, value]) => [name, value.trim()]));
const lightPalette = Object.fromEntries(['canvas', 'surface', 'text', 'muted', 'action', 'focus']
  .map(role => {
    const value = tokens[`--tormie-${role}`];
    if (!/^#[0-9a-f]{6}$/i.test(value || '')) throw new Error(`Missing six-digit color token: --tormie-${role}`);
    return [role, value];
  }));
function luminance(hex) {
  const channels = hex.slice(1).match(/../g).map(channel => {
    const value = Number.parseInt(channel, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}
function contrast(foreground, background) {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return ((values[0] + 0.05) / (values[1] + 0.05)).toFixed(2);
}
const contrastCopy = `On the canvas: primary text ${contrast(lightPalette.text, lightPalette.canvas)}:1 · muted text ${contrast(lightPalette.muted, lightPalette.canvas)}:1 · action text ${contrast(lightPalette.action, lightPalette.canvas)}:1. These pairs do not establish full accessibility conformance.`;

const specimen = String.raw`<!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="theme-color" content="__LIGHT_CANVAS__">
  <title>Tormie · Design foundation</title>
  <link rel="icon" href="data:,">
  <style>
    /* FOUNDATION_TOKENS */
    /* Self-contained specimen. Light values are generated from design/tokens.css.
       The dark values are exploratory and do not imply app dark-mode support. */
    :root {
      color-scheme:light;
      --canvas:var(--tormie-canvas);--page:#f8f9f7;--surface:var(--tormie-surface);--raised:var(--tormie-surface-raised);
      --text:var(--tormie-text);--muted:var(--tormie-muted);--line:var(--tormie-line);--action:var(--tormie-action);
      --action-hover:var(--tormie-action-hover);--action-surface:var(--tormie-action-surface);--brand:var(--tormie-brand);
      --focus:var(--tormie-focus);--source:var(--tormie-source-highlight);--error:var(--tormie-error);--error-surface:var(--tormie-error-surface);
      --warning:var(--tormie-warning);--warning-surface:var(--tormie-warning-surface);--on-action:#fff;
      --shadow:var(--tormie-shadow-floating);
      font-family:var(--tormie-font-sans);
      color:var(--text);background:var(--page);font-size:16px;font-synthesis:none;
      -webkit-font-smoothing:antialiased;
    }
    :root[data-theme="dark"] {
      color-scheme:dark;--canvas:#1c221f;--page:#161b18;--surface:#252e28;--raised:#202823;
      --text:#e7ede7;--muted:#b0beb2;--line:#3a483e;--action:#b2d1bd;
      --action-hover:#d3e7d9;--action-surface:#2b3c31;--brand:#b2d1bd;--focus:#bfdcc8;
      --source:#344b38;--error:#f0b3aa;--error-surface:#3a2826;
      --warning:#e2c293;--warning-surface:#362e22;--on-action:#1c2c22;
      --shadow:0 12px 44px rgb(0 0 0 / .12),0 1px 5px rgb(0 0 0 / .08);
    }
    *{box-sizing:border-box}body{margin:0}button,input,textarea,select{font:inherit;color:inherit}
    button,a,input,textarea,summary,select{-webkit-tap-highlight-color:transparent}
    button{cursor:pointer}button:disabled{cursor:default;opacity:.48}
    a{color:var(--action);text-underline-offset:4px}button{border:0;background:none}
    :focus-visible{outline:2px solid var(--focus);outline-offset:4px}
    p,h1,h2,h3,h4,figure{margin:0}p{line-height:1.65}svg{display:block;flex:none}
    .icon{width:19px;height:19px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
    .symbols{position:absolute;width:0;height:0;overflow:hidden}
    .page{max-width:1360px;margin:auto;padding:0 48px}
    .topbar{display:flex;align-items:center;justify-content:space-between;gap:24px;min-height:102px}
    .identity{display:flex;align-items:baseline;gap:20px}.wordmark{font-size:23px;font-weight:650;letter-spacing:-.7px}
    .identity .meta{padding-left:20px;border-left:1px solid var(--line)}
    .meta{font-size:12px;line-height:1.5;color:var(--muted)}
    .theme-picker{display:flex;align-items:center;gap:5px;padding:4px;background:var(--surface);border-radius:8px}
    .theme-picker button{padding:8px 12px;font-size:12px;border-radius:5px;color:var(--muted);white-space:nowrap}
    .theme-picker button[aria-pressed="true"]{background:var(--raised);color:var(--text);box-shadow:0 1px 3px #00000008}
    .intro{display:grid;grid-template-columns:1.15fr 1fr;gap:70px;align-items:end;padding:38px 0 46px}
    .intro h1{font-size:clamp(36px,4vw,54px);font-weight:500;letter-spacing:-2.6px;line-height:1.12;max-width:680px}
    .intro p{font-size:16px;max-width:480px}.intro .meta{display:block;margin-top:17px}
    .workspace{background:var(--canvas);border:1px solid var(--line);border-radius:14px;overflow:hidden;box-shadow:var(--shadow)}
    .appbar{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:22px 28px 14px}
    .appbar .wordmark{font-size:20px;letter-spacing:-.5px}.app-tools{display:flex;align-items:center;gap:18px}
    .quiet-action{display:inline-flex;align-items:center;gap:7px;font-size:12px;line-height:1.5;color:var(--muted);border-radius:4px;padding:5px 3px;text-align:left}
    .quiet-action:hover{color:var(--action);background:var(--action-surface)}
    .study-note{display:inline-flex;align-items:center;gap:7px}.study-note::before{content:"";width:5px;height:5px;border-radius:50%;background:var(--brand)}
    .workspace-body{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(320px,1fr);gap:48px;padding:10px 28px 26px}
    .records,.conversation{min-width:0;display:flex;flex-direction:column}
    .pane-heading{min-height:61px;display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:14px}
    .pane-title{font-size:14px;font-weight:600;display:flex;align-items:baseline;gap:8px}.pane-title .meta{font-size:12px;font-weight:400}
    .group{display:grid;grid-template-columns:53px minmax(0,1fr);gap:22px;margin-bottom:26px}
    .date{font-size:12px;color:var(--muted);line-height:1.5;padding-top:4px;font-variant-numeric:tabular-nums}
    .date strong{display:block;font-size:27px;line-height:1.2;font-weight:500;letter-spacing:-1px;color:var(--text);margin:2px 0 5px}
    .record{display:grid;grid-template-columns:41px minmax(0,1fr);gap:14px;margin:0 0 26px}
    .record:last-child{margin-bottom:0}.record time{font-size:12px;color:var(--muted);padding-top:4px;font-variant-numeric:tabular-nums}
    .record-copy{font-size:16px;line-height:1.65}.record-copy p{max-width:60ch}.record-copy .meta{display:block;margin-top:8px}
    .source-link{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:450;line-height:1.6;color:var(--action);padding:2px 0;text-decoration:underline;text-decoration-color:transparent;text-underline-offset:4px}
    .source-link:hover{text-decoration-color:currentColor}.source-link .icon{width:14px;height:14px}
    .waveform{display:flex;align-items:center;gap:11px;margin-bottom:10px;min-height:24px;color:var(--action)}
    .wave{display:flex;gap:3px;align-items:center;height:22px}.wave i{display:block;width:2px;height:var(--h);background:currentColor;border-radius:2px;opacity:.8}
    .file{display:inline-flex;align-items:center;gap:10px;background:var(--surface);padding:10px 12px;border-radius:4px;margin-bottom:11px;max-width:100%}
    .file>div{min-width:0}.file strong{font-size:13px;font-weight:500;display:block;overflow-wrap:anywhere}.file .meta{margin-top:2px}
    .capture{margin-left:75px;margin-top:auto}.capture-bar{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 12px;background:var(--surface);border-radius:5px}
    .voice{display:flex;align-items:center;gap:10px;padding:0;font-size:13px;text-align:left;border-radius:4px}
    .voice-icon{display:grid;place-items:center;width:33px;height:33px;background:var(--action);color:var(--on-action);border-radius:4px}
    .capture-bar .quiet-action{padding:6px;font-size:12px}.capture .meta{margin-top:8px;display:block;min-height:18px}
    .conversation{padding-top:30px}.conversation .pane-heading{align-items:flex-start;min-height:66px;margin-bottom:6px}
    .conversation-heading h3{font-size:14px;font-weight:600}.conversation-heading .meta{margin-top:6px;display:block}
    .conversation .more{font-size:16px;color:var(--muted);padding:0 4px;letter-spacing:2px}
    .message-day{font-size:12px;color:var(--muted);margin:0 0 20px}
    .message{font-size:16px;line-height:1.65;margin-bottom:24px}.message p{line-height:1.65}
    .message.user{margin-left:38px;align-self:flex-end;background:var(--surface);border-radius:5px;padding:10px 13px;max-width:88%}
    .message.assistant .author{display:block;font-size:12px;color:var(--action);margin-bottom:10px}
    .message .source-link{margin-top:10px}.context-reference{margin-top:4px;margin-bottom:10px;background:var(--surface);border-radius:4px;padding:11px 12px}
    .context-reference .meta{display:block;margin-bottom:6px}.context-reference p{font-size:13px;line-height:1.6}
    .composer{margin-top:auto;padding-top:13px}.composer-label{display:flex;justify-content:space-between;gap:10px;margin-bottom:8px}
    .composer-box{background:var(--surface);border:1px solid transparent;border-radius:5px;padding:12px 13px}
    .composer-box:focus-within{background:var(--canvas);border-color:var(--focus)}
    textarea{display:block;width:100%;resize:vertical;min-height:60px;line-height:1.6;border:0;background:transparent;overflow-wrap:anywhere}
    .composer-box textarea{font-size:14px;min-height:54px;resize:none;padding:0}
    .composer-box textarea:focus{outline:none}.composer-box textarea::placeholder{color:var(--muted);opacity:1}
    .composer-bottom{display:flex;justify-content:space-between;gap:12px;align-items:center;margin-top:8px}
    .send{display:grid;place-items:center;width:30px;height:30px;background:var(--action);color:var(--on-action);border-radius:4px}
    .send:disabled{opacity:.5}.app-footnote{padding:12px 28px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:20px}
    .section{padding-top:66px}.section-heading{display:flex;align-items:baseline;gap:18px;margin-bottom:25px}.section-heading h2{font-size:23px;font-weight:500;letter-spacing:-.65px;line-height:1.3}.section-heading .meta{margin-left:auto;text-align:right}
    .reference-grid{display:grid;grid-template-columns:1fr 1fr;gap:24px}.spec-card{background:var(--canvas);border:1px solid var(--line);border-radius:10px;padding:26px;min-width:0}
    .spec-card h3{font-size:15px;font-weight:600;margin-bottom:14px}.spec-card p{font-size:15px}.caption{font-size:12px;color:var(--muted);line-height:1.6;margin-bottom:14px;display:block}
    .source-block{padding:15px 16px;background:var(--surface);border-radius:4px;margin:16px 0}.source-block p{font-size:16px}.source-block .meta{display:block;margin-top:12px}
    details{font-size:12px;color:var(--muted)}summary{color:var(--action);cursor:pointer;line-height:1.6;width:fit-content}details dl{margin:14px 0 0;display:grid;grid-template-columns:90px minmax(0,1fr);gap:7px;font-size:12px}dt{color:var(--muted)}dd{margin:0;color:var(--text);overflow-wrap:anywhere}
    .interpretation{padding:17px 0 20px}.interpretation p{font-size:19px;line-height:1.5;letter-spacing:-.25px}.interpretation small{display:block;margin-top:10px;font-size:12px;line-height:1.5;color:var(--muted)}
    .button{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:38px;padding:9px 14px;border-radius:5px;background:var(--action);color:var(--on-action);font-size:13px;font-weight:500;line-height:1.4;text-decoration:none;white-space:normal;text-align:center}
    .button:hover{background:var(--action-hover)}.button.secondary{color:var(--action);background:var(--action-surface)}.button.secondary:hover{background:var(--source)}
    .button.ghost{color:var(--action);background:transparent}.button.ghost:hover{background:var(--action-surface)}
    .button[disabled]:hover{background:var(--action)}.actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
    .correction-editor{margin-top:16px;padding-top:16px;border-top:1px solid var(--line)}.correction-editor label{font-size:12px;display:block;margin-bottom:8px;color:var(--muted)}
    .correction-editor textarea{padding:12px;background:var(--surface);border:1px solid var(--line);border-radius:5px;font-size:15px;min-height:96px;margin-bottom:12px}
    .live-feedback{font-size:12px;color:var(--action);line-height:1.6;min-height:20px;margin-top:12px}
    .palette{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));border:1px solid var(--line);border-radius:9px;overflow:hidden;background:var(--canvas)}
    .swatch{padding:13px;min-width:0}.swatch+.swatch{border-left:1px solid var(--line)}.swatch-color{height:64px;border-radius:4px;margin-bottom:13px;border:1px solid var(--line);background:var(--sample)}
    .swatch h3{font-size:12px;font-weight:500;line-height:1.5;margin-bottom:4px}.swatch code{font-size:11px;font-family:ui-monospace,"SFMono-Regular",Consolas,monospace;color:var(--muted)}
    .palette-note{display:block;margin-top:13px}.type-grid{display:grid;grid-template-columns:1.1fr 1fr;gap:50px;align-items:start}
    .type-large{font-size:clamp(40px,5vw,65px);line-height:1.05;letter-spacing:-2.6px;font-weight:500;margin:6px 0 19px}
    .type-body{font-size:16px;line-height:1.65;max-width:50ch}.type-rows{display:grid;gap:19px;padding-top:2px}.type-row{display:grid;grid-template-columns:108px minmax(0,1fr);gap:16px;align-items:baseline}.type-row .meta{font-size:12px}.type-row p{line-height:1.5}.type-sample-title{font-size:18px;font-weight:600}.type-sample-body{font-size:16px}.type-sample-meta{font-size:12px;color:var(--muted);font-variant-numeric:tabular-nums}
    .state-grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:18px}.state-card{padding:22px;background:var(--canvas);border:1px solid var(--line);border-radius:9px;min-width:0}.state-card h3{font-size:14px;font-weight:600;margin-bottom:20px}.state-card .actions{gap:8px}.state-card .button{font-size:12px;padding:8px 11px;min-height:36px}
    .input-label{display:block;font-size:12px;margin-bottom:8px;color:var(--muted)}.sample-input{width:100%;min-width:0;border:1px solid var(--line);border-radius:5px;background:var(--canvas);padding:10px 11px;font-size:14px;line-height:1.5}.sample-input::placeholder{color:var(--muted);opacity:1}.input-note{font-size:12px;line-height:1.6;color:var(--muted);margin-top:9px}
    .error-example{background:var(--error-surface);padding:13px 14px;border-radius:5px;display:flex;gap:10px;color:var(--error)}.error-example .icon{margin-top:2px;width:16px;height:16px}.error-example p{font-size:13px;line-height:1.6}.error-example strong{font-weight:600}.error-example button{font-size:12px;line-height:1.5;text-decoration:underline;text-underline-offset:3px;color:var(--error);padding:8px 0 0}
    .tone-strip{margin-top:32px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:24px;padding:23px 0;border-top:1px solid var(--line)}.tone-strip p{font-size:14px;margin-top:9px}.tone-strip .meta{font-size:12px}
    .footer{display:flex;justify-content:space-between;align-items:flex-start;gap:40px;padding:38px 0 44px;margin-top:27px;border-top:1px solid var(--line)}.footer p{font-size:12px;color:var(--muted);max-width:70ch;line-height:1.65}.footer .wordmark{font-size:18px;white-space:nowrap}.theme-status{color:var(--action)}
    [hidden]{display:none!important}.sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    button{transition:background-color 130ms,color 130ms}::selection{background:var(--source)}
    @media(max-width:1100px){.page{padding:0 28px}.workspace-body{gap:32px;grid-template-columns:minmax(0,1.2fr) minmax(300px,1fr)}.group{grid-template-columns:41px minmax(0,1fr);gap:15px}.record{grid-template-columns:38px minmax(0,1fr);gap:11px}.capture{margin-left:56px}.intro{gap:40px}.palette{grid-template-columns:repeat(3,minmax(0,1fr))}.swatch:nth-child(4){border-left:0}.swatch:nth-child(n+4){border-top:1px solid var(--line)}}
    @media(max-width:820px){.workspace-body{grid-template-columns:1fr}.conversation{border-top:1px solid var(--line);padding-top:26px}.conversation .message{max-width:100%}.conversation .message.user{max-width:85%}.conversation .composer{padding-top:0}.conversation .pane-heading{min-height:58px}.message-day{margin-bottom:17px}.intro{grid-template-columns:1fr;gap:24px;padding:28px 0 33px}.intro h1{font-size:47px;max-width:560px}.intro p{max-width:600px}.reference-grid{grid-template-columns:1fr 1fr;gap:16px}.spec-card{padding:22px}.state-grid{grid-template-columns:1fr 1fr}.state-card:last-child{grid-column:1/-1}.type-grid{gap:30px}.type-row{grid-template-columns:88px minmax(0,1fr)}}
    @media(max-width:560px){.page{padding:0 18px}.topbar{min-height:91px;gap:14px;align-items:center}.identity .meta{display:none}.wordmark{font-size:22px}.theme-picker{gap:2px;padding:3px}.theme-picker button{font-size:11px;padding:8px 9px}.intro{padding:25px 0 28px;gap:20px}.intro h1{font-size:39px;letter-spacing:-1.7px;max-width:330px}.intro p{font-size:15px}.intro .meta{font-size:12px;margin-top:14px}.workspace{border-radius:9px}.appbar{padding:19px 17px 6px}.appbar .wordmark{font-size:18px}.app-tools{gap:12px}.app-tools .study-note{display:none}.app-tools .quiet-action{padding:5px}.appbar .app-tools .quiet-action span{display:none}.workspace-body{padding:0 17px 20px;gap:26px}.pane-heading{min-height:61px;margin-bottom:7px}.pane-title{font-size:13px}.pane-title .meta{font-size:12px}.pane-heading>.quiet-action{font-size:11px}.group{display:block;margin-bottom:25px}.date{display:flex;align-items:baseline;gap:7px;margin-bottom:16px;padding:0;font-size:12px}.date strong{font-size:20px;letter-spacing:-.5px;margin:0}.date .weekday{margin-left:3px}.record{grid-template-columns:35px minmax(0,1fr);gap:9px;margin-bottom:23px}.record time{font-size:12px;padding-top:4px}.record-copy{font-size:16px;line-height:1.65}.record-copy p{line-height:1.65}.record-copy .meta{font-size:12px}.waveform{gap:8px;flex-wrap:wrap;row-gap:3px;margin-bottom:8px}.waveform>.meta{margin-top:0}.capture{margin-left:0}.capture-bar{padding:10px}.voice{font-size:12px;gap:8px}.voice-icon{width:32px;height:32px}.capture-bar .quiet-action{font-size:11px}.capture .meta{font-size:12px;line-height:1.6}.conversation{padding-top:24px}.conversation-heading h3{font-size:14px}.conversation .message{font-size:16px;margin-bottom:21px}.conversation .message.user{margin-left:28px}.context-reference p{font-size:13px}.context-reference .meta{font-size:12px}.composer-label .meta{font-size:12px}.app-footnote{padding:12px 17px;display:block}.app-footnote .meta{font-size:12px;display:block}.app-footnote .theme-status{margin-top:5px}.section{padding-top:43px}.section-heading{display:block;margin-bottom:20px}.section-heading h2{font-size:22px;letter-spacing:-.5px}.section-heading .meta{display:block;text-align:left;margin:8px 0 0}.reference-grid,.type-grid,.state-grid{grid-template-columns:1fr;gap:16px}.spec-card{padding:21px}.spec-card p{font-size:15px}.interpretation p{font-size:19px}.source-block{padding:13px}.state-card:last-child{grid-column:auto}.palette{grid-template-columns:repeat(2,minmax(0,1fr))}.swatch:nth-child(4){border-left:1px solid var(--line)}.swatch:nth-child(odd){border-left:0}.swatch:nth-child(n+3){border-top:1px solid var(--line)}.swatch-color{height:58px}.swatch{padding:12px}.type-large{font-size:50px;letter-spacing:-2px;margin-top:0}.type-grid{gap:26px}.type-row{grid-template-columns:104px minmax(0,1fr)}.tone-strip{grid-template-columns:1fr;gap:19px}.tone-strip p{margin-top:5px}.footer{gap:22px;margin-top:8px;padding:26px 0 35px;flex-direction:column}.footer p{font-size:12px}.sample-input{font-size:16px}.correction-editor textarea{font-size:16px}.button{min-height:40px}}
    @media(prefers-reduced-motion:reduce){*,*::before,*::after{animation:none!important;transition:none!important;scroll-behavior:auto!important}}
  </style>
</head>
<body>
<svg class="symbols" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><defs>
  <symbol id="i-mic" viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21m-3 0h6"/></symbol>
  <symbol id="i-search" viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></symbol>
  <symbol id="i-link" viewBox="0 0 24 24"><path d="m10 13 4-4m-6 8H6a4 4 0 0 1 0-8h4m4-2h4a4 4 0 0 1 0 8h-4"/></symbol>
  <symbol id="i-arrow" viewBox="0 0 24 24"><path d="M12 19V5m-6 6 6-6 6 6"/></symbol>
  <symbol id="i-file" viewBox="0 0 24 24"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Zm0 0v6h6M8 14h8m-8 3h5"/></symbol>
  <symbol id="i-plus" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></symbol>
  <symbol id="i-panel" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M14 4v16"/></symbol>
  <symbol id="i-alert" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.01"/></symbol>
  <symbol id="i-check" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></symbol>
</defs></svg>
<div class="page">
  <header class="topbar">
    <div class="identity"><span class="wordmark">Tormie</span><span class="meta">Design foundation<br>October 30, 2026</span></div>
    <div class="theme-picker" role="group" aria-label="Specimen color mode">
      <button type="button" id="lightMode" aria-pressed="true">Light baseline</button>
      <button type="button" id="darkMode" aria-pressed="false">Dark study</button>
    </div>
  </header>
  <main>
    <section class="intro" aria-labelledby="introTitle">
      <h1 id="introTitle">Leave a thought.<br>Come back to it.</h1>
      <div><p>A memory companion grounded in what you save. Your original words stay in view, with room to understand them later.</p><span class="meta">Working defaults · All examples are synthetic · Character still open</span></div>
    </section>
    <section class="workspace" aria-label="Synthetic workspace specimen">
      <div class="appbar">
        <span class="wordmark">Tormie</span>
        <div class="app-tools"><span class="meta study-note">Interface specimen</span><button class="quiet-action" type="button" id="searchExample" aria-label="Preview search focus"><svg class="icon" aria-hidden="true"><use href="#i-search"/></svg><span>Search</span></button><span class="quiet-action" aria-hidden="true"><svg class="icon"><use href="#i-panel"/></svg></span></div>
      </div>
      <div class="workspace-body">
        <div class="records">
          <div class="pane-heading"><h2 class="pane-title">Your records <span class="meta">3 examples</span></h2><span class="quiet-action">By date <span aria-hidden="true">⌄</span></span></div>
          <div class="group">
            <div class="date"><span>Oct</span><strong>30</strong><span class="weekday">Friday</span></div>
            <div>
              <article class="record"><time datetime="2026-10-30T09:41">09:41</time><div class="record-copy"><p>On the walk home, I noticed the porch light was still on. I’d like to leave one evening this week without a plan.</p><a class="source-link" href="#sourceExample">Original text · version 1 <svg class="icon" aria-hidden="true"><use href="#i-link"/></svg></a></div></article>
              <article class="record"><time datetime="2026-10-30T08:16">08:16</time><div class="record-copy"><div class="waveform"><span class="wave" aria-hidden="true"><i style="--h:6px"></i><i style="--h:13px"></i><i style="--h:8px"></i><i style="--h:18px"></i><i style="--h:10px"></i><i style="--h:21px"></i><i style="--h:12px"></i><i style="--h:16px"></i><i style="--h:7px"></i><i style="--h:14px"></i><i style="--h:11px"></i><i style="--h:19px"></i><i style="--h:8px"></i><i style="--h:12px"></i><i style="--h:6px"></i></span><span class="meta">0:12 · transcript example</span></div><p>I keep filling every spare hour. Maybe Wednesday can stay open.</p><span class="meta">Synthetic audio example · no audio file</span></div></article>
            </div>
          </div>
          <div class="group">
            <div class="date"><span>Oct</span><strong>29</strong><span class="weekday">Thursday</span></div>
            <div><article class="record"><time datetime="2026-10-29T14:04">14:04</time><div class="record-copy"><div class="file"><svg class="icon" aria-hidden="true"><use href="#i-file"/></svg><div><strong>A few pages on memory.pdf</strong><span class="meta">Synthetic attachment · no file</span></div></div><p>Leave this here for now. I can decide what to make of it after reading.</p></div></article></div>
          </div>
          <div class="capture"><div class="capture-bar"><button class="voice" id="voiceExample" type="button"><span class="voice-icon"><svg class="icon" aria-hidden="true"><use href="#i-mic"/></svg></span><span>Voice preview</span></button><div class="actions"><button type="button" class="quiet-action" id="textExample">Write a note</button><span class="quiet-action" aria-hidden="true"><svg class="icon"><use href="#i-plus"/></svg></span></div></div><span class="meta" id="captureStatus" role="status">Preview only. Microphone and storage are inactive.</span></div>
        </div>
        <div class="conversation">
          <div class="pane-heading"><div class="conversation-heading"><h3>With Tormie</h3><span class="meta">An ongoing conversation</span></div><span class="more" aria-hidden="true">···</span></div>
          <p class="message-day">October 30</p>
          <div class="message user"><p>Help me think about the evening I wanted to leave open.</p></div>
          <div class="message assistant"><span class="author">Tormie · example reply</span><p>You mentioned leaving an evening unplanned. Would you like to return to that thought?</p><a class="source-link" href="#sourceExample">From your Oct 30 record · v1 <svg class="icon" aria-hidden="true"><use href="#i-link"/></svg></a></div>
          <div class="composer"><div class="composer-label"><span class="meta">Reference context</span><span class="meta">Not sent</span></div><div class="context-reference"><span class="meta">Your original words · Oct 30, 09:41 · v1</span><p>“I’d like to leave one evening this week without a plan.”</p></div><div class="composer-box"><label class="sr-only" for="conversationInput">Specimen conversation draft</label><textarea id="conversationInput" rows="2" placeholder="Pick up the conversation…"></textarea><div class="composer-bottom"><span class="meta" id="draftStatus">Typing here changes this preview only.</span><button class="send" id="sendExample" type="button" aria-label="Preview a send state" disabled><svg class="icon" aria-hidden="true"><use href="#i-arrow"/></svg></button></div></div></div>
        </div>
      </div>
      <div class="app-footnote"><span class="meta">Synthetic content. Controls preview states; nothing is saved or sent.</span><span class="meta theme-status" id="themeStatus">Light is the working baseline.</span></div>
    </section>
    <section class="section" aria-labelledby="sourceHeading">
      <div class="section-heading"><h2 id="sourceHeading">A source you can inspect.<br>An interpretation you can change.</h2><span class="meta">Keep the layers distinct.</span></div>
      <div class="reference-grid">
        <article class="spec-card" id="sourceExample"><span class="caption">Original record · synthetic example</span><h3>October 30, 2026 · 09:41</h3><div class="source-block"><p>On the walk home, I noticed the porch light was still on. I’d like to leave one evening this week without a plan.</p><span class="meta">Original text · version 1</span></div><details id="sourceDetails"><summary>Inspect source context</summary><dl><dt>Record</dt><dd>example-record-01</dd><dt>Version</dt><dd>1 · cited version</dd><dt>Input</dt><dd>Text · synthetic</dd><dt>Original</dt><dd>Retained when an interpretation changes</dd></dl></details></article>
        <article class="spec-card"><span class="caption">Tormie’s interpretation · synthetic example</span><h3>A revisitable understanding</h3><div class="interpretation"><p id="interpretationText">You want an evening without plans.</p><small>Based on Oct 30, 09:41 · version 1.<br>This is an interpretation. It may be too broad.</small></div><div class="actions"><button type="button" class="button secondary" id="editInterpretation" aria-expanded="false" aria-controls="correctionEditor">Edit this interpretation</button><a href="#sourceExample" class="source-link">See original</a></div><form class="correction-editor" id="correctionEditor" hidden><label for="correctionText">A more precise interpretation</label><textarea id="correctionText" required>You mentioned leaving one evening unplanned this week.</textarea><div class="actions"><button class="button" type="submit">Apply to this preview</button><button class="button ghost" type="button" id="cancelCorrection">Cancel</button></div></form><div class="live-feedback" id="correctionStatus" role="status"></div></article>
      </div>
    </section>
    <section class="section" aria-labelledby="paletteHeading">
      <div class="section-heading"><h2 id="paletteHeading">Color that knows its place.</h2><span class="meta" id="paletteMode">Light baseline · exact token values</span></div>
      <div class="palette" id="palette">
        <div class="swatch" data-var="canvas"><div class="swatch-color" style="--sample:var(--canvas)"></div><h3>Canvas</h3><code>__LIGHT_CANVAS__</code></div>
        <div class="swatch" data-var="surface"><div class="swatch-color" style="--sample:var(--surface)"></div><h3>Surface</h3><code>__LIGHT_SURFACE__</code></div>
        <div class="swatch" data-var="text"><div class="swatch-color" style="--sample:var(--text)"></div><h3>Primary text</h3><code>__LIGHT_TEXT__</code></div>
        <div class="swatch" data-var="muted"><div class="swatch-color" style="--sample:var(--muted)"></div><h3>Muted text</h3><code>__LIGHT_MUTED__</code></div>
        <div class="swatch" data-var="action"><div class="swatch-color" style="--sample:var(--action)"></div><h3>Action / source</h3><code>__LIGHT_ACTION__</code></div>
        <div class="swatch" data-var="focus"><div class="swatch-color" style="--sample:var(--focus)"></div><h3>Identity / focus</h3><code>__LIGHT_FOCUS__</code></div>
      </div>
      <span class="meta palette-note" id="contrastNote">__LIGHT_CONTRAST_COPY__</span>
    </section>
    <section class="section" aria-labelledby="typeHeading">
      <div class="section-heading"><h2 id="typeHeading">Familiar type. Deliberate rhythm.</h2><span class="meta">Platform system sans · No remote fonts</span></div>
      <div class="type-grid"><div><p class="type-large">Words, first.</p><p class="type-body">A shared date gives small thoughts somewhere to belong. The interface leaves their meaning open and keeps the path back to the original short.</p></div><div class="type-rows"><div class="type-row"><span class="meta">Section · 18 / 1.4</span><p class="type-sample-title">Your records</p></div><div class="type-row"><span class="meta">Body · 16 / 1.65</span><p class="type-sample-body">Maybe Wednesday can stay open.</p></div><div class="type-row"><span class="meta">Meta · 12 / 1.5</span><p class="type-sample-meta">Oct 30 · 09:41 · Original · v1</p></div><div class="type-row"><span class="meta">Date · 24 / 1.2</span><p style="font-size:24px;line-height:1.2;font-weight:500;font-variant-numeric:tabular-nums">30</p></div></div></div>
    </section>
    <section class="section" aria-labelledby="statesHeading">
      <div class="section-heading"><h2 id="statesHeading">Small states, clearly said.</h2><span class="meta">Use Tab to inspect keyboard focus.</span></div>
      <div class="state-grid">
        <article class="state-card"><h3>Actions have a hierarchy</h3><div class="actions"><button type="button" class="button" id="primaryExample">Primary</button><button type="button" class="button secondary" id="secondaryExample">Secondary</button><button type="button" class="button" disabled>Disabled</button></div><p class="input-note" id="actionStatus" role="status">Hover and focus use the same subdued action color.</p></article>
        <article class="state-card"><h3>Inputs keep their context</h3><label class="input-label" for="sampleTitle">Record title</label><input class="sample-input" id="sampleTitle" value="An unplanned evening" aria-describedby="inputNote"><p class="input-note" id="inputNote">Optional. Your original words stay separate.</p></article>
        <article class="state-card"><h3>Errors explain the saved scope</h3><div class="error-example"><svg class="icon" aria-hidden="true"><use href="#i-alert"/></svg><div><p><strong>Example error state</strong><br>Saved here. Upload didn’t finish.</p><button type="button" id="retryExample">Preview retry feedback</button></div></div><p class="input-note" id="retryStatus" role="status">Illustrative state only. No upload was attempted.</p></article>
      </div>
      <div class="tone-strip"><div><span class="meta">After a successful capture</span><p>Saved on this device.</p></div><div><span class="meta">When the meaning is uncertain</span><p>You mentioned an open evening.<br>Is that still true?</p></div><div><span class="meta">When the person returns</span><p>Pick up the conversation.</p></div></div>
    </section>
  </main>
  <footer class="footer"><span class="wordmark">Tormie</span><p>Agent-selected working defaults for review. This specimen is a local design study with synthetic content. It does not record, save, upload, sync or contact a model. The dark palette is exploratory; application dark-mode support, a final wordmark and character remain open.</p></footer>
</div>
<script>
  const lightPalette=__LIGHT_PALETTE__;
  const darkPalette={canvas:'#1c221f',surface:'#252e28',text:'#e7ede7',muted:'#b0beb2',action:'#b2d1bd',focus:'#bfdcc8'};
  function setTheme(mode){
    document.documentElement.dataset.theme=mode;
    document.getElementById('lightMode').setAttribute('aria-pressed',String(mode==='light'));
    document.getElementById('darkMode').setAttribute('aria-pressed',String(mode==='dark'));
    document.querySelector('meta[name="theme-color"]').setAttribute('content',mode==='light'?lightPalette.canvas:darkPalette.canvas);
    document.getElementById('themeStatus').textContent=mode==='light'?'Light is the working baseline.':'Exploratory dark palette. App support is not established.';
    document.getElementById('paletteMode').textContent=mode==='light'?'Light baseline · exact token values':'Dark study · exploratory values';
    document.getElementById('contrastNote').textContent=mode==='light'?'__LIGHT_CONTRAST_COPY__':'Exploratory palette only. Contrast and every application state need separate review before dark mode is adopted.';
    document.querySelectorAll('.swatch').forEach(swatch=>{swatch.querySelector('code').textContent=(mode==='light'?lightPalette:darkPalette)[swatch.dataset.var]});
  }
  document.getElementById('lightMode').addEventListener('click',()=>setTheme('light'));
  document.getElementById('darkMode').addEventListener('click',()=>setTheme('dark'));
  const editor=document.getElementById('correctionEditor');
  const editButton=document.getElementById('editInterpretation');
  function closeEditor(){editor.hidden=true;editButton.setAttribute('aria-expanded','false');editButton.focus()}
  editButton.addEventListener('click',()=>{editor.hidden=!editor.hidden;editButton.setAttribute('aria-expanded',String(!editor.hidden));if(!editor.hidden)document.getElementById('correctionText').focus()});
  document.getElementById('cancelCorrection').addEventListener('click',closeEditor);
  editor.addEventListener('submit',event=>{event.preventDefault();const value=document.getElementById('correctionText').value.trim();if(!value){document.getElementById('correctionStatus').textContent='Write an interpretation before applying the preview.';return}document.getElementById('interpretationText').textContent=value;document.getElementById('correctionStatus').textContent='Preview interpretation updated. Original text is unchanged. Nothing was saved.';closeEditor()});
  document.getElementById('voiceExample').addEventListener('click',()=>{document.getElementById('captureStatus').textContent='Voice-state preview. The microphone is inactive; no audio is captured.'});
  document.getElementById('textExample').addEventListener('click',()=>{document.getElementById('captureStatus').textContent='Text-entry example is shown below. Changes stay on this page.';document.getElementById('sampleTitle').focus()});
  document.getElementById('searchExample').addEventListener('click',()=>{document.getElementById('sampleTitle').focus();document.getElementById('inputNote').textContent='Focus preview. This field does not search or save records.'});
  const draft=document.getElementById('conversationInput');const send=document.getElementById('sendExample');
  draft.addEventListener('input',()=>{send.disabled=!draft.value.trim();document.getElementById('draftStatus').textContent='Unsent draft in this preview only.'});
  send.addEventListener('click',()=>{document.getElementById('draftStatus').textContent='Send-state preview. Nothing was sent; your draft stays here.'});
  document.getElementById('primaryExample').addEventListener('click',()=>{document.getElementById('actionStatus').textContent='Primary action preview. No record was changed.'});
  document.getElementById('secondaryExample').addEventListener('click',()=>{document.getElementById('actionStatus').textContent='Secondary action preview. No record was changed.'});
  document.getElementById('retryExample').addEventListener('click',()=>{document.getElementById('retryStatus').textContent='Retry-state preview. No connection or upload was attempted.'});
</script>
</body>
</html>
`;

let output = specimen
  .replace('/* FOUNDATION_TOKENS */', tokenCss)
  .replace('__LIGHT_PALETTE__', JSON.stringify(lightPalette))
  .replaceAll('__LIGHT_CONTRAST_COPY__', contrastCopy);
for (const [role, value] of Object.entries(lightPalette)) {
  output = output.replaceAll(`__LIGHT_${role.toUpperCase()}__`, value);
}
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, output, 'utf8');
process.stdout.write(`Brand specimen written to ${destination}\n`);
