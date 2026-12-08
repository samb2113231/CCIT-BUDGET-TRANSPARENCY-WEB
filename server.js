require("dotenv").config();

const express = require("express");
const path = require("path");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const db = require("./db");

function requireAuth(req, res, next) {
    const header = sessionHeader(req) || "";

    if (!header.startsWith("Bearer ")) {
        return res.status(401).json({
            message: "Authentication required"
        });
    }

    const token = header.slice(7);

    try {
        const payload = jwt.verify(
            token,
            process.env.JWT_SECRET,
            { algorithms: ["HS256"] }
        );

        req.authUserId = payload.sub;
        next();
    } catch (error) {
        return res.status(401).json({
            message: "Invalid or expired token"
        });
    }
}

function requireRole(...allowedRoles) {
    return async (req, res, next) => {
        try {
            if (!req.authUserId) {
                return res.status(401).json({
                    message: "Authentication required"
                });
            }

            const result = await db.query(
                `SELECT id, full_name, email, role, is_approved, class_section
                 FROM users
                 WHERE id = $1`,
                [req.authUserId]
            );

            if (result.rows.length === 0) {
                return res.status(401).json({
                    message: "User account not found"
                });
            }

            const account = result.rows[0];

            if (account.is_approved !== true || !allowedRoles.includes(account.role)) {
                return res.status(403).json({
                    message: "You do not have permission"
                });
            }

            req.authUser = account;
            next();
        } catch (error) {
            console.error("Authorization error:", error);
            res.status(500).json({
                message: "Authorization failed"
            });
        }
    };
}

const app = express();

app.disable("x-powered-by");
const production = process.env.NODE_ENV === 'production';
const origin = process.env.APP_ORIGIN || `http://localhost:${process.env.PORT || 3000}`;
if (production && !origin.startsWith('https://')) throw new Error('Production requires HTTPS APP_ORIGIN');
const cookieName = production ? '__Host-ccit_session' : 'ccit_session';
const cookieOptions = {httpOnly:true, secure:production, sameSite:'strict', path:'/'};
function sessionHeader(req) {
    const match = (req.headers.cookie || '').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='));
    return match ? 'Bearer '+match.slice(cookieName.length+1) : undefined;
}
function setSession(res,token) { res.cookie(cookieName,token,{...cookieOptions,maxAge:7200000}); }
app.use((req,res,next)=>{
    res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"});
    if(production) res.set('Strict-Transport-Security','max-age=31536000');
    if(req.path.startsWith('/api')) res.set('Cache-Control','no-store');
    if(!['GET','HEAD','OPTIONS'].includes(req.method) && req.get('Origin')!==origin) return res.status(403).json({message:'Request origin not allowed. Open '+origin});
    next();
});
const attempts = new Map();
const windowMs = 15*60*1000;
setInterval(()=>{for(const [key,v] of attempts) if(v.until<=Date.now()) attempts.delete(key);},60000).unref();
app.use((req,res,next)=>{
    if(req.method!=='POST'||!['/api/auth/login','/api/auth/signup','/api/student/login','/api/student/signup'].includes(req.path)) return next();
    const key=req.ip; const now=Date.now(); let v=attempts.get(key);
    if(!v||v.until<=now){if(attempts.size>=10000&&!attempts.has(key))return res.status(503).json({message:'Try again later.'});v={count:0,until:now+windowMs};attempts.set(key,v);}
    if(++v.count>30){res.set('Retry-After',String(Math.ceil((v.until-now)/1000)));return res.status(429).json({message:'Too many attempts. Try again later.'});} next();
});
app.post('/api/auth/logout',(req,res)=>{res.clearCookie(cookieName,cookieOptions);res.json({message:'Signed out'});});
app.use(express.json({ limit: "20kb" }));
// Serve only public frontend assets, never .env or backend files.
app.get(/^\/style(?:\(|%28)frontend(?:\)|%29)\.css$/i, (req, res) => {
    res.sendFile(path.join(__dirname, "style(frontend).css"));
});
app.get(/^\/script(?:\(|%28)frontend(?:\)|%29)\.js$/i, (req, res) => {
    res.sendFile(path.join(__dirname, "script(frontend).js"));
});

const PORT = process.env.PORT || 3000;

const STAFF_ROLES = ["treasurer", "adviser", "admin"];

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
    throw new Error("Set a strong JWT_SECRET in your .env file");
}

app.get("/theme.js", (req,res)=>res.sendFile(path.join(__dirname,"theme.js")));
// HOME PAGE
app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "forensic.html"));
});

// API TEST
app.get("/api", (req, res) => {
    res.json({
        message: "CCIT Budget Portal API is running!", version: "phase6a"
    });
});

// DATABASE TEST
app.get("/api/db-test", async (req, res) => {
    try {
        const result = await db.query(
            "SELECT NOW() AS server_time"
        );

        res.json({
            message: "PostgreSQL connected successfully!",
            database: process.env.DB_NAME,
            time: result.rows[0].server_time
        });
    } catch (error) {
        console.error("Database error:", error);
        res.status(500).json({
            message: "Database connection failed"
        });
    }
});


// Student identity lookup (name and class only; not proof of identity).
function studentInput(body) {
    const { fullName, classSection } = body || {};
    if (typeof fullName !== "string" || typeof classSection !== "string") return null;
    const name = fullName.trim().replace(/\s+/g, " ");
    const cls = classSection.trim();
    if (!name || !cls.replace(/[\s_.-]+/g, "") || name.length > 150 || cls.length > 80) return null;
    return [name, cls];
}
function studentSession(res, account, status = 200) {
    const token = jwt.sign({}, process.env.JWT_SECRET, {
        subject: String(account.id), expiresIn: "2h", algorithm: "HS256"
    });
    setSession(res,token);
    return res.status(status).json({ user: { id: account.id,
        name: account.full_name, cls: account.class_section, role: "student" } });
}
app.post("/api/student/signup", async (req, res) => {
    const input = studentInput(req.body);
    if (!input) return res.status(400).json({message: "Enter a valid name and class."});
    try {
        const result = await db.query(`INSERT INTO users (full_name, class_section, role, is_approved)
            VALUES ($1, $2, 'student', TRUE) RETURNING id, full_name, class_section`, input);
        return studentSession(res, result.rows[0], 201);
    } catch (error) {
        if (error.code === "23505") return res.status(409).json({message: "Account already exists. Please log in."});
        console.error("Student signup:", error);
        res.status(500).json({message: "Student registration failed."});
    }
});
app.post("/api/student/login", async (req, res) => {
    const input = studentInput(req.body);
    if (!input) return res.status(400).json({message: "Enter a valid name and class."});
    try {
        const result = await db.query(`SELECT id, full_name, class_section FROM users
            WHERE role = 'student' AND is_approved = TRUE
            AND lower(btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g'))) = lower(btrim(regexp_replace($1, '[[:space:]]+', ' ', 'g')))
            AND lower(regexp_replace(class_section, '[[:space:]_.-]+', '', 'g')) = lower(regexp_replace($2, '[[:space:]_.-]+', '', 'g'))`, input);
        if (result.rows.length !== 1) return res.status(401).json({message: "Student account not found. Check your details or sign up."});
        return studentSession(res, result.rows[0]);
    } catch (error) {
        console.error("Student login:", error);
        res.status(500).json({message: "Student login failed."});
    }
});
app.get("/api/admin/students", requireAuth, requireRole("admin"), async (req, res) => {
    try {
        const result = await db.query(`SELECT id, full_name AS name, class_section AS cls FROM users WHERE role = 'student' ORDER BY full_name, id`);
        res.json(result.rows);
    } catch (error) { console.error(error); res.status(500).json({message: "Unable to load students."}); }
});
app.delete("/api/admin/students/:id", requireAuth, requireRole("admin"), async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({message: "Invalid student ID."});
    try {
        const result = await db.query(`DELETE FROM users WHERE id = $1 AND role = 'student' RETURNING id`, [req.params.id]);
        if (!result.rowCount) return res.status(404).json({message: "Student not found."});
        res.json({message: "Student removed."});
    } catch (error) { console.error(error); res.status(500).json({message: "Unable to remove student."}); }
});

// STAFF LOGIN
app.post("/api/auth/login", async (req, res) => {
    try {
        const { email, password } = req.body || {};

        if (
            typeof email !== "string" ||
            typeof password !== "string" ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                message: "Email and password are required"
            });
        }

        const result = await db.query(
            `SELECT id, full_name, email, password_hash, role, is_approved
             FROM users
             WHERE lower(email) = lower($1)
             LIMIT 1`,
            [email.trim()]
        );

        const account = result.rows[0];

        if (
            !account ||
            !STAFF_ROLES.includes(account.role) ||
            !account.password_hash
        ) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        const valid = await bcrypt.compare(
            password,
            account.password_hash
        );

        if (!valid) {
            return res.status(401).json({
                message: "Invalid email or password"
            });
        }

        if (account.is_approved !== true) {
            return res.status(403).json({
                message: "Your staff account is waiting for adviser verification."
            });
        }

        const token = jwt.sign(
            {},
            process.env.JWT_SECRET,
            {
                subject: String(account.id),
                expiresIn: "2h",
                algorithm: "HS256"
            }
        );

        setSession(res,token);
        res.json({
            message: "Login successful",
            user: {
                id: account.id,
                name: account.full_name,
                email: account.email,
                role: account.role
            }
        });

    } catch (error) {
        console.error("Login error:", error);
        res.status(500).json({
            message: "Login failed"
        });
    }
});

// GET CURRENT AUTHENTICATED USER
app.get(
    "/api/auth/me",
    requireAuth,
    requireRole(...STAFF_ROLES, "student"),
    (req, res) => {
        res.json({
            user: {
                id: req.authUser.id,
                name: req.authUser.full_name,
                email: req.authUser.email,
                cls: req.authUser.class_section,
                role: req.authUser.role
            }
        });
    }
);

// STAFF SELF-REGISTRATION: only Admin and Treasurer can request staff accounts.
app.post("/api/auth/signup", async (req, res) => {
    try {
        const { fullName, email, password, role } = req.body || {};
        if (
            typeof fullName !== "string" || !fullName.trim() || fullName.trim().length > 150 ||
            typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
            typeof password !== "string" || password.length < 8 || Buffer.byteLength(password, "utf8") > 72 ||
            !["admin", "treasurer"].includes(role)
        ) return res.status(400).json({ message: "Provide a valid name, email, password (at least 8 characters, maximum 72 UTF-8 bytes), and Admin or Treasurer role." });

        const existing = await db.query(
            "SELECT id FROM users WHERE lower(email) = lower($1) LIMIT 1",
            [email.trim()]
        );
        if (existing.rows.length) return res.status(409).json({ message: "An account with this email already exists." });

        const passwordHash = await bcrypt.hash(password, 12);
        await db.query(
            `INSERT INTO users (full_name, email, password_hash, role, is_approved)
             VALUES ($1, $2, $3, $4, FALSE)`,
            [fullName.trim(), email.trim().toLowerCase(), passwordHash, role]
        );
        res.status(201).json({ message: "Registration submitted. An adviser must verify this account before login." });
    } catch (error) {
        if (error.code === "23505") return res.status(409).json({ message: "An account with this email already exists." });
        console.error("Staff signup error:", error);
        res.status(500).json({ message: "Unable to create staff registration." });
    }
});

// ADVISER DASHBOARD: retrieve pending and approved staff accounts.
app.get("/api/adviser/staff-accounts", requireAuth, requireRole("adviser"), async (req, res) => {
    try {
        const result = await db.query(
            `SELECT id, full_name, email, role, is_approved, approved_by, approved_at
             FROM users WHERE role IN ('admin', 'treasurer')
             ORDER BY is_approved ASC, full_name ASC`
        );
        res.json({
            pending: result.rows.filter(x => !x.is_approved),
            approved: result.rows.filter(x => x.is_approved)
        });
    } catch (error) {
        console.error("Staff account list error:", error);
        res.status(500).json({ message: "Unable to retrieve staff accounts." });
    }
});

// ADVISER ONLY: approve or reject a pending staff registration.
app.patch("/api/adviser/staff-accounts/:id", requireAuth, requireRole("adviser"), async (req, res) => {
    try {
        const { action } = req.body || {};
        const id = req.params.id;
        if (!/^\d+$/.test(id) || !["approve", "reject"].includes(action)) {
            return res.status(400).json({ message: "Invalid account request." });
        }
        if (action === "approve") {
            const result = await db.query(
                `UPDATE users SET is_approved = TRUE, approved_by = $2, approved_at = NOW()
                 WHERE id = $1 AND role IN ('admin', 'treasurer') AND is_approved = FALSE
                 RETURNING id`, [id, req.authUser.id]
            );
            if (!result.rows.length) return res.status(404).json({ message: "Pending staff account not found." });
            return res.json({ message: "Staff account approved. The user can now log in." });
        }
        const result = await db.query(
            `DELETE FROM users
             WHERE id = $1 AND role IN ('admin', 'treasurer') AND is_approved = FALSE
             RETURNING id`, [id]
        );
        if (!result.rows.length) return res.status(404).json({ message: "Pending staff account not found." });
        res.json({ message: "Staff registration rejected and removed." });
    } catch (error) {
        console.error("Staff account decision error:", error);
        res.status(500).json({ message: "Unable to update staff account request." });
    }
});

// OPTIONAL AUTHENTICATION FOR COLLECTION READING
async function optionalStaffAuth(req, res, next) {
    const header = sessionHeader(req);

    if (!header) {
        req.isVerifiedStaff = false;
        return next();
    }

    if (!header.startsWith("Bearer ")) {
        return res.status(401).json({
            message: "Invalid authorization header"
        });
    }

    try {
        const payload = jwt.verify(
            header.slice(7),
            process.env.JWT_SECRET,
            { algorithms: ["HS256"] }
        );

        const result = await db.query(
            `SELECT id, role, is_approved
             FROM users
             WHERE id = $1`,
            [payload.sub]
        );

        req.isVerifiedStaff =
            result.rows.length > 0 &&
            STAFF_ROLES.includes(result.rows[0].role) &&
            result.rows[0].is_approved === true;

        if (!req.isVerifiedStaff && !(result.rows[0]?.role === "student" && result.rows[0].is_approved === true)) {
            return res.status(403).json({
                message: "Staff access required"
            });
        }

        next();
    } catch (error) {
        return res.status(401).json({
            message: "Invalid or expired token"
        });
    }
}

// GET COLLECTIONS
// Public visitors see Published records only.
// Authenticated staff can see all statuses.
app.get(
    "/api/collections",
    optionalStaffAuth,
    async (req, res) => {
        try {
            const query = `
                SELECT
                    id,
                    to_char(
                        collection_date,
                        'YYYY-MM-DD'
                    ) AS date,
                    payer,
                    fee,
                    amount,
                    receipt,
                    status,
                    created_by AS "by",
                    reviewed_by AS "reviewedBy"
                FROM collections
                ${req.isVerifiedStaff
                    ? ""
                    : "WHERE status = 'Published'"}
                ORDER BY collection_date DESC, id DESC
            `;

            const result = await db.query(query);
            res.json(result.rows);

        } catch (error) {
            console.error("Collections error:", error);
            res.status(500).json({
                message: "Failed to retrieve collections"
            });
        }
    }
);

// ADD COLLECTION — TREASURER ONLY
app.post(
    "/api/collections",
    requireAuth,
    requireRole("treasurer"),
    async (req, res) => {
        try {
            const {
                date,
                payer,
                fee,
                amount,
                receipt
            } = req.body || {};

            const validDate =
                typeof date === "string" &&
                /^\d{4}-\d{2}-\d{2}$/.test(date) &&
                !Number.isNaN(Date.parse(date));

            const validText =
                typeof payer === "string" &&
                payer.trim().length > 0 &&
                payer.length <= 255;

            const allowedFees = [
                "College fee",
                "Org fee",
                "ID fee",
                "Event fee",
                "Other"
            ];

            const validAmount =
                amount !== null &&
                amount !== undefined &&
                amount !== "" &&
                Number.isFinite(Number(amount)) &&
                Number(amount) > 0;

            if (
                !validDate ||
                !validText ||
                !allowedFees.includes(fee) ||
                !validAmount ||
                (receipt != null && typeof receipt !== "string")
            ) {
                return res.status(400).json({
                    message: "Please provide valid collection details"
                });
            }

            const result = await db.query(
                `INSERT INTO collections
                    (
                        collection_date,
                        payer,
                        fee,
                        amount,
                        receipt,
                        status,
                        created_by
                    )
                 VALUES ($1, $2, $3, $4, $5, 'Pending', $6)
                 RETURNING
                    id,
                    to_char(
                        collection_date,
                        'YYYY-MM-DD'
                    ) AS date,
                    payer,
                    fee,
                    amount,
                    receipt,
                    status,
                    created_by AS "by"`,
                [
                    date,
                    payer.trim(),
                    fee,
                    Number(amount),
                    (receipt || "").trim(),
                    req.authUser.full_name
                ]
            );

            res.status(201).json({
                message: "Collection saved successfully!",
                collection: result.rows[0]
            });

        } catch (error) {
            console.error("Save collection error:", error);
            res.status(500).json({
                message: "Failed to save collection"
            });
        }
    }
);

// APPROVE / REJECT / PUBLISH COLLECTION
// ADVISER OR ADMIN ONLY
app.patch(
    "/api/collections/:id/status",
    requireAuth,
    requireRole("adviser", "admin"),
    async (req, res) => {
        try {
            const id = req.params.id;
            const { status } = req.body || {};

            if (!/^\d+$/.test(id)) {
                return res.status(400).json({
                    message: "Invalid collection ID"
                });
            }

            const transitions = {
                Pending: ["Approved", "Rejected"],
                Approved: ["Published", "Rejected"],
                Published: ["Approved"],
                Rejected: ["Pending"]
            };

            if (
                typeof status !== "string" ||
                !["Pending", "Approved", "Published", "Rejected"]
                    .includes(status)
            ) {
                return res.status(400).json({
                    message: "Invalid collection status"
                });
            }

            const client = await db.connect();

            try {
                await client.query("BEGIN");

                const existing = await client.query(
                    `SELECT id, status
                     FROM collections
                     WHERE id = $1
                     FOR UPDATE`,
                    [id]
                );

                if (existing.rows.length === 0) {
                    await client.query("ROLLBACK");
                    return res.status(404).json({
                        message: "Collection not found"
                    });
                }

                const currentStatus = existing.rows[0].status;

                if (
                    !transitions[currentStatus] ||
                    !transitions[currentStatus].includes(status)
                ) {
                    await client.query("ROLLBACK");
                    return res.status(400).json({
                        message:
                            `Cannot change status from ${currentStatus} to ${status}`
                    });
                }

                const result = await client.query(
                    `UPDATE collections
                     SET status = $1,
                         reviewed_by = $2
                     WHERE id = $3
                     RETURNING
                         id,
                         status,
                         reviewed_by AS "reviewedBy"`,
                    [
                        status,
                        req.authUser.full_name,
                        id
                    ]
                );

                await client.query("COMMIT");

                res.json({
                    message: `Collection status changed to ${status}`,
                    collection: result.rows[0]
                });

            } catch (error) {
                await client.query("ROLLBACK");
                throw error;
            } finally {
                client.release();
            }

        } catch (error) {
            console.error("Approval error:", error);
            res.status(500).json({
                message: "Failed to update collection status"
            });
        }
    }
);


// Phase 4: fixed table and field allowlists; never accept SQL identifiers from clients.
const financialModules = [
    {table:'expenditures', roles:['treasurer','admin'], fields:['name','amount','expenditure_date','receipt']},
    {table:'budgets', roles:['admin'], fields:['name','amount']},
    {table:'projects', roles:['admin'], fields:['name','amount','phase'], phases:['Completed','Ongoing','Planned']},
    {table:'future_funds', roles:['admin'], fields:['name','amount','phase'], phases:['Planned','Anticipated']}
];
const financialHandler = fn => async (req,res) => {
    try { await fn(req,res); } catch(e) {
        console.error('Financial API:',e);
        res.status(['22007','22008','22003','22P02','23514'].includes(e.code)?400:500).json({message:'Unable to process financial record.'});
    }
};
const validFinancialId = id => /^\d+$/.test(id) && Number(id)>0 && Number(id)<=2147483647;
for (const {table,roles,fields,phases} of financialModules) {
    const route = '/api/'+table;
    const projection = `id,name,amount,status,created_by AS "by",reviewed_by AS "reviewedBy"${table==='expenditures'?",to_char(expenditure_date,'YYYY-MM-DD') AS date,receipt":phases?',phase':''}`;
    function values(body) {
        const {name,amount,date,receipt,phase}=body||{};
        if(typeof name!=='string'||!name.trim()||name.length>255||typeof amount!=='number'||!Number.isFinite(amount)||amount<=0||amount>=1e12||Math.abs(amount*100-Math.round(amount*100))>0.001) return null;
        if(phases&&!phases.includes(phase)) return null;
        if(table==='expenditures' && (typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||typeof receipt!=='string'||receipt.length>255)) return null;
        return fields.map(f=>({name:name.trim(),amount,expenditure_date:date,receipt:typeof receipt==='string'?receipt.trim():'',phase})[f]);
    }
    app.get(route,optionalStaffAuth,financialHandler(async(req,res)=>{
        const r=await db.query(`SELECT ${projection} FROM ${table} ${req.isVerifiedStaff?'':"WHERE status='Published'"} ORDER BY id DESC`); res.json(r.rows);
    }));
    app.post(route,requireAuth,requireRole(...roles),financialHandler(async(req,res)=>{
        const v=values(req.body); if(!v) return res.status(400).json({message:'Invalid financial details (amount must be positive, with at most two decimals).'});
        const r=await db.query(`INSERT INTO ${table} (${fields.join(',')},created_by,status) VALUES (${v.map((_,i)=>'$'+(i+1)).join(',')},$${v.length+1},'Pending') RETURNING ${projection}`,[...v,req.authUser.full_name]); res.status(201).json(r.rows[0]);
    }));
    app.put(route+'/:id',requireAuth,requireRole(...roles),financialHandler(async(req,res)=>{
        const v=values(req.body); if(!v||!validFinancialId(req.params.id)) return res.status(400).json({message:'Invalid financial details or ID.'});
        const r=await db.query(`UPDATE ${table} SET ${fields.map((f,i)=>f+'=$'+(i+1)).join(',')},status='Pending',reviewed_by=NULL WHERE id=$${v.length+1} AND (status<>'Published' OR $${v.length+2}='admin') RETURNING ${projection}`,[...v,req.params.id,req.authUser.role]);
        if(!r.rowCount) return res.status(409).json({message:'Record unavailable or published.'}); res.json(r.rows[0]);
    }));
    app.delete(route+'/:id',requireAuth,requireRole(...roles),financialHandler(async(req,res)=>{
        if(!validFinancialId(req.params.id)) return res.status(400).json({message:'Invalid ID.'});
        const r=await db.query(`DELETE FROM ${table} WHERE id=$1 AND (status<>'Published' OR $2='admin')`,[req.params.id,req.authUser.role]);
        if(!r.rowCount) return res.status(409).json({message:'Record unavailable or published.'}); res.json({message:'Deleted'});
    }));
    app.patch(route+'/:id/status',requireAuth,requireRole('admin','adviser'),financialHandler(async(req,res)=>{
        const previous={Approved:['Pending','Published'],Rejected:['Pending','Approved'],Published:['Approved'],Pending:['Rejected']};
        const status=req.body?.status;
        if(!validFinancialId(req.params.id)||!Object.hasOwn(previous,status)) return res.status(400).json({message:'Invalid ID or status.'});
        const r=await db.query(`UPDATE ${table} SET status=$1,reviewed_by=$2 WHERE id=$3 AND status::text=ANY($4::text[]) RETURNING ${projection}`,[status,req.authUser.full_name,req.params.id,previous[status]]);
        if(!r.rowCount) return res.status(409).json({message:'Record unavailable or invalid status transition.'}); res.json(r.rows[0]);
    }));
}

// Phase 5: feedback and college information
const infoHandler = fn => async (req,res) => {
    try { await fn(req,res); } catch(e) { console.error('Phase 5 API:',e); res.status(500).json({message:'Unable to process request.'}); }
};
const textValid = (v,max) => typeof v==='string' && v.trim().length>0 && v.length<=max;
const feedbackProjection = `id,type,subject AS sub,message AS msg,submitted_by AS "from",to_char(created_at AT TIME ZONE 'Asia/Manila','YYYY-MM-DD') AS date,done`;
app.get('/api/feedback',requireAuth,requireRole('admin','adviser','treasurer'),infoHandler(async(req,res)=>{
    const r=await db.query(`SELECT ${feedbackProjection} FROM feedback ORDER BY id ASC`); res.json(r.rows);
}));
app.post('/api/feedback',requireAuth,requireRole('student'),infoHandler(async(req,res)=>{
    const {type,sub,msg}=req.body||{};
    if(!['Concern / Question','Request for Financial Update','Report an Error'].includes(type)||!textValid(sub,255)||!textValid(msg,3000)) return res.status(400).json({message:'Invalid feedback details.'});
    const r=await db.query(`INSERT INTO feedback(type,subject,message,student_id,submitted_by) VALUES($1,$2,$3,$4,$5) RETURNING id`,[type,sub.trim(),msg.trim(),req.authUser.id,req.authUser.full_name]); res.status(201).json(r.rows[0]);
}));
app.patch('/api/feedback/:id',requireAuth,requireRole('admin','adviser'),infoHandler(async(req,res)=>{
    if(!validFinancialId(req.params.id)||typeof req.body?.done!=='boolean') return res.status(400).json({message:'Invalid feedback update.'});
    const r=await db.query('UPDATE feedback SET done=$1 WHERE id=$2 RETURNING id',[req.body.done,req.params.id]); if(!r.rowCount)return res.status(404).json({message:'Feedback not found.'}); res.json(r.rows[0]);
}));
app.delete('/api/feedback/:id',requireAuth,requireRole('admin','adviser'),infoHandler(async(req,res)=>{
    if(!validFinancialId(req.params.id))return res.status(400).json({message:'Invalid ID.'});
    const r=await db.query('DELETE FROM feedback WHERE id=$1',[req.params.id]); if(!r.rowCount)return res.status(404).json({message:'Feedback not found.'}); res.json({message:'Deleted'});
}));
app.get('/api/college_info',infoHandler(async(req,res)=>{
    const r=await db.query('SELECT vision,mission FROM college_info WHERE id=1'); res.json(r.rows[0]||{vision:'',mission:''});
}));
app.put('/api/college_info',requireAuth,requireRole('admin'),infoHandler(async(req,res)=>{
    const {vision,mission}=req.body||{};
    if(!textValid(vision,1500)||!textValid(mission,1500))return res.status(400).json({message:'Vision and mission are required (maximum 1500 characters each).'});
    const r=await db.query('INSERT INTO college_info(id,vision,mission) VALUES(1,$1,$2) ON CONFLICT(id) DO UPDATE SET vision=EXCLUDED.vision,mission=EXCLUDED.mission RETURNING vision,mission',[vision.trim(),mission.trim()]); res.json(r.rows[0]);
}));

app.get('/api/version', (req,res) => res.json({version:'phase6a', financialRoutes:financialModules.map(m=>'/api/'+m.table)}));
app.use('/api', (req,res) => res.status(404).json({message:`API route not found: ${req.method} ${req.originalUrl}`,version:'phase6a'}));

// Ensure the approval schema exists before accepting requests. Existing flags are preserved.
async function startServer() {
    try {
        await db.query(`
            ALTER TABLE users ADD COLUMN IF NOT EXISTS is_approved BOOLEAN NOT NULL DEFAULT FALSE;
            ALTER TABLE users ALTER COLUMN is_approved SET DEFAULT FALSE;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
            CREATE UNIQUE INDEX IF NOT EXISTS users_student_normalized_unique ON users ((lower(btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g')))), (lower(regexp_replace(class_section, '[[:space:]_.-]+', '', 'g')))) WHERE role = 'student';
        `);
        const server = app.listen(PORT, () => console.log(`CCIT Phase 6A running at http://localhost:${PORT} | ${__filename}`));
        server.on("error", error => { console.error("Server startup failed:", error.message); process.exit(1); });
    } catch (error) {
        console.error("Database migration failed:", error);
        process.exit(1);
    }
}
startServer();