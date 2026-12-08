localStorage.removeItem('authToken');
let sessionMarker = null;
const apiFetch = (url, options={}) => { const headers = new Headers(options.headers || {}); headers.delete('Authorization'); return fetch(url,{...options,headers,credentials:'same-origin'}); };
const $ = s => document.querySelector(s);
const peso = n => "₱" + (+n || 0).toLocaleString();
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;"
}[c]));
const fd = d => {
    const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(d);
    return m ? `${m[2]}/${m[3]}/${m[1].slice(2)}` : esc(d);
};
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
const uid = () => Date.now() + Math.floor(Math.random() * 1000);

const store = {
    get: k => {
        if(k === "authToken") return sessionMarker;
        try { return JSON.parse(localStorage.getItem(k)); }
        catch { return null; }
    },
    set: (k, v) => {
        if(k === "authToken") { sessionMarker=v; return; }
        try { localStorage.setItem(k, JSON.stringify(v)); }
        catch (e) { console.error(e); }
    }
};

const ROLES = {
    student: "Student",
    adviser: "Adviser",
    admin: "Admin",
    treasurer: "Treasurer"
};

const user = () => {
    const u = store.get("user");
    return u && ROLES[u.role]
        ? u
        : { name: "Student", role: "student" };
};
const loggedIn = () => {
    const u = store.get("user");
    return !!(u && ROLES[u.role]);
};
const staff = () => user().role !== "student";
const isApprover = () => ["admin", "adviser"].includes(user().role);

const EDIT = {
    collections: ["treasurer"],
    exp: ["treasurer", "admin"],
    budget: ["admin"],
    projects: ["admin"],
    future: ["admin"],
    college: ["admin"]
};
const canEdit = k => (EDIT[k] || []).includes(user().role);
const canTouch = (k, r) =>
    canEdit(k) && (user().role === "admin" || r.status !== "Published");

function seed() {
    return {
        collections: [],
        exp: [],
        budget: [],
        projects: [],
        future: [],
        feedback: [],
        college: { vision: "", mission: "" }
    };
}

let D = seed();
const financialRoutes = {exp:'expenditures',budget:'budgets',projects:'projects',future:'future_funds'};
// Legacy local records are retained in storage for manual migration.
for (const k of ['collections',...Object.keys(financialRoutes)]) D[k]=[];
async function financialRequest(k, suffix='', options={}) {
    const token=store.get('authToken');
    const response=await apiFetch('/api/'+(financialRoutes[k]||k)+suffix,{...options,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})}});
    const data=await response.json().catch(()=>({}));
    if(!response.ok) { console.error('Financial API error', response.status, response.url, data); throw new Error(data.message || `Financial request failed (HTTP ${response.status}: ${response.url})`); }
    return data;
}
async function loadFinancial(k) {
    const token=store.get('authToken');
    const rows=await financialRequest(k);
    if(token!==store.get('authToken')) return;
    D[k]=rows.map(r=>({...r,amount:Number(r.amount)}));
    if(loggedIn()) go(page);
}
async function loadInfo(k) {
    const token=store.get('authToken');
    try {
        const data=await financialRequest(k==='college'?'college_info':'feedback');
        if(token!==store.get('authToken'))return;
        D[k]=data;
        if(loggedIn() && page===k && (k!=='feedback'||staff()))go(page);
    } catch(e){toast('Unable to load '+k+': '+e.message);}
}
async function loadAllInfo(){await Promise.all([loadInfo('college'),...(staff()?[loadInfo('feedback')]:[])]);}
async function loadAllFinancial() {
    await Promise.allSettled([loadCollections(),...Object.keys(financialRoutes).map(async k=>{try{await loadFinancial(k)}catch(e){toast('Unable to load '+k+': '+e.message)}})]);
}

let page = "dashboard";
let studentAccounts = [];
let studentLoadError = "";

// PostgreSQL collections
async function loadCollections() {
    try {
        const token = store.get("authToken");

const response = await apiFetch("/api/collections", {
    headers: token
        ? { Authorization: `Bearer ${token}` }
        : {}
});
        if (!response.ok) throw new Error("Failed to load collections");

        const collections = await response.json();
        if(token!==store.get("authToken")) return false;
        D.collections = collections.map(item => ({
            ...item,
            amount: Number(item.amount),
            date: /^\d{4}-\d{2}-\d{2}$/.test(item.date)
                ? item.date
                : new Date(item.date).toLocaleDateString("en-CA", {
                    timeZone: "Asia/Manila",
                    year: "numeric",
                    month: "2-digit",
                    day: "2-digit"
                })
        }));

        if (loggedIn()) go(page);
        console.log("Collections loaded:", D.collections);
        return true;
    } catch (error) {
        console.error("Database loading error:", error);
        toast("Unable to load collections from PostgreSQL");
        return false;
    }
}

const S = {
    collections: {
        title: "Collection",
        f: [
            ["date", "Date", "date"],
            ["payer", "Payer / Section", "text"],
            ["fee", "Fee type", ["College fee", "Org fee", "ID fee", "Event fee", "Other"]],
            ["amount", "Amount (₱)", "number"],
            ["receipt", "Receipt no.", "text"]
        ]
    },
    exp: {
        title: "Expenditure",
        f: [
            ["date", "Date", "date"],
            ["name", "Description", "text"],
            ["amount", "Amount (₱)", "number"],
            ["receipt", "Receipt no.", "text"]
        ]
    },
    budget: {
        title: "Allocation",
        f: [
            ["name", "Category name", "text"],
            ["amount", "Amount (₱)", "number"]
        ]
    },
    projects: {
        title: "Project",
        f: [
            ["name", "Project name", "text"],
            ["amount", "Allocation (₱)", "number"],
            ["phase", "Phase", ["Completed", "Ongoing", "Planned"]]
        ]
    },
    future: {
        title: "Planned expense",
        f: [
            ["name", "Description", "text"],
            ["amount", "Amount (₱)", "number"],
            ["phase", "Phase", ["Planned", "Anticipated"]]
        ]
    },
    college: {
        title: "College information",
        f: [
            ["vision", "Vision", "textarea"],
            ["mission", "Mission", "textarea"]
        ]
    }
};

const KINDS = ["collections", "exp", "budget", "projects", "future"];
const KL = {
    collections: "Collection",
    exp: "Expenditure",
    budget: "Allocation",
    projects: "Project",
    future: "Planned expense"
};

const label = (k, r) =>
    k === "collections" ? `${r.fee} – ${r.payer}` : r.name;

const NEXT = {
    Pending: [["Approved", "Approve"], ["Rejected", "Reject"]],
    Approved: [["Published", "Publish"], ["Rejected", "Reject"]],
    Published: [["Approved", "Unpublish"]],
    Rejected: [["Pending", "Reopen"]]
};
const STATUSES = ["Pending", "Approved", "Published", "Rejected"];

const vis = a => staff() ? a : a.filter(x => x.status === "Published");
const pub = a => a.filter(x => x.status === "Published");
const sum = a => a.reduce((t, x) => t + (+x.amount || 0), 0);
const T = () => {
    const c = sum(pub(D.collections));
    const s = sum(pub(D.exp));
    return {
        c,
        a: sum(pub(D.budget)),
        s,
        r: c - s,
        f: sum(pub(D.future))
    };
};

const queue = by => KINDS.flatMap(k =>
    D[k].filter(r =>
        (r.status === "Pending" || r.status === "Approved") &&
        (!by || r.by === by)
    ).map(r => ({ k, r }))
);

const PAL = ["#E94D9B", "#F28BAA", "#C72A78", "#F5A6B9", "#9E3E6E", "#7C3056"];

const ledger = () => vis(D.collections).map(r => ({
    k: "collections",
    r,
    date: r.date,
    desc: `${r.fee} – ${r.payer}`,
    cat: "Collection",
    amount: r.amount,
    status: r.status,
    ref: r.receipt
})).concat(vis(D.exp).map(r => ({
    k: "exp",
    r,
    date: r.date,
    desc: r.name,
    cat: "Expenditure",
    amount: r.amount,
    status: r.status,
    ref: r.receipt
}))).sort((a, b) => String(b.date).localeCompare(String(a.date)));

const addBtn = k => canEdit(k)
    ? `<div class="tools"><button class="btn sm" data-add="${k}">+ Add ${S[k].title}</button></div>`
    : "";


const stActs = (k, r) => {
    if (!isApprover()) return "";

    const actions = NEXT[r.status];

    if (!actions) return "";

    return actions.map(([status, label]) => `
        <a href="#"
           class="${status === "Rejected" ? "del" : ""}"
           data-st="${k}:${r.id}:${status}">
           ${label}
        </a>
    `).join("");
};


const acts = (k, r) => {
    const edit = k === "collections" ? "" : (
        canTouch(k, r)
            ? `<a href="#" data-edit="${k}:${r.id}">Edit</a>
               <a href="#" class="del" data-del="${k}:${r.id}">Delete</a>`
            : ""
    );
    const h = edit + stActs(k, r);
    return h ? `<span class="acts">${h}</span>` : "";
};

const pill = s =>
    `<span class="pill ${esc(s).toLowerCase()}">${!staff() && s === "Published" ? "Verified" : esc(s)}</span>`;

const bars = a => {
    const t = sum(a) || 1;
    return a.map((b, i) => ({ b, i, p: Math.round(b.amount / t * 100) }));
};

const greet = () => {
    const h = new Date().getHours();
    return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
};

const pages = {
    dashboard: ["", ""],
    approvals: ["Approvals", "Review, approve and publish submitted records."],
    reports: ["Financial Reports", "Collections and expenditures for the current term."],
    budget: ["Budget", "How collected funds are allocated."],
    progress: ["Project Progress", "Status of funded college projects."],
    tracking: ["Fund Tracking", "Receipts and expenditures."],
    future: ["Future Fund", "Planned and anticipated expenses."],
    analytics: ["Analytics", "Published figures at a glance."],
    feedback: ["Feedback", "Send a question, concern or request to the committee."],
    college: ["College", "Vision and mission."],
    users: ["Users", "Verify staff registrations or manage student accounts."]
};

const labels = {
    dashboard: "Dashboard",
    approvals: "Approvals",
    reports: "Reports",
    budget: "Budget",
    progress: "Project Progress",
    tracking: "Fund Tracking",
    future: "Future Fund",
    analytics: "Analytics",
    feedback: "Feedback",
    college: "College",
    users: "Users"
};

// PAGE VIEWS
const views = {
    dashboard: () => {
        const t = T(), ups = ledger().slice(0, 5), me = user();
        const note = !staff() ? "" : isApprover()
            ? `<div class="card panel notice"><b>${queue().length}</b> record(s) waiting for approval or publishing. <a href="#" data-go="approvals">Open approvals →</a></div>`
            : `<div class="card panel notice"><b>${queue(me.name).length}</b> of your records are waiting for review. Totals below count published records only.</div>`;

        return `${note}
        <div class="grid g4" style="margin-bottom:16px">
            ${[
                ["Total Collections", t.c],
                ["Total Allocated", t.a],
                ["Total Spent", t.s],
                ["Remaining Funds", t.r]
            ].map(s => `<div class="card stat">
                <small>${s[0]}</small>
                <div class="v">${peso(s[1])}</div>
                <span class="u">Published records only</span>
            </div>`).join("")}
        </div>
        <div class="grid g2">
            <div class="card panel">
                <h3>Recent financial updates</h3>
                ${ups.map(u => `<div class="row upd">
                    <b>${esc(u.desc)}</b>
                    <span>${u.cat === "Expenditure" ? "−" : "+"}${peso(u.amount)}</span>
                    ${pill(u.status)}
                </div>`).join("") || '<p class="muted">No updates yet.</p>'}
            </div>
            <div class="card panel">
                <h3>Quick actions</h3>
                ${canEdit("collections") ? '<a class="qa" href="#" data-add="collections">Record a collection</a>' : ""}
                ${isApprover() ? '<a class="qa" href="#" data-go="approvals">Review approvals</a>' : ""}
                <a class="qa" href="#" data-go="reports">View Reports</a>
                <a class="qa" href="#" data-go="budget">View Budget</a>
                <a class="qa" href="#" data-go="progress">Track Projects</a>
                <a class="qa" href="#" data-go="feedback">${staff() ? "Feedback Inbox" : "Send Feedback"}</a>
            </div>
        </div>`;
    },

    approvals: () => {
        const sec = {
            Pending: "Awaiting approval",
            Approved: "Approved — ready to publish",
            Rejected: "Rejected"
        };
        return `<div class="tools">
            <button class="btn sm" data-publishall>Publish all approved financial records (except collections)</button>
        </div>` + Object.keys(sec).map(st => {
            const items = KINDS.flatMap(k =>
                D[k].filter(r => r.status === st).map(r => ({ k, r }))
            );
            return `<div class="card panel" style="margin-bottom:16px">
                <h3>${sec[st]} (${items.length})</h3>
                ${items.map(({ k, r }) => `<div class="row appr">
                    <span class="muted">${KL[k]}</span>
                    <span><b>${esc(label(k, r))}</b><br>
                    <small class="muted">${r.by ? "Submitted by " + esc(r.by) : ""}</small></span>
                    <b>${peso(r.amount)}</b>
                    ${acts(k, r)}
                </div>`).join("") || '<p class="muted small">Nothing here.</p>'}
            </div>`;
        }).join("");
    },

    reports: () => `
        <div class="tools">
            ${canEdit("collections") ? '<button class="btn sm" data-add="collections">+ Add Collection</button>' : ""}
            ${canEdit("exp") ? '<button class="btn sm ghost" data-add="exp">+ Add Expenditure</button>' : ""}
        </div>
        <div class="card filters">
            <span><b>Term:</b> 1st Term 2026-2027</span>
            <label class="inl"><b>Type:</b>
                <select id="cat"><option>All</option><option>Collection</option><option>Expenditure</option></select>
            </label>
            ${staff() ? `<label class="inl"><b>Status:</b>
                <select id="stf"><option>All</option>${STATUSES.map(s => `<option>${s}</option>`).join("")}</select>
            </label>` : ""}
            <input id="q" placeholder="Search reports...">
        </div>
        <div class="card panel">
            <div class="tscroll">
                <table>
                    <thead><tr>
                        <th>Date</th><th>Description</th><th>Type</th>
                        <th>Receipt</th><th>Amount</th><th>Status</th>
                        ${staff() ? "<th>Actions</th>" : ""}
                    </tr></thead>
                    <tbody id="rep"></tbody>
                </table>
            </div>
        </div>`,

    budget: () => {
        const t = T(), list = vis(D.budget);
        return `${addBtn("budget")}
        <div class="card panel" style="margin-bottom:16px">
            <small class="muted">1st Term 2026-2027</small>
            <div class="trio">
                <div><span class="big">${peso(t.c)}</span><small class="muted">Collected</small></div>
                <div><span class="big pink">${peso(t.a)}</span><small class="muted">Allocated</small></div>
                <div><span class="big">${peso(t.f)}</span><small class="muted">Reserved for future fund</small></div>
            </div>
        </div>
        <div class="grid g2">
            <div class="card panel">
                <h3>Allocation breakdown</h3>
                ${bars(list).map(({ b, i, p }) => `
                    <div class="bar-row">
                        <div class="t"><span>${esc(b.name)} ${staff() ? pill(b.status) : ""}</span>
                        <span>${peso(b.amount)} ${acts("budget", b)}</span></div>
                        <div class="bar"><i style="width:0;background:${PAL[i % 6]}" data-w="${p}%"></i></div>
                    </div>`).join("") || '<p class="muted">No allocations yet.</p>'}
            </div>
            <div class="card dark">
                <h3>Transparency at a glance</h3>
                <p>Every published figure is reviewed and approved before students can see it.</p>
                <p style="margin-top:30px">✓ Verified records</p>
            </div>
        </div>`;
    },

    progress: () => addBtn("projects") +
        (vis(D.projects).map(p => `
            <div class="card proj">
                <div><h4>${esc(p.name)}</h4>${pill(p.phase)} ${staff() ? pill(p.status) : ""}</div>
                <div><small>Project allocation</small><b class="big sm">${peso(p.amount)}</b></div>
                <small>${p.status === "Published" ? "Financial update available" : "Not visible to students yet"}</small>
                <div><a href="#" data-detail="${p.id}">View details →</a><br>${acts("projects", p)}</div>
            </div>`).join("") || '<div class="card panel muted">No projects yet.</div>'),

    tracking: () => {
        const t = T(), e = vis(D.exp);
        const waiting = D.exp.filter(x => x.status === "Pending" || x.status === "Approved").length;
        return `${addBtn("exp")}
        <div class="card panel grid g3" style="margin-bottom:16px">
            <div><small class="muted">Total Spent</small><div class="big">${peso(t.s)}</div></div>
            <div><small class="muted">Receipts Verified</small><div class="big pink">${pub(D.exp).length}</div></div>
            ${staff()
                ? `<div><small class="muted">Awaiting Review</small><div class="big">${waiting}</div></div>`
                : `<div><small class="muted">Remaining Funds</small><div class="big">${peso(t.r)}</div></div>`}
        </div>
        <div class="card panel">
            <h3>Recent expenditures</h3>
            ${e.map(x => `<div class="fr">
                <span class="muted">${fd(x.date)}</span>
                <b>${esc(x.name)}</b><b>${peso(x.amount)}</b>
                <a href="#" data-receipt="${x.id}">Receipt #${esc(x.receipt)}</a>
                <span class="stc">${pill(x.status)} ${acts("exp", x)}</span>
            </div>`).join("") || '<p class="muted">No expenditures yet.</p>'}
        </div>`;
    },

    future: () => `${addBtn("future")}
        <div class="card dark" style="margin-bottom:16px">
            <h3>Planned expenses</h3>
            <p>${peso(T().f)} currently reserved for upcoming needs.</p>
        </div>
        ${vis(D.future).map(f => `<div class="card fut">
            <div><b>${esc(f.name)}</b><small>Planned allocation • subject to approval</small>${acts("future", f)}</div>
            <b>${peso(f.amount)}</b>
            <span class="stc">${pill(f.phase)} ${staff() ? pill(f.status) : ""}</span>
        </div>`).join("") || '<div class="card panel muted">No planned expenses yet.</div>'}`,

    analytics: () => {
        const t = T();
        return `<div class="grid g2">
            <div class="card panel">
                <h3>Budget allocation</h3>
                ${bars(pub(D.budget)).map(({ b, i, p }) => `
                    <div class="bar-row">
                        <div class="t"><span>${esc(b.name)}</span><span>${p}%</span></div>
                        <div class="bar"><i style="width:0;background:${PAL[i % 6]}" data-w="${p}%"></i></div>
                    </div>`).join("") || '<p class="muted">No published allocations yet.</p>'}
            </div>
            <div class="card panel">
                <h3>Key figures</h3>
                ${[
                    ["Collections", t.c], ["Allocated", t.a],
                    ["Spent", t.s], ["Remaining", t.r]
                ].map(k => `<small class="muted">${k[0]}</small>
                    <div class="big sm" style="margin-bottom:12px">${peso(k[1])}</div>`).join("")}
            </div>
        </div>`;
    },

    feedback: () => staff()
        ? (D.feedback.slice().reverse().map(f => `
            <div class="card panel fbitem">
                <div>
                    <b>${esc(f.sub)}</b>
                    <span class="pill ${f.done ? "published" : "pending"}">${f.done ? "Resolved" : "Open"}</span>
                    <p class="muted small">${esc(f.type)} • ${esc(f.from)} • ${esc(f.date)}</p>
                    <p>${esc(f.msg)}</p>
                </div>
                ${isApprover() ? `<span class="acts">
                    <a href="#" data-res="${f.id}">${f.done ? "Reopen" : "Mark resolved"}</a>
                    <a href="#" class="del" data-del="feedback:${f.id}">Delete</a>
                </span>` : ""}
            </div>`).join("") || '<div class="card panel muted">No feedback received yet.</div>')
        : `<form class="card form" id="fbForm">
            <label>Report type
                <select id="fbType" style="max-width:260px">
                    <option>Concern / Question</option>
                    <option>Request for Financial Update</option>
                    <option>Report an Error</option>
                </select>
            </label>
            <label>Subject<input id="fbSub" required></label>
            <label>Message<textarea id="fbMsg" placeholder="Describe your concern or request..." required></textarea></label>
            <button class="btn" type="submit">Submit report</button>
        </form>`,

    college: () => `
        ${canEdit("college") ? '<div class="tools"><button class="btn sm" data-edit="college:0">Edit college information</button></div>' : ""}
        <div class="grid g2e" style="margin-bottom:16px">
            <div class="card dark" style="min-height:200px">
                <h2>Vision</h2>
                <p style="font-size:15px;margin-top:14px">${esc(D.college.vision)}</p>
            </div>
            <div class="card panel">
                <h2>Mission</h2>
                <p class="muted" style="margin-top:14px;font-size:15px">${esc(D.college.mission)}</p>
            </div>
        </div>
        <div class="card panel">
            <h3>Why transparency matters</h3>
            <p class="muted small">Published records are reviewed and approved before they become visible to students.</p>
        </div>`,

    users: () => {
        const me = user();
        const a = studentAccounts;
        const pending = store.get("pendingStaffAccounts") || [];
        const approved = store.get("approvedStaffAccounts") || [];
        const adviserPanel = me.role === "adviser" ? `<div class="card panel" style="margin-bottom:16px">
            <h3>Staff account verification <span class="badge">${pending.length} pending</span></h3>
            <p class="muted small" style="margin-bottom:14px">As Adviser, review new Admin and Treasurer registrations. Accounts cannot log in until you approve them.</p>
            <div id="staffRequests">
              ${pending.length ? pending.map(x => `<div class="urow">
                <span><b>${esc(x.full_name)}</b><br><span class="muted">${esc(x.email)} · ${esc(ROLES[x.role] || x.role)}</span></span>
                <span class="acts"><a href="#" data-staffapproval="${x.id}:approve">Approve</a><a href="#" class="del" data-staffapproval="${x.id}:reject">Reject</a></span>
              </div>`).join("") : '<p class="muted small">No pending staff registrations.</p>'}
            </div>
            <button class="btn ghost sm" id="refreshStaffRequests" type="button">Refresh requests</button>
        </div>
        <div class="card panel" style="margin-bottom:16px">
            <h3>Verified staff accounts (${approved.length})</h3>
            ${approved.map(x => `<div class="urow"><span><b>${esc(x.full_name)}</b><br><span class="muted">${esc(x.email)} · ${esc(ROLES[x.role] || x.role)}</span></span><span class="pill published">Verified</span></div>`).join("") || '<p class="muted small">No staff accounts listed.</p>'}
        </div>` : "";
        const adminPanel = me.role === "admin" ? `<div class="card panel" style="margin-bottom:16px">
            <h3>Registered students (${a.length})</h3>
            ${studentLoadError ? `<p class="muted">${esc(studentLoadError)}</p>` : ""}
            ${a.map((x, i) => `<div class="urow"><span><b>${esc(x.name)}</b> <span class="muted">${esc(x.cls)}</span></span><a href="#" class="del" data-deluser="${x.id}">Remove</a></div>`).join("") || '<p class="muted small">No students have registered yet.</p>'}
        </div>
        <div class="card panel">
            <h3>System data</h3>
            <p class="muted small" style="margin-bottom:14px">Reset locally stored data. PostgreSQL records will not be deleted.</p>
            <button class="btn danger sm" data-reset>Reset local data</button>
        </div>` : "";
        return adviserPanel + adminPanel;
    }
};

// NAVIGATION
function go(p) {
    const u = user();

    if (!views[p] ||
        (p === "users" && !["admin", "adviser"].includes(u.role)) ||
        (p === "approvals" && !isApprover())) {
        p = "dashboard";
    }

    page = p;
    const keys = Object.keys(labels).filter(k =>
        k === "users" ? ["admin", "adviser"].includes(u.role)
        : k === "approvals" ? isApprover()
        : true
    );

    const n = queue().length;

    $("#nav").innerHTML = keys.map(k =>
        `<a href="#" data-go="${k}" class="${k === p ? "active" : ""}">
            ${labels[k]}${k === "approvals" && n ? `<span class="badge">${n}</span>` : ""}
        </a>`
    ).join("");

    $("#pageTitle").innerHTML = p === "dashboard"
        ? `${greet()}, ${esc(u.name.split(" ")[0])}${staff() ? `<span class="badge">${ROLES[u.role]}</span>` : ""}`
        : pages[p][0];

    $("#pageSub").textContent = p === "dashboard"
        ? ""
        : (p === "feedback" && staff() ? "" : pages[p][1]);

    $("#avatar").textContent = u.name[0].toUpperCase();
    $("#roleLabel").textContent = ROLES[u.role] + " Account" + (u.cls ? " · " + u.cls : "");
    $("#view").innerHTML = views[p]();

    setTimeout(() =>
        document.querySelectorAll("[data-w]").forEach(i => i.style.width = i.dataset.w), 50
    );

    if (p === "reports") {
        const draw = () => {
            const c = $("#cat").value;
            const s = $("#stf") ? $("#stf").value : "All";
            const q = $("#q").value.toLowerCase();

            $("#rep").innerHTML = ledger()
                .filter(x =>
                    (c === "All" || x.cat === c) &&
                    (s === "All" || x.status === s) &&
                    (x.desc + x.cat + (x.ref || "")).toLowerCase().includes(q)
                )
                .map(x => `<tr>
                    <td>${fd(x.date)}</td>
                    <td>${esc(x.desc)}</td>
                    <td>${x.cat}</td>
                    <td>${esc(x.ref)}</td>
                    <td>${x.cat === "Expenditure" ? "−" : "+"}${peso(x.amount)}</td>
                    <td>${pill(x.status)}</td>
                    ${staff() ? `<td>${acts(x.k, x.r)}</td>` : ""}
                </tr>`).join("") ||
                `<tr><td colspan="${staff() ? 7 : 6}" class="muted">No matching records.</td></tr>`;
        };

        $("#cat").onchange = draw;
        if ($("#stf")) $("#stf").onchange = draw;
        $("#q").oninput = draw;
        draw();
    }

    if (p === "users" && user().role === "admin") refreshStudents();
    if (p === "users" && user().role === "adviser") {
        refreshStaffAccounts();
        const refreshButton = $("#refreshStaffRequests");
        if (refreshButton) refreshButton.onclick = refreshStaffAccounts;
    }

    if (p === "feedback" && !staff()) {
        $("#fbForm").onsubmit = async e => {
            e.preventDefault();
            const form=e.target, button=form.querySelector('button[type="submit"]');
            button.disabled=true;
            try {
                await financialRequest('feedback','',{method:'POST',body:JSON.stringify({type:$("#fbType").value,sub:$("#fbSub").value,msg:$("#fbMsg").value})});
                form.reset(); toast('Report submitted. Thank you!');
            } catch(error){toast(error.message);} finally {button.disabled=false;}
        };
    }

    store.set("page", p);
    window.scrollTo(0, 0);
}

// MODALS
function modal(html) {
    const m = document.createElement("div");
    m.className = "modal";
    m.innerHTML = `<div class="card">${html}<button class="btn">Close</button></div>`;
    m.onclick = e => {
        if (e.target === m || e.target.tagName === "BUTTON") m.remove();
    };
    document.body.append(m);
}

function ask(msg, yes) {
    const m = document.createElement("div");
    m.className = "modal";
    m.innerHTML = `<div class="card">
        <h3>Are you sure?</h3><p>${msg}</p>
        <div class="mbtns">
            <button class="btn ghost" data-n>Cancel</button>
            <button class="btn danger" data-y>Delete</button>
        </div>
    </div>`;
    m.querySelector("[data-n]").onclick = () => m.remove();
    m.querySelector("[data-y]").onclick = () => {
        m.remove();
        yes();
    };
    document.body.append(m);
}

function toast(t) {
    const e = $("#toast");
    if (!e) return console.log(t);
    e.textContent = t;
    e.classList.add("show");
    setTimeout(() => e.classList.remove("show"), 2500);
}

// ADD / EDIT FORM
function form(k, id) {
    const sc = S[k];
    if (!sc || !canEdit(k)) return;

    const rec = k === "college"
        ? D.college
        : (id ? D[k].find(x => x.id == id) : {});

    if (!rec || (id && k !== "college" && !canTouch(k, rec))) return;

    const fields = sc.f.map(([n, l, t]) => {
        let field;
        if (Array.isArray(t)) {
            field = `<select name="${n}">
                ${t.map(o => `<option ${rec[n] === o ? "selected" : ""}>${o}</option>`).join("")}
            </select>`;
        } else if (t === "textarea") {
            field = `<textarea name="${n}" required>${esc(rec[n])}</textarea>`;
        } else {
            field = `<input name="${n}" type="${t}" value="${esc(rec[n])}" required
                ${t === "number" ? 'min="0.01" step="any"' : ""}>`;
        }
        return `<label>${l}${field}</label>`;
    }).join("");

    const m = document.createElement("div");
    m.className = "modal";

    m.innerHTML = `<form class="card mform">
        <h3>${id ? "Edit" : "Add"} ${sc.title}</h3>
        ${fields}
        ${k !== "college"
            ? '<p class="muted small">Saved records go to the adviser or admin for approval. Students see them only after they are published.</p>'
            : ""}
        <div class="mbtns">
            <button type="button" class="btn ghost" data-x>Cancel</button>
            <button class="btn" type="submit">Save</button>
        </div>
    </form>`;

    m.querySelector("[data-x]").onclick = () => m.remove();

    m.querySelector("form").onsubmit = async e => {
        e.preventDefault();

        const o = Object.fromEntries(new FormData(e.target));
        sc.f.forEach(([n, , t]) => {
            if (t === "number") o[n] = Number(o[n]);
        });

        // PostgreSQL collection saving
        if (k === "collections") {
            if (id) {
                toast("Editing database collections is not connected yet.");
                return;
            }

            const button = e.target.querySelector('[type="submit"]');
            button.disabled = true;

            try {
              const token = store.get("authToken");

              if (!token) {
             throw new Error("Please log in as Treasurer.");
}

const response = await apiFetch("/api/collections", {
    method: "POST",
    headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
    },
    body: JSON.stringify(o)
});
                if (!response.ok) {
                    const data = await response.json().catch(() => ({}));
                    throw new Error(data.message || "Failed to save collection");
                }

                const loaded = await loadCollections();
                if (!loaded) throw new Error("Saved, but could not refresh collections");

                m.remove();
                toast("Collection saved to PostgreSQL!");
            } catch (error) {
                console.error(error);
                toast(error.message);
            } finally {
                button.disabled = false;
            }
            return;
        }

        if (financialRoutes[k]) {
            const button=e.target.querySelector('[type="submit"]'); button.disabled=true;
            try {
                await financialRequest(k,id?'/'+encodeURIComponent(id):'',{method:id?'PUT':'POST',body:JSON.stringify(o)});
                m.remove(); toast('Saved — sent for approval');
                await loadFinancial(k);
            } catch(error){toast(error.message)} finally {button.disabled=false;}
            return;
        }
        if(k==='college') {
            const button=e.target.querySelector('[type="submit"]'); button.disabled=true;
            try {await financialRequest('college_info','',{method:'PUT',body:JSON.stringify(o)}); m.remove(); toast('Saved'); await loadInfo('college');}
            catch(error){toast(error.message);} finally {button.disabled=false;}
        }
    };

    document.body.append(m);
}

const mayDelete = (k, id) => {
    if (k === "feedback") return isApprover();
    if (k === "collections") return false;
    const r = (D[k] || []).find(x => x.id == id);
    return !!r && canTouch(k, r);
};

const DONE = {
    Approved: "Approved",
    Published: "Published — students can now see it",
    Rejected: "Rejected",
    Pending: "Sent back to pending"
};

// CLICK HANDLERS
document.addEventListener("click", e => {
    const t = e.target;
    const q = a => t.closest(`[${a}]`);
    let el;

    if (el = q("data-go")) {
        e.preventDefault();
        go(el.dataset.go);
        if(el.dataset.go==="college" || (el.dataset.go==="feedback" && staff()))loadInfo(el.dataset.go);
        return;
    }

    if (el = q("data-add")) {
        e.preventDefault();
        form(el.dataset.add);
        return;
    }

    if (el = q("data-edit")) {
        e.preventDefault();
        const [k, id] = el.dataset.edit.split(":");
        form(k, id);
        return;
    }

    if (el = q("data-del")) {
        e.preventDefault();
        const [k, id] = el.dataset.del.split(":");
        if (!mayDelete(k, id)) return;

        ask("This will permanently remove the selected item.", async () => {
            if(financialRoutes[k]) {try{await financialRequest(k,'/'+encodeURIComponent(id),{method:'DELETE'}); await loadFinancial(k); toast('Deleted');}catch(e){toast(e.message)} return;}
            if(k==='feedback'){try{await financialRequest('feedback','/'+encodeURIComponent(id),{method:'DELETE'}); await loadInfo('feedback'); toast('Deleted');}catch(error){toast(error.message);}}
        });
        return;
    }

    if (el = q("data-st")) {
        e.preventDefault();
        if (!isApprover()) return;

        const [k,id,s]=el.dataset.st.split(':');
        if(k!=='collections'&&!financialRoutes[k]) return;
        el.style.pointerEvents='none';
        financialRequest(k,'/'+encodeURIComponent(id)+'/status',{method:'PATCH',body:JSON.stringify({status:s})})
          .then(async()=>{if(k==='collections') await loadCollections(); else await loadFinancial(k); toast(DONE[s]||'Status updated');})
          .catch(e=>toast(e.message)).finally(()=>el.style.pointerEvents='');
        return;
    }
    if(q('data-publishall')) {
        e.preventDefault(); if(!isApprover()) return;
        const button=q('data-publishall'); button.disabled=true;
        (async()=>{let n=0,failed=0;
            for(const k of Object.keys(financialRoutes)) {
                for(const r of D[k].filter(r=>r.status==='Approved')) {
                    try{await financialRequest(k,'/'+r.id+'/status',{method:'PATCH',body:JSON.stringify({status:'Published'})});n++;}catch(e){failed++;}
                }
            }
            await loadAllFinancial(); toast(`${n} published; ${failed} failed`);
        })().finally(()=>button.disabled=false);
        return;
    }

    if (el = q("data-res")) {
        e.preventDefault();
        if (!isApprover()) return;

        const f = D.feedback.find(x => x.id == el.dataset.res);
        if (f) {
            el.style.pointerEvents='none';
            financialRequest('feedback','/'+encodeURIComponent(f.id),{method:'PATCH',body:JSON.stringify({done:!f.done})}).then(()=>loadInfo('feedback')).catch(error=>toast(error.message)).finally(()=>el.style.pointerEvents='');
        }
        return;
    }

    if (el = q("data-staffapproval")) {
        e.preventDefault();
        if (user().role !== "adviser") return;
        const [id, action] = el.dataset.staffapproval.split(":");
        const token = store.get("authToken");
        if (!token) return toast("Please log in again.");
        el.textContent = action === "approve" ? "Approving..." : "Rejecting...";
        el.style.pointerEvents = "none";
        apiFetch(`/api/adviser/staff-accounts/${encodeURIComponent(id)}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action })
        })
        .then(async response => {
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.message || "Unable to update account request.");
            toast(data.message || "Staff request updated.");
            await refreshStaffAccounts();
        })
        .catch(error => { toast(error.message); refreshStaffAccounts(); });
        return;
    }

    if (el = q("data-deluser")) {
        e.preventDefault();
        if (user().role !== "admin") return;

        const id = el.dataset.deluser;
        ask("This student account will be removed.", async () => {
            try {
                await studentRequest(`/api/admin/students/${encodeURIComponent(id)}`, {method: "DELETE", headers: {Authorization: `Bearer ${store.get("authToken")}`}});
                await refreshStudents();
                toast("Account removed");
            } catch (error) { toast(error.message); }
        });
        return;
    }

    if (q("data-reset")) {
        e.preventDefault();
        if (user().role !== "admin") return;

        ask("Reset locally stored portal data?", () => {
            D = seed();
            go(page);
            loadAllFinancial();
            loadAllInfo();
            toast("Local data reset");
        });
        return;
    }

    if (el = q("data-detail")) {
        e.preventDefault();
        const p = D.projects.find(x => x.id == el.dataset.detail);
        if (!p || (!staff() && p.status !== "Published")) return;

        modal(`<h3>${esc(p.name)}</h3>
            <p>Allocation: <b>${peso(p.amount)}</b></p>
            <p>Phase: ${pill(p.phase)}</p>
            ${staff() ? `<p>Approval: ${pill(p.status)}</p>` : ""}
            <p class="muted small">Figures are reviewed before publication.</p>`);
        return;
    }

    if (el = q("data-receipt")) {
        e.preventDefault();
        const x = D.exp.find(y => y.id == el.dataset.receipt);
        if (!x || (!staff() && x.status !== "Published")) return;

        modal(`<h3>Receipt #${esc(x.receipt)}</h3>
            <p>${esc(x.name)}</p>
            <p>Date: ${fd(x.date)}</p>
            <p>Amount: <b>${peso(x.amount)}</b></p>
            <p>Status: ${pill(x.status)}</p>`);
    }
});

// THEME
function setTheme(t) {
    document.documentElement.dataset.theme = t;
    store.set("theme", t);

    const light = t === "light";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = light ? "#fff7fa" : "#000000";

    document.querySelectorAll(".theme-toggle").forEach(b => {
        b.textContent = light ? " Dark" : " Light";
        b.setAttribute("aria-label",
            light ? "Switch to dark mode" : "Switch to light mode");
    });
}

document.querySelectorAll(".theme-toggle").forEach(b => {
    b.onclick = () =>
        setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
});

setTheme(store.get("theme") === "dark" ? "dark" : "light");

// LOGIN SYSTEM
let role = "student";

const norm = s => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const normClass = s =>
    String(s || "").toLowerCase().replace(/[\s\-_.]+/g, "");

function showApp() {
    $("#auth").classList.add("hidden");
    $("#app").classList.remove("hidden");
    for(const k of ["collections",...Object.keys(financialRoutes)]) D[k]=[];
    D.feedback=[]; D.college={vision:"",mission:""};
    go(store.get("page") || "dashboard");
    loadAllFinancial();
    loadAllInfo();
}

function applyRole() {
    const stu = role === "student";

    $("#studentFields").classList.toggle("hidden", !stu);
    $("#staffFields").classList.toggle("hidden", stu);

    $("#loginName").required = stu;
    $("#loginClass").required = stu;

    $("#loginEmail").required = !stu;
    $("#loginPassword").required = !stu;

    $("#signupRow").classList.toggle("hidden", role === "adviser");

    $("#hint").textContent = stu
        ? "Enter your name and class to continue"
        : `${ROLES[role]} access • Enter your email and password`;
}


// Role selection: Student, Treasurer, Adviser, Admin
$("#roles").onclick = e => {
    const b = e.target.closest("[data-role]");
    if (!b) return;

    role = b.dataset.role;

    document.querySelectorAll("#roles button").forEach(x =>
        x.classList.toggle("on", x === b)
    );

    applyRole();
    configureSignup();
};

// Sign-up navigation and role-specific registration
$("#suRole").onchange = e => {
    role = e.target.value;
    document.querySelectorAll("#roles button").forEach(b => b.classList.toggle("on", b.dataset.role === role));
    applyRole();
    configureSignup();
};
function configureSignup() {
    $("#suRole").value = role === "adviser" ? "student" : role;
    const staffSignup = ["admin", "treasurer"].includes(role);
    $("#signupDescription").textContent = staffSignup
        ? "Create a staff account. An adviser must verify it before you can log in."
        : "Enter your name and class.";
    $("#suClassLabel").classList.toggle("hidden", staffSignup);
    $("#suClass").required = !staffSignup;
    $("#suClass").disabled = staffSignup;
    $("#suStaffFields").classList.toggle("hidden", !staffSignup);
    $("#staffApprovalNote").classList.toggle("hidden", !staffSignup);
    ["suEmail", "suPassword", "suConfirmPassword"].forEach(id => {
        $("#"+id).required = staffSignup;
        $("#"+id).disabled = !staffSignup;
    });
    $("#signupForm").querySelector('[type="submit"]').textContent =
        staffSignup ? "Request staff account" : "Create account";
}

$("#toSignup").onclick = e => {
    e.preventDefault();
    $("#loginForm").classList.add("hidden");
    $("#signupForm").classList.remove("hidden");
    configureSignup();
};
$("#toLogin").onclick = e => {
    e.preventDefault();
    $("#signupForm").classList.add("hidden");
    $("#loginForm").classList.remove("hidden");
};

async function refreshStaffAccounts() {
    const token = store.get("authToken");
    if (!token || user().role !== "adviser") return;
    const target = $("#staffRequests");
    if (target) target.innerHTML = '<p class="muted small">Loading staff account requests...</p>';
    try {
        const response = await apiFetch("/api/adviser/staff-accounts", {
            headers: { Authorization: `Bearer ${token}` }
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.message || "Unable to load staff accounts");
        store.set("pendingStaffAccounts", data.pending || []);
        store.set("approvedStaffAccounts", data.approved || []);
        if (page === "users") {
            $("#view").innerHTML = views.users();
            const refreshButton = $("#refreshStaffRequests");
            if (refreshButton) refreshButton.onclick = refreshStaffAccounts;
        }
    } catch (error) {
        console.error(error);
        if (target) target.textContent = error.message;
        toast(error.message);
    }
}

async function studentRequest(url, options = {}) {
    const response = await apiFetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || "Request failed.");
    return data;
}
async function refreshStudents() {
    try {
        studentAccounts = await studentRequest("/api/admin/students", {headers: {Authorization: `Bearer ${store.get("authToken")}`}});
        studentLoadError = "";
    } catch (error) { studentAccounts = []; studentLoadError = error.message; }
    if (page === "users" && user().role === "admin") $("#view").innerHTML = views.users();
}
async function studentLoginOrSignup(action, name, cls) {
    const data = await studentRequest(`/api/student/${action}`, {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({fullName: name, classSection: cls})
    });
    store.set("authToken", crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));
    store.set("user", data.user);
    store.set("page", "dashboard");
    showApp();
}
// Staff registrations remain subject to adviser approval.
$("#signupForm").onsubmit = async e => {
    e.preventDefault();
    const name = $("#suName").value.trim();
    const staffSignup = ["admin", "treasurer"].includes(role);

    if (staffSignup) {
        const email = $("#suEmail").value.trim();
        const password = $("#suPassword").value;
        const confirmation = $("#suConfirmPassword").value;
        if (!name || !email || !password) return toast("Complete all required fields.");
        if (password.length < 8) return toast("Password must contain at least 8 characters.");
        if (password !== confirmation) return toast("Passwords do not match.");

        const button = e.target.querySelector('[type="submit"]');
        button.disabled = true;
        try {
            const response = await apiFetch("/api/auth/signup", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ fullName: name, email, password, role })
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.message || "Staff registration failed.");
            e.target.reset();
            $("#signupForm").classList.add("hidden");
            $("#loginForm").classList.remove("hidden");
            toast("Registration submitted. Wait for Adviser verification before logging in.");
        } catch (error) {
            toast(error.message);
        } finally {
            button.disabled = false;
        }
        return;
    }

    const button = e.target.querySelector('[type="submit"]');
    button.disabled = true;
    try {
        await studentLoginOrSignup("signup", name, $("#suClass").value);
        e.target.reset();
        toast("Student account created!");
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; }
};

$("#loginForm").onsubmit = async e => {
    e.preventDefault();

    const button = e.target.querySelector('[type="submit"]');
    button.disabled = true;

    try {
        if (role === "student") {
            await studentLoginOrSignup("login", $("#loginName").value, $("#loginClass").value);
            return;
        }

        // REAL POSTGRESQL STAFF LOGIN
        const email = $("#loginEmail").value.trim();
        const password = $("#loginPassword").value;

        if (!email || !password) {
            toast("Enter your email and password.");
            return;
        }

        const response = await apiFetch("/api/auth/login", {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                email,
                password
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.message || "Invalid login credentials."
            );
        }

        // Ensure the selected role matches the database account.
        if (data.user.role !== role) {
            await studentRequest("/api/auth/logout", {method:"POST"});
            throw new Error(
                `This account belongs to the ${ROLES[data.user.role] || data.user.role} role.`
            );
        }

        store.set("authToken", crypto.randomUUID ? crypto.randomUUID() : String(Date.now()));

        store.set("user", {
            name: data.user.name,
            email: data.user.email,
            role: data.user.role
        });

        store.set("page", "dashboard");

        $("#loginPassword").value = "";

        toast("Login successful!");
        showApp();

    } catch (error) {
        console.error("Login error:", error);
        toast(error.message || "Login failed.");
    } finally {
        button.disabled = false;
    }
};


// Sign out
$("#signOut").onclick = async e => {
    e.preventDefault();
    try { await studentRequest("/api/auth/logout", {method:"POST"}); } catch(e) { return toast(e.message); }
    sessionMarker=null;
    D.feedback=[]; studentAccounts=[];
    for(const k of ["collections",...Object.keys(financialRoutes)]) D[k]=[];
    store.set("user", null);
    $("#app").classList.add("hidden");
    $("#auth").classList.remove("hidden");
    $("#loginForm").reset();
    role = "student";
    document.querySelectorAll("#roles button").forEach(b =>
        b.classList.toggle("on", b.dataset.role === "student")
    );
    applyRole();
};

// Initialize
applyRole();
configureSignup();
async function restoreSession() {
    store.set("user", null);
    try {
        const data = await studentRequest("/api/auth/me");
        sessionMarker=String(Date.now());
        store.set("user", data.user);
        showApp();
    } catch (error) { sessionMarker=null; store.set("user", null); }
}
restoreSession();