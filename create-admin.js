
require("dotenv").config();

const bcrypt = require("bcrypt");
const readline = require("readline");
const db = require("./db");

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function ask(question) {
    return new Promise(resolve => {
        rl.question(question, answer => resolve(answer.trim()));
    });
}

async function main() {
    try {
        await db.query(
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_approved BOOLEAN NOT NULL DEFAULT FALSE"
        );
        console.log("\n=== CCIT INITIAL ADMIN SETUP ===\n");

        const fullName = await ask("Admin full name: ");
        const email = await ask("Admin email: ");
        const password = await ask("Admin password: ");
        const confirmPassword = await ask("Confirm password: ");

        if (!fullName || !email || !password) {
            throw new Error("All fields are required.");
        }

        if (
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ) {
            throw new Error("Please enter a valid email.");
        }

        if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
            throw new Error(
                "Password must contain at least 8 characters and at most 72 UTF-8 bytes."
            );
        }

        if (password !== confirmPassword) {
            throw new Error("Passwords do not match.");
        }

        const existingEmail = await db.query(
            "SELECT id FROM users WHERE lower(email) = lower($1)",
            [email]
        );

        if (existingEmail.rows.length > 0) {
            throw new Error(
                "An account with this email already exists."
            );
        }

        const passwordHash = await bcrypt.hash(password, 12);

        const result = await db.query(
            `INSERT INTO users
                (full_name, email, password_hash, role, is_approved)
             VALUES
                ($1, $2, $3, 'admin', FALSE)
             RETURNING id, full_name, email, role`,
            [fullName, email.toLowerCase(), passwordHash]
        );

        console.log("\nAdmin registration created; awaiting Adviser verification!");
        console.log("ID:", result.rows[0].id);
        console.log("Name:", result.rows[0].full_name);
        console.log("Email:", result.rows[0].email);
        console.log("Role:", result.rows[0].role);

    } catch (error) {
        console.error("\nSetup failed:", error.message);
        process.exitCode = 1;
    } finally {
        rl.close();
        await db.end();
    }
}

main();