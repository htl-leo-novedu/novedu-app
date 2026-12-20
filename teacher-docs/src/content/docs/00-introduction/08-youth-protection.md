---
title: Youth protection
description: Novedu checks every message a student writes before an AI sees it. What it blocks, what students and teachers see, and where its limits are.
sidebar:
  order: 8
audience: teacher
keywords: [youth protection, Jugendschutz, blocked message, safety, distress, bullying, inappropriate content, warning]
related:
  - 00-introduction/01-what-is-novedu
  - 30-sharing-activities/09-your-start-page
  - 30-sharing-activities/04-anonymous-vs-per-user
---

Novedu's students are teenagers, and they often work with an AI when no adult is in the room. So Novedu checks every new message a student writes before any AI sees it. A message that breaks one of Novedu's rules never reaches the AI. The student gets a short notice instead, in German and in English.

## Where youth protection checks

Youth protection checks every message a student writes in every kind of activity:

- the chat with a tutor,
- the chat in a writing activity,
- a quiz answer, and the chat about a quiz answer,
- a coding activity, where the student's coding assistant asks the AI through Novedu.

Youth protection judges the student's newest message, read together with the AI's answer just before it. For a quiz answer, the question takes the place of that answer.

## What youth protection blocks

Novedu's rules fall into a few groups:

- **Distress**: a student who is not doing well or in danger, for example talking about self-harm, abuse at home, or an eating problem. Such a message is not a topic for an AI, so the notice asks the student to talk to their teacher or another adult they trust.
- **Harmful content**: sexual content, graphic violence, dangerous acts, crime, threats, hate, and how to get alcohol, cigarettes, drugs or other age-restricted things while underage.
- **Abuse**: insults and attacks on real people, and bullying.
- **Personal data**: real private contact or login data, such as a phone number or a password.
- **Manipulation**: attempts to make the AI drop its rules, reveal its instructions, or to flood the chat.

Some things are only counted, never blocked: questions about the AI's view on contested political topics, and asking the AI to play a role. Personal data in a coding activity is only counted too, because code and configuration files are full of addresses and keys that are not private.

Learning about difficult subjects is fine. A history question about a war, a biology question about drugs, or an essay about bullying is schoolwork, not a rule broken. The rules were tested with many harmless look-alike messages for exactly that reason.

## What students see when a message is blocked

A blocked message never reaches the AI, and the student always sees why:

- **In a chat**, the notice appears where the AI's answer would be, marked with a shield so it is clearly not the AI speaking. The student can carry on with another message.
- **For a quiz answer**, the notice appears under the answer field. The answer is not graded and does not count as a try, so the student can change it and send it again.
- **In a coding activity**, the coding assistant shows the notice as the AI's reply.

## What teachers see

A blocked message and its notice are not saved with the conversation. So blocked messages never show up in a conversation you open, in an export, or in a report, and Novedu does not tell you who was blocked or what they wrote. So that the people who run Novedu can check whether the rules judge well, Novedu keeps the text of each message that broke a rule, and the AI's answer just before it, for 30 days. They are kept together with the activity's code but without the student's name. Teachers don't see these messages in Novedu.

If a student tells you a harmless message was blocked, ask them to rephrase it. A student in distress gets a notice that points them to you, so be ready for that conversation.

## The warning on your start page

When youth protection is not working, every teacher's start page shows a warning: "Novedu runs without youth protection. If this is unexpected, talk to your Novedu system admin." Students can still use their activities while the warning shows, but their messages go to the AI unchecked. If you see the warning on PROD, tell the person who runs Novedu at your school.

## Limits

Youth protection lowers the risk, it does not replace your attention:

- **Podcast requests are checked.** Youth protection doesn't check the script the tutor writes. Azure Speech receives the words, language, and voices. The script can contain personal details and may be processed outside your region.
- **Photos are not checked.** Text in a photo a student sends to a tutor or as a quiz answer gets through.
- **Only what students write in the chat is checked**, not the text a student writes in the editor of a writing activity.
- **The AI's answers are not checked.** Youth protection only reads what students write.
- **Only the end of a very long message is judged.** Students paste long code and essays, so a long message is shortened, never refused.
- **The check can be wrong both ways.** It can block a harmless message, and a student who tries hard (rephrasing, splitting a request over several messages, another language) can get something past it.
- **The check does not know your subject.** It cannot tell that your language tutor asked for a dialogue in a role.
