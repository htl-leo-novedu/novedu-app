---
title: Using Pi for a coding lesson
description: Help students sign in to Novedu from Pi, start a coding activity with a short code, and switch exercises without copying a personal key.
sidebar:
  order: 1.5
audience: teacher
keywords: [Pi, coding agent, coding activity, activity code, sign in, personal key, shared computer, DEV, PROD, --server, NOVEDU_SERVER]
related:
  - 00-introduction/07-environments
  - 20-building-activities/06-coding
  - 30-sharing-activities/01-creating-codes
  - 30-sharing-activities/06-coding-special-case
---

[Pi](https://pi.dev/) is a coding assistant students run in a terminal in their project folder. With the Novedu extension, you can put a short activity code on the board. Students enter it in Pi and get help from the model you chose, with your teaching instructions. They don't have to copy a personal key.

## Prepare for the lesson

Give your **Coding** activity a short `title` that students will recognise in Pi, such as “C# arrays”. Create a code for the activity. If you've set a time window, check that the code will be open when you try it.

Each student needs Pi and the Novedu extension on the computer they'll use. If your school has set up both, students can go straight to signing in.

### Install the extension

With Pi installed, open a terminal and run this command once for your computer account.

```sh
pi install npm:@novedu/pi
```

If Pi is already open, type `/reload` in Pi or restart it.

## Try the student steps

Try the exercise yourself before class. Signing in lets Pi retrieve your personal keys for open coding activities and request new ones. Even with a teacher account, this sign-in gives Pi no permission to manage codes or read reports.

1. Open a terminal in the folder for the exercise and run `pi`. If you use a different Novedu site from `https://app.novedu.at`, use the command for your site below.
2. Type `/login` and choose **Novedu**.
3. Open the link Pi shows. Check that the browser says **Novedu for Pi**, shows your account and displays the same sign-in code as Pi. Select **Approve** only if all three match.
4. Return to Pi. Type `/novedu cs-arrays`, replacing `cs-arrays` with the code you created. You can also type `/novedu` on its own and paste the activity link.
5. Choose **Enable** if Pi asks. Wait for Pi to confirm which activity is active.
6. Ask a question from the lesson, such as “My loop skips the last item in the array. What should I check first?”

On a fresh installation, Pi may say there's no default model after you sign in. Continue with `/novedu`. If you see an error when switching, check the code at the bottom of Pi before sending a question. Your previous activity may still be active.

## Choose a Novedu site

Pi connects to PROD by default. To try a lesson on DEV, start Pi with this command.

```sh
pi --server https://dev.novedu.at
```

For another school, replace the address with the school's Novedu address. Use the site where you created the code. Pasting an activity link from a different site won't switch sites.

The `--server` choice applies to this run of Pi. If your school sets `NOVEDU_SERVER` on classroom computers, Pi uses that address whenever you leave out `--server`.

Pi remembers one Novedu sign-in at a time. When switching sites, start a fresh conversation and use `/login` again. Signing in on DEV replaces your saved PROD sign-in. To return to PROD, run `pi --server https://app.novedu.at` and sign in there.

## Start another exercise

Use `/new` in Pi to start a fresh conversation, then enter the next activity code with `/novedu`. Switching activities in an existing conversation can send earlier messages and the results of Pi's work on files to the next model.

To return to an activity, open `/model` and search for its title or code. The list includes open activities for which you've already requested a key, including ones you opened on the Novedu website. Creating a code as a teacher doesn't add it to your list. If an activity is missing, check its dates and try `/novedu` with the code again.

## Explain what gets recorded

When someone enables a coding activity in Pi, Novedu gives Pi their personal key. Under **Issued keys** on the code's page, you'll see each person's name and the time they first requested a key. That includes you if you tried the exercise. A name on the list doesn't tell you whether the person asked a question.

Novedu doesn't store the coding conversation. Pi can save it on the computer, read and change files, and run commands. Use a separate computer account for each student on a shared machine. At the end of the lesson, students can use `/logout` in Pi and select **Novedu**. Signing out leaves local conversations and project files in place.
