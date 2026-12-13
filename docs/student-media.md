# Student podcasts

**My Media** belongs to the signed-in user. Every read and mutation checks the
owner, including playback and download. A teacher sees only their own library.
An entry carries no code, tutor, thread, message or tool-call reference. Such a
reference could identify the author of an anonymous conversation. Database
access could still correlate identical scripts.

## Creation

A tutor YAML grants `create_media`. Only Novedu chat with **New chat (preview)**
enabled can supply the live binding. The session, code and thread token are
verified in `POST /api/chat`. The agent resolves the grant from the tutor.
CopilotKit never exposes the tool. Evals use a dry run (`docs/tutor-tools.md`).

The model judges whether the student explicitly requested audio. The server
accepts one attempt per run, even for parallel calls. Retrying a message starts
another run and can produce a duplicate. Students see a storage notice before
requesting a podcast. The code creator's export includes title and script even
for anonymous codes. The transcript viewer omits tool arguments. A library
deletion leaves the conversation intact and code deletion leaves the library intact.

The script has up to 50 plain-text turns and 5,000 billable characters. Novedu
resolves the two voices from the language and saves them with the words for retry.
Youth protection checks the student's message only. See `docs/azure-runtime-env.md`
for global processing, storage provisioning and the stage budget.

## Generation and recovery

Creation and retry include the proposed script and active jobs in both budgets
(`docs/usage-metering.md`). Each owner can have two recordings in progress and
use 10,000 characters per rolling week. The stage budget defaults to zero. Concurrent
admissions and missed usage writes can overshoot these limits.

A generating entry starts an in-process task independent of the browser. At most
three student requests run at once. Ten minutes from the attempt start, including
waiting for a slot, an unfinished attempt counts as failed for display, retry,
deletion and admission. No startup sweep runs. A restart, deployment or DEV
scaling down can interrupt an attempt. Each entry allows three manual retries
because even an incomplete response may cost money.

After acquiring a slot, Novedu rechecks the attempt before calling Speech.
It writes the complete MP3 to a temporary file. Only the current attempt can
rename it before the transaction commits the ready state. A late result cannot
overwrite a retry. A crash may cost an extra synthesis. Bulk deletion removes
ready and failed rows and unlinks files. Failed unlinks and abandoned files
require manual cleanup. Account removal cascades to rows. The operator removes
the owner's folder under `media/` too.

## Delivery

The home card and library share one server action for the whole MP3. It reads
only a ready entry at the server-resolved path. There is no public file URL.
One Blob URL per mounted player serves native seeking, replay and download.
Transfer can delay other actions in that tab. A missing file or failed transfer
never starts synthesis.
