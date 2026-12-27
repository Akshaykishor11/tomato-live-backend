const { enqueueDispatch } = require("./queue");
const express = require("express");
const { createHash } = require("crypto");
const { z } = require("zod");

const { pool } = require("./db");
const { authenticate, authorize } = require("./auth");

const router = express.Router();

// Validate order details
const orderSchema = z.object({
    restaurant_id: z.string().uuid(),
    total: z.number().positive().max(9999999999.99)
        .multipleOf(0.01),
    delivery_latitude: z.number().min(-90).max(90),
    delivery_longitude: z.number().min(-180).max(180)
});

// Create order
router.post(
    "/",
    authenticate,
    authorize("customer"),
    async (req, res) => {

        const idempotencyKey = req.get("Idempotency-Key");

        if (!idempotencyKey || idempotencyKey.length > 255) {
            return res.status(400).json({
                error: "Valid Idempotency-Key is required"
            });
        }

        const validation = orderSchema.safeParse(req.body);

        if (!validation.success) {
            return res.status(400).json({
                error: "Invalid order details"
            });
        }

        const data = validation.data;

        // Generate hash of request data
        const requestHash = createHash("sha256")
            .update(JSON.stringify(data))
            .digest("hex");

        let client;

        try {
            client = await pool.connect();

            await client.query("BEGIN");

            // Create order without allowing duplicates
            const result = await client.query(
                `INSERT INTO orders (
                    customer_id,
                    restaurant_id,
                    total,
                    delivery_latitude,
                    delivery_longitude,
                    idempotency_key,
                    request_hash
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7)
                ON CONFLICT (customer_id, idempotency_key)
                DO NOTHING
                RETURNING *`,
                [
                    req.user.id,
                    data.restaurant_id,
                    data.total,
                    data.delivery_latitude,
                    data.delivery_longitude,
                    idempotencyKey,
                    requestHash
                ]
            );

            // Return newly created order
            if (result.rows.length > 0) {

    const order = result.rows[0];

    await client.query("COMMIT");

    try {
        await enqueueDispatch(order.id);
    } catch (error) {
        console.error("Dispatch enqueue failed:", error.message);
    }

    return res.status(201).json(order);
}

            // Find existing order
            const existing = await client.query(
                `SELECT * FROM orders
                 WHERE customer_id = $1
                 AND idempotency_key = $2`,
                [req.user.id, idempotencyKey]
            );

            const order = existing.rows[0];

            // Prevent reuse of key with different data
            if (order.request_hash !== requestHash) {
                await client.query("ROLLBACK");

                return res.status(409).json({
                    error: "Idempotency key already used with different order details"
                });
            }

            await client.query("COMMIT");

            return res.status(200).json(order);

        } catch (error) {

            if (client) await client.query("ROLLBACK");

            console.error(error.message);

            if (error.code === "23503") {
                return res.status(400).json({
                    error: "Invalid customer or restaurant"
                });
            }

            return res.status(500).json({
                error: "Order creation failed"
            });

        } finally {

            if (client) client.release();

        }
    }
);

// Allowed order status transitions
const transitions = {
    PLACED: ["ACCEPTED", "CANCELLED"],
    ACCEPTED: ["READY", "CANCELLED"],
    READY: ["PICKED_UP", "CANCELLED"],
    PICKED_UP: ["DELIVERED"],
    DELIVERED: [],
    CANCELLED: []
};

// Update order status
router.post("/:id/status", authenticate, async (req, res) => {

    const orderId = req.params.id;
    const newStatus = req.body.status;

    if (!z.string().uuid().safeParse(orderId).success) {
        return res.status(400).json({
            error: "Invalid order ID"
        });
    }

    if (!Object.keys(transitions).includes(newStatus)) {
        return res.status(400).json({
            error: "Invalid order status"
        });
    }

    let client;

    try {
        client = await pool.connect();
        await client.query("BEGIN");

        // Lock order to prevent simultaneous updates
        const result = await client.query(
            `SELECT o.*, 
                    r.user_id AS restaurant_user_id,
                    rd.user_id AS rider_user_id
             FROM orders o
             JOIN restaurants r ON o.restaurant_id = r.id
             LEFT JOIN riders rd ON o.rider_id = rd.id
             WHERE o.id = $1
             FOR UPDATE OF o`,
            [orderId]
        );

        if (result.rows.length === 0) {
            await client.query("ROLLBACK");

            return res.status(404).json({
                error: "Order not found"
            });
        }

        const order = result.rows[0];
        const { id, role } = req.user;

        let permitted = false;

        // Restaurant permissions
        if (
            role === "restaurant" &&
            id === order.restaurant_user_id &&
            ["ACCEPTED", "READY", "CANCELLED"].includes(newStatus)
        ) {
            permitted = true;
        }

        // Rider permissions
        if (
            role === "rider" &&
            id === order.rider_user_id &&
            ["PICKED_UP", "DELIVERED"].includes(newStatus)
        ) {
            permitted = true;
        }

        // Customer cancellation permission
        if (
            role === "customer" &&
            id === order.customer_id &&
            newStatus === "CANCELLED"
        ) {
            permitted = true;
        }

        if (!permitted) {
            await client.query("ROLLBACK");

            return res.status(403).json({
                error: "Access denied"
            });
        }

        // Validate status transition
        if (!transitions[order.status].includes(newStatus)) {
            await client.query("ROLLBACK");

            return res.status(409).json({
                error: `Cannot change ${order.status} to ${newStatus}`
            });
        }

        const updated = await client.query(
            `UPDATE orders
             SET status = $1, updated_at = NOW()
             WHERE id = $2
             RETURNING *`,
            [newStatus, orderId]
        );

        // Release rider capacity after completion
        if (
            order.rider_id &&
            ["DELIVERED", "CANCELLED"].includes(newStatus)
        ) {
            await client.query(
                `UPDATE riders
                 SET active_orders = active_orders - 1
                 WHERE id = $1 AND active_orders > 0`,
                [order.rider_id]
            );
        }

        // Cancel pending rider offers
        if (newStatus === "CANCELLED") {
            await client.query(
                `UPDATE rider_offers
                 SET status = 'REJECTED'
                 WHERE order_id = $1
                 AND status = 'PENDING'`,
                [orderId]
            );
        }

        await client.query("COMMIT");

        return res.json(updated.rows[0]);

    } catch (error) {

        if (client) await client.query("ROLLBACK");

        console.error(error.message);

        return res.status(500).json({
            error: "Status update failed"
        });

    } finally {

        if (client) client.release();

    }
});

// Get order details
router.get("/:id", authenticate, async (req, res) => {

    if (!z.string().uuid().safeParse(req.params.id).success) {
        return res.status(400).json({
            error: "Invalid order ID"
        });
    }

    try {
        const result = await pool.query(
            `SELECT o.*,
                    r.user_id AS restaurant_user_id,
                    rd.user_id AS rider_user_id
             FROM orders o
             JOIN restaurants r ON o.restaurant_id = r.id
             LEFT JOIN riders rd ON o.rider_id = rd.id
             WHERE o.id = $1`,
            [req.params.id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                error: "Order not found"
            });
        }

        const order = result.rows[0];
        const { id, role } = req.user;

        const permitted =
            (role === "customer" && id === order.customer_id) ||
            (role === "restaurant" && id === order.restaurant_user_id) ||
            (role === "rider" && id === order.rider_user_id);

        if (!permitted) {
            return res.status(403).json({
                error: "Access denied"
            });
        }

        delete order.request_hash;
        delete order.idempotency_key;
        delete order.restaurant_user_id;
        delete order.rider_user_id;

        return res.json(order);

    } catch (error) {

        console.error(error.message);

        return res.status(500).json({
            error: "Unable to retrieve order"
        });

    }
});


router.get("/:id/track", authenticate, async (req, res) => {

    const orderId = req.params.id;

    if (!z.string().uuid().safeParse(orderId).success) {
        return res.status(400).json({ error: "Invalid order ID" });
    }

    const query = `
        SELECT o.id, o.status, o.rider_id,
               o.delivery_latitude, o.delivery_longitude,
               rd.latitude, rd.longitude, rd.last_seen
        FROM orders o
        LEFT JOIN riders rd ON o.rider_id = rd.id
        WHERE o.id = $1 AND o.customer_id = $2
    `;

    const params = [orderId, req.user.id];

    try {
        const result = await pool.query(query, params);

        if (!result.rows.length) {
            return res.status(404).json({ error: "Order not found" });
        }
    } catch (error) {
        return res.status(500).json({ error: "Tracking failed" });
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();

    let timer;
    let closed = false;

    res.on("close", () => {
        closed = true;
        clearTimeout(timer);
    });

    async function sendUpdate() {
        try {
            const result = await pool.query(query, params);
            const order = result.rows[0];

            if (closed) return;

            if (!order) {
                return res.end();
            }

            let eta = null;

            const online = order.last_seen &&
                Date.now() - new Date(order.last_seen).getTime() < 60000;

            if (online && order.latitude != null &&
                order.longitude != null) {

                const distance = Math.hypot(
                    (order.delivery_latitude - order.latitude) * 111,
                    (order.delivery_longitude - order.longitude) *
                    111 * Math.cos(order.latitude * Math.PI / 180)
                );

                eta = Math.ceil((distance / 25) * 60);
            }

            if (order.status === "DELIVERED") eta = 0;
            if (order.status === "CANCELLED") eta = null;

            res.write(`data: ${JSON.stringify({
                order_id: order.id,
                status: order.status,
                rider_id: order.rider_id,
                lat: online ? order.latitude : null,
                lng: online ? order.longitude : null,
                eta_minutes: eta
            })}\n\n`);

            if (["DELIVERED", "CANCELLED"].includes(order.status)) {
                return res.end();
            }

            timer = setTimeout(sendUpdate, 5000);

        } catch (error) {
            res.end();
        }
    }

    sendUpdate();
});


module.exports = router;
