require("dotenv").config({
    path: require("path").join(__dirname, "..", ".env")
});

const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const mysql = require("mysql2/promise");
const cors = require("cors");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

// ======================================================
// CORS AND MIDDLEWARE
// ======================================================

app.use(cors({
    origin: [
        "http://127.0.0.1:5500",
        "http://localhost:5500"
    ],
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    credentials: true
}));

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "..")));

// ======================================================
// SESSION
// ======================================================

app.use(session({
    name: "hotel.sid",
    secret: process.env.SESSION_SECRET || "change-this-secret-key",
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        secure: false,
        sameSite: "lax",
        maxAge: 1000 * 60 * 60 * 24
    }
}));

// ======================================================
// DATABASE
// ======================================================

const pool = mysql.createPool({
    host: process.env.DB_HOST || "localhost",
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "hotel_guest_management",
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

async function query(sql, params = []) {
    const [rows] = await pool.execute(sql, params);
    return rows;
}

// ======================================================
// DATABASE STRUCTURE HELPERS
// These functions only ADD missing structures.
// They do not delete existing data.
// ======================================================

async function tableExists(tableName) {
    const rows = await query(
        `SELECT COUNT(*) AS total
         FROM information_schema.tables
         WHERE table_schema = DATABASE()
         AND table_name = ?`,
        [tableName]
    );

    return Number(rows[0]?.total || 0) > 0;
}

async function columnExists(tableName, columnName) {
    const rows = await query(
        `SELECT COUNT(*) AS total
         FROM information_schema.columns
         WHERE table_schema = DATABASE()
         AND table_name = ?
         AND column_name = ?`,
        [tableName, columnName]
    );

    return Number(rows[0]?.total || 0) > 0;
}

async function getColumns(tableName) {
    const rows = await query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = DATABASE()
         AND table_name = ?`,
        [tableName]
    );

    return new Set(rows.map(row => row.column_name));
}

async function ensureColumn(tableName, columnName, definition) {
    if (!(await columnExists(tableName, columnName))) {
        await query(
            `ALTER TABLE \`${tableName}\`
             ADD COLUMN \`${columnName}\` ${definition}`
        );

        console.log(`Added missing column ${tableName}.${columnName}`);
    }
}

// ======================================================
// CUSTOMER DATABASE SUPPORT
// ======================================================

async function ensureCustomerPasswordColumn() {
    if (!(await columnExists("guests", "password_hash"))) {
        await query(
            `ALTER TABLE guests
             ADD COLUMN password_hash VARCHAR(255) NULL`
        );

        console.log("Customer password column created.");
    }
}

// ======================================================
// SERVICE REQUESTS / RESTAURANT SUPPORT
// ======================================================

async function ensureServiceTables() {

    // --------------------------------------------------
    // SERVICE REQUESTS
    // --------------------------------------------------

    await query(`
        CREATE TABLE IF NOT EXISTS service_requests (
            request_id INT NOT NULL AUTO_INCREMENT,
            guest_name VARCHAR(100) NOT NULL,
            room_number VARCHAR(30) DEFAULT NULL,
            phone VARCHAR(30) DEFAULT NULL,
            service_type VARCHAR(100) NOT NULL,
            request_details TEXT NOT NULL,
            preferred_time VARCHAR(100) DEFAULT NULL,
            request_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
            assigned_staff VARCHAR(100) DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (request_id)
        ) ENGINE=InnoDB
    `);

    await ensureColumn("service_requests", "assigned_staff", "VARCHAR(100) DEFAULT NULL");

    // --------------------------------------------------
    // RESTAURANT ORDERS
    // --------------------------------------------------

    await query(`
        CREATE TABLE IF NOT EXISTS restaurant_orders (
            order_id INT NOT NULL AUTO_INCREMENT,
            user_id INT DEFAULT NULL,
            guest_name VARCHAR(150) DEFAULT NULL,
            guest_email VARCHAR(150) DEFAULT NULL,
            order_items LONGTEXT NULL,
            room_number VARCHAR(30) DEFAULT NULL,
            phone VARCHAR(30) DEFAULT NULL,
            service_type VARCHAR(100) DEFAULT 'Restaurant & Dining',
            total_amount DECIMAL(12,2) NOT NULL DEFAULT 0,
            special_instructions TEXT DEFAULT NULL,
            payment_status VARCHAR(30) NOT NULL DEFAULT 'Unpaid',
            payment_method VARCHAR(50) DEFAULT NULL,
            amount_paid DECIMAL(12,2) NOT NULL DEFAULT 0,
            order_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
            assigned_staff VARCHAR(100) DEFAULT NULL,
            paid_at DATETIME DEFAULT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (order_id)
        ) ENGINE=InnoDB
    `);

    await ensureColumn("restaurant_orders", "guest_email", "VARCHAR(150) DEFAULT NULL");
    await ensureColumn("restaurant_orders", "order_items", "LONGTEXT NULL");
    await ensureColumn("restaurant_orders", "room_number", "VARCHAR(30) DEFAULT NULL");
    await ensureColumn("restaurant_orders", "phone", "VARCHAR(30) DEFAULT NULL");
    await ensureColumn("restaurant_orders", "service_type", "VARCHAR(100) DEFAULT 'Restaurant & Dining'");
    await ensureColumn("restaurant_orders", "total_amount", "DECIMAL(12,2) NOT NULL DEFAULT 0");
    await ensureColumn("restaurant_orders", "special_instructions", "TEXT DEFAULT NULL");
    await ensureColumn("restaurant_orders", "payment_status", "VARCHAR(30) NOT NULL DEFAULT 'Unpaid'");
    await ensureColumn("restaurant_orders", "payment_method", "VARCHAR(50) DEFAULT NULL");
    await ensureColumn("restaurant_orders", "amount_paid", "DECIMAL(12,2) NOT NULL DEFAULT 0");
    await ensureColumn("restaurant_orders", "order_status", "VARCHAR(30) NOT NULL DEFAULT 'Pending'");
    await ensureColumn("restaurant_orders", "assigned_staff", "VARCHAR(100) DEFAULT NULL");
    await ensureColumn("restaurant_orders", "paid_at", "DATETIME DEFAULT NULL");
    await ensureColumn("restaurant_orders", "created_at", "TIMESTAMP DEFAULT CURRENT_TIMESTAMP");

    // --------------------------------------------------
    // RESTAURANT ORDER ITEMS
    // --------------------------------------------------

    await query(`
        CREATE TABLE IF NOT EXISTS restaurant_order_items (
            item_id INT NOT NULL AUTO_INCREMENT,
            order_id INT NOT NULL,
            item_name VARCHAR(100) NOT NULL,
            quantity INT NOT NULL,
            unit_price DECIMAL(12,2) NOT NULL,
            subtotal DECIMAL(12,2) NOT NULL,
            PRIMARY KEY (item_id),
            INDEX idx_restaurant_order_items_order (order_id)
        ) ENGINE=InnoDB
    `);

    console.log("Service and restaurant tables are ready.");
}

// ======================================================
// ADMIN DASHBOARD SUPPORT
// ======================================================

async function ensureAdminDashboardSupport() {

    // --------------------------------------------------
    // CONTACT INFORMATION
    // --------------------------------------------------

    await query(`
        CREATE TABLE IF NOT EXISTS hotel_contact_info (
            id INT NOT NULL AUTO_INCREMENT,
            hotel_name VARCHAR(150) DEFAULT 'ROYAL HAVEN HOTEL',
            address VARCHAR(255) DEFAULT '',
            phone VARCHAR(50) DEFAULT '',
            email VARCHAR(150) DEFAULT '',
            website VARCHAR(150) DEFAULT '',
            PRIMARY KEY (id)
        ) ENGINE=InnoDB
    `);

    const contacts = await query(
        `SELECT id
         FROM hotel_contact_info
         LIMIT 1`
    );

    if (!contacts.length) {
        await query(
            `INSERT INTO hotel_contact_info
             (hotel_name, address, phone, email, website)
             VALUES (?, ?, ?, ?, ?)`,
            ["ROYAL HAVEN HOTEL", "", "", "", ""]
        );
    }

    // --------------------------------------------------
    // BOOKING PAYMENT SUPPORT
    // --------------------------------------------------

    await ensureColumn("bookings", "payment_status", "VARCHAR(30) NOT NULL DEFAULT 'Pending'");
    await ensureColumn("bookings", "amount_received", "DECIMAL(12,2) NOT NULL DEFAULT 0");
    await ensureColumn("bookings", "amount_paid", "DECIMAL(12,2) NOT NULL DEFAULT 0");

    console.log("Administrator dashboard support is ready.");
}

// ======================================================
// AUTHENTICATION MIDDLEWARE
// ======================================================

function requireAdmin(req, res, next) {
    if (
        !req.session ||
        !req.session.user ||
        !req.session.user.id
    ) {
        return res.status(401).json({
            success: false,
            message: "Unauthorized. Administrator login required."
        });
    }

    next();
}

function requireCustomer(req, res, next) {
    if (
        !req.session ||
        !req.session.customer ||
        !req.session.customer.id
    ) {
        return res.status(401).json({
            success: false,
            message: "Please login to continue."
        });
    }

    next();
}

// ======================================================
// CUSTOMER REGISTRATION
// ======================================================

app.post("/api/auth/register", async (req, res) => {
    try {
        const {
            full_name,
            email,
            phone,
            password,
            confirmPassword
        } = req.body || {};

        if (
            !full_name ||
            !email ||
            !phone ||
            !password ||
            !confirmPassword
        ) {
            return res.status(400).json({
                success: false,
                message: "All registration fields are required."
            });
        }

        const cleanName = String(full_name).trim();
        const cleanEmail = String(email).trim().toLowerCase();
        const cleanPhone = String(phone).trim();

        if (
            cleanName.length > 100 ||
            cleanEmail.length > 150 ||
            cleanPhone.length > 30
        ) {
            return res.status(400).json({
                success: false,
                message: "One or more registration fields exceed the allowed length."
            });
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid email address."
            });
        }

        if (
            typeof password !== "string" ||
            password.length < 8 ||
            Buffer.byteLength(password, "utf8") > 72
        ) {
            return res.status(400).json({
                success: false,
                message: "Password must be at least 8 characters and no more than 72 bytes."
            });
        }

        if (password !== confirmPassword) {
            return res.status(400).json({
                success: false,
                message: "Passwords do not match."
            });
        }

        const existing = await query(
            `SELECT guest_id
             FROM guests
             WHERE email = ?
             LIMIT 1`,
            [cleanEmail]
        );

        if (existing.length) {
            return res.status(409).json({
                success: false,
                message: "An account with this email already exists. Please login."
            });
        }

        const passwordHash = await bcrypt.hash(password, 12);

        const result = await query(
            `INSERT INTO guests
             (full_name, email, phone, password_hash)
             VALUES (?, ?, ?, ?)`,
            [cleanName, cleanEmail, cleanPhone, passwordHash]
        );

        return res.status(201).json({
            success: true,
            message: "Account created successfully! Please login.",
            guest: {
                guest_id: result.insertId,
                full_name: cleanName,
                email: cleanEmail,
                phone: cleanPhone
            }
        });

    } catch (error) {
        console.error("Customer registration error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to create your account."
        });
    }
});

// ======================================================
// CUSTOMER LOGIN
// ======================================================

app.post("/api/auth/login", async (req, res) => {
    try {
        const { email, password } = req.body || {};

        if (!email || !password) {
            return res.status(400).json({
                success: false,
                message: "Email and password are required."
            });
        }

        const customers = await query(
            `SELECT
                guest_id,
                full_name,
                email,
                phone,
                password_hash
             FROM guests
             WHERE email = ?
             LIMIT 1`,
            [String(email).trim().toLowerCase()]
        );

        if (
            !customers.length ||
            !customers[0].password_hash
        ) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        const customer = customers[0];

        const passwordCorrect = await bcrypt.compare(
            password,
            customer.password_hash
        );

        if (!passwordCorrect) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password."
            });
        }

        req.session.regenerate((error) => {
            if (error) {
                console.error("Customer session error:", error);

                return res.status(500).json({
                    success: false,
                    message: "Unable to create login session."
                });
            }

            req.session.customer = {
                id: customer.guest_id,
                full_name: customer.full_name,
                email: customer.email,
                phone: customer.phone
            };

            req.session.save((saveError) => {
                if (saveError) {
                    return res.status(500).json({
                        success: false,
                        message: "Unable to save login session."
                    });
                }

                return res.json({
                    success: true,
                    message: "Login successful.",
                    user: req.session.customer
                });
            });
        });

    } catch (error) {
        console.error("Customer login error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to log in."
        });
    }
});

// ======================================================
// CUSTOMER SESSION
// ======================================================

app.get("/api/auth/me", (req, res) => {
    if (
        !req.session ||
        !req.session.customer
    ) {
        return res.status(401).json({
            success: false,
            authenticated: false,
            message: "Customer is not logged in."
        });
    }

    return res.json({
        success: true,
        authenticated: true,
        user: req.session.customer
    });
});

// ======================================================
// CUSTOMER LOGOUT
// ======================================================

app.post("/api/auth/logout", (req, res) => {
    if (!req.session) {
        return res.json({
            success: true,
            message: "Logged out successfully."
        });
    }

    req.session.customer = null;

    req.session.save((error) => {
        if (error) {
            return res.status(500).json({
                success: false,
                message: "Unable to log out."
            });
        }

        return res.json({
            success: true,
            message: "Logged out successfully."
        });
    });
});

// ======================================================
// ADMIN SETUP STATUS
// ======================================================

app.get("/api/admin/setup-status", async (req, res) => {
    try {
        const accounts = await query(
            `SELECT COUNT(*) AS total
             FROM admin_accounts`
        );

        return res.json({
            success: true,
            setupRequired: Number(accounts[0]?.total || 0) === 0
        });

    } catch (error) {
        console.error("Admin setup status error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to check administrator setup status."
        });
    }
});

// ======================================================
// REGISTER FIRST ADMIN
// ======================================================

app.post("/api/admin/register", async (req, res) => {
    let connection;
    let lockAcquired = false;

    const lockName = "royal_haven_admin_setup";

    try {
        const {
            username,
            full_name,
            email,
            password,
            confirmPassword
        } = req.body || {};

        if (
            !username ||
            !full_name ||
            !email ||
            !password ||
            !confirmPassword
        ) {
            return res.status(400).json({
                success: false,
                message: "All administrator registration fields are required."
            });
        }

        const cleanUsername = String(username).trim();
        const cleanName = String(full_name).trim();
        const cleanEmail = String(email).trim().toLowerCase();

        if (
            cleanUsername.length < 3 ||
            cleanUsername.length > 80 ||
            cleanName.length < 2 ||
            cleanName.length > 100 ||
            cleanEmail.length > 150
        ) {
            return res.status(400).json({
                success: false,
                message: "Username, full name or email exceeds the allowed length."
            });
        }

        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({
                success: false,
                message: "Please enter a valid email address."
            });
        }

        if (
            typeof password !== "string" ||
            password.length < 8 ||
            Buffer.byteLength(password, "utf8") > 72
        ) {
            return res.status(400).json({
                success: false,
                message: "Password must be at least 8 characters and no more than 72 bytes."
            });
        }

        if (password !== confirmPassword) {
            return res.status(400).json({
                success: false,
                message: "Passwords do not match."
            });
        }

        connection = await pool.getConnection();

        const [locks] = await connection.execute(
            `SELECT GET_LOCK(?, 10) AS lock_acquired`,
            [lockName]
        );

        if (Number(locks[0]?.lock_acquired) !== 1) {
            return res.status(503).json({
                success: false,
                message: "Administrator registration is busy. Please try again."
            });
        }

        lockAcquired = true;

        const [adminRows] = await connection.execute(
            `SELECT COUNT(*) AS total
             FROM admin_accounts`
        );

        if (Number(adminRows[0]?.total || 0) > 0) {
            return res.status(403).json({
                success: false,
                message: "Administrator registration is closed."
            });
        }

        const hash = await bcrypt.hash(password, 12);

        const [result] = await connection.execute(
            `INSERT INTO admin_accounts
             (username, full_name, email, password_hash)
             VALUES (?, ?, ?, ?)`,
            [cleanUsername, cleanName, cleanEmail, hash]
        );

        return res.status(201).json({
            success: true,
            message: "Administrator account created successfully.",
            administrator: {
                id: result.insertId,
                username: cleanUsername,
                full_name: cleanName,
                email: cleanEmail
            }
        });

    } catch (error) {
        console.error("Administrator registration error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to register administrator."
        });

    } finally {
        if (connection) {
            if (lockAcquired) {
                try {
                    await connection.execute(
                        `SELECT RELEASE_LOCK(?)`,
                        [lockName]
                    );
                } catch (error) {
                    console.error("Lock release error:", error);
                }
            }

            connection.release();
        }
    }
});

// ======================================================
// ADMIN LOGIN
// ======================================================

app.post(
    ["/api/admin/login", "/api/login"],
    async (req, res) => {
        try {
            const body = req.body || {};

            const username = body.username || body.username_or_email;
            const password = body.password;

            if (!username || !password) {
                return res.status(400).json({
                    success: false,
                    message: "Username and password are required."
                });
            }

            const accounts = await query(
                `SELECT
                    id,
                    username,
                    full_name,
                    email,
                    password_hash
                 FROM admin_accounts
                 WHERE username = ?
                    OR email = ?
                 LIMIT 1`,
                [
                    String(username).trim(),
                    String(username).trim().toLowerCase()
                ]
            );

            if (!accounts.length) {
                return res.status(401).json({
                    success: false,
                    message: "Invalid username or password."
                });
            }

            const account = accounts[0];

            const passwordCorrect = await bcrypt.compare(
                password,
                account.password_hash
            );

            if (!passwordCorrect) {
                return res.status(401).json({
                    success: false,
                    message: "Invalid username or password."
                });
            }

            req.session.user = {
                id: account.id,
                username: account.username,
                full_name: account.full_name,
                email: account.email
            };

            req.session.save((error) => {
                if (error) {
                    console.error("Admin session save error:", error);

                    return res.status(500).json({
                        success: false,
                        message: "Unable to save login session."
                    });
                }

                return res.json({
                    success: true,
                    message: "Login successful.",
                    user: req.session.user
                });
            });

        } catch (error) {
            console.error("Administrator login error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to log in."
            });
        }
    }
);

// ======================================================
// ADMIN LOGOUT
// ======================================================

app.post("/api/admin/logout", (req, res) => {
    if (!req.session) {
        return res.json({
            success: true,
            message: "Logged out."
        });
    }

    req.session.destroy((error) => {
        if (error) {
            return res.status(500).json({
                success: false,
                message: "Unable to log out."
            });
        }

        res.clearCookie("hotel.sid");

        return res.json({
            success: true,
            message: "Logged out."
        });
    });
});

// ======================================================
// CURRENT ADMIN
// ======================================================

app.get(
    "/api/admin/me",
    requireAdmin,
    (req, res) => {
        return res.json({
            success: true,
            authenticated: true,
            user: req.session.user
        });
    }
);

// ======================================================
// CHANGE ADMIN PASSWORD
// ======================================================

app.put(
    "/api/admin/change-password",
    requireAdmin,
    async (req, res) => {
        try {
            const {
                currentPassword,
                newPassword,
                confirmPassword
            } = req.body || {};

            if (
                !currentPassword ||
                !newPassword ||
                !confirmPassword
            ) {
                return res.status(400).json({
                    success: false,
                    message: "All password fields are required."
                });
            }

            if (
                typeof newPassword !== "string" ||
                newPassword.length < 8 ||
                Buffer.byteLength(newPassword, "utf8") > 72
            ) {
                return res.status(400).json({
                    success: false,
                    message: "New password must be between 8 and 72 bytes."
                });
            }

            if (newPassword !== confirmPassword) {
                return res.status(400).json({
                    success: false,
                    message: "New passwords do not match."
                });
            }

            const accounts = await query(
                `SELECT id, password_hash
                 FROM admin_accounts
                 WHERE id = ?
                 LIMIT 1`,
                [req.session.user.id]
            );

            if (!accounts.length) {
                return res.status(404).json({
                    success: false,
                    message: "Administrator account not found."
                });
            }

            const correct = await bcrypt.compare(
                currentPassword,
                accounts[0].password_hash
            );

            if (!correct) {
                return res.status(401).json({
                    success: false,
                    message: "Current password is incorrect."
                });
            }

            const hash = await bcrypt.hash(newPassword, 12);

            await query(
                `UPDATE admin_accounts
                 SET password_hash = ?
                 WHERE id = ?`,
                [hash, req.session.user.id]
            );

            return res.json({
                success: true,
                message: "Administrator password changed successfully."
            });

        } catch (error) {
            console.error("Change admin password error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to change administrator password."
            });
        }
    }
);

// ======================================================
// ROOM STATUS HELPER
// ======================================================

const effectiveRoomStatusSQL = `
    CASE
        WHEN r.status = 'Maintenance'
            THEN 'Maintenance'

        WHEN r.status = 'Occupied'
            THEN 'Occupied'

        WHEN EXISTS (
            SELECT 1
            FROM bookings active_booking
            WHERE active_booking.room_id = r.room_id
              AND active_booking.booking_status IN ('Booked', 'Checked In')
              AND active_booking.check_in_date <= CURDATE()
              AND active_booking.check_out_date > CURDATE()
        )
            THEN 'Occupied'

        ELSE 'Available'
    END
`;

// ======================================================
// PUBLIC ROOMS
// ======================================================

app.get("/api/rooms", async (req, res) => {
    try {
        const rooms = await query(
            `SELECT
                r.room_id,
                r.room_number,
                r.room_type,
                r.price_per_night,
                ${effectiveRoomStatusSQL} AS status
             FROM rooms r
             ORDER BY r.room_number ASC`
        );

        return res.json(rooms);

    } catch (error) {
        console.error("Get rooms error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to load hotel rooms."
        });
    }
});

// ======================================================
// INDIVIDUAL ROOM
// ======================================================

app.get("/api/rooms/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (
            !Number.isInteger(id) ||
            id <= 0
        ) {
            return res.status(400).json({
                success: false,
                message: "Invalid room ID."
            });
        }

        const rooms = await query(
            `SELECT
                r.room_id,
                r.room_number,
                r.room_type,
                r.price_per_night,
                ${effectiveRoomStatusSQL} AS status
             FROM rooms r
             WHERE r.room_id = ?
             LIMIT 1`,
            [id]
        );

        if (!rooms.length) {
            return res.status(404).json({
                success: false,
                message: "Room not found."
            });
        }

        return res.json(rooms[0]);

    } catch (error) {
        console.error("Get individual room error:", error);

        return res.status(500).json({
            success: false,
            message: "Unable to load room."
        });
    }
});

// ======================================================
// ADMIN ROOMS
// ======================================================

app.get(
    "/api/admin/rooms",
    requireAdmin,
    async (req, res) => {
        try {
            const rooms = await query(
                `SELECT
                    r.room_id,
                    r.room_number,
                    r.room_type,
                    r.price_per_night,
                    ${effectiveRoomStatusSQL} AS status
                 FROM rooms r
                 ORDER BY r.room_number ASC`
            );

            return res.json({
                success: true,
                rooms
            });

        } catch (error) {
            console.error("Admin rooms error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to load rooms."
            });
        }
    }
);

// ======================================================
// ADD ROOM
// ======================================================

app.post(
    "/api/rooms",
    requireAdmin,
    async (req, res) => {
        try {
            const {
                room_number,
                room_type,
                price_per_night,
                status
            } = req.body || {};

            const types = [
                "Single",
                "Twin",
                "Triple",
                "Family",
                "Suite",
                "Deluxe"
            ];

            const statuses = [
                "Available",
                "Occupied",
                "Maintenance"
            ];

            const price = Number(price_per_night);
            const roomStatus = status || "Available";

            if (
                !room_number ||
                !room_type ||
                price_per_night === undefined ||
                !Number.isFinite(price) ||
                price < 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Enter a valid room number, room type and price."
                });
            }

            if (
                !types.includes(room_type) ||
                !statuses.includes(roomStatus)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid room type or room status."
                });
            }

            const existing = await query(
                `SELECT room_id
                 FROM rooms
                 WHERE room_number = ?
                 LIMIT 1`,
                [String(room_number).trim()]
            );

            if (existing.length) {
                return res.status(409).json({
                    success: false,
                    message: "This room number already exists."
                });
            }

            const result = await query(
                `INSERT INTO rooms
                 (room_number, room_type, price_per_night, status)
                 VALUES (?, ?, ?, ?)`,
                [
                    String(room_number).trim(),
                    room_type,
                    price,
                    roomStatus
                ]
            );

            return res.status(201).json({
                success: true,
                message: "Room added successfully.",
                roomId: result.insertId
            });

        } catch (error) {
            console.error("Add room error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to add room."
            });
        }
    }
);

// ======================================================
// UPDATE ROOM
// ======================================================

app.put(
    "/api/rooms/:id",
    requireAdmin,
    async (req, res) => {
        try {
            const id = Number(req.params.id);

            const {
                room_number,
                room_type,
                price_per_night,
                status
            } = req.body || {};

            const types = [
                "Single",
                "Twin",
                "Triple",
                "Family",
                "Suite",
                "Deluxe"
            ];

            const statuses = [
                "Available",
                "Occupied",
                "Maintenance"
            ];

            const price = Number(price_per_night);

            if (
                !Number.isInteger(id) ||
                id <= 0 ||
                !room_number ||
                !room_type ||
                price_per_night === undefined ||
                !Number.isFinite(price) ||
                price < 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Provide valid room details."
                });
            }

            if (
                !types.includes(room_type) ||
                !statuses.includes(status)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid room type or room status."
                });
            }

            const existing = await query(
                `SELECT room_id
                 FROM rooms
                 WHERE room_id = ?
                 LIMIT 1`,
                [id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    success: false,
                    message: "Room not found."
                });
            }

            const duplicate = await query(
                `SELECT room_id
                 FROM rooms
                 WHERE room_number = ?
                   AND room_id <> ?
                 LIMIT 1`,
                [String(room_number).trim(), id]
            );

            if (duplicate.length) {
                return res.status(409).json({
                    success: false,
                    message: "Another room already uses this number."
                });
            }

            await query(
                `UPDATE rooms
                 SET room_number = ?,
                     room_type = ?,
                     price_per_night = ?,
                     status = ?
                 WHERE room_id = ?`,
                [
                    String(room_number).trim(),
                    room_type,
                    price,
                    status,
                    id
                ]
            );

            return res.json({
                success: true,
                message: "Room updated successfully."
            });

        } catch (error) {
            console.error("Update room error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to update room."
            });
        }
    }
);

// ======================================================
// CUSTOMER BOOKINGS
// ======================================================

app.get(
    "/api/bookings",
    requireCustomer,
    async (req, res) => {
        try {
            const bookings = await query(
                `SELECT
                    b.booking_id,
                    b.guest_id,
                    b.room_id,
                    b.number_of_guests,
                    b.check_in_date,
                    b.check_out_date,
                    b.booking_status,
                    b.created_at,
                    b.meal_preference,
                    b.special_requests,
                    b.payment_method,
                    b.payment_status,
                    b.amount_received,
                    g.full_name,
                    g.email,
                    g.phone,
                    r.room_number,
                    r.room_type,
                    r.price_per_night,
                    (
                        DATEDIFF(
                            b.check_out_date,
                            b.check_in_date
                        ) * r.price_per_night
                    ) AS total_amount,
                    GREATEST(
                        0,
                        (
                            DATEDIFF(
                                b.check_out_date,
                                b.check_in_date
                            ) * r.price_per_night
                        ) - COALESCE(b.amount_received, 0)
                    ) AS balance_due
                 FROM bookings b
                 LEFT JOIN guests g
                    ON b.guest_id = g.guest_id
                 LEFT JOIN rooms r
                    ON b.room_id = r.room_id
                 WHERE b.guest_id = ?
                 ORDER BY b.created_at DESC`,
                [req.session.customer.id]
            );

            return res.json({
                success: true,
                bookings
            });

        } catch (error) {
            console.error("Get customer bookings error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to load booking information."
            });
        }
    }
);

// ======================================================
// ADMIN BOOKINGS
// ======================================================

app.get(
    "/api/admin/bookings",
    requireAdmin,
    async (req, res) => {
        try {
            const bookings = await query(
                `SELECT
                    b.booking_id,
                    b.guest_id,
                    b.room_id,
                    b.number_of_guests,
                    b.check_in_date,
                    b.check_out_date,
                    b.booking_status,
                    b.created_at,
                    b.meal_preference,
                    b.special_requests,
                    b.payment_method,

                    g.full_name,
                    g.email,
                    g.phone,

                    r.room_number,
                    r.room_type,
                    r.price_per_night,

                    (
                        DATEDIFF(
                            b.check_out_date,
                            b.check_in_date
                        ) * r.price_per_night
                    ) AS total_amount,

                    COALESCE(
                        b.payment_status,
                        'Pending'
                    ) AS payment_status,

                    COALESCE(
                        b.amount_received,
                        b.amount_paid,
                        0
                    ) AS amount_received,

                    GREATEST(
                        0,
                        (
                            DATEDIFF(
                                b.check_out_date,
                                b.check_in_date
                            ) * r.price_per_night
                        )
                        -
                        COALESCE(
                            b.amount_received,
                            b.amount_paid,
                            0
                        )
                    ) AS balance_due

                 FROM bookings b

                 LEFT JOIN guests g
                    ON b.guest_id = g.guest_id

                 LEFT JOIN rooms r
                    ON b.room_id = r.room_id

                 ORDER BY
                    b.created_at DESC,
                    b.booking_id DESC`
            );

            return res.json({
                success: true,
                bookings
            });

        } catch (error) {
            console.error("Admin bookings error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to load booking records.",
                error: error.message
            });
        }
    }
);

// ======================================================
// CREATE CUSTOMER BOOKING
// ======================================================

app.post(
    "/api/bookings",
    requireCustomer,
    async (req, res) => {

        let connection;

        try {
            const {
                room_id,
                number_of_guests,
                check_in_date,
                check_out_date,
                meal_preference,
                special_requests,
                payment_method
            } = req.body || {};

            const roomId = Number(room_id);
            const guestCount = Number(number_of_guests);

            function validDate(value) {
                if (
                    typeof value !== "string" ||
                    !/^\d{4}-\d{2}-\d{2}$/.test(value)
                ) {
                    return false;
                }

                const date = new Date(`${value}T00:00:00Z`);

                return (
                    !Number.isNaN(date.getTime()) &&
                    date.toISOString().slice(0, 10) === value
                );
            }

            if (
                !Number.isInteger(roomId) ||
                roomId <= 0 ||
                !Number.isInteger(guestCount) ||
                guestCount < 1 ||
                !validDate(check_in_date) ||
                !validDate(check_out_date) ||
                check_out_date <= check_in_date
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Please provide a valid room, number of guests and booking dates."
                });
            }

            const meals = [
                "Breakfast",
                "Half Board",
                "Full Board",
                "No Meals"
            ];

            const payments = [
                "MTN Mobile Money",
                "Airtel Money",
                "Visa Card",
                "Mastercard",
                "Bank Transfer"
            ];

            if (!meals.includes(meal_preference)) {
                return res.status(400).json({
                    success: false,
                    message: "Please select a valid meal preference."
                });
            }

            if (!payments.includes(payment_method)) {
                return res.status(400).json({
                    success: false,
                    message: "Please select a valid payment method."
                });
            }

            const requests = String(special_requests || "").trim();

            if (requests.length > 5000) {
                return res.status(400).json({
                    success: false,
                    message: "Special requests must not exceed 5000 characters."
                });
            }

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const checkInDate = new Date(`${check_in_date}T00:00:00`);

            if (checkInDate < today) {
                return res.status(400).json({
                    success: false,
                    message: "Check-in date cannot be in the past."
                });
            }

            connection = await pool.getConnection();

            await connection.beginTransaction();

            const [rooms] = await connection.execute(
                `SELECT
                    room_id,
                    room_number,
                    room_type,
                    price_per_night,
                    status
                 FROM rooms
                 WHERE room_id = ?
                 FOR UPDATE`,
                [roomId]
            );

            if (!rooms.length) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message: "The selected room does not exist."
                });
            }

            const room = rooms[0];

            const [conflicts] = await connection.execute(
                `SELECT booking_id
                 FROM bookings
                 WHERE room_id = ?
                   AND booking_status IN ('Booked', 'Checked In')
                   AND check_in_date < ?
                   AND check_out_date > ?
                 LIMIT 1
                 FOR UPDATE`,
                [roomId, check_out_date, check_in_date]
            );

            if (conflicts.length) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message: "This room has already been booked for some or all of those dates."
                });
            }

            if (room.status === "Maintenance") {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message: "This room is currently under maintenance."
                });
            }

            const [customers] = await connection.execute(
                `SELECT guest_id
                 FROM guests
                 WHERE guest_id = ?
                 LIMIT 1`,
                [req.session.customer.id]
            );

            if (!customers.length) {
                await connection.rollback();

                return res.status(401).json({
                    success: false,
                    message: "Your customer account could not be found. Please login again."
                });
            }

            const start = new Date(`${check_in_date}T00:00:00Z`);
            const end = new Date(`${check_out_date}T00:00:00Z`);

            const nights = Math.round(
                (end - start) / (24 * 60 * 60 * 1000)
            );

            const rate = Number(room.price_per_night);

            const total = Number((rate * nights).toFixed(2));

            const [result] = await connection.execute(
                `INSERT INTO bookings
                 (
                    guest_id,
                    room_id,
                    number_of_guests,
                    check_in_date,
                    check_out_date,
                    booking_status,
                    meal_preference,
                    special_requests,
                    payment_method,
                    payment_status,
                    amount_received,
                    amount_paid
                 )
                 VALUES
                 (?, ?, ?, ?, ?, 'Booked', ?, ?, ?, 'Pending', 0, 0)`,
                [
                    req.session.customer.id,
                    roomId,
                    guestCount,
                    check_in_date,
                    check_out_date,
                    meal_preference,
                    requests || null,
                    payment_method
                ]
            );

            await connection.commit();

            return res.status(201).json({
                success: true,
                message: "Booking saved successfully.",
                booking_id: result.insertId,
                total_amount: total,
                amount_received: 0,
                balance_due: total,
                payment_status: "Pending",
                number_of_nights: nights,
                room: {
                    room_id: room.room_id,
                    room_number: room.room_number,
                    room_type: room.room_type,
                    price_per_night: rate
                }
            });

        } catch (error) {

            if (connection) {
                try {
                    await connection.rollback();
                } catch (rollbackError) {
                    console.error("Booking rollback error:", rollbackError);
                }
            }

            console.error("Create booking error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to save the booking.",
                error: error.message
            });

        } finally {
            if (connection) {
                connection.release();
            }
        }
    }
);

// ======================================================
// UPDATE BOOKING STATUS
// ======================================================

app.put(
    "/api/bookings/:id/status",
    requireAdmin,
    async (req, res) => {

        let connection;

        try {
            const bookingId = Number(req.params.id);

            const { booking_status } = req.body || {};

            const allowed = [
                "Booked",
                "Checked In",
                "Checked Out",
                "Cancelled"
            ];

            if (
                !Number.isInteger(bookingId) ||
                bookingId <= 0 ||
                !allowed.includes(booking_status)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid booking ID or booking status."
                });
            }

            connection = await pool.getConnection();

            await connection.beginTransaction();

            const [bookings] = await connection.execute(
                `SELECT
                    booking_id,
                    room_id
                 FROM bookings
                 WHERE booking_id = ?
                 FOR UPDATE`,
                [bookingId]
            );

            if (!bookings.length) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message: "Booking not found."
                });
            }

            const roomId = bookings[0].room_id;

            await connection.execute(
                `UPDATE bookings
                 SET booking_status = ?
                 WHERE booking_id = ?`,
                [booking_status, bookingId]
            );

            if (booking_status === "Checked In") {

                await connection.execute(
                    `UPDATE rooms
                     SET status = 'Occupied'
                     WHERE room_id = ?
                       AND status <> 'Maintenance'`,
                    [roomId]
                );

            } else if (
                booking_status === "Checked Out" ||
                booking_status === "Cancelled" ||
                booking_status === "Booked"
            ) {

                await connection.execute(
                    `UPDATE rooms r
                     SET status =
                         CASE
                            WHEN r.status = 'Maintenance'
                                THEN 'Maintenance'

                            WHEN EXISTS (
                                SELECT 1
                                FROM bookings b
                                WHERE b.room_id = r.room_id
                                  AND b.booking_status = 'Checked In'
                                  AND b.check_in_date <= CURDATE()
                                  AND b.check_out_date > CURDATE()
                                  AND b.booking_id <> ?
                            )
                                THEN 'Occupied'

                            ELSE 'Available'
                         END
                     WHERE r.room_id = ?`,
                    [bookingId, roomId]
                );
            }

            await connection.commit();

            return res.json({
                success: true,
                message: "Booking status updated successfully.",
                booking_status
            });

        } catch (error) {

            if (connection) {
                try {
                    await connection.rollback();
                } catch (rollbackError) {
                    console.error("Status rollback error:", rollbackError);
                }
            }

            console.error("Update booking status error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to update booking status.",
                error: error.message
            });

        } finally {
            if (connection) {
                connection.release();
            }
        }
    }
);

// ======================================================
// ADMIN DASHBOARD SUMMARY
// ======================================================

app.get(
    "/api/admin/dashboard",
    requireAdmin,
    async (req, res) => {
        try {

            const bookingCount = await query(
                `SELECT COUNT(*) AS total
                 FROM bookings`
            );

            const roomCount = await query(
                `SELECT COUNT(*) AS total
                 FROM rooms`
            );

            const availableRoomCount = await query(
                `SELECT COUNT(*) AS total
                 FROM rooms r
                 WHERE r.status = 'Available'
                   AND NOT EXISTS (
                       SELECT 1
                       FROM bookings b
                       WHERE b.room_id = r.room_id
                         AND b.booking_status IN ('Booked', 'Checked In')
                         AND b.check_in_date <= CURDATE()
                         AND b.check_out_date > CURDATE()
                   )`
            );

            const guestCount = await query(
                `SELECT COUNT(*) AS total
                 FROM guests`
            );

            const orderCount = await query(
                `SELECT COUNT(*) AS total
                 FROM restaurant_orders`
            );

            const requestCount = await query(
                `SELECT COUNT(*) AS total
                 FROM service_requests
                 WHERE request_status = 'Pending'`
            );

            const bookingValues = await query(
                `SELECT
                    COALESCE(
                        SUM(
                            DATEDIFF(
                                b.check_out_date,
                                b.check_in_date
                            ) * r.price_per_night
                        ),
                        0
                    ) AS total
                 FROM bookings b
                 LEFT JOIN rooms r
                    ON b.room_id = r.room_id
                 WHERE b.booking_status <> 'Cancelled'`
            );

            const receivedResult = await query(
                `SELECT
                    COALESCE(
                        SUM(
                            COALESCE(
                                amount_received,
                                amount_paid,
                                0
                            )
                        ),
                        0
                    ) AS total
                 FROM bookings`
            );

            const totalRooms = Number(roomCount[0]?.total || 0);
            const availableRooms = Number(availableRoomCount[0]?.total || 0);
            const occupiedOrUnavailable = Math.max(0, totalRooms - availableRooms);
            const totalValue = Number(bookingValues[0]?.total || 0);
            const received = Number(receivedResult[0]?.total || 0);

            return res.json({
                success: true,

                totalBookings: Number(bookingCount[0]?.total || 0),

                totalRooms,

                availableRooms,

                occupiedOrUnavailable,

                unavailableRooms: occupiedOrUnavailable,

                foodOrders: Number(orderCount[0]?.total || 0),

                pendingRequests: Number(requestCount[0]?.total || 0),

                eventInquiries: 0,

                registeredGuests: Number(guestCount[0]?.total || 0),

                revenueReceived: received,

                outstandingBalance: Math.max(0, totalValue - received)
            });

        } catch (error) {

            console.error("Dashboard summary error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to load dashboard summary.",
                error: error.message
            });
        }
    }
);

// ======================================================
// ADMIN GUEST RECORDS
// ======================================================

app.get(
    "/api/admin/guests",
    requireAdmin,
    async (req, res) => {
        try {
            const guests = await query(
                `SELECT
                    guest_id,
                    full_name,
                    email,
                    phone
                 FROM guests
                 ORDER BY guest_id DESC`
            );

            return res.json({
                success: true,
                guests
            });

        } catch (error) {
            console.error("Admin guests error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to load guest records."
            });
        }
    }
);

// ======================================================
// ADMIN REGISTER GUEST (used by the "Register Guest" form)
// NEW ROUTE - fixes "API route not found" on POST /api/guests
// ======================================================

app.post(
    "/api/guests",
    requireAdmin,
    async (req, res) => {
        try {
            const body = req.body || {};

            const fullName = String(body.full_name || body.name || "").trim();
            const email = String(body.email || "").trim().toLowerCase();
            const phone = String(body.phone || "").trim();
            const gender = String(body.gender || "").trim();
            const address = String(body.address || "").trim();

            if (!fullName || !phone) {
                return res.status(400).json({
                    success: false,
                    message: "Full name and phone number are required."
                });
            }

            if (
                fullName.length > 100 ||
                email.length > 150 ||
                phone.length > 30 ||
                address.length > 1000
            ) {
                return res.status(400).json({
                    success: false,
                    message: "One or more fields exceed the allowed length."
                });
            }

            if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                return res.status(400).json({
                    success: false,
                    message: "Please enter a valid email address."
                });
            }

            // Only insert into columns that really exist in the guests table
            const cols = await getColumns("guests");

            if (email && cols.has("email")) {
                const existing = await query(
                    `SELECT guest_id
                     FROM guests
                     WHERE email = ?
                     LIMIT 1`,
                    [email]
                );

                if (existing.length) {
                    return res.status(409).json({
                        success: false,
                        message: "A guest with this email already exists."
                    });
                }
            }

            const data = { full_name: fullName, phone };

            if (cols.has("email")) data.email = email || null;
            if (cols.has("gender")) data.gender = gender || null;
            if (cols.has("address")) data.address = address || null;

            const names = Object.keys(data);

            const result = await query(
                `INSERT INTO guests (${names.map(n => `\`${n}\``).join(", ")})
                 VALUES (${names.map(() => "?").join(", ")})`,
                names.map(n => data[n])
            );

            return res.status(201).json({
                success: true,
                message: "Guest registered successfully.",
                guest: {
                    guest_id: result.insertId,
                    ...data
                }
            });

        } catch (error) {
            console.error("Register guest error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to register guest.",
                error: error.message
            });
        }
    }
);

// ======================================================
// SERVICE REQUEST SUBMISSION
// ======================================================

app.post(
    "/api/service-requests",
    async (req, res) => {
        try {
            const {
                guest_name,
                room_number,
                phone,
                service_type,
                request_details,
                preferred_time
            } = req.body || {};

            const name = String(guest_name || "").trim();
            const room = String(room_number || "").trim();
            const guestPhone = String(phone || "").trim();
            const type = String(service_type || "").trim();
            const details = String(request_details || "").trim();
            const time = String(preferred_time || "").trim();

            if (
                !name ||
                !type ||
                !details
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Guest name, service type and request details are required."
                });
            }

            if (
                name.length > 100 ||
                room.length > 30 ||
                guestPhone.length > 30 ||
                type.length > 100 ||
                details.length > 5000 ||
                time.length > 100
            ) {
                return res.status(400).json({
                    success: false,
                    message: "One or more fields exceed the allowed length."
                });
            }

            const result = await query(
                `INSERT INTO service_requests
                 (
                    guest_name,
                    room_number,
                    phone,
                    service_type,
                    request_details,
                    preferred_time
                 )
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                    name,
                    room || null,
                    guestPhone || null,
                    type,
                    details,
                    time || null
                ]
            );

            return res.status(201).json({
                success: true,
                message: "Your service request has been submitted successfully.",
                request_id: result.insertId
            });

        } catch (error) {
            console.error("Service request error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to submit your service request."
            });
        }
    }
);

// ======================================================
// RESTAURANT MENU
// ======================================================

const restaurantMenuPrices = {
    "Chicken brochettes": 8000,
    "Grilled tilapia": 12000,
    "Isombe and rice": 6000,
    "Vegetable burger": 9000,
    "Passion fruit juice": 3000,
    "Rwandan coffee": 2500,
    "Soft drink": 2000,
    "Bottled water": 1000
};

const allowedRestaurantPaymentMethods = [
    "MTN Mobile Money",
    "Airtel Money",
    "Visa Card",
    "Mastercard",
    "Bank Transfer",
    "Cash"
];

// ======================================================
// RESTAURANT ORDER ITEMS LOADER
// ======================================================

async function getRestaurantOrderItems(orderIds) {

    if (!orderIds.length) {
        return [];
    }

    if (!(await tableExists("restaurant_order_items"))) {
        return [];
    }

    const columns = await getColumns("restaurant_order_items");

    const required = [
        "order_id",
        "item_name",
        "quantity",
        "unit_price",
        "subtotal"
    ];

    for (const column of required) {
        if (!columns.has(column)) {
            return [];
        }
    }

    const placeholders = orderIds.map(() => "?").join(",");

    return await query(
        `SELECT
            item_id,
            order_id,
            item_name,
            quantity,
            unit_price,
            subtotal
         FROM restaurant_order_items
         WHERE order_id IN (${placeholders})
         ORDER BY item_id ASC`,
        orderIds
    );
}

// ======================================================
// NORMALIZE OLD RESTAURANT ORDER ITEMS
// ======================================================

function parseLegacyOrderItems(value) {

    if (!value) {
        return [];
    }

    if (Array.isArray(value)) {
        return value;
    }

    if (typeof value !== "string") {
        return [];
    }

    try {
        const parsed = JSON.parse(value);

        if (Array.isArray(parsed)) {
            return parsed;
        }

        if (
            parsed &&
            Array.isArray(parsed.items)
        ) {
            return parsed.items;
        }

        return [];
    } catch (error) {
        return [];
    }
}

// ======================================================
// LOAD ALL RESTAURANT ORDERS
// ======================================================

async function loadRestaurantOrders() {

    if (!(await tableExists("restaurant_orders"))) {
        return [];
    }

    const orders = await query(
        `SELECT *
         FROM restaurant_orders
         ORDER BY created_at DESC, order_id DESC`
    );

    if (!orders.length) {
        return [];
    }

    const ids = orders.map(order => order.order_id);

    const itemRows = await getRestaurantOrderItems(ids);

    const grouped = {};

    for (const item of itemRows) {
        if (!grouped[item.order_id]) {
            grouped[item.order_id] = [];
        }

        grouped[item.order_id].push(item);
    }

    return orders.map(order => {

        let items = grouped[order.order_id] || [];

        if (!items.length) {
            items = parseLegacyOrderItems(order.order_items);
        }

        return {
            ...order,

            estimated_total: Number(order.total_amount || 0),

            order_items: items,

            items
        };
    });
}

// ======================================================
// ADMIN SERVICE REQUESTS + FOOD ORDERS
// ======================================================

app.get(
    "/api/admin/service-requests",
    requireAdmin,
    async (req, res) => {
        try {

            const requests = await query(
                `SELECT
                    request_id,
                    guest_name,
                    room_number,
                    phone,
                    service_type,
                    request_details,
                    preferred_time,
                    request_status,
                    assigned_staff,
                    created_at
                 FROM service_requests
                 ORDER BY created_at DESC`
            );

            const orders = await loadRestaurantOrders();

            return res.json({
                success: true,
                requests,
                orders
            });

        } catch (error) {

            console.error("Admin service requests error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to load service requests and food orders.",
                error: error.message
            });
        }
    }
);

// ======================================================
// UPDATE SERVICE REQUEST
// ======================================================

app.put(
    "/api/admin/service-requests/:id",
    requireAdmin,
    async (req, res) => {
        try {

            const id = Number(req.params.id);

            const {
                request_status,
                assigned_staff
            } = req.body || {};

            const allowed = [
                "Pending",
                "In Progress",
                "Completed",
                "Cancelled"
            ];

            if (
                !Number.isInteger(id) ||
                id <= 0 ||
                !allowed.includes(request_status)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid service request ID or status."
                });
            }

            const existing = await query(
                `SELECT request_id
                 FROM service_requests
                 WHERE request_id = ?
                 LIMIT 1`,
                [id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    success: false,
                    message: "Service request not found."
                });
            }

            await query(
                `UPDATE service_requests
                 SET request_status = ?,
                     assigned_staff = ?
                 WHERE request_id = ?`,
                [
                    request_status,
                    String(assigned_staff || "").trim() || null,
                    id
                ]
            );

            return res.json({
                success: true,
                message: "Service request updated successfully."
            });

        } catch (error) {

            console.error("Update service request error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to update service request.",
                error: error.message
            });
        }
    }
);

// ======================================================
// SUBMIT RESTAURANT ORDER
// ======================================================

app.post(
    "/api/food-orders",
    async (req, res) => {

        let connection;

        try {

            const {
                guest_name,
                room_number,
                phone,
                order_items,
                special_instructions
            } = req.body || {};

            const name = String(guest_name || "").trim();
            const room = String(room_number || "").trim();
            const guestPhone = String(phone || "").trim();
            const instructions = String(special_instructions || "").trim();

            if (!name) {
                return res.status(400).json({
                    success: false,
                    message: "Guest name is required."
                });
            }

            if (
                name.length > 150 ||
                room.length > 30 ||
                guestPhone.length > 30 ||
                instructions.length > 5000
            ) {
                return res.status(400).json({
                    success: false,
                    message: "One or more fields exceed the allowed length."
                });
            }

            if (
                !Array.isArray(order_items) ||
                order_items.length === 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Please select at least one food or drink item."
                });
            }

            if (order_items.length > 20) {
                return res.status(400).json({
                    success: false,
                    message: "Too many order items."
                });
            }

            const validatedItems = [];

            let total = 0;

            for (const item of order_items) {

                const itemName = String(item?.name || "").trim();

                const quantity = Number(item?.quantity);

                if (
                    !Object.prototype.hasOwnProperty.call(
                        restaurantMenuPrices,
                        itemName
                    )
                ) {
                    return res.status(400).json({
                        success: false,
                        message: `Invalid restaurant menu item: ${itemName}`
                    });
                }

                if (
                    !Number.isInteger(quantity) ||
                    quantity < 1 ||
                    quantity > 5
                ) {
                    return res.status(400).json({
                        success: false,
                        message: `Invalid quantity for ${itemName}.`
                    });
                }

                const unitPrice = Number(restaurantMenuPrices[itemName]);

                const subtotal = unitPrice * quantity;

                total += subtotal;

                validatedItems.push({
                    name: itemName,
                    quantity,
                    unitPrice,
                    subtotal
                });
            }

            if (
                !validatedItems.length ||
                total <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Your order contains no valid items."
                });
            }

            connection = await pool.getConnection();

            await connection.beginTransaction();

            const [result] = await connection.execute(
                `INSERT INTO restaurant_orders
                (
                    user_id,
                    guest_name,
                    guest_email,
                    order_items,
                    total_amount,
                    order_status,
                    assigned_staff,
                    room_number,
                    phone,
                    service_type,
                    special_instructions,
                    payment_status,
                    payment_method,
                    amount_paid
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    null,
                    name,
                    null,
                    JSON.stringify(validatedItems),
                    total,
                    "Pending",
                    null,
                    room || null,
                    guestPhone || null,
                    "Restaurant & Dining",
                    instructions || null,
                    "Unpaid",
                    null,
                    0
                ]
            );

            const orderId = result.insertId;

            for (const item of validatedItems) {

                await connection.execute(
                    `INSERT INTO restaurant_order_items
                    (
                        order_id,
                        item_name,
                        quantity,
                        unit_price,
                        subtotal
                    )
                    VALUES (?, ?, ?, ?, ?)`,
                    [
                        orderId,
                        item.name,
                        item.quantity,
                        item.unitPrice,
                        item.subtotal
                    ]
                );
            }

            await connection.commit();

            return res.status(201).json({
                success: true,
                message: `Your restaurant order #${orderId} has been submitted successfully.`,
                order_id: orderId,
                total_amount: total,
                estimated_total: total,
                currency: "RWF",
                payment_status: "Unpaid",
                order_status: "Pending",
                items: validatedItems
            });

        } catch (error) {

            if (connection) {
                try {
                    await connection.rollback();
                } catch (rollbackError) {
                    console.error("Restaurant rollback error:", rollbackError);
                }
            }

            console.error("Restaurant order error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to submit your restaurant order.",
                error: error.message
            });

        } finally {

            if (connection) {
                connection.release();
            }
        }
    }
);

// ======================================================
// ADMIN RESTAURANT ORDERS
// ======================================================

app.get(
    "/api/admin/restaurant-orders",
    requireAdmin,
    async (req, res) => {
        try {

            const orders = await loadRestaurantOrders();

            return res.json({
                success: true,
                count: orders.length,
                orders
            });

        } catch (error) {

            console.error("Get restaurant orders error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to load restaurant orders.",
                error: error.message
            });
        }
    }
);

// ======================================================
// ADMIN UPDATE FOOD ORDER
// ======================================================

app.put(
    "/api/admin/food-orders/:id",
    requireAdmin,
    async (req, res) => {
        try {

            const id = Number(req.params.id);

            const {
                order_status,
                assigned_staff,
                payment_status
            } = req.body || {};

            const orderStatuses = [
                "Pending",
                "Preparing",
                "Ready",
                "Delivered",
                "Cancelled"
            ];

            const paymentStatuses = [
                "Unpaid",
                "Paid",
                "Partially Paid"
            ];

            if (
                !Number.isInteger(id) ||
                id <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid food order ID."
                });
            }

            if (
                order_status !== undefined &&
                !orderStatuses.includes(order_status)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid order status."
                });
            }

            if (
                payment_status !== undefined &&
                !paymentStatuses.includes(payment_status)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid payment status."
                });
            }

            const existing = await query(
                `SELECT order_id
                 FROM restaurant_orders
                 WHERE order_id = ?
                 LIMIT 1`,
                [id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    success: false,
                    message: "Food order not found."
                });
            }

            const updates = [];
            const values = [];

            if (order_status !== undefined) {
                updates.push("order_status = ?");
                values.push(order_status);
            }

            if (payment_status !== undefined) {
                updates.push("payment_status = ?");
                values.push(payment_status);
            }

            if (assigned_staff !== undefined) {
                updates.push("assigned_staff = ?");
                values.push(String(assigned_staff || "").trim() || null);
            }

            if (!updates.length) {
                return res.status(400).json({
                    success: false,
                    message: "No update information was supplied."
                });
            }

            await query(
                `UPDATE restaurant_orders
                 SET ${updates.join(", ")}
                 WHERE order_id = ?`,
                [...values, id]
            );

            return res.json({
                success: true,
                message: "Food order updated successfully."
            });

        } catch (error) {

            console.error("Update food order error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to update food order.",
                error: error.message
            });
        }
    }
);

// ======================================================
// ADMIN RESTAURANT ORDER DETAILS
// ======================================================

app.get(
    "/api/admin/restaurant-orders/:id",
    requireAdmin,
    async (req, res) => {
        try {

            const id = Number(req.params.id);

            if (
                !Number.isInteger(id) ||
                id <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid restaurant order ID."
                });
            }

            const orders = await query(
                `SELECT *
                 FROM restaurant_orders
                 WHERE order_id = ?
                 LIMIT 1`,
                [id]
            );

            if (!orders.length) {
                return res.status(404).json({
                    success: false,
                    message: "Restaurant order not found."
                });
            }

            const itemRows = await getRestaurantOrderItems([id]);

            let items = itemRows;

            if (!items.length) {
                items = parseLegacyOrderItems(orders[0].order_items);
            }

            return res.json({
                success: true,
                order: {
                    ...orders[0],
                    items,
                    order_items: items
                }
            });

        } catch (error) {

            console.error("Get individual restaurant order error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to load restaurant order.",
                error: error.message
            });
        }
    }
);

// ======================================================
// RECORD RESTAURANT PAYMENT
// ======================================================

app.put(
    "/api/admin/restaurant-orders/:id/payment",
    requireAdmin,
    async (req, res) => {

        let connection;

        try {

            const id = Number(req.params.id);

            const {
                payment_method,
                amount_paid
            } = req.body || {};

            const amount = Number(amount_paid);

            if (
                !Number.isInteger(id) ||
                id <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid restaurant order ID."
                });
            }

            if (!allowedRestaurantPaymentMethods.includes(payment_method)) {
                return res.status(400).json({
                    success: false,
                    message: "Select a valid payment method."
                });
            }

            if (
                !Number.isFinite(amount) ||
                amount <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Enter a valid amount paid."
                });
            }

            connection = await pool.getConnection();

            await connection.beginTransaction();

            const [orders] = await connection.execute(
                `SELECT
                    order_id,
                    total_amount,
                    payment_status
                 FROM restaurant_orders
                 WHERE order_id = ?
                 FOR UPDATE`,
                [id]
            );

            if (!orders.length) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message: "Restaurant order not found."
                });
            }

            const order = orders[0];

            if (order.payment_status === "Paid") {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message: "This order has already been marked as paid."
                });
            }

            const total = Number(order.total_amount || 0);

            if (
                Math.round(amount * 100) !==
                Math.round(total * 100)
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message: "The amount paid must exactly match the order total.",
                    total_amount: total
                });
            }

            await connection.execute(
                `UPDATE restaurant_orders
                 SET payment_status = 'Paid',
                     payment_method = ?,
                     amount_paid = ?,
                     paid_at = NOW()
                 WHERE order_id = ?`,
                [payment_method, amount, id]
            );

            await connection.commit();

            return res.json({
                success: true,
                message: "Payment recorded successfully.",
                order_id: id,
                payment_status: "Paid",
                payment_method,
                amount_paid: amount,
                currency: "RWF"
            });

        } catch (error) {

            if (connection) {
                try {
                    await connection.rollback();
                } catch (rollbackError) {
                    console.error("Payment rollback error:", rollbackError);
                }
            }

            console.error("Restaurant payment error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to record restaurant payment.",
                error: error.message
            });

        } finally {
            if (connection) {
                connection.release();
            }
        }
    }
);

// ======================================================
// UPDATE RESTAURANT ORDER STATUS
// ======================================================

app.put(
    "/api/admin/restaurant-orders/:id/status",
    requireAdmin,
    async (req, res) => {
        try {

            const id = Number(req.params.id);

            const { order_status } = req.body || {};

            const allowed = [
                "Pending",
                "Preparing",
                "Ready",
                "Delivered",
                "Cancelled"
            ];

            if (
                !Number.isInteger(id) ||
                id <= 0 ||
                !allowed.includes(order_status)
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid order ID or status."
                });
            }

            const existing = await query(
                `SELECT order_id
                 FROM restaurant_orders
                 WHERE order_id = ?
                 LIMIT 1`,
                [id]
            );

            if (!existing.length) {
                return res.status(404).json({
                    success: false,
                    message: "Restaurant order not found."
                });
            }

            await query(
                `UPDATE restaurant_orders
                 SET order_status = ?
                 WHERE order_id = ?`,
                [order_status, id]
            );

            return res.json({
                success: true,
                message: "Restaurant order status updated successfully."
            });

        } catch (error) {

            console.error("Update restaurant order status error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to update restaurant order status."
            });
        }
    }
);

// ======================================================
// RESTAURANT PAYMENT RECEIPT
// ======================================================

app.get(
    "/api/admin/restaurant-orders/:id/receipt",
    requireAdmin,
    async (req, res) => {
        try {

            const id = Number(req.params.id);

            if (
                !Number.isInteger(id) ||
                id <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid restaurant order ID."
                });
            }

            const orders = await query(
                `SELECT
                    order_id,
                    guest_name,
                    room_number,
                    phone,
                    service_type,
                    total_amount,
                    payment_status,
                    payment_method,
                    amount_paid,
                    paid_at,
                    created_at,
                    order_items
                 FROM restaurant_orders
                 WHERE order_id = ?
                 LIMIT 1`,
                [id]
            );

            if (!orders.length) {
                return res.status(404).json({
                    success: false,
                    message: "Restaurant order not found."
                });
            }

            const order = orders[0];

            if (order.payment_status !== "Paid") {
                return res.status(409).json({
                    success: false,
                    message: "Payment must be recorded before printing a paid receipt."
                });
            }

            let items = await getRestaurantOrderItems([id]);

            if (!items.length) {
                items = parseLegacyOrderItems(order.order_items);
            }

            return res.json({
                success: true,
                receipt: {
                    receipt_title: "ROYAL HAVEN HOTEL",

                    receipt_subtitle: "Restaurant & Dining Payment Receipt",

                    order_id: order.order_id,

                    guest_name: order.guest_name,

                    room_number: order.room_number,

                    phone: order.phone,

                    service_type: order.service_type,

                    items,

                    total_amount: Number(order.total_amount || 0),

                    amount_paid: Number(order.amount_paid || 0),

                    payment_status: order.payment_status,

                    payment_method: order.payment_method,

                    paid_at: order.paid_at,

                    created_at: order.created_at,

                    currency: "RWF",

                    receipt_status: "PAID"
                }
            });

        } catch (error) {

            console.error("Restaurant receipt error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to generate receipt data."
            });
        }
    }
);

// ======================================================
// CONFIRM CASH BOOKING PAYMENT
// ======================================================

app.post(
    "/api/payments/:booking_id/confirm-cash",
    requireAdmin,
    async (req, res) => {
        try {

            const id = Number(req.params.booking_id);

            if (
                !Number.isInteger(id) ||
                id <= 0
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Invalid booking ID."
                });
            }

            const bookings = await query(
                `SELECT
                    b.booking_id,
                    DATEDIFF(
                        b.check_out_date,
                        b.check_in_date
                    ) * r.price_per_night
                    AS total_amount
                 FROM bookings b
                 LEFT JOIN rooms r
                    ON b.room_id = r.room_id
                 WHERE b.booking_id = ?
                 LIMIT 1`,
                [id]
            );

            if (!bookings.length) {
                return res.status(404).json({
                    success: false,
                    message: "Booking not found."
                });
            }

            const total = Number(bookings[0].total_amount || 0);

            await query(
                `UPDATE bookings
                 SET payment_status = 'Paid',
                     amount_received = ?,
                     amount_paid = ?
                 WHERE booking_id = ?`,
                [total, total, id]
            );

            return res.json({
                success: true,
                message: "Cash payment confirmed successfully.",
                booking_id: id,
                payment_status: "Paid",
                amount_received: total
            });

        } catch (error) {

            console.error("Confirm cash payment error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to confirm cash payment.",
                error: error.message
            });
        }
    }
);

// ======================================================
// HOTEL CONTACT INFORMATION
// ======================================================

app.get(
    "/api/contact-info",
    async (req, res) => {
        try {

            const contacts = await query(
                `SELECT
                    hotel_name,
                    address,
                    phone,
                    email,
                    website
                 FROM hotel_contact_info
                 ORDER BY id ASC
                 LIMIT 1`
            );

            return res.json({
                success: true,
                contact: contacts[0] || {
                    hotel_name: "ROYAL HAVEN HOTEL",
                    address: "",
                    phone: "",
                    email: "",
                    website: ""
                }
            });

        } catch (error) {

            console.error("Get contact information error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to load hotel contact information."
            });
        }
    }
);

// ======================================================
// UPDATE HOTEL CONTACT INFORMATION
// ======================================================

app.put(
    "/api/contact-info",
    requireAdmin,
    async (req, res) => {
        try {

            const {
                hotel_name,
                address,
                phone,
                email,
                website
            } = req.body || {};

            const contact = {
                hotel_name: String(hotel_name || "").trim(),
                address: String(address || "").trim(),
                phone: String(phone || "").trim(),
                email: String(email || "").trim(),
                website: String(website || "").trim()
            };

            if (!contact.hotel_name) {
                return res.status(400).json({
                    success: false,
                    message: "Hotel name is required."
                });
            }

            if (
                contact.hotel_name.length > 150 ||
                contact.address.length > 255 ||
                contact.phone.length > 50 ||
                contact.email.length > 150 ||
                contact.website.length > 150
            ) {
                return res.status(400).json({
                    success: false,
                    message: "One or more contact fields are too long."
                });
            }

            const existing = await query(
                `SELECT id
                 FROM hotel_contact_info
                 ORDER BY id ASC
                 LIMIT 1`
            );

            if (existing.length) {

                await query(
                    `UPDATE hotel_contact_info
                     SET hotel_name = ?,
                         address = ?,
                         phone = ?,
                         email = ?,
                         website = ?
                     WHERE id = ?`,
                    [
                        contact.hotel_name,
                        contact.address,
                        contact.phone,
                        contact.email,
                        contact.website,
                        existing[0].id
                    ]
                );

            } else {

                await query(
                    `INSERT INTO hotel_contact_info
                     (
                        hotel_name,
                        address,
                        phone,
                        email,
                        website
                     )
                     VALUES (?, ?, ?, ?, ?)`,
                    [
                        contact.hotel_name,
                        contact.address,
                        contact.phone,
                        contact.email,
                        contact.website
                    ]
                );
            }

            return res.json({
                success: true,
                message: "Hotel contact information updated successfully.",
                contact
            });

        } catch (error) {

            console.error("Update contact information error:", error);

            return res.status(500).json({
                success: false,
                message: "Unable to update hotel contact information."
            });
        }
    }
);

// ======================================================
// ROOT
// ======================================================

app.get("/", (req, res) => {
    return res.json({
        success: true,
        message: "Hotel Guest Management System API is running!"
    });
});

// ======================================================
// DATABASE TEST
// ======================================================

app.get("/api/test", async (req, res) => {
    try {

        await query("SELECT 1");

        return res.json({
            success: true,
            message: "Database connected successfully."
        });

    } catch (error) {

        console.error("Database test error:", error);

        return res.status(500).json({
            success: false,
            message: "Database connection failed.",
            error: error.message
        });
    }
});

// ======================================================
// UNKNOWN API ROUTES
// (must stay BELOW every real /api route)
// ======================================================

app.use(
    "/api",
    (req, res) => {
        return res.status(404).json({
            success: false,
            message: "API route not found.",
            path: req.originalUrl
        });
    }
);

// ======================================================
// GLOBAL ERROR HANDLER
// ======================================================

app.use(
    (error, req, res, next) => {

        console.error("Server error:", error);

        if (res.headersSent) {
            return next(error);
        }

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
);

// ======================================================
// START SERVER
// ======================================================

async function startServer() {
    try {

        await query("SELECT 1");

        await ensureCustomerPasswordColumn();

        await ensureServiceTables();

        await ensureAdminDashboardSupport();

        console.log("==============================================");
        console.log("ROYAL HAVEN HOTEL BACKEND");
        console.log("Database connected successfully.");
        console.log("Customer authentication is ready.");
        console.log("Administrator authentication is ready.");
        console.log("Room management is ready.");
        console.log("Booking management is ready.");
        console.log("Dashboard APIs are ready.");
        console.log("Service request APIs are ready.");
        console.log("Restaurant order APIs are ready.");
        console.log("Hotel contact information API is ready.");
        console.log("==============================================");

        app.listen(
            PORT,
            () => {
                console.log(`Server running on http://localhost:${PORT}`);
                console.log(`Database test: http://localhost:${PORT}/api/test`);
                console.log(`Rooms: http://localhost:${PORT}/api/rooms`);
                console.log(`Admin dashboard: http://localhost:${PORT}/api/admin/dashboard`);
                console.log(`Admin rooms: http://localhost:${PORT}/api/admin/rooms`);
                console.log(`Admin guests: http://localhost:${PORT}/api/admin/guests`);
                console.log(`Admin bookings: http://localhost:${PORT}/api/admin/bookings`);
                console.log(`Admin services: http://localhost:${PORT}/api/admin/service-requests`);
                console.log(`Contact information: http://localhost:${PORT}/api/contact-info`);
            }
        );

    } catch (error) {

        console.error("Server startup failed:", error);

        process.exit(1);
    }
}

startServer();
