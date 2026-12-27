
# Tomato Live - Order Dispatch and Live Tracking Backend

## Overview
Tomato Live is a backend system for food delivery order management,
automatic rider assignment, live tracking and AI-powered customer support.

## Technology Stack
- Node.js and Express.js
- PostgreSQL
- Redis and BullMQ
- JWT Authentication
- Google Gemini API
- Docker
- Swagger

## Features
- Role-based authentication
- Idempotent order creation
- Order status management
- Rider location and availability
- Asynchronous nearest-rider dispatch
- Concurrency-safe rider assignment
- Live tracking using SSE
- Estimated delivery time
- Signed payment webhook
- AI-powered order support

## Local Setup

1. Install dependencies:
   npm install

2. Create a .env file using .env.example.

3. Start PostgreSQL and Redis:
   docker compose up -d

4. Initialize the database:
   docker cp schema.sql tomato-postgres:/schema.sql
   docker exec tomato-postgres psql -U tomato_user -d tomato_db -v ON_ERROR_STOP=1 -f /schema.sql

5. Start the backend:
   npm start

6. Start the dispatch worker in another terminal:
   npm run worker

## API Documentation
http://localhost:5000/docs/

## Test Accounts
Use POST /api/eval/actors to generate customer, restaurant
and rider accounts with JWT tokens.


## Test Results

- Basic functional tests: 7/7 passed
- Load test riders created: 100
- Orders created: 300
- Failed orders: 0
- Execution time: 5.93 seconds
- Order creation success rate: 100%
- Required time limit: 120 seconds
- Order creation load test: PASSED

## Limitations
- ETA uses approximate distance and assumed rider speed.
- Payment processing uses a simulated signed webhook.
- Functional and load testing are pending.

## AI Usage Log
ChatGPT was used for implementation guidance, code generation,
debugging and documentation.
Google Gemini is used for customer support functionality.

## Author
Akshay Kishor
