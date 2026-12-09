-- When a paid subscription has been cancelled but runs until the end of the paid period,
-- this is the day it ends. Null when nothing is scheduled.
alter table subscriptions add column cancel_at timestamptz;
