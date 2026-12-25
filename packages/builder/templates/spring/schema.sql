CREATE TABLE IF NOT EXISTS shop_orders (
    id              VARCHAR(64) PRIMARY KEY,
    amount          BIGINT NOT NULL CHECK (amount > 0),
    currency        VARCHAR(3) NOT NULL,
    details         TEXT NOT NULL,
    status          VARCHAR(12) DEFAULT 'open' NOT NULL,
    attempt         INTEGER DEFAULT 1 NOT NULL,
    pay_method      VARCHAR(20),
    locale          VARCHAR(2),
    started_at      BIGINT DEFAULT 0 NOT NULL,
    payment_id      VARCHAR(255),
    last_payment_id VARCHAR(255),
    provider        VARCHAR(40),
    next_action     TEXT,
    came_back       BOOLEAN DEFAULT FALSE NOT NULL,
    declined        VARCHAR(40),
    paid_with       VARCHAR(255),
    captured        BIGINT DEFAULT 0 NOT NULL,
    refunded        BIGINT DEFAULT 0 NOT NULL,
    to_ship         BOOLEAN DEFAULT FALSE NOT NULL,
    created_at      BIGINT NOT NULL,
    paid_at         BIGINT DEFAULT 0 NOT NULL
);
CREATE TABLE IF NOT EXISTS shop_refunds (
    order_id VARCHAR(64) NOT NULL REFERENCES shop_orders (id),
    number   INTEGER NOT NULL,
    amount   BIGINT NOT NULL CHECK (amount > 0),
    status   VARCHAR(12) NOT NULL,
    PRIMARY KEY (order_id, number)
);
-- What a person has to look at.
CREATE TABLE IF NOT EXISTS shop_reviews (
    order_id   VARCHAR(64) NOT NULL,
    payment_id VARCHAR(255) NOT NULL,
    reason     VARCHAR(100) NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (order_id, payment_id, reason)
);
