# Novedu for Pi

Use your teacher's [Novedu](https://app.novedu.at) coding activities in
[Pi](https://pi.dev/). Each activity gives you the model and teaching
instructions your teacher chose. Pi handles the personal API key for you.

## Install

With Pi installed, run this once in your terminal.

```sh
pi install npm:@novedu/pi
```

Start `pi` in your exercise folder. If Pi is already open, use `/reload`.

## Join a lesson

1. Type `/login` and choose **Novedu**.
2. Open the link. Check that the browser shows **Novedu for Pi**, your school
   account and the same sign-in code as your terminal. Select **Approve**.
3. Type `/novedu cs-arrays` with your own activity code, or type `/novedu`
   and paste the activity link. Choose **Enable** if prompted.
4. Check the active activity before asking your first question.

Use `/model` to return to an open activity. Start a new conversation with
`/new` before switching exercises. Otherwise Pi can send previous messages
and tool results to the next model.

## Choose a server

Pi uses `https://app.novedu.at` by default. Set `NOVEDU_SERVER` for a different
school or pass `--server` to override it for one run.

```sh
pi --server https://dev.novedu.at
```

Pi saves one Novedu sign-in per profile. Sign in again when switching servers.
Activity links must belong to the selected server.

## Privacy

Your teacher can see your name and when you first requested a key. Novedu
doesn't store coding conversations. Pi can keep local history, edit files and
run commands. Use `/logout` and choose **Novedu** to remove the saved sign-in.
This leaves local files, conversation history and issued activity keys intact.

See the [teacher guide](https://docs.novedu.at/40-ai-llms/01a-coding-with-pi/)
for classroom setup.
