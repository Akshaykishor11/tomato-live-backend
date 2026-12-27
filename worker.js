
require("dotenv").config();

const { Worker } = require("bullmq");
const { connection, enqueueDispatch } = require("./queue");
const { dispatchOrder } = require("./dispatch");

const worker = new Worker(
    "order-dispatch",

    async (job) => {

        const { orderId } = job.data;

        console.log(`Processing order: ${orderId}`);

        const nextDelay = await dispatchOrder(orderId);

        if (nextDelay !== null) {
            await enqueueDispatch(orderId, nextDelay);
        }

    },

    {
        connection,
        concurrency: 10
    }
);

worker.on("completed", (job) => {
    console.log(`Job ${job.id} completed`);
});

worker.on("failed", (job, error) => {
    console.error(
        `Job ${job?.id} failed:`,
        error.message
    );
});

worker.on("error", (error) => {
    console.error("Worker error:", error.message);
});

console.log("Dispatch worker started");