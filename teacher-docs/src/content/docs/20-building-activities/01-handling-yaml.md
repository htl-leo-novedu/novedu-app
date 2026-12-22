---
title: Publishing your YAML file
description: Make your activity file reachable for Novedu, either through a public GitHub URL or by uploading it on the Files page.
sidebar:
  order: 1
audience: teacher
keywords: [publish, YAML file, GitHub, raw URL, upload, Files page, file URL, edit file, owner, preview quiz questions]
related:
  - 10-yaml-for-teachers/04-cli-validation
  - 40-ai-llms/01-novedu-cli
  - 30-sharing-activities/01-creating-codes
  - 20-building-activities/02-available-llms
---

You've written an activity in YAML. Before you can hand it to a class, Novedu has to be able to read it. Novedu doesn't store your activity inside a code; it reads the file from its web address every time students use it. So the last authoring step is giving your file such an address.

There are two ways to do that, and both work equally well:

- **Host it on GitHub** in a public repository and use the file's raw URL.
- **Upload it in the app** on the Files page, and let Novedu host it for you.

Pick whichever fits how you work. GitHub gives you version history and works well if you already keep teaching material there; the Files page needs no account or tooling beyond Novedu itself, and it keeps the file away from students.

## Option A: host the file on GitHub

Put your YAML file in a **public** GitHub repository, then use the file's raw URL, the address that returns the plain file content rather than the GitHub page around it.

1. Commit the file and **push** it to GitHub.
2. Open the file on the GitHub website and select **Raw**.
3. Copy the address from your browser. It looks like `https://raw.githubusercontent.com/<owner>/<repository>/refs/heads/main/<path-to-file>.yaml`.
4. Paste that URL into the form when you create a code for the activity.

One thing to get right: Novedu reads the **pushed** version, not the copy on your computer. If you edit the file locally and forget to commit and push, students keep seeing the old version. Push first, then test.

## Option B: upload the file in the app

The Files page in Novedu lets you create and edit activity files without any hosting of your own. The app stores the file and gives it an address that only teachers can read.

1. Open the Files page and select **New file**.
2. Give the file a name (letters, digits, hyphens, and underscores only, no spaces) and pick its kind: tutor, fragment, quiz, writing, or coding.
3. Write the YAML in the editor, or select **Upload file…** to load a file from your computer into it.
4. Select **Validate** to check the YAML without saving, as often as you like.
5. Select **Validate & create** to save, or press Ctrl+S (⌘+S on a Mac).

Saving always validates first: an invalid file is never stored, so anything the Files page has published is a file Novedu can actually run. After saving, the edit page shows the file's **File URL** with a copy button; that address is what you use when you create a code. The file list also offers a **Create code** action on each activity file, which starts the code form with the file already filled in.

## Who can read an uploaded file

Students can't read a file you uploaded on the Files page, even if they know its name or address. Novedu reads the file itself to run the activity, but nobody else gets the raw YAML. That makes the Files page the right place for an exam: the questions and the grading instructions stay private.

Opening an uploaded file's address in a browser doesn't show the file, not even for a teacher. To look at a file, open it on the Files page. The Novedu CLI can read uploaded files too, once you've signed in with your teacher account (`novedu-cli login`).

A file on GitHub works differently: in a public repository, anyone can read it, students included. Keep exams off public GitHub.

## Finding a file in the list

The Files page holds every teacher's files, and it opens on your own. Select **Filters** to change that: under **Owner**, choose **All owners** to see everyone's files, or pick a colleague to see only theirs. You can also search by name, title, and description. Nothing changes until you select **Apply**. The line above the list says which filters are on, and **Clear all** there brings you back to your own files. Sort the list by selecting a column header, or with the sort button on a phone.

A file's owner is whoever **saved it last**, not whoever created it. So if you edit a colleague's file, it becomes yours: it moves out of their default view and into yours. Nothing is lost, and everyone can still find it under **All owners** or by name, but it is worth knowing before you wonder where a file went.

If you prefer the command line, the Novedu CLI can upload a file too, with `novedu-cli files upload <name> --file <path> --kind <kind>`, and it runs the same validation on the server.

## Editing the file later

A published file is not frozen. Novedu reads the current published version each time students use the activity, so your changes reach the class without touching any existing codes.

- **GitHub**: edit, commit, and push. The pushed version is live immediately.
- **Files page**: open the file, edit, and select **Validate & save** (or press Ctrl+S, ⌘+S on a Mac). The saved version is live immediately, and the address stays the same.

### Deleting an uploaded file

Deleting a file also deletes every code that uses it, including codes your colleagues created. Before anything happens, the dialog lists these codes with their notes and owners. Everything recorded under them goes too, such as conversations, saved texts, and student reports, so check the list before you confirm. [Deleting a code](/30-sharing-activities/05-deleting-codes/) describes what is lost.

The dialog also lists other uploaded files that build on the one you delete, for example tutors that use a fragment library or a quiz that includes its questions. These files and their codes are not deleted, but they stop working until you change them. Novedu can't check files stored elsewhere, such as on GitHub.

## Preview the questions of a quiz

**Preview Quiz Questions** shows every question of a quiz the way your students will see it, with pictures, formulas, and listening or reading material. You don't need a code for it, and nothing counts as an attempt. There are three ways to open it:

- **From a file in the list:** open the menu of a quiz on the Files page and select **Preview Quiz Questions**.
- **From the editor:** select **Preview Quiz Questions** while you edit a quiz. The preview opens in a new tab, so your unsaved edits stay where they are. It shows the last saved copy, so save first if you want to see your changes.
- **From any address:** select **Preview Quiz Questions** above the file list, paste the address of a quiz, for example its raw GitHub URL, and select **Load quiz**. You don't have to upload a copy.

The preview lists the questions in the order you wrote them. If the quiz takes questions from other quiz files, those are in the list too. Select a question to see it. A picture that can't be found is marked **Image missing**.

The preview is also where you create the audio for listening questions; the chapter on building a quiz explains how. It stops where an answer would begin, and it never shows your grading guides. To try answering and to see the feedback, create a code and open the quiz as a student would.

## Files that reference other files

A tutor can pull in a shared fragment library by URL, and that URL may be relative. A relative reference resolves against the activity's own address, wherever it is published. The sorting-algorithms sample tutor does exactly that:

```yaml
prompt:
  fragment_files:
    - id: general_fragments
      url: "../shared/general-fragments.yaml"
```

On GitHub this means the shared library has to sit in the repository next to the tutor, in the place the relative path expects. For uploaded files, `./other-file` points at another uploaded file called `other-file`. If the pieces live in different places, use a full `https://` URL instead of a relative one.
