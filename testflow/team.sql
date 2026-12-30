-- Run as schema owner, not the desktop login. Grant privileges separately.
CREATE SCHEMA IF NOT EXISTS testflow;
CREATE TABLE IF NOT EXISTS testflow.members (
    scope text NOT NULL, login name NOT NULL, can_publish boolean NOT NULL DEFAULT false,
    PRIMARY KEY(scope,login)
);
CREATE TABLE IF NOT EXISTS testflow.publications (
    scope text NOT NULL, ticket text NOT NULL, source text NOT NULL, revision integer NOT NULL CHECK (revision > 0),
    source_digest text NOT NULL, content text NOT NULL CHECK (length(content) <= 3000),
    author name NOT NULL DEFAULT current_user, created timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(scope,ticket,source,revision)
);
ALTER TABLE testflow.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE testflow.publications ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='testflow' AND tablename='members' AND policyname='own_membership') THEN
        CREATE POLICY own_membership ON testflow.members FOR SELECT USING (login=current_user);
        CREATE POLICY read_team ON testflow.publications FOR SELECT USING (
            EXISTS (SELECT FROM testflow.members m WHERE m.scope=publications.scope AND m.login=current_user));
        CREATE POLICY publish_team ON testflow.publications FOR INSERT WITH CHECK (
            author=current_user AND EXISTS (SELECT FROM testflow.members m
            WHERE m.scope=publications.scope AND m.login=current_user AND m.can_publish));
    END IF;
END $$;
