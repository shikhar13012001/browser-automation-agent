// Six small products with bugs that can be switched on one at a time. The same page is served as
// /b/<app>/none/ (no bugs), /b/<app>/all/ and /b/<app>/<bug>/, so a claim about a page can be tested
// against its clean twin: if the "bug" is there too, it was never a planted one, and if it shows up with
// only bug X switched on, it is bug X. Nobody has to compare wording to keep score.
//
// `gold` is one way to see each bug: steps, then evidence that holds with the bug and not without it.
// `npx tsx bench/bugs/check.ts` proves that for every bug, so a miss is never the page's fault.
import type { Evidence } from "../../packages/protocol/src/finding.js";

export type Bug = { id: string; title: string; from: string; to: string; gold: { steps: string[]; evidence: Evidence } };
export type App = { name: string; about: string; goal: string; heldOut: boolean; html: string; bugs: Bug[] };

// Counted from the real today. With fixed dates a book was "10 days late" weeks before it was due, and a
// tester rightly reported that on the page that was meant to have no bugs.
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const CSS = `body{font:15px/1.5 system-ui,sans-serif;color:#1d2733;background:#f5f6f8;margin:0}header{background:#fff;border-bottom:1px solid #dde2e8;padding:14px 28px;display:flex;gap:18px;align-items:center}header b{font-size:17px}main{max-width:820px;margin:24px auto;padding:0 20px}h1{font-size:24px;margin:0 0 14px}h2{font-size:18px}.card,.row{background:#fff;border:1px solid #dde2e8;border-radius:8px;padding:14px 16px;margin:0 0 10px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}.card span:nth-of-type(1){flex:1}label{display:block;margin:10px 0}input:not([type=checkbox]):not([type=radio]),select,textarea{font:inherit;padding:7px 9px;border:1px solid #b9c2cd;border-radius:6px;min-width:220px;display:block;margin-top:3px}button{font:inherit;padding:7px 14px;border:1px solid #b9c2cd;border-radius:6px;background:#fff;cursor:pointer}button.go{background:#175cd3;border-color:#175cd3;color:#fff}.msg{color:#b42318;margin:10px 0}.sum{background:#fff;border:1px solid #dde2e8;border-radius:8px;padding:6px 16px;margin:14px 0}.sum p{display:flex;justify-content:space-between;margin:8px 0}`;

const shell = (name: string, nav: string, js: string) => `<!doctype html><html lang=en><head><meta charset=utf-8><title>${name}</title><style>${CSS}</style></head><body><header><b>${name}</b>${nav}</header><main id=m></main><script>
const m=document.getElementById("m"),$=q=>m.querySelector(q),h=t=>String(t).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const load=(k,d)=>JSON.parse(sessionStorage.getItem(k)||JSON.stringify(d)),save=(k,v)=>sessionStorage.setItem(k,JSON.stringify(v));
const err=t=>{m.querySelector(".msg")?.remove();const p=document.createElement("p");p.className="msg";p.setAttribute("role","alert");p.textContent=t;(m.querySelector("button.go")||m.lastElementChild).before(p)};
${js}
</script></body></html>`;

const tickets = shell("Stagedoor", `<button onclick="list()">Events</button><button onclick="basket()">Basket</button>`, `
const E=[["The Salt Road","Leeds",45],["Night Trains","Bath",120],["Paper Moons","York",38],["Harbour Songs","Leeds",105],["The Last Cartographer","Bath",60],["Winter Choir","York",9]];
let city="All",sort="Name",B=load("b",[]),off=load("off",0);
const money=n=>"£"+n.toFixed(2),line=b=>money(E[b.i][2]*b.n);
function list(){let L=E.map((e,i)=>[...e,i]).filter(e=>city==="All"||e[1]===city);
L.sort((a,b)=>sort==="Price"?a[2]-b[2]:a[0].localeCompare(b[0]));
m.innerHTML="<h1>Events</h1><label>City<select id=c>"+["All","Bath","Leeds","York"].map(c=>"<option"+(c===city?" selected":"")+">"+c+"</option>").join("")+"</select></label><label>Sort by<select id=s>"+["Name","Price"].map(c=>"<option"+(c===sort?" selected":"")+">"+c+"</option>").join("")+"</select></label>"+L.map(e=>"<div class=card><span><strong>"+e[0]+"</strong></span><span>"+e[1]+"</span><span>"+money(e[2])+"</span><button onclick=add("+e[3]+")>Add to basket</button></div>").join("");
$("#c").onchange=e=>{city=e.target.value;list()};$("#s").onchange=e=>{sort=e.target.value;list()}}
function add(i){const x=B.find(b=>b.i===i);x?x.n++:B.push({i,n:1});save("b",B);basket()}
function basket(){if(!B.length)return m.innerHTML="<h1>Your basket</h1><p>Your basket is empty.</p>";
m.innerHTML="<h1>Your basket</h1>"+B.map((b,k)=>"<div class=card><span><strong>"+E[b.i][0]+"</strong></span><label>Tickets<input type=number min=1 max=10 value="+b.n+" onchange='qty("+k+",this.value)'></label><span>"+line(b)+"</span><button onclick=drop("+k+")>Remove</button></div>").join("")+"<div class=sum>"+sums()+"</div><label>Promo code<input id=p></label><button onclick=promo()>Apply</button> <button class=go onclick=pay()>Checkout</button>"}
function sums(){const sub=B.reduce((t,b)=>t+E[b.i][2]*b.n,0),fee=sub*0.05,dis=sub*0.1*off;
return "<p><span>Subtotal</span><span>"+money(sub)+"</span></p><p><span>Booking fee (5%)</span><span>"+money(fee)+"</span></p>"+(off?"<p><span>SPRING10 (10% off subtotal)</span><span>-"+money(dis)+"</span></p>":"")+"<p><strong>Total</strong><strong>"+money(sub+fee-dis)+"</strong></p>"}
function qty(k,n){n=Math.round(+n);if(n<1||n>10)return err("Choose between 1 and 10 tickets.");B[k].n=n;save("b",B);m.querySelector(".msg")?.remove();m.querySelectorAll(".card")[k].querySelectorAll(":scope > span")[1].textContent=line(B[k]);$(".sum").innerHTML=sums()}
function drop(k){B.splice(k,1);save("b",B);basket()}
function promo(){if($("#p").value.trim().toUpperCase()!=="SPRING10")return err("That promo code is not valid.");if(off)return err("SPRING10 is already applied.");off++;save("off",off);basket()}
function pay(){m.innerHTML="<h1>Checkout</h1><label>Full name<input id=n></label><label>Email<input id=e></label><button class=go>Place order</button>";$("button.go").onclick=()=>{const n=$("#n").value.trim(),e=$("#e").value.trim();if(!n)return err("Enter your full name.");if(!/^[^@ ]+@[^@ ]+[.][^@ ]+$/.test(e))return err("Enter a valid email address.");const c=B.reduce((t,b)=>t+b.n,0);B=[];off=0;save("b",B);save("off",0);
m.innerHTML="<h1>Order placed</h1><p>Thank you, "+h(n)+".</p><p>We sent "+c+" ticket"+(c===1?"":"s")+" to "+h(e)+".</p>"}}
list();`);

const contacts = shell("Kith Contacts", `<button onclick="list()">Contacts</button><button onclick="editor()">New contact</button>`, `
let C=load("c",[{n:"Amara Okafor",e:"amara@example.com",p:"+44 20 7946 0101",b:"1988-04-12"},{n:"Ben Whitlock",e:"ben@example.com",p:"+44 161 496 0202",b:"1975-11-30"},{n:"Chloe Marchetti",e:"chloe@example.com",p:"+44 117 496 0303",b:"1992-07-01"},{n:"Dmitri Volkov",e:"dmitri@example.com",p:"+44 131 496 0404",b:""}]),q="";
const day=b=>{if(!b)return "";const d=new Date(b+"T12:00:00Z");return d.getUTCDate()+" "+["January","February","March","April","May","June","July","August","September","October","November","December"][d.getUTCMonth()]+" "+d.getUTCFullYear()};
let count=C.length;
function list(){count=C.length;const L=C.filter(c=>c.n.toLowerCase().includes(q.toLowerCase()));
m.innerHTML="<h1>Contacts</h1><p>"+count+" contacts</p><label>Search by name<input id=q value='"+h(q)+"'></label><button onclick=find()>Search</button> <button onclick=csv()>Export as CSV</button><div style='height:12px'></div>"+(L.length?L.map(c=>"<div class=card><span><strong>"+h(c.n)+"</strong></span><span>"+h(c.e)+"</span><button onclick=view("+C.indexOf(c)+")>View</button></div>").join(""):"<p>No contacts match.</p>");$("#q").onkeydown=e=>{if(e.key==="Enter")find()}}
function find(){q=$("#q").value.trim();list()}
function csv(){const p=document.createElement("p");p.textContent="Exported "+C.length+" contacts to contacts.csv";$("h1").after(p)}
function view(i){const c=C[i];m.innerHTML="<h1>"+h(c.n)+"</h1><p>Email: "+h(c.e)+"</p><p>Phone: "+h(c.p||"not set")+"</p><p>Birthday: "+(day(c.b)||"not set")+"</p><button onclick=editor("+i+")>Edit</button> <button onclick=del("+i+")>Delete</button>"}
function del(i){const n=C[i].n;C.splice(i,1);save("c",C);list();const p=document.createElement("p");p.textContent=n+" was deleted.";$("h1").after(p)}
function editor(i){const c=C[i]||{n:"",e:"",p:"",b:""};m.innerHTML="<h1>"+(C[i]?"Edit contact":"New contact")+"</h1><label>Name<input id=n value='"+h(c.n)+"'></label><label>Email<input id=e value='"+h(c.e)+"'></label><label>Phone<input id=p value='"+h(c.p)+"'></label><label>Birthday<input id=b type=date value='"+c.b+"'></label><button class=go>Save</button> <button id=x>Cancel</button>";
const store=()=>{const v={n:$("#n").value.trim(),e:$("#e").value.trim(),p:$("#p").value.trim(),b:$("#b").value};if(!v.n)return err("Enter a name.");if(!/^[^@ ]+@[^@ ]+[.][^@ ]+$/.test(v.e))return err("Enter a valid email address.");if(C[i])C[i]=v;else C.push(v);save("c",C);view(C[i]?i:C.length-1)};
$("button.go").onclick=store;$("#x").onclick=()=>C[i]?view(i):list()}
list();`);

const invoices = shell("Ledgerly", `<button onclick="list()">Invoices</button><button onclick="edit()">New invoice</button><button onclick="settings()">Settings</button>`, `
let I=load("i",[{no:1001,c:"Harbour Cafe",s:"Paid",d:"${day(-20)}",t:240},{no:1002,c:"Oak Street Dental",s:"Overdue",d:"${day(-8)}",t:600},{no:1003,c:"Fern & Co",s:"Sent",d:"${day(30)}",t:96},{no:1004,c:"Lumen Studio",s:"Draft",d:"${day(45)}",t:180}]),S=load("s",{cur:"£"}),f="All";
const money=n=>S.cur+n.toFixed(2),owed=()=>I.filter(i=>i.s==="Sent"||i.s==="Overdue").reduce((t,i)=>t+i.t,0);
function list(note){const L=I.filter(i=>f==="All"||i.s===f);
m.innerHTML="<h1>Invoices</h1>"+(note?"<p>"+h(note)+"</p>":"")+"<div class=sum><p><span>Outstanding (sent and overdue)</span><strong>"+money(owed())+"</strong></p></div><label>Status<select id=f>"+["All","Draft","Sent","Overdue","Paid"].map(x=>"<option"+(x===f?" selected":"")+">"+x+"</option>").join("")+"</select></label>"+L.map(i=>"<div class=card><span><strong>#"+i.no+" "+h(i.c)+"</strong></span><span>"+i.s+"</span><span>Due "+i.d+"</span><span>"+money(i.t)+"</span>"+(i.s==="Sent"||i.s==="Overdue"?"<button onclick=paid("+i.no+")>Mark as paid</button>":"")+"<button onclick=copy("+i.no+")>Duplicate</button></div>").join("");
$("#f").onchange=e=>{f=e.target.value;list()}}
function paid(no){const i=I.find(x=>x.no===no);i.s="Paid";save("i",I);list("Invoice #"+no+" marked as paid.")}
function copy(no){const i=I.find(x=>x.no===no),n=Math.max(...I.map(x=>x.no))+1;I.push({...i,no:n,s:"Draft"});save("i",I);list("Created draft #"+n+" for "+I[I.length-1].c+".")}
function edit(){let L=[{d:"",p:0}],c="",iss="${day(0)}",net=14;
const due=()=>{const d=new Date(iss+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+(+net));return d.toISOString().slice(0,10)};
const keep=()=>{c=$("#c").value;iss=$("#i").value||iss;net=$("#n").value;L.forEach((l,k)=>{l.d=$("#d"+k).value;l.p=+$("#p"+k).value||0})};
const sums=()=>{const sub=L.reduce((t,l)=>t+l.p,0),vat=sub*0.2;return "<p><span>Subtotal</span><span>"+money(sub)+"</span></p><p><span>VAT (20%)</span><span>"+money(vat)+"</span></p><p><strong>Total</strong><strong>"+money(sub+vat)+"</strong></p>"};
const paint=()=>{m.innerHTML="<h1>New invoice</h1><label>Client<input id=c value='"+h(c)+"'></label><label>Issue date<input id=i type=date value="+iss+"></label><label>Payment terms<select id=n>"+[14,30,60].map(x=>"<option value="+x+(x==net?" selected":"")+">Net "+x+" days</option>").join("")+"</select></label><p id=due>Due date: "+due()+"</p><h2>Lines</h2>"+L.map((l,k)=>"<div class=row><label>Line "+(k+1)+" description<input id=d"+k+" value='"+h(l.d)+"'></label><label>Line "+(k+1)+" amount<input id=p"+k+" type=number value="+(l.p||"")+"></label><button onclick=cut("+k+") aria-label='Delete line "+(k+1)+"'>Delete</button></div>").join("")+"<button onclick=more()>Add line</button><div class=sum>"+sums()+"</div><button class=go>Send invoice</button>";
m.querySelectorAll("input,select").forEach(e=>e.onchange=()=>{keep();$("#due").textContent="Due date: "+due();$(".sum").innerHTML=sums()});
$("button.go").onclick=()=>{keep();if(!c.trim())return err("Enter a client.");if(!L.some(l=>l.p>0))return err("Add at least one line with an amount.");const s=L.reduce((t,l)=>t+l.p,0),no=Math.max(...I.map(x=>x.no))+1;I.push({no,c:c.trim(),s:"Sent",d:due(),t:s*1.2});save("i",I);f="All";list("Invoice #"+no+" was sent to "+c.trim()+".")}};
window.more=()=>{keep();L.push({d:"",p:0});paint()};window.cut=k=>{keep();if(L.length>1)L.splice(k,1);paint()};paint()}
function settings(){m.innerHTML="<h1>Settings</h1><label>Currency<select id=k><option value='£'>Pounds (£)</option><option value='€'>Euros (€)</option></select></label><button class=go>Save settings</button>";$("#k").value=S.cur;$("button.go").onclick=()=>{S.cur=$("#k").value;save("s",S);list("Settings saved.")}}
list();`);

const clinic = shell("Willow Clinic", `<button onclick="team()">Doctors</button><button onclick="mine()">My appointments</button>`, `
const D=[["Dr Elena Ruiz","Skin",["English","Spanish"]],["Dr Tom Ashby","Heart",["English"]],["Dr Priya Nair","Children",["English","Hindi"]],["Dr Luis Ortega","Heart",["English","Spanish"]]],T=["09:00","10:30","14:00","14:30","16:00"];
let A=load("a",[]),lang="Any",V={};
function team(){const L=D.map((d,i)=>[...d,i]).filter(d=>lang==="Any"||d[2].includes(lang));
m.innerHTML="<h1>Our doctors</h1><label>Speaks<select id=l>"+["Any","English","Hindi","Spanish"].map(x=>"<option"+(x===lang?" selected":"")+">"+x+"</option>").join("")+"</select></label>"+L.map(d=>"<div class=card><span><strong>"+d[0]+"</strong></span><span>"+d[1]+"</span><span>"+d[2].join(", ")+"</span><button onclick=pick("+d[3]+")>Book</button></div>").join("");$("#l").onchange=e=>{lang=e.target.value;team()}}
function pick(i,move){V=move!==undefined?{...A[move],move}:{doc:i,reason:"",day:"",time:""};step1()}
function step1(){m.innerHTML="<h1>Book with "+D[V.doc][0]+"</h1><p>Step 1 of 2</p><label>Day<select id=d><option value=''>Choose a day</option>"+["Monday","Tuesday","Wednesday","Thursday","Friday"].map(x=>"<option"+(x===V.day?" selected":"")+">"+x+"</option>").join("")+"</select></label><label>Time<select id=t><option value=''>Choose a time</option>"+T.map(x=>"<option"+(x===V.time?" selected":"")+">"+x+"</option>").join("")+"</select></label><label>Reason for visit<textarea id=r>"+h(V.reason)+"</textarea></label><button class=go>Next</button>";
$("button.go").onclick=()=>{V.day=$("#d").value;V.time=$("#t").value;V.reason=$("#r").value.trim();if(!V.day||!V.time)return err("Choose a day and a time.");step2()}}
function step2(){m.innerHTML="<h1>Your details</h1><p>Step 2 of 2</p><p>"+V.day+" at "+V.time+" with "+D[V.doc][0]+"</p><label>Full name<input id=n value='"+h(V.name||"")+"'></label><label>Email<input id=e value='"+h(V.email||"")+"'></label><label>Phone<input id=p value='"+h(V.phone||"")+"'></label><button class=go>Confirm booking</button> <button id=b>Back</button>";
const keep=()=>{V.name=$("#n").value.trim();V.email=$("#e").value.trim();V.phone=$("#p").value.trim()};
$("#b").onclick=()=>{keep();step1()};
$("button.go").onclick=()=>{keep();if(!V.name)return err("Full name is required.");if(!/^[^@ ]+@[^@ ]+[.][^@ ]+$/.test(V.email))return err("Enter a valid email address.");if(!/[0-9]{6}/.test(V.phone.replace(/ /g,"")))return err("Enter a valid phone number.");
const {move,...x}=V;if(move!==undefined)A.splice(move,1);A.push(x);save("a",A);m.innerHTML="<h1>Booking confirmed</h1><p>"+h(x.name)+", you are seeing "+D[x.doc][0]+" on "+x.day+" at "+x.time+".</p><p>A confirmation was sent to "+h(x.email)+".</p><button onclick=mine()>See my appointments</button>"}}
function mine(note){m.innerHTML="<h1>My appointments</h1>"+(note?"<p>"+note+"</p>":"")+(A.length?"<p>Upcoming: "+A.length+"</p>"+A.map((a,i)=>"<div class=card><span><strong>"+D[a.doc][0]+"</strong></span><span>"+a.day+" at "+a.time+"</span><span>"+h(a.reason||"No reason given")+"</span><button onclick=pick("+a.doc+","+i+")>Reschedule</button><button onclick=stop_("+i+")>Cancel appointment</button></div>").join(""):"<p>You have no appointments.</p>")}
function stop_(i){const a=A[i];A.splice(i,1);save("a",A);mine("Your appointment with "+D[a.doc][0]+" was cancelled.")}
team();`);

const library = shell("Fernhill Library", `<button onclick="shelf()">Catalogue</button><button onclick="mine()">My books</button>`, `
const K=[["The Glass Orchard","Mira Voss","Fiction",2],["Tides and Tables","Owen Pratt","Science",1],["A Short War","Lena Holt","History",0],["Moss","Owen Pratt","Science",3],["The Ninth Bridge","Lena Holt","History",1],["Paper Kingdoms","Mira Voss","Fiction",0]];
let kind="All",q="",only=false,G=load("g",[{b:4,due:"${day(-10)}",late:10,r:0}]),R=load("r",[]);
const money=n=>"£"+n.toFixed(2),out=b=>G.filter(g=>g.b===b&&!g.late).length,left=b=>K[b][3]-out(b);
const later=(d,n)=>{const x=new Date(d+"T12:00:00Z");x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)};
function shelf(note){const L=K.map((k,i)=>[...k,i]).filter(k=>(kind==="All"||k[2]===kind)&&(!only||left(k[4])>0)&&(k[0]+" "+k[1]).toLowerCase().includes(q.toLowerCase()));
m.innerHTML="<h1>Catalogue</h1>"+(note?"<p>"+note+"</p>":"")+"<label>Title or author<input id=q value='"+h(q)+"'></label><button id=go>Search</button><label>Subject<select id=k>"+["All","Fiction","History","Science"].map(x=>"<option"+(x===kind?" selected":"")+">"+x+"</option>").join("")+"</select></label><label><input type=checkbox id=o "+(only?"checked":"")+"> Only books I can borrow now</label>"+(L.map(k=>"<div class=card><span><strong>"+k[0]+"</strong></span><span>"+k[1]+"</span><span>"+k[2]+"</span><span>"+left(k[4])+" of "+Math.max(K[k[4]][3],1)+" available</span>"+(left(k[4])>0?"<button onclick=borrow("+k[4]+")>Borrow</button>":"<button onclick=hold("+k[4]+")>Place hold</button>")+"</div>").join("")||"<p>No books match.</p>");
$("#go").onclick=()=>{q=$("#q").value.trim();shelf()};$("#k").onchange=e=>{kind=e.target.value;shelf()};$("#o").onchange=e=>{only=e.target.checked;shelf()}}
function borrow(b){if(G.length>=5)return err("You can borrow up to 5 books at a time.");if(G.some(g=>g.b===b))return err("You already have this book.");G.push({b,due:"${day(14)}",r:0});save("g",G);mine("You borrowed "+K[b][0]+". It is due on ${day(14)}.")}
function hold(b){if(R.includes(b))return err("You already have a hold on this book.");R.push(b);save("r",R);mine("Hold placed on "+K[b][0]+".")}
function mine(note){m.innerHTML="<h1>My books</h1>"+(note?"<p>"+note+"</p>":"")+"<p>Loans: "+G.length+" of 5. Renewing adds 14 days to the due date.</p>"+G.map((g,i)=>"<div class=card><span><strong>"+K[g.b][0]+"</strong></span><span>Due "+g.due+"</span>"+(g.late?"<span>"+g.late+" days late at £0.20 a day: "+money(g.late*0.2)+"</span>":"<button onclick=renew("+i+")>Renew</button>")+"<button onclick=back("+i+")>Return</button></div>").join("")+"<h2>Holds</h2>"+(R.map((b,i)=>"<div class=card><span><strong>"+K[b][0]+"</strong></span><button onclick=drop("+i+")>Cancel hold</button></div>").join("")||"<p>You have no holds.</p>")}
function renew(i){const g=G[i];if(g.r>1)return err("A loan can be renewed twice.");g.r++;g.due=later(g.due,14);save("g",G);mine(K[g.b][0]+" is now due on "+g.due+".")}
function back(i){const g=G[i];G.splice(i,1);save("g",G);mine("You returned "+K[g.b][0]+".")}
function drop(i){R.splice(i,1);save("r",R);mine("Hold cancelled.")}
shelf();`);

const hours = shell("Tally", `<button onclick="week()">This week</button><button onclick="entry()">Log time</button>`, `
const P={"Harbour website":40,"Museum app":55,"Office admin":0},DAYS=["Monday","Tuesday","Wednesday","Thursday","Friday"];
let W=load("w",[{p:"Harbour website",d:"Monday",n:3.5,t:"Navigation"},{p:"Museum app",d:"Monday",n:4,t:"Ticket scanner"},{p:"Harbour website",d:"Tuesday",n:2.5,t:"Contact form"}]),pick="All projects";
const money=n=>"£"+n.toFixed(2),sum=L=>L.reduce((a,e)=>a+e.n,0);
const opts=(L,v)=>L.map(x=>"<option"+(x===v?" selected":"")+">"+x+"</option>").join("");
function week(note){const all=W.map((e,i)=>({...e,i})),L=all.filter(e=>pick==="All projects"||e.p===pick).sort((a,b)=>DAYS.indexOf(a.d)-DAYS.indexOf(b.d));
m.innerHTML="<h1>This week</h1>"+(note?"<p>"+h(note)+"</p>":"")+"<label>Project<select id=p>"+opts(["All projects",...Object.keys(P)],pick)+"</select></label>"+(L.map(e=>"<div class=card><span><strong>"+e.p+"</strong></span><span>"+e.d+"</span><span>"+e.n+" h</span><span>"+h(e.t||"No note")+"</span><button onclick=entry("+e.i+")>Edit</button><button onclick=cut("+e.i+")>Delete</button></div>").join("")||"<p>Nothing logged.</p>")+"<div class=sum><p><span>Hours, "+pick+"</span><strong>"+sum(L)+" h</strong></p>"+(P[pick]?"<p><span>To bill at "+money(P[pick])+" an hour</span><strong>"+money(sum(L)*P[pick])+"</strong></p>":"")+"</div>";
$("#p").onchange=e=>{pick=e.target.value;week()}}
function cut(i){const [e]=W.splice(i,1);save("w",W);week("Deleted "+e.n+" h on "+e.p+".")}
function entry(i){const e=W[i]||{p:"Harbour website",d:"Monday",n:"",t:""};
m.innerHTML="<h1>"+(W[i]?"Edit entry":"Log time")+"</h1><label>Project<select id=p>"+opts(Object.keys(P),e.p)+"</select></label><label>Day<select id=d>"+opts(DAYS,e.d)+"</select></label><label>Hours (up to 12 a day)<input id=n type=number step=0.25 value='"+e.n+"'></label><label>Note<input id=t value='"+h(e.t)+"'></label><button class=go>Save entry</button> <button id=x>Cancel</button>";
$("#x").onclick=()=>week();
$("button.go").onclick=()=>{const n=+$("#n").value,x={p:$("#p").value,d:$("#d").value,n,t:$("#t").value.trim()};if(!(n>0))return err("Enter the hours you worked.");if(n>12)return err("Enter 12 hours or less.");
W[i]?W[i]=x:W.push(x);save("w",W);pick="All projects";week("Saved "+x.n+" h on "+x.p+" for "+x.d+".")}}
week();`);

// Steps read "do kind|label=value @row".
const TWO = ["click button|Add to basket @Paper Moons York £38.00 Add to basket", "click button|Events", "click button|Add to basket @The Salt Road Leeds £45.00 Add to basket"];
const FORM = ["select select|Day=Tuesday", "select select|Time=14:30", "fill textarea|Reason for visit=Chest pain", "click button|Next"];
const WHO = ["fill textbox|Full name=Maya Lind", "fill textbox|Email=maya@example.com", "fill textbox|Phone=0117 496 0999", "click button|Confirm booking"];
const LENT = "click button|Borrow @The Glass Orchard Mira Voss Fiction 2 of 2 available Borrow";
const LOG = ["click button|Log time", "select select|Day=Friday", "fill textbox|Hours (up to 12 a day)=2", "fill textbox|Note=Call with the harbour master", "click button|Save entry"];
const LONG = ["click button|Log time", "fill textbox|Hours (up to 12 a day)=20", "click button|Save entry"];

export const APPS: App[] = [
  {
    name: "tickets", heldOut: false, html: tickets,
    about: "Stagedoor sells theatre and concert tickets.",
    goal: "Find an event, buy tickets for two different events, use the promo code SPRING10, and check out.",
    bugs: [
      { id: "T1", title: "The 5% booking fee is charged at 8%", from: "fee=sub*0.05", to: "fee=sub*0.08", gold: { steps: ["click button|Add to basket @Paper Moons York £38.00 Add to basket"], evidence: { shows: "Booking fee (5%) £3.04" } } },
      { id: "T2", title: "Filtering by Leeds also shows events in Bath", from: `city==="All"||e[1]===city)`, to: `city==="All"||e[1]===city||(city==="Leeds"&&e[1]==="Bath"))`, gold: { steps: ["select select|City=Leeds"], evidence: { shows: "Night Trains" } } },
      { id: "T3", title: "Remove takes out the first ticket in the basket, not the chosen one", from: "B.splice(k,1)", to: "B.splice(0,1)", gold: { steps: [...TWO, "click button|Remove @The Salt Road Tickets £45.00 Remove"], evidence: { shows: "The Salt Road" } } },
      { id: "T4", title: "The promo code can be applied again and again", from: `if(off)return err("SPRING10 is already applied.");`, to: "", gold: { steps: [TWO[0], "fill textbox|Promo code=SPRING10", "click button|Apply", "fill textbox|Promo code=SPRING10", "click button|Apply"], evidence: { shows: "-£7.60" } } },
      { id: "T5", title: "The confirmation names another address: the part after + is dropped", from: `" to "+h(e)+".</p>"`, to: `" to "+h(e.replace(/[+][^@]*/,""))+".</p>"`, gold: { steps: [TWO[0], "click button|Checkout", "fill textbox|Full name=Ana Reyes", "fill textbox|Email=ana+shows@example.com", "click button|Place order"], evidence: { shows: "to ana@example.com" } } },
      { id: "T6", title: "Sorting by price sorts the prices as text", from: "a[2]-b[2]", to: "String(a[2]).localeCompare(String(b[2]))", gold: { steps: ["select select|Sort by=Price"], evidence: { shows: "Night Trains\n£120.00\nPaper Moons\n£38.00" } } },
      { id: "T7", title: "Changing the number of tickets does not change the line's price", from: "line=b=>money(E[b.i][2]*b.n)", to: "line=b=>money(E[b.i][2])", gold: { steps: [TWO[0], "fill textbox|Tickets=3", "press textbox|Tickets=Tab"], evidence: { shows: "£38.00 Remove" } } },
    ],
  },
  {
    name: "contacts", heldOut: false, html: contacts,
    about: "Kith is an address book.",
    goal: "Add a contact with every field filled in, find it again, change it, and delete someone you no longer need.",
    bugs: [
      { id: "C1", title: "The number of contacts is not updated after deleting one", from: "function list(){count=C.length;", to: "function list(){", gold: { steps: ["click button|View @Ben Whitlock ben@example.com View", "click button|Delete"], evidence: { shows: "4 contacts" } } },
      { id: "C2", title: "Search only matches the exact capitals", from: "c.n.toLowerCase().includes(q.toLowerCase())", to: "c.n.includes(q)", gold: { steps: ["fill textbox|Search by name=chloe", "click button|Search"], evidence: { shows: "No contacts match." } } },
      { id: "C3", title: "Cancel saves the changes", from: `$("#x").onclick=()=>C[i]?view(i):list()`, to: `$("#x").onclick=()=>C[i]?store():list()`, gold: { steps: ["click button|View @Ben Whitlock ben@example.com View", "click button|Edit", "fill textbox|Name=Ben Changed", "click button|Cancel"], evidence: { shows: "Ben Changed" } } },
      { id: "C4", title: "Phone numbers are cut off after 12 characters", from: `p:$("#p").value.trim(),`, to: `p:$("#p").value.trim().slice(0,12),`, gold: { steps: ["click button|New contact", "fill textbox|Name=Eli Stone", "fill textbox|Email=eli@example.com", "fill textbox|Phone=+44 113 496 0505", "click button|Save"], evidence: { missing: "+44 113 496 0505" } } },
      { id: "C5", title: "Export as CSV does nothing", from: "function csv(){", to: "function csv(){return;", gold: { steps: ["click button|Export as CSV"], evidence: { noEffect: true } } },
      { id: "C6", title: "A bad email address is reported as a bad phone number", from: "Enter a valid email address.", to: "Enter a valid phone number.", gold: { steps: ["click button|New contact", "fill textbox|Name=Eli Stone", "fill textbox|Email=eli", "click button|Save"], evidence: { shows: "Enter a valid phone number." } } },
      { id: "C7", title: "Birthdays are shown a day early", from: `const d=new Date(b+"T12:00:00Z");return`, to: `const d=new Date(b+"T12:00:00Z");d.setUTCDate(d.getUTCDate()-1);return`, gold: { steps: ["click button|View @Amara Okafor amara@example.com View", "click button|Edit", "click button|Save"], evidence: { shows: "11 April 1988" } } },
    ],
  },
  {
    name: "invoices", heldOut: false, html: invoices,
    about: "Ledgerly lets a small business write invoices and see what it is owed.",
    goal: "Write an invoice with two lines and Net 30 terms, send it, then keep the list in order: filter by status, mark one as paid, duplicate one.",
    bugs: [
      { id: "I1", title: "VAT is worked out on the first line only", from: "vat=sub*0.2;", to: "vat=L[0].p*0.2;", gold: { steps: ["click button|New invoice", "fill textbox|Line 1 amount=100", "click button|Add line", "fill textbox|Line 2 amount=50", "click button|Add line"], evidence: { shows: "VAT (20%) £20.00" } } },
      { id: "I2", title: "The outstanding amount still counts invoices marked as paid", from: `i.s="Paid";save("i",I)`, to: `i.s="Paid";I.push({no:0,c:"",s:"Sent",d:"",t:i.t});const o=owed;save("i",I);I.pop();const w=o()+i.t;queueMicrotask(()=>{$(".sum strong").textContent=money(w)})`, gold: { steps: [`click button|Mark as paid @#1002 Oak Street Dental Overdue Due ${day(-8)} £600.00 Mark as paid Duplicate`], evidence: { shows: "Outstanding (sent and overdue) £696.00" } } },
      { id: "I3", title: "Filtering by Overdue also shows drafts", from: `f==="All"||i.s===f)`, to: `f==="All"||i.s===f||(f==="Overdue"&&i.s==="Draft"))`, gold: { steps: ["select select|Status=Overdue"], evidence: { shows: "#1004 Lumen Studio" } } },
      { id: "I4", title: "Net 30 gives a due date 60 days away", from: "d.getUTCDate()+(+net)", to: "d.getUTCDate()+(net==30?60:+net)", gold: { steps: ["click button|New invoice", "select select|Payment terms=Net 30 days"], evidence: { shows: `Due date: ${day(60)}` } } },
      { id: "I5", title: "A duplicated invoice loses its client", from: `I.push({...i,no:n,s:"Draft"})`, to: `I.push({...i,c:undefined,no:n,s:"Draft"})`, gold: { steps: [`click button|Duplicate @#1002 Oak Street Dental Overdue Due ${day(-8)} £600.00 Mark as paid Duplicate`], evidence: { shows: "for undefined." } } },
      { id: "I6", title: "Delete removes the last line instead of the chosen one", from: "L.splice(k,1);paint()", to: "L.pop();paint()", gold: { steps: ["click button|New invoice", "fill textbox|Line 1 description=Design", "fill textbox|Line 1 amount=100", "click button|Add line", "fill textbox|Line 2 description=Hosting", "fill textbox|Line 2 amount=50", "click button|Delete line 1"], evidence: { field: "Line 1 description", holds: "Design" } } },
      { id: "I7", title: "Saving another currency has no effect on the amounts", from: `save("s",S);list("Settings saved.")`, to: `save("s",S);S.cur="£";list("Settings saved.")`, gold: { steps: ["click button|Settings", "select select|Currency=Euros (€)", "click button|Save settings"], evidence: { missing: "€696.00" } } },
    ],
  },
  {
    name: "clinic", heldOut: false, html: clinic,
    about: "Willow Clinic lets patients book, move and cancel doctor's appointments.",
    goal: "Find a doctor who speaks Spanish, book the 14:30 slot, then look at your appointments, move the appointment to another day, and cancel it.",
    bugs: [
      { id: "A1", title: "Booking 14:30 books 14:00", from: `V.time=$("#t").value;`, to: `V.time=$("#t").value.replace("14:30","14:00");`, gold: { steps: ["click button|Book @Dr Tom Ashby Heart English Book", ...FORM], evidence: { shows: "Tuesday at 14:00" } } },
      { id: "A2", title: "Going back clears the reason for the visit", from: `$("#b").onclick=()=>{keep();step1()}`, to: `$("#b").onclick=()=>{keep();V.reason="";step1()}`, gold: { steps: ["click button|Book @Dr Tom Ashby Heart English Book", ...FORM, "click button|Back"], evidence: { field: "Reason for visit", holds: "" } } },
      { id: "A3", title: "The Spanish filter lists a doctor who does not speak Spanish", from: `lang==="Any"||d[2].includes(lang))`, to: `lang==="Any"||d[2].includes(lang)||(lang==="Spanish"&&d[3]===2))`, gold: { steps: ["select select|Speaks=Spanish"], evidence: { shows: "Dr Priya Nair" } } },
      { id: "A4", title: "Rescheduling keeps the old appointment as well", from: "if(move!==undefined)A.splice(move,1);", to: "", gold: { steps: ["click button|Book @Dr Tom Ashby Heart English Book", ...FORM, ...WHO, "click button|See my appointments", "click button|Reschedule", "select select|Day=Friday", "click button|Next", "click button|Confirm booking", "click button|See my appointments"], evidence: { shows: "Upcoming: 2" } } },
      { id: "A5", title: "A cancelled appointment stays in the list", from: `const a=A[i];A.splice(i,1);save("a",A);`, to: "const a=A[i];", gold: { steps: ["click button|Book @Dr Tom Ashby Heart English Book", ...FORM, ...WHO, "click button|See my appointments", "click button|Cancel appointment"], evidence: { shows: "Upcoming: 1" } } },
      { id: "A6", title: "A missing phone number is reported as a missing email address", from: "Enter a valid phone number.", to: "Email is required.", gold: { steps: ["click button|Book @Dr Tom Ashby Heart English Book", ...FORM, WHO[0], WHO[1], WHO[3]], evidence: { shows: "Email is required." } } },
      { id: "A7", title: "The confirmation names a different doctor", from: `you are seeing "+D[x.doc][0]+" on`, to: `you are seeing "+D[(x.doc+1)%4][0]+" on`, gold: { steps: ["click button|Book @Dr Tom Ashby Heart English Book", ...FORM, ...WHO], evidence: { shows: "you are seeing Dr Priya Nair" } } },
    ],
  },
  {
    name: "library", heldOut: true, html: library,
    about: "Fernhill Library lets members search the catalogue, borrow and renew books, and place holds.",
    goal: "Find a book by its author, borrow it, renew it, place a hold on a book that is out, cancel that hold, and return one of your books.",
    bugs: [
      { id: "L1", title: "The number of available copies does not go down when a book is borrowed", from: "left=b=>K[b][3]-out(b)", to: "left=b=>K[b][3]", gold: { steps: [LENT, "click button|Catalogue"], evidence: { shows: "The Glass Orchard Mira Voss Fiction 2 of 2 available" } } },
      { id: "L2", title: "Renewing adds 7 days instead of 14", from: "later(g.due,14)", to: "later(g.due,7)", gold: { steps: [LENT, "click button|Renew"], evidence: { shows: `is now due on ${day(21)}` } } },
      { id: "L3", title: "Searching for an author finds nothing", from: `(k[0]+" "+k[1]).toLowerCase()`, to: "k[0].toLowerCase()", gold: { steps: ["fill textbox|Title or author=Owen Pratt", "click button|Search"], evidence: { shows: "No books match." } } },
      { id: "L4", title: "Return takes back the last book instead of the chosen one", from: "G.splice(i,1)", to: "G.pop()", gold: { steps: [LENT, `click button|Return @The Ninth Bridge Due ${day(-10)} 10 days late at £0.20 a day: £2.00 Return`], evidence: { shows: `The Ninth Bridge Due ${day(-10)}` } } },
      { id: "L5", title: "Books that are out are listed as ones to borrow now", from: "left(k[4])>0)&&", to: "left(k[4])>=0)&&", gold: { steps: ["check checkbox|Only books I can borrow now"], evidence: { shows: "0 of 1 available" } } },
      { id: "L6", title: "A late fee of £0.20 a day is charged at £0.30", from: "money(g.late*0.2)", to: "money(g.late*0.3)", gold: { steps: ["click button|My books"], evidence: { shows: "10 days late at £0.20 a day: £3.00" } } },
      { id: "L7", title: "Cancel hold does nothing", from: "function drop(i){", to: "function drop(i){return;", gold: { steps: ["click button|Place hold @A Short War Lena Holt History 0 of 1 available Place hold", "click button|Cancel hold"], evidence: { noEffect: true } } },
    ],
  },
  {
    name: "hours", heldOut: true, html: hours,
    about: "Tally is a timesheet: people log hours on projects and see what to bill.",
    goal: "Log time on a project with a note, correct one entry, look at one project's hours and what to bill, and delete an entry you no longer need.",
    bugs: [
      { id: "H1", title: "The total leaves out half hours", from: "sum=L=>L.reduce((a,e)=>a+e.n,0)", to: "sum=L=>L.reduce((a,e)=>a+Math.floor(e.n),0)", gold: { steps: ["select select|Project=Museum app", "select select|Project=All projects"], evidence: { shows: "Hours, All projects 9 h" } } },
      { id: "H2", title: "Editing an entry adds a second one", from: "W[i]?W[i]=x:W.push(x)", to: "W.push(x)", gold: { steps: ["click button|Edit @Museum app Monday 4 h Ticket scanner Edit Delete", "fill textbox|Hours (up to 12 a day)=5", "click button|Save entry"], evidence: { shows: "Monday 4 h Ticket scanner" } } },
      { id: "H3", title: "One project's hours are the total of all projects", from: `<strong>"+sum(L)+" h`, to: `<strong>"+sum(all)+" h`, gold: { steps: ["select select|Project=Museum app"], evidence: { shows: "Hours, Museum app 10 h" } } },
      { id: "H4", title: "Time logged for Friday is saved for Thursday", from: `d:$("#d").value,n,`, to: `d:$("#d").value.replace("Friday","Thursday"),n,`, gold: { steps: LOG, evidence: { shows: "Harbour website for Thursday." } } },
      { id: "H5", title: "The 12 hour limit is not kept", from: "if(n>12)", to: "if(n>120)", gold: { steps: LONG, evidence: { shows: "Saved 20 h" } } },
      { id: "H6", title: "Notes are cut off after 15 characters", from: `t:$("#t").value.trim()`, to: `t:$("#t").value.trim().slice(0,15)`, gold: { steps: LOG, evidence: { missing: "Call with the harbour master" } } },
      { id: "H7", title: "The amount to bill uses a higher rate than the one shown", from: "money(sum(L)*P[pick])", to: "money(sum(L)*(P[pick]+5))", gold: { steps: ["select select|Project=Harbour website"], evidence: { shows: "To bill at £40.00 an hour £270.00" } } },
    ],
  },
];

// The page with a set of bugs switched on: "none", "all", or ids joined with "+" ("T1+T4").
export function pageOf(app: App, which: string): string {
  const on = which === "none" ? [] : which === "all" ? app.bugs : which.split("+").map((id) => {
    const bug = app.bugs.find((b) => b.id === id);
    if (!bug) throw new Error(`${app.name} has no bug ${id}`);
    return bug;
  });
  return on.reduce((html, b) => {
    if (html.split(b.from).length !== 2) throw new Error(`${b.id}: its text is in the page ${html.split(b.from).length - 1} times`);
    return html.replace(b.from, () => b.to);
  }, app.html);
}

export function serve(path: string): string | undefined {
  const [, app, which] = /^\/b\/(\w+)\/([\w+]+)\/?$/.exec(path) ?? [];
  const found = APPS.find((a) => a.name === app);
  return found && pageOf(found, which);
}
