-- At which apps `teamwain office ask` switched on the sign-in for AI tools in Cloudflare and nobody has confirmed since that it is off (T210, #1421). The office has no key to look there, so this is how it knows that switching the asking off is not the whole work.
-- Written before the sign-in goes on, deleted after it is off. No reference to `apps` on purpose: the lock in Cloudflare stays when an app leaves the list, and so does this.
CREATE TABLE ask_sign_in (aud TEXT PRIMARY KEY, at TEXT NOT NULL);
INSERT INTO ask_sign_in (aud, at) SELECT aud, at FROM asking;
