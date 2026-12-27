require("dotenv").config();

const { Pool } = require("pg");
const Redis = require("ioredis");

// PostgreSQL connection
const pool = new Pool({
    connectionString: process.env.DATABASE_URL
});

// Redis connection
const redis = new Redis(process.env.REDIS_URL);

// Test database connections
async function connectDB() {
    await pool.query("SELECT 1");
    console.log("PostgreSQL connected successfully");

    await redis.ping();
    console.log("Redis connected successfully");
}

module.exports = { pool, redis, connectDB };