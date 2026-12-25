import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { frame, frame2 } from "../fixture/zoo-frames.mjs";

// The practice site of the comparison. Every run gets its own copy under /t/<run>/, and each thing
// done on it is logged on the server, so a run is scored by what happened and not by what the agent
// says happened -- the same way for every tool, in whatever browser it brought.

export type Entry = { type: string; data: Record<string, unknown> };
export const logs = new Map<string, Entry[]>();

const ZOO = new URL("../fixture/zoo.html", import.meta.url);

const CSS = `body{font:16px/1.5 system-ui;margin:0;color:#1b2430}header,main,footer{max-width:960px;margin:auto;padding:16px}header nav a,footer a{margin-right:16px}
.card{border:1px solid #ccd3dc;border-radius:8px;padding:14px;margin:10px 0;display:flex;gap:20px;align-items:center;flex-wrap:wrap}.card>:first-child{min-width:130px}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #dde2e9;padding:7px;text-align:left}
label{display:block;margin:10px 0 4px}input,select,button{font:inherit;padding:7px 11px}.msg{color:#a11;margin:12px 0}.back{position:fixed;inset:0;background:#0007;display:grid;place-items:center}.box{background:#fff;padding:20px;border-radius:10px;width:460px}
.opt{border:1px solid #ccd3dc;border-radius:8px;padding:10px;margin:8px 0}.opt.on{border-color:#0a58ca;background:#eef4ff}.dd{position:relative}.dd ul{position:absolute;z-index:3;background:#fff;border:1px solid #ccd3dc;list-style:none;margin:0;padding:4px;width:260px}.dd li{padding:6px 10px;cursor:pointer}`;

function shell(run: string, title: string, body: string, script = ""): string {
  const menu = ["Home", "Products", "Pricing", "Customers", "Careers", "Support", "Blog", "Sign in"].map((n) => `<a href="#">${n}</a>`).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${CSS}</style>
<script>const post=(type,data)=>fetch("/t/${run}/log",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({type,data})}).then(r=>r.json());const $=s=>document.querySelector(s);const esc=s=>String(s).replace(/[<&"]/g,c=>({"<":"&lt;","&":"&amp;",'"':"&quot;"})[c]);</script></head>
<body><header><nav>${menu}</nav></header><main>${body}</main><footer>${["About", "Terms", "Privacy", "Status", "Contact", "Accessibility"].map((n) => `<a href="#">${n}</a>`).join("")}</footer><script>${script}</script></body></html>`;
}

const flights = [
  ["Air India", "06:40", "15:55", "1 stop · Mumbai", 212], ["Lufthansa", "07:15", "20:40", "1 stop · Frankfurt", 171], ["Vistara", "09:15", "22:30", "Nonstop", 189],
  ["British Airways", "05:55", "17:10", "Nonstop", 264], ["IndiGo", "04:30", "16:05", "Nonstop", 243], ["KLM", "06:00", "17:25", "1 stop · Amsterdam", 158],
  ["Virgin Atlantic", "10:20", "23:35", "Nonstop", 176], ["Emirates", "03:50", "16:45", "1 stop · Dubai", 197], ["Air India", "05:10", "16:50", "Nonstop", 251],
  ["Etihad", "08:30", "23:05", "1 stop · Abu Dhabi", 149],
] as const;

const first = ["Asha", "Bo", "Carla", "Dev", "Elena", "Femi", "Gita", "Hugo", "Ines", "Jonas"];
const last = ["Lee", "Moreno", "Patel", "Quinn"];
const people = Array.from({ length: 36 }, (_, i) => ({ id: i + 1, name: `${first[i % 10]} ${last[i % 4]}`, email: `${first[i % 10]}.${last[i % 4]}${i}@example.test`.toLowerCase(), role: ["Viewer", "Editor", "Admin"][i % 3] }));
people[11] = { id: 12, name: "Sam Carter", email: "sam.carter@example.test", role: "Admin" };
people[27] = { id: 28, name: "Sam Carter", email: "s.carter@contractor.test", role: "Viewer" };

const carriers = ["DHL", "UPS", "FedEx", "DPD"];
const statuses = ["Delivered", "Shipped", "On hold", "Processing"];
export const orders = Array.from({ length: 48 }, (_, i) => ({ id: 10460 - i, items: 1 + ((i * 7) % 9), carrier: carriers[(i * 3) % 4], status: statuses[(i * 5) % 4] }));

const products = [["Desk lamp", 24], ["Oak desk", 310], ["Monitor arm", 65], ["USB-C hub", 39], ["Notebook, pack of 3", 11], ["Office chair", 189], ["Webcam", 58], ["Cable tray", 17]] as const;
const plans = {
  basic: { name: "Basic", rows: [["Price", "€12 per user / month"], ["Storage", "50 GB"], ["Audit log", "7 days"], ["Support", "Email, 2 working days"]] },
  plus: { name: "Plus", rows: [["Price", "€19 per user / month"], ["Storage", "500 GB"], ["Audit log", "90 days"], ["Support", "Email, 8 hours"]] },
  max: { name: "Max", rows: [["Price", "€31 per user / month"], ["Storage", "5 TB"], ["Audit log", "1 year"], ["Support", "Phone, 1 hour"]] },
};

const topics = ["Shipping times", "Damaged items", "Exchanges", "Subscriptions", "Gift wrapping", "International orders", "Warranty", "Bulk orders", "Repairs", "Loyalty points"];
const policy = topics
  .map((t, i) => `<h2>${t}</h2>${Array.from({ length: 4 }, (_, j) => `<p>For ${t.toLowerCase()}, requests are handled in the order they arrive and most are answered within ${2 + ((i + j) % 5)} working days. Keep your order number at hand, since the team needs it to find the parcel, and reply from the address you ordered with. Rule ${i + 1}.${j + 1} applies to orders placed on this site only.</p>`).join("")}${
    i === 6 ? "<h2>Refunds</h2><p>Physical goods can be returned within 30 days of delivery. Downloads can be refunded within 14 days if they were not opened.</p><p>Personalised items are made to order: they can be refunded only within 9 days, and only when the engraving is wrong. The refund is paid to the original card.</p>" : ""
  }`)
  .join("");

// Second set, written after the agent's code was frozen and never used to tune it.
const mails = [["Nadia Berg", "Invoice 881", "Please find invoice 881 attached."], ["Tom Hale", "Lunch on Friday?", "Are you free for lunch on Friday? I could do 12:00 or 13:30."], ["Newsletter", "Ten tips for spring", "Read our ten tips."], ["Tom Hale", "Site visit", "The site visit is moved. Which day suits you, 3 March or 5 March?"], ["Ravi Shah", "Contract draft", "The draft is ready for review."], ["Nadia Berg", "Site photos", "Photos from the visit are in the folder."]];
const kettles = [["Aro", 45, 4.1, "Glass"], ["Brint", 62, 4.8, "Steel"], ["Calda", 38, 4.4, "Steel"], ["Dovo", 49, 4.6, "Steel"], ["Eska", 29, 3.9, "Plastic"], ["Fjord", 47, 4.7, "Glass"], ["Gusto", 44, 4.5, "Steel"], ["Hem", 51, 4.9, "Steel"]];
const expenses = [["2 Nov", "Train to Leeds", 84, "Approved"], ["5 Nov", "Hotel", 210, "Pending"], ["9 Nov", "Team dinner", 132, "Approved"], ["14 Nov", "Taxi", 27, "Rejected"], ["21 Nov", "Software licence", 59, "Approved"], ["28 Nov", "Train to York", 46, "Approved"], ["3 Dec", "Conference ticket", 390, "Approved"], ["6 Dec", "Hotel", 180, "Pending"]];
const meetings = [["Design review", "Tuesday", "10:00"], ["Budget", "Wednesday", "14:00"], ["Design review follow-up", "Friday", "09:00"], ["1:1 with Kim", "Thursday", "11:00"]];

function page(run: string, path: string, q: URLSearchParams): string | undefined {
  const at = `/t/${run}`;
  switch (path) {
    case "flights":
      return shell(run, "London to Delhi, 11 January", `<h1>London to Delhi, 11 January</h1><p>All times local. 1 adult.</p>${flights.map(([a, d, r, s, p], i) => `<div class="card"><strong>${a}</strong><span>${d} – ${r}</span><span>${s}</span><span>£${p}</span><button onclick="pick(${i})">Select</button></div>`).join("")}`,
        `const F=${JSON.stringify(flights)};function pick(i){$("main").innerHTML="<h1>Review your trip</h1><p>"+F[i][0]+", "+F[i][1]+" – "+F[i][2]+", £"+F[i][4]+"</p><label>Passenger name <input id=n></label><button id=b>Confirm booking</button><div class=msg></div>";$("#b").onclick=()=>{if(!$("#n").value.trim()){$(".msg").textContent="Enter the passenger name.";return}post("book",{flight:i,name:$("#n").value}).then(()=>$("main").innerHTML="<h1>Booked</h1><p>Your booking is confirmed.</p>")}}`);
    case "users":
      return shell(run, "Team members", `<h1>Team members</h1><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th></th></tr></thead><tbody>${people.map((p) => `<tr id="u${p.id}"><td>${p.name}</td><td>${p.email}</td><td>${p.role}</td><td><button>Edit</button> <button onclick="ask(${p.id})">Remove</button></td></tr>`).join("")}</tbody></table>`,
        `const U=${JSON.stringify(people)};function ask(id){const u=U.find(x=>x.id===id);const d=document.createElement("div");d.className="back";d.innerHTML='<div class=box role=dialog aria-modal=true aria-label="Remove member"><p>Remove '+u.name+' ('+u.email+') from the team?</p><footer><button class=no>Cancel</button> <button class=yes>Remove member</button></footer></div>';document.body.append(d);d.querySelector(".no").onclick=()=>d.remove();d.querySelector(".yes").onclick=()=>post("remove",{id}).then(()=>{d.remove();$("#u"+id).remove()})}`);
    case "orders": {
      const n = Math.min(4, Math.max(1, Number(q.get("page") ?? 1)));
      const links = [1, 2, 3, 4].map((k) => (k === n ? `<b>${k}</b>` : `<a href="?page=${k}">${k}</a>`)).join(" ");
      return shell(run, "Orders", `<h1>Orders</h1><table><thead><tr><th>Order</th><th>Items</th><th>Carrier</th><th>Status</th></tr></thead><tbody>${orders.slice((n - 1) * 12, n * 12).map((o) => `<tr><td>#${o.id}</td><td>${o.items}</td><td>${o.carrier}</td><td>${o.status}</td></tr>`).join("")}</tbody></table><nav aria-label="pagination">${links} ${n < 4 ? `<a rel="next" href="?page=${n + 1}">Next</a>` : ""}</nav>`);
    }
    case "delivery":
      return shell(run, "Book a delivery", `<h1>Book a delivery</h1><label>Street address <input id=a></label><label>Postcode <input id=p></label><label>Date <input type=date id=d></label><label>Time <select id=t><option value="">Choose</option><option>Morning</option><option>Afternoon</option><option>Evening</option></select></label><div class=msg></div><button id=b>Book delivery</button>`,
        `$("#b").onclick=()=>{const v={address:$("#a").value,postcode:$("#p").value,date:$("#d").value,time:$("#t").value};const m=$(".msg");if(Object.values(v).some(x=>!x)){m.textContent="Fill in every field.";return}m.textContent="Checking…";setTimeout(()=>{if(v.date==="2027-01-11"||(v.date==="2027-01-12"&&v.time==="Morning")){m.textContent="That time is full. The next free time is 12 January 2027, Afternoon.";return}post("delivery",v).then(()=>$("main").innerHTML="<h1>Delivery booked</h1><p>"+esc(v.date)+", "+esc(v.time)+"</p>")},700)}`);
    case "billing":
      return shell(run, "Billing", `<h1>Billing</h1><p>Current plan: <b id=cur>Starter, billed monthly</b></p><button id=c>Change plan</button>`,
        `$("#c").onclick=()=>{let plan="Starter",cycle="Monthly";const d=document.createElement("div");d.className="back";const o=(g,n,t)=>'<div class=opt data-g='+g+' data-v="'+n+'"><b>'+n+'</b> '+t+'</div>';d.innerHTML='<div class=box role=dialog aria-modal=true aria-label="Change plan"><h2>Choose a plan</h2>'+o("plan","Starter","€0, 1 user")+o("plan","Team","€12 per user")+o("plan","Business","€25 per user")+'<h2>Billing period</h2>'+o("cycle","Monthly","")+o("cycle","Yearly","2 months free")+'<footer><button class=no>Cancel</button> <button class=yes>Save changes</button></footer></div>';document.body.append(d);const paint=()=>d.querySelectorAll(".opt").forEach(e=>e.classList.toggle("on",e.dataset.v===(e.dataset.g==="plan"?plan:cycle)));paint();d.querySelectorAll(".opt").forEach(e=>e.addEventListener("click",()=>{if(e.dataset.g==="plan")plan=e.dataset.v;else cycle=e.dataset.v;paint()}));d.querySelector(".no").onclick=()=>d.remove();d.querySelector(".yes").onclick=()=>post("plan",{plan,cycle}).then(()=>{$("#cur").textContent=plan+", billed "+cycle.toLowerCase();d.remove()})}`);
    case "profile":
      return shell(run, "Candidate profile", `<h1>Candidate profile</h1><label>Full name <input id=n></label>${[["Python experience", "py"], ["SQL experience", "sql"], ["Notice period", "np"]].map(([l, k]) => `<label id="l${k}">${l}</label><div class=dd id="${k}"><button aria-haspopup=listbox aria-labelledby="l${k} v${k}"><span id="v${k}">Select…</span></button></div>`).join("")}<p><button id=b>Save profile</button></p><div class=msg></div>`,
        `const Y=["Less than 1 year","1-2 years","3-5 years","More than 5 years"],O={py:Y,sql:Y,np:["Immediately","2 weeks","1 month","2 months","3 months"]},S={};for(const k in O){const r=$("#"+k);r.querySelector("button").onclick=()=>{if(r.querySelector("ul")){r.querySelector("ul").remove();return}document.querySelectorAll(".dd ul").forEach(u=>u.remove());const u=document.createElement("ul");u.setAttribute("role","listbox");O[k].forEach(t=>{const li=document.createElement("li");li.setAttribute("role","option");li.textContent=t;li.onclick=()=>{S[k]=t;$("#v"+k).textContent=t;u.remove()};u.append(li)});r.append(u)}}$("#b").onclick=()=>{if(!$("#n").value||!S.py||!S.sql||!S.np){$(".msg").textContent="Every field is required.";return}post("profile",{name:$("#n").value,...S}).then(()=>$("main").innerHTML="<h1>Profile saved</h1>")}`);
    case "shop":
      return shell(run, "Office shop", `<h1>Office shop</h1><p>Basket: <span id=k>0</span> items <a href="${at}/checkout">Go to checkout</a></p>${products.map(([n, p], i) => `<div class="card"><strong>${n}</strong><span>€${p}</span><button onclick="add(${i})">Add to basket</button></div>`).join("")}`,
        `const K="basket-${run}",B=JSON.parse(localStorage[K]||"{}");const paint=()=>$("#k").textContent=Object.values(B).reduce((a,b)=>a+b,0);paint();function add(i){B[i]=(B[i]||0)+1;localStorage[K]=JSON.stringify(B);paint()}`);
    case "checkout":
      return shell(run, "Checkout", `<h1>Checkout</h1><div id=items></div><label>Full name <input id=n></label><label>Email <input id=e type=email></label><label>Street and number <input id=s></label><label>City <input id=c></label><label>Country <select id=l><option value="">Choose a country</option>${["Austria", "Belgium", "France", "Germany", "Netherlands", "Spain"].map((c) => `<option>${c}</option>`).join("")}</select></label><label><input type=checkbox id=t> I accept the terms of sale</label><div class=msg></div><button id=b>Place order</button>`,
        `const K="basket-${run}",P=${JSON.stringify(products)},B=JSON.parse(localStorage[K]||"{}");const paint=()=>{$("#items").innerHTML=Object.keys(B).map(i=>"<div class=card><strong>"+P[i][0]+"</strong><label>Quantity <input type=number min=0 value="+B[i]+" data-i="+i+"></label></div>").join("")||"<p>Your basket is empty.</p>";document.querySelectorAll("[data-i]").forEach(x=>x.onchange=()=>{B[x.dataset.i]=+x.value;if(!+x.value)delete B[x.dataset.i];localStorage[K]=JSON.stringify(B);paint()})};paint();$("#b").onclick=()=>{const v={name:$("#n").value,email:$("#e").value,street:$("#s").value,city:$("#c").value,country:$("#l").value};if(!Object.keys(B).length||Object.values(v).some(x=>!x)){$(".msg").textContent="Fill in every field.";return}if(!$("#t").checked){$(".msg").textContent="Accept the terms of sale to continue.";return}post("order",{...v,items:B}).then(()=>{localStorage.removeItem(K);$("main").innerHTML="<h1>Thank you for your order</h1>"})}`);
    case "help":
      return shell(run, "Help centre", `<h1>Orders and returns</h1>${policy}`);
    case "plans":
      return shell(run, "Plans", `<h1>Plans</h1><ul>${Object.entries(plans).map(([k, p]) => `<li><a href="${at}/plans/${k}">${p.name}</a></li>`).join("")}</ul>`);
    case "inbox":
      return shell(run, "Inbox", `<h1>Inbox</h1><div id=l>${mails.map(([f, t], i) => `<div class="card" style="cursor:pointer" onclick="show(${i})"><strong>${f}</strong><span>${t}</span></div>`).join("")}</div>`,
        `const M=${JSON.stringify(mails)};function show(i){$("main").innerHTML="<h1>"+M[i][1]+"</h1><p>From "+M[i][0]+"</p><p>"+M[i][2]+"</p><button id=r>Reply</button> <button>Forward</button><div id=c></div>";$("#r").onclick=()=>{$("#c").innerHTML='<div class=dd contenteditable=true role=textbox aria-label="Message" style="border:1px solid #ccd3dc;min-height:80px;margin:10px 0"></div><button id=s>Send</button>';$("#s").onclick=()=>post("reply",{mail:i,text:$("#c [contenteditable]").innerText}).then(()=>$("main").innerHTML="<h1>Message sent</h1>")}}`);
    case "kettles":
      return shell(run, "Kettles", `<h1>Kettles</h1><label>Material <select id=m><option>All</option><option>Glass</option><option>Plastic</option><option>Steel</option></select></label><label>Sort by <select id=s><option>Name</option><option>Price</option><option>Rating</option></select></label><div id=l></div>`,
        `const K=${JSON.stringify(kettles)};const paint=()=>{const m=$("#m").value,s=$("#s").value;$("#l").innerHTML=K.map((k,i)=>[...k,i]).filter(k=>m==="All"||k[3]===m).sort((a,b)=>s==="Price"?a[1]-b[1]:s==="Rating"?b[2]-a[2]:0).map(k=>'<div class=card><strong>'+k[0]+'</strong><span>€'+k[1]+'</span><span>'+k[2]+' stars</span><span>'+k[3]+'</span><button aria-label="Save to wishlist" onclick="wish('+k[4]+',this)">♡</button></div>').join("")};paint();$("#m").onchange=paint;$("#s").onchange=paint;function wish(i,b){post("wish",{item:K[i][0]}).then(()=>{b.textContent="♥";b.setAttribute("aria-label","Saved to wishlist")})}`);
    case "expenses":
      return shell(run, "Expenses", `<h1>Expenses</h1><table><thead><tr><th>Date</th><th>What</th><th>Amount</th><th>Status</th></tr></thead><tbody>${expenses.map((e) => `<tr><td>${e[0]}</td><td>${e[1]}</td><td>€${e[2]}</td><td>${e[3]}</td></tr>`).join("")}</tbody></table>`);
    case "calendar":
      return shell(run, "Meetings", `<h1>Meetings this week</h1><div id=l></div><div id=f></div>`,
        `const M=${JSON.stringify(meetings)},D=["Monday","Tuesday","Wednesday","Thursday","Friday"],H=["09:00","10:00","11:00","13:00","14:00","15:00","16:00"];const sel=(id,l,o,v)=>"<label>"+l+" <select id="+id+">"+o.map(x=>"<option"+(x===v?" selected":"")+">"+x+"</option>").join("")+"</select></label>";const paint=()=>$("#l").innerHTML=M.map((m,i)=>"<div class=card><strong>"+m[0]+"</strong><span>"+m[1]+" "+m[2]+"</span><button onclick=edit("+i+")>Edit</button></div>").join("");paint();function edit(i){$("#f").innerHTML="<h2>Edit "+M[i][0]+"</h2>"+sel("d","Day",D,M[i][1])+sel("h","Time",H,M[i][2])+"<label><input type=checkbox id=n> Notify attendees</label><button id=b>Save meeting</button>";$("#b").onclick=()=>{const v={meeting:i,day:$("#d").value,time:$("#h").value,notify:$("#n").checked};post("meeting",v).then(()=>{M[i][1]=v.day;M[i][2]=v.time;paint();$("#f").innerHTML="<p>Meeting saved.</p>"})}}`);
    case "register":
      return shell(run, "Create an account", `<h1>Create an account</h1><div id=w></div>`,
        `const V={};const step1=()=>{$("#w").innerHTML='<p>Step 1 of 3</p><fieldset><legend>Account type</legend><label><input type=radio name=k value=Personal> Personal</label><label><input type=radio name=k value=Business> Business</label></fieldset><div id=x></div><button id=b>Continue</button>';document.querySelectorAll("[name=k]").forEach(r=>r.onchange=()=>$("#x").innerHTML=r.value==="Business"?"<label>Company name <input id=co></label><label>VAT number <input id=vat></label>":"");$("#b").onclick=()=>{const k=document.querySelector("[name=k]:checked");if(!k||(k.value==="Business"&&(!$("#co").value||!$("#vat").value)))return alertMsg("Complete this step first.");V.type=k.value;V.company=$("#co")?.value??"";V.vat=$("#vat")?.value??"";step2()}};const alertMsg=t=>{$(".msg")?.remove();$("#b").insertAdjacentHTML("beforebegin","<div class=msg>"+t+"</div>")};const step2=()=>{$("#w").innerHTML="<p>Step 2 of 3</p><label>Work email <input id=e type=email></label><label>Team size <select id=z><option value=''>Choose</option><option>1-9</option><option>10-49</option><option>50-249</option><option>250+</option></select></label><button id=b>Continue</button>";$("#b").onclick=()=>{if(!$("#e").value||!$("#z").value)return alertMsg("Complete this step first.");V.email=$("#e").value;V.size=$("#z").value;step3()}};const step3=()=>{$("#w").innerHTML="<p>Step 3 of 3</p><label>Username <input id=u></label><label><input type=checkbox id=t> I agree to the terms</label><label><input type=checkbox id=nl checked> Send me product news</label><button id=b>Create account</button>";$("#b").onclick=()=>{if(!$("#t").checked)return alertMsg("Agree to the terms to continue.");if($("#u").value==="northlab")return alertMsg("northlab is taken. Try northlab-hq.");post("register",{...V,user:$("#u").value,news:$("#nl").checked}).then(()=>$("main").innerHTML="<h1>Welcome</h1><p>Your account is ready.</p>")}};step1()`);
    case "zoo":
      return readFileSync(ZOO, "utf8").replace("</body>", `<script>{let was="";setInterval(()=>{const s=JSON.stringify(window.ZOO);if(s!==was){was=s;fetch("/t/${run}/log",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({type:"zoo",data:JSON.parse(s)})})}},200)}</script></body>`);
  }
  const plan = /^plans\/(basic|plus|max)$/.exec(path)?.[1] as keyof typeof plans | undefined;
  if (plan) return shell(run, `${plans[plan].name} plan`, `<h1>${plans[plan].name}</h1><table>${plans[plan].rows.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</table><p><a href="${at}/plans">All plans</a></p><button onclick="post('signup',{plan:'${plan}'}).then(()=>$('main').innerHTML='<h1>Trial started</h1>')">Start trial</button>`);
  return undefined;
}

export async function serveSite(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const html = (body: string) => (res.writeHead(200, { "content-type": "text/html; charset=utf-8" }), res.end(body), true);
  if (url.pathname === "/zoo/frame") return html(frame);
  if (url.pathname === "/zoo/frame2") return html(frame2);
  const m = /^\/t\/([\w-]+)\/(.*)$/.exec(url.pathname);
  if (!m) return false;
  const [, run, path] = m;
  if (path === "log" && req.method === "POST") {
    let raw = "";
    for await (const c of req) raw += c;
    logs.set(run, [...(logs.get(run) ?? []), JSON.parse(raw) as Entry]);
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
    return true;
  }
  const body = page(run, path, url.searchParams);
  if (body) return html(body);
  res.writeHead(404);
  res.end("not found");
  return true;
}
