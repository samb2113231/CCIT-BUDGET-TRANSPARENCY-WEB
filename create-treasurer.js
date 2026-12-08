require("dotenv").config();

const bcrypt = require("bcrypt");
const pool = require("./db");

const readline = require("readline");

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function ask(question) {
    return new Promise(resolve => {
        rl.question(question, resolve);
    });
}

async function main() {
    try {
        const name = (await ask("Treasurer full name: ")).trim();
        const email = (await ask("Treasurer email: ")).trim().toLowerCase();
        const password = await ask("Treasurer password: ");

        if (!name || !email || password.length < 8 || Buffer.byteLength(password, "utf8") > 72 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new Error(
                "Name and email are required. Password must have at least 8 characters and at most 72 UTF-8 bytes."
            );
        }

        const passwordHash = await bcrypt.hash(password, 12);

        const result = await pool.query(
            `INSERT INTO users
                (full_name, email, password_hash, role, is_approved)
             VALUES ($1, $2, $3, $4, FALSE)
             RETURNING id, full_name, email, role`,
            [name, email, passwordHash, "treasurer"]
        );

        console.log("Treasurer registration created; awaiting Adviser verification:");
        console.log(result.rows[0]);

    } catch (error) {
        console.error("Error:", error.message);
    } finally {
        rl.close();
        await pool.end();
    }
}

main();