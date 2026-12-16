CREATE EXTENSION IF NOT EXISTS pgcrypto;
DO $$ BEGIN CREATE TYPE user_role AS ENUM ('Super Admin','Branch Manager','Accountant','Auditor','Cashier','Read-only Auditor'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE record_status AS ENUM ('pending','verified','rejected','reversed','active','inactive'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS branches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE,
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
 created_at timestamptz NOT NULL DEFAULT now(), created_by uuid
);
CREATE TABLE IF NOT EXISTS app_users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL UNIQUE,
 password_hash text NOT NULL, full_name text NOT NULL, role user_role NOT NULL,
 branch_id uuid REFERENCES branches(id), is_active boolean NOT NULL DEFAULT true,
 email_verified boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS customers (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), branch_id uuid NOT NULL REFERENCES branches(id),
 customer_code text NOT NULL, full_name text NOT NULL, phone text, email text,
 opening_balance_pesewas bigint NOT NULL DEFAULT 0 CHECK (opening_balance_pesewas >= 0),
 status record_status NOT NULL DEFAULT 'active', created_by uuid REFERENCES app_users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(branch_id, customer_code)
);
CREATE TABLE IF NOT EXISTS deposits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), branch_id uuid NOT NULL REFERENCES branches(id),
 customer_id uuid NOT NULL REFERENCES customers(id), amount_pesewas bigint NOT NULL CHECK(amount_pesewas > 0),
 transaction_date date NOT NULL, payment_method text NOT NULL DEFAULT 'cash', reference text,
 status record_status NOT NULL DEFAULT 'pending', created_by uuid NOT NULL REFERENCES app_users(id),
 approved_by uuid REFERENCES app_users(id), approved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS withdrawals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), branch_id uuid NOT NULL REFERENCES branches(id),
 customer_id uuid NOT NULL REFERENCES customers(id), amount_pesewas bigint NOT NULL CHECK(amount_pesewas > 0),
 transaction_date date NOT NULL, payment_method text NOT NULL DEFAULT 'cash', reference text,
 status record_status NOT NULL DEFAULT 'pending', created_by uuid NOT NULL REFERENCES app_users(id),
 approved_by uuid REFERENCES app_users(id), approved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS loans (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), branch_id uuid NOT NULL REFERENCES branches(id),
 customer_id uuid NOT NULL REFERENCES customers(id), principal_pesewas bigint NOT NULL CHECK(principal_pesewas > 0),
 processing_fee_pesewas bigint NOT NULL DEFAULT 0 CHECK(processing_fee_pesewas >= 0),
 interest_pesewas bigint NOT NULL DEFAULT 0 CHECK(interest_pesewas >= 0),
 repayments_pesewas bigint NOT NULL DEFAULT 0 CHECK(repayments_pesewas >= 0),
 issue_date date NOT NULL, due_date date NOT NULL, status record_status NOT NULL DEFAULT 'pending',
 created_by uuid NOT NULL REFERENCES app_users(id), approved_by uuid REFERENCES app_users(id),
 approved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), CHECK(due_date >= issue_date)
);
CREATE TABLE IF NOT EXISTS audit_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), branch_id uuid REFERENCES branches(id),
 actor_id uuid REFERENCES app_users(id), action text NOT NULL, entity_type text NOT NULL,
 entity_id uuid, details jsonb NOT NULL DEFAULT '{}'::jsonb, before_data jsonb, after_data jsonb,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS approval_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), branch_id uuid NOT NULL REFERENCES branches(id),
 entity_type text NOT NULL, entity_id uuid NOT NULL, requested_action text NOT NULL,
 reason text NOT NULL, requested_by uuid NOT NULL REFERENCES app_users(id),
 reviewed_by uuid REFERENCES app_users(id), status record_status NOT NULL DEFAULT 'pending',
 created_at timestamptz NOT NULL DEFAULT now(), reviewed_at timestamptz,
 CHECK(reviewed_by IS NULL OR reviewed_by <> requested_by)
);
CREATE INDEX IF NOT EXISTS idx_customers_branch ON customers(branch_id);
CREATE INDEX IF NOT EXISTS idx_deposits_branch_date ON deposits(branch_id, transaction_date);
CREATE INDEX IF NOT EXISTS idx_withdrawals_branch_date ON withdrawals(branch_id, transaction_date);
CREATE INDEX IF NOT EXISTS idx_loans_branch_due ON loans(branch_id, due_date);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at DESC);
CREATE OR REPLACE FUNCTION prevent_audit_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'audit_events is append-only'; END; $$;
DROP TRIGGER IF EXISTS audit_events_no_update ON audit_events;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE OR DELETE ON audit_events FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- Additional ledger tables used by the audit API.
CREATE TABLE IF NOT EXISTS investment_interest (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), branch_id uuid NOT NULL REFERENCES branches(id),
 customer_id uuid REFERENCES customers(id), amount_pesewas bigint NOT NULL CHECK(amount_pesewas >= 0),
 transaction_date date NOT NULL, reference text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS loan_repayments (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), loan_id uuid NOT NULL REFERENCES loans(id),
 amount_pesewas bigint NOT NULL CHECK(amount_pesewas > 0), repayment_date date NOT NULL,
 reference text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_investment_interest_branch_date ON investment_interest(branch_id, transaction_date);
CREATE INDEX IF NOT EXISTS idx_loan_repayments_loan_date ON loan_repayments(loan_id, repayment_date);
