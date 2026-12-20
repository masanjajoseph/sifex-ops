BEGIN;
CREATE TABLE staff_push_subscriptions (
 endpoint text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 p256dh text NOT NULL, auth text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_push_user ON staff_push_subscriptions(user_id);
COMMIT;
