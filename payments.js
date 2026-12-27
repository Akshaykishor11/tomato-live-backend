
const express = require("express");
const crypto = require("crypto");
const { pool } = require("./db");
const { z } = require("zod");

const router = express.Router();

router.post("/webhook", async (req, res) => {

    const signature = req.headers["x-signature"] || "";
    const match = signature.match(/^t=(\d+),v1=([a-f0-9]{64})$/i);

    if (!match || !Buffer.isBuffer(req.body)) {
        return res.status(400).json({ error: "Invalid signature" });
    }

    const [, timestamp, hash] = match;

    const expected = crypto
        .createHmac("sha256", process.env.PAYMENT_WEBHOOK_SECRET)
        .update(`${timestamp}.`)
        .update(req.body)
        .digest();

    if (!crypto.timingSafeEqual(expected, Buffer.from(hash, "hex"))) {
        return res.status(401).json({ error: "Invalid signature" });
    }

    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
        return res.status(400).json({ error: "Expired signature" });
    }

    let client;

    try {
        const event = JSON.parse(req.body.toString());

        if (event.type !== "payment.succeeded") {
            return res.json({ received: true });
        }

        const validation = z.object({
            id: z.string().min(1).max(255),
            data: z.object({
                order_id: z.string().uuid(),
                amount: z.number().positive()
            })
        }).safeParse(event);

        if (!validation.success) {
            return res.status(400).json({ error: "Invalid event" });
        }

        const { order_id, amount } = event.data;

        client = await pool.connect();
        await client.query("BEGIN");

        const order = await client.query(
            "SELECT total FROM orders WHERE id = $1 FOR UPDATE",
            [order_id]
        );

        if (!order.rows.length ||
            Number(order.rows[0].total) !== amount) {
            await client.query("ROLLBACK");
            return res.status(400).json({ error: "Invalid order or amount" });
        }

        const payment = await client.query(
            `INSERT INTO payments
             (order_id, event_id, amount, status)
             VALUES ($1, $2, $3, 'SUCCESS')
             ON CONFLICT (event_id) DO NOTHING
             RETURNING id`,
            [order_id, event.id, amount]
        );

        if (payment.rows.length) {
            await client.query(
                `UPDATE orders SET payment_status = 'PAID'
                 WHERE id = $1`,
                [order_id]
            );
        }

        await client.query("COMMIT");

        return res.json({ received: true });

    } catch (error) {
        if (client) await client.query("ROLLBACK");
        return res.status(500).json({ error: "Payment processing failed" });
    } finally {
        if (client) client.release();
    }
});

module.exports = router;
