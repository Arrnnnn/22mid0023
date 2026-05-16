# Stage 1

## Campus Notification Platform — REST API Design

### Core Actions the Platform Must Support

1. Fetch all notifications for a logged-in student
2. Fetch unread notifications for a student
3. Mark a notification as read
4. Mark all notifications as read
5. Fetch notifications filtered by type (Placement, Event, Result)
6. Send/broadcast a notification to all students (admin action)
7. Fetch top-N priority notifications (Priority Inbox)

---

### REST API Endpoints

#### 1. Get All Notifications for a Student

```
GET /api/v1/notifications
```

**Headers:**

```json
{
  "Authorization": "Bearer <token>",
  "Content-Type": "application/json"
}
```

**Response (200):**

```json
{
  "notifications": [
    {
      "id": "d146095a-0d86-4a34-9e69-3900a14576bc",
      "type": "Result",
      "message": "mid-sem",
      "isRead": false,
      "timestamp": "2026-04-22T17:51:30Z"
    }
  ],
  "total": 1
}
```

---

#### 2. Get Unread Notifications

```
GET /api/v1/notifications?isRead=false
```

**Headers:** Same as above
**Response (200):** Same structure, filtered to unread only

---

#### 3. Get Notifications by Type

```
GET /api/v1/notifications?type=Placement
```

**Query Params:** `type` = `Placement` | `Event` | `Result`
**Response (200):** Same structure, filtered by type

---

#### 4. Mark a Notification as Read

```
PATCH /api/v1/notifications/:id/read
```

**Headers:** Same as above
**Response (200):**

```json
{
  "message": "Notification marked as read",
  "id": "d146095a-0d86-4a34-9e69-3900a14576bc"
}
```

---

#### 5. Mark All Notifications as Read

```
PATCH /api/v1/notifications/read-all
```

**Headers:** Same as above
**Response (200):**

```json
{
  "message": "All notifications marked as read",
  "updatedCount": 12
}
```

---

#### 6. Broadcast Notification to All Students (Admin)

```
POST /api/v1/notifications/broadcast
```

**Headers:** Same as above (admin token required)
**Request Body:**

```json
{
  "type": "Placement",
  "message": "TCS hiring drive on 20th May",
  "studentIds": ["all"]
}
```

**Response (201):**

```json
{
  "message": "Notification broadcast initiated",
  "notificationId": "uuid-here",
  "recipientCount": 50000
}
```

---

#### 7. Get Top-N Priority Notifications

```
GET /api/v1/notifications/priority?n=10
```

**Headers:** Same as above
**Response (200):**

```json
{
  "priorityNotifications": [
    {
      "id": "uuid",
      "type": "Placement",
      "message": "Google hiring",
      "priorityScore": 95.4,
      "timestamp": "2026-04-22T17:51:30Z"
    }
  ]
}
```

---

### Real-Time Notification Mechanism

**Chosen approach: WebSockets (via Socket.IO)**

When a student logs in, the frontend opens a persistent WebSocket connection to the server. When a new notification is created (e.g., admin broadcasts), the server emits the event directly to the connected student's socket room.

**Flow:**

1. Student connects → joins room `student:<studentId>`
2. Admin triggers broadcast → server emits `new_notification` event to all rooms
3. Frontend receives event and updates the UI without a page reload

**Why WebSockets over SSE or polling:**

- Bi-directional — useful for future features like acknowledgements
- Lower latency than polling
- More browser support than SSE for complex use cases

---

# Stage 2

## Persistent Storage Design

### Recommended Database: PostgreSQL (Relational)

**Why PostgreSQL:**

- Notifications have a clear relational structure (student → notification)
- Strong support for indexing, which is critical at 50,000 students × 5,000,000 notifications
- JSONB support if metadata needs to be flexible
- Better suited than NoSQL here because queries are structured and predictable (filter by studentID, type, isRead, sort by timestamp)

---

### DB Schema

```sql
CREATE TABLE students (
  id           SERIAL PRIMARY KEY,
  name         VARCHAR(255) NOT NULL,
  email        VARCHAR(255) UNIQUE NOT NULL,
  roll_no      VARCHAR(50) UNIQUE NOT NULL,
  created_at   TIMESTAMP DEFAULT NOW()
);

CREATE TYPE notification_type AS ENUM ('Placement', 'Event', 'Result');

CREATE TABLE notifications (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id       INT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  type             notification_type NOT NULL,
  message          TEXT NOT NULL,
  is_read          BOOLEAN DEFAULT FALSE,
  created_at       TIMESTAMP DEFAULT NOW()
);
```

---

### Problems as Data Volume Increases

1. **Full table scans** — Without indexes, queries scan all 5M rows every time
2. **Write contention** — Broadcasting to 50,000 students means 50,000 inserts at once, causing lock contention
3. **Storage bloat** — Old read notifications accumulate; the table grows unboundedly
4. **Slow ORDER BY** — Sorting by `created_at DESC` without an index is O(n log n) on the full table

---

### Solutions

1. **Composite indexes** on `(student_id, is_read, created_at DESC)` — covers the most common query pattern
2. **Bulk insert** for broadcasts using `INSERT INTO ... VALUES (...), (...), (...)` in batches
3. **Archival strategy** — Move notifications older than 90 days to a `notifications_archive` table
4. **Partitioning** — Partition `notifications` by `created_at` (monthly) so queries only scan relevant partitions

---

### SQL Queries Based on Stage 1 APIs

**Fetch all notifications for a student:**

```sql
SELECT id, type, message, is_read, created_at
FROM notifications
WHERE student_id = $1
ORDER BY created_at DESC;
```

**Fetch unread notifications:**

```sql
SELECT id, type, message, created_at
FROM notifications
WHERE student_id = $1 AND is_read = FALSE
ORDER BY created_at DESC;
```

**Fetch by type:**

```sql
SELECT id, type, message, is_read, created_at
FROM notifications
WHERE student_id = $1 AND type = $2
ORDER BY created_at DESC;
```

**Mark one as read:**

```sql
UPDATE notifications
SET is_read = TRUE
WHERE id = $1 AND student_id = $2;
```

**Mark all as read:**

```sql
UPDATE notifications
SET is_read = TRUE
WHERE student_id = $1 AND is_read = FALSE;
```

---

# Stage 3

## Query Analysis

### Original Query

```sql
SELECT * FROM notifications
WHERE studentID = 1042 AND isRead = false
ORDER BY createdAt DESC;
```

### Is this query accurate?

Yes, it is logically correct — it fetches unread notifications for a specific student sorted by newest first.

### Why is it slow?

At 5,000,000 rows, this query is slow because:

1. **No index on `(studentID, isRead)`** — the DB does a full sequential scan across all 5M rows
2. **`SELECT *`** — fetches all columns including large `message` fields, increasing I/O
3. **`ORDER BY createdAt DESC`** — without an index on `createdAt`, the DB sorts the filtered result set in memory

**Computation cost:** O(n) scan + O(k log k) sort where n = 5M, k = matching rows. Very expensive.

### What to change

```sql
-- 1. Create a composite index
CREATE INDEX idx_notifications_student_unread
ON notifications (student_id, is_read, created_at DESC)
WHERE is_read = FALSE;

-- 2. Rewrite the query to select only needed columns
SELECT id, type, message, created_at
FROM notifications
WHERE student_id = 1042 AND is_read = FALSE
ORDER BY created_at DESC;
```

With the partial index (`WHERE is_read = FALSE`), the index only stores unread rows — much smaller and faster.

---

### Should we add indexes on every column?

**No. This is bad advice.**

**Why indexes on every column are harmful:**

- Every `INSERT`, `UPDATE`, `DELETE` must update all indexes → write performance degrades significantly
- Indexes consume disk space — at 5M rows, unnecessary indexes waste GBs
- The query planner may pick the wrong index, leading to worse performance
- Composite indexes on the actual query patterns are far more effective than individual column indexes

**Effective advice:** Index only the columns that appear in `WHERE`, `ORDER BY`, and `JOIN` clauses of your most frequent queries.

---

### Query: Find all students who got a Placement notification in the last 7 days

```sql
SELECT DISTINCT s.id, s.name, s.email
FROM students s
JOIN notifications n ON n.student_id = s.id
WHERE n.type = 'Placement'
  AND n.created_at >= NOW() - INTERVAL '7 days';
```

**Supporting index:**

```sql
CREATE INDEX idx_notifications_type_created
ON notifications (type, created_at DESC);
```

---

# Stage 4

## Solving DB Overload on Every Page Load

### Problem

Every time a student loads the page, a DB query runs to fetch their notifications. With 50,000 students, this causes thousands of DB hits per minute, overwhelming the database.

### Solution: Multi-Layer Caching

#### Layer 1 — In-Memory Cache (Redis)

Cache each student's notification list in Redis with a TTL of 60 seconds.

```
Key:   notifications:<studentId>
Value: JSON array of notifications
TTL:   60 seconds
```

**Flow:**

1. Request comes in for student 1042's notifications
2. Check Redis → if hit, return cached data (no DB query)
3. If miss → query DB → store result in Redis → return to client

**Cache invalidation:** When a new notification is created for a student, delete their Redis key so the next request fetches fresh data.

#### Layer 2 — HTTP Cache Headers

For the notifications API response, set:

```
Cache-Control: private, max-age=30
ETag: <hash of notification list>
```

The browser caches the response for 30 seconds. On the next load, it sends `If-None-Match` with the ETag — if nothing changed, the server returns `304 Not Modified` with no body, saving bandwidth.

---

### Tradeoffs

| Strategy           | Pros                               | Cons                                                    |
| ------------------ | ---------------------------------- | ------------------------------------------------------- |
| Redis cache        | Very fast, reduces DB load by ~90% | Stale data for up to TTL duration; extra infrastructure |
| HTTP cache headers | Zero server cost on cache hit      | Only works per-browser; doesn't help server-side load   |
| DB read replicas   | Scales reads horizontally          | Replication lag; more complex setup                     |
| Pagination         | Reduces data per query             | Doesn't eliminate DB hits                               |

**Recommended combination:** Redis (primary) + pagination (limit results to 20 per page) + HTTP ETags.

---

# Stage 5

## Redesigning `notify_all` for Reliability at Scale

### Problem with the Original Implementation

```
function notify_all(student_ids: array, message: string):
    for student_id in student_ids:
        send_email(student_id, message)   # calls Email API
        save_to_db(student_id, message)   # DB insert
        push_to_app(student_id, message)  # real-time push
```

**Shortcomings:**

1. **Sequential processing** — 50,000 students processed one by one; takes too long
2. **No fault tolerance** — if `send_email` fails at student 200, the loop crashes; remaining 49,800 students get nothing
3. **Tight coupling** — email, DB save, and push are all in one synchronous function; one failure blocks all three
4. **No retry mechanism** — failed emails are lost permanently
5. **DB bottleneck** — 50,000 individual `INSERT` statements instead of bulk insert
6. **Atomicity issue** — DB save and email send are not atomic; a student could be saved to DB but never emailed, or emailed but not saved

### Should DB save and email send happen together?

**No — they should be decoupled.**

- DB save should happen first and immediately (it's fast and reliable)
- Email send is a slow, external, failure-prone operation — it should be async
- Coupling them means a slow email API blocks the DB insert for every student

---

### Redesigned Implementation

**Architecture: Message Queue (e.g., BullMQ with Redis) + Worker Pool**

```
function notify_all(student_ids: array, message: string):
    // 1. Bulk insert all notifications to DB immediately
    bulk_save_to_db(student_ids, message)

    // 2. Push one job per student onto the email queue
    for student_id in student_ids:
        email_queue.add({ student_id, message }, {
            attempts: 3,
            backoff: { type: 'exponential', delay: 2000 }
        })

    // 3. Push real-time notification to all connected sockets
    socket_server.emit('new_notification', { message })


// Worker (runs in parallel, N workers processing queue)
email_worker.process(async (job) => {
    await send_email(job.data.student_id, job.data.message)
    await push_to_app(job.data.student_id, job.data.message)
})
```

**Why this is better:**

- DB save is instant and reliable — all 50,000 records saved in one bulk insert
- Email failures don't affect DB saves
- Queue retries failed emails automatically (up to 3 attempts with exponential backoff)
- Multiple workers process the queue in parallel — 50,000 emails sent concurrently
- Failed jobs are logged and can be inspected/retried manually
- Real-time push is non-blocking via WebSocket broadcast

---

# Stage 6

## Priority Inbox — Approach

### Priority Score Formula

Each notification is scored using a combination of **type weight** and **recency**:

```
typeWeight:
  Placement = 3
  Result    = 2
  Event     = 1

ageInHours = (now - notification.timestamp) / 3600000
recencyScore = 1 / (1 + ageInHours)   // decays toward 0 as notification ages

priorityScore = typeWeight * 10 + recencyScore * 10
```

This ensures Placement notifications always rank above Results, which rank above Events, but a very recent Event can outrank an old Placement.

### Maintaining Top 10 Efficiently as New Notifications Arrive

Use a **min-heap of size N**:

- Keep a heap of the top-N notifications by priority score
- When a new notification arrives, compute its score
- If score > heap minimum → replace minimum with new notification
- This gives O(log N) insertion vs O(n log n) full re-sort

See implementation in `campus_notifications/index.js`.
