# Later

The "Not in version 1" list is frozen. New ideas go here and wait until clients ask.

From the plan (only if clients ask):

- Reading a website from its address
- WhatsApp or Instagram
- Real calendar booking
- Billing inside the app
- Voice
- More than one bot per business

Found while building:

- Move rate-limit counters to PostgreSQL when the API runs on more than one instance (they are in memory now).
- Show the visitor's own language in the inbox and reports.
- A re-embed job for switching the embedding model without retrying each source by hand.
