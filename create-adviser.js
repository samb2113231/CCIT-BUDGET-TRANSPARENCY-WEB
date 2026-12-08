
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
        console.log("\n=== CCIT ADVISER ACCOUNT SETUP ===\n");

        const fullName = await ask("Adviser full name: ");
        const email = await ask("Adviser email: ");
        const password = await ask("Adviser password: ");
        const confirmPassword = await ask("Confirm password: ");

        if (!fullName || !email || !password) {
            throw new Error("All fields are required.");
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new Error("Invalid email address.");
        }

        if (password.length < 6) {
            throw new Error("Password must be at least 6 characters.");
        }

        if (password !== confirmPassword) {
            throw new Error("Passwords do not match.");
        }

        const existing = await db.query(
            "SELECT id FROM users WHERE lower(email) = lower($1)",
            [email]
        );

        if (existing.rows.length > 0) {
            throw new Error("This email is already registered.");
        }

        const passwordHash = await bcrypt.hash(password, 12);

        const result = await db.query(
            `INSERT INTO users
                (full_name, email, password_hash, role, is_approved)
             VALUES
                ($1, $2, $3, 'adviser', TRUE)
             RETURNING id, full_name, email, role, is_approved`,
            [fullName, email.toLowerCase(), passwordHash]
        );

        console.log("\nAdviser account created successfully!");
        console.log(result.rows[0]);

    } catch (error) {
        console.error("\nError:", error.message);
        process.exitCode = 1;
    } finally {
        rl.close();
        await db.end();
    }
}

main();
