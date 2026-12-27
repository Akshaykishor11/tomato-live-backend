
const express = require("express");
const bcrypt = require("bcryptjs");
const { randomUUID } = require("crypto");
const { z } = require("zod");

const { pool } = require("./db");
const { generateToken } = require("./auth");

const router = express.Router();

// Validate incoming request
const actorSchema = z.object({
    customers: z.number().int().min(0).max(500).default(1),
    restaurants: z.number().int().min(0).max(500).default(1),
    riders: z.number().int().min(0).max(500).default(1),
    rider_capacity: z.number().int().min(1).max(20).default(1),
    near: z.object({
        lat: z.number().min(-90).max(90),
        lng: z.number().min(-180).max(180)
    }).default({
        lat: 18.5204,
        lng: 73.8567
    })
});

router.post("/actors", async (req, res) => {

    const validation = actorSchema.safeParse(req.body);

    if (!validation.success) {
        return res.status(400).json({
            error: "Invalid actor configuration"
        });
    }

    const config = validation.data;
    let client;

    try {
        const passwordHash = await bcrypt.hash(
            randomUUID(), 10
        );

        client = await pool.connect();

        await client.query("BEGIN");

        const result = {
            customers: [],
            restaurants: [],
            riders: []
        };

        // Create user account
        async function createUser(role) {
            const email = `${role}-${randomUUID()}@example.com`;

            const query = await client.query(
                `INSERT INTO users
                (name, email, password_hash, role)
                VALUES ($1, $2, $3, $4)
                RETURNING id, role`,
                [role, email, passwordHash, role]
            );

            return query.rows[0];
        }

        // Create customers
        for (let i = 0; i < config.customers; i++) {
            const user = await createUser("customer");

            result.customers.push({
                id: user.id,
                token: generateToken(user)
            });
        }

        // Create restaurants
        for (let i = 0; i < config.restaurants; i++) {
            const user = await createUser("restaurant");

            const query = await client.query(
                `INSERT INTO restaurants
                (user_id, name, latitude, longitude)
                VALUES ($1, $2, $3, $4)
                RETURNING id`,
                [
                    user.id,
                    `Restaurant ${i + 1}`,
                    config.near.lat,
                    config.near.lng
                ]
            );

            result.restaurants.push({
                id: query.rows[0].id,
                token: generateToken(user)
            });
        }

        // Create riders
        for (let i = 0; i < config.riders; i++) {
            const user = await createUser("rider");

            const query = await client.query(
                `INSERT INTO riders
                (user_id, capacity, latitude, longitude)
                VALUES ($1, $2, $3, $4)
                RETURNING id, capacity`,
                [
                    user.id,
                    config.rider_capacity,
                    config.near.lat,
                    config.near.lng
                ]
            );

            result.riders.push({
                id: query.rows[0].id,
                token: generateToken(user),
                capacity: query.rows[0].capacity
            });
        }

        await client.query("COMMIT");

        res.status(201).json(result);

    } catch (error) {

        if (client) await client.query("ROLLBACK");

        console.error(error.message);

        res.status(500).json({
            error: "Actor creation failed"
        });

    } finally {

        if (client) client.release();

    }
});

module.exports = router;
