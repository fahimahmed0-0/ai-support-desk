// The chat frame's styles. The frame is its own page, so the website's CSS cannot reach
// these rules and they cannot leak out. --sd-brand is the business's colour and
// --sd-on-brand the text colour that stays readable on it (WCAG contrast, chosen by the API).
export const styles = `
:root { color-scheme: light; }
html, body { margin: 0; background: transparent; }
* { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
button { font: inherit; }
button:focus-visible, textarea:focus-visible, input:focus-visible { outline: 3px solid #2563EB; outline-offset: 2px; }

.sd-closed {
  position: fixed; right: 0; bottom: 0; width: max-content; max-width: 340px; padding: 12px;
  display: flex; flex-direction: column; align-items: flex-end; gap: 10px;
  font-size: 14px; line-height: 1.45; color: #18181B;
}
.sd-greeting {
  position: relative; width: 260px; background: #fff; border-radius: 14px;
  box-shadow: 0 8px 24px rgba(0,0,0,.14); animation: sd-rise .25s ease-out;
}
.sd-greeting-text {
  display: block; width: 100%; text-align: left; border: 0; background: none; cursor: pointer;
  color: #18181B; font-size: 13px; padding: 12px 38px 12px 14px; border-radius: 14px;
}
.sd-greeting-close { position: absolute; top: 4px; right: 4px; }
.sd-launcher {
  display: flex; align-items: center; gap: 8px; border: 0; cursor: pointer; white-space: nowrap;
  background: var(--sd-brand); color: var(--sd-on-brand); border-radius: 999px;
  padding: 12px 18px; font-weight: 600; box-shadow: 0 6px 18px rgba(0,0,0,.18);
}

.sd-panel {
  position: fixed; inset: 12px; display: flex; flex-direction: column; overflow: hidden;
  background: #fff; color: #18181B; border-radius: 16px; box-shadow: 0 10px 30px rgba(0,0,0,.18);
  font-size: 15px; line-height: 1.5; animation: sd-rise .2s ease-out;
}
.sd-panel.sd-mobile { inset: 0; border-radius: 0; box-shadow: none; }
.sd-header {
  background: var(--sd-brand); color: var(--sd-on-brand);
  padding: 12px 10px 12px 16px; display: flex; gap: 10px; align-items: center;
}
.sd-avatar {
  width: 32px; height: 32px; flex: none; border-radius: 999px; background: rgba(255,255,255,.55);
  color: #18181B; display: grid; place-items: center; font-weight: 700;
}
.sd-heading { flex: 1; min-width: 0; }
.sd-title { font-weight: 600; font-size: 16px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sd-subtitle { font-size: 13px; display: flex; align-items: center; gap: 6px; }
.sd-dot { width: 8px; height: 8px; flex: none; border-radius: 999px; background: #15803D; box-shadow: 0 0 0 2px rgba(255,255,255,.7); }
.sd-dot-off { background: #78716C; }
.sd-icon-button {
  width: 40px; height: 40px; flex: none; border: 0; background: none; color: inherit; cursor: pointer;
  border-radius: 8px; display: grid; place-items: center; padding: 0;
}
.sd-icon-button:hover { background: rgba(0,0,0,.06); }
.sd-header .sd-icon-button:hover { background: rgba(255,255,255,.2); }

.sd-notice { margin: 0; text-align: center; color: #52525B; font-size: 12px; }

.sd-messages { flex: 1; overflow-y: auto; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
.sd-msg { padding: 10px 13px; border-radius: 12px; overflow-wrap: anywhere; }
.sd-bot, .sd-agent { background: #F4F4F2; border-bottom-left-radius: 4px; align-self: flex-start; max-width: 88%; }
.sd-agent { background: #ECFDF5; border: 1px solid #A7F3D0; }
.sd-visitor { background: var(--sd-brand); color: var(--sd-on-brand); border-bottom-right-radius: 4px; }
.sd-turn { display: flex; flex-direction: column; max-width: 88%; align-self: flex-start; }
.sd-turn-visitor { align-self: flex-end; max-width: 80%; }
.sd-turn .sd-msg { max-width: 100%; }
.sd-from { font-size: 12px; font-weight: 600; color: #047857; margin-bottom: 2px; }

.sd-starters { display: flex; flex-direction: column; gap: 8px; }
.sd-hint { font-size: 13px; color: #52525B; }
.sd-chip {
  width: 100%; border: 1.5px solid var(--sd-brand); background: #fff; color: #18181B; border-radius: 12px;
  padding: 11px 14px; font-size: 15px; cursor: pointer; text-align: left;
}
.sd-chip:hover { background: #FAFAF9; }
.sd-chip:disabled { opacity: .6; cursor: default; }

.sd-source { margin-top: 4px; font-size: 13px; color: #52525B; }
.sd-source strong { font-weight: 600; color: #3F3F46; }
.sd-feedback { margin-top: 6px; display: flex; align-items: center; gap: 8px; font-size: 13px; color: #3F3F46; }
.sd-small-button {
  border: 1px solid #D4D4D0; background: #fff; color: #18181B; border-radius: 8px;
  padding: 4px 14px; font-size: 13px; cursor: pointer;
}
.sd-small-button:hover { border-color: #A1A1AA; }

.sd-typing { display: inline-flex; gap: 4px; padding: 13px 14px; }
.sd-typing i { width: 6px; height: 6px; border-radius: 999px; background: #71717A; animation: sd-blink 1.2s infinite; }
.sd-typing i:nth-child(2) { animation-delay: .2s; }
.sd-typing i:nth-child(3) { animation-delay: .4s; }

.sd-card { border: 1px solid #E4E4E0; border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.sd-card-title { font-weight: 600; }
.sd-card-text { font-size: 14px; color: #3F3F46; }
.sd-label { font-size: 13px; font-weight: 600; }
.sd-input { border: 1px solid #D4D4D0; border-radius: 8px; padding: 10px 12px; font-size: 15px; color: #18181B; background: #fff; }
.sd-primary {
  border: 0; background: var(--sd-brand); color: var(--sd-on-brand); border-radius: 8px;
  padding: 11px 14px; font-size: 15px; font-weight: 600; cursor: pointer;
}
.sd-pill {
  align-self: center; text-align: center; font-size: 13px; color: #166534; background: #F0FDF4; border: 1px solid #BBF7D0;
  border-radius: 999px; padding: 5px 12px;
}

.sd-error { font-size: 14px; color: #B91C1C; background: #FEF2F2; padding: 6px 14px; }
.sd-check { display: flex; justify-content: center; }
.sd-check:empty { display: none; }
.sd-form { display: flex; gap: 8px; padding: 12px 12px 8px; border-top: 1px solid #E4E4E0; }
.sd-form textarea {
  flex: 1; resize: none; border: 1.5px solid #D4D4D0; border-radius: 12px; padding: 11px 12px;
  font-size: 15px; max-height: 110px; color: #18181B; background: #fff;
}
.sd-send {
  flex: none; border: 0; border-radius: 12px; background: var(--sd-brand); padding: 0 14px;
  color: var(--sd-on-brand); cursor: pointer; display: flex; align-items: center; gap: 6px;
  font-size: 15px; font-weight: 600;
}
.sd-send:disabled { opacity: .5; cursor: default; }
.sd-footer { padding: 0 12px 12px; }
.sd-human {
  width: 100%; display: flex; align-items: center; justify-content: center; gap: 8px;
  border: 1px solid #D4D4D0; background: #fff; color: #3F3F46; border-radius: 12px;
  padding: 9px 12px; font-size: 14px; cursor: pointer;
}
.sd-human:hover { background: #FAFAF9; }
.sd-human-strong { border-color: var(--sd-brand); border-width: 1.5px; color: #18181B; font-weight: 600; }

@keyframes sd-blink { 0%, 80%, 100% { opacity: .3; } 40% { opacity: 1; } }
@keyframes sd-rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
`;
