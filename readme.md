# ♻️ Wastelle Server

REST API for **Wastelle**, a smart waste collection and recycling platform. Customers request pickups, operators collect and process the waste, and admins manage everything.

> Frontend repo: Next.js app (handles login with Better Auth and sends a JWT to this API).

## ✨ Features

- **3 roles**: Admin, Operator, Customer, with JWT verification and ownership checks
- **Pickup lifecycle**: Requested → Approved → Scheduled → Collected → Awaiting payment → Paid → Completed (plus Rejected / Cancelled)
- **Online payment** with SSLCommerz, verified server-to-server, one payment per request
- **Recycling records** per waste category with weight validation
- **AI chatbot** powered by Gemini
- **Image upload** to Cloudinary (JPG/PNG/WebP, max 5 MB, file signature checked)
- **In-app notifications** for every important step
- **Dashboards** from MongoDB aggregation pipelines (monthly requests and revenue, category distribution, recycled vs non-recycled, area and center stats)
- **Search, filter, sort and pagination** on all lists
- **Security**: Helmet, CORS, rate limiting, input validation (Zod), no error details leaked

## 🧰 Tech Stack

Node.js · Express 5 · TypeScript · MongoDB + Mongoose · Zod · jose (JWT/JWKS) · Cloudinary · Gemini API · SSLCommerz

## 🚀 Getting Started

### Requirements
- Node.js 20+
- A MongoDB database (Atlas or local). **Use the same database as the frontend.**
- The frontend running (it provides login and the signing keys)

### Install and run

```bash
git clone https://github.com/prottoym/Wastelle-server.git
cd Wastelle-server
npm install
```

Create a file named `.env` in the project root (see the list below), then:

```bash
npm run seed:data     # optional: sample categories, areas, recycling centers
npm run seed:admin    # creates or promotes the first admin
npm run dev           # http://localhost:5000
```

Health check: `GET http://localhost:5000/api/health`

### Environment variables

Create `.env` yourself. **Never commit it.** `.env.example` lists every name.

| Variable | Required | Description |
|---|---|---|
| `PORT` | no | Default `5000` |
| `NODE_ENV` | no | `development` or `production` |
| `MONGODB_URI` | yes | MongoDB connection string |
| `MONGODB_DB` | no | Database name (same as the frontend) |
| `FRONTEND_URL` | yes | e.g. `http://localhost:3000` (CORS and payment redirects) |
| `BACKEND_URL` | yes for payments | Public URL of this API, e.g. `http://localhost:5000` |
| `BETTER_AUTH_URL` | yes | URL of the frontend where Better Auth runs |
| `APP_TIMEZONE` | no | Default `Asia/Dhaka` (used for monthly charts) |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | for uploads | Image upload |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | for chatbot | Default model `gemini-2.5-flash` |
| `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_LIVE` | for payments | `SSLCOMMERZ_IS_LIVE=false` uses the sandbox |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PHONE`, `ADMIN_PASSWORD` | for `seed:admin` | First admin account |

If an optional service is not configured, only that feature is switched off and the server still starts.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start with auto-reload |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled server |
| `npm run typecheck` | Type check only |
| `npm test` | Run unit tests |
| `npm run seed:data` | Add sample data (only into empty collections) |
| `npm run seed:admin` | Create or promote the admin from `ADMIN_*` |

## 🔐 How authentication works

1. The user logs in on the frontend (Better Auth).
2. The frontend gets a JWT and sends `Authorization: Bearer <token>` to this API.
3. The API verifies the token with Better Auth's public keys at `BETTER_AUTH_URL/api/auth/jwks`.
4. The user's **role and active status are read from the database on every request**, so a role change or deactivation works immediately.
5. Customers only see their own requests; operators only see requests assigned to them. Anything else returns `404`.

## 🔄 Request lifecycle

```
REQUESTED → APPROVED → SCHEDULED → COLLECTED → AWAITING_PAYMENT → PAID → COMPLETED
     └──→ REJECTED          └──→ CANCELLED (before collection)
```

- Every status change is one atomic database update that checks the current status, so double clicks or parallel requests cannot skip or repeat a step.
- Prices are copied into the request when it is created, so later price edits do not change old requests.
- **Final fee** = Σ (actual weight × saved price per kg), always calculated on the server.
- **Recycling rule**: recyclable + non-recyclable weight must equal the collected weight.
- A request can be completed only after the payment and after every category has a recycling record.

## 💳 Payment flow (SSLCommerz)

1. Customer clicks **Pay** → `POST /api/payments/session` creates a pending payment and returns the gateway URL.
2. SSLCommerz redirects the browser to `/api/payments/sslcommerz/success|fail|cancel` and also calls `/ipn`.
3. The server **re-checks the payment with the gateway** (status, transaction id, currency BDT, amount). The browser redirect alone is never trusted.
4. A database unique index allows only **one PAID payment per request**. A duplicate payment is flagged for manual refund.
5. The customer is redirected to `FRONTEND_URL/dashboard/payments/result`.

For local testing, SSLCommerz must be able to reach `BACKEND_URL`, so use a tunnel (for example ngrok) and sandbox credentials.

## 📡 API Reference

Base URL: `/api` · Success: `{ success, message?, data }` · Error: `{ success: false, message }`
Lists accept `search`, `status`, `sort`, `page`, `limit` and return `{ items, meta: { page, limit, total, totalPages } }`.

### Public
| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | Health check |
| GET | `/categories` | Active waste categories |
| GET | `/areas` | Active service areas |
| POST | `/ai/chat` | Chatbot (`{ messages: [{ role, content }] }`) |

### Any logged-in user
| Method | Endpoint | Description |
|---|---|---|
| GET / PATCH | `/users/me` | View or update own profile (role cannot be changed) |
| GET | `/notifications` | Own notifications (with unread count) |
| PATCH | `/notifications/read-all` | Mark all as read |
| PATCH | `/notifications/:id/read` | Mark one as read |
| POST | `/uploads/image` | Upload an image (`image` field) → `{ url }` |
| GET | `/recycling-centers` | Recycling centers (`?active=true`) |

### Customer
| Method | Endpoint | Description |
|---|---|---|
| GET | `/customer/stats` | Dashboard numbers |
| POST | `/requests` | Create a pickup request |
| GET | `/requests/my` | Own requests (search, filter, sort, pagination) |
| GET | `/requests/:id` | Own request details |
| PATCH | `/requests/:id/cancel` | Cancel before collection |
| POST | `/payments/session` | Start online payment → `{ url }` |
| GET | `/payments/my` | Own payment history |

### Operator
| Method | Endpoint | Description |
|---|---|---|
| GET | `/operator/stats` | Dashboard numbers |
| GET | `/operator/requests` | Assigned requests |
| GET | `/operator/requests/:id` | Assigned request details |
| PATCH | `/operator/requests/:id/schedule` | Set pickup date and time slot |
| PATCH | `/operator/requests/:id/collect` | Record actual weights (final fee is calculated) |
| PATCH | `/operator/requests/:id/recycling` | Record recycling for one category (after payment) |
| PATCH | `/operator/requests/:id/complete` | Complete the request |

### Admin
| Method | Endpoint | Description |
|---|---|---|
| GET | `/admin/stats` | Dashboard analytics |
| GET | `/admin/requests`, `/admin/requests/:id` | All requests |
| PATCH | `/admin/requests/:id/approve` | Approve and assign an operator |
| PATCH | `/admin/requests/:id/reassign` | Change operator |
| PATCH | `/admin/requests/:id/reject` | Reject with a reason |
| PATCH | `/admin/requests/:id/cancel` | Cancel a request |
| GET / POST | `/admin/operators` | List or create operators |
| GET / PUT / DELETE | `/admin/operators/:id` | View, edit, delete (or deactivate if it has history) |
| PATCH | `/admin/operators/:id/status` | Activate or deactivate |
| GET | `/admin/categories` | Categories (paginated) |
| POST / PUT / DELETE | `/categories`, `/categories/:id` | Manage categories (a used category is deactivated, not deleted) |
| GET | `/admin/areas` | Areas (paginated) |
| POST / PUT / DELETE | `/areas`, `/areas/:id` | Manage areas |
| POST / PUT | `/admin/recycling-centers[/:id]` | Manage recycling centers |

## 🗂 Project Structure

```
src/
├── config/        env validation, database connection
├── middleware/    auth (JWT + roles), errors, rate limits, upload
├── models/        Mongoose models
├── routes/        public, user, customer, operator, admin
├── services/      fees, payments, notifications, stats, Gemini, Cloudinary
├── scripts/       seed-admin, seed-data
├── tests/         unit tests
├── app.ts         Express app
└── server.ts      entry point
```

## 🧪 Testing

`npm test` runs unit tests for fee calculation, the recycling weight rule, gateway validation, chat message handling and file type detection.

## 🌐 Deployment notes

- Set all environment variables on the host (never upload `.env`).
- Set `FRONTEND_URL` to your deployed frontend and `BACKEND_URL` to the deployed API URL.
- Set `SSLCOMMERZ_IS_LIVE=true` only with live store credentials.
- Run `npm run build` then `npm start`.
