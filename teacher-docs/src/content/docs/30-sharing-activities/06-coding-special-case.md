---
title: "Connecting a coding activity to an outside tool"
description: How a student opens a coding code in Pi or another coding tool, the attribution notice that comes with it, and what you see as the teacher.
sidebar:
  order: 6
audience: teacher
keywords: [coding, code, API key, personal key, connection, base URL, Pi, attribution, issued keys]
related:
  - 30-sharing-activities/01-creating-codes
  - 30-sharing-activities/04-anonymous-vs-per-user
  - 30-sharing-activities/02-viewing-usage
  - 20-building-activities/06-coding
  - 40-ai-llms/01a-coding-with-pi
  - 00-introduction/06-coding-overview
---

You share a coding activity exactly like any other: create the code and hand its link to your class. What is different is what happens after a student opens that link. There is no chat inside Novedu to greet them; instead, they sign in and follow the steps to open the activity in their own coding tool.

## Sharing works like any other activity

Creating a coding code follows the same steps as a tutor, quiz, or writing code: pick the activity file, add a note, set an availability window if you want one, and select **Create code**. The code's page then shows the same share link every other kind of activity gets. Send it to your class however you'd share any other link: your learning platform, the projector, or the board. Students can also type the code on the Novedu start page.

## What a student sees

Opening the link asks a student to sign in with their school account, the same as any other activity. Because a coding activity has no chat page, the page then shows how to open the activity in [Pi](https://pi.dev/):

1. Install the Novedu extension, once for their computer account.
2. Start Pi in the folder for the exercise.
3. Sign in to Novedu from Pi.
4. Open the activity with `/novedu` and its code.

Each command has a copy button, and the right code and Novedu site are already filled in wherever a command needs them. Pi collects the personal key, so students don't copy any connection details.

Students who already have Pi set up don't need the page. They can type `/novedu` and the code from the board straight into Pi. If they haven't opened the activity before, Pi explains what you'll see and asks them to confirm before requesting a key.

### Connecting a different coding tool

Under **Connect a different coding tool**, the activity page shows what any other OpenAI-compatible coding tool needs:

- the server address (base URL),
- a personal API key, theirs alone,
- a model name.

Each setting has a copy button. The key stays the same every time the student comes back, from any device, so they only need to set their tool up once.

### The notice about names

The activity page carries a notice a student cannot miss: requesting this activity's API key is recorded with their name for you, and that their coding conversations are never stored. Opening the page and signing in is what asks for the key, so make sure your class knows that in advance, the same way they know that reporting a conversation is not anonymous.

## What you see as the teacher

A coding code's own page (reached from the **Codes** list) shows your instructions and the pinned model, plus two things about connections:

- **Your own connection details.** You can get a personal key for yourself, the same kind a student gets, so you can test the endpoint end to end before handing out the code. Select **Get my API key** or enable the activity in Pi. Once you have one, the page shows the steps for Pi and your connection details straight away on every later visit.
- **Issued keys** lists everyone who has requested a key for this code and when they first requested it. You can't tell from the list whether someone used the key. Novedu doesn't store coding conversations.

If you request a key yourself, your name appears under **Issued keys** too. Simply opening the teacher's page from **Codes** lets you review the activity without appearing in your own class list.

## Access control is the window, not the key

There is no button to take a single key away. Access to a coding activity works the same way as any other code:

- **The availability window.** The moment a code's window closes, every key issued for it stops working immediately, for every student, even ones who set their tool up days earlier. This makes a coding code a good fit for bounding AI help to your lesson time, or shutting it off for an exam. Reopen or extend the window and the same keys work again; nobody needs to reconnect their tool.
- **Deleting the code.** Deleting a coding code deletes every key issued for it along with everything else recorded under it. There is nothing left to revoke one student at a time; deleting the code turns every one of its keys off at once.

## The activity code itself opens nothing on its own

Share the activity code with the class. Keep personal keys private. A student needs to sign in with a school account to turn the code into a working key, whether they use Pi or the website.
