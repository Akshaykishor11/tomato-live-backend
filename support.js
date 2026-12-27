
const express = require("express");
const { GoogleGenAI, Type } = require("@google/genai");
const { pool } = require("./db");
const { authenticate, authorize } = require("./auth");
const { z } = require("zod");

const router = express.Router();

router.post("/ask", authenticate,
    authorize("customer"), async (req, res) => {

    const { question, order_id } = req.body;

    if (
        typeof question !== "string" ||
        !question.trim() ||
        question.length > 1000 ||
        !z.string().uuid().safeParse(order_id).success
    ) {
        return res.status(400).json({
            error: "Valid question and order_id required"
        });
    }

    try {
        const ai = new GoogleGenAI({
            apiKey: process.env.GEMINI_API_KEY
        });

        const chat = ai.chats.create({
            model: process.env.GEMINI_MODEL,
            config: {
                systemInstruction:
                    "You are Tomato Live customer support. " +
                    "Use get_order before answering order questions. " +
                    "Never invent information.",
                tools: [{
                    functionDeclarations: [{
                        name: "get_order",
                        description: "Get customer order details",
                        parameters: {
                            type: Type.OBJECT,
                            properties: {}
                        }
                    }]
                }]
            }
        });

        let response = await chat.sendMessage({
            message: question
        });

        const calls = response.functionCalls || [];

        if (!calls.length) {
            return res.json({
                answer: "Please ask a question about your order."
            });
        }

        const result = await pool.query(
            `SELECT id, status, total, payment_status,
                    rider_id, updated_at
             FROM orders
             WHERE id = $1 AND customer_id = $2`,
            [order_id, req.user.id]
        );

        const details = result.rows[0] || {
            error: "Order not found"
        };

        response = await chat.sendMessage({
            message: calls.map(call => ({
                functionResponse: {
                    name: call.name,
                    response: { result: details }
                }
            }))
        });

        return res.json({
            answer: response.text || "Unable to answer."
        });

    } catch (error) {
        console.error(error.message);

        return res.status(500).json({
            error: "AI support unavailable"
        });
    }
});

module.exports = router;
