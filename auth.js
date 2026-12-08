
const jwt = require("jsonwebtoken");
const db = require("./db");

const STAFF_ROLES = ["treasurer", "adviser", "admin"];

function requireAuth(req, res, next) {
    const header = req.headers.authorization || "";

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
                `SELECT id, full_name, email, role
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

            if (!allowedRoles.includes(account.role)) {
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

module.exports = {
    requireAuth,
    requireRole,
    STAFF_ROLES
};
