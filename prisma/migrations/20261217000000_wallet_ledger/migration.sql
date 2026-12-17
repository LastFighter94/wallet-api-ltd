ALTER TABLE transactions
    ALTER COLUMN amount TYPE numeric(18,2) USING round(amount::numeric, 2),
    ADD CONSTRAINT transactions_amount_positive CHECK (amount > 0 AND amount <> 'NaN'::numeric);

-- Explicit ids in the seed did not advance the SERIAL sequences.
SELECT setval(pg_get_serial_sequence('users', 'id'), GREATEST(max(id), (SELECT last_value FROM users_id_seq))) FROM users;
SELECT setval(pg_get_serial_sequence('accounts', 'id'), GREATEST(max(id), (SELECT last_value FROM accounts_id_seq))) FROM accounts;
SELECT setval(pg_get_serial_sequence('transactions', 'id'), GREATEST(max(id), (SELECT last_value FROM transactions_id_seq))) FROM transactions;

CREATE INDEX accounts_user_id_idx ON accounts(user_id);
CREATE INDEX transactions_account_from_idx ON transactions(account_from);
CREATE INDEX transactions_account_to_idx ON transactions(account_to);
CREATE INDEX transactions_parent_id_idx ON transactions(parent_id);

-- Each side of a transfer contributes exactly once to its own account.
CREATE VIEW wallet_entries AS
SELECT id, account_from AS account_id, account_to AS peer_id, false AS incoming, amount, status, created_at
FROM transactions WHERE account_from IS NOT NULL
UNION ALL
SELECT id, account_to, account_from, true, amount, status, created_at
FROM transactions WHERE account_to IS NOT NULL;

CREATE VIEW wallet_balances AS
SELECT a.id, a.user_id, a.currency, totals.balance, totals.balance - totals.reserved AS available
FROM accounts a
CROSS JOIN LATERAL (
    SELECT coalesce(sum(CASE WHEN e.incoming THEN e.amount ELSE -e.amount END)
                    FILTER (WHERE e.status = 'COMPLETED'), 0) AS balance,
           coalesce(sum(greatest(e.amount - coalesce(holds.captured, 0), 0))
                    FILTER (WHERE e.status = 'HELD' AND NOT e.incoming
                            AND NOT coalesce(holds.released, false)), 0) AS reserved
    FROM wallet_entries e
    LEFT JOIN LATERAL (
        SELECT sum(child.amount) FILTER (WHERE child.status = 'COMPLETED') AS captured,
               bool_or(child.status = 'FAILED') AS released
        FROM transactions child
        WHERE child.parent_id = e.id
    ) holds ON e.status = 'HELD' AND NOT e.incoming
    WHERE e.account_id = a.id
) totals;
