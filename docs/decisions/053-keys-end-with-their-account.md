# 053: API keys end with their account

Date: 2026-12-26. Follows the promise in the privacy policy (decision 052) that people can have their information deleted.

## Decision
- A key a person made works only while their account exists. After that it answers 401, with the same words as a revoked key. Keys an admin made have no account and are not affected.
- The check rides on the profile read each call already makes for the plan (decision 049). Only when there is no profile does it ask Supabase sign-in whether the user exists: accounts older than the profiles table may have none.
- If that can't be answered, the key keeps working, as it does when the plan can't be read: a fault must not cut off someone who pays.

## Alternatives
- A foreign key from `api_keys` to the account, deleting keys with it: `owner` is free text shared with admin-made keys, so it needs a new column and a migration.

## Consequences
- The key's row stays in `api_keys` with its name. A deletion request still has to delete it by hand.
