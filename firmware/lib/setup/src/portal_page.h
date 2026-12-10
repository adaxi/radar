#pragma once

// The setup page a phone opens after joining radar-XXXX (005 design "Setup mode",
// R1.4–R1.8). Served from flash; works with no internet, so no external fonts or scripts.
// Palette "Dusk" and the Wave mark, like the service (007 design "Look and feel"); the
// password can be shown while typing (005/T9).
//
// The ESP32 glue serves it at "/" (and redirects the OS probe URLs to it) and answers:
//   GET  /scan    → [{"ssid":"…","rssi":-52,"secure":true}, …]   strongest first
//   POST /join    ← ssid, psk (form-encoded)                       → 202
//   GET  /status  → {"state":"idle|joining|ok|wrong_password|failed","link":"https://…"}

namespace setupui {

inline const char PORTAL_PAGE[] = R"HTML(<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>radar setup</title>
<style>
:root{--bg:#f6f5fb;--card:#fff;--fg:#1b1830;--dim:#5f5a75;--line:#e2dfee;--pri:#4c3fc4;--on-pri:#fff;--spark:#c2286f;--ok:#1f8a3d;--bad:#b4232c;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#14121f;--card:#1d1a2c;--fg:#ece9f7;--dim:#a6a1bd;--line:#322d48;--pri:#a99cff;--on-pri:#14121f;--spark:#ff7eb6;--ok:#4cc36e;--bad:#ff8a8f}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:440px;margin:0 auto;padding:24px 16px}h1{margin:0 0 4px;font-size:26px;display:flex;align-items:center;gap:10px}
p{margin:0 0 16px;color:var(--dim)}ul{list-style:none;margin:0 0 16px;padding:0}
li button{width:100%;display:flex;justify-content:space-between;align-items:center;padding:14px 16px;margin-bottom:8px;border:1px solid var(--line);border-radius:12px;background:var(--card);color:var(--fg);font:inherit;text-align:left}
li button[aria-pressed=true]{border-color:var(--pri);box-shadow:0 0 0 2px var(--pri)}.bars{color:var(--dim);font-size:14px}
label{display:block;margin:12px 0 4px;color:var(--dim);font-size:15px}
input{width:100%;padding:14px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:var(--fg);font:inherit}
input:focus{outline:none;border-color:var(--pri);box-shadow:0 0 0 3px color-mix(in srgb,var(--pri) 35%,transparent)}
.show{display:flex;align-items:center;gap:8px;margin:10px 0 0;color:var(--fg)}.show input{width:20px;height:20px;margin:0;accent-color:var(--pri)}
.go{width:100%;margin-top:16px;padding:15px;border:0;border-radius:12px;background:var(--pri);color:var(--on-pri);font:600 18px system-ui,sans-serif}
.go:disabled{opacity:.5}.msg{margin-top:16px;padding:14px;border-radius:12px;background:var(--card);border:1px solid var(--line)}
.ok{color:var(--ok)}.bad{color:var(--bad)}a{color:var(--pri);overflow-wrap:anywhere}.small{font-size:14px}
</style></head><body><main>
<h1><svg width="34" height="34" viewBox="0 0 32 32" aria-hidden="true"><path d="M3 16A8 8 0 0 1 19 16Z" style="fill:var(--pri)"/><path d="M13 16A8 8 0 0 0 29 16Z" style="fill:var(--spark)"/></svg>radar</h1>
<p>Choose the Wi-Fi network the display should use.</p>
<ul id="nets"><li><p>Looking for networks…</p></li></ul>
<form id="f">
<label for="ssid">Network name</label><input id="ssid" name="ssid" autocomplete="off" required>
<label for="psk">Password</label><input id="psk" name="psk" type="password" autocomplete="off">
<label class="show"><input type="checkbox" id="showpsk"> Show password</label>
<button class="go" id="go">Connect</button>
</form>
<div class="msg" id="msg" hidden></div>
<p class="small" style="margin-top:24px">Network not listed? Type its name above.</p>
</main><script>
const $=id=>document.getElementById(id);
const bars=r=>r>-55?"▂▄▆█":r>-67?"▂▄▆":r>-78?"▂▄":"▂";
function say(html,cls){const m=$("msg");m.hidden=false;m.className="msg "+(cls||"");m.innerHTML=html}
async function scan(){
  try{const nets=await (await fetch("/scan")).json();const ul=$("nets");ul.textContent="";
    for(const n of nets){const li=document.createElement("li"),b=document.createElement("button");
      b.type="button";b.setAttribute("aria-pressed","false");
      const name=document.createElement("span");name.textContent=n.ssid+(n.secure?" 🔒":"");
      const s=document.createElement("span");s.className="bars";s.textContent=bars(n.rssi);
      b.append(name,s);b.onclick=()=>{for(const x of ul.querySelectorAll("button"))x.setAttribute("aria-pressed","false");
        b.setAttribute("aria-pressed","true");$("ssid").value=n.ssid;$("psk").focus()};
      li.append(b);ul.append(li)}
    if(!nets.length)ul.innerHTML="<li><p>No networks found. Type the name below.</p></li>";
  }catch(e){setTimeout(scan,3000)}
}
$("showpsk").onchange=e=>{$("psk").type=e.target.checked?"text":"password"};
$("f").onsubmit=async e=>{e.preventDefault();$("go").disabled=true;say("Connecting… this takes up to 30 seconds.");
  await fetch("/join",{method:"POST",body:new URLSearchParams(new FormData($("f")))});
  const t0=Date.now();
  while(Date.now()-t0<40000){await new Promise(r=>setTimeout(r,1500));
    let s;try{s=await (await fetch("/status")).json()}catch(e){continue}
    if(s.state==="ok"){const a=document.createElement("a");a.href=s.link;a.textContent=s.link;
      say('<b class="ok">Connected!</b><br>The display is going online. You can close this page, or open its settings:<br>',"");$("msg").append(a);return}
    if(s.state==="wrong_password"){say('<b class="bad">Wrong password.</b> Check it and try again.');$("go").disabled=false;return}
    if(s.state==="failed"){say('<b class="bad">Couldn’t connect.</b> Is the network in range? Try again.');$("go").disabled=false;return}}
  say('<b class="bad">No answer.</b> Try again.');$("go").disabled=false};
scan();
</script></body></html>
)HTML";

}  // namespace setupui
