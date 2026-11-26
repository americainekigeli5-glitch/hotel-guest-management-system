
require("dotenv").config({
    path: require("path").join(__dirname, "..", ".env")
});

const mysql = require("mysql2/promise");

const isProduction = process.env.NODE_ENV === "production";

const pool = mysql.createPool({
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "hotel_guest_management",

    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,

    ...(isProduction && {
        ssl: {
            rejectUnauthorized: true
        }
    })
});

module.exports = pool;
