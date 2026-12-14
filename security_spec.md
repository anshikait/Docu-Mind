# Security Specification — DocuMind Firestore Rules

## 1. Data Invariants
1. All documents, section nodes, pages, chat messages, and evaluation runs are strictly scoped under `/users/{userId}` and owned by `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
2. Subcollection records (`nodes`, `pages`, `messages`) cannot exist without an existing parent document at `/users/{userId}/documents/{docId}` owned by `userId`.
3. `ownerId`, `doc_id`, and `createdAt` are immutable once created.
4. All server timestamps (`createdAt`, `updatedAt`) must match `request.time`.
5. No arbitrary extra ("ghost") keys are permitted on create or update (`keys().hasOnly(...)` and `affectedKeys().hasOnly(...)`).
6. All string fields enforce `.size()` bounds and IDs match `^[a-zA-Z0-9_\-]+$`.

## 2. Adversarial Payloads ("Dirty Dozen")
1. **Cross-user read**: Authenticated User B attempts `get` on `/users/userA/documents/doc1`. Expected: `PERMISSION_DENIED`.
2. **Cross-user list**: Authenticated User B attempts `list` on `/users/userA/documents`. Expected: `PERMISSION_DENIED`.
3. **Unverified email write**: Authenticated user with `email_verified == false` attempts `create` on `/users/userA/documents/doc1`. Expected: `PERMISSION_DENIED`.
4. **Owner spoofing on create**: User A attempts `create` on `/users/userA/documents/doc1` with `ownerId: "userB"`. Expected: `PERMISSION_DENIED`.
5. **Ghost field / Shadow update**: User A attempts `create` or `update` with extra field `isAdmin: true`. Expected: `PERMISSION_DENIED`.
6. **ID poisoning**: User A attempts `create` with `docId: "bad/../../id"` or 200-char ID. Expected: `PERMISSION_DENIED`.
7. **Orphaned node create**: User A attempts `create` on `/users/userA/documents/nonexistent/nodes/0000`. Expected: `PERMISSION_DENIED`.
8. **Client-forged timestamp**: User A sets `createdAt: Timestamp(2020-01-01)` instead of `request.time`. Expected: `PERMISSION_DENIED`.
9. **Immutable ownerId mutation**: User A attempts `update` changing `ownerId` on `/users/userA/documents/doc1`. Expected: `PERMISSION_DENIED`.
10. **Immutable createdAt mutation**: User A attempts `update` changing `createdAt` on `/users/userA/documents/doc1`. Expected: `PERMISSION_DENIED`.
11. **Oversized payload / string**: User A sends `doc_name` of 1,000 chars (> 260 limit) or `sources` array of 50 items (> 30 limit). Expected: `PERMISSION_DENIED`.
12. **Unauthenticated test connection**: Unauthenticated caller writes to `/test/connection`. Expected: `PERMISSION_DENIED`.
