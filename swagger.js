
const swaggerUi = require("swagger-ui-express");

const spec = {
    openapi: "3.0.3",
    info: {
        title: "Tomato Live API",
        version: "1.0.0",
        description: "Order dispatch and live tracking backend"
    },
    servers: [{ url: "/" }],
    components: {
        securitySchemes: {
            bearerAuth: {
                type: "http",
                scheme: "bearer",
                bearerFormat: "JWT"
            }
        }
    },
    security: [{ bearerAuth: [] }],
    paths: {}
};

function addRoute(path, method, summary, body, publicRoute = false) {
    const parameters = [...path.matchAll(/\{(\w+)\}/g)]
        .map(match => ({
            name: match[1],
            in: "path",
            required: true,
            schema: { type: "string" }
        }));

    spec.paths[path] ??= {};

    spec.paths[path][method] = {
        summary,
        parameters,
        ...(publicRoute ? { security: [] } : {}),
        ...(body ? {
            requestBody: {
                required: true,
                content: {
                    "application/json": {
                        schema: { type: "object" },
                        example: body
                    }
                }
            }
        } : {}),
        responses: {
            200: { description: "Success" },
            400: { description: "Invalid request" },
            401: { description: "Unauthorized" },
            409: { description: "Conflict" }
        }
    };
}

addRoute("/api/eval/actors", "post", "Create test actors", {
    customers: 1, restaurants: 1, riders: 1,
    rider_capacity: 2,
    near: { lat: 18.52, lng: 73.85 }
}, true);

addRoute("/api/orders", "post", "Create order", {
    restaurant_id: "restaurant-uuid",
    total: 500,
    delivery_latitude: 18.53,
    delivery_longitude: 73.86
});

spec.paths["/api/orders"].post.parameters.push({
    name: "Idempotency-Key",
    in: "header",
    required: true,
    schema: { type: "string" }
});

addRoute("/api/orders/{id}", "get", "Get order");

addRoute("/api/orders/{id}/status", "post",
    "Update order status", { status: "ACCEPTED" });

addRoute("/api/orders/{id}/track", "get", "Live SSE tracking");

addRoute("/api/riders/{id}/location", "post",
    "Update rider location", { lat: 18.52, lng: 73.85 });

addRoute("/api/riders/{id}/offers", "get", "Get rider offers");

addRoute("/api/riders/{id}/offers/{offerId}/accept",
    "post", "Accept rider offer");

addRoute("/api/payments/webhook", "post", "Payment webhook", {
    id: "event-001",
    type: "payment.succeeded",
    data: { order_id: "order-uuid", amount: 500 }
}, true);

spec.paths["/api/payments/webhook"].post.parameters.push({
    name: "X-Signature",
    in: "header",
    required: true,
    schema: { type: "string" }
});

addRoute("/api/support/ask", "post", "AI support", {
    question: "Where is my order?",
    order_id: "order-uuid"
});

module.exports = { swaggerUi, spec };
