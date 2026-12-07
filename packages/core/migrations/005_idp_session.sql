-- The identity provider's own session id, so signing out can end that session too.
alter table sessions add column idp_session text;
