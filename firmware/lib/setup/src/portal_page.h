#pragma once

// The setup page a phone opens after joining radar-XXXX (005 design "Setup mode",
// R1.4–R1.8). Served from flash; works with no internet, so no external fonts or scripts.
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
:root{--bg:#111318;--card:#1c1f26;--fg:#f1f2f4;--dim:#9aa0aa;--accent:#ffaa00;--ok:#3ccf6e;--bad:#ff5a4f}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:17px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:440px;margin:0 auto;padding:24px 16px}h1{margin:0 0 4px;font-size:28px;color:var(--accent)}
p{margin:0 0 16px;color:var(--dim)}ul{list-style:none;margin:0 0 16px;padding:0}
li button{width:100%;display:flex;justify-content:space-between;align-items:center;padding:14px 16px;margin-bottom:8px;border:0;border-radius:12px;background:var(--card);color:var(--fg);font:inherit;text-align:left}
li button[aria-pressed=true]{outline:2px solid var(--accent)}.bars{color:var(--dim);font-size:14px}
label{display:block;margin:12px 0 4px;color:var(--dim);font-size:15px}
input{width:100%;padding:14px;border-radius:12px;border:1px solid #333845;background:var(--card);color:var(--fg);font:inherit}
.go{width:100%;margin-top:16px;padding:15px;border:0;border-radius:12px;background:var(--accent);color:#111;font:600 18px system-ui,sans-serif}
.go:disabled{opacity:.5}.msg{margin-top:16px;padding:14px;border-radius:12px;background:var(--card)}
.ok{color:var(--ok)}.bad{color:var(--bad)}a{color:var(--accent);overflow-wrap:anywhere}.small{font-size:14px}
</style></head><body><main>
<h1>radar</h1>
<p>Choose the Wi-Fi network the display should use.</p>
<ul id="nets"><li><p>Looking for networks…</p></li></ul>
<form id="f">
<label for="ssid">Network name</label><input id="ssid" name="ssid" autocomplete="off" required>
<label for="psk">Password</label><input id="psk" name="psk" type="password" autocomplete="off">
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
